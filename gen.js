// Geometry generation for terrain chunks and road segments (plants, props, the whole city).
// Runs in a Web Worker (gen-worker.js) so building the world never stalls the frame; it only
// produces typed arrays, which the main thread turns into meshes.
import { createWorld, mulberry32, clamp, lerp, sstep, smooth, K, STREET_NAMES_BY_REGION } from './world.js';
import { createLandmarks } from './landmarks.js';
// Other builders' modules, loaded defensively: if one is missing or broken, the city still builds with the
// legacy code below (box parked cars, legacy buildings), and a warning is logged.
let FL = {}, CBM = {};
try { FL = await import('./fleet.js'); } catch (e) { console.warn('gen.js: fleet.js unavailable, using legacy parked cars:', e && e.message); }
try { CBM = await import('./city-build.js'); } catch (e) { console.warn('gen.js: city-build.js unavailable, using legacy buildings:', e && e.message); }

// Season shader categories, stored per vertex in aSea.x (aSea.y = a random 0..1).
export const S = { NONE: 0, DECID: 1, GROUND: 2, PALM: 3, EVER: 4, FLOWER: 5 };

// Facade textures tile 8 window bays × 8 floors; these are a bay's width and a floor's height.
export const FACADE = { deco: [3.0, 3.4], condo: [3.6, 3.2], tower: [1.6, 3.8], house: [3.0, 3.0], brick: [2.4, 3.4] };
export { STREET_NAMES_BY_REGION };
export const STREET_NAMES = STREET_NAMES_BY_REGION.sf;
export const SIGN_WORDS = ['HOTEL', 'CAFE', 'MOTEL', 'BAR', 'SURF', 'TACOS', 'DELI', 'GELATO', 'BOOKS', 'RECORDS', 'LIQUOR', 'PHARMACY', 'DINER', 'SALON', 'BAKERY', 'SUSHI'];

export function createGen(THREE, seed, region) {
  const W = createWorld(seed, region);
  const SROWS = Math.max(16, Math.ceil(W.signNames().length / 16)); // street-sign atlas rows (game.js SIGN_ROWS)
  const { CA, SF, MIA, CHI, NY, noise, road } = W;
  const TEMP = CHI || NY; // four seasons, brick and limestone, street trees instead of palms
  const { ROAD_HALF, ROAD_EDGE, FLAT, STEP, WATER, CHUNK, RES, SEG, BLOCK, SIDEWALK, SETBACK } = K;
  const M4 = new THREE.Matrix4();
  const col = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mul3 = (a, f) => [a[0] * f, a[1] * f, a[2] * f];
  const pickOf = (r, arr) => arr[(r() * arr.length) | 0];

  // ---------------------------------------------------------------------------
  // Accumulators: one per material group, non-indexed triangles
  // ---------------------------------------------------------------------------
  class Acc { // growable typed buffers (no per-vertex JS-array churn)
    constructor() { this.k = 0; this.cap = 0; this.grow(192); this.p = { length: 0 }; }
    grow(cap) {
      const cp = (a, n) => { const b = new Float32Array(cap * n); if (a) b.set(a.subarray(0, this.k * n)); return b; };
      this.P = cp(this.P, 3); this.N = cp(this.N, 3); this.U = cp(this.U, 2); this.C = cp(this.C, 3); this.S = cp(this.S, 2); this.cap = cap;
    }
    v(x, y, z, nx, ny, nz, u, v, c, st, sr) {
      const k = this.k;
      if (k === this.cap) this.grow(this.cap * 2);
      const P = this.P, N = this.N, k3 = k * 3, k2 = k * 2;
      P[k3] = x; P[k3 + 1] = y; P[k3 + 2] = z; N[k3] = nx; N[k3 + 1] = ny; N[k3 + 2] = nz;
      this.C[k3] = c[0]; this.C[k3 + 1] = c[1]; this.C[k3 + 2] = c[2];
      this.U[k2] = u; this.U[k2 + 1] = v; this.S[k2] = st; this.S[k2 + 1] = sr;
      this.k = k + 1; this.p.length = this.k * 3;
    }
    out() { const k = this.k; return { position: this.P.slice(0, k * 3), normal: this.N.slice(0, k * 3), uv: this.U.slice(0, k * 2), color: this.C.slice(0, k * 3), aSea: this.S.slice(0, k * 2) }; }
  }
  class Groups {
    constructor(ox, oz) { this.ox = ox; this.oz = oz; this.m = {}; this.foot = []; this.footS = []; } // foot: solid footprints [x, z, rot, halfX, halfZ]
    g(name) { return this.m[name] || (this.m[name] = new Acc()); }
    out() {
      const groups = {}, transfer = [];
      for (const k in this.m) {
        if (!this.m[k].p.length) continue;
        const o = this.m[k].out(); groups[k] = o;
        for (const kk in o) transfer.push(o[kk].buffer);
      }
      const foot = new Float32Array(this.foot), footS = new Float32Array(this.footS);
      transfer.push(foot.buffer, footS.buffer);
      return { groups, transfer, foot, footS };
    }
  }
  // A world-space quad (a,b,c,d) with an outward normal; the winding is fixed up automatically.
  function quad(G, name, a, b, c, d, n, uvs, color, sea = [0, 0], ao = null) {
    const A = G.g(name), ox = G.ox, oz = G.oz;
    let P = [a, b, c, d], U = uvs || [[0, 0], [0, 0], [0, 0], [0, 0]], AO = ao || [1, 1, 1, 1];
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
    if (cx * n[0] + cy * n[1] + cz * n[2] < 0) { P = [a, d, c, b]; U = [U[0], U[3], U[2], U[1]]; AO = [AO[0], AO[3], AO[2], AO[1]]; }
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const p = P[i], f = AO[i];
      A.v(p[0] - ox, p[1], p[2] - oz, n[0], n[1], n[2], U[i][0], U[i][1], f === 1 ? color : mul3(color, f), sea[0], sea[1]);
    }
  }
  // An oriented box. (cx,cy,cz) is the object's origin on the ground, rot its yaw;
  // (lx, ly, lz) the box's bottom-centre in object space, (sx, sy, sz) its size.
  // uv = [uPerMetre, vPerMetre, uOffset, vOffset] maps facade textures onto the sides.
  function box(G, name, cx, cy, cz, rot, lx, ly, lz, sx, sy, sz, color, uv = null, opts = {}) {
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const W2 = (px, py, pz) => [cx + px * cs + pz * sn, cy + py, cz - px * sn + pz * cs];
    const N2 = (nx, nz) => [nx * cs + nz * sn, 0, -nx * sn + nz * cs];
    const x0 = lx - sx / 2, x1 = lx + sx / 2, z0 = lz - sz / 2, z1 = lz + sz / 2, y0 = ly, y1 = ly + sy;
    const sea = opts.sea || [0, 0];
    const topName = opts.top || name;
    const aoOn = opts.ao !== false && y0 < 0.6;
    // split tall walls so ambient occlusion only darkens the bottom couple of metres
    const ySplits = aoOn && y1 - y0 > 3.5 ? [y0, y0 + 2.5, y1] : [y0, y1];
    const aoAt = (y) => (aoOn ? 0.55 + 0.45 * sstep(0, 2.5, y) : 1);
    const sides = [
      { n: [1, 0], a: [x1, z0], b: [x1, z1], len: sz },
      { n: [-1, 0], a: [x0, z1], b: [x0, z0], len: sz },
      { n: [0, 1], a: [x1, z1], b: [x0, z1], len: sx },
      { n: [0, -1], a: [x0, z0], b: [x1, z0], len: sx },
    ];
    for (const f of sides) {
      if (opts.skip && opts.skip(f.n)) continue;
      const nn = N2(f.n[0], f.n[1]);
      for (let k = 0; k < ySplits.length - 1; k++) {
        const ya = ySplits[k], yb = ySplits[k + 1];
        const uvs = uv ? [[uv[2], ya * uv[1] + uv[3]], [f.len * uv[0] + uv[2], ya * uv[1] + uv[3]], [f.len * uv[0] + uv[2], yb * uv[1] + uv[3]], [uv[2], yb * uv[1] + uv[3]]] : null;
        quad(G, name, W2(f.a[0], ya, f.a[1]), W2(f.b[0], ya, f.b[1]), W2(f.b[0], yb, f.b[1]), W2(f.a[0], yb, f.a[1]), nn, uvs, color, sea,
          [aoAt(ya), aoAt(ya), aoAt(yb), aoAt(yb)]);
      }
    }
    if (!opts.noTop) quad(G, topName, W2(x0, y1, z0), W2(x1, y1, z0), W2(x1, y1, z1), W2(x0, y1, z1), [0, 1, 0], null, opts.topColor || color, sea);
  }

  // ---------------------------------------------------------------------------
  // Templates: THREE geometries baked into flat arrays
  // ---------------------------------------------------------------------------
  // parts: [geometry, colourSlot, seasonType, flatShaded?]
  function bake(parts) {
    const pos = [], nrm = [], uv = [], kind = [], sea = [];
    for (const [geo, k, st, flat] of parts) {
      const g = geo.index ? geo.toNonIndexed() : geo;
      if (flat || !g.attributes.normal) g.computeVertexNormals();
      pos.push(...g.attributes.position.array); nrm.push(...g.attributes.normal.array);
      const n = g.attributes.position.count;
      if (g.attributes.uv) uv.push(...g.attributes.uv.array); else for (let i = 0; i < n; i++) uv.push(0, 0);
      for (let i = 0; i < n; i++) { kind.push(k); sea.push(st || 0); }
    }
    return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), kind: new Uint8Array(kind), sea: new Uint8Array(sea), count: kind.length };
  }
  // pitch (optional): tilt about the template's local z axis (nose = local +x up for pitch > 0), before the yaw
  function tpl(G, name, t, x, y, z, rot, sx, sy, colors, rnd = 0.5, sz = sx, pitch = 0) {
    const A = G.g(name), c = Math.cos(rot), s = Math.sin(rot), ox = G.ox, oz = G.oz, cp = Math.cos(pitch), sp = Math.sin(pitch);
    for (let v = 0; v < t.count; v++) {
      let px = t.pos[v * 3] * sx, py = t.pos[v * 3 + 1] * sy;
      const pz = t.pos[v * 3 + 2] * sz;
      let nx = t.nrm[v * 3] / sx, ny = t.nrm[v * 3 + 1] / sy, nz = t.nrm[v * 3 + 2] / sz;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      if (pitch) { const qx = px * cp - py * sp; py = px * sp + py * cp; px = qx; const mx = nx * cp - ny * sp; ny = nx * sp + ny * cp; nx = mx; }
      A.v(x + px * c + pz * s - ox, y + py, z - px * s + pz * c - oz, nx * c + nz * s, ny, -nx * s + nz * c,
        t.uv[v * 2], t.uv[v * 2 + 1], colors[t.kind[v]], t.sea[v], rnd);
    }
  }
  // Foliage clumps: a lumpy icosphere (each vertex pushed in or out a little) instead of a smooth ball,
  // so canopies read as leaves rather than grey blobs.
  const ball = (r, sx = 1, sy = 1, sz = 1, x = 0, y = 0, z = 0, seg = 9) => {
    const g = new THREE.IcosahedronGeometry(r, seg >= 9 ? 2 : 1), pa = g.attributes.position;
    const jr = mulberry32((Math.round(r * 1000) * 31 + Math.round(x * 97) * 17 + Math.round(y * 89) * 13 + Math.round(z * 83)) >>> 0), seen = new Map();
    for (let i = 0; i < pa.count; i++) {
      const key = `${pa.getX(i).toFixed(3)},${pa.getY(i).toFixed(3)},${pa.getZ(i).toFixed(3)}`;
      let f = seen.get(key); if (f === undefined) { f = 0.8 + jr() * 0.34; seen.set(key, f); }
      pa.setXYZ(i, pa.getX(i) * f, pa.getY(i) * f, pa.getZ(i) * f);
    }
    g.deleteAttribute('normal');
    return g.scale(sx, sy, sz).translate(x, y, z);
  };
  const stick = (r0, r1, h, x = 0, y = 0, z = 0, seg = 8) => new THREE.CylinderGeometry(r1, r0, h, seg).translate(x, y + h / 2, z);
  // A palm frond: a V-folded blade that arches and droops along its length.
  function frondGeo(len, width, yaw, tilt, droop, ox, oy, oz) {
    const N = 5, pos = [];
    const dx = Math.sin(yaw) * Math.cos(tilt), dy = Math.sin(tilt), dz = Math.cos(yaw) * Math.cos(tilt);
    const px = Math.cos(yaw), pz = -Math.sin(yaw);
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, w = width * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.95)), 0.8);
      const c = [ox + dx * len * t, oy + dy * len * t - droop * len * t * t, oz + dz * len * t];
      pts.push({ L: [c[0] + px * w, c[1] - w * 0.18, c[2] + pz * w], C: [c[0], c[1] + w * 0.12, c[2]], R: [c[0] - px * w, c[1] - w * 0.18, c[2] - pz * w] });
    }
    const tri = (a, b, c) => pos.push(...a, ...b, ...c);
    for (let i = 0; i < N; i++) {
      const p = pts[i], q = pts[i + 1];
      tri(p.L, p.C, q.C); tri(p.L, q.C, q.L); tri(p.C, p.R, q.R); tri(p.C, q.R, q.C);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
  }
  function palm(height, n, len, width, lean, tiltMin, tiltMax, droop, opts = {}) {
    const parts = [];
    const segs = opts.lite ? 3 : 6;
    const off = (t) => lean * t * t * height * 0.12;
    for (let i = 0; i < segs; i++) {
      const y0 = (i / segs) * height, h = height / segs;
      const r0 = lerp(opts.r0 || 0.3, opts.r1 || 0.18, i / segs), r1 = lerp(opts.r0 || 0.3, opts.r1 || 0.18, (i + 1) / segs);
      const g = new THREE.CylinderGeometry(r1, r0, h * 1.02, opts.lite ? 6 : 10).translate(0, h / 2, 0);
      const a = Math.atan2(off((i + 1) / segs) - off(i / segs), h);
      g.applyMatrix4(M4.makeRotationZ(-a)).translate(off(i / segs), y0, 0);
      parts.push([g, 0, S.PALM]);
    }
    const tx = off(1);
    if (opts.shaft) parts.push([stick(0.27, 0.25, opts.shaft, tx, height), 2, S.EVER]);
    const top = height + (opts.shaft || 0);
    for (let k = 0; k < n; k++) {
      const yaw = (k / n) * Math.PI * 2 + (k % 2) * 0.25;
      const tilt = lerp(tiltMin, tiltMax, ((k * 0.618) % 1));
      parts.push([frondGeo(len * (0.85 + ((k * 0.37) % 0.3)), width, yaw, tilt, droop, tx, top, 0), 1, S.EVER, true]);
    }
    if (opts.nuts && !opts.lite) for (let k = 0; k < 4; k++) parts.push([ball(0.16, 1, 1, 1, tx + Math.cos(k * 1.6) * 0.3, top - 0.25, Math.sin(k * 1.6) * 0.3, 8), 2, S.NONE]);
    if (opts.head) parts.push([ball(opts.head, 1, 1.2, 1, tx, top, 0, opts.lite ? 8 : 10), 2, S.EVER]);
    return bake(parts);
  }

  const T = {};
  T.cyl = bake([[new THREE.CylinderGeometry(1, 1, 1, 18).translate(0, 0.5, 0), 0, S.NONE]]);
  T.cyl8 = bake([[new THREE.CylinderGeometry(1, 1, 1, 8).translate(0, 0.5, 0), 0, S.NONE]]);
  T.hipRoof = bake([[new THREE.ConeGeometry(0.7072, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0), 0, S.NONE, true]]);
  T.post = bake([[new THREE.BoxGeometry(0.14, 1.0, 0.14).translate(0, 0.5, 0), 2, 0, true], [new THREE.BoxGeometry(0.15, 0.14, 0.15).translate(0, 0.86, 0), 1, 0, true]]);
  T.hedge = bake([[new THREE.BoxGeometry(1, 0.9, 1, 3, 2, 3).translate(0, 0.45, 0), 1, S.EVER, true]]);
  T.shrub = bake([[ball(0.95, 1.3, 0.7, 1.3, 0, 0.3), 1, S.EVER], [ball(0.6, 1.2, 0.7, 1.2, 0.6, 0.55, 0.3), 1, S.EVER]]);
  {
    T.fanPalm = palm(13, 12, 3.0, 0.45, 1, 0.15, 0.6, 0.18, { head: 0.55, r0: 0.28, r1: 0.18 });
    T.datePalm = palm(6.5, 18, 4.2, 0.55, 0.4, -0.25, 0.55, 0.22, { head: 0.65, r0: 0.4, r1: 0.32 });
    T.oak = bake([[stick(0.34, 0.2, 2.4), 0, 0], [ball(2.4, 1.25, 0.8, 1.2, 0, 3.4), 1, S.DECID], [ball(1.7, 1.2, 0.85, 1, 1.8, 3.0, 0.6), 1, S.DECID], [ball(1.6, 1.2, 0.85, 1, -1.7, 2.9, -0.6), 1, S.DECID], [ball(1.3, 1.1, 0.8, 1.1, 0.2, 4.3, 1.1), 1, S.DECID]]);
    T.cypress = bake([
      [new THREE.CylinderGeometry(0.2, 0.35, 3.8, 7).applyMatrix4(M4.makeRotationZ(-0.28)).translate(0.5, 1.8, 0), 0, 0],
      [ball(2.9, 1, 0.3, 1, 1.4, 3.9, 0), 1, S.EVER], [ball(2.2, 1.1, 0.32, 0.9, 2.5, 4.7, 0.4), 1, S.EVER], [ball(1.9, 1, 0.34, 1, 0.1, 3.3, -0.6), 1, S.EVER],
    ]);
    T.euc = bake([[stick(0.3, 0.16, 11), 2, 0], [ball(1.7, 0.9, 1.7, 0.9, 0.3, 10.6), 1, S.EVER], [ball(1.4, 0.9, 1.5, 0.9, -0.9, 8.6, 0.5), 1, S.EVER], [ball(1.2, 0.9, 1.3, 0.9, 0.9, 7.4, -0.6), 1, S.EVER]]);
    T.yucca = bake((() => { const p = []; for (let k = 0; k < 11; k++) p.push([frondGeo(1.4, 0.12, k * 0.62, 0.9 - (k % 3) * 0.25, 0.1, 0, 0.1, 0), 1, S.EVER, true]); return p; })());
    // street trees for Chicago and New York: a slim trunk, a few branches and a loose, high canopy
    T.street = bake([[stick(0.2, 0.12, 3.2), 0, 0], [stick(0.08, 0.05, 2.0, 0, 2.6, 0).applyMatrix4(M4.makeRotationZ(0.5)), 0, 0], [stick(0.08, 0.05, 2.0, 0, 2.6, 0).applyMatrix4(M4.makeRotationZ(-0.45)), 0, 0],
      [ball(1.5, 1.1, 0.9, 1.1, 0, 5.0), 1, S.DECID], [ball(1.1, 1.1, 0.9, 1.0, 1.1, 4.4, 0.5), 1, S.DECID], [ball(1.0, 1.0, 0.9, 1.1, -1.0, 4.6, -0.5), 1, S.DECID], [ball(0.9, 1, 0.9, 1, 0.2, 5.9, 0.6), 1, S.DECID]]);
    T.elm = bake([[stick(0.42, 0.26, 4.6), 0, 0], ...[0, 1, 2, 3].map((k) => [stick(0.14, 0.07, 3.4, 0, 0, 0).applyMatrix4(M4.makeRotationZ(0.7)).applyMatrix4(M4.makeRotationY(k * 1.57)).translate(0, 3.8, 0), 0, 0]),
      [ball(2.6, 1.3, 0.75, 1.3, 0, 7.4), 1, S.DECID], [ball(2.0, 1.2, 0.8, 1.1, 2.2, 6.6, 0.8), 1, S.DECID], [ball(1.9, 1.1, 0.8, 1.2, -2.1, 6.8, -0.9), 1, S.DECID], [ball(1.6, 1.1, 0.8, 1.1, 0.4, 8.6, -1.4), 1, S.DECID]]);
    T.sycamore = bake([[stick(0.35, 0.22, 4), 2, 0], [ball(2.6, 1.1, 1.0, 1.1, 0, 5.4), 1, S.DECID], [ball(1.9, 1.1, 0.9, 1.1, 1.6, 4.6, 0.8), 1, S.DECID], [ball(1.8, 1, 0.9, 1, -1.5, 4.8, -0.6), 1, S.DECID]]);
  }
  {
    T.royal = palm(14, 13, 4.2, 0.55, 0.15, 0.55, -0.25, 0.28, { shaft: 2.0, r0: 0.34, r1: 0.26 });
    T.coconut = palm(9, 15, 3.8, 0.5, 2.4, 0.35, -0.55, 0.38, { nuts: true, r0: 0.25, r1: 0.18 });
    T.banyan = bake([
      [stick(0.9, 0.6, 3.5), 0, 0],
      ...[0, 1, 2, 3, 4, 5].map((k) => [stick(0.08, 0.08, 4.2, Math.cos(k) * 3.5, 0, Math.sin(k) * 3.5, 5), 0, 0]),
      [ball(4.5, 1.5, 0.55, 1.5, 0, 5.6), 1, S.EVER], [ball(3.2, 1.4, 0.6, 1.4, 3.8, 5.0, 1.0), 1, S.EVER], [ball(3.0, 1.4, 0.6, 1.4, -3.6, 5.1, -1.2), 1, S.EVER], [ball(2.6, 1.3, 0.6, 1.3, 0.5, 6.8, 0.4), 1, S.EVER],
    ]);
    T.seagrape = bake([[ball(1.2, 1.4, 0.75, 1.3, 0, 0.6), 1, S.EVER], [ball(0.9, 1.3, 0.8, 1.2, 1.0, 0.8, 0.4), 1, S.EVER], [ball(0.8, 1.2, 0.8, 1.2, -0.8, 0.7, -0.5), 1, S.EVER]]);
    T.mangrove = bake([
      ...[0, 1, 2, 3, 4, 5, 6].map((k) => [new THREE.CylinderGeometry(0.05, 0.07, 1.6, 4).applyMatrix4(M4.makeRotationZ(0.45)).translate(0.4, 0.6, 0).applyMatrix4(M4.makeRotationY(k * 0.9)), 0, 0, true]),
      [stick(0.18, 0.14, 1.6, 0, 1.0), 0, 0], [ball(1.6, 1.4, 0.7, 1.4, 0, 2.6), 1, S.EVER], [ball(1.1, 1.3, 0.7, 1.3, 1.2, 2.3, 0.5), 1, S.EVER],
    ]);
    T.bougainvillea = bake([[ball(1.0, 1.4, 0.85, 1.2, 0, 0.75), 1, S.FLOWER], [ball(0.8, 1.2, 0.9, 1.1, 0.9, 0.7, 0.3), 1, S.FLOWER], [ball(0.7, 1.1, 0.9, 1.1, -0.8, 0.65, -0.3), 1, S.FLOWER]]);
    T.umbrella = bake([[stick(0.04, 0.04, 2.3), 0, 0], [new THREE.ConeGeometry(1.5, 0.55, 12, 1, true).translate(0, 2.35, 0), 1, 0, true], [new THREE.BoxGeometry(0.7, 0.12, 1.9).translate(0.9, 0.3, 0.2), 2, 0, true]]);
    T.hut = bake([
      ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => [new THREE.BoxGeometry(0.16, 1.8, 0.16).translate(a * 1.1, 0.9, b * 0.9), 0, 0, true]),
      [new THREE.BoxGeometry(2.6, 0.12, 2.2).translate(0, 1.85, 0), 0, 0, true],
      [new THREE.BoxGeometry(2.2, 1.9, 1.8).translate(0, 2.85, 0), 1, 0, true],
      [new THREE.BoxGeometry(2.8, 0.14, 2.4).applyMatrix4(M4.makeRotationX(0.15)).translate(0, 3.9, 0), 2, 0, true],
      [new THREE.BoxGeometry(0.9, 0.08, 3.0).applyMatrix4(M4.makeRotationX(-0.6)).translate(0, 1.0, -2.2), 0, 0, true],
      [new THREE.BoxGeometry(1.4, 1.0, 0.04).translate(0, 3.0, 0.92), 2, 0, true],
      [stick(0.03, 0.03, 2.2, 1.0, 3.9, 0.8), 0, 0], [new THREE.BoxGeometry(0.02, 0.5, 0.7).translate(1.0, 5.8, 1.15), 2, 0, true],
    ]);
  }

  // ---------------------------------------------------------------------------
  // Palettes (linear colours)
  // ---------------------------------------------------------------------------
  const DECO = ['#f6c6cf', '#bfe6dc', '#cdbfe8', '#ffd9b0', '#fff0c8', '#a8dcef', '#f7b2a0', '#f9e1e8'].map(col);
  const CONDO = ['#f4f0e6', '#e9e4da', '#fbe7d4', '#dfe8ea', '#f0e0e8', '#e8eef0'].map(col);
  const TOWER = (CHI ? ['#3a4450', '#4a5664', '#2e3640', '#5a6470', '#8a96a0', '#6a7480'] : NY ? ['#9aaebc', '#7a90a0', '#b0bcc4', '#5a6a78', '#c8ccd0', '#8a9aa8']
    : ['#bcd2de', '#a8c0cc', '#c8d4dc', '#b4ccc0', '#d0d6e0', '#c8c0b4']).map(col);
  const MASONRY = (CHI ? ['#b8a68a', '#c4b498', '#a86a4a', '#9a5a40', '#d8ccb4', '#8a4a36'] : ['#cfc4ae', '#b9a888', '#8a4a36', '#a85a40', '#d8d0bc', '#7a4030']).map(col);
  const BROWN = (NY ? ['#7a4a36', '#8a5440', '#6a3a2c', '#a8664a', '#5a3a30', '#9a7a5a'] : ['#a8644a', '#9a5a40', '#b87a5a', '#c4a888', '#8a4a36', '#d8c8a8']).map(col);
  const HOUSE = ['#fff6ea', '#f8e6d0', '#e6f0e8', '#f8dcd4', '#e4e8f4', '#fdf0c8'].map(col);
  const ACCENT = ['#ff8fab', '#5ec8c0', '#ffb057', '#8f7ad8', '#4aa3d8', '#f25f5c', '#2a9d8f'].map(col);
  const NEON = ['#ff3d9a', '#2ff3ff', '#b45cff', '#ff6a3d', '#3dff9a', '#ffe14d'].map(col);
  const WHITE = col('#f4f0e8'), CONCRETE = col('#b9b3a8'), DARK = col('#26282c'), TERRA = col('#c45f3c'), METAL = col('#8a9096');
  const LAMP = col('#ffd9a0'), RED = col('#ff2a20'), GREEN = col('#2aff6a'), AMBER = col('#ffb020'), OFF = col('#1a1a1a');
  const SAND = col('#ecdcb0'), WETSAND = col('#cbb68c'), LAWN = col('#6f9a45'), LAWN2 = col('#5d8a3a'), PLAZA = col('#cfc8bb'), ASPHALT = col('#3a3c41'), WALK = col('#bdb6aa'), UNDER = col('#2f4a48'), MUD = col('#6a6448');
  const facadeUV = (style, r) => { const [cw, fh] = FACADE[style]; return [1 / (8 * cw), 1 / (8 * fh), r(), ((r() * 8) | 0) / 8]; };

  // ---------------------------------------------------------------------------
  // Buildings
  // ---------------------------------------------------------------------------
  // (x,y,z) ground origin, rot yaw, w = width along local z, d = depth along local x,
  // front = +1/-1: which local-x face looks onto the street.
  function sign(G, x, y, z, rot, lx, y0, lz, width, height, front, word) {
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const P = (px, py, pz) => [x + px * cs + pz * sn, y + py, z - px * sn + pz * cs];
    const c = word % 4, rr = (word / 4) | 0, u0 = c / 4, u1 = (c + 1) / 4, v0 = 1 - (rr + 1) / 4, v1 = 1 - rr / 4;
    const n = [front * cs, 0, -front * sn];
    const zA = lz + front * width / 2, zB = lz - front * width / 2; // keep the text reading left-to-right
    quad(G, 'sign', P(lx, y0, zA), P(lx, y0, zB), P(lx, y0 + height, zB), P(lx, y0 + height, zA), n, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], WHITE);
  }
  function atlasQuad(G, name, x, y, z, rot, lx, y0, lz, width, height, front, cell, n, rows = n) {
    const cs = Math.cos(rot), sn = Math.sin(rot), P = (px, py, pz) => [x + px * cs + pz * sn, y + py, z - px * sn + pz * cs];
    const c = cell % n, rr = (cell / n) | 0, u0 = c / n, u1 = (c + 1) / n, v0 = 1 - (rr + 1) / rows, v1 = 1 - rr / rows;
    const nn = [front * cs, 0, -front * sn], zA = lz + front * width / 2, zB = lz - front * width / 2;
    quad(G, name, P(lx, y0, zA), P(lx, y0, zB), P(lx, y0 + height, zB), P(lx, y0 + height, zA), nn, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], WHITE);
  }
  function rooftop(G, r, x, y, z, rot, w, d, H) { // AC units, a water tank, sometimes a billboard
    const B = (name, lx, ly, lz, sx, sy, sz, color) => box(G, name, x, y, z, rot, lx, ly, lz, sx, sy, sz, color, null, { ao: false });
    for (let k = 0; k < 2 + ((r() * 3) | 0); k++) B('trim', (r() - 0.5) * (d - 3), H + 0.8, (r() - 0.5) * (w - 3), 1.2 + r(), 0.8, 1 + r() * 0.6, METAL);
    if (r() < 0.35) {
      const cs = Math.cos(rot), sn = Math.sin(rot), lx = (r() - 0.5) * d * 0.4, lz = (r() - 0.5) * w * 0.4, X = x + lx * cs + lz * sn, Z = z - lx * sn + lz * cs;
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(G, 'trim', X, y + H + 0.8, Z, rot, a * 0.9, 0, b * 0.9, 0.12, 2.2, 0.12, DARK, null, { ao: false });
      tpl(G, 'trim', T.cyl, X, y + H + 3.0, Z, 0, 1.3, 2.6, [col('#8a6a4a'), C0, C0]);
      tpl(G, 'trim', T.hipRoof, X, y + H + 5.6, Z, rot, 2.7, 0.9, [col('#6a5038'), C0, C0]);
    }
    if (r() < 0.3 && w > 12) { // billboard facing the street
      const bw = Math.min(10, w - 2), bh = bw * 0.42, lx = 0;
      for (const zz of [-bw * 0.35, bw * 0.35]) B('trim', lx, H + 0.8, zz, 0.18, 2.4, 0.18, DARK);
      B('trim', lx - 0.1, H + 3.0, 0, 0.12, bh + 0.3, bw + 0.3, DARK);
      atlasQuad(G, 'billboard', x, y, z, rot, lx + 0.02, H + 3.15, 0, bw, bh, 1, (r() * 4) | 0, 2);
      atlasQuad(G, 'billboard', x, y, z, rot, lx - 0.22, H + 3.15, 0, bw, bh, -1, (r() * 4) | 0, 2);
    }
  }
  function building(G, r, x, y, z, rot, w, d, kind, front, hMul = 1, hero = true) {
    const B = (name, lx, ly, lz, sx, sy, sz, color, uv, opts) => box(G, name, x, y, z, rot, lx, ly, lz, sx, sy, sz, color, uv, opts);
    const f = front;
    const cs = Math.cos(rot), sn = Math.sin(rot), P = (px, py, pz) => [x + px * cs + pz * sn, y + py, z - px * sn + pz * cs];
    // street level: glass with lit shop interiors, mullions, a transom, a door, a kick plate, maybe an awning
    const shopFront = (fx, w, y0, h, awning, zc = 0) => {
      const gw = w - 0.5, gy = y0 + 0.35, gh = h - 0.35;
      B('shopglass', f * (fx + 0.03), gy, zc, 0.06, gh, gw, WHITE, [1 / 24, 1 / gh, r(), -gy / gh], { ao: false });
      B('trim', f * (fx + 0.06), y0, zc, 0.12, 0.35, gw, DARK, null, { ao: false });
      const frame = pickOf(r, [DARK, col('#2a2d33'), col('#4a3a2a'), col('#e8e4da')]);
      const n = Math.max(2, Math.round(gw / 2.7));
      for (let i = 0; i <= n; i++) B('trim', f * (fx + 0.09), y0, zc - gw / 2 + (i * gw) / n, 0.14, h, 0.12, frame, null, { ao: false });
      B('trim', f * (fx + 0.09), y0 + h * 0.8, zc, 0.14, 0.08, gw, frame, null, { ao: false });
      B('trim', f * (fx + 0.09), y0 + h - 0.06, zc, 0.16, 0.12, gw + 0.12, frame, null, { ao: false });
      const dz = zc - gw / 2 + ((((r() * n) | 0) + 0.5) * gw) / n; // a door in one bay
      B('trim', f * (fx + 0.08), y0, dz, 0.06, Math.min(2.4, h * 0.78), Math.min(1.2, gw / n - 0.3), mul3(frame, 0.6), null, { ao: false });
      B('trim', f * (fx + 0.13), y0 + 1.05, dz + 0.3, 0.04, 0.5, 0.04, METAL, null, { ao: false });
      if (!awning) return;
      const ac = pickOf(r, ACCENT), striped = r() < 0.45, ax0 = fx + 0.05, ax1 = fx + 1.5, ay0 = y0 + h + 0.15, ay1 = y0 + h - 0.5;
      const strips = striped ? Math.max(2, Math.round(gw / 0.6)) : 1;
      for (let i = 0; i < strips; i++) {
        const za = zc - gw / 2 + (i * gw) / strips, zb = za + gw / strips, c2 = striped && i % 2 ? WHITE : ac;
        quad(G, 'fabric', P(f * ax0, ay0, za), P(f * ax0, ay0, zb), P(f * ax1, ay1, zb), P(f * ax1, ay1, za), [f * cs * 0.4, 0.9, -f * sn * 0.4], null, c2);
        quad(G, 'fabric', P(f * ax0, ay0, za), P(f * ax0, ay0, zb), P(f * ax1, ay1, zb), P(f * ax1, ay1, za), [-f * cs * 0.4, -0.9, f * sn * 0.4], null, mul3(c2, 0.55)); // underside
        quad(G, 'fabric', P(f * ax1, ay1, za), P(f * ax1, ay1, zb), P(f * ax1, ay1 - 0.3, zb), P(f * ax1, ay1 - 0.3, za), [f * cs, 0, -f * sn], null, c2);
      }
    };
    G.foot.push(x, z, rot, (kind === 'tower' ? d + 5 : d) / 2 + 0.2, (kind === 'tower' ? w + 5 : w) / 2 + 0.2);
    B('trim', 0, -2, 0, d + 0.4, 2.05, w + 0.4, CONCRETE, null, { ao: false }); // plinth below grade
    if (kind === 'deco') {
      const nf = 2 + ((r() * 3) | 0), FH = 3.4, H = nf * FH;
      const c = pickOf(r, DECO), acc = pickOf(r, ACCENT), neon = pickOf(r, NEON);
      B('facade_deco', 0, 0, 0, d, H, w, c, facadeUV('deco', r));
      if (!hero) { B('trim', 0, H, 0, d + 0.3, 0.8, w + 0.3, WHITE); return; }
      shopFront(d / 2, w - 1.0, 0, 2.95, false);
      B('trim', f * (d / 2 + 1.0), 3.0, 0, 2.0, 0.16, w - 0.4, acc);
      for (let k = 1; k < nf; k++) B('trim', f * (d / 2 + 0.32), k * FH + 2.65, 0, 0.64, 0.12, w * 0.94, WHITE);
      B('trim', 0, H, 0, d + 0.3, 0.8, w + 0.3, WHITE);
      if (r() < 0.75) { // the central fin with neon edges
        B('trim', f * (d / 2 + 0.25), 0, 0, 0.6, H + 3.4, 1.4, acc);
        B('neon', f * (d / 2 + 0.57), 0.8, -0.72, 0.05, H + 2.5, 0.06, neon);
        B('neon', f * (d / 2 + 0.57), 0.8, 0.72, 0.05, H + 2.5, 0.06, neon);
        B('trim', f * (d / 2 - 0.8), H + 0.8, 0, 2.4, 1.3, Math.min(5, w * 0.4), c);
        B('trim', f * (d / 2 - 0.8), H + 2.1, 0, 1.6, 0.9, Math.min(3, w * 0.25), WHITE);
      }
      B('neon', f * (d / 2 + 0.17), H + 0.82, 0, 0.05, 0.07, w + 0.3, neon);
      if (r() < 0.45) for (const zz of [-1, 1]) { // rounded corners
        const cs = Math.cos(rot), sn = Math.sin(rot), lx = f * (d / 2 - 1.6), lz = zz * (w / 2 - 1.6);
        tpl(G, 'trim', T.cyl, x + lx * cs + lz * sn, y, z - lx * sn + lz * cs, 0, 1.7, H + 0.8, [c, c, c]);
        tpl(G, 'neon', T.cyl, x + lx * cs + lz * sn, y + H + 0.6, z - lx * sn + lz * cs, 0, 1.75, 0.08, [neon, neon, neon]);
      }
      sign(G, x, y, z, rot, f * (d / 2 + 2.03), 3.25, 0, Math.min(w - 2.5, 6.5), 1.3, f, (r() * 16) | 0);
      rooftop(G, r, x, y, z, rot, w, d, H);
    } else if (kind === 'condo') {
      const nf = Math.round((5 + ((r() * 10) | 0)) * hMul), FH = 3.2, H = nf * FH;
      const c = pickOf(r, CONDO), acc = pickOf(r, ACCENT);
      B('facade_condo', 0, 0, 0, d, H, w, c, facadeUV('condo', r));
      B('trim', 0, H, 0, d + 0.3, 1.0, w + 0.3, WHITE);
      if (hero) {
        shopFront(d / 2, w - 1.4, 0, 3.05, false);
        B('trim', f * (d / 2 + 1.3), 3.1, 0, 2.6, 0.2, Math.min(w - 2, 9), WHITE);
        for (let k = 1; k < nf; k++) {
          B('trim', f * (d / 2 + 0.75), k * FH - 0.12, 0, 1.5, 0.16, w - 1.2, WHITE, null, { ao: false });
          B('rail', f * (d / 2 + 1.47), k * FH + 0.04, 0, 0.05, 1.0, w - 1.2, WHITE, null, { ao: false });
        }
        if (r() < 0.6) B('trim', 0, 0, (r() < 0.5 ? -1 : 1) * (w / 2 + 0.06), d * 0.3, H + 0.8, 0.14, acc);
      }
      B('trim', (r() - 0.5) * d * 0.4, H + 1, (r() - 0.5) * w * 0.4, 3, 2.8, 3.5, WHITE);
      if (hero) rooftop(G, r, x, y, z, rot, w, d, H + 0.2);
      const cs = Math.cos(rot), sn = Math.sin(rot), tx = -f * d * 0.25, tz = w * 0.25;
      tpl(G, 'trim', T.cyl8, x + tx * cs + tz * sn, y + H + 1, z - tx * sn + tz * cs, 0, 1.1, 2.4, [METAL, METAL, METAL]);
    } else if (kind === 'tower') {
      const nf = Math.round((14 + ((r() * 34) | 0)) * hMul), FH = 3.8, H = nf * FH, P = 9;
      const tint = pickOf(r, TOWER), neon = pickOf(r, NEON), uv = facadeUV('tower', r);
      B('facade_condo', 0, 0, 0, d + 5, P, w + 5, CONCRETE, facadeUV('condo', r));
      if (hero) {
        shopFront((d + 5) / 2, w + 3.4, 0, 4.3, false);
        B('trim', f * ((d + 5) / 2 + 1.6), 4.4, 0, 3.2, 0.25, w * 0.6, WHITE);
      }
      B('trim', 0, P, 0, d + 5.3, 0.6, w + 5.3, WHITE);
      const H1 = H * (0.62 + r() * 0.2), H2 = H - H1;
      B('facade_tower', 0, P, 0, d, H1, w, tint, uv, { ao: false });
      const s2 = 0.72 + r() * 0.12;
      B('trim', 0, P + H1, 0, d + 0.4, 0.5, w + 0.4, WHITE, null, { ao: false });
      B('facade_tower', 0, P + H1, 0, d * s2, H2, w * s2, tint, uv, { ao: false });
      if (hero) {
        const n = Math.max(2, Math.floor(w / 6));
        for (let i = 0; i <= n; i++) B('trim', f * (d / 2 + 0.15), P, -w / 2 + (i * w) / n, 0.3, H1, 0.35, WHITE, null, { ao: false });
      }
      const top = P + H, dd = d * s2, ww = w * s2;
      B('trim', 0, top, 0, dd + 0.4, 2.6, ww + 0.4, WHITE, null, { ao: false });
      B('neon', dd / 2 + 0.22, top + 2.5, 0, 0.06, 0.08, ww + 0.4, neon, null, { ao: false });
      B('neon', -dd / 2 - 0.22, top + 2.5, 0, 0.06, 0.08, ww + 0.4, neon, null, { ao: false });
      B('neon', 0, top + 2.5, ww / 2 + 0.22, dd + 0.4, 0.08, 0.06, neon, null, { ao: false });
      B('neon', 0, top + 2.5, -ww / 2 - 0.22, dd + 0.4, 0.08, 0.06, neon, null, { ao: false });
      if (r() < 0.6) { B('trim', 0, top + 2.6, 0, 0.35, 10 + r() * 14, 0.35, WHITE, null, { ao: false }); }
      B('neon', 0, top + 2.6 + (r() < 0.6 ? 18 : 0.3), 0, 0.5, 0.5, 0.5, RED, null, { ao: false });
    } else if (kind === 'house') {
      const nf = r() < 0.6 ? 1 : 2, FH = 3.0, H = nf * FH, c = pickOf(r, HOUSE), acc = pickOf(r, ACCENT);
      B('facade_house', 0, 0, 0, d, H, w, c, facadeUV('house', r));
      tpl(G, 'trim', T.hipRoof, x, y + H, z, rot, d * 1.15, 2.4, [TERRA, TERRA, TERRA], 0.5, w * 1.15);
      B('trim', f * (d / 2 + 0.03), 0, w * 0.22, 0.06, 2.4, 3.0, WHITE, null, { ao: false });
      B('trim', f * (d / 2 + 0.03), 0, -w * 0.22, 0.06, 2.2, 1.0, acc, null, { ao: false });
      B('trim', f * (d / 2 + 1.6), 0, w * 0.22, 3.2, 0.06, 3.0, PLAZA, null, { ao: false });
      if (r() < 0.65) {
        B('trim', -f * (d / 2 + 3.4), 0, 0, 4.6, 0.12, Math.min(9, w - 1), WHITE, null, { ao: false, noTop: true });
        B('pool', -f * (d / 2 + 3.4), 0.12, 0, 4.0, 0.02, Math.min(8.4, w - 1.6), WHITE, null, { ao: false });
      }
    } else if (kind === 'classic') { // pre-war masonry: shop base, brick or limestone shaft, setbacks and cornices
      const nf = Math.round((10 + ((r() * 22) | 0)) * hMul), FH = 3.4, H = nf * FH, c = pickOf(r, MASONRY);
      const uv = facadeUV('brick', r);
      B('facade_condo', 0, 0, 0, d, 4.4, w, mul3(c, 0.85), facadeUV('condo', r));
      if (hero) {
        const bays = w > 14 ? 2 : 1;
        for (let i = 0; i < bays; i++) shopFront(d / 2, w / bays - 0.6, 0, 3.6, r() < 0.7, -w / 2 + (w / bays) * (i + 0.5));
      }
      const H1 = Math.min(H, 4.4 + (H - 4.4) * (0.62 + r() * 0.25));
      B('facade_brick', 0, 4.4, 0, d, H1 - 4.4, w, c, uv);
      B('trim', 0, H1, 0, d + 0.9, 0.9, w + 0.9, mul3(c, 1.15), null, { ao: false }); // cornice
      let top = H1;
      if (H > H1 + 6) {
        B('facade_brick', 0, H1 + 0.9, 0, d * 0.78, H - H1, w * 0.8, c, uv);
        top = H + 0.9;
        B('trim', 0, top, 0, d * 0.78 + 0.7, 0.7, w * 0.8 + 0.7, mul3(c, 1.15), null, { ao: false });
      }
      if (hero) for (let k = 1; k < 4 && k * 6 < H1; k++) B('trim', f * (d / 2 + 0.12), 4.4 + k * 10.2, 0, 0.24, 0.3, w + 0.1, mul3(c, 1.1), null, { ao: false });
      if (NY && r() < 0.7) { // the wooden water tank on its steel legs
        const cs = Math.cos(rot), sn = Math.sin(rot), lx = (r() - 0.5) * d * 0.3, lz = (r() - 0.5) * w * 0.3, X = x + lx * cs + lz * sn, Z = z - lx * sn + lz * cs, yb = top + 0.7;
        for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(G, 'trim', X, y + yb, Z, rot, a * 1.1, 0, b * 1.1, 0.14, 3.0, 0.14, DARK, null, { ao: false });
        tpl(G, 'trim', T.cyl, X, y + yb + 3.0, Z, 0, 1.6, 3.2, [col('#7a5a40'), C0, C0]);
        tpl(G, 'trim', T.hipRoof, X, y + yb + 6.2, Z, rot, 3.4, 1.2, [col('#4a3a2c'), C0, C0]);
      } else if (hero) rooftop(G, r, x, y, z, rot, w * 0.8, d * 0.78, top - 0.2);
    } else if (kind === 'brown') { // a narrow row house: brownstone or brick, stoop, bay or fire escape, cornice
      const nf = 3 + ((r() * 2) | 0) + (NY ? 1 : 0), FH = 3.3, H = nf * FH + 1.2, c = pickOf(r, BROWN);
      B('facade_brick', 0, 0, 0, d, H, w, c, facadeUV('brick', r));
      B('trim', 0, H, 0, d + 0.2, 0.25, w + 0.2, mul3(c, 0.8), null, { ao: false });
      B('trim', f * (d / 2 + 0.35), H - 0.8, 0, 0.7, 0.8, w + 0.05, mul3(c, 1.25), null, { ao: false }); // cornice
      if (!hero) return;
      if (NY) {
        for (let k = 0; k < 4; k++) B('trim', f * (d / 2 + 0.4 + k * 0.45), 0, -w * 0.25, 0.45, 1.6 - k * 0.4, 1.6, mul3(c, 0.9), null, { ao: false }); // the stoop
        for (let k = 1; k < nf; k++) { // fire escape
          B('trim', f * (d / 2 + 0.6), k * FH + 1.2, w * 0.18, 1.2, 0.06, w * 0.5, DARK, null, { ao: false });
          B('rail', f * (d / 2 + 1.18), k * FH + 1.26, w * 0.18, 0.04, 0.9, w * 0.5, DARK, null, { ao: false });
        }
      } else { // a Chicago bay window
        B('trim', f * (d / 2 + 0.55), 1.2, 0, 1.1, nf * FH - 0.6, w * 0.5, mul3(c, 1.08), null, { ao: false });
        B('glass', f * (d / 2 + 1.12), 1.6, 0, 0.04, nf * FH - 1.6, w * 0.42, WHITE);
      }
    } else if (kind === 'warehouse') { // flat-roofed shed: parapet, roll-up doors, a loading dock, clerestory glass
      const H = 7 + r() * 5, c = pickOf(r, [CONCRETE, col('#a8a090'), col('#8a5a44'), col('#c8c0b0'), col('#9aa4a8'), col('#7a6a5a')]);
      B('trim', 0, 0, 0, d, H, w, c);
      B('trim', 0, H, 0, d + 0.3, 0.7, w + 0.3, mul3(c, 0.82), null, { ao: false });
      B('glass', f * (d / 2 + 0.02), H - 2.4, 0, 0.04, 1.1, w - 2, WHITE, null, { ao: false });
      const nd = Math.max(1, Math.floor(w / 9));
      for (let i = 0; i < nd; i++) B('trim', f * (d / 2 + 0.04), 0, -w / 2 + (w / nd) * (i + 0.5), 0.08, 4.4, Math.min(4, w / nd - 1.5), col('#5a5e64'), null, { ao: false });
      if (hero) {
        B('trim', f * (d / 2 + 1.2), 0, 0, 2.4, 1.2, w * 0.6, CONCRETE, null, { ao: false });
        if (r() < 0.5) rooftop(G, r, x, y, z, rot, w, d, H + 0.7);
        if (r() < 0.4) { const cs = Math.cos(rot), sn = Math.sin(rot), tx = -f * d * 0.3, tz = w * 0.3; tpl(G, 'trim', T.cyl8, x + tx * cs + tz * sn, y + H + 0.7, z - tx * sn + tz * cs, 0, 1.4, 3.0, [METAL, METAL, METAL]); }
      }
    } else if (kind === 'shop') {
      const H = 4.8, c = pickOf(r, TEMP ? MASONRY : DECO);
      B('facade_deco', 0, 0, 0, d, H, w, c, [0, 0, 0.02, 0.98]);
      B('trim', 0, H, 0, d + 0.3, 1.1, w + 0.3, WHITE);
      rooftop(G, r, x, y, z, rot, w, d, H + 0.3);
      const units = Math.max(1, Math.round(w / 8)), uw = w / units;
      for (let i = 0; i < units; i++) {
        const uz = -w / 2 + uw * (i + 0.5);
        shopFront(d / 2, uw - 0.6, 0, 3.0, r() < 0.75, uz);
        sign(G, x, y, z, rot, f * (d / 2 + 0.05), 3.6, uz, Math.min(uw - 1.2, 5.5), 1.05, f, (r() * 16) | 0);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Terrain chunks
  // ---------------------------------------------------------------------------
  const N1 = RES + 1, NB = RES + 3;
  const hBuf = new Float32Array(NB * NB), dBuf = new Float32Array(NB * NB);
  const _cq = W.Q(), _q2 = W.Q();
  const CAG = {
    goldA: col(0xe9b45c), goldB: col(0xd99c4a), chap: col(0x7d8248), chapB: col(0x66763f), green: col(0x9fb35a),
    rock: col(0xb98a6c), rockB: col(0x9c7460), sand: col(0xf0dcb0), wetSand: col(0xcdb48a), dirt: col(0xd8ae7c),
  };
  const crisp = (v, at, w = 0.04) => sstep(at - w, at + w, v);

  function caGround(x, z, h, ny, d) {
    const v = 0.5 + 0.5 * noise(x / 40, z / 40), v2 = 0.5 + 0.5 * noise(x / 9, z / 9);
    let g = mix3(CAG.goldA, CAG.goldB, clamp(v * 0.8 + v2 * 0.3, 0, 1));
    const chap = crisp(noise(x / 230 + 7, z / 230 - 3) + 0.3 * noise(x / 55, z / 55), 0.15, 0.08);
    g = mix3(g, mix3(CAG.chap, CAG.chapB, v2), chap);
    g = mix3(g, CAG.green, crisp(noise(x / 900 - 20, z / 900), 0.45, 0.1) * 0.5);
    let c = mix3(g, mix3(CAG.rock, CAG.rockB, v2), sstep(0.8, 0.68, ny));
    if (h < 3.2) c = mix3(c, h < 0.7 ? CAG.wetSand : CAG.sand, sstep(3.2, 2.4, h));
    if (d < FLAT + 3) c = mix3(c, CAG.dirt, sstep(FLAT + 3, FLAT + 1.5, d));
    return [c, h > 2.4 && ny > 0.68 ? S.GROUND : S.NONE];
  }
  function sfGround(x, z, h, d, lx, lz, city) {
    const v = 0.5 + 0.5 * noise(x / 30, z / 30);
    const u = (x - W.roadXAtZ(z)) * W.OCEAN_SIDE, c0 = W.coastDist(z);
    if (h < WATER - 0.2) return [mix3(UNDER, MUD, clamp(h + 3, 0, 1) * 0.5), S.NONE];
    if (h < 0.7) return [WETSAND, S.NONE];
    if (u > c0 - 70 && h < 1.9) return NY ? [mix3(WALK, PLAZA, v), S.NONE] : [mix3(SAND, WETSAND, sstep(1.2, 0.8, h) * 0.6), S.NONE]; // NY: a stone esplanade on the river
    let c = mix3(LAWN, LAWN2, v), st = S.GROUND;
    if (city > 0) {
      const e = Math.min(lx, CHUNK - lx, lz, CHUNK - lz);
      const dist = W.districtAt(z);
      let k = null;
      if (e < K.GRID_HALF + 0.4) k = ASPHALT; else if (e < K.GRID_HALF + 2.6) k = WALK;
      else if (dist === 'downtown') k = mix3(PLAZA, WALK, v * 0.4);
      if (k) { c = mix3(c, k, city); if (city > 0.5) st = S.NONE; }
    }
    if (d < FLAT + 3) c = mix3(c, PLAZA, sstep(FLAT + 3, FLAT + 1.5, d));
    return [c, st];
  }

  function chunk(cx, cz, lod = 0) {
    const ox = cx * CHUNK, oz = cz * CHUNK, st = CHUNK / RES;
    W.ensureRoadZ(oz + CHUNK + K.CELL * 3);
    // the four street lines on the chunk's edges first: those samples are also the streets' profiles (world.js)
    const fill = (i, j) => { hBuf[j * NB + i] = W.heightAt(ox + (i - 1) * st, oz + (j - 1) * st, _cq); dBuf[j * NB + i] = _cq.d; };
    for (const j of [1, NB - 2]) for (let i = 0; i < NB; i++) fill(i, j);
    for (let j = 0; j < NB; j++) if (j !== 1 && j !== NB - 2) { fill(1, j); fill(NB - 2, j); }
    for (let j = 0; j < NB; j++) if (j !== 1 && j !== NB - 2) for (let i = 0; i < NB; i++) if (i !== 1 && i !== NB - 2) fill(i, j);
    const pos = new Float32Array(N1 * N1 * 3), nrm = new Float32Array(N1 * N1 * 3), cols = new Float32Array(N1 * N1 * 3), sea = new Float32Array(N1 * N1 * 2);
    const cityAt = (d) => sstep(44, 52, d);
    const inCity = W.inBox(ox + CHUNK / 2, oz + CHUNK / 2), cg = inCity ? cityGroundFn(cx, cz) : null;
    for (let j = 0; j < N1; j++) for (let i = 0; i < N1; i++) {
      const b = (j + 1) * NB + (i + 1), v = j * N1 + i, h = hBuf[b];
      pos[v * 3] = i * st; pos[v * 3 + 1] = h; pos[v * 3 + 2] = j * st;
      let nx = hBuf[b - 1] - hBuf[b + 1], ny = 2 * st, nz = hBuf[b - NB] - hBuf[b + NB];
      const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      nrm[v * 3] = nx; nrm[v * 3 + 1] = ny; nrm[v * 3 + 2] = nz;
      const x = ox + i * st, z = oz + j * st;
      let c, s;
      if (cg) [c, s] = cg(x, z, h, dBuf[b], ny);
      else {
        const dz = W.districtAt(z), isCity = dz !== 'coast' && dz !== 'causeway';
        [c, s] = CA && !isCity ? caGround(x, z, h, ny, dBuf[b]) : sfGround(x, z, h, dBuf[b], i * st, j * st, isCity ? cityAt(dBuf[b]) : 0);
      }
      cols[v * 3] = c[0]; cols[v * 3 + 1] = c[1]; cols[v * 3 + 2] = c[2];
      sea[v * 2] = s; sea[v * 2 + 1] = 0.5 + 0.5 * noise(x / 13, z / 13);
    }
    const idx = new Uint32Array(RES * RES * 6);
    let k = 0;
    for (let j = 0; j < RES; j++) for (let i = 0; i < RES; i++) {
      const a = j * N1 + i, b = a + 1, cc = a + N1, dd = cc + 1;
      idx[k++] = a; idx[k++] = cc; idx[k++] = b; idx[k++] = b; idx[k++] = cc; idx[k++] = dd;
    }
    const G = new Groups(ox, oz);
    const rr = mulberry32((cx * 73856093) ^ (cz * 19349663) ^ seed);
    const sample = (lx, lz) => { const gi = clamp(Math.round(lx / st), 0, RES), gj = clamp(Math.round(lz / st), 0, RES); return (gj + 1) * NB + (gi + 1); };
    if (inCity) cityChunk(G, rr, cx, cz, ox, oz, st, sample);
    else if (CA && W.districtAt(oz + CHUNK / 2) === 'coast') caPlants(G, rr, ox, oz, st, sample);
    else sfChunk(G, rr, cx, cz, ox, oz, st, sample);
    const { groups, transfer, foot, footS } = G.out();
    const terrain = { position: pos, normal: nrm, color: cols, aSea: sea, index: idx };
    transfer.push(pos.buffer, nrm.buffer, cols.buffer, sea.buffer, idx.buffer);
    return { msg: { type: 'chunk', cx, cz, ox, oz, terrain, groups, foot, footS }, transfer };
  }

  function caPlants(G, rr, ox, oz, st, sample, tries = 110) {
    for (let t = 0; t < tries; t++) {
      const lx = rr() * CHUNK, lz = rr() * CHUNK, x = ox + lx, z = oz + lz, b = sample(lx, lz);
      if (dBuf[b] < ROAD_EDGE + 4.5) continue;
      if (Math.abs(hBuf[b - 1] - hBuf[b + 1]) + Math.abs(hBuf[b - NB] - hBuf[b + NB]) > 2.4 * st) continue;
      const h = W.heightAt(x, z, _q2), d = dBuf[b], s = 0.75 + rr() * 0.6, rot = rr() * 6.283, rn = rr();
      const u = (x - W.roadXAtZ(z)) * W.OCEAN_SIDE;
      if (h < 3.4) continue;
      const chap = crisp(noise(x / 230 + 7, z / 230 - 3) + 0.3 * noise(x / 55, z / 55), 0.15);
      const euc = sstep(0.35, 0.6, noise(x / 420 - 30, z / 420 + 12));
      const coastal = sstep(W.coastDist(z) - 110, W.coastDist(z) - 30, u);
      const k = rr();
      const C = (a, b) => mix3(col(a), col(b), rr());
      if (coastal > 0.4 && k < 0.3) { tpl(G, 'props', T.cypress, x, h - 0.2, z, rot, s * 1.1, s, [col(0x5a4038), C(0x2f5f55, 0x3c6e5c), C0], rn); continue; }
      if (euc > 0.3 && k < 0.6) { tpl(G, 'props', T.euc, x, h - 0.2, z, rot, s, s * (0.9 + rr() * 0.4), [C0, C(0x7fa090, 0x94b098), col(0xe8dccb)], rn); continue; }
      if (d < 70 && rr() < 0.012) { tpl(G, 'props', rr() < 0.6 ? T.fanPalm : T.datePalm, x, h - 0.2, z, rot, s, s, [col(0x7a5444), C(0x3f7a4a, 0x4f8a50), col(0x5a3f30)], rn); continue; }
      if (rr() > 0.08 + chap * 0.6) continue;
      if (k < 0.55) tpl(G, 'props', T.shrub, x, h, z, rot, s * 1.2, s, [C0, C(0x5f7a3f, 0x7a8a48), C0], rn);
      else if (k < 0.72) tpl(G, 'props', T.yucca, x, h, z, rot, s * 1.2, s * 1.2, [C0, C(0x7fa07a, 0x9ab48a), C0], rn);
      else if (k < 0.86) tpl(G, 'props', T.oak, x, h - 0.2, z, rot, s, s, [col(0x4a352c), C(0x3f6a40, 0x2f5f48), C0], rn);
      else if (k < 0.95) tpl(G, 'props', T.sycamore, x, h - 0.2, z, rot, s, s, [C0, C(0x6f9a48, 0x88a850), col(0xe0d8c8)], rn);
      else tpl(G, 'props', T.yucca, x, h, z, rot, s * 1.1, s * 1.1, [C0, C(0x7fa07a, 0x9ab48a), C0], rn);
    }
  }
  const C0 = [0, 0, 0];

  // The back-street grid: every chunk edge in town is a two-lane street. Each chunk paves its west and
  // south edges (so every street is drawn exactly once) and the crossing at its south-west corner.
  const _gs = W.Q();
  function gridPt(x, z) { // a back-street point: in town, clear of the boulevard's buildings and the beach
    const y = W.heightAt(x, z, _gs);
    if (_gs.d < 47) return null;
    const dz = W.districtAt(z);
    if (dz === 'coast' || dz === 'causeway' || W.baseH(x, z) < 1.0) return null;
    if ((x - W.roadXAtZ(z)) * W.OCEAN_SIDE > W.coastDist(z) - 70) return null;
    return y;
  }
  function gridStreets(G, ox, oz) {
    const GH = K.GRID_HALF, STEPG = 4, YEL = col('#e8c25a');
    for (const along of ['z', 'x']) {
      for (let t = 0; t < CHUNK; t += STEPG) {
        const P = (u, a) => along === 'z' ? [ox + a, oz + u] : [ox + u, oz + a];
        const [xa, za] = P(t, 0), [xb, zb] = P(t + STEPG, 0);
        const ya = gridPt(xa, za), yb = gridPt(xb, zb);
        if (ya === null || yb === null) continue;
        const pa = (a) => { const [x, z] = P(t, a); return [x, ya + 0.05, z]; }, pb = (a) => { const [x, z] = P(t + STEPG, a); return [x, yb + 0.05, z]; };
        const uvA = t / 8, uvB = (t + STEPG) / 8;
        const flip = along === 'x'; // keep the quads facing up whichever way the street runs
        const Q4 = (mat, a0, a1, colr, lift = 0, uv = null) => {
          const v = [pa(a0), pb(a0), pb(a1), pa(a1)].map((p) => [p[0], p[1] + lift, p[2]]);
          if (flip) quad(G, mat, v[0], v[3], v[2], v[1], [0, 1, 0], uv && [uv[0], uv[3], uv[2], uv[1]], colr);
          else quad(G, mat, v[0], v[1], v[2], v[3], [0, 1, 0], uv, colr);
        };
        Q4('road2', -GH, GH, WHITE, 0, [[0, uvA], [0, uvB], [1, uvB], [1, uvA]]);
        if (t >= 12 && t < CHUNK - 12) { // four lanes: edge lines, dashed lane lines, double yellow centre
          for (const e of [-GH + 0.35, GH - 0.35]) Q4('paint', e - 0.07, e + 0.07, WHITE, 0.01);
          if (t % 8 === 0) for (const e of [-K.LANE * 2, K.LANE * 2]) Q4('paint', e - 0.07, e + 0.07, WHITE, 0.01);
          for (const e of [-0.14, 0.14]) Q4('paint', e - 0.06, e + 0.06, YEL, 0.01);
        }
      }
    }
    // zebra crossings on the four arms of the south-west corner's intersection
    const y0 = gridPt(ox, oz);
    if (y0 === null) return;
    for (const [ux, uz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const cx = ox + ux * 9.6, cz = oz + uz * 9.6;
      if (gridPt(ox + ux * 16, oz + uz * 16) === null) continue;
      for (let a = -GH + 0.6; a <= GH - 0.6; a += 0.9) {
        if (ux === 0) stripe(G, cx + a, cz - 1.4, cx + a, cz + 1.4, 0.44, WHITE);
        else stripe(G, cx - 1.4, cz + a, cx + 1.4, cz + a, 0.44, WHITE);
      }
    }
  }

  // Street and park trees per region: palms in LA and Miami, leafy street trees in Chicago and New York.
  const LM = createLandmarks({ THREE, W, box, tpl, quad, bake, col, FACADE, T, atlasQuad });
  const treeCols = (r, beach = false) => TEMP ? [col(0x4a3a30), mix3(col(0x4f7a3a), col(0x6f9040), r), col(0x3a3028)]
    : CA ? [col(0x7a5444), mix3(col(0x3f7a4a), col(0x4f8a50), r), col(0x5a3f30)]
    : beach ? [col(0x8a6a50), mix3(col(0x4a8a3a), col(0x63a048), r), col(0x6a4a2a)] : [col(0x9a8f84), mix3(col(0x3f8a4a), col(0x55a058), r), col(0x6a8a3a)];
  const streetTree = (r, beach = false) => TEMP ? T.street : CA ? T.fanPalm : beach || r < 0.5 ? T.coconut : T.royal;
  const parkTree = (r) => TEMP ? (r < 0.6 ? T.elm : T.street) : CA ? (r < 0.6 ? T.fanPalm : T.datePalm) : r < 0.5 ? T.royal : T.coconut;
  const isParkSide = (x, z) => W.districtAt(z) === 'park' && ((x - W.roadXAtZ(z)) * W.OCEAN_SIDE > 0) === CHI; // Grant Park lakeside, Central Park inland

  // South Florida: beach, mangroves, parks, and city blocks on a street grid away from the corridor.
  function sfChunk(G, rr, cx, cz, ox, oz, st, sample) {
    const zc = oz + CHUNK / 2, dist = W.districtAt(zc);
    const C = (a, b) => mix3(col(a), col(b), rr());
    const palmC = () => treeCols(rr());
    const STREET_PALM = streetTree(0.9);
    shoreDressing(G, rr, ox, oz, sample, true);
    if (dist === 'causeway' || dist === 'coast') return;
    // city blocks: the chunk is a block; streets run along its edges
    const okAt = (lx, lz) => {
      const b = sample(lx, lz), h = hBuf[b], d = dBuf[b], x = ox + lx, z = oz + lz;
      const u = (x - W.roadXAtZ(z)) * W.OCEAN_SIDE;
      return h > 1.0 && d > 48 && u < W.coastDist(z) - 72 && !W.landmarkNear(x, z, 4);
    };
    // street trees and lamps along this block's sidewalks
    for (let e = 0; e < 4; e++) for (let t = 8; t < CHUNK - 4; t += 16) {
      const SW = K.GRID_HALF + 1.2; // on the sidewalk beside the four-lane back street
      const lx = e === 0 ? SW : e === 1 ? CHUNK - SW : t, lz = e === 2 ? SW : e === 3 ? CHUNK - SW : t;
      if (!okAt(lx, lz)) continue;
      const b = sample(lx, lz);
      if (((t - 8) / 16 + e) % 2 === 0) tpl(G, 'props', STREET_PALM, ox + lx, hBuf[b] - 0.1, oz + lz, rr() * 6, 0.85 + rr() * 0.2, 0.75 + rr() * 0.25, palmC(), rr());
      else if (rr() < 0.5) {
        box(G, 'trim', ox + lx, hBuf[b], oz + lz, 0, 0, 0, 0, 0.16, 6.5, 0.16, METAL, null, { ao: false });
        box(G, 'neon', ox + lx, hBuf[b], oz + lz, 0, 0, 6.5, 0, 0.5, 0.25, 0.5, LAMP, null, { ao: false });
      }
    }
    // street furniture between the trees: hydrants, bins, news boxes, mailboxes, benches, bike racks
    for (let e = 0; e < 4; e++) for (let t = 16; t < CHUNK - 8; t += 16) {
      const SW = K.GRID_HALF + 0.9;
      const lx = e === 0 ? SW : e === 1 ? CHUNK - SW : t, lz = e === 2 ? SW : e === 3 ? CHUNK - SW : t;
      if (!okAt(lx, lz) || rr() < 0.25) continue;
      const b = sample(lx, lz), x = ox + lx, y = hBuf[b], z = oz + lz, rot = e < 2 ? 0 : Math.PI / 2, k = rr();
      const nx = e === 0 ? 1 : e === 1 ? -1 : 0, nz = e === 2 ? 1 : e === 3 ? -1 : 0; // facing the street
      if (k < 0.22) { tpl(G, 'trim', T.cyl, x, y, z, 0, 0.32, 0.62, [TEMP ? col('#c8a020') : col('#c0392b'), C0, C0]); box(G, 'trim', x, y + 0.62, z, 0, 0, 0, 0, 0.18, 0.1, 0.18, METAL, null, { ao: false }); }
      else if (k < 0.42) tpl(G, 'trim', T.cyl, x, y, z, 0, 0.5, 0.95, [col(NY ? '#2f5a3a' : '#3a3d42'), C0, C0]);
      else if (k < 0.58) for (let i = 0; i < 2 + ((rr() * 2) | 0); i++) box(G, 'trim', x - nz * i * 0.55, y, z + nx * i * 0.55, rot, 0, 0, 0, 0.45, 1.05, 0.42, pickOf(rr, [col('#c0392b'), col('#1f5fa8'), col('#f2c12e'), col('#2a8a4a'), WHITE]), null, { ao: false });
      else if (k < 0.7 && TEMP) { box(G, 'trim', x, y, z, rot, 0, 0, 0, 0.55, 1.1, 0.5, col('#1f4fa0'), null, { ao: false }); box(G, 'trim', x, y + 1.1, z, rot, 0, 0, 0, 0.55, 0.12, 0.5, col('#1f4fa0'), null, { ao: false }); }
      else if (k < 0.85) { // a bench with its back to the buildings
        box(G, 'trim', x, y + 0.42, z, rot, 0, 0, 0, 0.5, 0.06, 1.8, col('#6a4a32'), null, { ao: false });
        box(G, 'trim', x, y + 0.5, z, rot, -(nx + nz) * 0.22, 0, 0, 0.06, 0.45, 1.8, col('#6a4a32'), null, { ao: false });
        for (const s2 of [-0.75, 0.75]) box(G, 'trim', x, y, z, rot, 0, 0, s2, 0.45, 0.42, 0.08, DARK, null, { ao: false });
      } else for (let i = 0; i < 3; i++) box(G, 'trim', x - nz * (i - 1) * 0.7, y, z + nx * (i - 1) * 0.7, rot, 0, 0, 0, 0.06, 0.8, 0.6, METAL, null, { ao: false }); // bike rack hoops
    }
    // the grid intersection at this chunk's south-west corner: a signal pole and a street-name sign
    if (okAt(K.GRID_HALF + 1.0, K.GRID_HALF + 1.0)) {
      const lx = K.GRID_HALF + 1.0, b = sample(lx, lx), x = ox + lx, y = hBuf[b], z = oz + lx;
      box(G, 'trim', x, y, z, 0, 0, 0, 0, 0.18, 4.6, 0.18, DARK, null, { ao: false });
      box(G, 'trim', x, y + 3.2, z, 0, 0, 0, 0, 0.36, 1.0, 0.3, col('#2c3a2c'), null, { ao: false });
      for (const [dy, c] of [[0.78, '#ff3b30'], [0.5, '#ffb000'], [0.22, '#30d158']]) box(G, 'neon', x, y + 3.2 + dy - 0.1, z - 0.16, 0, 0, 0, 0, 0.16, 0.16, 0.02, mul3(col(c), dy > 0.7 ? 1 : 0.25), null, { ao: false });
      // the plates name the two streets that meet here, as the map does (a street not on the map, or with no plate in the atlas, gets none)
      const cellX = W.edgeOn(0, cx, cz) || W.edgeOn(0, cx, cz - 1) ? W.signCell(0, cx, x, z) : -1;
      const cellZ = W.edgeOn(1, cx, cz) || W.edgeOn(1, cx - 1, cz) ? W.signCell(1, cz, x, z) : -1;
      if (cellX >= 0) atlasQuad(G, 'streetsign', x, y, z, 0, 0, 4.2, 0, 1.6, 0.34, 1, cellX, 16, SROWS);
      if (cellZ >= 0) atlasQuad(G, 'streetsign', x, y, z, Math.PI / 2, 0, 4.5, 0, 1.6, 0.34, 1, cellZ, 16, SROWS);
      for (let k2 = 0; k2 < 2; k2++) { // manhole covers in the lanes
        const mx = ox + 20 + rr() * 30, mz = oz + (rr() < 0.5 ? -1.8 : 1.8);
        if (okAt(mx - ox, 12) && gridPt(mx, mz) !== null) manhole(G, mx, mz);
      }
    }
    const beachy = dist === 'deco' || dist === 'beach';
    gridStreets(G, ox, oz);
    const bigPark = isParkSide(ox + CHUNK / 2, oz + CHUNK / 2);
    const park = bigPark || noise(cx * 0.37 + 9.1, cz * 0.41 - 3.3) > 0.42 || beachy && noise(cx * 0.5, cz * 0.5) > 0.3;
    if (park) {
      for (let t = 0; t < (bigPark ? 26 : 14); t++) {
        const lx = 10 + rr() * 44, lz = 10 + rr() * 44;
        if (!okAt(lx, lz)) continue;
        const b = sample(lx, lz), x = ox + lx, z = oz + lz, k = rr();
        if (k < 0.2 && !TEMP) tpl(G, 'props', T.banyan, x, hBuf[b] - 0.2, z, rr() * 6, 0.8 + rr() * 0.3, 0.8 + rr() * 0.3, [col(0x6a5a4a), C(0x3a6a3a, 0x4a7a40), C0], rr());
        else if (k < 0.75) tpl(G, 'props', parkTree(rr()), x, hBuf[b] - 0.1, z, rr() * 6, 0.9 + rr() * 0.25, 0.85 + rr() * 0.3, palmC(), rr());
        else tpl(G, 'props', T.hedge, x, hBuf[b], z, rr() * 6, 2.4 + rr() * 2, 1, [C0, C(0x3f6a35, 0x4f7a3a), C0], rr(), 0.9 + rr() * 0.4);
      }
      if (TEMP) for (const lz of [20, 44]) { // park paths and benches
        if (!okAt(32, lz)) continue;
        const b = sample(32, lz);
        box(G, 'sidewalk', ox + 32, hBuf[b] + 0.02, oz + lz, 0, 0, 0, 0, 40, 0.04, 2.6, WHITE, null, { ao: false });
        box(G, 'trim', ox + 26, hBuf[b], oz + lz + 2, 0, 0, 0.42, 0, 1.8, 0.06, 0.45, col('#4a3a2a'), null, { ao: false });
      }
      return;
    }
    const lots = [];
    if (dist === 'downtown') { // [lx, lz, w (along z), d (along x)]: clear of the four-lane streets and their sidewalks
      const k2 = TEMP ? (rr() < 0.5 ? 'classic' : 'tower') : rr() < 0.5 ? 'tower' : 'condo';
      const q = rr();
      if (q < 0.3) lots.push([32, 32, 34, 34, TEMP && rr() < 0.4 ? 'classic' : 'tower']);
      else if (q < 0.65) { lots.push([21, 32, 34, 18, 'tower']); lots.push([43, 32, 34, 18, k2]); }
      else for (const [a, b] of [[21, 23], [43, 23], [21, 41], [43, 41]]) { // four narrower buildings: a varied street wall
        const kk = TEMP ? (rr() < 0.55 ? 'classic' : rr() < 0.5 ? 'tower' : 'shop') : rr() < 0.4 ? 'tower' : rr() < 0.7 ? 'condo' : 'shop';
        lots.push([a, b, 16.5, kk === 'tower' ? 13 : 18, kk, a < 32 ? -1 : 1]);
      }
    } else if (TEMP) { // rows of brownstones and three-flats facing the side streets
      for (const [lx, front] of [[18, -1], [46, 1]]) for (let lz = 15; lz <= 49; lz += 8.5) lots.push([lx, lz, 8.3, 14, rr() < 0.85 ? 'brown' : 'classic', front]);
    } else if (beachy) {
      for (const [a, b] of [[19, 19], [45, 19], [19, 45], [45, 45]]) lots.push([a, b, 18, 18, rr() < 0.6 ? 'deco' : 'condo']);
    } else {
      for (const [a, b] of [[19, 19], [45, 19], [19, 45], [45, 45]]) lots.push([a, b, 13, 12, rr() < 0.82 ? 'house' : 'condo']);
    }
    for (const [lx, lz, w, d, kind, fr] of lots) {
      if (!(okAt(lx - d / 2, lz - w / 2) && okAt(lx + d / 2, lz - w / 2) && okAt(lx - d / 2, lz + w / 2) && okAt(lx + d / 2, lz + w / 2))) continue;
      const b = sample(lx, lz), y = hBuf[b];
      const front = fr || (lx < CHUNK / 2 ? -1 : 1);
      const skyline = TEMP ? 1.0 + 1.1 * sstep(-0.2, 0.5, noise(cx * 0.21 + 4, cz * 0.19)) : 0.6 + 0.9 * sstep(-0.1, 0.6, noise(cx * 0.21 + 4, cz * 0.19));
      const hm = kind === 'tower' || kind === 'classic' ? skyline * (kind === 'classic' && dist !== 'downtown' ? 0.35 : 1) : kind === 'condo' ? 0.6 : 1;
      BLD(G, rr, ox + lx, y, oz + lz, 0, w, d, kind, front, hm, true);
      if (kind === 'house') {
        tpl(G, 'props', streetTree(rr()), ox + lx + front * (d / 2 + 2), y, oz + lz + w * 0.45, rr() * 6, 0.8, 0.7 + rr() * 0.3, palmC(), rr());
        tpl(G, 'props', T.hedge, ox + lx + front * (d / 2 + 1.2), y, oz + lz - w * 0.45, rr() * 6, 2.2, 1, [C0, C(0x3f6a35, 0x4f7a3a), C0], rr(), 1.1);
      }
    }
  }

  function shoreDressing(G, rr, ox, oz, sample, beachOK) { // shoreline & beach dressing (both the legacy grid and the city)
    const C = (a, b) => mix3(col(a), col(b), rr());
    const palmC = () => treeCols(rr());
    const cocoC = () => treeCols(rr(), true);
    const STREET_PALM = streetTree(0.9), BEACH_PALM = CA ? T.fanPalm : TEMP ? T.street : T.coconut;
    for (let t = 0; t < 70; t++) {
      const lx = rr() * CHUNK, lz = rr() * CHUNK, x = ox + lx, z = oz + lz, b = sample(lx, lz);
      const h = hBuf[b], d = dBuf[b];
      if (d < ROAD_EDGE + 6) continue;
      const u = (x - W.roadXAtZ(z)) * W.OCEAN_SIDE, c0 = W.coastDist(z);
      if (MIA && h > -0.6 && h < 0.7 && rr() < 0.5) { tpl(G, 'props', T.mangrove, x, h, z, rr() * 6, 0.8 + rr() * 0.5, 0.8 + rr() * 0.4, [col(0x5a4a3a), C(0x2f5a3a, 0x3f6a40), C0], rr()); continue; }
      if (!NY && beachOK && u > c0 - 70 && h > 0.7 && h < 1.9) { // the beach
        const k = rr();
        if (k < 0.08) tpl(G, 'props', BEACH_PALM, x, h - 0.1, z, rr() * 6, 0.9 + rr() * 0.3, 0.9 + rr() * 0.3, CA ? palmC() : cocoC(), rr());
        else if (k < 0.16 && u < c0 - 15) tpl(G, 'props', T.seagrape, x, h, z, rr() * 6, 1 + rr() * 0.4, 1, [C0, C(0x4a7a3a, 0x5f8a40), C0], rr());
        else if (k < 0.3 && u > c0 - 50) tpl(G, 'trim', T.umbrella, x, h, z, rr() * 6, 1, 1, [WHITE, pickOf(rr, ACCENT), pickOf(rr, DECO)], 0);
      }
    }
    if (!TEMP && rr() < 0.3) { // a lifeguard hut
      const lx = 10 + rr() * 44, lz = 10 + rr() * 44, x = ox + lx, z = oz + lz, b = sample(lx, lz), h = hBuf[b];
      const u = (x - W.roadXAtZ(z)) * W.OCEAN_SIDE, c0 = W.coastDist(z);
      if (u > c0 - 45 && u < c0 - 8 && h > 0.6 && h < 1.9 && dBuf[b] > 15) {
        tpl(G, 'trim', T.hut, x, h, z, W.OCEAN_SIDE > 0 ? -Math.PI / 2 : Math.PI / 2, 1, 1, [WHITE, pickOf(rr, DECO), pickOf(rr, ACCENT)], 0);
      }
    }
  }

  // ===========================================================================
  // The open city (design-2 §3): streets from the world lattice, nodes, furniture, parked cars,
  // cell-based lots and parks. Each chunk paves the edges it owns (its W and S edges) and the
  // node at its SW corner, and builds the lots whose centre lies inside it.
  // ===========================================================================
  const YEL = col('#e8c25a'), KERB = col('#a8a298'), RAILC = col('#8a9096');
  const PCAR = ['#c0392b', '#1f5fa8', '#f4f0e8', '#26282c', '#8a9096', '#2a8a4a', '#d8b02a', '#5a3a6a', '#b8b8b0', '#3a4a5a'].map(col);
  // lighter trees for the city's thousands of streets (detail-1 canopies, fewer fronds)
  const B8 = (r, sx, sy, sz, x, y, z) => ball(r, sx, sy, sz, x, y, z, 8);
  const LT = {
    street: bake([[stick(0.2, 0.12, 3.2, 0, 0, 0, 6), 0, 0], [B8(1.5, 1.1, 0.9, 1.1, 0, 5.0), 1, S.DECID], [B8(1.1, 1.1, 0.9, 1.0, 1.1, 4.4, 0.5), 1, S.DECID], [B8(1.0, 1.0, 0.9, 1.1, -1.0, 4.6, -0.5), 1, S.DECID]]),
    elm: bake([[stick(0.42, 0.26, 4.6, 0, 0, 0, 6), 0, 0], [B8(2.6, 1.3, 0.75, 1.3, 0, 7.4), 1, S.DECID], [B8(2.0, 1.2, 0.8, 1.1, 2.2, 6.6, 0.8), 1, S.DECID], [B8(1.9, 1.1, 0.8, 1.2, -2.1, 6.8, -0.9), 1, S.DECID]]),
    fanPalm: palm(13, 8, 3.0, 0.45, 1, 0.15, 0.6, 0.18, { head: 0.55, r0: 0.28, r1: 0.18, lite: true }),
    datePalm: palm(6.5, 11, 4.2, 0.55, 0.4, -0.25, 0.55, 0.22, { head: 0.65, r0: 0.4, r1: 0.32, lite: true }),
    royal: palm(14, 9, 4.2, 0.55, 0.15, 0.55, -0.25, 0.28, { shaft: 2.0, r0: 0.34, r1: 0.26, lite: true }),
    coconut: palm(9, 10, 3.8, 0.5, 2.4, 0.35, -0.55, 0.38, { r0: 0.25, r1: 0.18, lite: true }),
    banyan: bake([[stick(0.9, 0.6, 3.5, 0, 0, 0, 6), 0, 0], [B8(4.5, 1.5, 0.55, 1.5, 0, 5.6), 1, S.EVER], [B8(3.2, 1.4, 0.6, 1.4, 3.8, 5.0, 1.0), 1, S.EVER], [B8(3.0, 1.4, 0.6, 1.4, -3.6, 5.1, -1.2), 1, S.EVER]]),
  };
  const cStreetTree = (r) => (TEMP ? LT.street : CA ? LT.fanPalm : r < 0.5 ? LT.coconut : LT.royal);
  const cParkTree = (r) => (TEMP ? (r < 0.6 ? LT.elm : LT.street) : CA ? (r < 0.6 ? LT.fanPalm : LT.datePalm) : r < 0.5 ? LT.royal : LT.coconut);
  T.pcar = bake([
    [new THREE.BoxGeometry(4.3, 0.72, 1.8).translate(0, 0.66, 0), 0, 0, true],
    [new THREE.BoxGeometry(2.3, 0.58, 1.6).translate(-0.25, 1.3, 0), 1, 0, true],
    ...[[-1.35, -0.82], [-1.35, 0.82], [1.35, -0.82], [1.35, 0.82]].map(([a, b]) => [new THREE.BoxGeometry(0.62, 0.62, 0.26).translate(a, 0.31, b), 2, 0, true]),
  ]);
  // parked cars from B1's everyday fleet (fleet.js), pitched to the street; T.pcar (boxes) is the fallback
  T.pcars = null;
  try {
    if (FL.PARK_FLEET && FL.parkedCarParts && FL.pickParked) T.pcars = FL.PARK_FLEET.map(() => undefined); // baked on first use (keeps createGen fast)
  } catch (e) { console.warn('gen.js: parkedCarParts failed, using legacy parked cars:', e && e.message); T.pcars = null; }
  const pcarTpl = (i) => {
    if (T.pcars[i] === undefined) {
      const id = FL.PARK_FLEET[i];
      try { T.pcars[i] = bake(FL.parkedCarParts(THREE, (FL.FLEET && FL.FLEET.find((f) => f.id === id)) || id)); } catch (e) { T.pcars[i] = null; }
    }
    return T.pcars[i];
  };
  const PC_GLASS = col('#1c2228'), PC_TYRE = col('#141414');
  // a parked car at (x, z) facing `rot` (local +x forward). y = null: stand on the street surface and pitch
  // to its grade (sampled at the wheelbase ends); otherwise stand flat at y (lots on a level plinth).
  const PS = K.PARK_SCALE || 1;
  function parkedCar(G, x, y, z, rot, rr, dist = null) {
    let t = T.pcar, paint = null, hx = 2.2, hz = 0.95;
    if (T.pcars) {
      try {
        const p = FL.pickParked(rr, { region, district: dist, pool: 'parked' });
        if (p && p.i >= 0 && p.i < T.pcars.length && pcarTpl(p.i)) {
          t = T.pcars[p.i];
          if (p.color !== undefined && p.color !== null) paint = col(p.color);
          if (p.hl) { hx = Math.min(3.45, p.hl * PS); hz = Math.min(1.27, (p.hw || 0.95) * PS); }
          else if (p.spec && p.spec.L) { hx = Math.min(3.45, p.spec.L / 2 * PS); hz = Math.min(1.27, ((p.spec.W || 1.8) / 2 + 0.05) * PS); }
        }
      } catch (e) { t = T.pcar; }
    }
    if (!paint) paint = pickOf(rr, PCAR);
    let pitch = 0;
    if (y === null) {
      const cs = Math.cos(rot), sn = Math.sin(rot), yF = streetY(x + 1.6 * cs, z - 1.6 * sn), yB = streetY(x - 1.6 * cs, z + 1.6 * sn);
      y = (yF + yB) / 2 - 0.01; pitch = Math.atan2(yF - yB, 3.2);
    }
    const sc = t === T.pcar ? 1 : PS; // the baked fleet at K.PARK_SCALE; the legacy box fallback already has its own size
    tpl(G, 'trim', t, x, y, z, rot, sc, sc, [paint, PC_GLASS, PC_TYRE], 0.5, sc, pitch);
    pushS(G, x, z, rot, hx, hz);
  }
  const hAt = (x, z) => W.heightAt(x, z, _q2);
  const infoOf = (kind, idx, x, z) => W.lineInfoAt(kind, idx, x, z);
  // the paved surface height of a city street at (x, z): bridge decks, else the ground (lifted to meet the boulevard)
  // (one source of truth, shared with the physics: world.streetSurfaceY; G3)
  const streetY = (x, z) => W.streetSurfaceY(x, z);
  const xEdgeAt = (i, j) => W.edgeOn(0, i, j) || W.edgeOn(0, i, j - 1);
  const zEdgeAt = (i, j) => W.edgeOn(1, i, j) || W.edgeOn(1, i - 1, j);
  const halfX = (i, z) => infoOf(0, i, i * CHUNK, z).half, halfZ = (j, x) => infoOf(1, j, x, j * CHUNK).half;
  const roadD = (x, z) => { W.roadQuery(x, z, _q2); return _q2.d; };
  const sandAt = (x, z) => (x - W.roadXAtZ(z)) * W.OCEAN_SIDE > W.coastDist(z) - 70;
  const pushS = (G, x, z, rot, hx, hz) => G.footS.push(x, z, rot, hx, hz);

  // an up-facing quad as two triangles, each wound to face +y (degenerate ones are dropped), so the
  // clipped/collapsed corners at the boulevard edge never flip a triangle
  function quadUp(G, name, P4, U4, color) {
    const A = G.g(name), ox = G.ox, oz = G.oz;
    for (const [i0, i1, i2] of [[0, 1, 2], [0, 2, 3]]) {
      const a = P4[i0], b = P4[i1], c = P4[i2];
      const cy = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      if (Math.abs(cy) < 1e-7) continue;
      const ord = cy > 0 ? [i0, i1, i2] : [i0, i2, i1];
      for (const k of ord) { const p = P4[k], u = U4 ? U4[k] : [0, 0]; A.v(p[0] - ox, p[1], p[2] - oz, 0, 1, 0, u[0], u[1], color, 0, 0); }
    }
  }
  // the widest street crossing line `kind` at lattice node (i, j); 0 if none
  function crossHalf(kind, i, j) {
    let h = 0;
    if (kind === 0) { for (const ii of [i - 1, i]) if (W.edgeOn(1, ii, j)) h = Math.max(h, W.edgeInfo(1, ii, j).half); }
    else { for (const jj of [j - 1, j]) if (W.edgeOn(0, i, jj)) h = Math.max(h, W.edgeInfo(0, i, jj).half); }
    return h;
  }
  // one 4 m (or shorter) kerb piece between two kerb-line points a, b (x,z street edge; xo,zo outer edge; y street)
  const KR = 2.6, KH = 0.15, KERBTOP = col('#b8b2a8');
  function kerbPiece(G, a, b) {
    const ya = a.y, yb = b.y, nx = a.xo - a.x, nz = a.zo - a.z, nl = Math.hypot(nx, nz) || 1, n = [-nx / nl, 0, -nz / nl], no = [nx / nl, 0, nz / nl];
    quadUp(G, 'trim', [[a.x, ya + KH, a.z], [b.x, yb + KH, b.z], [b.xo, yb + KH, b.zo], [a.xo, ya + KH, a.zo]], null, KERBTOP);
    quad(G, 'trim', [a.x, ya - 0.03, a.z], [b.x, yb - 0.03, b.z], [b.x, yb + KH, b.z], [a.x, ya + KH, a.z], n, null, KERB);
    quad(G, 'trim', [a.xo, ya - 0.08, a.zo], [b.xo, yb - 0.08, b.zo], [b.xo, yb + KH, b.zo], [a.xo, ya + KH, a.zo], no, null, KERB);
  }
  const PAINT_LIFT = 0.026, TAPER = 12, MANHOLE = col('#3a3a3a');
  // a paint stripe from (x1,z1) to (x2,z2), w wide, lying on the street surface (sampled at both ends; G6)
  function stripe(G, x1, z1, x2, z2, w, colr) {
    const dx = x2 - x1, dz = z2 - z1, l = Math.hypot(dx, dz) || 1, nx = (-dz / l) * w / 2, nz = (dx / l) * w / 2, n = Math.max(1, Math.ceil(l / 2.2));
    let xa = x1, za = z1, ya = streetY(x1, z1) + PAINT_LIFT;
    for (let k = 1; k <= n; k++) { // long lines (stop lines, ladder rails) follow the surface in ≤2.2 m pieces
      const xb = x1 + (dx * k) / n, zb = z1 + (dz * k) / n, yb = streetY(xb, zb) + PAINT_LIFT;
      quadUp(G, 'paint', [[xa - nx, ya, za - nz], [xb - nx, yb, zb - nz], [xb + nx, yb, zb + nz], [xa + nx, ya, za + nz]], null, colr);
      xa = xb; za = zb; ya = yb;
    }
  }
  // a manhole cover: a flush dark disc in the paint layer, each rim vertex on the surface (G6: no more pucks)
  function manhole(G, x, z, r = 0.34) {
    const N = 10, yc = streetY(x, z) + PAINT_LIFT, rim = [];
    for (let k = 0; k <= N; k++) { const a = (k / N) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; rim.push([px, (k === N ? rim[0][1] : streetY(px, pz) + PAINT_LIFT), pz]); }
    for (let k = 0; k < N; k++) quadUp(G, 'paint', [[x, yc, z], rim[k], rim[k + 1], rim[k + 1]], null, MANHOLE);
  }

  // pave one lattice edge: asphalt (per-vertex on the shared street surface, G3/G4), paint by street type,
  // an arterial's sloped median with tapered noses (G8/G5), a bridge deck; the pavement is clipped exactly
  // at the boulevard's edge (G9), and narrows smoothly where the line's profile changes at a plain node (G5)
  function paveEdge(G, rr, kind, i, j, eOn, budget) {
    const x0 = i * CHUNK, z0 = j * CHUNK;
    const info = W.edgeInfo(kind, i, j), H = info.half;
    let t0 = 0, t1 = CHUNK, n0 = 0, n1 = 0; // n0/n1: half-width of the crossing street at each end (0 = no crossing)
    // where the line's profile changes at a node (an arterial ending, the box border): at a plain node the wider
    // edge narrows to the other over TAPER m; at a crossing the narrower x-edge widens to pave the whole node
    let hLo = H, hHi = H, sLo = 0, sHi = 0;
    if (kind === 0) {
      n0 = zEdgeAt(i, j) ? crossHalf(0, i, j) : 0;
      n1 = zEdgeAt(i, j + 1) ? crossHalf(0, i, j + 1) : 0;
      if (n0 && !W.edgeOn(0, i, j - 1)) t0 = -n0;
      if (n1 && !W.edgeOn(0, i, j + 1)) t1 = CHUNK + n1;
      if (W.edgeOn(0, i, j - 1)) { const h2 = W.edgeInfo(0, i, j - 1).half; hLo = n0 ? Math.max(H, h2) : Math.min(H, h2); sLo = n0; }
      if (W.edgeOn(0, i, j + 1)) { const h2 = W.edgeInfo(0, i, j + 1).half; hHi = n1 ? Math.max(H, h2) : Math.min(H, h2); sHi = n1; }
    } else {
      if (xEdgeAt(i, j)) { n0 = crossHalf(1, i, j); t0 = n0; }
      if (xEdgeAt(i + 1, j)) { n1 = crossHalf(1, i + 1, j); t1 = CHUNK - n1; }
      if (!n0 && W.edgeOn(1, i - 1, j)) hLo = Math.min(H, W.edgeInfo(1, i - 1, j).half);
      if (!n1 && W.edgeOn(1, i + 1, j)) hHi = Math.min(H, W.edgeInfo(1, i + 1, j).half);
      if (!n0 && zEdgeAt(i, j)) n0 = 0.01;
      if (!n1 && zEdgeAt(i + 1, j)) n1 = 0.01;
    }
    const P = (u, a) => (kind === 0 ? [x0 + a, z0 + u] : [x0 + u, z0 + a]);
    const tapLo = hLo !== H, tapHi = hHi !== H;
    const halfAt = (t) => {
      if (tapLo && t < sLo + TAPER) return t <= sLo ? hLo : lerp(hLo, H, smooth((t - sLo) / TAPER));
      if (tapHi && t > CHUNK - sHi - TAPER) return t >= CHUNK - sHi ? hHi : lerp(hHi, H, smooth((CHUNK - sHi - t) / TAPER));
      return H;
    };
    const Hmax = Math.max(H, hLo, hHi);
    const nL = Math.max(2, Math.ceil((2 * Hmax) / 3.6));
    const colA = (k, t) => { const h = halfAt(t); return -h + (2 * h * k) / nL; };
    // the boulevard: per lateral column, the interval of t that lies on its deck (null: none)
    let iv = null;
    if (kind === 1) {
      let near = false;
      for (let t = 0; t <= CHUNK && !near; t += 8) { const [x, z] = P(t, 0); if (roadD(x, z) < ROAD_EDGE + 24) near = true; }
      if (near) {
        iv = [];
        const inside = (t, a) => { const [x, z] = P(t, a); return roadD(x, z) < ROAD_EDGE; };
        const refine = (lo, hi, a) => { const s0 = inside(lo, a); for (let n = 0; n < 14; n++) { const m = (lo + hi) / 2; if (inside(m, a) === s0) lo = m; else hi = m; } return (lo + hi) / 2; };
        for (let k = 0; k <= nL; k++) {
          const a = colA(k, 32);
          let u0 = null, u1 = null, prevT = t0 - 1, prevIn = inside(prevT, a);
          if (prevIn) u0 = t0 - 2;
          for (let t = t0; t <= t1 + 1; t += 1) {
            const cur = inside(t, a);
            if (cur && !prevIn && u0 === null) u0 = refine(prevT, t, a);
            else if (!cur && prevIn && u0 !== null && u1 === null) u1 = refine(prevT, t, a);
            prevT = t; prevIn = cur;
          }
          if (u0 !== null && u1 === null) u1 = t1 + 2;
          iv.push(u0 === null ? null : [u0, u1]);
        }
        if (iv.every((v) => v === null)) iv = null;
        else for (let k = 0; k <= nL; k++) if (!iv[k]) { for (let d = 1; d <= nL; d++) { const v = iv[k - d] || iv[k + d]; if (v) { iv[k] = v; break; } } }
      }
    }
    const vMemo = new Map();
    const V = (t, k) => { // a pavement vertex on the shared surface
      const key = t * 64 + k;
      let v = vMemo.get(key);
      if (!v) { const [x, z] = P(t, colA(k, t)); v = [x, streetY(x, z), z]; vMemo.set(key, v); }
      return v;
    };
    // y on the pavement at (t, a), interpolated between the columns at that t (t is a step end)
    const surfY = (t, a) => {
      const h = halfAt(t), f = clamp(((a + h) / (2 * h)) * nL, 0, nL), k = Math.min(nL - 1, Math.floor(f));
      return lerp(V(t, k)[1], V(t, k + 1)[1], f - k);
    };
    const uvOf = (t, k) => [k / nL, t / 8];
    const strip = (k, tA1, tB1, tA2, tB2) => {
      if (tB1 - tA1 < 1e-3 && tB2 - tA2 < 1e-3) return;
      quadUp(G, 'road2', [V(tA1, k), V(tB1, k), V(tB2, k + 1), V(tA2, k + 1)], [uvOf(tA1, k), uvOf(tB1, k), uvOf(tB2, k + 1), uvOf(tA2, k + 1)], WHITE);
    };
    const steps = [];
    for (let t = t0; t < t1 - 0.01; t += 4) steps.push([t, Math.min(t + 4, t1)]);
    let railRun = null;
    const flushRail = () => {
      if (!railRun) return;
      const [ra, rb] = railRun, len = rb - ra;
      for (const side of [-1, 1]) {
        const [cxp, czp] = P((ra + rb) / 2, side * (H + 0.25));
        pushS(G, cxp, czp, 0, kind === 0 ? 0.25 : len / 2, kind === 0 ? len / 2 : 0.25);
      }
      railRun = null;
    };
    // the arterial's median: which steps carry it (clear of nodes, the boulevard, bridges)
    const clean = (ta, tb) => !iv || iv.every(([u0, u1]) => tb + 0.5 < u0 || ta - 0.5 > u1);
    const medOK = steps.map(([ta, tb]) => info.art && ta >= n0 + 8 && tb <= CHUNK - n1 - 8 && clean(ta, tb) && (!tapLo || ta >= sLo + TAPER) && (!tapHi || tb <= CHUNK - sHi - TAPER));
    for (let s = 0; s < steps.length; s++) if (medOK[s]) { const [ta, tb] = steps[s], [xm, zm] = P((ta + tb) / 2, 0); if (eOn === 2 && W.bridgeAt(xm, zm) !== null) medOK[s] = false; }
    let medRun = null;
    const flushMed = () => {
      if (!medRun) return;
      const [ma, mb] = medRun, [cxp, czp] = P((ma + mb) / 2, 0), len = mb - ma;
      pushS(G, cxp, czp, 0, kind === 0 ? 0.6 : len / 2, kind === 0 ? len / 2 : 0.6);
      medRun = null;
    };
    const MH = 0.18;
    for (let s = 0; s < steps.length; s++) {
      const [ta, tb] = steps[s];
      const [xa, za] = P(ta, 0), [xb, zb] = P(tb, 0), [xm, zm] = P((ta + tb) / 2, 0);
      const isClean = clean(ta, tb);
      if (iv) { // clip each column against the boulevard: the part before its deck and the part after
        let any = false;
        for (let k = 0; k < nL; k++) {
          const A = iv[k], B = iv[k + 1];
          if (!A) { strip(k, ta, tb, ta, tb); any = true; continue; }
          strip(k, Math.min(ta, A[0]), Math.min(tb, A[0]), Math.min(ta, B[0]), Math.min(tb, B[0]));
          strip(k, Math.max(ta, A[1]), Math.max(tb, A[1]), Math.max(ta, B[1]), Math.max(tb, B[1]));
          any = true;
        }
        if (!isClean || !any) { flushMed(); flushRail(); continue; }
      } else for (let k = 0; k < nL; k++) strip(k, ta, tb, ta, tb);
      const bm = eOn === 2 ? W.bridgeAt(xm, zm) : null;
      const ya = streetY(xa, za), yb = streetY(xb, zb);
      const pa = (a) => { const [x, z] = P(ta, a); return [x, ya, z]; }, pb = (a) => { const [x, z] = P(tb, a); return [x, yb, z]; };
      // a paint line along the edge at lateral a0..a1, on the pavement (G6)
      const paintL = (a0, a1, colr) => {
        // lifted by the pavement quad's twist too, so a straight line never dips under its triangulated surface
        const h = halfAt(ta), k = clamp(Math.floor(((a0 + h) / (2 * h)) * nL), 0, nL - 1);
        const tw = Math.abs(V(ta, k)[1] + V(tb, k + 1)[1] - V(tb, k)[1] - V(ta, k + 1)[1]), L = PAINT_LIFT + tw * 0.5;
        const [x1, z1] = P(ta, a0), [x2, z2] = P(tb, a0), [x3, z3] = P(tb, a1), [x4, z4] = P(ta, a1);
        quadUp(G, 'paint', [[x1, surfY(ta, a0) + L, z1], [x2, surfY(tb, a0) + L, z2], [x3, surfY(tb, a1) + L, z3], [x4, surfY(ta, a1) + L, z4]], null, colr);
      };
      if (bm !== null) { // bridge deck: slab sides, rails, piers and lamps
        for (const side of [-1, 1]) {
          const a = side * (H + 0.4);
          const s0 = pa(a), s1 = pb(a);
          quad(G, 'trim', [s0[0], s0[1] - 0.9, s0[2]], [s1[0], s1[1] - 0.9, s1[2]], [s1[0], s1[1] + 0.05, s1[2]], [s0[0], s0[1] + 0.05, s0[2]], kind === 0 ? [side, 0, 0] : [0, 0, side], null, CONCRETE);
          const [rx, rz] = P((ta + tb) / 2, side * (H + 0.25));
          box(G, 'trim', rx, (ya + yb) / 2, rz, kind === 0 ? 0 : Math.PI / 2, 0, 0, 0, 0.3, 0.55, tb - ta + 0.02, KERB, null, { ao: false });
          box(G, 'trim', rx, (ya + yb) / 2 + 0.95, rz, kind === 0 ? 0 : Math.PI / 2, 0, 0, 0, 0.12, 0.1, tb - ta + 0.02, RAILC, null, { ao: false });
        }
        { const u0 = pa(-H - 0.4), u1 = pb(-H - 0.4), u2 = pb(H + 0.4), u3 = pa(H + 0.4);
          const v = [u0, u1, u2, u3].map((p) => [p[0], p[1] - 0.9, p[2]]);
          quad(G, 'trim', v[0], v[1], v[2], v[3], [0, -1, 0], null, mul3(CONCRETE, 0.7)); }
        railRun = railRun ? [railRun[0], tb] : [ta, tb];
        if (railRun[1] - railRun[0] >= 32) flushRail();
        const tt = Math.round(ta + (kind === 0 ? z0 : x0));
        if (((tt % 32) + 32) % 32 === 0) {
          const [px, pz] = P(ta, 0), bed = W.baseH(px, pz);
          if (bed < ya - 3) for (const a of [-H * 0.6, H * 0.6]) { const [qx, qz] = P(ta, a); box(G, 'trim', qx, bed - 1.5, qz, kind === 0 ? 0 : Math.PI / 2, 0, 0, 0, 1.4, ya - 0.9 - bed + 1.5, 2.2, CONCRETE, null, { ao: false }); }
          const [lx, lz] = P(ta, (((tt / 32) & 1) ? 1 : -1) * (H + 0.25));
          box(G, 'trim', lx, ya + 0.5, lz, 0, 0, 0, 0, 0.16, 6.6, 0.16, METAL, null, { ao: false });
          box(G, 'neon', lx, ya + 0.5, lz, 0, 0, 6.6, 0, 0.5, 0.22, 0.5, LAMP, null, { ao: false });
        }
        continue;
      }
      flushRail();
      const nearNode = ta < n0 + 3 || tb > CHUNK - n1 - 3 || (tapLo && ta < sLo + TAPER) || (tapHi && tb > CHUNK - sHi - TAPER);
      if (nearNode) { flushMed(); continue; }
      if (info.art) {
        for (const e of [-H + 0.35, H - 0.35]) paintL(e - 0.07, e + 0.07, WHITE);
        if (!medOK[s]) for (const e of [-0.75, 0.75]) paintL(e - 0.06, e + 0.06, YEL);
        if (((ta / 4) & 1) === 0) for (const e of [-3.9, 3.9]) paintL(e - 0.07, e + 0.07, WHITE);
        for (const e of [-7.2, 7.2]) paintL(e - 0.06, e + 0.06, WHITE);
        if (medOK[s]) { // the raised, planted median: a sloped prism following the grade, with tapered noses
          const first = s === 0 || !medOK[s - 1], last = s === steps.length - 1 || !medOK[s + 1];
          const wA = first ? 0.12 : 0.6, wB = last ? 0.12 : 0.6, yA = surfY(ta, 0), yB = surfY(tb, 0);
          const c = (t, a, y) => { const [x, z] = P(t, a); return [x, y, z]; };
          const sgn = kind === 0 ? 1 : -1; // keep the side normals pointing outward whichever way the line runs
          quadUp(G, 'trim', [c(ta, -wA, yA + MH), c(tb, -wB, yB + MH), c(tb, wB, yB + MH), c(ta, wA, yA + MH)], null, LAWN2);
          for (const side of [-1, 1]) {
            const nrm = kind === 0 ? [side, 0, 0] : [0, 0, side];
            quad(G, 'trim', c(ta, side * wA, yA - 0.03), c(tb, side * wB, yB - 0.03), c(tb, side * wB, yB + MH), c(ta, side * wA, yA + MH), nrm, null, KERB);
          }
          if (first || last) { const t = first ? ta : tb, w = first ? wA : wB, y = first ? yA : yB, dir = (first ? -1 : 1) * sgn;
            quad(G, 'trim', c(t, -w, y - 0.03), c(t, w, y - 0.03), c(t, w, y + MH), c(t, -w, y + MH), kind === 0 ? [0, 0, dir * sgn] : [dir * sgn, 0, 0], null, KERB); }
          medRun = medRun ? [medRun[0], tb] : [ta, tb];
          if (medRun[1] - medRun[0] >= 32) flushMed();
          const [mx, mz] = P((ta + tb) / 2, 0);
          if (!first && !last && budget.trees > 0 && ((Math.round(ta + (kind === 0 ? z0 : x0)) % 16) + 16) % 16 === 0) {
            budget.trees--;
            tpl(G, 'props', TEMP ? LT.street : CA ? LT.fanPalm : LT.royal, mx, (yA + yB) / 2 + MH - 0.03, mz, rr() * 6, 0.8, 0.75 + rr() * 0.2, treeCols(rr()), rr());
          }
        } else flushMed();
      } else if (info.lanes.length === 2) { // local-4
        for (const e of [-H + 0.35, H - 0.35]) paintL(e - 0.07, e + 0.07, WHITE);
        const lw = (info.lanes[0] + info.lanes[1]) / 2; // the lane divider, halfway between the lane centres
        if (((ta / 4) & 1) === 0) for (const e of [-lw, lw]) paintL(e - 0.07, e + 0.07, WHITE);
        for (const e of [-0.14, 0.14]) paintL(e - 0.06, e + 0.06, YEL);
      } else { // local-2: a yellow centre line, parking lanes
        paintL(-0.07, 0.07, YEL);
        const pl = info.parking - 1.3; // the parking-lane line (2.6 m strips)
        for (const e of [-pl, pl]) paintL(e - 0.06, e + 0.06, WHITE);
      }
    }
    flushRail(); flushMed();
    // kerbs along both sides: they stop for a crossing arm (cityNode draws the corner return), run through a
    // plain node, and wrap the far side of a T or an L; never on a bridge or into the boulevard's kerb zone
    const eH = (k2, a, b) => (W.edgeOn(k2, a, b) ? W.edgeInfo(k2, a, b).half : 0);
    for (const side of [-1, 1]) {
      let tS, tE;
      if (kind === 0) {
        const hb = eH(1, side > 0 ? i : i - 1, j), ht = eH(1, side > 0 ? i : i - 1, j + 1);
        tS = hb ? hb + KR : W.edgeOn(0, i, j - 1) ? 0 : -n0;
        tE = ht ? CHUNK - ht - KR : W.edgeOn(0, i, j + 1) ? CHUNK : CHUNK + n1;
      } else {
        const hw = eH(0, i, side > 0 ? j : j - 1), he = eH(0, i + 1, side > 0 ? j : j - 1), HXw = crossHalf(1, i, j), HXe = crossHalf(1, i + 1, j);
        tS = hw ? HXw + KR : W.edgeOn(1, i - 1, j) ? 0 : -HXw;
        tE = he ? CHUNK - HXe - KR : W.edgeOn(1, i + 1, j) ? CHUNK : CHUNK + HXe;
      }
      const pts = [];
      for (let t = tS; t < tE - 0.05; t = Math.min(tE, Math.floor(t / 4 + 1e-6) * 4 + 4)) pts.push(t);
      pts.push(tE);
      let prev = null;
      for (const t of pts) {
        const h = halfAt(clamp(t, 0, CHUNK)), [x, z] = P(t, side * h), [xo, zo] = P(t, side * (h + 0.18));
        const ok = roadD(x, z) > ROAD_EDGE + SIDEWALK + 1.5 && W.bridgeAt(x, z) === null;
        const cur = ok ? { x, z, xo, zo, y: streetY(x, z) } : null;
        if (prev && cur) kerbPiece(G, prev, cur, side * (kind === 0 ? 1 : -1) * (kind === 0 ? 1 : 1), kind);
        prev = cur;
      }
    }
    return { info, n0, n1, x0, z0, P };
  }

  // the node at a chunk's SW corner: zebras, stop lines, signals or stop signs, street-name plates
  function cityNode(G, rr, cx, cz) {
    const X = cx * CHUNK, Z = cz * CHUNK;
    const arms = [[0, 1, W.edgeOn(0, cx, cz)], [0, -1, W.edgeOn(0, cx, cz - 1)], [1, 0, W.edgeOn(1, cx, cz)], [-1, 0, W.edgeOn(1, cx - 1, cz)]].filter((a) => a[2]);
    // a real junction only: a street straight through a lattice point (NY's 64 m z-lines between 256 m avenues) has no crossing
    if (arms.length < 2 || !arms.some((a) => a[0] === 0) || !arms.some((a) => a[0] !== 0) || roadD(X, Z) < 30 || W.bridgeAt(X, Z) !== null) return;
    const ix = infoOf(0, cx, X, Z + 1), iz = infoOf(1, cz, X + 1, Z), hx = ix.street ? ix.half : K.GRID_HALF, hz = iz.street ? iz.half : K.GRID_HALF;
    { // kerb returns at each corner between two arms, with the asphalt fillet inside the curve
      const HX = crossHalf(1, cx, cz);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        if (!W.edgeOn(0, cx, sz > 0 ? cz : cz - 1) || !W.edgeOn(1, sx > 0 ? cx : cx - 1, cz)) continue;
        const HZ = W.edgeInfo(1, sx > 0 ? cx : cx - 1, cz).half, ccx = X + sx * (HX + KR), ccz = Z + sz * (HZ + KR);
        const arc = [];
        for (let k = 0; k <= 4; k++) {
          const u = (k / 4) * Math.PI / 2, dx = -sx * Math.cos(u), dz = -sz * Math.sin(u); // from (-sx, 0) round to (0, -sz)
          const x = ccx + dx * KR, z = ccz + dz * KR;
          arc.push({ x, z, xo: ccx + dx * (KR - 0.18), zo: ccz + dz * (KR - 0.18), y: streetY(x, z) });
        }
        const cxp = X + sx * HX, czp = Z + sz * HZ, cy = streetY(cxp, czp);
        for (let k = 0; k < 4; k++) {
          kerbPiece(G, arc[k], arc[k + 1]);
          quadUp(G, 'road2', [[cxp, cy, czp], [arc[k].x, arc[k].y, arc[k].z], [arc[k + 1].x, arc[k + 1].y, arc[k + 1].z], [arc[k + 1].x, arc[k + 1].y, arc[k + 1].z]], null, WHITE);
        }
      }
    }
    for (const [ux, uz] of arms) {
      const along = ux === 0, armH = along ? hx : hz, crossH = along ? hz : hx;
      const c = crossH + 1.8, ccx = X + ux * c, ccz = Z + uz * c;
      // zebra stripes, each lying on the surface (G6); an arterial gets the wider "ladder" crossing
      const art = (along ? ix : iz).art, sw = art ? 0.5 : 0.44, sl = art ? 1.7 : 1.4, step = art ? 1.0 : 0.9;
      for (let a = -armH + 0.6; a <= armH - 0.6; a += step) {
        if (along) stripe(G, ccx + a, ccz - sl, ccx + a, ccz + sl, sw, WHITE);
        else stripe(G, ccx - sl, ccz + a, ccx + sl, ccz + a, sw, WHITE);
      }
      if (art) for (const o of [-sl - 0.1, sl + 0.1]) { // ladder rails
        if (along) stripe(G, ccx - armH + 0.4, ccz + o, ccx + armH - 0.4, ccz + o, 0.2, WHITE);
        else stripe(G, ccx + o, ccz - armH + 0.4, ccx + o, ccz + armH - 0.4, 0.2, WHITE);
      }
      // stop line across the incoming (right-hand) lanes; right of the incoming heading = (-uz, ux)
      const s = crossH + 3.4, rx = -uz, rz = ux, sx = X + ux * s, sz = Z + uz * s;
      stripe(G, sx + rx * 0.3, sz + rz * 0.3, sx + rx * (armH - 0.3), sz + rz * (armH - 0.3), 0.5, WHITE);
      if (armH > 6 && (along ? ix : iz).art) { // turn arrows in the incoming lanes at signalised arterial approaches
        for (const lane of [2.25, 5.55]) {
          const bx = X + ux * (s + 6) + rx * lane, bz = Z + uz * (s + 6) + rz * lane;
          stripe(G, bx + ux * 2.4, bz + uz * 2.4, bx + ux * 0.6, bz + uz * 0.6, 0.18, WHITE); // the shaft (pointing at the node)
          const hx2 = bx + ux * 0.6, hz2 = bz + uz * 0.6, tipx = bx - ux * 0.5, tipz = bz - uz * 0.5;
          const yh = streetY(hx2, hz2) + PAINT_LIFT, yt = streetY(tipx, tipz) + PAINT_LIFT;
          quadUp(G, 'paint', [[hx2 + rx * 0.45, yh, hz2 + rz * 0.45], [tipx, yt, tipz], [tipx, yt, tipz], [hx2 - rx * 0.45, yh, hz2 - rz * 0.45]], null, WHITE);
        }
      }
    }
    const signal = ix.art || iz.art || (ix.lanes.length === 2 && iz.lanes.length === 2);
    const px = X - (hx + 1.3), pz = Z - (hz + 1.3), py = hAt(px, pz);
    const cellX = W.signCell(0, cx, X, Z), cellZ = W.signCell(1, cz, X, Z);
    if (signal) {
      // heads hang with a 4.6 m (15 ft) clearance over the wider streets
      box(G, 'trim', px, py, pz, 0, 0, 0, 0, 0.2, 6.0, 0.2, DARK, null, { ao: false });
      const armLen = Math.min(9, (ix.art ? hz : hx) + 1);
      box(G, 'trim', px, py, pz, 0, armLen / 2, 5.8, 0, armLen, 0.14, 0.14, DARK, null, { ao: false });
      for (const [hx2, hz2] of [[armLen * 0.55, 0], [armLen - 0.3, 0], [0, 0.3]]) {
        box(G, 'trim', px + hx2, py + 4.6, pz + hz2, 0, 0, 0, 0, 0.36, 1.0, 0.3, col('#2c3a2c'), null, { ao: false });
        for (const [dy, c] of [[0.78, '#ff3b30'], [0.5, '#ffb000'], [0.22, '#30d158']]) box(G, 'neon', px + hx2, py + 4.6 + dy - 0.1, pz + hz2 + 0.16, 0, 0, 0, 0, 0.16, 0.16, 0.02, mul3(col(c), dy > 0.7 ? 1 : 0.25), null, { ao: false });
      }
      if (cellX >= 0) atlasQuad(G, 'streetsign', px, py, pz, 0, 0, 3.4, 0, 1.6, 0.34, 1, cellX, 16, SROWS);
      if (cellZ >= 0) atlasQuad(G, 'streetsign', px, py, pz, Math.PI / 2, 0, 3.75, 0, 1.6, 0.34, 1, cellZ, 16, SROWS);
      pushS(G, px, pz, 0, 0.2, 0.2);
    } else {
      for (const [ux, uz] of arms) { // a stop sign on the right-hand corner of each arm
        const along = ux === 0, armH = along ? hx : hz, crossH = along ? hz : hx, rx = -uz, rz = ux;
        const sx = X + ux * (crossH + 2.2) + rx * (armH + 1.0), sz = Z + uz * (crossH + 2.2) + rz * (armH + 1.0), sy = hAt(sx, sz);
        box(G, 'trim', sx, sy, sz, 0, 0, 0, 0, 0.08, 2.3, 0.08, METAL, null, { ao: false });
        const rot = Math.atan2(ux, uz); // the plate faces traffic coming in along -u
        box(G, 'trim', sx, sy, sz, rot, 0, 2.05, 0.06, 0.75, 0.75, 0.04, col('#c8201c'), null, { ao: false });
        box(G, 'trim', sx, sy, sz, rot, 0, 2.3, 0.085, 0.5, 0.18, 0.01, WHITE, null, { ao: false });
      }
      box(G, 'trim', px, py, pz, 0, 0, 0, 0, 0.1, 3.4, 0.1, METAL, null, { ao: false });
      if (cellX >= 0) atlasQuad(G, 'streetsign', px, py, pz, 0, 0, 2.9, 0, 1.6, 0.34, 1, cellX, 16, SROWS);
      if (cellZ >= 0) atlasQuad(G, 'streetsign', px, py, pz, Math.PI / 2, 0, 3.25, 0, 1.6, 0.34, 1, cellZ, 16, SROWS);
    }
    for (let k = 0; k < 2; k++) { // manholes in the lanes: flush discs
      const [ux, uz] = arms[k], o = (ux === 0 ? hz : hx) + 8 + rr() * 20, mx = X + ux * o + uz * 1.8, mz = Z + uz * o - ux * 1.8;
      manhole(G, mx, mz);
    }
  }

  // sidewalk furniture, bus shelters and parked cars along one owned edge
  function edgeDressing(G, rr, kind, i, j, eOn, pe, dist, budget) {
    const { info, n0, n1, P } = pe, H = info.half;
    const lineK = kind ? j : i;
    const okSide = (x, z) => !W.landmarkNear(x, z, 1) && W.waterD(x, z) > W.WET && !sandAt(x, z) && roadD(x, z) > ROAD_EDGE + SIDEWALK + 2 && W.bridgeAt(x, z) === null;
    const STREET_TREE = cStreetTree(0.9);
    for (const side of [-1, 1]) {
      // trees and lamps at the kerb, every 16 m
      for (let t = 8; t < CHUNK; t += 16) {
        if (t < n0 + 7 || t > CHUNK - n1 - 7) continue;
        const [x, z] = P(t, side * (H + 1.0));
        if (!okSide(x, z) || W.rowHit(x, z, -1.5) && Math.abs(kind ? z - j * CHUNK : x - i * CHUNK) > H + 3) continue;
        const y = hAt(x, z), k2 = ((t / 16) | 0) + (side > 0 ? 1 : 0) + lineK;
        if (k2 % 2 === 0 && dist !== 'industrial') { if (budget.trees-- > 0) tpl(G, 'props', STREET_TREE, x, y - 0.1, z, rr() * 6, 0.85 + rr() * 0.2, 0.75 + rr() * 0.25, treeCols(rr()), rr()); }
        else {
          box(G, 'trim', x, y, z, 0, 0, 0, 0, 0.16, 6.5, 0.16, METAL, null, { ao: false });
          box(G, 'neon', x, y, z, 0, 0, 6.5, 0, 0.5, 0.25, 0.5, LAMP, null, { ao: false });
        }
      }
      // hydrants, bins, news boxes, benches, bike racks, meters, bollards
      for (let t = 16; t < CHUNK - 4; t += 16) {
        if (t < n0 + 9 || t > CHUNK - n1 - 9 || rr() < 0.35) continue;
        const [x, z] = P(t, side * (H + 0.9));
        if (!okSide(x, z)) continue;
        const y = hAt(x, z), rot = kind === 0 ? 0 : Math.PI / 2, k = rr();
        const nx = kind === 0 ? -side : 0, nz = kind === 0 ? 0 : -side; // facing the street
        if (k < 0.2) { tpl(G, 'trim', T.cyl, x, y, z, 0, 0.32, 0.62, [TEMP ? col('#c8a020') : col('#c0392b'), C0, C0]); }
        else if (k < 0.38) tpl(G, 'trim', T.cyl, x, y, z, 0, 0.5, 0.95, [col(NY ? '#2f5a3a' : '#3a3d42'), C0, C0]);
        else if (k < 0.52) for (let q = 0; q < 2; q++) box(G, 'trim', x - nz * q * 0.55, y, z + nx * q * 0.55, rot, 0, 0, 0, 0.45, 1.05, 0.42, pickOf(rr, [col('#c0392b'), col('#1f5fa8'), col('#f2c12e'), WHITE]), null, { ao: false });
        else if (k < 0.66 && (dist === 'core' || dist === 'mid') && info.parking) { for (let q = 0; q < 3; q++) { const o = (q - 1) * 6.2; box(G, 'trim', x + (kind ? o : 0), y, z + (kind ? 0 : o), 0, 0, 0, 0, 0.1, 1.2, 0.1, DARK, null, { ao: false }); } }
        else if (k < 0.8) {
          box(G, 'trim', x, y + 0.42, z, rot, 0, 0, 0, 0.5, 0.06, 1.8, col('#6a4a32'), null, { ao: false });
          box(G, 'trim', x, y + 0.5, z, rot, (kind === 0 ? side : side) * 0.22, 0, 0, 0.06, 0.45, 1.8, col('#6a4a32'), null, { ao: false });
        } else if (dist === 'core') for (let q = 0; q < 3; q++) box(G, 'trim', x - nz * (q - 1) * 1.6, y, z + nx * (q - 1) * 1.6, 0, 0, 0, 0, 0.3, 0.9, 0.3, CONCRETE, null, { ao: false });
        else for (let q = 0; q < 3; q++) box(G, 'trim', x - nz * (q - 1) * 0.7, y, z + nx * (q - 1) * 0.7, rot, 0, 0, 0, 0.06, 0.8, 0.6, METAL, null, { ao: false });
      }
      // a bus shelter on every third arterial block
      if (info.art && side > 0 && W.hash2(i, j, kind + 9) < 0.34) {
        const [x, z] = P(32, side * (H + 1.6));
        if (okSide(x, z)) {
          const y = hAt(x, z), rot = kind === 0 ? 0 : Math.PI / 2, s2 = kind === 0 ? side : -side;
          box(G, 'trim', x, y, z, rot, 0, 2.5, 0, 1.6, 0.1, 3.6, METAL, null, { ao: false });
          box(G, 'rail', x, y, z, rot, s2 * 0.75, 0.1, 0, 0.04, 2.3, 3.4, WHITE, null, { ao: false });
          for (const zz of [-1.7, 1.7]) box(G, 'trim', x, y, z, rot, s2 * 0.75, 0, zz, 0.08, 2.5, 0.08, METAL, null, { ao: false });
          box(G, 'trim', x, y, z, rot, s2 * 0.5, 0.42, 0, 0.35, 0.06, 2.6, METAL, null, { ao: false });
          box(G, 'neon', x, y, z, rot, -s2 * 0.6, 2.3, 2.0, 0.05, 0.5, 0.5, col('#2a6ad8'), null, { ao: false });
          pushS(G, x, z, rot, 0.8, 1.8);
        }
      }
      // parked cars in the parking lane
      if (!info.parking || eOn !== 1) continue;
      const fill = info.art ? 0.5 : dist === 'core' ? 0.4 : dist === 'mid' ? 0.7 : dist === 'industrial' ? 0.35 : 0.55;
      for (let t = n0 + 12.4; t + 3.5 < CHUNK - n1 - 12; t += 7.0) { // 7.0 m stalls for the 1.15x parked fleet
        if (budget.pcars <= 0) return;
        if (rr() > fill) continue;
        const tc = t + 3.5, [x, z] = P(tc, side * info.parking);
        if (!okSide(x, z)) continue;
        // drive on the right: on an x-line +x side faces +z; on a z-line -z side faces +x
        const rot = kind === 0 ? (side > 0 ? -Math.PI / 2 : Math.PI / 2) : (side < 0 ? 0 : Math.PI);
        parkedCar(G, x, null, z, rot, rr, dist);
        budget.pcars--;
      }
    }
  }

  // lots for one lattice cell (SX x SZ), deterministic; every chunk that overlaps the cell recomputes it
  const RECIPE = {
    core: { kinds: TEMP ? [['tower', 0.55], ['classic', 0.3], ['shop', 0.15]] : [['tower', 0.55], ['condo', 0.3], ['shop', 0.15]], w: [16, 34], d: [13, 34], gap: 0.2 },
    mid: { kinds: [['shop', 0.35], ['condo', 0.3], [TEMP ? 'classic' : 'deco', 0.2], ['brown', 0.15]], w: [10, 24], d: [14, 22], gap: 0.3 },
    resid: { kinds: CA || MIA ? [['house', 0.8], ['condo', 0.2]] : NY ? [['brown', 0.85], ['classic', 0.15]] : [['house', 0.8], ['brown', 0.2]], w: [10.5, 16], d: [12, 18], gap: 5 },
    industrial: { kinds: [['warehouse', 0.6], ['shop', 0.2], ['yard', 0.2]], w: [30, 52], d: [25, 40], gap: 4 },
    beach: { kinds: MIA ? [['deco', 0.6], ['condo', 0.4]] : [['shop', 0.4], ['house', 0.4], ['deco', 0.2]], w: [14, 22], d: [14, 20], gap: 0.3 },
  };
  const pickKind = (r, kinds) => { let q = r(); for (const [k, p] of kinds) { if ((q -= p) < 0) return k; } return kinds[0][0]; };
  const cellCache = new Map();
  function cellLots(bi, bj, sx = W.GRID.SX) {
    const ck = (bi * 131072 + bj) * 2 + (sx === W.GRID.SX ? 0 : 1);
    if (cellCache.has(ck)) return cellCache.get(ck);
    const out = cellLotsRaw(bi, bj, sx);
    if (cellCache.size > 400) cellCache.clear();
    cellCache.set(ck, out);
    return out;
  }
  function cellLotsRaw(bi, bj, SXc) {
    const SZc = W.GRID.SZ, x0 = bi * SXc, x1 = x0 + SXc, z0 = bj * SZc, z1 = z0 + SZc;
    const xc = (x0 + x1) / 2, zc = (z0 + z1) / 2, out = [];
    let dist = W.districtAt2(xc, zc);
    if (dist === 'water' || (dist === 'park' && SXc > SZc)) { // a cell on the shore (or a wide cell half in a park): zone it by its built part
      for (const f of [0.25, 0.75, 0.1, 0.9]) { const d2 = SXc > SZc ? W.districtAt2(x0 + SXc * f, zc) : W.districtAt2(xc, z0 + SZc * f); if (d2 !== 'water' && d2 !== 'park') { dist = d2; break; } }
    }
    if (dist === 'water' || dist === 'hills' || dist === 'rural') return out;
    if (dist === 'park') return out;
    const flav = W.flavourAt(xc, zc);
    const r = mulberry32((Math.imul(bi, 73856093) ^ Math.imul(bj, 19349663) ^ seed ^ 0x1077) >>> 0);
    const nI = SXc / CHUNK, iW = x0 / CHUNK, iE = x1 / CHUNK;
    const anyZ = (j) => { for (let k = 0; k < nI; k++) if (W.edgeOn(1, iW + k, j)) return true; return false; };
    const on = { W: W.edgeOn(0, iW, bj) > 0, E: W.edgeOn(0, iE, bj) > 0, S: anyZ(bj), N: anyZ(bj + 1) };
    const rowX = (i) => infoOf(0, i, i * CHUNK, zc).half + K.WALK, rowZ = (j) => infoOf(1, j, xc, j * CHUNK).half + K.WALK;
    const ax0 = x0 + (on.W ? rowX(iW) + 0.8 : 1.5), ax1 = x1 - (on.E ? rowX(iE) + 0.8 : 1.5), az0 = z0 + (on.S ? rowZ(bj) + 0.8 : 1.5), az1 = z1 - (on.N ? rowZ(bj + 1) + 0.8 : 1.5);
    if (ax1 - ax0 < 16 || az1 - az0 < 16) return out;
    const sk = W.skyline(xc, zc);
    const hTall = lerp(0.35, NY ? 1.6 : CHI ? 1.35 : 1.05, sk);
    if (dist === 'beach' && !MIA && !CA) dist = 'resid';
    const rec = RECIPE[dist] || RECIPE.resid;
    const push = (x, z, rot, w, d, kind, front, hm) => out.push({ x, z, rot, w, d, kind, front, hm, seed: (r() * 1e9) | 0, dist, flav });
    if (SXc === CHUNK) { // special uses take the whole cell: a plaza, a parking lot, a gas station
      const roll = r(), art = (on.W && infoOf(0, iW, x0, zc).art) || (on.E && infoOf(0, iE, x1, zc).art) || (on.S && infoOf(1, bj, xc, z0).art) || (on.N && infoOf(1, bj + 1, xc, z1).art);
      const sp = dist === 'core' && roll < 0.08 ? 'plaza' : (dist === 'mid' || dist === 'industrial') && roll < 0.1 ? 'parking' : dist === 'mid' && art && roll < 0.15 ? 'gas' : null;
      if (sp) {
        // a wide (128 m+) cell keeps its special lot to one 64 m slice, so it stays a lot and not a field
        let sx0 = ax0, sx1 = ax1;
        if (ax1 - ax0 > 70) { if (on.W || !on.E) sx1 = Math.min(ax1, x0 + 64 - 0.75); else sx0 = Math.max(ax0, x1 - 64 + 0.75); }
        push((sx0 + sx1) / 2, (az0 + az1) / 2, 0, az1 - az0, sx1 - sx0, sp, on.W ? -1 : 1, 1); return out;
      }
    }
    if (dist === 'core') { // towers: whole cell, split in two, or four corner buildings (NY: per 64 m slice)
      const nS = Math.max(1, Math.round((x1 - x0) / 64)); // per 64 m slice in a wide cell (NY 256 m, the 128 m lattice)
      const slices = nS > 1 ? Array.from({ length: nS }, (_, k) => [Math.max(ax0, x0 + 64 * k + (k ? 0.75 : 0)), Math.min(ax1, x0 + 64 * (k + 1) - (k < nS - 1 ? 0.75 : 0))]) : [[ax0, ax1]];
      for (const [sx0, sx1] of slices) {
        if (sx1 - sx0 < 15) continue;
        const W2 = sx1 - sx0, D2 = az1 - az0, cxm = (sx0 + sx1) / 2, czm = (az0 + az1) / 2, q = r();
        if (NY && q < 0.05 && W2 > 30 && D2 > 30) push(cxm, czm, 0, D2, W2, 'plaza', 1, 1); // a Midtown pocket plaza
        else if (q < 0.3 && W2 > 30 && D2 > 30) push(cxm, czm, 0, D2 - 6.5, W2 - 6.5, TEMP && r() < 0.4 ? 'classic' : 'tower', on.E && !on.W ? 1 : -1, hTall);
        else if (q < 0.65 && W2 > 30) {
          const half = W2 / 2, k2 = pickKind(r, rec.kinds);
          push(sx0 + half / 2, czm, 0, D2 - 6.5, half - 6.7, 'tower', -1, hTall);
          const s2 = k2 === 'tower' ? 5.5 : 0;
          push(sx1 - half / 2, czm, 0, D2 - 1 - s2, half - 1.2 - s2, k2, 1, hTall);
        } else {
          const hw = W2 / 2, hd = D2 / 2;
          for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            const kk = pickKind(r, rec.kinds), shrink = kk === 'tower' ? 5.5 : 0;
            push(sx0 + hw * (a + 0.5), az0 + hd * (b + 0.5), 0, hd - 0.6 - shrink, hw - 0.6 - shrink, kk, a ? 1 : -1, hTall);
          }
        }
      }
      return out;
    }
    // perimeter layout: rows of lots facing each street side
    const lenX = ax1 - ax0, lenZ = az1 - az0;
    const primaryZ = lenX >= lenZ; // S/N sides are the long ones
    const depthMax = (primaryZ ? lenZ : lenX) / 2 - 0.5;
    const dLot = () => Math.min(lerp(rec.d[0], rec.d[1], r()), depthMax);
    const sides = primaryZ ? ['S', 'N', 'W', 'E'] : ['W', 'E', 'S', 'N'];
    const usedDepth = { S: 0, N: 0, W: 0, E: 0 };
    for (const sd of sides) {
      if (!on[sd]) continue;
      const alongX = sd === 'S' || sd === 'N';
      let a0 = alongX ? ax0 : az0, a1 = alongX ? ax1 : az1;
      const isPrimary = sides.indexOf(sd) < 2;
      if (!isPrimary) { // between the primary rows
        if (alongX) { a0 += usedDepth.W ? usedDepth.W + 1 : 0; a1 -= usedDepth.E ? usedDepth.E + 1 : 0; }
        else { a0 += usedDepth.S ? usedDepth.S + 1 : 0; a1 -= usedDepth.N ? usedDepth.N + 1 : 0; }
      }
      const d = dLot();
      let t = a0;
      while (t < a1 - rec.w[0] * 0.8) {
        let w = Math.min(lerp(rec.w[0], rec.w[1], r()), a1 - t);
        if (a1 - (t + w) < rec.w[0] * 0.8) w = a1 - t; // the last lot takes the leftover
        if (w > 56) w = 40;
        let kind = pickKind(r, rec.kinds);
        if (flav === 'havana' && (kind === 'condo' || kind === 'classic' || kind === 'brown')) kind = r() < 0.5 ? 'shop' : 'deco';
        if (flav === 'bungalow' && kind === 'brown' && r() < 0.5) kind = 'house';
        if (flav === 'loft' && (kind === 'condo' || kind === 'deco' || kind === 'tower')) kind = 'classic';
        const hm = kind === 'house' || kind === 'brown' || kind === 'shop' ? 1 : flav === 'loft' ? 0.45 : dist === 'mid' ? Math.min(0.7, hTall) : hTall;
        const tc = t + w / 2;
        if (alongX) { const zz = sd === 'S' ? az0 + d / 2 : az1 - d / 2; push(tc, zz, -Math.PI / 2, w - rec.gap, d, kind, sd === 'S' ? -1 : 1, hm); }
        else { const xx = sd === 'W' ? ax0 + d / 2 : ax1 - d / 2; push(xx, tc, 0, w - rec.gap, d, kind, sd === 'W' ? -1 : 1, hm); }
        t += w;
      }
      usedDepth[sd] = d;
    }
    return out;
  }

  // plaza with a fountain, a striped parking lot, a gas station (design-2 §3.7)
  function special(G, r, L, y0) {
    const { x, z, w, d } = L;
    let y = y0; // sit on the highest point of the lot, on a plinth down to the lowest
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) y = Math.max(y, W.baseH(x + a * d * 0.45, z + b * w * 0.45));
    y += 0.02;
    const plinth = (c) => box(G, 'trim', x, y, z, 0, 0, y0 - y - 0.3, 0, d, y - y0 + 0.36, w, c, null, { ao: false }), B = (name, lx, ly, lz, sx, sy, sz, c, o) => box(G, name, x, y, z, 0, lx, ly, lz, sx, sy, sz, c, null, Object.assign({ ao: false }, o || {}));
    if (L.kind === 'plaza') {
      plinth(mix3(PLAZA, WALK, 0.3));
      tpl(G, 'trim', T.cyl, x, y + 0.08, z, 0, 4, 0.6, [CONCRETE, C0, C0]);
      tpl(G, 'pool', T.cyl, x, y + 0.1, z, 0, 3.6, 0.55, [WHITE, C0, C0]);
      tpl(G, 'trim', T.cyl8, x, y + 0.6, z, 0, 0.5, 1.4, [CONCRETE, C0, C0]);
      tpl(G, 'pool', T.cyl8, x, y + 2.0, z, 0, 0.9, 0.5, [WHITE, C0, C0]);
      pushS(G, x, z, 0, 4, 4);
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        tpl(G, 'props', cStreetTree(r()), x + a * d * 0.32, y + 0.08, z + b * w * 0.32, r() * 6, 0.85, 0.8, treeCols(r()), r());
        B('trim', a * d * 0.32, 0.08, b * w * 0.32, 2.2, 0.5, 2.2, mix3(CONCRETE, TERRA, 0.3));
        B('trim', a * 8, 0.5, b * 1.0 * 6.5, 1.8, 0.06, 0.5, col('#6a4a32')); // benches
      }
      BLD(G, r, x + d * 0.3, y, z - w * 0.3, 0, 6, 6, 'shop', 1, 1, false); // a kiosk
      return;
    }
    if (L.kind === 'parking') {
      plinth(mix3(ASPHALT, CONCRETE, 0.15));
      const rows = Math.max(1, Math.floor((d - 8) / 13));
      for (let k = 0; k < rows; k++) {
        const rx = -d / 2 + 6.5 + k * 13 + 3;
        for (let t = -w / 2 + 2.5; t < w / 2 - 2.5; t += 3.0) { // 3.0 x 6.0 m bays for the 1.15x parked fleet
          B('paint', rx, 0.07, t, 6.0, 0.01, 0.1, WHITE);
          if (r() < 0.6 && t + 3.0 < w / 2 - 2.5) {
            const cz = z + t + 1.5, cx2 = x + rx;
            parkedCar(G, cx2, y + 0.06, cz, Math.PI / 2 * (k & 1 ? 1 : -1) + Math.PI / 2, r, 'lot');
          }
        }
        if (k % 2 === 0) { B('trim', rx, 0, 0, 0.2, 7.5, 0.2, METAL); B('neon', rx, 7.5, 0, 0.6, 0.2, 0.6, LAMP); }
      }
      for (const a of [-1, 1]) { tpl(G, 'props', T.hedge, x + a * (d / 2 - 0.5), y, z, 0, 1, 1, [C0, col(0x46703a), C0], 0.5, w - 2); }
      BLD(G, r, x - d / 2 + 5, y, z + w / 2 - 5, 0, 7, 6, 'shop', -1, 1, false); // the pay booth / corner store
      return;
    }
    // gas station: canopy on four pillars over two pump islands, a shop at the back, a price sign
    const f = L.front, cy = 5.2;
    plinth(mix3(CONCRETE, ASPHALT, 0.3));
    B('trim', f * d * 0.12, cy, 0, 10, 0.9, 18, WHITE);
    B('neon', f * d * 0.12, cy + 0.3, 0, 10.1, 0.3, 18.1, pickOf(r, [col('#d8382a'), col('#2a6ad8'), col('#2a9d4a'), col('#f2b705')]));
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      B('trim', f * d * 0.12 + a * 3.6, 0, b * 7, 0.4, cy, 0.4, METAL);
      pushS(G, x + f * d * 0.12 + a * 3.6, z + b * 7, 0, 0.3, 0.3);
    }
    for (const b of [-3.5, 3.5]) {
      B('trim', f * d * 0.12, 0, b, 1.2, 0.2, 6, CONCRETE);
      for (const t of [-1.6, 1.6]) B('trim', f * d * 0.12, 0.2, b + t, 0.6, 1.6, 0.8, pickOf(r, [col('#d8382a'), WHITE]));
      pushS(G, x + f * d * 0.12, z + b, 0, 0.7, 3.1);
    }
    BLD(G, r, x - f * (d / 2 - 6.5), y, z, 0, Math.min(14, w - 4), 10, 'shop', f, 1, true);
    B('trim', f * (d / 2 - 1.5), 0, w / 2 - 2, 0.3, 6, 0.3, DARK);
    B('trim', f * (d / 2 - 1.5), 4.5, w / 2 - 2, 0.4, 2.4, 2.2, WHITE);
    atlasQuad(G, 'sign', x + f * (d / 2 - 1.28), y, z + w / 2 - 2, 0, 0, 5.1, 0, 2.0, 1.0, f, (r() * 16) | 0, 4);
  }

  function lotOK(L) {
    const tower = L.kind === 'tower', g = tower ? 2.6 : 0;
    const cs = Math.cos(L.rot), sn = Math.sin(L.rot), hd = L.d / 2 + g, hw = L.w / 2 + g;
    let hMin = Infinity, hMax = -Infinity;
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) {
      const lx = a * hd, lz = b * hw, x = L.x + lx * cs + lz * sn, z = L.z - lx * sn + lz * cs;
      if (W.rowHit(x, z, 0.3) || W.waterD(x, z) < W.WET || sandAt(x, z) || W.landmarkNear(x, z, 4)) return false;
      if (roadD(x, z) < 46) return false;
      const h = W.baseH(x, z); if (h < 0.9) return false;
      if (h < hMin) hMin = h; if (h > hMax) hMax = h;
    }
    return hMax - hMin <= 3 ? hMin : false;
  }

  // a big park: lawn, trees, a continuous winding path, benches and lamps, a wall where it meets a street
  function parkChunk(G, rr, cx, cz, ox, oz, big, sample) {
    const C = (a, b) => mix3(col(a), col(b), rr());
    const ok = (lx, lz) => { const x = ox + lx, z = oz + lz; return !W.rowHit(x, z, 1.5) && W.waterD(x, z) > 2 && !W.landmarkNear(x, z, 2) && roadD(x, z) > 26; };
    const pathZ = (lx) => 32 + 9 * Math.sin((lx / 64) * Math.PI * 2 + cz * 1.7) * Math.sin((lx / 64) * Math.PI);
    const pathX = (lz) => 32 + 9 * Math.sin((lz / 64) * Math.PI * 2 + cx * 1.3) * Math.sin((lz / 64) * Math.PI);
    const onPath = (lx, lz) => Math.abs(lz - pathZ(lx)) < 3 || Math.abs(lx - pathX(lz)) < 3;
    if (big) for (let s = 0; s < 64; s += 4) { // the two paths, joined at the chunk-edge midpoints so they run on through the park
      for (const ax of [0, 1]) {
        const la = ax ? [pathX(s), s] : [s, pathZ(s)], lb = ax ? [pathX(s + 4), s + 4] : [s + 4, pathZ(s + 4)];
        if (!ok(la[0], la[1]) || !ok(lb[0], lb[1])) continue;
        const dx = lb[0] - la[0], dz = lb[1] - la[1], l = Math.hypot(dx, dz), nx = -dz / l * 1.3, nz = dx / l * 1.3;
        const lift = 0.04 + ax * 0.07 + ((s >> 2) & 1) * 0.035; // the cross path and every other piece a step up: no z-fighting where pieces overlap
        const ya = hBuf[sample(la[0], la[1])] + lift, yb = hBuf[sample(lb[0], lb[1])] + lift;
        quad(G, 'sidewalk', [ox + la[0] - nx, ya, oz + la[1] - nz], [ox + lb[0] - nx, yb, oz + lb[1] - nz], [ox + lb[0] + nx, yb, oz + lb[1] + nz], [ox + la[0] + nx, ya, oz + la[1] + nz], [0, 1, 0], [[0, s / 2], [0, s / 2 + 2], [1.7, s / 2 + 2], [1.7, s / 2]], WHITE);
      }
    }
    const n = big ? 16 : 10;
    for (let t = 0; t < n; t++) {
      const lx = 4 + rr() * 56, lz = 4 + rr() * 56;
      if (!ok(lx, lz) || (big && onPath(lx, lz))) continue;
      const b = sample(lx, lz), x = ox + lx, z = oz + lz, k = rr();
      if (k < 0.2 && !TEMP) tpl(G, 'props', LT.banyan, x, hBuf[b] - 0.2, z, rr() * 6, 0.8 + rr() * 0.3, 0.8 + rr() * 0.3, [col(0x6a5a4a), C(0x3a6a3a, 0x4a7a40), C0], rr());
      else if (k < 0.8) tpl(G, 'props', cParkTree(rr()), x, hBuf[b] - 0.1, z, rr() * 6, 0.9 + rr() * 0.25, 0.85 + rr() * 0.3, treeCols(rr()), rr());
      else tpl(G, 'props', T.hedge, x, hBuf[b], z, rr() * 6, 2.4 + rr() * 2, 1, [C0, C(0x3f6a35, 0x4f7a3a), C0], rr(), 0.9 + rr() * 0.4);
    }
    if (big) {
      for (const [lx, lz, rot] of [[12, pathZ(12) + 2.6, 0], [44, pathZ(44) - 2.6, Math.PI], [pathX(24) + 2.6, 24, Math.PI / 2]]) { // benches
        if (!ok(lx, lz)) continue;
        const y = hBuf[sample(lx, lz)];
        box(G, 'trim', ox + lx, y + 0.42, oz + lz, rot, 0, 0, 0, 1.8, 0.06, 0.5, col('#6a4a32'), null, { ao: false });
        box(G, 'trim', ox + lx, y, oz + lz, rot, 0, 0, 0, 1.7, 0.42, 0.4, DARK, null, { ao: false });
      }
      for (const lx of [2, 34]) { // lamps along the path
        const lz = pathZ(lx) + 2.2; if (!ok(lx, lz)) continue;
        const y = hBuf[sample(lx, lz)];
        box(G, 'trim', ox + lx, y, oz + lz, 0, 0, 0, 0, 0.14, 4.2, 0.14, DARK, null, { ao: false });
        box(G, 'neon', ox + lx, y, oz + lz, 0, 0, 4.2, 0, 0.4, 0.3, 0.4, LAMP, null, { ao: false });
      }
      // a low wall (TEMP stone) or hedge where the park meets a street, with gaps where the paths come out
      const WALLC = TEMP ? col('#a89a84') : col('#4f7a3a');
      for (const [e, on] of [['W', W.edgeOn(0, cx, cz)], ['E', W.edgeOn(0, cx + 1, cz)], ['S', W.edgeOn(1, cx, cz)], ['N', W.edgeOn(1, cx, cz + 1)]]) {
        if (!on) continue;
        const kind = e === 'W' || e === 'E' ? 0 : 1, idx = e === 'W' ? cx : e === 'E' ? cx + 1 : e === 'S' ? cz : cz + 1;
        const H = infoOf(kind, idx, ox + 32, oz + 32).half + 2.8, sgn = e === 'W' || e === 'S' ? 1 : -1;
        for (const [a, b] of [[H + 1, 27], [37, 64 - H - 1]]) {
          if (b - a < 2) continue;
          const m = (a + b) / 2, lx = kind === 0 ? (e === 'W' ? H : 64 - H) : m, lz = kind === 0 ? m : (e === 'S' ? H : 64 - H);
          if (!ok(lx, lz) && W.rowHit(ox + lx, oz + lz, -0.5)) continue;
          { // never across the boulevard or its sidewalk: test both ends and the middle
            const ha = (b - a) / 2, ends = kind === 0 ? [[lx, lz - ha], [lx, lz], [lx, lz + ha]] : [[lx - ha, lz], [lx, lz], [lx + ha, lz]];
            if (ends.some(([px, pz]) => roadD(ox + px, oz + pz) < ROAD_EDGE + K.SIDEWALK + 0.5)) continue;
          }
          const y = hBuf[sample(lx, lz)];
          box(G, 'trim', ox + lx, y - 0.2, oz + lz, 0, 0, 0, 0, kind === 0 ? 0.6 : b - a, 1.1, kind === 0 ? b - a : 0.6, WALLC, null, { ao: false });
          pushS(G, ox + lx, oz + lz, 0, kind === 0 ? 0.3 : (b - a) / 2, kind === 0 ? (b - a) / 2 : 0.3);
          void sgn;
        }
      }
    } else if (rr() < 0.6 && roadD(ox + 32, oz + 32) > 40 && roadD(ox + 22, oz + 22) > ROAD_EDGE + K.SIDEWALK + 4) { // pocket park: cross paths and a playground (not where the boulevard cuts through)
      for (const ax of [0, 1]) {
        const y = hBuf[sample(32, 32)] + 0.03 + ax * 0.035; // the second path a step up where they cross
        box(G, 'sidewalk', ox + 32, y, oz + 32, ax ? Math.PI / 2 : 0, 0, 0, 0, 2.4, 0.04, 40, WHITE, null, { ao: false });
      }
      const y = hBuf[sample(22, 22)];
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(G, 'trim', ox + 22 + a * 1.6, y, oz + 22 + b * 0.9, 0, 0, 0, 0, 0.1, 2.4, 0.1, col('#d8382a'), null, { ao: false });
      box(G, 'trim', ox + 22, y + 2.4, oz + 22, 0, 0, 0, 0, 3.4, 0.12, 0.12, col('#d8382a'), null, { ao: false });
      box(G, 'trim', ox + 25.5, y, oz + 22, 0.0, 0, 0, 0, 3.0, 0.2, 0.8, col('#f2c12e'), null, { ao: false });
      pushS(G, ox + 22, oz + 22, 0, 1.7, 1.0);
    }
  }

  // terrain colour inside the city box: streets, sidewalks and the ground by district (5x5 sub-grid)
  function cityGroundFn(cx, cz) {
    const ox = cx * CHUNK, oz = cz * CHUNK, E = W.chunkStreets(cx, cz).filter((e) => !e.bridge), D = [];
    for (let b = 0; b < 5; b++) for (let a = 0; a < 5; a++) D.push(W.districtAt2(ox + a * 16, oz + b * 16));
    const park = W.parkAt(cx, cz);
    return (x, z, h, d, ny) => {
      const v = 0.5 + 0.5 * noise(x / 30, z / 30);
      const wd = W.waterD(x, z);
      if (wd < 6 && wd > -1e8 && h > WATER - 0.2) return [mix3(CONCRETE, MUD, 0.25), S.NONE]; // a seawall / channel bank
      if (h < WATER - 0.2) return [mix3(UNDER, MUD, clamp(h + 3, 0, 1) * 0.5), S.NONE];
      if (h < 0.7) return [WETSAND, S.NONE];
      let best = 1e9, bh = 0;
      for (let k = 0; k < E.length; k++) {
        const e = E[k];
        const dd = e.kind === 0 ? (z < e.z0 - e.half - 3 || z > e.z1 + e.half + 3 ? 1e9 : Math.abs(x - e.x0)) : (x < e.x0 - e.half - 3 || x > e.x1 + e.half + 3 ? 1e9 : Math.abs(z - e.z0));
        if (dd - e.half < best - bh) { best = dd; bh = e.half; }
      }
      if (best < bh + 0.4) return [ASPHALT, S.NONE];
      const dist = D[clamp(Math.floor((z - oz) / 16), 0, 4) * 5 + clamp(Math.floor((x - ox) / 16), 0, 4)];
      if (best < bh + K.WALK) { // the sidewalk; residential streets get a 1.2 m lawn verge at the kerb
        if (best < bh + 1.6 && (dist === 'resid' || dist === 'beach' && !sandAt(x, z))) return [mix3(LAWN, LAWN2, v), S.GROUND];
        return [mix3(WALK, PLAZA, v * 0.3), S.NONE];
      }
      if (d < FLAT + 3) return [mix3(LAWN, PLAZA, sstep(FLAT + 3, FLAT + 1.5, d)), S.GROUND];
      if (dist === 'beach' && sandAt(x, z)) return NY ? [mix3(WALK, PLAZA, v), S.NONE] : [mix3(SAND, WETSAND, sstep(1.2, 0.8, h) * 0.6), S.NONE];
      if (park === 2 || dist === 'park' || park === 1) return [mix3(LAWN, LAWN2, v), S.GROUND];
      if (dist === 'hills') return caGround(x, z, h, ny, d);
      if (dist === 'core') return [mix3(PLAZA, WALK, v * 0.4), S.NONE];
      if (dist === 'industrial') return [mix3(mix3(CONCRETE, ASPHALT, 0.35), MUD, v * 0.25), S.NONE];
      if (dist === 'mid') return [mix3(mix3(LAWN, LAWN2, v), PLAZA, 0.55), S.GROUND];
      return [mix3(LAWN, LAWN2, v), S.GROUND];
    };
  }

  function cityChunk(G, rr, cx, cz, ox, oz, st, sample) {
    const zc = oz + CHUNK / 2, xc = ox + CHUNK / 2, dist = W.districtAt2(xc, zc);
    shoreDressing(G, rr, ox, oz, sample, dist === 'beach');
    if (dist === 'hills') { caPlants(G, rr, ox, oz, st, sample, 36); }
    const budget = { trees: 9, pcars: 14 };
    // streets this chunk owns: its W edge (x-line cx) and S edge (z-line cz)
    for (const kind of [0, 1]) {
      const e = W.edgeOn(kind, cx, cz);
      if (!e) continue;
      const pe = paveEdge(G, rr, kind, cx, cz, e, budget);
      const dd = W.districtAt2(kind === 0 ? ox : xc, kind === 0 ? zc : oz);
      edgeDressing(G, rr, kind, cx, cz, e, pe, dd, budget);
    }
    cityNode(G, rr, cx, cz);
    if (dist === 'water' || dist === 'hills') return;
    const pk = W.parkAt(cx, cz);
    if (pk || dist === 'park') {
      parkChunk(G, rr, cx, cz, ox, oz, pk === 2, sample);
      if (PARKD) PARKD(G, rr, { cx, cz, ox, oz, big: pk === 2, y: (lx, lz) => hBuf[sample(lx, lz)] });
      return;
    }
    // lots of the cell this chunk lies in, whose centre is in this chunk
    let sx = W.GRID.SX, bi = Math.floor(ox / sx);
    const bj = Math.floor(oz / W.GRID.SZ);
    // a wide (NY) cell that straddles the edge of the box has legacy streets every 64 m in its outer part: lay it out per chunk
    if (sx !== CHUNK && (!W.inBox(bi * sx + 1, oz + 32) || !W.inBox(bi * sx + sx - 1, oz + 32))) { sx = CHUNK; bi = cx; }
    const lots = cellLots(bi, bj, sx);
    for (const L of lots) {
      if (L.x < ox || L.x >= ox + CHUNK || L.z < oz || L.z >= oz + CHUNK) continue;
      const y = lotOK(L);
      if (y === false) continue;
      const r = mulberry32(L.seed);
      if (L.kind === 'plaza' || L.kind === 'parking' || L.kind === 'gas') { SPEC(G, r, L, y); continue; }
      if (L.kind === 'yard') { // a fenced yard with trailers
        box(G, 'trim', L.x, y, L.z, L.rot, 0, 0, 0, L.d, 0.05, L.w, mix3(CONCRETE, ASPHALT, 0.5), null, { ao: false });
        for (let k = 0; k < 3; k++) {
          const lz = (k - 1) * Math.min(4, L.w / 4), cs = Math.cos(L.rot), sn = Math.sin(L.rot), X = L.x + lz * sn, Z = L.z + lz * cs;
          box(G, 'trim', X, y, Z, L.rot, 0, 0.3, 0, Math.min(12, L.d - 2), 2.6, 2.5, pickOf(r, [col('#c0392b'), col('#1f5fa8'), WHITE, col('#2a8a4a')]), null, { ao: false });
          pushS(G, X, Z, L.rot, Math.min(12, L.d - 2) / 2, 1.25);
        }
        { // the yard office at the street end
          const cs = Math.cos(L.rot), sn = Math.sin(L.rot), lz = L.w / 2 - 6, X = L.x + lz * sn, Z = L.z + lz * cs;
          BLD(G, r, X, y, Z, L.rot, 9, Math.min(10, L.d - 2), 'shop', L.front, 1, false);
        }
        continue;
      }
      const kind = L.kind === 'warehouse' ? 'warehouse' : L.kind;
      let w = L.w, d = L.d, bx = L.x, bz = L.z;
      if (kind === 'house') { // a front yard toward the street; the pool goes behind
        const dd = Math.max(8, d - 8), cs = Math.cos(L.rot), sn = Math.sin(L.rot), off = L.front * (d / 2 - dd / 2 - 2);
        bx = L.x + off * cs; bz = L.z - off * sn; d = dd; w = Math.max(7, w - 3);
      }
      BLD(G, r, bx, y, bz, L.rot, w, d, kind, L.front, L.hm, true);
      if (kind === 'house' && budget.trees-- > 0) {
        const cs = Math.cos(L.rot), sn = Math.sin(L.rot), lx = L.front * (L.d / 2 - 1.5), lz = w * 0.4;
        tpl(G, 'props', cStreetTree(r()), L.x + lx * cs + lz * sn, y, L.z - lx * sn + lz * cs, r() * 6, 0.8, 0.7 + r() * 0.3, treeCols(r()), r());
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Road segments: the road, sidewalks, the corridor's buildings and street furniture
  // ---------------------------------------------------------------------------
  function lotsForBlock(m, side) {
    const sA = W.xingS(m), sB = W.xingS(m + 1); // layouts must not depend on how much road exists yet
    W.ensureRoadIndex(Math.ceil(sB / STEP) + 4);
    const id = W.xingJ(m) === -1 ? Math.round(sA / BLOCK) : m + 0x40000; // legacy blocks keep their old seeds
    const r = mulberry32((Math.imul(id, 2654435761) ^ (side > 0 ? 0x9e37 : 0x7f4a) ^ seed) >>> 0);
    const out = [];
    let s = sA + W.xingHalf(m) + 3.8;
    const end = sB - W.xingHalf(m + 1) - 3.8;
    while (s < end - 7) {
      const p = W.roadPoint(s);
      const dist = W.districtAt(p.z);
      let kind, w, d, gap = 0.6;
      if (TEMP && dist === 'downtown') { kind = r() < 0.5 ? 'tower' : 'classic'; w = kind === 'tower' ? 26 + r() * 10 : 20 + r() * 12; d = 20 + r() * 8; gap = 0.2; }
      else if (TEMP) { kind = r() < 0.7 ? 'brown' : r() < 0.6 ? 'shop' : 'classic'; w = kind === 'brown' ? 7.5 + r() * 2 : 16 + r() * 10; d = kind === 'brown' ? 14 + r() * 3 : 16 + r() * 4; gap = kind === 'brown' ? 0.05 : 0.4; }
      else if (dist === 'downtown') { kind = r() < 0.55 ? 'tower' : 'condo'; w = kind === 'tower' ? 26 + r() * 10 : 18 + r() * 10; d = kind === 'tower' ? 22 + r() * 8 : 16 + r() * 6; }
      else if (dist === 'deco' || dist === 'beach') { kind = r() < (CA ? 0.55 : 0.8) ? 'deco' : 'shop'; w = kind === 'deco' ? 14 + r() * 8 : 24 + r() * 14; d = 14 + r() * 6; gap = 0.3; }
      else { const k = r(); kind = k < 0.55 ? 'house' : k < 0.8 ? 'shop' : 'condo'; w = kind === 'house' ? 12 + r() * 3 : kind === 'shop' ? 22 + r() * 16 : 18 + r() * 8; d = kind === 'house' ? 11 + r() * 2 : 15 + r() * 4; gap = kind === 'house' ? 5 + r() * 3 : 1.5; }
      w = Math.min(w, end - s);
      if (w < 7) break;
      out.push({ s: s + w / 2, w, d, kind, seed: (r() * 1e9) | 0 });
      s += w + gap;
    }
    return out;
  }

  function segment(k) {
    W.ensureRoadIndex((k + 1) * SEG + 60);
    const i0 = k * SEG, i1 = i0 + SEG, ox = road.xs[i0], oz = road.zs[i0];
    const G = new Groups(ox, oz);
    const lights = [];
    const s0 = i0 * STEP, s1 = i1 * STEP;
    // ---- the road surface
    {
      const A = G.g('road');
      const lats = [-ROAD_EDGE, -ROAD_HALF, ROAD_HALF, ROAD_EDGE];
      const us = [0, (ROAD_EDGE - ROAD_HALF) / (2 * ROAD_EDGE), 1 - (ROAD_EDGE - ROAD_HALF) / (2 * ROAD_EDGE), 1];
      const rows = [];
      for (let i = i0; i <= i1; i++) {
        const a = Math.max(i - 1, 0), b = Math.min(i + 1, road.nFinal - 1);
        let dx = road.xs[b] - road.xs[a], dz = road.zs[b] - road.zs[a];
        const l = Math.hypot(dx, dz); dx /= l; dz /= l;
        const city = [W.citySide(road.zs[i], -1), W.citySide(road.zs[i], 1)];
        rows.push(lats.map((lt, c) => {
          const flat = c === 1 || c === 2 || (c === 0 ? city[0] : city[1]);
          const dy = flat ? 0.03 : -0.13;
          return [road.xs[i] - dz * lt, road.ys[i] + dy, road.zs[i] + dx * lt, us[c], (i * STEP) / 16];
        }));
      }
      for (let i = 0; i < SEG; i++) for (let c = 0; c < 3; c++) {
        const p = [rows[i][c], rows[i][c + 1], rows[i + 1][c + 1], rows[i + 1][c]];
        for (const j of [0, 1, 3, 1, 2, 3]) A.v(p[j][0] - ox, p[j][1], p[j][2] - oz, 0, 1, 0, p[j][3], p[j][4], WHITE, 0, 0);
      }
    }
    if (k === 0) { // END: a jersey barrier across the start of the road, just behind the spawn
      const p = W.roadPoint(0), fx = Math.sin(p.h), fz = Math.cos(p.h), bx = p.x - fx * 5, bz = p.z - fz * 5, hw = ROAD_EDGE + 1.5;
      box(G, 'trim', bx, p.y - 0.3, bz, p.h, 0, 0, 0, hw * 2, 1.4, 0.8, CONCRETE, null, { ao: false });
      for (let t = -hw + 1; t < hw - 0.5; t += 2) box(G, 'trim', bx, p.y + 0.55, bz, p.h, t + 0.5, 0, 0.42, 1, 0.45, 0.04, (Math.round((t + hw) / 2) & 1) ? col('#d8382a') : WHITE, null, { ao: false });
      G.footS.push(bx, bz, p.h, hw, 0.4);
    }
    if (CA) caSegmentProps(G, i0, i1);
    sfSegment(G, k, i0, i1, s0, s1, lights); // city furniture & buildings wherever a district is urban
    const { groups, transfer, foot, footS } = G.out();
    return { msg: { type: 'segment', k, ox, oz, groups, lights, foot, footS }, transfer };
  }

  function caSegmentProps(G, i0, i1) {
    for (let i = i0; i < i1; i++) {
      const s = i * STEP;
      if (W.citySide(road.zs[i], 1)) continue; // LA stretches get the full city treatment instead
      const town = sstep(0.25, 0.45, noise(s / 1600 + 31, 4.4));
      if (town > 0.5 && i % 15 === 0) {
        for (const side of [-1, 1]) {
          const p = W.roadPoint(s, side * (ROAD_EDGE + 3.2)), gy = W.heightAt(p.x, p.z);
          if (gy < 2 || Math.abs(gy - p.y) > 3) continue;
          const r = mulberry32(i * 31 + side)();
          tpl(G, 'props', T.fanPalm, p.x, gy - 0.2, p.z, r * 6, 0.9 + r * 0.25, 0.9 + r * 0.35, [col(0x7a5444), col(0x3f7a4a), col(0x5a3f30)], r);
        }
      } else if (i % 25 === 0) {
        const side = (i / 25) % 2 ? 1 : -1;
        const p = W.roadPoint(s, side * (ROAD_EDGE + 0.6));
        if (Math.abs(W.baseH(p.x, p.z) - p.y) > 2.5) continue;
        tpl(G, 'trim', T.post, p.x, p.y - 0.15, p.z, p.h, 1, 1, [C0, side > 0 ? col(0xe0533a) : WHITE, WHITE]);
      }
    }
  }

  // a legacy cross street off the boulevard (outside the box): 4 m steps that follow the ground from the
  // boulevard's edge (flush with it) out to 78 m, ending in a kerb; none at all where the ground is steep (G7)
  const _lq = W.Q();
  function legacyStub(G, RP, sb, side) {
    const yAt = (x, z) => { const h0 = W.heightAt0(x, z, _lq), lift = 0.2 * sstep(FLAT + 31, FLAT, _lq.d); return Math.max(h0, W.heightAt(x, z)) + 0.05 + lift; };
    const rows = [];
    for (let lt = ROAD_EDGE; lt <= 78.01; lt += 4) {
      const a = RP(sb - 5.2, side * lt), b = RP(sb + 5.2, side * lt);
      if (W.heightAt0(a.x, a.z, _lq) < WATER + 0.6 || W.heightAt0(b.x, b.z, _lq) < WATER + 0.6) break;
      const ya = lt === ROAD_EDGE ? a.y + 0.03 : yAt(a.x, a.z), yb = lt === ROAD_EDGE ? b.y + 0.03 : yAt(b.x, b.z);
      if (Math.abs(ya - yb) > 0.08 * 10.4) return;
      if (rows.length && (Math.abs(ya - rows[rows.length - 1][1]) > 0.08 * 4 || Math.abs(yb - rows[rows.length - 1][3]) > 0.08 * 4)) return;
      rows.push([a, ya, b, yb, lt]);
    }
    if (rows.length < 3) return;
    for (let r = 0; r + 1 < rows.length; r++) {
      const [a, ya, b, yb, la] = rows[r], [c, yc, d, yd, lb] = rows[r + 1];
      quadUp(G, 'road2', [[a.x, ya, a.z], [b.x, yb, b.z], [d.x, yd, d.z], [c.x, yc, c.z]], [[0, la / 8], [1, la / 8], [1, lb / 8], [0, lb / 8]], WHITE);
    }
    const [c, yc, d, yd] = rows[rows.length - 1], h = Math.atan2(d.x - c.x, d.z - c.z);
    box(G, 'trim', (c.x + d.x) / 2, Math.min(yc, yd) - 0.05, (c.z + d.z) / 2, h, 0, 0, 0, 0.3, 0.2 + Math.abs(yc - yd), 10.6, KERB, null, { ao: false });
  }

  function sfSegment(G, k, i0, i1, s0, s1, lights) {
    const RP = (s, lat) => W.roadPoint(s, lat);
    // ---- sidewalks (curb + slab), with gaps at cross streets
    for (const side of [-1, 1]) {
      for (let i = i0; i < i1; i++) {
        const sa = i * STEP, sb = sa + STEP;
        if (!W.citySide(road.zs[i], side)) continue;
        const pm = RP(sa + 1, side * (ROAD_EDGE + 1.7));
        if (W.xingCut(sa + 1, pm.x, pm.z)) continue;
        const a0 = RP(sa, side * ROAD_EDGE), b0 = RP(sb, side * ROAD_EDGE);
        const a1 = RP(sa, side * (ROAD_EDGE + SIDEWALK)), b1 = RP(sb, side * (ROAD_EDGE + SIDEWALK));
        const ya = a0.y + 0.17, yb = b0.y + 0.17;
        const uvA = sa / 1.5, uvB = sb / 1.5;
        quad(G, 'sidewalk', [a0.x, ya, a0.z], [b0.x, yb, b0.z], [b1.x, yb, b1.z], [a1.x, ya, a1.z], [0, 1, 0], [[0, uvA], [0, uvB], [SIDEWALK / 1.5, uvB], [SIDEWALK / 1.5, uvA]], WHITE);
        const nx = -(b0.z - a0.z), nz = b0.x - a0.x, nl = Math.hypot(nx, nz);
        quad(G, 'trim', [a0.x, a0.y + 0.02, a0.z], [b0.x, b0.y + 0.02, b0.z], [b0.x, yb, b0.z], [a0.x, ya, a0.z], [-side * nx / nl, 0, -side * nz / nl], null, CONCRETE);
        quad(G, 'trim', [a1.x, ya - 1.5, a1.z], [b1.x, yb - 1.5, b1.z], [b1.x, yb, b1.z], [a1.x, ya, a1.z], [side * nx / nl, 0, side * nz / nl], null, CONCRETE);
      }
    }
    // ---- intersections: cross streets, crosswalks, signals
    for (let m = W.xingFrom(s0); W.xingS(m) < s1; m++) {
      const sb = W.xingS(m), pc = RP(sb, 0), xj = W.xingJ(m), legacy = xj === -1, xh = W.xingHalf(m);
      const anyCity = W.citySide(pc.z, -1) || W.citySide(pc.z, 1);
      if (!anyCity) continue;
      const crossOn = (side) => { if (legacy) return true; const q = RP(sb, side * 20); return W.edgeOn(1, Math.floor(q.x / CHUNK), xj) > 0 || W.edgeOn(1, Math.floor(q.x / CHUNK) + side, xj) > 0 || W.edgeOn(1, Math.floor(q.x / CHUNK) - side, xj) > 0; };
      if (!legacy && !crossOn(-1) && !crossOn(1)) continue;
      for (const sc of [sb - xh - 1.3, sb + xh + 1.3]) { // zebra crosswalks
        for (let lt = -ROAD_HALF + 0.3; lt <= ROAD_HALF - 0.3; lt += 0.9) {
          const a = RP(sc - 1.5, lt - 0.22), b = RP(sc + 1.5, lt - 0.22), c = RP(sc + 1.5, lt + 0.22), d = RP(sc - 1.5, lt + 0.22);
          quad(G, 'paint', [a.x, a.y + 0.045, a.z], [b.x, b.y + 0.045, b.z], [c.x, c.y + 0.045, c.z], [d.x, d.y + 0.045, d.z], [0, 1, 0], null, WHITE);
        }
      }
      { // stop lines
        for (const [sc, lo, hi] of [[sb - xh - 3.4, 0.2, ROAD_HALF - 0.2], [sb + xh + 3.4, -ROAD_HALF + 0.2, -0.2]]) {
          const a = RP(sc - 0.25, lo), b = RP(sc + 0.25, lo), c = RP(sc + 0.25, hi), d = RP(sc - 0.25, hi);
          quad(G, 'paint', [a.x, a.y + 0.045, a.z], [b.x, b.y + 0.045, b.z], [c.x, c.y + 0.045, c.z], [d.x, d.y + 0.045, d.z], [0, 1, 0], null, WHITE);
        }
      }
      for (const side of [-1, 1]) {
        if (!W.citySide(pc.z, side)) continue;
        if (legacy) legacyStub(G, RP, sb, side);
        else if (!crossOn(side) || !W.xingSig(m)) continue; // the grid's own pavement reaches the kerb; poles only at signals
        // signal pole on the near-side corner, arm reaching over the lanes
        const sg = RP(sb - side * (xh + 2.2), side * (ROAD_EDGE + 0.8));
        box(G, 'trim', sg.x, sg.y + 0.17, sg.z, sg.h, 0, 0, 0, 0.22, 6.2, 0.22, DARK, null, { ao: false });
        box(G, 'trim', sg.x, sg.y + 0.17, sg.z, sg.h, side * 3.1, 5.9, 0, 6.4, 0.14, 0.14, DARK, null, { ao: false });
        for (const hl of [K.LANE, K.LANE2]) { // a signal head over each lane
          const hd = RP(sb - side * (xh + 2.2), side * hl);
          box(G, 'trim', hd.x, hd.y + 0.17, hd.z, hd.h, 0, 4.6, 0, 0.4, 1.3, 0.4, col('#2c3a2c'), null, { ao: false });
        }
        // the lamps themselves are drawn live by the game so they can cycle
        const nameIdx = legacy ? -1 : W.signCell(1, xj, sg.x, sg.z); // a legacy crossing is a short stub, not a named street on the map
        box(G, 'trim', sg.x, sg.y + 0.17, sg.z, sg.h, side * 0.0, 3.2, 0, 0.06, 0.04, 0.04, DARK, null, { ao: false });
        if (nameIdx >= 0) {
          atlasQuad(G, 'streetsign', sg.x, sg.y + 0.17, sg.z, sg.h + Math.PI / 2, 0, 3.0, 0, 1.6, 0.34, 1, nameIdx, 16, SROWS);
          atlasQuad(G, 'streetsign', sg.x, sg.y + 0.17, sg.z, sg.h + Math.PI / 2, -0.01, 3.0, 0, 1.6, 0.34, -1, nameIdx, 16, SROWS);
        }
      }
    }
    // ---- street furniture along the corridor
    for (let i = i0; i < i1; i++) {
      const s = i * STEP, zc = road.zs[i];
      const dist = W.districtAt(zc);
      for (const side of [-1, 1]) {
        const city = W.citySide(zc, side);
        if (city && W.intersectionDist(s) > 9) {
          if (i % 7 === 0) { // palms down both sidewalks
            const p = RP(s, side * (ROAD_EDGE + 2.5));
            const r = mulberry32(i * 131 + side * 7)();
            const isBeach = (dist === 'deco' || dist === 'beach') && side === W.OCEAN_LAT;
            const tp = TEMP ? T.street : CA ? T.fanPalm : isBeach ? T.coconut : T.royal;
            tpl(G, 'props', tp, p.x, p.y + 0.17, p.z, r * 6, 0.9 + r * 0.2, (CA || TEMP ? 1.0 : 0.85) + r * 0.3, treeCols(r, isBeach), r);
            box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, 0, -0.02, 0, 1.4, 0.06, 1.4, col('#5a4a3a'), null, { ao: false });
          }
          const furn = (i * 7 + (side > 0 ? 3 : 0)) % 29, idist = W.intersectionDist(s);
          if (furn === 5) { // bench
            const p = RP(s, side * (ROAD_EDGE + 2.9));
            box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, 0, 0.42, 0, 0.45, 0.06, 1.8, col('#7a5a3a'), null, { ao: false });
            box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, side * 0.22, 0.5, 0, 0.05, 0.42, 1.8, col('#7a5a3a'), null, { ao: false });
            for (const zz of [-0.75, 0.75]) box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, 0, 0, zz, 0.4, 0.42, 0.06, DARK, null, { ao: false });
          } else if (furn === 11 || furn === 23) { // trash can
            const p = RP(s, side * (ROAD_EDGE + 0.55));
            tpl(G, 'trim', T.cyl8, p.x, p.y + 0.17, p.z, 0, 0.28, 0.9, [col('#2f4a3a'), C0, C0]);
          } else if (furn === 17 && i % 58 < 29 && side > 0 && idist > 20) { // bus shelter
            const p = RP(s, side * (ROAD_EDGE + 2.2));
            box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, 0, 2.5, 0, 1.6, 0.1, 3.6, METAL, null, { ao: false });
            box(G, 'rail', p.x, p.y + 0.17, p.z, p.h, side * 0.75, 0.1, 0, 0.04, 2.3, 3.4, WHITE, null, { ao: false });
            for (const zz of [-1.7, 1.7]) box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, side * 0.75, 0, zz, 0.08, 2.5, 0.08, METAL, null, { ao: false });
            box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, side * 0.5, 0.42, 0, 0.35, 0.06, 2.6, METAL, null, { ao: false });
            box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, -side * 0.9, 0, 2.2, 0.06, 2.6, 0.06, METAL, null, { ao: false });
            box(G, 'neon', p.x, p.y + 0.17, p.z, p.h, -side * 0.9, 2.3, 2.2, 0.05, 0.5, 0.5, col('#2a6ad8'), null, { ao: false });
          }
          if (idist > 10.5 && idist < 12.6 && i % 2 === 0) { // hydrant and newspaper boxes near each corner
            const p = RP(s, side * (ROAD_EDGE + 0.6));
            tpl(G, 'trim', T.cyl8, p.x, p.y + 0.17, p.z, 0, 0.13, 0.62, [col('#d8382a'), C0, C0]);
            tpl(G, 'trim', T.cyl8, p.x, p.y + 0.79, p.z, 0, 0.16, 0.08, [col('#d8382a'), C0, C0]);
            const q = RP(s + 1.2, side * (ROAD_EDGE + 0.5));
            box(G, 'trim', q.x, q.y + 0.17, q.z, q.h, 0, 0, 0, 0.45, 1.05, 0.45, col(['#2a6ad8', '#e8c040', '#d8382a', '#3a8a5a'][i % 4]), null, { ao: false });
            box(G, 'trim', q.x, q.y + 0.17, q.z, q.h, 0, 0, 0.6, 0.45, 1.0, 0.45, col(['#e8c040', '#3a8a5a', '#2a6ad8', '#d8382a'][i % 4]), null, { ao: false });
          }
          if ((i + (side > 0 ? 8 : 0)) % 16 === 0) { // streetlights, alternating sides
            const p = RP(s, side * (ROAD_EDGE + 0.7));
            box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, 0, 0, 0, 0.18, 8.2, 0.18, METAL, null, { ao: false });
            box(G, 'trim', p.x, p.y + 0.17, p.z, p.h, side * 1.85, 7.95, 0, 3.8, 0.12, 0.14, METAL, null, { ao: false });
            const hp = RP(s, side * (ROAD_EDGE - 3.0));
            box(G, 'neon', hp.x, hp.y + 0.17, hp.z, hp.h, 0, 7.75, 0, 0.6, 0.18, 0.32, LAMP, null, { ao: false });
            lights.push(hp.x, hp.y + 7.6, hp.z);
          }
          if (TEMP && i % 2 === 0) { // the low stone wall along the park
            const a = RP(s, side * (ROAD_EDGE + SIDEWALK + 0.25));
            if (isParkSide(a.x, a.z)) {
              const b = RP(s + 2 * STEP, side * (ROAD_EDGE + SIDEWALK + 0.25)), len = Math.hypot(b.x - a.x, b.z - a.z);
              box(G, 'trim', (a.x + b.x) / 2, a.y + 0.1, (a.z + b.z) / 2, a.h, 0, 0, 0, 0.6, 0.9, len + 0.02, col('#a89a84'), null, { ao: false });
            }
          }
          if ((dist === 'deco' || dist === 'beach') && side === W.OCEAN_LAT && i % 2 === 0) { // low coral-stone seawall on the promenade
            const a = RP(s, side * (ROAD_EDGE + SIDEWALK + 0.25)), b = RP(s + 2 * STEP, side * (ROAD_EDGE + SIDEWALK + 0.25));
            const len = Math.hypot(b.x - a.x, b.z - a.z);
            box(G, 'trim', (a.x + b.x) / 2, a.y + 0.1, (a.z + b.z) / 2, a.h, 0, 0, 0, 0.5, 0.75, len + 0.02, col('#e8d8c0'), null, { ao: false });
          }
        }
        if (dist === 'causeway') {
          if (i % 2 === 0) { // jersey barriers
            const a = RP(s, side * (ROAD_EDGE + 0.25)), b = RP(s + 2 * STEP, side * (ROAD_EDGE + 0.25));
            const len = Math.hypot(b.x - a.x, b.z - a.z);
            box(G, 'trim', (a.x + b.x) / 2, a.y - 0.1, (a.z + b.z) / 2, a.h, 0, 0, 0, 0.55, 0.95, len + 0.02, CONCRETE, null, { ao: false });
          }
          if ((i + (side > 0 ? 10 : 0)) % 20 === 0) {
            const p = RP(s, side * (ROAD_EDGE + 0.25));
            box(G, 'trim', p.x, p.y + 0.85, p.z, p.h, 0, 0, 0, 0.16, 7.4, 0.16, METAL, null, { ao: false });
            const hp = RP(s, side * (ROAD_EDGE - 2.6));
            box(G, 'trim', p.x, p.y + 0.85, p.z, p.h, -side * 1.45, 7.2, 0, 3.0, 0.1, 0.12, METAL, null, { ao: false });
            box(G, 'neon', hp.x, hp.y + 0.85, hp.z, hp.h, 0, 7.0, 0, 0.55, 0.16, 0.3, LAMP, null, { ao: false });
            lights.push(hp.x, hp.y + 7.6, hp.z);
          }
          if (i % 15 === 0 && side > 0) { // bridge piers
            const y = road.ys[i];
            for (const lt of [-6, 6]) { const p = RP(s, lt); box(G, 'trim', p.x, -6, p.z, p.h, 0, 0, 0, 1.0, y + 5.7, 2.2, CONCRETE, null, { ao: false }); }
          }
        }
      }
    }
    // ---- Chicago: the elevated 'L' crosses the boulevard on steel trestles at some downtown cross streets
    if (CHI) for (let m = Math.ceil(s0 / BLOCK); m * BLOCK < s1; m++) {
      const sb = m * BLOCK, pc = RP(sb, 0);
      if (W.districtAt(pc.z) !== 'downtown' || ((m % 4) + 4) % 4 !== 1) continue;
      const RUST = col('#5a4a3e'), RAIL = col('#3a3a3a'), yD = 7.2;
      for (let lt = -84; lt <= 84; lt += 12) {
        const a = RP(sb - 3.2, lt), b = RP(sb + 3.2, lt), e = RP(sb - 3.2, lt + 12), f = RP(sb + 3.2, lt + 12);
        if (Math.abs(lt) > ROAD_EDGE + 1 || lt === -84) for (const q of [a, b]) box(G, 'rust', q.x, q.y, q.z, q.h, 0, -1, 0, 0.5, yD + 1, 0.5, RUST, null, { ao: false });
        if (lt < 84) {
          for (const [p1, p2] of [[a, e], [b, f]]) {
            const mx = (p1.x + p2.x) / 2, mz = (p1.z + p2.z) / 2, len = Math.hypot(p2.x - p1.x, p2.z - p1.z), h = Math.atan2(p2.x - p1.x, p2.z - p1.z);
            box(G, 'rust', mx, p1.y + yD, mz, h, 0, 0, 0, 0.5, 1.3, len + 0.05, RUST, null, { ao: false }); // girders (rust material: pitted oxide, surfaces.js)
          }
          const c = RP(sb, lt + 6), h2 = Math.atan2(e.x - a.x, e.z - a.z);
          box(G, 'trim', c.x, c.y + yD + 1.3, c.z, h2, 0, 0, 0, 7.0, 0.3, 12.05, col('#4a4440'), null, { ao: false }); // deck
          for (const off of [-2.2, -0.8, 0.8, 2.2]) box(G, 'trim', c.x, c.y + yD + 1.6, c.z, h2, off, 0, 0, 0.12, 0.18, 12.05, RAIL, null, { ao: false });
        }
      }
    }
    // ---- New York: on the river crossings the road becomes a suspension bridge with Gothic stone towers
    if (NY) {
      const SPAN = 480, isBridge = (s) => s > 0 && W.districtAt(RP(s, 0).z) === 'causeway';
      const STONE = col('#b8a888'), CABLE = col('#9aa0a6');
      for (let t = Math.ceil(s0 / SPAN) * SPAN; t < s1; t += SPAN) { // the towers
        if (!isBridge(t)) continue;
        const pc = RP(t, 0), H = 64;
        for (const side of [-1, 1]) {
          const q = RP(t, side * (ROAD_EDGE + 2.6));
          box(G, 'trim', q.x, pc.y - 30, q.z, q.h, 0, 0, 0, 4.4, H + 30, 9, STONE, null, { ao: false });
          box(G, 'trim', q.x, pc.y - 30, q.z, q.h, 0, H + 30, 0, 5.0, 1.4, 9.6, mul3(STONE, 1.1), null, { ao: false });
        }
        box(G, 'trim', pc.x, pc.y + 30, pc.z, pc.h, 0, 0, 0, 2 * (ROAD_EDGE + 2.6), H - 30, 9, STONE, null, { ao: false }); // over the road, above the arches
        box(G, 'trim', pc.x, pc.y + H, pc.z, pc.h, 0, 0, 0, 2 * (ROAD_EDGE + 2.6) + 5, 1.6, 9.8, mul3(STONE, 1.1), null, { ao: false });
        for (const lt of [-ROAD_EDGE / 2 - 0.6, ROAD_EDGE / 2 + 0.6]) { // two pointed arches, one per direction
          let prev = null;
          for (let k = 0; k <= 10; k++) {
            const a = (k / 10) * Math.PI, xo = Math.cos(a) * (ROAD_EDGE / 2 + 0.6), yo = 18 + Math.pow(Math.sin(a), 0.55) * 12;
            const p = RP(t - 4.6, lt + xo), cur = [p.x, pc.y + yo, p.z];
            if (prev) LM.beam(G, 'trim', prev, cur, 1.0, 1.2, mul3(STONE, 0.85));
            prev = cur;
          }
        }
      }
      for (let i = i0; i < i1; i += 3) { // the main cables and suspenders between towers
        const s = i * STEP, t0 = Math.floor(s / SPAN) * SPAN, t1 = t0 + SPAN;
        if (!isBridge(t0) || !isBridge(t1)) continue;
        const u = (s - t0) / SPAN, sag = 4 * u * (1 - u), s2 = s + 3 * STEP, u2 = (s2 - t0) / SPAN, sag2 = 4 * u2 * (1 - u2);
        for (const side of [-1, 1]) {
          const a = RP(s, side * (ROAD_EDGE + 2.6)), b = RP(s2, side * (ROAD_EDGE + 2.6));
          const ya = a.y + 64 - sag * 56, yb = b.y + 64 - sag2 * 56;
          LM.beam(G, 'trim', [a.x, ya, a.z], [b.x, yb, b.z], 0.7, 0.7, CABLE);
          box(G, 'trim', a.x, a.y + 0.8, a.z, a.h, 0, 0, 0, 0.12, ya - a.y - 0.8, 0.12, CABLE, null, { ao: false });
        }
      }
    }
    // ---- landmarks whose spot falls in this stretch
    for (const L of W.landmarks()) if (L.s >= s0 && L.s < s1) LM.build(G, L);
    // ---- corridor buildings, block by block
    for (let m = Math.max(0, W.xingFrom(s0) - 1); W.xingS(m) < s1; m++) {
      for (const side of [-1, 1]) {
        for (const lot of lotsForBlock(m, side)) {
          if (lot.s < s0 || lot.s >= s1) continue;
          const pz = W.roadPoint(lot.s).z;
          if (!W.buildingSide(pz, side)) continue;
          const p = W.roadPoint(lot.s, side * (SETBACK + lot.d / 2));
          if (W.inBox(p.x, p.z)) { // the city's streets own their right-of-way
            const cs = Math.cos(p.h), sn = Math.sin(p.h);
            let hit = false;
            for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) { const lx = a * lot.d / 2, lz = b * lot.w / 2; if (W.rowHit(p.x + lx * cs + lz * sn, p.z - lx * sn + lz * cs, 1.0)) hit = true; }
            if (hit) continue;
          }
          const u = (p.x - W.roadXAtZ(p.z)) * W.OCEAN_SIDE;
          if (u > W.coastDist(p.z) - 28 - lot.d / 2) continue;
          if (W.baseH(p.x, p.z) < 0.9) continue;
          if (W.landmarkNear(p.x, p.z, Math.max(lot.w, lot.d) / 2)) continue; // a landmark stands here
          const r = mulberry32(lot.seed);
          (W.inBox(p.x, p.z) ? BLD : building)(G, r, p.x, p.y + 0.17, p.z, p.h, lot.w, lot.d, lot.kind, side, 1, true); // the legacy road outside the box keeps its look (O9)
          if (lot.kind === 'house') {
            const q = W.roadPoint(lot.s + lot.w / 2 + 2.5, side * (SETBACK + 3));
            tpl(G, 'props', streetTree(r()), q.x, q.y, q.z, r() * 6, 0.85, 0.75 + r() * 0.3, treeCols(r()), r());
            const q2 = W.roadPoint(lot.s - lot.w / 2 - 1.5, side * (SETBACK + 1.5));
            tpl(G, 'props', T.hedge, q2.x, q2.y, q2.z, q2.h, 1.1, 1, [C0, col(0x46703a), C0], r(), 2.6);
          }
        }
      }
    }
  }

  function landmark(id) { // one landmark on its own (for previews and checks)
    const L = W.landmarks().find((l) => l.id === id);
    if (!L) return null;
    const G = new Groups(L.x, L.z);
    LM.build(G, L);
    return { L, ...G.out() };
  }
  // ---------------------------------------------------------------------------
  // The shared context for B2's city-build.js (buildings, rooftops, specials, park dressing).
  // Anything it does not return falls back to the legacy code above.
  // ---------------------------------------------------------------------------
  const ctx = {
    THREE, W, seed, region, CA, SF, MIA, CHI, NY, TEMP, isCA: CA, isSF: MIA, isCHI: !!CHI, isNY: !!NY, K, S,
    quad, box, tpl, bake, ball, stick, sign, atlasQuad, col, mix3, mul3, pickOf, mulberry32, clamp, lerp, sstep, smooth, noise,
    T, LT, FACADE, facadeUV, DECO, CONDO, TOWER, MASONRY, BROWN, HOUSE, ACCENT, NEON, WHITE, CONCRETE, DARK, TERRA, METAL, LAMP, RED, GREEN, AMBER, OFF,
    SAND, WETSAND, LAWN, LAWN2, PLAZA, ASPHALT, WALK, UNDER, MUD, KERB, YEL, RAILC, PCAR, C0, SIGN_WORDS,
    pushS, pushFoot: (G, x, z, rot, hx, hz) => G.foot.push(x, z, rot, hx, hz), hAt, streetY, streetSurfaceY: W.streetSurfaceY, parkedCar,
    treeCols, streetTree, parkTree, cStreetTree, cParkTree, LM,
    building: (...a) => BLD(...a), rooftop: (...a) => ROOF(...a), special: (...a) => SPEC(...a),
    legacy: { building, rooftop, special, parkChunk },
  };
  let CB = {};
  try { CB = (CBM.makeCityBuild && CBM.makeCityBuild(ctx)) || {}; } catch (e) { console.warn('gen.js: makeCityBuild failed, using legacy buildings:', e && e.message); CB = {}; }
  // a throw inside B2's code falls back to the legacy builder for that call (logged once) instead of losing the chunk
  const warned = new Set();
  const guard = (name, fn, legacy) => (typeof fn !== 'function' ? legacy : (...a) => {
    try { return fn(...a); } catch (e) {
      if (!warned.has(name)) { warned.add(name); console.warn(`gen.js: city-build ${name} threw, using legacy:`, e && e.message); }
      return legacy ? legacy(...a) : undefined;
    }
  });
  const BLD = guard('building', CB.building, building);
  const ROOF = guard('rooftop', CB.rooftop, rooftop);
  const SPEC = guard('special', CB.special, special);
  const PARKD = typeof CB.parkDressing === 'function' ? guard('parkDressing', CB.parkDressing, null) : null;
  void ROOF;
  return { world: W, chunk, segment, landmark, T, ctx };
}
