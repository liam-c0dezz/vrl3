// city-build.js — B2: per-region buildings, facades, rooftops and special lots for the lattice city.
// Worker-safe: runs inside gen-worker.js through gen.js (no DOM, no Math.random, no Date; every choice
// comes from the passed-in rng `r`). It only emits geometry through the generator's own helpers, so it
// lands in the existing material groups (no new group names: trim/neon/rail/glass/shopglass/sign/
// billboard/pool/facade_*), and every solid building still pushes its footprint into G.foot.
//
// gen.js: const CB = makeCityBuild(ctx); then CB.building || building, CB.rooftop || rooftop, CB.special || special.
import { PAL, regionKey } from './city-style.js';

export const B2STATS = { ms: 0, calls: 0 }; // time spent in B2 building/special code (probes read it)
export function makeCityBuild(ctx) {
  const { THREE, W, quad, box, tpl, T, sign, atlasQuad, facadeUV, pushS } = ctx || {};
  if (!THREE || !W || !quad || !box || !tpl || !T || !T.cyl || !T.cyl8 || !T.hipRoof || !sign || !atlasQuad || !facadeUV || !pushS) return {};
  const REG = regionKey(W), CA = W.CA, MIA = REG === 'sf', CHI = W.CHI, NY = W.NY, TEMP = CHI || NY;
  const _c = new THREE.Color();
  const col = ctx.col || ((h) => { _c.set(h); return [_c.r, _c.g, _c.b]; });
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mul3 = (a, f) => [a[0] * f, a[1] * f, a[2] * f];
  const pickOf = (r, arr) => arr[(r() * arr.length) | 0];
  const vary = (r, c, k = 0.08) => mul3(c, 1 - k + 2 * k * r()); // per-building brightness jitter
  const P_ = {}; for (const k in PAL[REG]) P_[k] = PAL[REG][k].map(col);
  const pal = (r, k, alt = 'house') => pickOf(r, P_[k] || P_[alt] || P_.house);

  const C0 = [0, 0, 0], WHITE = col('#f4f0e8'), CONCRETE = col('#b9b3a8'), DARK = col('#26282c'), IRON = col('#1c1e22');
  const METAL = col('#8a9096'), HVAC = col('#a9adb0'), TERRA = col('#c45f3c'), LIME = col('#ddd4c0'), GRANITE = col('#6e6660');
  const PLAZA = col('#cfc8bb'), WALK = col('#bdb6aa'), ASPHALT = col('#3a3c41'), RED = col('#ff2a20'), LAMP = col('#ffd9a0');
  const WOOD = col('#7a5a40'), GARAGE = col('#e9e6df'), TAR = col('#4a4a4e'), GRAVEL = col('#8a8680'), STEEL = col('#5a6068');
  const NEON = ['#ff3d9a', '#2ff3ff', '#b45cff', '#ff6a3d', '#3dff9a', '#ffe14d'].map(col);
  const AWN = (TEMP ? ['#1f3a2a', '#6a1f1f', '#20304a', '#2a2a2a', '#7a5a2a', '#8a2a2a'] : ['#ff8fab', '#5ec8c0', '#ffb057', '#8f7ad8', '#4aa3d8', '#f25f5c', '#2a9d8f']).map(col);
  const PCAR = ['#c0392b', '#1f5fa8', '#f4f0e8', '#26282c', '#8a9096', '#2a8a4a', '#d8b02a', '#5a3a6a', '#b8b8b0', '#3a4a5a'].map(col);
  const NA = { ao: false };
  const roofTone = (c) => mix3(mul3(c, 0.62), TAR, 0.55); // flat roofs read as tar/membrane, not as wall colour

  // a local frame at a building's ground origin
  function frame(G, x, y, z, rot) {
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const P = (px, py, pz) => [x + px * cs + pz * sn, y + py, z - px * sn + pz * cs];
    const N = (nx, ny, nz) => [nx * cs + nz * sn, ny, -nx * sn + nz * cs];
    const B = (name, lx, ly, lz, sx, sy, sz, c, uv, o) => box(G, name, x, y, z, rot, lx, ly, lz, sx, sy, sz, c, uv, o);
    const at = (lx, lz) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
    // a thin slanted bar (stairs, railings): from local a to b, w wide across local z, both faces
    const slab = (name, a, b, w, c) => {
      const A = P(a[0], a[1], a[2] - w / 2), Bq = P(b[0], b[1], b[2] - w / 2), Cq = P(b[0], b[1], b[2] + w / 2), D = P(a[0], a[1], a[2] + w / 2);
      quad(G, name, A, Bq, Cq, D, [0, 1, 0], null, c);
      quad(G, name, A, Bq, Cq, D, [0, -1, 0], null, mul3(c, 0.7));
    };
    return { cs, sn, P, N, B, at, slab, x, y, z, rot };
  }

  // ---------------------------------------------------------------------------
  // Roofs: parapets, coping, HVAC, bulkheads, vents, antennas, water tanks, billboards
  // ---------------------------------------------------------------------------
  function parapet(F, H, dd, ww, c, h = 0.9, t = 0.3) {
    const top = mix3(c, LIME, 0.35);
    F.B('trim', 0, H, ww / 2 - t / 2, dd, h, t, c, null, { ao: false, topColor: top });
    F.B('trim', 0, H, -ww / 2 + t / 2, dd, h, t, c, null, { ao: false, topColor: top });
    F.B('trim', dd / 2 - t / 2, H, 0, t, h, ww - 2 * t, c, null, { ao: false, topColor: top });
    F.B('trim', -dd / 2 + t / 2, H, 0, t, h, ww - 2 * t, c, null, { ao: false, topColor: top });
  }
  function waterTank(G, F, r, lx, lz, yb, big = 1) {
    const [X, Z] = F.at(lx, lz), s = big;
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(G, 'trim', X, F.y + yb, Z, F.rot, a * 1.1 * s, 0, b * 1.1 * s, 0.14, 2.6, 0.14, IRON, null, NA);
    box(G, 'trim', X, F.y + yb + 2.6, Z, F.rot, 0, 0, 0, 3.0 * s, 0.14, 3.0 * s, IRON, null, NA);
    tpl(G, 'trim', T.cyl, X, F.y + yb + 2.74, Z, 0, 1.6 * s, 3.4 * s, [pickOf(r, [col('#7a5a40'), col('#6a4e38'), col('#8a6a4c')]), C0, C0]);
    tpl(G, 'trim', T.hipRoof, X, F.y + yb + 2.74 + 3.4 * s, Z, F.rot + 0.4, 3.45 * s, 1.3 * s, [col('#3a3430'), C0, C0]);
  }
  // clutter on a flat roof at local height H; the roof is dd (local x) by ww (local z)
  function roofClutter(G, F, r, H, dd, ww, o = {}) {
    if (dd < 5 || ww < 5) return;
    const n = o.n !== undefined ? o.n : 1 + ((r() * 3) | 0);
    for (let k = 0; k < n; k++) { // packaged HVAC units with a dark fan grille on top
      const sx = 1.3 + r() * 1.3, sz = 1.0 + r() * 0.8, sy = 0.8 + r() * 0.6;
      const lx = (r() - 0.5) * Math.max(0, dd - sx - 2.4), lz = (r() - 0.5) * Math.max(0, ww - sz - 2.4);
      F.B('trim', lx, H, lz, sx, sy, sz, vary(r, HVAC, 0.1), null, NA);
      F.B('trim', lx + sx * 0.18, H + sy, lz, Math.min(sx, sz) * 0.55, 0.06, Math.min(sx, sz) * 0.55, DARK, null, NA);
    }
    if (dd > 9 && ww > 9 && r() < (o.bulk !== undefined ? o.bulk : 0.7)) { // stair / elevator bulkhead with a door
      const bx = (r() - 0.5) * (dd - 6), bz = (r() - 0.5) * (ww - 6), bh = 2.6 + r() * 0.8, c = o.wall || CONCRETE;
      F.B('trim', bx, H, bz, 2.8, bh, 3.2, c, null, { ao: false, topColor: roofTone(c) });
      F.B('trim', bx + 1.42, H, bz + 0.6, 0.06, 2.1, 0.95, mul3(DARK, 1.4), null, NA);
    }
    if (r() < 0.8) for (let k = 0; k < 2; k++) F.B('trim', (r() - 0.5) * (dd - 3), H, (r() - 0.5) * (ww - 3), 0.28, 0.7 + r() * 0.6, 0.28, METAL, null, NA); // vent stacks
    if (r() < (o.ant !== undefined ? o.ant : 0.35)) { // antenna mast or a satellite dish
      const ax = (r() - 0.5) * (dd - 3), az = (r() - 0.5) * (ww - 3);
      if (r() < 0.5) F.B('trim', ax, H, az, 0.08, 3 + r() * 4, 0.08, METAL, null, NA);
      else { F.B('trim', ax, H, az, 0.1, 0.9, 0.1, METAL, null, NA); const [X, Z] = F.at(ax, az); tpl(G, 'trim', T.cyl8, X, F.y + H + 0.9, Z, r() * 6, 0.45, 0.12, [WHITE, C0, C0]); }
    }
    if (o.tank && r() < o.tank) waterTank(G, F, r, (r() - 0.5) * (dd - 5) * 0.5, (r() - 0.5) * (ww - 5) * 0.5, H, dd > 14 && ww > 14 ? 1.15 : 0.9);
    if (o.billboard && r() < o.billboard && ww > 12) billboard(G, F, r, H, ww);
  }
  function billboard(G, F, r, H, ww) {
    const bw = Math.min(10, ww - 2), bh = bw * 0.42;
    for (const zz of [-bw * 0.35, bw * 0.35]) { F.B('trim', 0, H, zz, 0.18, 2.6, 0.18, IRON, null, NA); F.B('trim', -1.2, H, zz, 0.14, 2.4, 0.14, IRON, null, NA); }
    F.B('trim', -0.1, H + 2.6, 0, 0.12, bh + 0.3, bw + 0.3, IRON, null, NA);
    F.B('trim', 0.4, H + 2.45, 0, 0.9, 0.06, bw, STEEL, null, NA); // catwalk
    atlasQuad(G, 'billboard', F.x, F.y, F.z, F.rot, 0.02, H + 2.75, 0, bw, bh, 1, (r() * 4) | 0, 2);
    atlasQuad(G, 'billboard', F.x, F.y, F.z, F.rot, -0.22, H + 2.75, 0, bw, bh, -1, (r() * 4) | 0, 2);
  }
  // legacy-compatible entry point (gen.js may call it for its own roofs)
  function rooftop(G, r, x, y, z, rot, w, d, H) {
    const F = frame(G, x, y, z, rot);
    roofClutter(G, F, r, H, d, w, { tank: NY ? 0.3 : CHI ? 0.15 : 0, billboard: 0.3 });
  }

  // ---------------------------------------------------------------------------
  // Street level: storefronts with mullions, fascia sign band, door, kick plate, awning or shutter
  // ---------------------------------------------------------------------------
  function shopFront(G, F, r, f, fx, w, y0, h, o = {}) {
    const zc = o.zc || 0, gw = w - 0.5, gy = y0 + 0.4, gh = h - 0.4 - 0.7; // 0.7 m fascia band above the glass
    const B = F.B;
    const frame = pickOf(r, TEMP ? [IRON, col('#2a2d33'), col('#3a2a20'), col('#1f3a2a'), col('#5a1a1a')] : [DARK, col('#2a2d33'), col('#e8e4da'), col('#8a9096'), col('#4a3a2a')]);
    const closed = o.shutter && r() < 0.16;
    if (closed) B('trim', f * (fx + 0.06), gy, zc, 0.08, gh, gw, mix3(col('#8c9094'), col('#a8aab0'), r()), null, NA); // rolled-down shutter
    else B('shopglass', f * (fx + 0.03), gy, zc, 0.06, gh, gw, WHITE, [1 / 24, 1 / gh, r(), -gy / gh], NA);
    B('trim', f * (fx + 0.07), y0, zc, 0.14, 0.4, gw, mul3(frame, 0.8), null, NA); // stall riser
    const n = Math.max(2, Math.round(gw / 2.6));
    for (let i = 0; i <= n; i++) B('trim', f * (fx + 0.1), y0, zc - gw / 2 + (i * gw) / n, 0.12, h - 0.7, 0.12, frame, null, NA);
    B('trim', f * (fx + 0.1), gy + gh * 0.78, zc, 0.1, 0.07, gw, frame, null, NA); // transom bar
    const fasc = o.fascia || pickOf(r, AWN);
    B('trim', f * (fx + 0.12), y0 + h - 0.72, zc, 0.24, 0.72, gw + 0.2, fasc, null, NA); // fascia / sign band
    if (o.shutter) B('trim', f * (fx + 0.26), y0 + h - 0.72 - 0.34, zc, 0.3, 0.34, gw, col('#6a6e74'), null, NA); // shutter housing
    const dz = zc - gw / 2 + ((((r() * n) | 0) + 0.5) * gw) / n; // a recessed door in one bay
    if (!closed) {
      B('trim', f * (fx + 0.02), y0, dz, 0.05, Math.min(2.4, h - 0.8), Math.min(1.1, gw / n - 0.3), mul3(frame, 0.55), null, NA);
      B('trim', f * (fx + 0.09), y0 + 1.0, dz + 0.32, 0.05, 0.45, 0.04, METAL, null, NA);
    }
    if (o.awning && !closed) awning(G, F, r, f, fx, gw, y0 + h - 0.75, zc);
  }
  function awning(G, F, r, f, fx, gw, yTop, zc) {
    const { P, cs, sn } = F;
    const ac = pickOf(r, AWN), striped = !TEMP && r() < 0.45, ax0 = fx + 0.05, ax1 = fx + 1.45, ay0 = yTop, ay1 = yTop - 0.55;
    const strips = striped ? Math.max(2, Math.round(gw / 0.6)) : 1;
    for (let i = 0; i < strips; i++) {
      const za = zc - gw / 2 + (i * gw) / strips, zb = za + gw / strips, c2 = striped && i % 2 ? WHITE : ac;
      quad(G, 'fabric', P(f * ax0, ay0, za), P(f * ax0, ay0, zb), P(f * ax1, ay1, zb), P(f * ax1, ay1, za), [f * cs * 0.4, 0.9, -f * sn * 0.4], null, c2);
      quad(G, 'fabric', P(f * ax0, ay0, za), P(f * ax0, ay0, zb), P(f * ax1, ay1, zb), P(f * ax1, ay1, za), [-f * cs * 0.4, -0.9, f * sn * 0.4], null, mul3(c2, 0.55));
      quad(G, 'fabric', P(f * ax1, ay1, za), P(f * ax1, ay1, zb), P(f * ax1, ay1 - 0.32, zb), P(f * ax1, ay1 - 0.32, za), [f * cs, 0, -f * sn], null, c2);
    }
  }
  // a sidewalk shed (NY scaffolding): posts at the kerb side, a plywood deck at 3.2 m; never past 2.3 m from the facade
  function sidewalkShed(G, F, r, f, fx, w) {
    const dep = 2.2, y0 = 3.1, green = col('#2e5a3a'), ply = col('#6a5a44');
    const xo = f * (fx + dep);
    F.B('trim', f * (fx + dep / 2), y0, 0, dep, 0.35, w, green, null, { ao: false, topColor: ply });
    F.B('trim', f * (fx + dep - 0.05), y0 + 0.35, 0, 0.08, 0.9, w, ply, null, NA);
    const n = Math.max(2, Math.round(w / 3));
    for (let i = 0; i <= n; i++) F.B('trim', xo - f * 0.1, 0, -w / 2 + (i * w) / n, 0.12, y0, 0.12, green, null, NA);
    const [X, Z] = F.at(xo - f * 0.1, 0);
    pushS(G, X, Z, F.rot, 0.12, w / 2);
  }

  // ---------------------------------------------------------------------------
  // Buildings. (x,y,z) ground origin, rot yaw, w = width along local z, d = depth along local x,
  // front = +1/-1: which local-x face looks onto the street.
  // ---------------------------------------------------------------------------
  function building(G, r, x, y, z, rot, w, d, kind, front, hMul = 1, hero = true) {
    const f = front, F = frame(G, x, y, z, rot), B = F.B;
    G.foot.push(x, z, rot, (kind === 'tower' ? d + 5 : d) / 2 + 0.2, (kind === 'tower' ? w + 5 : w) / 2 + 0.2);
    B('trim', 0, -2, 0, d + 0.4, 2.05, w + 0.4, CONCRETE, null, NA); // plinth below grade
    const fn = KIND[kind];
    if (fn) fn(G, F, r, w, d, f, hMul, hero);
  }

  const KIND = {
    // ------------------------------------------------------------ Art Deco (Miami Beach; LA Spanish/deco mix)
    deco(G, F, r, w, d, f, hMul, hero) {
      const B = F.B, nf = 2 + ((r() * 3) | 0), FH = 3.4, H = nf * FH;
      const c = vary(r, pal(r, 'deco'), 0.05), acc = pal(r, 'accent'), neon = pickOf(r, NEON);
      B('facade_deco', 0, 0, 0, d, H, w, c, facadeUV('deco', r));
      if (!hero) { B('trim', 0, H, 0, d + 0.3, 0.8, w + 0.3, WHITE, null, { ao: false, topColor: roofTone(c) }); return; }
      shopFront(G, F, r, f, d / 2, w - 1.0, 0, 3.1, { awning: CA && r() < 0.5, fascia: CA ? mul3(c, 0.8) : acc });
      for (let k = 1; k < nf; k++) B('trim', f * (d / 2 + 0.3), k * FH + 2.62, 0, 0.6, 0.1, w * 0.96, WHITE, null, NA); // eyebrow ledges
      if (MIA) for (const s of [-1, 1]) for (let k = 0; k < 3; k++) B('trim', f * (d / 2 + 0.04), H - 1.6 + k * 0.32, s * (w / 2 - 1.1), 0.08, 0.12, 2.0, acc, null, NA); // racing stripes
      // parapet: plain coping, plus a stepped (ziggurat) centre panel on the street front
      B('trim', 0, H, 0, d + 0.3, 0.8, w + 0.3, CA ? mix3(c, TERRA, 0.65) : WHITE, null, { ao: false, topColor: roofTone(c) });
      const zw = Math.min(6, w * 0.45);
      B('trim', f * (d / 2 - 0.4), H + 0.8, 0, 0.9, 1.1, zw, c, null, NA);
      B('trim', f * (d / 2 - 0.4), H + 1.9, 0, 0.8, 0.8, zw * 0.55, c, null, NA);
      if (r() < (MIA ? 0.75 : 0.3)) { // the central fin with neon edges
        B('trim', f * (d / 2 + 0.25), 0.4, 0, 0.6, H + 3.2, 1.4, acc, null, NA);
        B('neon', f * (d / 2 + 0.57), 0.8, -0.72, 0.05, H + 2.5, 0.06, neon, null, NA);
        B('neon', f * (d / 2 + 0.57), 0.8, 0.72, 0.05, H + 2.5, 0.06, neon, null, NA);
      }
      if (MIA) B('neon', f * (d / 2 + 0.17), H + 0.82, 0, 0.05, 0.07, w + 0.3, neon, null, NA);
      if (r() < 0.45) for (const zz of [-1, 1]) { // rounded corners
        const [X, Z] = F.at(f * (d / 2 - 1.6), zz * (w / 2 - 1.6));
        tpl(G, 'trim', T.cyl, X, F.y, Z, 0, 1.7, H + 0.8, [c, c, c]);
        if (MIA) tpl(G, 'neon', T.cyl8, X, F.y + H + 0.6, Z, 0, 1.75, 0.08, [neon, neon, neon]);
      }
      sign(G, F.x, F.y, F.z, F.rot, f * (d / 2 + 0.27), 2.42, 0, Math.min(w - 2.5, 6.5), 0.62, f, (r() * 16) | 0);
      roofClutter(G, F, r, H, d - 1, w - 1, { n: 1 + ((r() * 2) | 0), billboard: 0.15 });
    },
    // ------------------------------------------------------------ condos / apartments
    condo(G, F, r, w, d, f, hMul, hero) {
      const B = F.B, nf = Math.max(3, Math.round((5 + ((r() * 10) | 0)) * hMul)), FH = 3.2, H = nf * FH;
      const c = vary(r, pal(r, 'condo'), 0.04), acc = pal(r, 'accent');
      B('facade_condo', 0, 0, 0, d, H, w, c, facadeUV('condo', r));
      B('trim', 0, H, 0, d + 0.4, 0.9, w + 0.4, mul3(c, 1.04), null, { ao: false, topColor: roofTone(c) });
      if (hero) {
        if (CA && r() < 0.5) { // LA: a tuck-under parking podium (dark bays between columns) instead of shops
          B('trim', f * (d / 2 + 0.02), 0, 0, 0.05, 2.6, w - 1.0, col('#1a1b1e'), null, NA);
          const n = Math.max(2, Math.round(w / 5.5));
          for (let i = 0; i <= n; i++) B('trim', f * (d / 2 + 0.15), 0, -w / 2 + 0.5 + (i * (w - 1)) / n, 0.35, 3.0, 0.45, c, null, NA);
          B('trim', f * (d / 2 + 0.15), 2.6, 0, 0.35, 0.45, w - 0.6, c, null, NA);
        } else shopFront(G, F, r, f, d / 2, w - 1.4, 0, 3.1, { awning: r() < 0.3 });
        const solid = CA; // LA: solid stucco balcony walls; Miami: slab edges and glass rails
        const bw = w - 1.2, bd = MIA ? 1.6 : 1.3;
        for (let k = 1; k < nf; k++) {
          B('trim', f * (d / 2 + bd / 2), k * FH - 0.14, 0, bd, 0.18, bw, WHITE, null, NA);
          if (solid) B('trim', f * (d / 2 + bd - 0.07), k * FH + 0.04, 0, 0.14, 1.0, bw, mul3(c, 0.97), null, NA);
          else {
            B('rail', f * (d / 2 + bd - 0.03), k * FH + 0.04, 0, 0.05, 1.0, bw, WHITE, null, NA);
            B('trim', f * (d / 2 + bd - 0.03), k * FH + 1.02, 0, 0.07, 0.06, bw, mul3(WHITE, 0.9), null, NA); // handrail
          }
          if (k % 1 === 0 && bw > 9) B('trim', f * (d / 2 + bd / 2), k * FH + 0.04, 0, bd, 1.0, 0.12, mul3(c, 0.95), null, NA); // party wall between balconies
        }
        if (r() < 0.6) B('trim', 0, 0, (r() < 0.5 ? -1 : 1) * (w / 2 + 0.06), d * 0.3, H + 0.8, 0.14, acc, null, NA);
        if (MIA && r() < 0.6) { // a roof-top pergola frame (Miami)
          const pw = Math.min(8, w * 0.5), pd = Math.min(6, d * 0.5);
          for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B('trim', a * pd / 2, H + 0.9, b * pw / 2, 0.25, 2.6, 0.25, WHITE, null, NA);
          B('trim', 0, H + 3.5, 0, pd + 0.4, 0.3, pw + 0.4, WHITE, null, NA);
        }
      }
      B('trim', (r() - 0.5) * d * 0.4, H + 0.9, (r() - 0.5) * w * 0.4, 3, 2.8, 3.5, mul3(c, 0.95), null, { ao: false, topColor: roofTone(c) }); // lift overrun
      if (hero) roofClutter(G, F, r, H + 0.2, d - 1, w - 1, { bulk: 0, billboard: CA ? 0.25 : 0.1 });
    },
    // ------------------------------------------------------------ office / residential towers
    tower(G, F, r, w, d, f, hMul, hero) {
      const B = F.B, nf = Math.max(8, Math.round((14 + ((r() * 34) | 0)) * hMul)), FH = 3.8, H = nf * FH, PD = 9;
      const tint = vary(r, pal(r, 'tower'), 0.05), neon = pickOf(r, NEON), uv = facadeUV('tower', r);
      const base = CHI ? GRANITE : NY ? mix3(LIME, GRANITE, 0.3) : CONCRETE;
      B('facade_condo', 0, 0, 0, d + 5, PD, w + 5, base, facadeUV('condo', r));
      if (hero) {
        shopFront(G, F, r, f, (d + 5) / 2, w + 3.4, 0, 4.6, { fascia: mul3(base, 0.7) });
        B('trim', f * ((d + 5) / 2 + 1.6), 4.7, 0, 3.2, 0.25, w * 0.6, WHITE, null, NA); // entrance canopy
      }
      B('trim', 0, PD, 0, d + 5.3, 0.6, w + 5.3, mul3(base, 1.1), null, { ao: false, topColor: roofTone(base) });
      let top, dd, ww;
      if (CHI && r() < 0.45) { // bundled tubes (Willis-style): stepped prisms offset to one side
        const H1 = H * (0.55 + r() * 0.15);
        B('facade_tower', 0, PD, 0, d, H1, w, tint, uv, NA);
        B('trim', 0, PD + H1, 0, d + 0.2, 1.2, w + 0.2, mul3(tint, 0.6), null, NA);
        const s = r() < 0.5 ? -1 : 1;
        B('facade_tower', s * d * 0.2, PD + H1 + 1.2, w * 0.2 * s, d * 0.6, H - H1, w * 0.6, tint, uv, NA);
        top = PD + H + 1.2; dd = d * 0.6; ww = w * 0.6;
        B('trim', s * d * 0.2, top, w * 0.2 * s, dd + 0.2, 2.4, ww + 0.2, mul3(tint, 0.6), null, NA);
        for (const a of [-1, 1]) B('trim', s * d * 0.2 + a * dd * 0.25, top + 2.4, w * 0.2 * s, 0.6, 12 + r() * 12, 0.6, METAL, null, NA);
        roofClutter(G, F, r, PD + H1 + 1.2, d * 0.35, w * 0.35, { n: 2, bulk: 0 });
        return;
      }
      const H1 = H * (0.58 + r() * 0.2), H2 = H - H1;
      B('facade_tower', 0, PD, 0, d, H1, w, tint, uv, NA);
      const s2 = 0.72 + r() * 0.12;
      B('trim', 0, PD + H1, 0, d + 0.5, 0.7, w + 0.5, CHI ? mul3(tint, 0.6) : WHITE, null, { ao: false, topColor: roofTone(tint) });
      B('facade_tower', 0, PD + H1 + 0.7, 0, d * s2, H2, w * s2, tint, uv, NA);
      if (hero) { // vertical piers on the street face of the shaft
        const n = Math.max(2, Math.floor(w / 6)), pc = CHI ? mul3(tint, 0.55) : NY ? LIME : WHITE;
        for (let i = 0; i <= n; i++) B('trim', f * (d / 2 + 0.15), PD, -w / 2 + (i * w) / n, 0.3, H1, 0.35, pc, null, NA);
      }
      top = PD + H + 0.7; dd = d * s2; ww = w * s2;
      if (CA || (NY && r() < 0.5)) { // Art Deco crown: stepped tiers with fins (Hollywood / Midtown)
        const cc = CA ? mix3(LIME, tint, 0.3) : LIME;
        B('trim', 0, top, 0, dd + 0.4, 3.0, ww + 0.4, cc, null, { ao: false, topColor: roofTone(cc) });
        B('trim', 0, top + 3.0, 0, dd * 0.72, 3.2, ww * 0.72, cc, null, { ao: false, topColor: roofTone(cc) });
        B('trim', 0, top + 6.2, 0, dd * 0.44, 3.0, ww * 0.44, cc, null, { ao: false, topColor: roofTone(cc) });
        for (const s of [-1, 1]) for (const k of [0.18, 0.32]) B('trim', f * (dd * 0.36 + 0.1), top + 3.0, s * ww * k, 0.3, 5.5, 0.4, cc, null, NA);
        B('neon', 0, top + 2.95, ww / 2 + 0.22, dd + 0.4, 0.08, 0.06, neon, null, NA);
        B('neon', 0, top + 2.95, -ww / 2 - 0.22, dd + 0.4, 0.08, 0.06, neon, null, NA);
        B('trim', 0, top + 9.2, 0, 0.3, 8 + r() * 10, 0.3, METAL, null, NA);
        B('neon', 0, top + 9.2 + 8, 0, 0.45, 0.45, 0.45, RED, null, NA);
        return;
      }
      // mechanical penthouse with louvres, neon edge lines (Miami: white open crown frame)
      B('trim', 0, top, 0, dd + 0.4, 2.8, ww + 0.4, CHI ? mul3(tint, 0.55) : MIA ? WHITE : mix3(tint, WHITE, 0.4), null, { ao: false, topColor: roofTone(tint) });
      if (MIA) {
        for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B('trim', a * (dd / 2 - 0.2), top + 2.8, b * (ww / 2 - 0.2), 0.5, 5, 0.5, WHITE, null, NA);
        B('trim', 0, top + 7.8, 0, dd + 0.6, 0.6, ww + 0.6, WHITE, null, NA);
      }
      const ny = MIA ? top + 7.8 : top + 2.7;
      B('neon', dd / 2 + 0.24, ny, 0, 0.06, 0.08, ww + 0.4, neon, null, NA);
      B('neon', -dd / 2 - 0.24, ny, 0, 0.06, 0.08, ww + 0.4, neon, null, NA);
      B('neon', 0, ny, ww / 2 + 0.24, dd + 0.4, 0.08, 0.06, neon, null, NA);
      B('neon', 0, ny, -ww / 2 - 0.24, dd + 0.4, 0.08, 0.06, neon, null, NA);
      if (r() < 0.6) { B('trim', 0, top + 2.8, 0, 0.35, 10 + r() * 14, 0.35, METAL, null, NA); }
      B('neon', 0, top + 2.8 + (r() < 0.6 ? 18 : 0.3), 0, 0.5, 0.5, 0.5, RED, null, NA);
      roofClutter(G, F, r, PD + H1 + 0.7, d, w * (1 - s2) * 0.5 + 0.1 > 5 ? w : 0, { n: 2, bulk: 0 });
    },
    // ------------------------------------------------------------ detached houses
    house(G, F, r, w, d, f, hMul, hero) {
      const B = F.B, nf = r() < (CA ? 0.65 : 0.5) ? 1 : 2, FH = 3.0, H = nf * FH;
      const c = vary(r, pal(r, 'house'), 0.04), trimC = TEMP ? LIME : WHITE, acc = pal(r, 'accent');
      B('facade_house', 0, 0, 0, d, H, w, c, facadeUV('house', r));
      B('trim', 0, -0.05, 0, d + 0.25, 0.45, w + 0.25, mul3(c, 0.78), null, { ao: false, noTop: true }); // foundation / water table
      const flat = !TEMP && r() < 0.28;
      if (flat) { // mid-century: a thin flat roof slab with a deep overhang
        B('trim', 0, H, 0, d + 1.8, 0.32, w + 1.8, WHITE, null, { ao: false, topColor: pal(r, 'flat') });
        B('trim', 0, H + 0.32, 0, d * 0.5, 0.9, 1.0, mul3(c, 0.9), null, NA); // clerestory chimney block
      } else {
        const roofC = pal(r, 'roof');
        B('trim', 0, H - 0.05, 0, d + 1.3, 0.16, w + 1.3, TEMP ? mul3(trimC, 0.9) : mul3(roofC, 0.9), null, { ao: false, noTop: true }); // eave fascia
        tpl(G, 'trim', T.hipRoof, F.x, F.y + H + 0.1, F.z, F.rot, d * 1.18, (TEMP ? 2.8 : 2.1) + (d > 11 ? 0.4 : 0), [roofC, roofC, roofC], 0.5, w * 1.18);
        if (TEMP) { const [X, Z] = F.at(-f * d * 0.2, w * 0.3); box(G, 'trim', X, F.y + H - 0.4, Z, F.rot, 0, 0, 0, 0.8, 3.4, 0.9, mul3(c, 0.9), null, NA); } // chimney
      }
      // front door with a small porch roof on two posts, and a walk to the street
      const dz = w * 0.22;
      B('trim', f * (d / 2 + 0.03), 0, dz, 0.06, 2.3, 1.0, acc, null, NA);
      B('trim', f * (d / 2 + 0.06), 2.35, dz, 0.1, 0.25, 1.5, trimC, null, NA);
      if (hero) {
        B('trim', f * (d / 2 + 0.75), 2.55, dz, 1.6, 0.14, 2.6, TEMP ? pal(r, 'roof') : trimC, null, NA);
        for (const s of [-1, 1]) B('trim', f * (d / 2 + 1.45), 0, dz + s * 1.15, 0.14, 2.55, 0.14, trimC, null, NA);
        B('trim', f * (d / 2 + 0.8), 0, dz, 1.6, 0.18, 2.0, PLAZA, null, NA); // porch step
        B('trim', f * (d / 2 + 1.4), 0, dz, 2.0, 0.05, 1.1, mix3(PLAZA, WALK, 0.5), null, { ao: false, noTop: false }); // the walk
      }
      if (!TEMP && hero && r() < 0.7) { // LA/Miami: an attached garage door with a driveway apron
        const gw = r() < 0.4 ? 5.0 : 2.8, gz = -w / 2 + gw / 2 + 0.6;
        B('trim', f * (d / 2 + 0.04), 0, gz, 0.08, 2.25, gw, GARAGE, null, NA);
        for (let k = 1; k < 4; k++) B('trim', f * (d / 2 + 0.085), k * 0.56, gz, 0.02, 0.03, gw, mul3(GARAGE, 0.8), null, NA);
        B('trim', f * (d / 2 + 1.3), 0, gz, 2.6, 0.04, gw + 0.6, mix3(CONCRETE, WALK, 0.5), null, NA);
      } else if (hero) B('trim', f * (d / 2 + 0.03), 0.9, -w * 0.22, 0.08, 1.4, 1.8, mul3(trimC, 0.9), null, NA); // a picture window frame
      if (!TEMP && r() < 0.6) { // backyard pool and deck
        B('trim', -f * (d / 2 + 3.4), 0, 0, 4.6, 0.12, Math.min(9, w - 1), WHITE, null, { ao: false, noTop: true });
        B('pool', -f * (d / 2 + 3.4), 0.12, 0, 4.0, 0.02, Math.min(8.4, w - 1.6), WHITE, null, NA);
      }
    },
    // ------------------------------------------------------------ pre-war masonry: base, shaft, setbacks, cornices
    classic(G, F, r, w, d, f, hMul, hero) {
      const B = F.B, nf = Math.max(4, Math.round((10 + ((r() * 22) | 0)) * hMul)), FH = 3.4, H = nf * FH;
      const c = vary(r, pal(r, 'classic', 'brown'), 0.05), uv = facadeUV('brick', r);
      const stone = CHI ? (r() < 0.5 ? GRANITE : mix3(LIME, GRANITE, 0.25)) : mix3(LIME, c, 0.25), BASE = 4.4;
      B('facade_condo', 0, 0, 0, d, BASE, w, stone, facadeUV('condo', r));
      if (hero) {
        const bays = w > 14 ? 2 : 1;
        for (let i = 0; i < bays; i++) shopFront(G, F, r, f, d / 2, w / bays - 0.6, 0, 3.9, { awning: r() < 0.55, shutter: true, zc: -w / 2 + (w / bays) * (i + 0.5) });
      }
      B('trim', 0, BASE, 0, d + 0.35, 0.45, w + 0.35, mix3(stone, LIME, 0.4), null, NA); // belt course
      const H1 = Math.min(H, BASE + (H - BASE) * (0.6 + r() * 0.25));
      B('facade_brick', 0, BASE + 0.45, 0, d, H1 - BASE - 0.45, w, c, uv);
      const corn = CHI ? mix3(c, col('#c87a50'), 0.5) : mix3(c, LIME, 0.5); // terra-cotta (Chicago) / limestone (NY) cornice
      B('trim', 0, H1 - 0.5, 0, d + 0.5, 0.5, w + 0.5, corn, null, NA);
      B('trim', 0, H1, 0, d + 1.1, 0.55, w + 1.1, corn, null, { ao: false, topColor: roofTone(c) });
      if (hero) { // pilasters on the street face, every few bays
        const n = Math.max(2, Math.round(w / 7.2));
        for (let i = 0; i <= n; i++) B('trim', f * (d / 2 + 0.12), BASE + 0.45, -w / 2 + 0.3 + (i * (w - 0.6)) / n, 0.24, H1 - BASE - 1.0, 0.6, mul3(c, 1.07), null, NA);
      }
      let top = H1 + 0.55, dd = d, ww = w;
      if (H > H1 + 6) { // setback tiers (wedding cake)
        dd = d * 0.78; ww = w * 0.8;
        const H2 = H > H1 + 24 && NY ? (H - H1) * 0.6 : H - H1;
        B('facade_brick', 0, top, 0, dd, H2, ww, c, uv);
        top += H2;
        B('trim', 0, top, 0, dd + 0.7, 0.6, ww + 0.7, corn, null, { ao: false, topColor: roofTone(c) });
        top += 0.6;
        if (H2 < H - H1) {
          const dd2 = dd * 0.7, ww2 = ww * 0.7, H3 = H - H1 - H2;
          B('facade_brick', 0, top, 0, dd2, H3, ww2, c, uv);
          roofClutter(G, F, r, top, dd, ww, { n: 1, bulk: 0, ant: 0 });
          top += H3;
          B('trim', 0, top, 0, dd2 + 0.6, 0.6, ww2 + 0.6, corn, null, { ao: false, topColor: roofTone(c) });
          top += 0.6; dd = dd2; ww = ww2;
          if (r() < 0.5) { B('trim', 0, top, 0, dd * 0.5, 4, ww * 0.5, corn, null, NA); B('trim', 0, top + 4, 0, 0.3, 6 + r() * 6, 0.3, METAL, null, NA); }
        }
      }
      parapet(F, top, dd, ww, mul3(c, 0.95), 0.8);
      if (hero || NY) roofClutter(G, F, r, top, dd, ww, { tank: NY ? 0.75 : CHI ? 0.25 : 0, billboard: CHI ? 0.15 : 0.08, n: hero ? undefined : 0 });
      if (NY && hero && r() < 0.14) sidewalkShed(G, F, r, f, d / 2, w - 0.4);
    },
    // ------------------------------------------------------------ row houses: NY brownstone / tenement, Chicago 3-flat / greystone
    brown(G, F, r, w, d, f, hMul, hero) {
      const B = F.B;
      if (NY && r() < 0.42) return KIND.tenement(G, F, r, w, d, f, hMul, hero);
      const nf = 3 + ((r() * 2) | 0) + (NY ? 1 : 0) - (CHI ? 0 : 0), FH = 3.3, H = nf * FH + 1.2;
      const c = vary(r, pal(r, 'brown', 'classic'), 0.05), stone = mix3(LIME, c, 0.2);
      B('facade_brick', 0, 0, 0, d, H, w, c, facadeUV('brick', r));
      B('trim', 0, H, 0, d + 0.2, 0.25, w + 0.2, mul3(c, 0.8), null, { ao: false, topColor: roofTone(c) });
      const cornC = NY ? mix3(c, IRON, 0.45) : r() < 0.5 ? mix3(c, IRON, 0.5) : stone; // pressed-metal or stone cornice
      B('trim', f * (d / 2 + 0.35), H - 0.85, 0, 0.7, 0.85, w + 0.05, cornC, null, NA);
      if (!hero) return;
      for (let k = 0; k < Math.max(2, Math.round(w / 1.6)); k++) B('trim', f * (d / 2 + 0.2), H - 1.35, -w / 2 + 0.45 + k * 1.6, 0.4, 0.5, 0.22, cornC, null, NA); // brackets
      for (let k = 1; k < nf; k++) B('trim', f * (d / 2 + 0.06), 1.2 + k * FH - 2.0, 0, 0.12, 0.14, w, stone, null, NA); // sill courses
      const sz = NY ? -w * 0.25 : w * 0.28; // the entrance side
      if (NY) { // brownstone stoop: steps, cheek walls, iron railings, door hood, areaway fence
        const sw = 1.7, run = 2.6, rise = 1.7;
        for (let k = 0; k < 6; k++) B('trim', f * (d / 2 + 0.25 + k * (run / 6)), 0, sz, run / 6 + 0.02, rise - k * (rise / 6), sw, mul3(c, 0.92), null, NA);
        for (const s of [-1, 1]) {
          B('trim', f * (d / 2 + run / 2 + 0.25), 0, sz + s * (sw / 2 + 0.12), run + 0.1, 0.55, 0.24, mul3(c, 0.85), null, NA);
          F.slab('trim', [f * (d / 2 + 0.3), rise + 0.95, sz + s * (sw / 2 + 0.08)], [f * (d / 2 + run + 0.25), 0.95, sz + s * (sw / 2 + 0.08)], 0.06, IRON);
        }
        B('trim', f * (d / 2 + 0.02), rise, sz, 0.06, 2.6, 1.3, col('#3a2418'), null, NA); // door
        B('trim', f * (d / 2 + 0.2), rise + 2.7, sz, 0.4, 0.3, 2.0, stone, null, NA); // door hood
        const fx = d / 2 + run + 0.45, za = sz + sw / 2 + 0.25, zb = w / 2 - 0.2; // areaway fence beside the stoop
        if (zb - za > 1) { B('trim', f * fx, 0, (za + zb) / 2, 0.05, 1.0, zb - za, IRON, null, NA); B('trim', f * fx, 0.95, (za + zb) / 2, 0.08, 0.06, zb - za, IRON, null, NA); }
        const [X, Z] = F.at(f * (d / 2 + run / 2 + 0.3), 0);
        pushS(G, X, Z, F.rot, run / 2 + 0.2, w / 2 - 0.3);
      } else { // Chicago 3-flat: a three-sided bay of brick windows, a short stair to a raised entry
        const bw = Math.min(w * 0.42, 4.2), bd = 0.95, y0 = 0.9, y1 = nf * FH + 0.4, bz = -w * 0.15;
        const { P, N } = F, uvb = facadeUV('brick', r);
        const pts = [[d / 2, bz - bw / 2 - 0.5], [d / 2 + bd, bz - bw / 2], [d / 2 + bd, bz + bw / 2], [d / 2, bz + bw / 2 + 0.5]];
        let u = 0;
        for (let i = 0; i < 3; i++) {
          const [ax, az] = pts[i], [bx2, bz2] = pts[i + 1], len = Math.hypot(bx2 - ax, bz2 - az), nl = len || 1;
          const uvs = [[uvb[2] + u * uvb[0], y0 * uvb[1] + uvb[3]], [uvb[2] + (u + len) * uvb[0], y0 * uvb[1] + uvb[3]], [uvb[2] + (u + len) * uvb[0], y1 * uvb[1] + uvb[3]], [uvb[2] + u * uvb[0], y1 * uvb[1] + uvb[3]]];
          quad(G, 'facade_brick', P(f * ax, y0, az), P(f * bx2, y0, bz2), P(f * bx2, y1, bz2), P(f * ax, y1, az), N(f * (bz2 - az) / nl, 0, -(bx2 - ax) / nl), uvs, c);
          u += len;
        }
        B('trim', f * (d / 2 + bd / 2), y1, bz, bd + 0.3, 0.35, bw + 1.3, stone, null, NA); // bay cap
        B('trim', f * (d / 2 + bd / 2), y0 - 0.25, bz, bd, 0.25, bw + 1.0, stone, null, NA);
        for (let k = 0; k < 4; k++) B('trim', f * (d / 2 + 0.3 + k * 0.32), 0, sz, 0.34, 1.0 - k * 0.24, 1.5, stone, null, NA); // front steps
        B('trim', f * (d / 2 + 0.02), 1.0, sz, 0.06, 2.3, 1.1, col('#3a2418'), null, NA);
        B('trim', f * (d / 2 + 0.15), 3.4, sz, 0.3, 0.2, 1.6, stone, null, NA);
      }
      roofClutter(G, F, r, H + 0.25, d - 1, w - 0.5, { n: 1, bulk: 0, ant: 0.5 });
    },
    // NY tenement: 5–6 storey walk-up, shops at street level, a zig-zag fire escape on the facade
    tenement(G, F, r, w, d, f, hMul, hero) {
      const B = F.B, nf = 5 + ((r() * 2) | 0), FH = 3.2, G0 = 3.8, H = G0 + (nf - 1) * FH;
      const c = vary(r, pal(r, 'brown', 'classic'), 0.06), stone = mix3(LIME, c, 0.2);
      B('facade_condo', 0, 0, 0, d, G0, w, mix3(c, DARK, 0.3), facadeUV('condo', r));
      B('facade_brick', 0, G0, 0, d, H - G0, w, c, facadeUV('brick', r));
      B('trim', 0, H, 0, d + 0.2, 0.3, w + 0.2, mul3(c, 0.8), null, { ao: false, topColor: roofTone(c) });
      const cornC = mix3(c, IRON, 0.5);
      B('trim', f * (d / 2 + 0.4), H - 0.9, 0, 0.8, 0.9, w + 0.1, cornC, null, NA);
      if (!hero) return;
      for (let k = 0; k < Math.max(2, Math.round(w / 1.5)); k++) B('trim', f * (d / 2 + 0.22), H - 1.4, -w / 2 + 0.4 + k * 1.5, 0.44, 0.5, 0.2, cornC, null, NA);
      shopFront(G, F, r, f, d / 2, w - 0.4, 0, G0 - 0.1, { awning: r() < 0.5, shutter: true });
      // fire escape: platforms per floor, rails, alternating stairs, a drop ladder over the shop
      const fw = Math.min(w - 1.4, 6.2), fz = (r() - 0.5) * (w - fw - 1.2), dep = 1.15, fe = col('#18191c');
      for (let k = 1; k < nf; k++) {
        const yk = G0 + (k - 1) * FH - 0.05;
        B('rust', f * (d / 2 + dep / 2), yk, fz, dep, 0.07, fw, fe, null, NA);
        B('rust', f * (d / 2 + dep - 0.02), yk + 0.95, fz, 0.05, 0.05, fw, fe, null, NA);
        B('rust', f * (d / 2 + dep - 0.02), yk + 0.45, fz, 0.03, 0.03, fw, fe, null, NA);
        for (const s of [-1, 1]) B('rust', f * (d / 2 + dep / 2), yk + 0.95, fz + s * (fw / 2 - 0.02), dep, 0.05, 0.05, fe, null, NA);
        for (let i = 0; i <= 3; i++) B('rust', f * (d / 2 + dep - 0.02), yk, fz - fw / 2 + (i * fw) / 3, 0.04, 0.98, 0.04, fe, null, NA);
        if (k < nf - 1) { // the stair to the next platform, alternating direction
          const s = k % 2 ? 1 : -1, za = fz - s * (fw / 2 - 0.9), zb = fz + s * (fw / 2 - 0.9);
          const a = [f * (d / 2 + dep * 0.55), yk + 0.07, za], b = [f * (d / 2 + dep * 0.55), yk + FH, zb];
          const { P } = F, hw = 0.32;
          const A = P(a[0] - hw, a[1], a[2]), Bp = P(b[0] - hw, b[1], b[2]), Cp = P(b[0] + hw, b[1], b[2]), D = P(a[0] + hw, a[1], a[2]);
          const up = F.N(0, 1, 0);
          quad(G, 'rust', A, Bp, Cp, D, [up[0], 1, up[2]], null, fe);
          quad(G, 'rust', A, Bp, Cp, D, [0, -1, 0], null, fe);
        }
      }
      B('rust', f * (d / 2 + dep * 0.55), G0 - 2.6, fz + fw / 2 - 0.8, 0.05, 2.5, 0.5, fe, null, NA); // drop ladder
      roofClutter(G, F, r, H + 0.3, d - 1, w - 0.5, { n: 1, bulk: 0.8, tank: w > 9 ? 0.15 : 0, ant: 0.5 });
    },
    // ------------------------------------------------------------ industrial: brick lofts or sheds, sawtooth roofs, docks
    warehouse(G, F, r, w, d, f, hMul, hero) {
      const B = F.B, H = 7 + r() * 5;
      const loft = TEMP && r() < 0.6; // a brick loft with rows of windows (Chicago / NY), else a plain shed
      const c = loft ? vary(r, pal(r, 'brown', 'classic'), 0.06) : pickOf(r, [CONCRETE, col('#a8a090'), col('#8a5a44'), col('#c8c0b0'), col('#9aa4a8'), col('#7a6a5a')]);
      if (loft) { const uv = facadeUV('brick', r); uv[3] = 0; B('facade_brick', 0, 0, 0, d, H, w, c, uv); } else B('rust', 0, 0, 0, d, H, w, c);
      for (let k = 0; k < 2; k++) B('rust', f * (d / 2 + 0.03), 1.2 + k * (H - 2.2) * 0.5 + 0.2, 0, 0.06, 0.12, w, mul3(c, 0.8), null, NA); // panel joints / string courses
      B('glass', f * (d / 2 + 0.02), H - 2.6, 0, 0.04, 1.2, w - 2, WHITE, null, NA);
      const nd = Math.max(1, Math.floor(w / 9));
      for (let i = 0; i < nd; i++) {
        const zz = -w / 2 + (w / nd) * (i + 0.5), dw = Math.min(4, w / nd - 1.5);
        B('rust', f * (d / 2 + 0.04), 0, zz, 0.08, 4.4, dw, col('#5a5e64'), null, NA);
        for (let k = 1; k < 6; k++) B('rust', f * (d / 2 + 0.085), k * 0.73, zz, 0.02, 0.04, dw, col('#484c52'), null, NA); // roll-up slats
        B('rust', f * (d / 2 + 0.1), 4.45, zz, 0.2, 0.3, dw + 0.4, DARK, null, NA);
      }
      if (r() < 0.45 && d > 12) { // sawtooth roof with north-light glazing
        const nT = Math.max(2, Math.floor(d / 7)), tw = d / nT, th = 1.8, { P, N } = F;
        for (let i = 0; i < nT; i++) {
          const x0 = -d / 2 + i * tw, x1 = x0 + tw;
          quad(G, 'trim', P(x0, H, -w / 2), P(x0, H, w / 2), P(x1, H + th, w / 2), P(x1, H + th, -w / 2), N(-th, tw, 0), null, mix3(c, TAR, 0.5));
          quad(G, 'glass', P(x1, H, -w / 2), P(x1, H, w / 2), P(x1, H + th, w / 2), P(x1, H + th, -w / 2), N(1, 0, 0), null, WHITE);
          for (const s of [-1, 1]) quad(G, 'trim', P(x0, H, s * w / 2), P(x1, H, s * w / 2), P(x1, H + th, s * w / 2), P(x1, H, s * w / 2), N(0, 0, s), null, c);
        }
      } else {
        parapet(F, H, d, w, mul3(c, 0.85), 0.7);
        B('trim', 0, H - 0.02, 0, d - 0.6, 0.04, w - 0.6, mix3(c, TAR, 0.6), null, NA);
      }
      if (hero) {
        B('trim', f * (d / 2 + 1.2), 0, 0, 2.4, 1.2, w * 0.6, CONCRETE, null, NA); // loading dock
        for (let k = 0; k < Math.max(1, nd); k++) B('trim', f * (d / 2 + 2.38), 0.3, -w * 0.3 + (k + 0.5) * (w * 0.6 / Math.max(1, nd)), 0.08, 0.6, 0.5, IRON, null, NA); // dock bumpers
        if (r() < 0.5) roofClutter(G, F, r, H, d - 2, w - 2, { n: 2, billboard: 0.3, tank: NY ? 0.3 : 0 });
        if (r() < 0.4) { const [X, Z] = F.at(-f * d * 0.3, w * 0.3); tpl(G, 'trim', T.cyl8, X, F.y + H, Z, 0, 1.4, 3.0, [METAL, METAL, METAL]); }
      }
    },
    // ------------------------------------------------------------ one-storey retail row (LA strip mall with pole sign)
    shop(G, F, r, w, d, f, hMul, hero) {
      const B = F.B, H = TEMP ? 5.4 + ((r() * 2) | 0) * 3.2 : 5.3, c = vary(r, pal(r, 'shop', 'deco'), 0.05);
      B('facade_deco', 0, 0, 0, d, H, w, c, H > 6 ? facadeUV('deco', r) : [0, 0, 0.02, 0.98]);
      B('trim', 0, H, 0, d + 0.3, 1.1, w + 0.3, TEMP ? mix3(c, LIME, 0.4) : mul3(c, 1.06), null, { ao: false, topColor: roofTone(c) }); // parapet / false front
      B('trim', f * (d / 2 + 0.2), H + 0.85, 0, 0.4, 0.25, w + 0.4, TEMP ? mix3(c, IRON, 0.4) : WHITE, null, NA); // coping
      if (hero || r() < 0.5) roofClutter(G, F, r, H, d - 1, w - 1, { n: 1 + ((r() * 2) | 0), bulk: 0, billboard: CA ? 0.35 : 0.2 });
      const units = Math.max(1, Math.round(w / 8)), uw = w / units;
      for (let i = 0; i < units; i++) {
        const uz = -w / 2 + uw * (i + 0.5);
        shopFront(G, F, r, f, d / 2, uw - 0.5, 0, 4.0, { awning: r() < (TEMP ? 0.55 : 0.7), shutter: TEMP, zc: uz });
        sign(G, F.x, F.y, F.z, F.rot, f * (d / 2 + 0.25), 3.36, uz, Math.min(uw - 1.4, 5.0), 0.62, f, (r() * 16) | 0);
      }
      if (CA && hero && r() < 0.4 && w > 14) { // a pole sign at the street corner
        const pz = (r() < 0.5 ? -1 : 1) * (w / 2 - 0.8), px = f * (d / 2 + 1.2), ph = 6.5 + r() * 2;
        B('trim', px, 0, pz, 0.35, ph, 0.35, STEEL, null, NA);
        B('trim', px, ph, pz, 0.5, 1.8, 3.6, WHITE, null, NA);
        for (const s of [-1, 1]) atlasQuad(G, 'sign', F.x, F.y, F.z, F.rot, px + s * 0.27, ph + 0.2, pz, 3.3, 1.4, s, (r() * 16) | 0, 4);
        const [X, Z] = F.at(px, pz); pushS(G, X, Z, F.rot, 0.25, 0.25);
      }
    },
  };

  // ---------------------------------------------------------------------------
  // Special lots: plaza with fountain, striped parking lot, gas station
  // ---------------------------------------------------------------------------
  const treeCols = ctx.treeCols || (() => [col('#5a4636'), col('#4f7a3a'), col('#3a3028')]);
  const cStreetTree = ctx.cStreetTree || null;
  function parkCar(G, r, x, y, z, rot) {
    if (ctx.parkedCar) { ctx.parkedCar(G, x, y, z, rot, r, 'lot'); return; }
    if (!T.pcar) return;
    tpl(G, 'trim', T.pcar, x, y, z, rot, 1, 1, [pickOf(r, PCAR), col('#1c2228'), col('#141414')]);
    pushS(G, x, z, rot, 2.2, 0.95);
  }
  function special(G, r, L, y0) {
    const { x, z, w, d } = L;
    let y = y0; // sit on the highest point of the lot, on a plinth down to the lowest
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) y = Math.max(y, W.baseH(x + a * d * 0.45, z + b * w * 0.45));
    y += 0.02;
    const F = frame(G, x, y, z, 0);
    const plinth = (c) => box(G, 'trim', x, y, z, 0, 0, y0 - y - 0.3, 0, d, y - y0 + 0.36, w, c, null, NA);
    const B = (name, lx, ly, lz, sx, sy, sz, c, o) => box(G, name, x, y, z, 0, lx, ly, lz, sx, sy, sz, c, null, Object.assign({ ao: false }, o || {}));
    if (L.kind === 'plaza') {
      plinth(mix3(PLAZA, WALK, 0.3));
      for (let k = -2; k <= 2; k++) { B('trim', k * d * 0.18, 0.06, 0, 0.25, 0.01, w - 2, mix3(PLAZA, GRANITE, 0.4)); B('trim', 0, 0.06, k * w * 0.18, d - 2, 0.012, 0.25, mix3(PLAZA, GRANITE, 0.4)); } // paving bands
      tpl(G, 'trim', T.cyl, x, y + 0.08, z, 0, 4.2, 0.6, [mix3(CONCRETE, LIME, 0.5), C0, C0]);
      tpl(G, 'pool', T.cyl, x, y + 0.1, z, 0, 3.8, 0.55, [WHITE, C0, C0]);
      tpl(G, 'trim', T.cyl8, x, y + 0.6, z, 0, 0.5, 1.4, [CONCRETE, C0, C0]);
      tpl(G, 'trim', T.cyl8, x, y + 2.0, z, 0, 1.3, 0.18, [CONCRETE, C0, C0]);
      tpl(G, 'pool', T.cyl8, x, y + 2.18, z, 0, 0.9, 0.5, [WHITE, C0, C0]);
      pushS(G, x, z, 0, 4.2, 4.2);
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const tx = a * d * 0.32, tz = b * w * 0.32;
        if (cStreetTree) tpl(G, 'props', cStreetTree(r()), x + tx, y + 0.5, z + tz, r() * 6, 0.85, 0.8, treeCols(r()), r());
        B('trim', tx, 0.08, tz, 2.6, 0.55, 2.6, mix3(CONCRETE, LIME, 0.4), { topColor: col('#4a3a2a') }); // planter with soil
        pushS(G, x + tx, z + tz, 0, 1.3, 1.3);
        for (const s of [-1, 1]) { // benches facing the fountain
          const bx = a * d * 0.18, bz = b * w * 0.18 + s * 1.2;
          B('trim', bx, 0.08, bz, 1.9, 0.42, 0.12, IRON); B('trim', bx, 0.5, bz, 1.9, 0.06, 0.5, WOOD);
        }
        B('trim', a * d * 0.42, 0.08, b * w * 0.1, 0.14, 4.2, 0.14, IRON); B('neon', a * d * 0.42, 4.25, b * w * 0.1, 0.4, 0.3, 0.4, LAMP); // lamp posts
      }
      building(G, r, x + d * 0.3, y, z - w * 0.3, 0, 6, 6, 'shop', 1, 1, false); // a kiosk
      return;
    }
    if (L.kind === 'parking') {
      plinth(mix3(ASPHALT, CONCRETE, 0.12));
      const rows = Math.max(1, Math.floor((d - 8) / 13));
      for (let k = 0; k < rows; k++) {
        const rx = -d / 2 + 6.5 + k * 13 + 3, rot = Math.PI / 2 * (k & 1 ? 1 : -1) + Math.PI / 2, back = k & 1 ? 1 : -1;
        for (let t = -w / 2 + 2.5; t < w / 2 - 2.5; t += 3.0) { // 3.0 x 6.0 m bays (the parked fleet is 1.15x)
          B('paint', rx, 0.07, t, 6.0, 0.01, 0.1, WHITE);
          if (t + 3.0 < w / 2 - 2.5) {
            B('trim', rx + back * 2.6, 0.07, t + 1.5, 0.25, 0.14, 1.6, CONCRETE); // wheel stop
            if (r() < 0.62) parkCar(G, r, x + rx - back * 0.1, y + 0.06, z + t + 1.5, rot);
          }
        }
        if (k % 2 === 0) { // a light pole with two heads
          B('trim', rx, 0, 0, 0.22, 8.0, 0.22, METAL);
          B('trim', rx, 7.9, 0, 0.12, 0.12, 2.6, METAL);
          for (const s of [-1, 1]) B('neon', rx, 7.75, s * 1.25, 0.5, 0.15, 0.7, LAMP);
          pushS(G, x + rx, z, 0, 0.2, 0.2);
        }
      }
      for (const a of [-1, 1]) if (T.hedge) tpl(G, 'props', T.hedge, x + a * (d / 2 - 0.5), y, z, 0, 1, 1, [C0, col(0x46703a), C0], 0.5, w - 2);
      building(G, r, x - d / 2 + 5, y, z + w / 2 - 5, 0, 7, 6, 'shop', -1, 1, false); // the pay booth / corner store
      return;
    }
    // gas station: canopy on four pillars over two pump islands, a shop at the back, a price sign
    const f = L.front, cy = 5.2, brand = pickOf(r, [col('#d8382a'), col('#2a6ad8'), col('#2a9d4a'), col('#f2b705')]);
    plinth(mix3(CONCRETE, ASPHALT, 0.3));
    B('trim', f * d * 0.12, cy, 0, 10, 0.9, 18, WHITE);
    B('neon', f * d * 0.12, cy + 0.3, 0, 10.1, 0.3, 18.1, brand);
    for (let i = -3; i <= 3; i++) B('neon', f * d * 0.12, cy - 0.03, i * 2.4, 0.9, 0.03, 0.6, LAMP); // canopy downlights
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      B('trim', f * d * 0.12 + a * 3.6, 0, b * 7, 0.4, cy, 0.4, METAL);
      pushS(G, x + f * d * 0.12 + a * 3.6, z + b * 7, 0, 0.3, 0.3);
    }
    for (const b of [-3.5, 3.5]) {
      B('trim', f * d * 0.12, 0, b, 1.2, 0.2, 6, CONCRETE);
      for (const t of [-1.6, 1.6]) { B('trim', f * d * 0.12, 0.2, b + t, 0.6, 1.6, 0.8, pickOf(r, [brand, WHITE])); B('trim', f * d * 0.12, 1.8, b + t, 0.5, 0.25, 0.7, DARK); }
      pushS(G, x + f * d * 0.12, z + b, 0, 0.7, 3.1);
    }
    building(G, r, x - f * (d / 2 - 6.5), y, z, 0, Math.min(14, w - 4), 10, 'shop', f, 1, true);
    B('trim', f * (d / 2 - 1.5), 0, w / 2 - 2, 0.3, 6, 0.3, DARK);
    B('trim', f * (d / 2 - 1.5), 4.5, w / 2 - 2, 0.4, 2.4, 2.2, WHITE);
    B('neon', f * (d / 2 - 1.5), 6.9, w / 2 - 2, 0.42, 0.25, 2.22, brand);
    atlasQuad(G, 'sign', x + f * (d / 2 - 1.28), y, z + w / 2 - 2, 0, 0, 5.1, 0, 2.0, 1.0, f, (r() * 16) | 0, 4);
    pushS(G, x + f * (d / 2 - 1.5), z + w / 2 - 2, 0, 0.25, 0.25);
    void F;
  }

  const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);
  const timed = (fn) => function () { const t0 = now(); try { return fn.apply(this, arguments); } finally { B2STATS.ms += now() - t0; B2STATS.calls++; } };
  return { building: timed(building), rooftop, special: timed(special) };
}
