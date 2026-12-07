// Lofted car bodies: the body is swept through cross-sections, like a clay model. Pure functions, worker-safe
// (no DOM, no vendor imports; THREE is passed in), shared by cars.js (player + NPC rigs) and fleet.js (parked cars).
// Keyframes along the car (rear → front) give each section's half-width, shoulder, centreline and fender heights;
// wheel arches are cut by lifting the sill around each wheel. 'curvy' sections are superellipses; 'angular'
// sections are faceted polygons.
export const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function keyAt(keys, z, linear) { // interpolate keyframe rows [z, ...values] at z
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
export function bodySection(spec, z, res) {
  const ang = spec.loft === 'angular', { R, clr, wb, track, Wd } = spec;
  let [hw, sh, top, fen] = keyAt(spec.body, z, ang);
  // Tight, realistic wheel arches: the opening is a circle ~4 cm larger than the tyre, cut into a flat body
  // side. The keyframes keep the shoulder above the arch (design rule sh >= R + ar + 0.05 near the axles);
  // the old forced lift (sh = aY + 0.06) made a hump over every wheel and is gone. Only a capped local blend
  // remains as a safety net, plus a barely-there 1.2 cm lip flare.
  const ar = R + (spec.archGap ?? 0.04), xi = track - Wd / 2 - 0.07;
  let aY = clr, lift = 0, atAxle = 0;
  for (const wz of [wb / 2, -wb / 2]) {
    const d = Math.abs(z - wz);
    if (d < ar) {
      const y = R + Math.sqrt(ar * ar - d * d);
      aY = Math.max(aY, y); hw += (spec.flare ?? 0.012) * Math.cos((d / ar) * Math.PI / 2);
      lift = Math.max(lift, y + 0.05 - sh); atAxle = Math.max(atAxle, Math.cos((d / ar) * Math.PI / 2));
    }
  }
  if (lift > 0) sh += Math.min(0.03, lift);
  // round the nose and tail in plan and profile, so the body ends in a curve instead of a wall
  const zr = spec.body[0][0], zf = spec.body[spec.body.length - 1][0];
  const rN = spec.noseR ?? (ang ? 0.2 : 0.3), rT = spec.tailR ?? (ang ? 0.14 : 0.22);
  for (const [e, r, drop] of [[zf - z, rN, ang ? 0.05 : 0.1], [z - zr, rT, ang ? 0.03 : 0.07]]) {
    if (e >= r) continue;
    const t = 1 - e / r, k = ang ? 1 - t * 0.5 : Math.sqrt(1 - t * t);
    hw *= ang ? 1 - 0.13 * t : 0.72 + 0.28 * k;
    const d = drop * t * t;
    top -= d; fen -= d * 1.2; sh -= d * 0.5;
  }
  // fenders sit flush with the bonnet / deck at the axles (at most 2 cm of haunch)
  if (atAxle > 0) fen = Math.min(fen, Math.max(top + 0.02, sh + 0.01) * atAxle + fen * (1 - atAxle));
  fen = Math.max(fen, sh + 0.01); top = Math.max(top, clr + 0.12);
  const yb = Math.max(clr + 0.05, aY), xb = hw * 0.955;
  const pts = res && res.noInner ? [[0, clr], [xb, yb]] : [[0, clr], [xi, clr], [xi, yb], [xb, yb]];
  if (ang) {
    pts.push([hw, yb + (sh - yb) * 0.42], [hw * 0.985, sh], [hw * 0.9, fen], [hw * 0.64, fen - (fen - top) * 0.2], [hw * 0.34, top + (fen - top) * 0.22], [0, top]);
  } else {
    const NB = res ? res.nb : 4, NU = res ? res.nu : 14, n = spec.squarish || 2.5;
    for (let j = 1; j <= NB; j++) { const t = (j / NB) * Math.PI / 2; pts.push([xb + (hw - xb) * Math.sin(t), yb + (sh - yb) * (1 - Math.cos(t))]); }
    for (let j = 1; j <= NU; j++) {
      const th = (j / NU) * Math.PI / 2, u = Math.pow(Math.cos(th), 2 / n);
      const crown = top + (fen - top) * ss(0.12, 0.74, u);
      pts.push([hw * u, sh + (crown - sh) * Math.pow(Math.sin(th), 2 / n)]);
    }
  }
  return { pts, hw, sh, top, fen, aY };
}
// y of the upper body surface at lateral offset x (for seating details on the skin)
export function topY(spec, z, x) {
  const { pts } = bodySection(spec, z), ax = Math.abs(x);
  for (let i = pts.length - 1; i > 4; i--) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i - 1];
    if (ax >= x0 && ax <= x1) return y0 + (y1 - y0) * ((ax - x0) / ((x1 - x0) || 1));
  }
  return pts[pts.length - 1][1];
}
// sweep rings of half-profile points into a closed, capped tube
export function sweep(THREE, rings, zs, flat) {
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
// z stations for a low-detail loft: the body ends, a few even steps, and rings clustered on each wheel arch
// (f = multiples of the arch radius; f slightly over 1 sits just outside the opening) so arches stay round.
export function archStations(spec, fr, extra = 4) {
  const z0 = spec.body[0][0], z1 = spec.body[spec.body.length - 1][0], ar = spec.R + (spec.archGap ?? 0.04), out = [z0, z1];
  for (let k = 1; k < extra; k++) out.push(z0 + (z1 - z0) * (k / extra));
  for (const wz of [spec.wb / 2, -spec.wb / 2]) for (const f of fr) { out.push(wz + f * ar); if (f) out.push(wz - f * ar); }
  out.sort((a, b) => a - b);
  const zs = [];
  for (const z of out) if (z >= z0 && z <= z1 && (!zs.length || z - zs[zs.length - 1] > 0.03)) zs.push(z);
  if (zs[zs.length - 1] < z1) zs[zs.length - 1] = z1;
  return zs;
}
// res (optional, low-detail rigs): { zs: stations, nb, nu: curvy profile points, noInner: skip the arch lip }
export function loftBody(THREE, spec, lod, res) {
  const z0 = spec.body[0][0], z1 = spec.body[spec.body.length - 1][0], N = lod ? 26 : 120;
  let zs = res && res.zs;
  if (!zs) { zs = []; for (let k = 0; k <= N; k++) zs.push(z0 + (z1 - z0) * (k / N)); }
  const rings = zs.map((z) => bodySection(spec, z, res).pts);
  return sweep(THREE, rings, zs, spec.loft === 'angular' && !(res && res.smooth));
}
// res (optional): { n: rings, zs: stations, ns: side points (curvy), nr: roof points, low: single base point }
export function loftCabin(THREE, spec, lod, roofOnly = false, res) {
  const keys = spec.cabin, ang = spec.loft === 'angular', N = res && res.n ? res.n : lod ? 10 : 44;
  // the painted roof stops short of the windscreen and the rear glass
  const z0 = roofOnly ? keys[1][0] : keys[0][0], z1 = roofOnly ? keys[keys.length - 2][0] : keys[keys.length - 1][0];
  let zs = res && res.zs ? res.zs.filter((z) => z >= z0 - 1e-6 && z <= z1 + 1e-6) : null;
  if (!zs) { zs = []; for (let k = 0; k <= N; k++) zs.push(z0 + (z1 - z0) * (k / N)); }
  const NS = res && res.ns !== undefined ? res.ns : 3, NR = res && res.nr ? res.nr : ang ? 2 : 6, sq = spec.squarish ? 0.6 : 0.8;
  const rings = [];
  for (const z of zs) {
    const [bw, tw, roof] = keyAt(keys, z, ang || (res && res.linear));
    const belt = topY(spec, z, bw) - 0.02, H = Math.max(0.012, roof - belt), rc = Math.min(spec.squarish ? 0.06 : 0.09, H * 0.45);
    const pts = [];
    if (!roofOnly) {
      if (res && res.low) pts.push([0, belt - 0.03], [bw, belt - 0.03]);
      else pts.push([0, belt - 0.05], [bw * 0.9, belt - 0.05], [bw, belt]);
      if (ang) pts.push([tw, belt + H * 0.92]);
      else for (let j = 1; j <= NS; j++) { const t = j / (NS + 1); pts.push([bw + (tw - bw) * t, belt + (H - rc) * t]); }
    }
    for (let j = 0; j <= NR; j++) {
      const th = (j / NR) * Math.PI / 2;
      const x = tw * (roofOnly ? 0.86 : 1) * Math.pow(Math.cos(th), ang ? 1 : sq), y = belt + H - rc + rc * Math.pow(Math.sin(th), ang ? 1 : sq);
      pts.push([x, y + (roofOnly ? 0.012 : 0)]);
    }
    if (roofOnly && res && res.roofDrop) { // the painted roof wraps down over the top of the side glass
      for (const p of pts) p[0] = p[0] / 0.86 * 1.01;
      pts.unshift([tw * 1.01, Math.max(belt + 0.02, belt + H - rc - res.roofDrop)]);
    } else if (roofOnly) pts.unshift([tw * 0.86, belt + H - rc - 0.02]);
    rings.push(pts);
  }
  return sweep(THREE, rings, zs, ang);
}

// ---- everyday families ---------------------------------------------------------------------------
// Real-world proportions (m): L/W/H, wheelbase, tyre radius R, ground clearance, bonnet height at the front
// axle, beltline (base of the side glass), rear deck height, windscreen rake (deg from horizontal), and the
// rear type: notch (saloon), fastback, hatch, wagon, bed (pickup), van, box (box truck), bus.
export const TYPE_DIMS = {
  hatch: { L: 4.10, W: 1.78, H: 1.46, wb: 2.60, R: 0.31, clr: 0.14, hood: 0.84, belt: 0.97, deck: 0.98, rake: 29, rear: 'hatch', ohF: 0.84 },
  sedan: { L: 4.85, W: 1.84, H: 1.45, wb: 2.83, R: 0.33, clr: 0.14, hood: 0.86, belt: 0.97, deck: 1.0, rake: 28, rear: 'notch', ohF: 1.0 },
  wagon: { L: 4.80, W: 1.82, H: 1.50, wb: 2.80, R: 0.33, clr: 0.15, hood: 0.87, belt: 0.98, deck: 1.0, rake: 28, rear: 'wagon', ohF: 0.98 },
  coupe: { L: 4.60, W: 1.84, H: 1.38, wb: 2.70, R: 0.33, clr: 0.13, hood: 0.82, belt: 0.94, deck: 0.96, rake: 25, rear: 'fastback', ohF: 0.98 },
  crossover: { L: 4.55, W: 1.86, H: 1.68, wb: 2.68, R: 0.35, clr: 0.20, hood: 0.98, belt: 1.08, deck: 1.1, rake: 31, rear: 'hatch', ohF: 0.98, squarish: 3, cabFwd: 0.2 },
  suv: { L: 5.0, W: 2.0, H: 1.86, wb: 2.95, R: 0.39, clr: 0.22, hood: 1.12, belt: 1.2, deck: 1.22, rake: 34, rear: 'wagon', ohF: 1.0, squarish: 4, cabFwd: 0.25 },
  pickup: { L: 5.6, W: 2.0, H: 1.9, wb: 3.5, R: 0.40, clr: 0.24, hood: 1.18, belt: 1.24, deck: 1.24, rake: 34, rear: 'bed', ohF: 1.0, cab: 1.75, squarish: 4, cabFwd: 0.45 },
  minivan: { L: 5.1, W: 1.99, H: 1.78, wb: 3.0, R: 0.34, clr: 0.16, hood: 0.98, belt: 1.06, deck: 1.1, rake: 33, rear: 'wagon', ohF: 0.96, cabFwd: -0.05, squarish: 3 },
  van: { L: 5.9, W: 2.02, H: 2.5, wb: 3.66, R: 0.37, clr: 0.18, hood: 1.12, belt: 1.24, deck: 2.45, rake: 56, rear: 'van', ohF: 0.95, cab: 1.15, loft: 'angular' },
  truck: { L: 7.5, W: 2.4, H: 3.3, wb: 4.3, R: 0.48, clr: 0.3, hood: 1.45, belt: 1.5, deck: 1.15, rake: 72, rear: 'box', ohF: 1.2, cab: 1.7, cabH: 2.75, loft: 'angular' },
  bus: { L: 12.2, W: 2.55, H: 3.15, wb: 6.1, R: 0.5, clr: 0.3, hood: 3.1, belt: 3.1, deck: 3.1, rake: 80, rear: 'bus', ohF: 2.7, loft: 'angular' },
  super: { L: 4.6, W: 2.0, H: 1.2, wb: 2.7, R: 0.35, clr: 0.11, hood: 0.8, belt: 0.86, deck: 0.88, rake: 22, rear: 'fastback', ohF: 1.0 },
};
// bodyKeys(type, dims) → { body, cabin } keyframes for the loft (body rows [z, hw, sh, top, fen], cabin rows
// [z, base half-width, top half-width, roof]), rear → front, with wheels at ±wb/2. The shoulder sits 13 cm under
// the beltline, so it clears every arch (R + arch + 5 cm) and the fenders stay flush with the bonnet.
export function bodyKeys(type, dims = {}) {
  const d = { ...TYPE_DIMS[type] || TYPE_DIMS.sedan, ...dims };
  const { L, W, H, wb, R, hood, belt, deck } = d, ang = (d.loft || 'curvy') === 'angular';
  const ohF = Math.min(d.ohF, L - wb - 0.4), ohR = L - wb - ohF, zr = -wb / 2 - ohR, zf = wb / 2 + ohF, fA = wb / 2, rA = -wb / 2;
  const hw = W / 2 - 0.02, sh = Math.max(belt - 0.13, 2 * R + 0.1), tan = (a) => Math.tan((a * Math.PI) / 180);
  const B = (z, w, s, t, f = t + 0.01) => [z, w, s, t, Math.max(f, s + 0.01)];
  const bw = hw * (ang ? 0.97 : 0.9), tw = hw * (ang ? 0.92 : d.squarish ? 0.8 : 0.72);
  const zA = fA - (d.cabFwd !== undefined ? d.cabFwd : ang ? -0.1 : 0.15); // windscreen base (cowl)
  const zW = zA - (H - belt) / tan(d.rake);                                // windscreen top
  let body, cabin;
  const nose = (t) => [ // the front: bonnet falling to a rounded nose
    B(fA - 0.5, hw, sh, t), B(fA, hw, sh, hood, hood + 0.015), B(zf - 0.32, hw * 0.98, sh - 0.03, hood - 0.05), B(zf - 0.1, hw * 0.93, sh - 0.09, hood - 0.13), B(zf, hw * 0.84, sh - 0.16, hood - 0.2)];
  if (d.rear === 'bus') {
    body = [B(zr, hw * 0.97, H - 0.2, H - 0.02, H - 0.06), B(zr + 0.15, hw, H - 0.16, H, H - 0.04), B(zf - 0.15, hw, H - 0.16, H, H - 0.04), B(zf, hw * 0.97, H - 0.2, H - 0.02, H - 0.06)];
    return { body, cabin: null, loft: 'angular', noseR: 0.15, tailR: 0.12 };
  }
  if (d.rear === 'box' || d.rear === 'van' || d.rear === 'bed') {
    const zB = zA - (d.cab || 1.9) - (zA - zW); // back of the cab
    const rearTop = d.rear === 'van' ? deck : d.rear === 'bed' ? belt : deck;
    const rs = d.rear === 'van' ? Math.min(rearTop - 0.12, belt + 0.6) : d.rear === 'box' ? rearTop - 0.1 : sh;
    body = [B(zr, hw * 0.97, rs - 0.04, rearTop - 0.04), B(zr + 0.1, hw, rs, rearTop), B(zB - 0.03, hw, rs, rearTop), B(zB + 0.02, hw, sh, belt), B(zA, hw, sh, belt - 0.01), ...nose(belt - 0.03).slice(1)];
    const roof = d.rear === 'van' ? deck : d.cabH || H;
    cabin = [[zB, bw, tw, belt + 0.02], [zB + 0.06, bw, tw, roof], [zW, bw, tw, roof], [zA, bw, tw, belt + 0.02]];
    if (d.rear === 'van') cabin = [[zB, hw * 0.97, hw * 0.93, roof], [zB + 0.06, hw * 0.97, hw * 0.93, roof], [zW, hw * 0.97, hw * 0.9, roof], [zA, hw * 0.97, hw * 0.9, belt + 0.02]];
    return { body: body.sort((a, b) => a[0] - b[0]), cabin, loft: ang ? 'angular' : 'curvy', zB, noseR: ang ? 0.12 : 0.22, tailR: 0.1 };
  }
  // cars: notch / fastback / hatch / wagon
  const zC = d.rear === 'notch' ? rA - 0.12 : d.rear === 'fastback' ? zr + 0.45 : zr + (d.rear === 'wagon' ? 0.07 : 0.1); // where the rear glass meets the body
  const back = d.rear === 'notch' ? 27 : d.rear === 'fastback' ? 18 : d.rear === 'hatch' ? 52 : 74;                         // rear glass angle
  const zR = Math.min(zW - 0.6, zC + (H - belt) / tan(back));                                                               // rear end of the roof
  const tailTop = d.rear === 'notch' || d.rear === 'fastback' ? deck : belt;
  body = [B(zr, hw * 0.9, sh - 0.1, tailTop - 0.09), B(zr + 0.14, hw * 0.98, sh - 0.03, tailTop - 0.02), B(rA, hw, sh, tailTop), B(zC + 0.15, hw, sh, Math.max(belt, tailTop - 0.01)),
    B((zC + zA) / 2, hw * 0.995, sh, belt), ...nose(belt - 0.02)];
  const mid = (zR + zW) / 2;
  cabin = [[zC, bw, tw * 0.96, belt + 0.02], [zR, bw, tw, H - 0.02], [mid, bw, tw, H], [zW, bw, tw, H - 0.015], [zA, bw, tw, belt + 0.02]];
  body.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < body.length; i++) if (body[i][0] - body[i - 1][0] < 0.05) body[i][0] = body[i - 1][0] + 0.05;
  return { body, cabin, loft: 'curvy' };
}
