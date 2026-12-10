// NPC traffic, grid cars and police: low-detail rigs of the everyday fleet (fleet.js), lofted in the same
// language as the player's cars (car-loft.js). Main-thread only.
// Rig API: { car, body, wheels, beam:null, R, camH, wheelBase, track, spec }. Each rig is 6 meshes (paint,
// trim+glass+lamps with vertex colours, four wheels) and ~1.4k triangles. Lamps glow through per-car uniforms:
// brake lights and blinking indicators (updateNpcLights) and headlights at night (setNpcNight).
import { CARS } from './cars.js';
import { pickModel, pickPaint, fleetSpec } from './fleet.js';
import { loftBody, loftCabin, bodySection, topY, archStations } from './car-loft.js';
import { mulberry32 } from './world.js';

const NIGHT = { value: 0 };
// lamp ids (vertex attribute lampK): 0 trim, 1 head, 2 tail, 3 indicator left (+x), 4 indicator right, 5 glass, 6 chrome, 7 sign
const C = {
  glass: [0.035, 0.05, 0.065], black: [0.025, 0.025, 0.03], chrome: [0.75, 0.77, 0.8], head: [1, 0.95, 0.86], tail: [0.6, 0.02, 0.015],
  amber: [1, 0.42, 0.04], plate: [0.85, 0.85, 0.8], white: [0.9, 0.9, 0.88], sign: [1, 0.86, 0.45], liner: [0.06, 0.06, 0.065],
};

// ---- geometry assembly (cached per model) -------------------------------------------------------------
function Acc() { return { pos: [], nrm: [], col: [], lamp: [] }; }
function put(A, THREE, g, rgb, lamp = 0) {
  if (g.index) g = g.toNonIndexed();
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position.array, n = g.attributes.normal.array, cnt = g.attributes.position.count;
  for (let i = 0; i < p.length; i++) { A.pos.push(p[i]); A.nrm.push(n[i]); }
  for (let i = 0; i < cnt; i++) { A.col.push(rgb[0], rgb[1], rgb[2]); A.lamp.push(lamp); }
}
function toGeo(THREE, A, withCol) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(A.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(A.nrm, 3));
  if (withCol) { g.setAttribute('color', new THREE.Float32BufferAttribute(A.col, 3)); g.setAttribute('lampK', new THREE.Float32BufferAttribute(A.lamp, 1)); }
  g.computeBoundingSphere();
  return g;
}
const geoCache = new Map();
function npcGeometry(THREE, spec) {
  if (geoCache.has(spec.id)) return geoCache.get(spec.id);
  const P = Acc(), T = Acc();
  const box = (w, h, d, x, y, z, rgb, lamp = 0, rx = 0, ry = 0) => put(T, THREE, new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateY(ry).translate(x, y, z), rgb, lamp);
  const { R, clr, wb, track } = spec, ang = spec.loft === 'angular';
  const zr = spec.body[0][0], zf = spec.body[spec.body.length - 1][0];
  const res = { zs: archStations(spec, [1.03, 0.999, 0.55, 0], 3), nb: 2, nu: 4, noInner: true };
  put(P, THREE, loftBody(THREE, spec, true, res), [1, 1, 1]);
  const ck = spec.cabin;
  let roofY = topY(spec, 0, 0), roofZ = 0;
  if (ck && !spec.open) {
    const zs = []; for (let k = 0; k < ck.length; k++) { zs.push(ck[k][0]); if (k < ck.length - 1) zs.push((ck[k][0] + ck[k + 1][0]) / 2); }
    put(T, THREE, loftCabin(THREE, spec, true, false, { zs, ns: 1, nr: 3, low: true }), C.glass, 5);
    const rz = zs.filter((z) => z >= ck[1][0] - 1e-6 && z <= ck[ck.length - 2][0] + 1e-6);
    put(spec.roofBlack ? T : P, THREE, loftCabin(THREE, spec, true, true, { zs: rz, nr: 3, roofDrop: spec.super ? 0 : spec.type === 'van' ? 0.5 : spec.type === 'truck' ? 0.32 : spec.H > 1.6 ? 0.1 : 0.075 }), spec.roofBlack ? C.black : [1, 1, 1]);
    let best = -1; for (const k of ck) if (k[3] > best) { best = k[3]; roofZ = k[0]; }
    roofY = best; roofZ = (ck[1][0] + ck[ck.length - 2][0]) / 2;
    // mirrors on the doors, inside 0.12 m of the body side
    const mz = ck[ck.length - 1][0] - 0.18, ms = bodySection(spec, mz), my = topY(spec, mz, ms.hw * 0.9);
    for (const s of [1, -1]) box(0.08, 0.09, 0.13, s * (ms.hw + 0.03), my + 0.07, mz, C.black);
  } else if (spec.open) { // spider: a windscreen and a dark cockpit
    const wz = spec.screenZ || 0.95, ws = bodySection(spec, wz), wy = topY(spec, wz, 0);
    box(ws.hw * 1.5, 0.34, 0.03, 0, wy + 0.14, wz - 0.1, C.glass, 5, -0.85);
    box(1.2, 0.05, 1.3, 0, wy - 0.01, wz - 0.95, C.black);
  }
  // lamps, grille, bumpers, plate
  const nz = zf - 0.07, ns = bodySection(spec, nz), tz = zr + 0.06, ts = bodySection(spec, tz);
  const hy = Math.min(ns.sh + 0.02, clr + 0.5 + 0.3 * R), ty = Math.min(ts.sh + 0.05, clr + 0.62 + 0.3 * R);
  const big = spec.type === 'bus' || spec.type === 'truck';
  for (const s of [1, -1]) {
    box(big ? 0.3 : 0.34, big ? 0.16 : 0.09, 0.12, s * ns.hw * 0.62, hy, nz, C.head, 1);
    box(0.09, 0.05, 0.12, s * ns.hw * 0.86, hy - 0.01, nz - 0.03, C.amber, s > 0 ? 3 : 4);
    box(big ? 0.22 : 0.36, big ? 0.24 : 0.08, 0.12, s * ts.hw * 0.66, ty, tz, C.tail, 2);
    box(0.1, 0.05, 0.12, s * ts.hw * 0.66, ty - (big ? 0.18 : 0.075), tz, C.amber, s > 0 ? 3 : 4);
  }
  box(ns.hw * (big ? 1.5 : 0.62), big ? 0.5 : 0.12, 0.1, 0, hy - (big ? 0.15 : 0.05), nz + 0.01, C.black);
  const fb = bodySection(spec, zf - 0.015).hw, rb = bodySection(spec, zr + 0.015).hw;
  box(fb * 1.84, 0.12, 0.1, 0, clr + 0.1, zf - 0.045, C.black);
  box(rb * 1.84, 0.12, 0.1, 0, clr + 0.1, zr + 0.045, C.black);
  box(0.32, 0.1, 0.1, 0, clr + 0.3, tz - 0.01, C.plate);
  // type extras
  const zB = spec.zB;
  if (spec.type === 'pickup') {
    const z0 = zr + 0.15, z1 = zB - 0.08, top = bodySection(spec, (z0 + z1) / 2).top;
    box(2 * (spec.W / 2 - 0.12), 0.02, z1 - z0, 0, top + 0.004, (z0 + z1) / 2, C.liner);
  }
  if (spec.type === 'truck') {
    const z0 = zr + 0.05, z1 = zB - 0.12, y0 = spec.deck, y1 = spec.H;
    box(spec.W - 0.04, y1 - y0, z1 - z0, 0, (y0 + y1) / 2, (z0 + z1) / 2, C.white);
    box(spec.W - 0.3, 0.02, 0.01, 0, y0 + 0.4, z0 - 0.006, C.black);
  }
  if (spec.type === 'bus') {
    const hw = bodySection(spec, 0).hw;
    for (const s of [1, -1]) box(0.02, 1.15, zf - zr - 2.0, s * (hw + 0.006), 1.95, (zr + zf) / 2 - 0.4, C.glass, 5);
    box(0.02, 2.15, 0.95, -(hw + 0.008), 1.4, zf - 0.75, C.black);   // the door, kerb side
    box(hw * 1.8, 1.55, 0.02, 0, 1.95, zf + 0.008, C.glass, 5);      // windscreen
    box(hw * 1.3, 0.22, 0.02, 0, spec.H - 0.28, zf + 0.012, C.sign, 7); // destination sign
    box(hw * 1.4, 0.7, 0.02, 0, 2.2, zr - 0.008, C.glass, 5);
  }
  if (spec.taxi) box(0.62, 0.15, 0.26, 0, roofY + 0.09, roofZ, C.sign, 7);
  if (spec.police) {
    const z0 = -wb / 2 + R + 0.12, z1 = wb / 2 - R - 0.12, dsec = bodySection(spec, (z0 + z1) / 2);
    for (const s of [1, -1]) box(0.012, Math.max(0.2, dsec.sh - clr - 0.32), z1 - z0, s * (dsec.hw + 0.004), (dsec.sh + clr + 0.2) / 2, (z0 + z1) / 2, C.white);
    box(1.1, 0.05, 0.28, 0, roofY + 0.02, roofZ, C.black);
  }
  // wheel: tyre with a ~38% sidewall and a plain rim face
  const Wd = spec.Wd, rimC = spec.super ? [0.12, 0.12, 0.13] : spec.type === 'van' || spec.type === 'truck' || spec.type === 'bus' || spec.police || spec.taxi ? [0.32, 0.33, 0.35] : [0.6, 0.62, 0.65];
  const W = Acc();
  const prof = [[R * 0.62, -Wd / 2], [R * 0.95, -Wd / 2], [R, -Wd * 0.25], [R, Wd * 0.25], [R * 0.95, Wd / 2], [R * 0.62, Wd / 2]].map(([a, b]) => new THREE.Vector2(a, b));
  put(W, THREE, new THREE.LatheGeometry(prof, 9).rotateZ(Math.PI / 2), [0.045, 0.045, 0.05]);
  put(W, THREE, new THREE.CircleGeometry(R * 0.63, 9).rotateY(Math.PI / 2).translate(Wd * 0.42, 0, 0), rimC);
  put(W, THREE, new THREE.CircleGeometry(R * 0.2, 6).rotateY(Math.PI / 2).translate(Wd * 0.44, 0, 0), [0.75, 0.76, 0.78]);
  const out = { paint: toGeo(THREE, P, false), trim: toGeo(THREE, T, true), wheel: toGeo(THREE, W, true) };
  geoCache.set(spec.id, out);
  return out;
}

// ---- materials ----------------------------------------------------------------------------------------
let wheelMat = null;
function trimMaterial(THREE) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 });
  const U = { uBrake: { value: 0 }, uL: { value: 0 }, uR: { value: 0 }, uNight: NIGHT };
  m.userData.lamps = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float lampK;\nvarying float vLamp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLamp = lampK;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vLamp;\nuniform float uBrake, uL, uR, uNight;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (vLamp > 4.5 && vLamp < 5.5) roughnessFactor = 0.06; else if (vLamp > 0.5 && vLamp < 6.5) roughnessFactor = 0.2;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (vLamp > 5.5 && vLamp < 6.5) metalnessFactor = 1.0; else if (vLamp > 4.5 && vLamp < 5.5) metalnessFactor = 0.6;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float lg = 0.0;
        if (vLamp > 0.5 && vLamp < 1.5) lg = 0.35 + 3.5 * uNight;
        else if (vLamp > 1.5 && vLamp < 2.5) lg = 0.25 + 1.2 * uNight + 4.0 * uBrake;
        else if (vLamp > 2.5 && vLamp < 3.5) lg = 5.0 * uL;
        else if (vLamp > 3.5 && vLamp < 4.5) lg = 5.0 * uR;
        else if (vLamp > 6.5 && vLamp < 7.5) lg = 0.4 + 2.0 * uNight;
        totalEmissiveRadiance += vColor.rgb * lg;`);
  };
  m.customProgramCacheKey = () => 'npc-trim-v1';
  return m;
}
const paintMat = (THREE, color) => new THREE.MeshPhysicalMaterial({ color, metalness: 0.45, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.08 });

function assemble(THREE, spec, color) {
  const G = npcGeometry(THREE, spec);
  const car = new THREE.Group(), body = new THREE.Group(); car.add(body);
  const trimM = trimMaterial(THREE);
  body.add(new THREE.Mesh(G.paint, paintMat(THREE, color)), new THREE.Mesh(G.trim, trimM));
  wheelMat = wheelMat || new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2 });
  const { R, wb, track } = spec;
  const wheels = [[track, wb / 2], [-track, wb / 2], [track, -wb / 2], [-track, -wb / 2]].map(([x, z]) => {
    const pivot = new THREE.Group(); pivot.position.set(x, R, z);
    const w = new THREE.Mesh(G.wheel, wheelMat); if (x < 0) w.rotation.y = Math.PI;
    const spin = new THREE.Group(); spin.add(w); pivot.add(spin); car.add(pivot);
    return { pivot, spin, front: z > 0 };
  });
  car.userData.lamps = trimM.userData.lamps;
  return { car, body, wheels, beam: null, R, camH: spec.camH || 1.1, wheelBase: wb, track, spec };
}

// ---- public API ---------------------------------------------------------------------------------------
const SUPERS = CARS.filter((c) => c.loft && c.cabin);
const buses = new Set();
// buildNpcCar(carsLib, THREE, i, {region, pool:'traffic'|'grid', seed}) → rig (no beam; game.js sets userData.half)
export function buildNpcCar(carsLib, THREE, i, opts = {}) {
  const region = opts.region || 'ca', pool = opts.pool || 'traffic';
  const rng = mulberry32(((opts.seed || 0) ^ Math.imul(i + 1, 0x9e3779b1) ^ (pool === 'grid' ? 0x51ed27 : 0x7a11c3)) >>> 0);
  let spec = pickModel(rng, { region, pool, district: opts.district || '' });
  // at most one bus live per pool; no buses or box trucks on the tight grid streets
  for (let k = 0; k < 8 && ((spec.type === 'bus' && (pool !== 'traffic' || buses.has(region + pool))) || (pool === 'grid' && spec.type === 'truck')); k++) spec = pickModel(rng, { region, pool });
  if (spec.type === 'bus') buses.add(region + pool);
  let color = pickPaint(rng, spec, region);
  if (spec.super) spec = { ...SUPERS[Math.floor(rng() * SUPERS.length) % SUPERS.length], super: true, type: 'super' };
  return assemble(THREE, spec, color);
}
let copN = 0;
// buildPolice(carsLib, THREE) → rig + rig.red / rig.blue light-bar meshes (game.js swaps their materials to flash)
export function buildPolice(carsLib, THREE) {
  const spec = fleetSpec(copN++ % 3 === 2 ? 'police_suv' : 'police');
  const rig = assemble(THREE, spec, 0x111317);
  const ck = spec.cabin, y = Math.max(...ck.map((k) => k[3])) + 0.1, z = (ck[1][0] + ck[ck.length - 2][0]) / 2;
  const red = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.22), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.3, 0.2) }));
  const blue = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.22), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.8, 7) }));
  red.position.set(0.26, y, z); blue.position.set(-0.26, y, z); rig.car.add(red, blue);
  rig.red = red; rig.blue = blue;
  return rig;
}
// updateNpcLights(mesh, npc, dt): brake lights when the car slows hard or stands still; indicators blink at
// ~1.5 Hz before a grid car's turn (npc.leg → npc.next) or while any car drifts sideways (lane change).
export function updateNpcLights(mesh, npc, dt) {
  const U = mesh && mesh.userData.lamps; if (!U || !npc) return;
  dt = dt > 0 ? Math.min(dt, 0.1) : 1 / 60;
  const v = Math.abs(npc.v || 0);
  let st = npc._lamps;
  if (!st) st = npc._lamps = { v, x: npc.x, z: npc.z, brake: 0, sig: 0, hold: 0, t: 0 };
  const decel = (st.v - v) / dt; st.v = v;
  st.brake = v < 0.4 || decel > 1.2 ? 1 : Math.max(0, st.brake - dt * 2.5);
  const h = npc.h || 0, dx = npc.x - st.x, dz = npc.z - st.z; st.x = npc.x; st.z = npc.z;
  const lat = (dx * Math.cos(h) - dz * Math.sin(h)) / dt; // + = towards the car's left (+x)
  let sig = 0;
  const L = npc.leg, N = npc.next;
  if (L && N && L.len !== undefined) {
    const cr = L.dz * N.dx - L.dx * N.dz;
    if (Math.abs(cr) > 0.5 && L.len - ((npc.x - L.x0) * L.dx + (npc.z - L.z0) * L.dz) < 45) sig = cr > 0 ? 1 : -1;
  }
  if (!sig && Math.abs(lat) > 0.7 && Math.abs(lat) < 6) sig = lat > 0 ? 1 : -1;
  if (sig) { st.sig = sig; st.hold = 1.2; } else if ((st.hold -= dt) <= 0) st.sig = 0;
  st.t += dt;
  const on = st.sig && (st.t * 3) % 2 < 1 ? 1 : 0;
  U.uBrake.value = st.brake; U.uL.value = st.sig > 0 ? on : 0; U.uR.value = st.sig < 0 ? on : 0;
}
// setNpcNight(k): 0 day … 1 night — NPC headlamp, tail and taxi-sign glow (one shared uniform)
export function setNpcNight(k) { NIGHT.value = Math.max(0, Math.min(1, k || 0)); }
// buildFleetCar(THREE, id, color) → the low-detail rig of one fleet model (garage / tests)
export function buildFleetCar(THREE, id, color = 0xb9bec4) { return assemble(THREE, fleetSpec(id) || fleetSpec('sedan'), color); }
