// The everyday fleet: real-world body types in the same lofted visual language as the player's cars, a
// regional mix (supercars are rare), realistic paint, and the parked-car templates gen.js bakes.
// Pure and worker-safe: no DOM, no window, no vendor imports; THREE is passed in. Deterministic: every
// choice comes from the rng the caller passes (mulberry32).
import { TYPE_DIMS, bodyKeys, bodySection, loftBody, loftCabin, archStations } from './car-loft.js';

function mk(id, type, extra = {}) {
  const d = { ...TYPE_DIMS[type], ...extra };
  const Wd = Math.min(0.32, 0.12 + d.R * 0.32), hw = d.W / 2 - 0.02;
  const spec = { id, type, ...d, ...bodyKeys(type, d), Wd, track: hw - Wd / 2 - 0.03, archGap: 0.04, flare: 0.012, camH: 1.1 };
  spec.hl = Math.round((d.L / 2) * 100) / 100; spec.hw = Math.round((d.W / 2) * 100) / 100;
  return spec;
}
export const FLEET = [
  mk('hatch', 'hatch'),
  mk('sedan', 'sedan'),
  mk('sedan_c', 'sedan', { L: 4.65, W: 1.80, H: 1.44, wb: 2.70, R: 0.32, ohF: 0.95 }),
  mk('wagon', 'wagon'),
  mk('coupe', 'coupe'),
  mk('crossover', 'crossover'),
  mk('suv', 'suv'),
  mk('pickup', 'pickup', { L: 5.35, wb: 3.3, ohF: 0.95 }),
  mk('minivan', 'minivan'),
  mk('van', 'van'),
  mk('truck', 'truck'),
  mk('bus', 'bus'),
  mk('taxi', 'sedan', { taxi: true }),
  mk('taxivan', 'minivan', { taxi: true }),
  mk('police', 'sedan', { police: true }),
  mk('police_suv', 'suv', { police: true }),
  mk('super', 'super', { super: true }),
];
const BY_ID = Object.fromEntries(FLEET.map((s) => [s.id, s]));
export const fleetSpec = (id) => BY_ID[id];
// parked cars: no buses or trucks (vans only in the industrial district); taxis and police don't park here
export const PARK_FLEET = ['hatch', 'sedan', 'sedan_c', 'wagon', 'coupe', 'crossover', 'suv', 'pickup', 'minivan', 'van', 'super'];

// ---- the mix (percent). Supercars ~3% (2% in residential streets, 6% in LA/Miami cores and beaches).
const regionId = (r) => (r === 'fl' || r === 'sf' || r === 'mia' ? 'sf' : r === 'chi' || r === 'ny' ? r : 'ca');
function weights(ctx = {}) {
  const region = regionId(ctx.region), dist = ctx.district || '', pool = ctx.pool || 'traffic';
  const LA = region === 'ca', MIA = region === 'sf', NY = region === 'ny', CHI = region === 'chi';
  const sup = dist === 'resid' ? 2 : (LA || MIA) && (dist === 'core' || dist === 'beach') ? 6 : 3;
  const taxi = NY ? 29 : CHI ? 9 : 3, pick = LA ? 12 : NY ? 4 : 8;
  const w = {
    sedan: 18, sedan_c: 12, crossover: 16, suv: 12, hatch: NY ? 8 : 6, wagon: 3, coupe: 3, pickup: pick,
    minivan: 3, van: 3, truck: 3, bus: pool === 'traffic' ? 1 : 0, taxi: taxi * 0.8, taxivan: taxi * 0.2, super: sup,
  };
  if (pool === 'parked') {
    w.truck = w.bus = w.taxi = w.taxivan = 0;
    w.van = dist === 'industrial' ? 6 : 0; w.minivan += 1;
  }
  return w;
}
function pickKey(rng, w) {
  let tot = 0; for (const k in w) tot += w[k];
  let r = rng() * tot;
  for (const k in w) { r -= w[k]; if (r <= 0 && w[k] > 0) return k; }
  for (const k in w) if (w[k] > 0) return k;
  return 'sedan';
}
// pickModel(rng, {region, district, pool:'traffic'|'grid'|'parked'}) → a FLEET spec
export function pickModel(rng, ctx = {}) { return BY_ID[pickKey(rng, weights(ctx))]; }

// ---- paint: mostly white, black, silver, grey and dark blue, a few reds; liveries for taxis and police
const PAL = {
  base: [[0xf2f2ee, 22], [0x16181b, 17], [0xb9bec4, 15], [0x6c7178, 15], [0x1b2a48, 9], [0x9e1a1a, 6], [0x2d5ea8, 4], [0x8a7a62, 3], [0x2e4a3a, 2], [0x5a1f2c, 2], [0xd9c9a3, 2]],
  ca: [[0xf4f3ef, 26], [0xc4c8cc, 16], [0x16181b, 15], [0x707780, 13], [0x1b2a48, 7], [0xa31d1d, 6], [0x3b6fb6, 4], [0xd8c8a0, 3], [0x2f6f6a, 2]],
  sf: [[0xf6f6f2, 30], [0xc4c8cc, 15], [0x16181b, 12], [0x707780, 10], [0x2a7f9a, 5], [0x1b2a48, 6], [0xb3202a, 6], [0x7fc8c0, 3], [0xe0a0b0, 2]],
  chi: [[0x16181b, 20], [0xeeeeea, 18], [0x6c7178, 18], [0xb2b6bc, 14], [0x1b2a48, 11], [0x7d1616, 7], [0x2e4a3a, 4], [0x4a3a2e, 3]],
  ny: [[0x111315, 24], [0xeeeeea, 18], [0x62676e, 18], [0xb2b6bc, 13], [0x1b2a48, 11], [0x8e1b1b, 6], [0x2e4a3a, 3]],
};
const SUPER_PAINT = [0xb0090f, 0xf2c430, 0xff6a00, 0x1f6fff, 0x14161a, 0xf4f1ec, 0x4fa832];
const TAXI = { ny: [0xf2b705], chi: [0xf2b705, 0x1d4f91, 0xe8e8e2, 0xb5121b], ca: [0xf2b705, 0xf4f3ef, 0x2d5ea8], sf: [0x2e8b57, 0xf4f3ef, 0xf2b705] };
export function pickPaint(rng, spec, region = 'ca') {
  region = regionId(region);
  const r = rng();
  if (spec.taxi) { const t = TAXI[region] || TAXI.ca; return t[Math.floor(r * t.length) % t.length]; }
  if (spec.police) return 0x111317;
  if (spec.super) return SUPER_PAINT[Math.floor(r * SUPER_PAINT.length) % SUPER_PAINT.length];
  if (spec.type === 'bus') return [0xe8e6de, 0x2d5ea8, 0xd23a2a][Math.floor(r * 3) % 3];
  if (spec.type === 'truck' || spec.type === 'van') return r < 0.75 ? 0xf2f2ee : r < 0.88 ? 0xb9bec4 : 0x1b2a48;
  const pal = PAL[region] || PAL.base;
  let tot = 0; for (const p of pal) tot += p[1];
  let q = r * tot;
  for (const [c, w] of pal) { q -= w; if (q <= 0) return c; }
  return pal[0][0];
}
// pickParked(rng, ctx) → { i: index into PARK_FLEET (and gen.js T.pcars), spec, color: 0xRRGGBB, hl, hw }
// hl/hw are the footprint half-length/half-width (m) for pushS; the longest parked car (pickup) is hl 2.68.
export function pickParked(rng, ctx = {}) {
  const spec = pickModel(rng, { ...ctx, pool: 'parked' });
  let i = PARK_FLEET.indexOf(spec.id); if (i < 0) i = 1;
  const s = BY_ID[PARK_FLEET[i]];
  return { i, spec: s, color: pickPaint(rng, s, ctx.region), hl: s.hl, hw: s.hw };
}

// ---- parked-car template for gen.js bake(): ~260 triangles, slots 0 paint | 1 glass/trim | 2 tyre.
// Bottom at y=0, length along local +x (front at +x), width along z — the frame of the old T.pcar boxes.
const PARK_RES = { nb: 1, nu: 2, noInner: true };
export function parkedCarParts(THREE, spec) {
  if (!spec || !spec.body) spec = BY_ID.sedan;
  const parts = [];
  const toX = (g) => g.rotateY(Math.PI / 2);
  const body = loftBody(THREE, spec, true, { ...PARK_RES, zs: archStations(spec, [1.0001, 0], 1), smooth: true });
  parts.push([toX(body), 0, 0, false]);
  if (spec.cabin) {
    const zs = spec.cabin.map((k) => k[0]);
    parts.push([toX(loftCabin(THREE, spec, true, false, { zs, ns: 0, nr: 1, low: true, linear: true })), 1, 0, true]);
  }
  if (spec.type === 'pickup') { // the open bed reads as a dark liner between the rails
    const z0 = spec.body[0][0] + 0.15, z1 = spec.zB - 0.08, top = bodySection(spec, (z0 + z1) / 2).top;
    parts.push([toX(new THREE.BoxGeometry(2 * (spec.W / 2 - 0.12), 0.02, z1 - z0).translate(0, top + 0.004, (z0 + z1) / 2)), 1, 0, true]);
  }
  if (spec.type === 'van') { // windowless cargo box: dark side windows only on the cab
    const zf = spec.body[spec.body.length - 1][0];
    parts.push([toX(new THREE.BoxGeometry(spec.W * 0.7, 0.18, 0.02).translate(0, spec.clr + 0.32, zf + 0.005)), 1, 0, true]);
  }
  const { R, Wd, wb, track } = spec;
  for (const [x, z] of [[track, wb / 2], [-track, wb / 2], [track, -wb / 2], [-track, -wb / 2]]) {
    const s = Math.sign(x);
    parts.push([toX(new THREE.CylinderGeometry(R, R, Wd, 6, 1, true).rotateZ(Math.PI / 2).translate(x, R, z)), 2, 0, true]);
    parts.push([toX(new THREE.CircleGeometry(R * 0.98, 6).rotateY(s * Math.PI / 2).translate(x + s * Wd / 2, R, z)), 2, 0, true]);
  }
  return parts;
}
