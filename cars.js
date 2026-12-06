// The car collection: nine original lofted supercars in the Italian idiom, plus one detailed glTF concept.
// No real brands, badges or replicas. Every car exposes the same rig: { car, wheels, beam, R, camH, wheelBase, track }.
import { GLTFLoader } from './vendor/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/jsm/libs/meshopt_decoder.module.js';
import { toCreasedNormals } from './vendor/jsm/utils/BufferGeometryUtils.js';

// vmax in m/s, acc in m/s², grip = lateral g budget (m/s²), sound = [base Hz, range Hz, wave]
// body keyframes [z, half-width, shoulder, centreline top, fender top], rear → front
const ROSSO_BODY = [[-2.33, 0.70, 0.6, 0.72, 0.74], [-2.24, 0.86, 0.64, 0.8, 0.84], [-2.0, 0.95, 0.65, 0.87, 0.96], [-1.36, 0.99, 0.64, 0.92, 1.05], [-0.7, 0.94, 0.6, 0.93, 0.97],
      [0.0, 0.91, 0.58, 0.86, 0.88], [0.7, 0.92, 0.57, 0.78, 0.84], [1.36, 0.965, 0.56, 0.71, 0.86], [1.9, 0.93, 0.52, 0.63, 0.75], [2.2, 0.83, 0.44, 0.53, 0.59], [2.33, 0.64, 0.36, 0.44, 0.46]];
const SAETTA_BODY = [[-2.4, 0.84, 0.52, 0.68, 0.72], [-2.26, 0.95, 0.58, 0.78, 0.85], [-1.35, 1.015, 0.64, 0.9, 1.0], [-0.6, 0.96, 0.6, 0.9, 0.95], [0.3, 0.92, 0.56, 0.79, 0.83],
      [1.35, 0.96, 0.55, 0.67, 0.79], [2.0, 0.92, 0.45, 0.55, 0.61], [2.4, 0.8, 0.29, 0.37, 0.39]];
const SPIDER_BODY = [[-2.3, 0.72, 0.64, 0.8, 0.82], [-2.2, 0.88, 0.67, 0.88, 0.92], [-1.9, 0.96, 0.66, 0.92, 1.0], [-1.32, 0.99, 0.64, 0.93, 1.05], [-0.6, 0.95, 0.6, 0.9, 0.98],
      [0.2, 0.92, 0.57, 0.8, 0.86], [0.9, 0.92, 0.56, 0.74, 0.82], [1.32, 0.95, 0.55, 0.69, 0.84], [1.85, 0.92, 0.5, 0.6, 0.72], [2.15, 0.82, 0.42, 0.5, 0.56], [2.3, 0.62, 0.34, 0.42, 0.44]];
const FURIA_BODY = [[-2.27, 0.8, 0.52, 0.68, 0.72], [-2.14, 0.91, 0.58, 0.78, 0.84], [-1.31, 0.975, 0.63, 0.9, 0.98], [-0.6, 0.93, 0.59, 0.9, 0.94], [0.3, 0.89, 0.56, 0.79, 0.82],
      [1.31, 0.93, 0.54, 0.67, 0.78], [1.9, 0.89, 0.45, 0.55, 0.6], [2.27, 0.77, 0.3, 0.37, 0.39]];
// a body stretched to another length (sz) and height (sy)
const keys = (b, sz, sy) => b.map(([z, hw, sh, top, fen]) => [z * sz, hw, sh * sy, top * sy, fen * sy]);
export const CARS = [
  // Two families of original designs in the Italian supercar idiom (no real names, badges or replicas):
  // flowing 'curvy' front-engined and mid-engined berlinettas, and faceted 'angular' V10 and V12 wedges.
  { id: 'rosso', name: 'Rosso Dodici', klass: 'Front-mid V12 berlinetta · Italian-style', color: 0xb0090f, vmax: 75, acc: 10, grip: 11.5, sound: [46, 100, 'sawtooth'], camH: 1.06,
    loft: 'curvy', L: 4.66, W: 1.99, wb: 2.72, track: 0.85, R: 0.36, Wd: 0.31, clr: 0.12, rim: 'fivey', wing: 'lip',
    body: ROSSO_BODY,
    cabin: [[-1.95, 0.6, 0.48, 0.9], [-1.3, 0.69, 0.52, 1.1], [-0.55, 0.74, 0.56, 1.23], [0.0, 0.76, 0.56, 1.25], [0.4, 0.76, 0.55, 1.17], [0.9, 0.76, 0.5, 0.86]] },
  { id: 'saetta', name: 'Saetta LP12', klass: 'V12 wedge · scissor doors', color: 0x4fa832, vmax: 78, acc: 10.8, grip: 12, sound: [50, 112, 'sawtooth'], camH: 1.0,
    loft: 'angular', L: 4.8, W: 2.03, wb: 2.7, track: 0.87, R: 0.37, Wd: 0.34, clr: 0.11, rim: 'ytwin', wing: 'none', louvres: true,
    body: SAETTA_BODY,
    cabin: [[-1.75, 0.6, 0.44, 0.9], [-0.95, 0.68, 0.48, 1.05], [-0.15, 0.72, 0.5, 1.13], [0.45, 0.74, 0.48, 1.06], [1.3, 0.76, 0.42, 0.8]] },
  { id: 'spider', name: 'Rosso Spider', klass: 'Mid-engine V8 spider · Italian-style', color: 0xf2c430, vmax: 72, acc: 10.2, grip: 11.8, sound: [56, 118, 'sawtooth'], camH: 1.02,
    loft: 'curvy', open: true, screenZ: 0.95, L: 4.6, W: 1.98, wb: 2.65, track: 0.85, R: 0.355, Wd: 0.3, clr: 0.11, rim: 'fivey', wing: 'lip',
    body: SPIDER_BODY },
  { id: 'furia', name: 'Furia V10', klass: 'V10 wedge · track pack', color: 0xff7a00, vmax: 74, acc: 10.6, grip: 12.8, sound: [60, 130, 'sawtooth'], camH: 1.0,
    loft: 'angular', L: 4.55, W: 1.95, wb: 2.62, track: 0.84, R: 0.355, Wd: 0.32, clr: 0.11, rim: 'ytwin', wing: 'fixed', louvres: true, roofBlack: true,
    body: FURIA_BODY,
    cabin: [[-1.65, 0.58, 0.42, 0.9], [-0.9, 0.66, 0.46, 1.05], [-0.15, 0.7, 0.48, 1.12], [0.45, 0.72, 0.46, 1.05], [1.25, 0.74, 0.4, 0.79]] },
  // the rest of the line-up, built from the same two families with their own proportions
  { id: 'apex', name: 'Apex HX', klass: 'Mid-engine hypercar', color: 0x1f6fff, vmax: 82, acc: 11.5, grip: 12.5, sound: [52, 120, 'sawtooth'], camH: 1.0,
    loft: 'curvy', L: 4.6, W: 2.02, wb: 2.75, track: 0.9, R: 0.36, Wd: 0.34, clr: 0.1, rim: 'ytwin', wing: 'fixed', roofBlack: true,
    body: keys(SPIDER_BODY, 1, 0.97), cabin: [[-1.45, 0.58, 0.46, 0.88], [-0.8, 0.66, 0.52, 1.07], [-0.1, 0.72, 0.55, 1.17], [0.45, 0.73, 0.54, 1.15], [0.95, 0.72, 0.48, 0.92], [1.35, 0.7, 0.42, 0.8]] },
  { id: 'vector', name: 'Vector 84', klass: "'80s V12 wedge", color: 0xf4f1ec, vmax: 64, acc: 8.4, grip: 9.5, sound: [42, 80, 'sawtooth'], camH: 1.08,
    loft: 'angular', L: 4.5, W: 1.98, wb: 2.6, track: 0.85, R: 0.35, Wd: 0.3, clr: 0.13, rim: 'ytwin', wing: 'lip', louvres: true,
    body: keys(SAETTA_BODY, 4.5 / 4.8, 1.02), cabin: [[-1.5, 0.6, 0.46, 0.92], [-0.8, 0.68, 0.5, 1.08], [-0.1, 0.72, 0.52, 1.15], [0.45, 0.74, 0.5, 1.08], [1.2, 0.76, 0.44, 0.82]] },
  { id: 'gran', name: 'Gran Corsa GT', klass: 'Front-engine V12 grand tourer', color: 0x1a3b2e, vmax: 70, acc: 8.8, grip: 10, sound: [38, 82, 'sawtooth'], camH: 1.12,
    loft: 'curvy', L: 4.85, W: 1.97, wb: 2.9, track: 0.85, R: 0.37, Wd: 0.3, clr: 0.13, rim: 'fivey', wing: 'lip',
    body: keys(ROSSO_BODY, 4.85 / 4.66, 1.02), cabin: [[-2.0, 0.6, 0.48, 0.92], [-1.45, 0.69, 0.53, 1.13], [-0.75, 0.74, 0.56, 1.26], [-0.2, 0.76, 0.56, 1.28], [0.2, 0.76, 0.54, 1.2], [0.7, 0.76, 0.5, 0.9]] },
  { id: 'circuit', name: 'Circuit R', klass: 'V10 track special', color: 0xff6a00, vmax: 70, acc: 10.4, grip: 13.5, sound: [58, 130, 'square'], camH: 0.98,
    loft: 'angular', L: 4.6, W: 2.05, wb: 2.68, track: 0.89, R: 0.36, Wd: 0.36, clr: 0.09, rim: 'ytwin', wing: 'fixed', louvres: true, roofBlack: true,
    body: keys(FURIA_BODY, 4.6 / 4.55, 0.97), cabin: [[-1.65, 0.58, 0.42, 0.88], [-0.9, 0.66, 0.46, 1.02], [-0.15, 0.7, 0.48, 1.09], [0.45, 0.72, 0.46, 1.02], [1.25, 0.74, 0.4, 0.78]] },
  { id: 'volt', name: 'Volta E', klass: 'Electric hyper', color: 0xe8ecef, vmax: 76, acc: 13, grip: 11.5, sound: [120, 260, 'sine'], camH: 1.04,
    loft: 'curvy', L: 4.65, W: 1.98, wb: 2.8, track: 0.86, R: 0.36, Wd: 0.31, clr: 0.11, rim: 'fivey', wing: 'none', exhaust: 'none',
    body: keys(ROSSO_BODY, 1, 0.96), cabin: [[-1.7, 0.6, 0.46, 0.9], [-1.0, 0.68, 0.53, 1.12], [-0.3, 0.74, 0.56, 1.2], [0.3, 0.75, 0.55, 1.18], [0.85, 0.75, 0.5, 0.95], [1.25, 0.74, 0.44, 0.82]] },
  { id: 'aria', name: 'Aria Concept', klass: 'Design study · detailed model', model: 'assets/cars/hero.glb', color: 0xb8bcc4,
    vmax: 70, acc: 9.4, grip: 11, sound: [46, 96, 'sawtooth'], camH: 1.08, credit: 'Concept car model by Eric Chadwick (CC-BY 4.0), from a public-domain original' },
];
export const PAINT_SWATCHES = [0xb0090f, 0xf4f1ec, 0x14161a, 0x1f6fff, 0xf2c45a, 0x2f8f6a, 0xff6a00, 0x8fd3c7, 0x7a1f3d, 0xb8bcc4];

export function createCars(THREE, VM) {
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const black = std({ color: 0x0c0c0e, roughness: 0.55 });
  const carbon = std({ color: 0x15161a, roughness: 0.35, metalness: 0.4 });
  const caliper = std({ color: 0xe0b020, roughness: 0.4, metalness: 0.2 });
  const disc = std({ color: 0x7a7c80, roughness: 0.35, metalness: 0.9 });
  const stripeMat = std({ color: 0xf4f1ec, roughness: 0.3 });
  const darkRim = std({ color: 0x2a2c30, metalness: 0.85, roughness: 0.3 });
  const silverRim = std({ color: 0x8a8e94, metalness: 0.9, roughness: 0.28 });

  // Catmull-Rom through the profile points, so silhouettes curve instead of kinking
  function smoothPts(pts, per = 6) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let k = 0; k < per; k++) {
        const t = k / per, t2 = t * t, t3 = t2 * t;
        out.push([0, 1].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  // Sculpt an extruded side profile into a body: narrower toward the roof (tumblehome), tapered at nose and
  // tail in plan view, tucked under at the sills; then smooth normals except across real creases.
  const sculptF = (y, z, o) => {
    const ty = Math.min(1, Math.max(0, (y - o.belt) / Math.max(0.05, o.top - o.belt)));
    const tz = Math.min(1, Math.abs(z) / o.half);
    let f = 1 - o.tumble * ty * ty * (3 - 2 * ty);
    f *= 1 - o.plan * Math.pow(tz, 2.6);
    const tail = Math.min(1, Math.max(0, (Math.abs(z) / o.half - 0.82) / 0.18)); // round off the corners at nose and tail
    f *= 1 - 0.12 * tail * tail;
    if (y < 0.4) f *= 0.965 + 0.035 * (y / 0.4);
    return f;
  };
  function sculpt(geo, W, opts = {}) {
    const p = geo.attributes.position;
    const o = { belt: 0.72, top: 1.3, half: 2.3, tumble: 0.3, plan: 0.2, ...opts };
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * sculptF(p.getY(i), p.getZ(i), o));
    geo.deleteAttribute('normal'); geo.deleteAttribute('uv');
    return toCreasedNormals(geo, opts.crease ?? 0.75);
  }
  function sideShape(top, bottomY, arches, xr, xf) {
    const pts = [...smoothPts(top), [xf, bottomY]];
    for (const [cx, r, cy] of arches) {
      pts.push([cx + r, bottomY]);
      for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
      pts.push([cx - r, bottomY]);
    }
    pts.push([xr, bottomY]);
    return polyShape(pts);
  }
  function polyShape(pts) { const s = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath(); return s; }
  function extrudeSide(shape, width, bevel = 0.07, segs = 5, steps = 1) {
    const g = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: segs, curveSegments: 10, steps });
    g.rotateY(-Math.PI / 2); g.translate((width - 2 * bevel) / 2, 0, 0);
    return g;
  }
  function wheel(R, Wd, rim = 'star', lod = false) {
    const grp = new THREE.Group();
    const prof = [[R * 0.66, -Wd / 2], [R * 0.9, -Wd / 2], [R * 0.985, -Wd * 0.36], [R, 0], [R * 0.985, Wd * 0.36], [R * 0.9, Wd / 2], [R * 0.66, Wd / 2]].map(([a, b]) => new THREE.Vector2(a, b));
    const tyre = new THREE.Mesh(new THREE.LatheGeometry(prof, lod ? 12 : 30).rotateZ(Math.PI / 2), VM.rubber); tyre.castShadow = true; grp.add(tyre);
    grp.add(new THREE.Mesh(new THREE.CylinderGeometry(R * 0.66, R * 0.66, Wd * 0.7, lod ? 10 : 28).rotateZ(Math.PI / 2), black));
    if (lod) return grp;
    const face = rim === 'aero' ? VM.white : rim === 'ytwin' ? darkRim : rim === 'fivey' ? silverRim : VM.chrome;
    const nSp = rim === 'mesh' ? 12 : rim === 'turbine' ? 9 : rim === 'center' ? 6 : rim === 'ytwin' ? 6 : 5;
    for (let k = 0; k < nSp; k++) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(Wd * 0.16, R * (rim === 'mesh' ? 0.05 : 0.11), R * 1.24), face);
      sp.position.x = Wd * 0.3; sp.rotation.x = (k / nSp) * Math.PI * 2;
      if (rim === 'turbine') sp.rotation.y = 0.35;
      grp.add(sp);
      if (rim === 'fivey' || rim === 'ytwin') for (const dv of [-0.16, 0.16]) { // split spokes
        const s2 = new THREE.Mesh(new THREE.BoxGeometry(Wd * 0.12, R * 0.07, R * 0.36), face);
        const a = (k / nSp) * Math.PI * 2 + dv;
        const piv = new THREE.Group(); piv.rotation.x = a; s2.position.set(Wd * 0.3, 0, R * 0.46); piv.add(s2); grp.add(piv);
      }
    }
    if (rim === 'aero') { const d = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.6, R * 0.6, 0.02, 28).rotateZ(Math.PI / 2), VM.white); d.position.x = Wd * 0.36; grp.add(d); }
    const lip = new THREE.Mesh(new THREE.TorusGeometry(R * 0.64, 0.012, 6, 30).rotateY(Math.PI / 2), VM.chrome); lip.position.x = Wd * 0.34; grp.add(lip);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.13, R * 0.13, Wd * 0.8, 12).rotateZ(Math.PI / 2), VM.chrome); grp.add(hub);
    const d2 = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.5, R * 0.5, 0.03, 24).rotateZ(Math.PI / 2), disc); d2.position.x = -Wd * 0.05; grp.add(d2);
    return grp;
  }

  // ---- procedural supercar
  function buildProcedural(spec, opts = {}) {
    if (spec.loft) return buildLoft(spec, opts);
    const lod = !!opts.lod;
    const paint = opts.paint || VM.paint;
    const carG = new THREE.Group(), body = new THREE.Group(); carG.add(body);
    const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
      m.castShadow = !lod; m.receiveShadow = !lod; body.add(m); return m;
    };
    const { L, W, wb, track, R, Wd, clr } = spec;
    const fz = wb / 2, rz = -wb / 2, ar = R + 0.06;
    const arches = [[fz, ar, R], [rz, ar, R]];
    const yTop = Math.max(...(spec.roof || spec.top).map((q) => q[1])), belt = Math.max(...spec.top.map((q) => q[1])) - 0.12;
    const so = { belt, top: yTop + 0.05, half: L / 2 + 0.05, tumble: 0.16, plan: 0.24 };
    const onSkin = (x, y, z) => x * sculptF(y, z, so); // place details on the sculpted surface
    add(sculpt(extrudeSide(sideShape(spec.top, clr, arches, spec.top[0][0], spec.top[spec.top.length - 1][0]), W, lod ? 0.05 : 0.12, lod ? 2 : 6, lod ? 1 : 4), W, so), paint);
    if (spec.glass && !spec.open) add(sculpt(extrudeSide(polyShape(smoothPts(spec.glass, 4)), W - 0.18, 0.06, lod ? 1 : 3, lod ? 1 : 3), W, { ...so, tumble: 0.34, crease: 0.9 }), VM.glass);
    if (spec.roof && !spec.open) add(sculpt(extrudeSide(polyShape(spec.roof), W - 0.3, 0.04, 2, 3), W, { ...so, tumble: 0.34, crease: 0.9 }), spec.targa ? black : paint);
    if (spec.open || spec.targa) { // windscreen + cockpit
      const gz = spec.glass ? spec.glass[3][0] - 0.1 : 0.4;
      const ws = add(new THREE.BoxGeometry(W - 0.32, 0.42, 0.03), VM.glass, 0, (spec.top[4] ? spec.top[4][1] : 0.95) + 0.16, gz); ws.rotation.x = -0.55;
      if (!lod) {
        add(new THREE.BoxGeometry(W - 0.5, 0.06, 1.5), VM.seat, 0, 0.9, -0.5);
        for (const x of [-0.38, 0.38]) add(new THREE.BoxGeometry(0.5, 0.55, 0.14), VM.seat, x, 1.14, -0.95, -0.15);
        if (spec.rollbars) for (const x of [-0.38, 0.38]) add(new THREE.CapsuleGeometry(0.16, 0.12, 4, 10), paint, x, 1.18, -1.15);
      }
    }
    if (lod) {
      for (const x of [0.55, -0.55]) add(new THREE.BoxGeometry(0.36, 0.08, 0.05), VM.head, x * (W / 1.9), 0.68, spec.top[spec.top.length - 1][0] - 0.06);
    } else {
      const front = spec.top[spec.top.length - 1][0], rear = spec.top[0][0];
      const noseY = spec.top[spec.top.length - 2][1];
      // lights
      if (spec.lights === 'strip' || spec.lights === 'bar') {
        for (const x of [1, -1]) add(new THREE.BoxGeometry(0.5, 0.05, 0.12), VM.head, onSkin(x * (W / 2 - 0.42), noseY - 0.06, front - 0.18), noseY - 0.06, front - 0.18, -0.2);
        if (spec.lights === 'bar') add(new THREE.BoxGeometry(onSkin(W - 0.6, noseY, front - 0.1), 0.025, 0.04), VM.head, 0, noseY - 0.02, front - 0.1);
      } else if (spec.lights === 'round') {
        for (const x of [1, -1]) { add(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 20).rotateX(Math.PI / 2 - 0.4), VM.chrome, x * (W / 2 - 0.36), noseY - 0.02, front - 0.24); add(new THREE.CylinderGeometry(0.105, 0.105, 0.09, 20).rotateX(Math.PI / 2 - 0.4), VM.head, x * (W / 2 - 0.36), noseY - 0.01, front - 0.22); }
      } else if (spec.lights === 'quad') {
        for (const x of [1, -1]) for (const dx of [0, 0.22]) add(new THREE.CylinderGeometry(0.075, 0.075, 0.06, 16).rotateX(Math.PI / 2), VM.head, x * (W / 2 - 0.3 - dx), 0.62, front - 0.04);
      } else { // pop-ups (shown open)
        for (const x of [1, -1]) { add(new THREE.BoxGeometry(0.42, 0.14, 0.24), paint, x * (W / 2 - 0.38), noseY + 0.06, front - 0.55); add(new THREE.BoxGeometry(0.36, 0.1, 0.02), VM.head, x * (W / 2 - 0.38), noseY + 0.06, front - 0.42); }
      }
      const ty = spec.top[1][1] - 0.1;
      if (spec.lights === 'bar' || spec.lights === 'strip') add(new THREE.BoxGeometry(onSkin(W - 0.2, ty, rear), 0.05, 0.05), VM.tail, 0, ty, rear - 0.015);
      else for (const x of [1, -1]) for (const dx of [0, 0.22]) add(new THREE.CylinderGeometry(0.075, 0.075, 0.05, 18).rotateX(Math.PI / 2), VM.tail, onSkin(x * (W / 2 - 0.32 - dx), ty, rear), ty, rear - 0.01);
      // aero
      if (spec.splitter) add(new THREE.BoxGeometry(W - 0.1, 0.04, 0.35), carbon, 0, clr + 0.02, front - 0.12);
      if (spec.canards) for (const x of [1, -1]) add(new THREE.BoxGeometry(0.06, 0.03, 0.3), carbon, x * (W / 2 - 0.02), clr + 0.22, front - 0.3, 0, 0, x * 0.4);
      if (spec.diffuser) for (let k = -2; k <= 2; k++) add(new THREE.BoxGeometry(0.02, 0.16, 0.4), carbon, k * 0.25, clr + 0.05, rear + 0.2, 0.3);
      if (spec.intakes) for (const x of [1, -1]) add(new THREE.BoxGeometry(0.04, 0.22, 0.6), black, x * (W / 2 + 0.005), clr + 0.32, rz + 0.7, 0, 0, 0);
      if (spec.louvres) for (let k = 0; k < 5; k++) add(new THREE.BoxGeometry(W - 0.5, 0.02, 0.05), black, 0, spec.top[2][1] + 0.015, rear + 0.3 + k * 0.1);
      if (spec.scoop) add(new THREE.BoxGeometry(0.6, 0.1, 0.7), black, 0, noseY + 0.2, front - 1.2);
      const wingY = spec.top[1][1] + (spec.wing === 'high' ? 0.42 : spec.wing === 'gt' ? 0.36 : 0.08);
      if (spec.wing === 'high' || spec.wing === 'gt') {
        add(new THREE.BoxGeometry(W - 0.2, 0.04, 0.34), carbon, 0, wingY, rear + 0.25, -0.08);
        for (const x of [0.5, -0.5]) add(new THREE.BoxGeometry(0.03, wingY - spec.top[1][1], 0.12), carbon, x, spec.top[1][1] + (wingY - spec.top[1][1]) / 2, rear + 0.3);
        for (const x of [1, -1]) add(new THREE.BoxGeometry(0.02, 0.16, 0.38), carbon, x * (W / 2 - 0.1), wingY, rear + 0.25);
      } else if (spec.wing === 'lip' || spec.wing === 'duck') add(new THREE.BoxGeometry(W - 0.4, 0.04, spec.wing === 'duck' ? 0.2 : 0.12), spec.wing === 'duck' ? paint : black, 0, wingY - 0.03, rear + 0.12, -0.25);
      // exhausts
      const ex = { center: [0], twin: [0.35, -0.35], quad: [0.5, 0.36, -0.36, -0.5], side: [], none: [] }[spec.exhaust || 'twin'];
      for (const x of ex) add(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 14).rotateX(Math.PI / 2), VM.chrome, x, clr + 0.08, rear + 0.04);
      if (spec.exhaust === 'side') for (const x of [1, -1]) add(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 14).rotateZ(Math.PI / 2), VM.chrome, x * (W / 2 + 0.05), clr + 0.08, rz + 0.55);
      // details: mirrors, door seams, grille, plate holder, chrome trim
      for (const x of [1, -1]) {
        add(new THREE.BoxGeometry(0.16, 0.08, 0.2), paint, x * (W / 2 + 0.03), (spec.top[3][1] || 0.95) + 0.03, (spec.glass ? spec.glass[3][0] : 0.5) - 0.15);
        add(new THREE.BoxGeometry(0.005, 0.5, 0.012), black, x * (W / 2 + 0.003), 0.66, 0.05);
        add(new THREE.BoxGeometry(0.005, 0.012, 1.0), black, x * (W / 2 + 0.003), 0.62, -0.4);
        if (spec.chrome) add(new THREE.BoxGeometry(0.01, 0.02, L * 0.6), VM.chrome, x * (W / 2 + 0.004), clr + 0.28, 0);
      }
      add(new THREE.BoxGeometry(W * 0.45, 0.12, 0.03), black, 0, clr + 0.18, front - 0.02);
      add(new THREE.BoxGeometry(0.5, 0.11, 0.02), VM.plate, 0, clr + 0.22, rear - 0.01);
      // racing stripes along the top
      if (spec.stripes) {
        const pts = spec.top;
        for (let i = 0; i < pts.length - 1; i++) {
          const [z0, y0] = pts[i], [z1, y1] = pts[i + 1], len = Math.hypot(z1 - z0, y1 - y0);
          if (i === 0) continue;
          for (const x of [0.17, -0.17]) add(new THREE.BoxGeometry(0.2, 0.006, len), stripeMat, x, (y0 + y1) / 2 + 0.004, (z0 + z1) / 2, -Math.atan2(y1 - y0, z1 - z0));
        }
      }
      // brake calipers behind the spokes
      for (const [x, z] of [[track, fz], [-track, fz], [track, rz], [-track, rz]]) add(new THREE.BoxGeometry(0.06, 0.16, 0.22), caliper, x * 0.92, R + 0.12, z - 0.08);
    }
    add(new THREE.BoxGeometry(W - 0.2, 0.06, L * 0.85), black, 0, clr + 0.02, 0);
    const wheels = [[track, fz], [-track, fz], [track, rz], [-track, rz]].map(([x, z]) => {
      const pivot = new THREE.Group(); pivot.position.set(x, R, z);
      const w = wheel(R, Wd, spec.rim, lod);
      if (x < 0) w.rotation.y = Math.PI; // rim faces outward on both sides
      const spin = new THREE.Group(); spin.add(w); pivot.add(spin); carG.add(pivot);
      return { pivot, spin, front: z > 0 };
    });
    return finish(carG, body, wheels, spec, R, wb, track);
  }
  function finish(carG, body, wheels, spec, R, wb, track) {
    const beam = new THREE.SpotLight(0xfff1d8, 0, 110, 0.5, 0.55, 1.3);
    beam.position.set(0, 0.75, 2.1); beam.target.position.set(0, -1.2, 24);
    carG.add(beam, beam.target);
    return { car: carG, body, wheels, beam, R, camH: spec.camH || 1.1, wheelBase: wb, track, spec };
  }

  // ---- lofted supercars: the body is swept through cross-sections, like a clay model ----------------
  // Keyframes along the car (rear → front) give each section's half-width, shoulder, centreline and
  // fender heights; wheel arches are cut by lifting the sill around each wheel. 'curvy' sections are
  // superellipses (flowing Italian berlinetta); 'angular' sections are faceted polygons (wedge supercar).
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function keyAt(keys, z, linear) { // interpolate keyframe rows [z, ...values] at z
    if (z <= keys[0][0]) return keys[0].slice(1);
    const n = keys.length;
    if (z >= keys[n - 1][0]) return keys[n - 1].slice(1);
    let i = 0; while (keys[i + 1][0] < z) i++;
    const k0 = keys[Math.max(0, i - 1)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(n - 1, i + 2)];
    const t = (z - k1[0]) / (k2[0] - k1[0]);
    return k1.slice(1).map((_, j) => {
      const p0 = k0[j + 1], p1 = k1[j + 1], p2 = k2[j + 1], p3 = k3[j + 1];
      if (linear) return p1 + (p2 - p1) * t;
      const t2 = t * t, t3 = t2 * t; // Catmull-Rom
      return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
    });
  }
  function bodySection(spec, z) {
    const ang = spec.loft === 'angular', { R, clr, wb, track, Wd } = spec;
    let [hw, sh, top, fen] = keyAt(spec.body, z, ang);
    const ar = R + 0.075, xi = track - Wd / 2 - 0.07;
    let aY = clr;
    for (const wz of [wb / 2, -wb / 2]) {
      const d = Math.abs(z - wz);
      if (d < ar) { aY = Math.max(aY, R + Math.sqrt(ar * ar - d * d)); hw += 0.025 * Math.cos((d / ar) * Math.PI / 2); }
      else if (d < ar + 0.12) aY = Math.max(aY, clr + (R + 0.02 - clr) * (1 - (d - ar) / 0.12) * 0.25);
    }
    // round the nose and tail in plan and profile, so the body ends in a curve instead of a wall
    const zr = spec.body[0][0], zf = spec.body[spec.body.length - 1][0];
    for (const [e, r, drop] of [[zf - z, ang ? 0.2 : 0.3, ang ? 0.05 : 0.1], [z - zr, ang ? 0.14 : 0.22, ang ? 0.03 : 0.07]]) {
      if (e >= r) continue;
      const t = 1 - e / r, k = ang ? 1 - t * 0.5 : Math.sqrt(1 - t * t);
      hw *= ang ? 1 - 0.13 * t : 0.72 + 0.28 * k;
      const d = drop * t * t;
      top -= d; fen -= d * 1.2; sh -= d * 0.5;
    }
    sh = Math.max(sh, aY + 0.06); fen = Math.max(fen, sh + 0.06); top = Math.max(top, clr + 0.12);
    const yb = Math.max(clr + 0.05, aY), xb = hw * 0.955;
    const pts = [[0, clr], [xi, clr], [xi, yb], [xb, yb]];
    if (ang) {
      pts.push([hw, yb + (sh - yb) * 0.42], [hw * 0.985, sh], [hw * 0.9, fen], [hw * 0.64, fen - (fen - top) * 0.2], [hw * 0.34, top + (fen - top) * 0.22], [0, top]);
    } else {
      for (let j = 1; j <= 4; j++) { const t = (j / 4) * Math.PI / 2; pts.push([xb + (hw - xb) * Math.sin(t), yb + (sh - yb) * (1 - Math.cos(t))]); }
      const n = 2.5, NU = 14;
      for (let j = 1; j <= NU; j++) {
        const th = (j / NU) * Math.PI / 2, u = Math.pow(Math.cos(th), 2 / n);
        const crown = top + (fen - top) * ss(0.12, 0.74, u);
        pts.push([hw * u, sh + (crown - sh) * Math.pow(Math.sin(th), 2 / n)]);
      }
    }
    return { pts, hw, sh, top, fen, aY };
  }
  // y of the upper body surface at lateral offset x (for seating details on the skin)
  function topY(spec, z, x) {
    const { pts } = bodySection(spec, z), ax = Math.abs(x);
    for (let i = pts.length - 1; i > 4; i--) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i - 1];
      if (ax >= x0 && ax <= x1) return y0 + (y1 - y0) * ((ax - x0) / ((x1 - x0) || 1));
    }
    return pts[pts.length - 1][1];
  }
  // sweep rings of half-profile points into a closed, capped tube
  function sweep(rings, zs, flat) {
    const n = rings[0].length, loop = 2 * n - 2, pos = [], idx = [];
    for (let k = 0; k < rings.length; k++) {
      const r = rings[k], z = zs[k];
      for (let i = 0; i < n; i++) pos.push(r[i][0], r[i][1], z);
      for (let i = n - 2; i >= 1; i--) pos.push(-r[i][0], r[i][1], z);
    }
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < loop; i++) {
      const a = k * loop + i, b = k * loop + ((i + 1) % loop), c = a + loop, d = b + loop;
      idx.push(a, b, d, a, d, c);
    }
    for (const [k, dir] of [[0, -1], [rings.length - 1, 1]]) { // end caps: a fan from the section's centre
      const base = k * loop, ci = pos.length / 3;
      let cy = 0; for (let i = 0; i < loop; i++) cy += pos[(base + i) * 3 + 1];
      pos.push(0, cy / loop, zs[k]);
      for (let i = 0; i < loop; i++) { const a = base + i, b = base + ((i + 1) % loop); if (dir > 0) idx.push(ci, a, b); else idx.push(ci, b, a); }
    }
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    if (flat) g = g.toNonIndexed();
    g.computeVertexNormals();
    return g;
  }
  function loftBody(spec, lod) {
    const z0 = spec.body[0][0], z1 = spec.body[spec.body.length - 1][0], N = lod ? 26 : 120;
    const zs = [], rings = [];
    for (let k = 0; k <= N; k++) { const z = z0 + (z1 - z0) * (k / N); zs.push(z); rings.push(bodySection(spec, z).pts); }
    return sweep(rings, zs, spec.loft === 'angular');
  }
  function loftCabin(spec, lod, roofOnly = false) {
    const keys = spec.cabin, ang = spec.loft === 'angular', N = lod ? 10 : 44;
    // the painted roof stops short of the windscreen and the rear glass
    const z0 = roofOnly ? keys[1][0] : keys[0][0], z1 = roofOnly ? keys[keys.length - 2][0] : keys[keys.length - 1][0];
    const zs = [], rings = [];
    for (let k = 0; k <= N; k++) {
      const z = z0 + (z1 - z0) * (k / N);
      const [bw, tw, roof] = keyAt(keys, z, ang);
      const belt = topY(spec, z, bw) - 0.02, H = Math.max(0.012, roof - belt), rc = Math.min(0.09, H * 0.45);
      const pts = [];
      if (!roofOnly) {
        pts.push([0, belt - 0.05], [bw * 0.9, belt - 0.05], [bw, belt]);
        if (ang) pts.push([tw, belt + H * 0.92]);
        else for (let j = 1; j <= 3; j++) { const t = j / 4; pts.push([bw + (tw - bw) * t, belt + (H - rc) * t]); }
      }
      const NR = ang ? 2 : 6;
      for (let j = 0; j <= NR; j++) {
        const th = (j / NR) * Math.PI / 2;
        const x = tw * (roofOnly ? 0.86 : 1) * Math.pow(Math.cos(th), ang ? 1 : 0.8), y = belt + H - rc + rc * Math.pow(Math.sin(th), ang ? 1 : 0.8);
        pts.push([x, y + (roofOnly ? 0.012 : 0)]);
      }
      if (roofOnly) pts.unshift([tw * 0.86, belt + H - rc - 0.02]);
      zs.push(z); rings.push(pts);
    }
    return sweep(rings, zs, ang);
  }

  function buildLoft(spec, opts = {}) {
    const lod = !!opts.lod, paint = opts.paint || VM.paint, ang = spec.loft === 'angular';
    const carG = new THREE.Group(), body = new THREE.Group(); carG.add(body);
    const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
      m.castShadow = !lod; m.receiveShadow = !lod; body.add(m); return m;
    };
    const { L, W, wb, track, R, Wd, clr } = spec;
    const zr = spec.body[0][0], zf = spec.body[spec.body.length - 1][0], fz = wb / 2, rz = -wb / 2;
    add(loftBody(spec, lod), paint);
    if (!spec.open) { add(loftCabin(spec, lod), VM.glass); add(loftCabin(spec, lod, true), spec.roofBlack ? black : paint); }
    add(new THREE.BoxGeometry(W - 0.34, 0.05, L * 0.86), black, 0, clr + 0.03, 0);
    // dark wheel-well liners so you never see through the arches
    for (const z of [fz, rz]) for (const x of [1, -1]) add(new THREE.CylinderGeometry(R + 0.07, R + 0.07, Wd + 0.1, lod ? 8 : 20, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2), black, x * track, R, z);
    const sec = (z) => bodySection(spec, z);
    if (lod) {
      for (const x of [1, -1]) { add(new THREE.BoxGeometry(0.34, 0.05, 0.06), VM.head, x * sec(zf - 0.12).hw * 0.62, sec(zf - 0.12).sh + 0.04, zf - 0.1); add(new THREE.BoxGeometry(0.4, 0.05, 0.04), VM.tail, x * sec(zr + 0.06).hw * 0.6, sec(zr + 0.06).sh + 0.08, zr + 0.02); }
    } else {
      // a strip lying on the body skin between two lateral offsets, for lamps, vents and seams
      const ribbon = (z0, z1, xin, xout, lift, mat, side, n = 14) => {
        const pos = [], idx = [];
        for (let k = 0; k <= n; k++) {
          const z = z0 + (z1 - z0) * (k / n), a = xin(z), b = xout(z);
          pos.push(side * a, topY(spec, z, a) + lift, z, side * b, topY(spec, z, b) + lift, z);
          if (k < n) { const i = k * 2; if (side > 0) idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3); else idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
        }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
        const m = add(g, mat); m.castShadow = false; return m;
      };
      // a flat panel on one side of the body (x = side * skin), outline given as [z, y] points (a fan from the first)
      const sidePanel = (outline, mat, side, inset = 0.004) => {
        const pos = [], idx = [];
        for (const [z, y] of outline) pos.push(side * (sec(z).hw * (y < sec(z).sh ? 1 : 0.985) + inset), y, z);
        for (let i = 1; i < outline.length - 1; i++) side > 0 ? idx.push(0, i, i + 1) : idx.push(0, i + 1, i);
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
        return add(g, mat);
      };
      // a flat panel across the nose or tail cap (z fixed), outline as [x, y]
      const capPanel = (outline, mat, z, dir) => {
        const shape = polyShape(outline), g = new THREE.ShapeGeometry(shape);
        if (dir < 0) g.rotateY(Math.PI);
        return add(g, mat, 0, 0, z);
      };
      const nose = sec(zf - 0.005), tail = sec(zr + 0.005);
      for (const x of [1, -1]) {
        if (ang) { // slim Y-shaped running lights inside a black wedge housing on the bonnet edge
          ribbon(zf - 0.62, zf - 0.16, (z) => sec(z).hw * 0.5, (z) => sec(z).hw * 0.82, 0.004, black, x, 8);
          ribbon(zf - 0.5, zf - 0.22, (z) => sec(z).hw * 0.6, (z) => sec(z).hw * 0.64, 0.008, VM.head, x, 6);
          ribbon(zf - 0.36, zf - 0.2, (z) => sec(z).hw * 0.64, (z) => sec(z).hw * 0.78, 0.008, VM.head, x, 4).scale.y = 1;
          ribbon(zf - 0.6, zf - 0.5, (z) => sec(z).hw * 0.64, (z) => sec(z).hw * 0.76, 0.008, VM.head, x, 4);
        } else { // one long swept lamp following the front fender, with an LED brow along its outer edge
          ribbon(zf - 0.66, zf - 0.1, (z) => sec(z).hw * (0.5 + 0.18 * ((zf - z) / 0.56)), (z) => sec(z).hw * (0.8 + 0.06 * ((zf - z) / 0.56)), 0.005, black, x, 16);
          ribbon(zf - 0.62, zf - 0.14, (z) => sec(z).hw * (0.76 + 0.06 * ((zf - z) / 0.48)), (z) => sec(z).hw * (0.79 + 0.06 * ((zf - z) / 0.48)), 0.009, VM.head, x, 14);
          ribbon(zf - 0.4, zf - 0.18, (z) => sec(z).hw * 0.6, (z) => sec(z).hw * 0.68, 0.009, VM.chrome, x, 8);
        }
      }
      // nose: lower intake, splitter
      if (ang) {
        capPanel([[-nose.hw * 0.92, clr + 0.04], [nose.hw * 0.92, clr + 0.04], [nose.hw * 0.86, nose.sh - 0.02], [nose.hw * 0.5, clr + 0.15], [-nose.hw * 0.5, clr + 0.15], [-nose.hw * 0.86, nose.sh - 0.02]], black, zf + 0.004, 1);
      } else {
        const pts = []; for (let i = 0; i <= 24; i++) { const t = (i / 24) * Math.PI * 2; pts.push([Math.cos(t) * nose.hw * 0.72, clr + 0.15 + Math.sin(t) * 0.075 * (Math.cos(t) > 0.85 || Math.cos(t) < -0.85 ? 0.7 : 1)]); }
        capPanel(pts, black, zf + 0.004, 1);
        for (const x of [-0.3, -0.15, 0, 0.15, 0.3]) add(new THREE.BoxGeometry(0.012, 0.12, 0.02), VM.chrome, x * nose.hw * 1.6, clr + 0.15, zf + 0.008);
      }
      add(new THREE.BoxGeometry(nose.hw * 2.05, 0.022, 0.2), carbon, 0, clr + 0.01, zf - 0.05);
      // tail: lights, the black diffuser band, exhausts
      const tzc = zr - 0.004;
      if (ang) {
        capPanel([[-tail.hw * 0.96, clr + 0.02], [tail.hw * 0.96, clr + 0.02], [tail.hw * 0.94, tail.sh - 0.02], [-tail.hw * 0.94, tail.sh - 0.02]], black, tzc, -1);
        for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(tail.hw * 1.8, 0.012, 0.03), carbon, 0, clr + 0.12 + k * 0.08, zr - 0.01);
        add(new THREE.BoxGeometry(tail.hw * 1.5, 0.022, 0.02), VM.tail, 0, tail.sh + 0.04, zr - 0.006);
        for (const x of [1, -1]) for (const [dx, dy, rot] of [[0, 0.04, 0.5], [0.14, 0.04, -0.5], [0.07, -0.04, Math.PI / 2]]) add(new THREE.BoxGeometry(0.22, 0.03, 0.02), VM.tail, x * (tail.hw * 0.7 + dx), tail.sh + dy, zr - 0.01, 0, 0, x * rot);
        for (const x of [-0.1, 0.1]) add(new THREE.CylinderGeometry(0.08, 0.08, 0.16, 6).rotateX(Math.PI / 2).rotateZ(Math.PI / 6), VM.chrome, x, tail.sh - 0.1, zr - 0.02);
      } else {
        capPanel([[-tail.hw * 0.9, clr + 0.01], [tail.hw * 0.9, clr + 0.01], [tail.hw * 0.84, clr + 0.24], [-tail.hw * 0.84, clr + 0.24]], black, tzc, -1);
        for (let k = -3; k <= 3; k++) add(new THREE.BoxGeometry(0.016, 0.12, 0.34), carbon, k * 0.2, clr + 0.06, zr + 0.14);
        for (const x of [1, -1]) for (const f of [0.5, 0.78]) {
          add(new THREE.CylinderGeometry(0.085, 0.085, 0.04, 28).rotateX(Math.PI / 2), black, x * tail.hw * f, tail.sh + 0.08, zr - 0.006);
          add(new THREE.TorusGeometry(0.066, 0.016, 8, 28), VM.tail, x * tail.hw * f, tail.sh + 0.08, zr - 0.03);
        }
        if (spec.exhaust !== 'none') for (const x of [1, -1]) for (const dx of [0.24, 0.4]) add(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 18).rotateX(Math.PI / 2), VM.chrome, x * dx, clr + 0.13, zr - 0.02);
      }
      // sides: dark sills, intakes or gills, door shut lines, mirrors
      for (const x of [1, -1]) {
        const s0 = rz + R + 0.12, s1 = fz - R - 0.12, sm = sec((s0 + s1) / 2);
        add(new THREE.BoxGeometry(0.05, 0.1, s1 - s0), ang ? carbon : black, x * (sm.hw * 0.955 + 0.012), clr + 0.06, (s0 + s1) / 2);
        if (ang) { // the big scoop ahead of the rear wheel: vertical rear edge, top along the shoulder, slanted front edge
          const zA = rz + R + 0.1, top = Math.min(sec(zA).sh, sec(zA + 1).sh) - 0.03;
          sidePanel([[zA, clr + 0.16], [zA, top], [zA + 1.05, top], [zA + 0.25, clr + 0.16]], black, x);
          sidePanel([[zA + 0.02, top - 0.02], [zA + 0.95, top - 0.02], [zA + 0.95, top - 0.05], [zA + 0.02, top - 0.05]], carbon, x, 0.008);
          sidePanel([[fz + R + 0.15, clr + 0.08], [fz + R + 0.15, sec(fz + R + 0.15).sh - 0.08], [fz + R + 0.3, clr + 0.08]], black, x); // the vent behind the front bumper
        } else {
          const vz = fz - R - 0.16;
          for (const dy of [0, -0.07, -0.14]) sidePanel([[vz, sec(vz).sh - 0.08 + dy], [vz - 0.34, sec(vz).sh - 0.1 + dy], [vz - 0.34, sec(vz).sh - 0.12 + dy], [vz, sec(vz).sh - 0.1 + dy]], black, x);
          sidePanel([[rz + R + 0.14, clr + 0.18], [rz + R + 0.14, sec(rz + R + 0.14).sh - 0.04], [rz + R + 0.5, sec(rz + R + 0.5).sh - 0.08], [rz + R + 0.5, clr + 0.18]], black, x).visible = !!spec.open; // the spider's flank intake
        }
        for (const dz of [0.92, -0.55]) { const ds = sec(dz); add(new THREE.BoxGeometry(0.004, ds.sh - clr - 0.14, 0.008), black, x * (ds.hw + 0.002), clr + 0.14 + (ds.sh - clr - 0.14) / 2, dz); }
        // mirror: a slim stalk from the door top to a teardrop housing
        const mz = (spec.cabin ? spec.cabin[spec.cabin.length - 1][0] : spec.screenZ || 1) - 0.36, ms = sec(mz), mx = ms.hw * 0.9, my = topY(spec, mz, mx);
        const stalk = add(new THREE.BoxGeometry(0.16, 0.022, 0.05), black, x * (mx + 0.05), my + 0.06, mz, 0, 0, x * 0.5);
        stalk.castShadow = false;
        const hs = add(new THREE.SphereGeometry(1, 16, 10), ang ? carbon : paint, x * (mx + 0.15), my + 0.13, mz - 0.01);
        hs.scale.set(0.11, 0.055, 0.075);
        const face = add(new THREE.CircleGeometry(1, 16), VM.glass, x * (mx + 0.15), my + 0.13, mz - 0.075, 0, Math.PI, 0); face.scale.set(0.095, 0.045, 1);
      }
      // engine-cover louvres, spoilers and wings
      if (spec.louvres) for (let k = 0; k < 6; k++) { const z = zr + 0.55 + k * 0.11; add(new THREE.BoxGeometry(0.9, 0.02, 0.05), black, 0, topY(spec, z, 0) + 0.012, z, -0.15); }
      if (spec.wing === 'lip') add(new THREE.BoxGeometry(sec(zr + 0.12).hw * 1.6, 0.03, 0.12), paint, 0, topY(spec, zr + 0.1, 0) + 0.03, zr + 0.08, -0.35);
      if (spec.wing === 'fixed') {
        const wy = topY(spec, zr + 0.3, 0) + 0.32;
        add(new THREE.BoxGeometry(W - 0.25, 0.035, 0.32), carbon, 0, wy, zr + 0.26, -0.1);
        for (const x of [0.45, -0.45]) add(new THREE.BoxGeometry(0.03, 0.34, 0.12), carbon, x, wy - 0.16, zr + 0.32);
        for (const x of [1, -1]) add(new THREE.BoxGeometry(0.02, 0.15, 0.38), carbon, x * (W / 2 - 0.13), wy, zr + 0.26);
      }
      if (spec.open) { // spider: windscreen, seats and the two buttresses behind them
        const wz = spec.screenZ, wsec = sec(wz), wy = topY(spec, wz, 0);
        add(new THREE.BoxGeometry(wsec.hw * 1.5, 0.36, 0.025), VM.glass, 0, wy + 0.15, wz - 0.1, -0.85);
        add(new THREE.BoxGeometry(wsec.hw * 1.55, 0.03, 0.03), black, 0, wy + 0.3, wz - 0.24, -0.85);
        for (const x of [-0.34, 0.34]) { add(new THREE.BoxGeometry(0.48, 0.5, 0.12), VM.seat, x, wy + 0.08, wz - 1.15, -0.2); add(new THREE.BoxGeometry(0.48, 0.12, 0.5), VM.seat, x, wy - 0.18, wz - 0.9); }
        for (const x of [-0.36, 0.36]) add(new THREE.CapsuleGeometry(0.13, 0.5, 4, 10).rotateX(Math.PI / 2 - 0.25), paint, x, wy + 0.12, wz - 1.55);
        add(new THREE.BoxGeometry(1.2, 0.04, 1.1), black, 0, wy - 0.22, wz - 0.9);
      }
      add(new THREE.BoxGeometry(0.36, 0.085, 0.02), VM.plate, 0, clr + 0.24, zr - 0.005);
      for (const [x, z] of [[track, fz], [-track, fz], [track, rz], [-track, rz]]) add(new THREE.BoxGeometry(0.06, 0.15, 0.24), caliper, x * 0.9, R + 0.13, z - 0.06);
    }
    const wheels = [[track, fz], [-track, fz], [track, rz], [-track, rz]].map(([x, z]) => {
      const pivot = new THREE.Group(); pivot.position.set(x, R, z);
      const w = wheel(R, Wd, spec.rim, lod);
      if (x < 0) w.rotation.y = Math.PI;
      const spin = new THREE.Group(); spin.add(w); pivot.add(spin); carG.add(pivot);
      return { pivot, spin, front: z > 0 };
    });
    return finish(carG, body, wheels, spec, R, wb, track);
  }

  // ---- the glTF hero
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const modelCache = new Map();
  function loadModel(url) {
    if (!modelCache.has(url)) modelCache.set(url, new Promise((res, rej) => loader.load(url, (g) => res(g.scene), undefined, rej)));
    return modelCache.get(url);
  }
  async function buildModel(spec, paintMat) {
    const src = await loadModel(spec.model);
    const scene = src.clone(true);
    const carG = new THREE.Group(), body = new THREE.Group(); carG.add(body); body.add(scene);
    scene.updateMatrixWorld(true);
    const paint = paintMat || VM.paint;
    scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      const n = (o.material && o.material.name) || '';
      if (/^Paint 1/.test(n)) o.material = paint;
      else if (/^Glass/.test(n)) o.material = VM.glass;
      else if (/Headlight/.test(n)) o.material = VM.head;
      else if (/Brakelight|Signallight/.test(n)) o.material = VM.tail;
      else if (o.material && o.material.transmission) o.material = VM.glass;
    });
    const wheels = [];
    const nodes = [];
    scene.traverse((o) => { if (/^Wheel(Front|Rear)[LR]$/.test(o.name)) nodes.push(o); });
    let R = 0.38;
    for (const node of nodes) {
      const p = new THREE.Vector3(); node.getWorldPosition(p);
      R = p.y;
      const pivot = new THREE.Group(); pivot.position.copy(p);
      const spin = new THREE.Group(); pivot.add(spin); carG.add(pivot);
      pivot.updateMatrixWorld(true);
      spin.attach(node);
      wheels.push({ pivot, spin, front: p.z > 0 });
    }
    const fzs = wheels.filter((w) => w.front).map((w) => w.pivot.position.z), rzs = wheels.filter((w) => !w.front).map((w) => w.pivot.position.z);
    const wb = (fzs[0] || 1.4) - (rzs[0] || -1.4);
    const track = Math.abs(wheels[0] ? wheels[0].pivot.position.x : 0.95);
    // centre the car between its axles so it pivots like the procedural ones
    const mid = ((fzs[0] || 1.4) + (rzs[0] || -1.4)) / 2;
    body.position.z = -mid; for (const w of wheels) w.pivot.position.z -= mid;
    return finish(carG, body, wheels, spec, R, wb, track);
  }

  return { CARS, buildProcedural, buildModel, loadModel, wheel, extrudeSide, sideShape, polyShape };
}
