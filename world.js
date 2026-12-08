// Shared world model (no rendering): noise, terrain heights, the endless road and its queries.
// Imported by the main thread (physics, camera, map) and by the generation worker (geometry),
// so both build the exact same world from the same seed.

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function makeNoise2D(rand) {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = (rand() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const gx = [1, -1, 1, -1, 1, -1, 0, 0], gy = [1, 1, -1, -1, 0, 0, 1, -1];
  const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
  return function (xin, yin) {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s), j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t), y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0, tt;
    tt = 0.5 - x0 * x0 - y0 * y0;
    if (tt > 0) { const g = perm[ii + perm[jj]] & 7; tt *= tt; n += tt * tt * (gx[g] * x0 + gy[g] * y0); }
    tt = 0.5 - x1 * x1 - y1 * y1;
    if (tt > 0) { const g = perm[ii + i1 + perm[jj + j1]] & 7; tt *= tt; n += tt * tt * (gx[g] * x1 + gy[g] * y1); }
    tt = 0.5 - x2 * x2 - y2 * y2;
    if (tt > 0) { const g = perm[ii + 1 + perm[jj + 1]] & 7; tt *= tt; n += tt * tt * (gx[g] * x2 + gy[g] * y2); }
    return 70 * n;
  };
}
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const sstep = (a, b, x) => smooth((x - a) / (b - a));
export const wrapAngle = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export const K = {
  ROAD_HALF: 7.4, ROAD_EDGE: 8.7, FLAT: 10.5, BLEND: 31, STEP: 2, SMOOTH_K: 50, WATER: 0,
  CHUNK: 64, RES: 32, CELL: 42, SEG: 64, SIDEWALK: 3.4, BLOCK: 150, LANE: 1.8, LANE2: 5.4, GRID_HALF: 5.2,
};
// the main road is a four-lane boulevard: inner lanes at ±LANE, outer lanes at ±LANE2
K.SETBACK = K.ROAD_EDGE + K.SIDEWALK + 0.6; // where corridor buildings start
K.WALL = K.ROAD_EDGE + K.SIDEWALK - 1.0;    // how far the car may drift onto the sidewalk
// city-grid scale (docs/CITY_PLAN.md §1.3): grid sidewalks, parked-car and NPC-traffic scale
K.WALK = 3.6; K.PARK_SCALE = 1.15; K.NPC_SCALE = 1.08;

export const STREET_NAMES_BY_REGION = {
  ca: ['Sunset Blvd', 'Wilshire Blvd', 'Vine St', 'Hollywood Blvd', 'Figueroa St', 'Melrose Ave', 'Ocean Ave', 'Pico Blvd', 'La Brea Ave', 'Santa Monica Blvd', 'Grand Ave', 'Fairfax Ave', 'Olympic Blvd', 'Main St', 'Venice Blvd', 'Highland Ave'],
  sf: ['Ocean Dr', 'Collins Ave', 'Lincoln Rd', 'Brickell Ave', 'Biscayne Blvd', 'Alton Rd', 'Washington Ave', 'Coral Way', 'Flagler St', 'Espanola Way', 'Meridian Ave', 'Calle Ocho', 'Bay Rd', '5th St', 'Euclid Ave', 'Michigan Ave'],
  chi: ['Michigan Ave', 'State St', 'Wacker Dr', 'LaSalle St', 'Lake Shore Dr', 'Randolph St', 'Madison St', 'Clark St', 'Dearborn St', 'Monroe St', 'Wabash Ave', 'Adams St', 'Halsted St', 'Rush St', 'Oak St', 'Division St'],
  ny: ['5th Ave', 'Broadway', 'Park Ave', 'Madison Ave', 'Lexington Ave', '7th Ave', 'W 42nd St', 'W 34th St', 'Canal St', 'Houston St', 'Bleecker St', 'W 57th St', '6th Ave', 'Wall St', 'Bowery', 'E 14th St'],
};
export const CITY = { Z0: -640, Z1: 9600, LAND: 6720, FADE: 600 }; // 10.24 km x 6.72 km (docs/CITY_PLAN.md)
export const GRIDS = { ca: { SX: 128, SZ: 64, AX: 3, AZ: 6 }, sf: { SX: 128, SZ: 64, AX: 3, AZ: 8 }, chi: { SX: 128, SZ: 64, AX: 4, AZ: 8 }, ny: { SX: 256, SZ: 64, AX: 1, AZ: 7 } };

export function createWorld(seed, region) {
  const CA = region === 'ca', SF = !CA, MIA = region === 'sf', CHI = region === 'chi', NY = region === 'ny';
  const { ROAD_HALF, ROAD_EDGE, FLAT, BLEND, STEP, SMOOTH_K, WATER, CELL, BLOCK, SIDEWALK } = K;
  const rng = mulberry32(seed ^ ({ ca: 0, sf: 0x5f10, chi: 0x3c41, ny: 0x4e59 }[region] || 0));
  const noise = makeNoise2D(rng);
  const fbm = (x, z, oct) => {
    let a = 1, f = 1, s = 0, n = 0;
    for (let o = 0; o < oct; o++) { s += a * noise(x * f + o * 17.3, z * f - o * 9.1); n += a; a *= 0.5; f *= 2.03; }
    return s / n;
  };
  // Water towards +x = the driver's left heading "north" (the Pacific in LA, the Hudson in New York),
  // or -x = the right (the Atlantic in Miami, Lake Michigan in Chicago).
  const OCEAN_SIDE = CA || NY ? 1 : -1;
  const OCEAN_LAT = -OCEAN_SIDE;

  const road = { xs: [], zs: [], ys: [], raw: [], hd: [], n: 0, nFinal: 0, xing: [], xj: [], xsig: [] };
  // the open-city frame (see the city block at the end)
  const CHUNK = K.CHUNK, GRID = GRIDS[region] || GRIDS.ca, SX = GRID.SX, SZ = GRID.SZ;
  const crng = mulberry32((seed ^ 0xC17E) >>> 0); // city layout randomness, never the road's rng
  const cityL = (x, z) => (roadXAtZ(z) - x) * OCEAN_SIDE; // metres inland of the road centreline
  const inBox = (x, z) => z >= CITY.Z0 && z < CITY.Z1 && cityL(x, z) <= CITY.LAND;
  const zBoxK = (z) => sstep(CITY.Z0 - CITY.FADE, CITY.Z0, z) * sstep(CITY.Z1 + CITY.FADE, CITY.Z1, z);
  const cityK = (x, z) => zBoxK(z) * sstep(CITY.LAND + CITY.FADE, CITY.LAND, cityL(x, z));
  let lmReady = false;
  function roadXAtZ(z) {
    const zs = road.zs, n = road.n;
    if (n === 0) return 0;
    if (z <= zs[0]) return road.xs[0];
    if (z >= zs[n - 1]) return road.xs[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (zs[m] <= z) lo = m; else hi = m; }
    return road.xs[lo] + (road.xs[hi] - road.xs[lo]) * ((z - zs[lo]) / (zs[hi] - zs[lo]));
  }

  // ---- terrain ----
  function mountainFactor(x, z) { const m = 0.5 + 0.5 * noise(x / 1400 - 40.2, z / 1400 + 20.6); return m * m; }
  function coastDist(z) {
    if (CA) return 55 + 110 * (0.5 + 0.5 * noise(z / 1100 + 5.1, 3.3)) + 25 * noise(z / 280, 8.8);
    if (CHI) return 150 + 110 * (0.5 + 0.5 * noise(z / 1500 + 5.1, 3.3)) + 15 * noise(z / 300, 8.8);
    if (NY) return 170 + 70 * (0.5 + 0.5 * noise(z / 1500 + 5.1, 3.3)) + 10 * noise(z / 300, 8.8);
    return 75 + 120 * (0.5 + 0.5 * noise(z / 1500 + 5.1, 3.3)) + 20 * noise(z / 300, 8.8);
  }
  function cliffiness(z) { return 0.5 + 0.5 * noise(z / 520, 1.7); }
  function caLand(x, z) {
    const m = mountainFactor(x, z);
    let h = 16 + 14 * noise(x / 900, z / 900) + fbm(x / 260, z / 260, 5) * (8 + 34 * m);
    const r = 1 - Math.abs(noise(x / 480 + 9.4, z / 480 - 9.8));
    h += (r * r - 0.3) * (6 + 20 * m);
    return h + noise(x / 45, z / 45) * 0.9;
  }
  function caHeight(x, z) {
    const u = (x - roadXAtZ(z)) * OCEAN_SIDE;
    const m = mountainFactor(x, z);
    const ck = z > CITY.Z0 - CITY.FADE && z < CITY.Z1 + CITY.FADE ? cityK(x, z) : 0; // the city box is the flat LA basin
    let h = Math.max(caLand(x, z) + sstep(20, 420, -u) * (45 + 85 * m) * (1 - ck), 3.5);
    const hill = hillAt(x, z);
    h = Math.max(h, hill); // the Hollywood Hills under the sign and the observatory
    const c = coastDist(z), la = Math.max(laK(z), ck);
    if (la > 0) h = lerp(h, 9 + 2.5 * noise(x / 400, z / 400) + sstep(700, 1600, -u) * 60 * m * (1 - ck), la); // the flat LA basin
    if (ck > 0) h = Math.max(h, hill);
    if (u > 0) h = lerp(h, 9 + 5 * noise(x / 160, z / 160), sstep(0, c * 0.6, u));
    if (u > c - 140) {
      const width = lerp(lerp(120, 16, cliffiness(z)), 95, la); // wide sandy beaches in LA
      const shore = 1.6 - (u - c) * (u > c ? 0.16 : 0.02) + noise(x / 30, z / 30) * 0.4;
      h = lerp(h, shore, sstep(c - width, c, u));
    }
    return Math.max(h, -26);
  }
  // South Florida: flat city on a barrier coast; long causeways cross the bay. New York: the road
  // sometimes leaves the island on a suspension bridge. Chicago: no crossings, the lake stays beside you.
  function causewayK(z) { // never inside the city box: the city has its own water and bridges
    if (MIA) return sstep(0.34, 0.46, noise(z / 1900 + 3.1, 7.7)) * (1 - zBoxK(z));
    if (NY) return sstep(0.44, 0.52, noise(z / 2300 + 3.1, 7.7)) * sstep(2900, 3300, z) * (1 - zBoxK(z));
    return 0;
  }
  // California: Los Angeles stretches (the drive always starts in LA) alternate with open coast.
  function laK(z) { return CA ? Math.max(sstep(0.02, 0.22, noise(z / 2600 + 41.3, 5.5)), sstep(3600, 2600, z)) : 0; }
  const TEMP = CHI || NY;
  const legacyName = (d) => (d === 'core' ? 'downtown' : d === 'mid' ? (TEMP ? 'downtown' : 'resid') : d === 'beach' ? (MIA ? 'deco' : 'beach')
    : d === 'park' ? (TEMP ? 'park' : 'resid') : 'resid');
  function districtAt(z) { // the corridor's district; inside the box it comes from the city zoning
    if (z >= CITY.Z0 && z < CITY.Z1) return legacyName(districtAt2(roadXAtZ(z) - OCEAN_SIDE * 30, z));
    return districtAtLegacy(z);
  }
  function districtAtLegacy(z) {
    if (CA) {
      if (laK(z) < 0.5) return 'coast';
      const d = noise(z / 1100 - 8.1, 3.3) + 0.12 * noise(z / 380, 1.9);
      return d > 0.22 ? 'downtown' : d < -0.15 ? 'beach' : 'resid';
    }
    if (causewayK(z) > 0.5) return 'causeway';
    if (CHI || NY) { // dense downtown first (where the landmarks are), then neighbourhoods and parks
      const d = noise(z / 1300 - 5.2, 2.2) + 0.15 * noise(z / 400, 9.9);
      if (z < 2700 || d > (NY ? -0.05 : 0.05)) return 'downtown';
      return d < -0.3 ? 'park' : 'resid';
    }
    const d = noise(z / 1300 - 5.2, 2.2) + 0.15 * noise(z / 400, 9.9);
    return d > 0.18 ? 'downtown' : d < -0.22 ? 'deco' : 'resid';
  }
  function sfHeight(x, z) {
    const rx = roadXAtZ(z), u = (x - rx) * OCEAN_SIDE;
    let h = 1.8 + 0.3 * noise(x / 300, z / 300) + 0.08 * noise(x / 40, z / 40);
    const c = coastDist(z);
    if (u > c - 60) h = lerp(h, 1.2 - (u - c) * (u > c ? 0.12 : 0.012), sstep(c - 60, c, u));
    const cw = causewayK(z);
    if (cw > 0) h = lerp(h, -4 + noise(x / 90, z / 90), cw * sstep(12, 70, Math.abs(x - rx)));
    return Math.max(h, -12);
  }
  const baseH0 = CA ? caHeight : sfHeight;
  function baseH(x, z) { // + the city's rivers, bays and channels carved into the ground
    const h = baseH0(x, z);
    if (z < CITY.Z0 - 60 || z > CITY.Z1 + 60) return h;
    const wd = waterD(x, z);
    return wd < 6 ? lerp(h, _wf ? _wf.bed : -3.5, sstep(6, 0, wd)) : h;
  }
  function roadRawHeight(x, z, s) {
    if (CA) return lerp(clamp(8 + 0.3 * (caLand(x, z) - 16) + 3 * Math.sin(s / 140), 6, 30), 9.2, laK(z));
    if (NY) return 2.4 + 0.25 * noise(z / 600, 1.1) + 15 * causewayK(z); // bridges arch high over the river
    return 2.4 + 0.25 * noise(z / 600, 1.1);
  }

  // ---- the road ----
  const ph = Array.from({ length: 6 }, () => rng() * Math.PI * 2);
  const AMP = CA ? 1 : 0.42, LEN = CA ? 1 : 2.3;
  const roadAmp = [0.6 + rng() * 0.15, 0.32 + rng() * 0.1, 0.2 + rng() * 0.06, 0.1].map((a) => a * AMP);
  function headingAt(s) { // bounded sum of sines: winds, but always progresses along +z
    return roadAmp[0] * Math.sin(s / (640 * LEN) + ph[0]) + roadAmp[1] * Math.sin(s / (250 * LEN) + ph[1]) +
           roadAmp[2] * Math.sin(s / (105 * LEN) + ph[2]) + roadAmp[3] * Math.sin(s / (44 * LEN) + ph[3]);
  }
  const gaussW = [];
  {
    let sum = 0;
    for (let k = -SMOOTH_K; k <= SMOOTH_K; k++) { const w = Math.exp(-(k * k) / (2 * (SMOOTH_K / 2.4) ** 2)); gaussW.push(w); sum += w; }
    for (let k = 0; k < gaussW.length; k++) gaussW[k] /= sum;
  }
  const hash = new Map();
  const hkey = (cx, cz) => cx * 1048576 + cz;
  function addRoadSample() {
    const i = road.n, s = i * STEP;
    let x = 0, z = 0;
    if (i > 0) { const hm = headingAt(s - STEP / 2); x = road.xs[i - 1] + Math.sin(hm) * STEP; z = road.zs[i - 1] + Math.cos(hm) * STEP; }
    road.xs.push(x); road.zs.push(z); road.hd.push(headingAt(s));
    road.raw.push(roadRawHeight(x, z, s)); road.ys.push(undefined); road.n++;
    // main-road crossings: the city's z-lines inside the box, every BLOCK of s beyond it
    if (i === 0) { road.xing.push(0); road.xj.push(0); road.xsig.push(true); }
    else {
      const za = road.zs[i - 1], sa = s - STEP, X = road.xing;
      if (za < CITY.Z1) {
        for (let jj = Math.floor(za / SZ) + 1; jj * SZ <= z && jj * SZ < CITY.Z1; jj++) {
          const sx = sa + (STEP * (jj * SZ - za)) / (z - za);
          if (sx - X[X.length - 1] < 55) continue;
          const j = (jj * SZ) / CHUNK;
          X.push(sx); road.xj.push(j); road.xsig.push(lineInfo(1, j).art || ((j % 2) + 2) % 2 === 0);
        }
      } else {
        const m = Math.floor(s / BLOCK);
        if (m > Math.floor(sa / BLOCK) && m * BLOCK - X[X.length - 1] >= 55) { X.push(m * BLOCK); road.xj.push(-1); road.xsig.push(true); }
      }
    }
    const key = hkey(Math.floor(x / CELL), Math.floor(z / CELL));
    let arr = hash.get(key); if (!arr) hash.set(key, (arr = [])); arr.push(i);
    const f = road.n - 1 - SMOOTH_K;
    if (f >= 0) {
      let y = 0;
      for (let k = -SMOOTH_K; k <= SMOOTH_K; k++) y += gaussW[k + SMOOTH_K] * road.raw[clamp(f + k, 0, road.n - 1)];
      road.ys[f] = Math.max(y, WATER + (SF ? 1.6 : 1.2));
      road.nFinal = f + 1;
    }
  }
  const ensureRoadIndex = (i) => { while (road.nFinal <= i) addRoadSample(); };
  const ensureRoadZ = (z) => { while (road.n < SMOOTH_K + 4 || road.zs[road.nFinal - 1] < z) addRoadSample(); };

  const Q = () => ({ d: Infinity, y: 0, s: 0, lat: 0, i: 0, t: 0, dx: 0, dz: 1 });
  function roadQuery(x, z, out) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = Infinity, bi = -1;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const arr = hash.get(hkey(cx + a, cz + b));
      if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const i = arr[k], ddx = road.xs[i] - x, ddz = road.zs[i] - z, d2 = ddx * ddx + ddz * ddz;
        if (d2 < best) { best = d2; bi = i; }
      }
    }
    out.d = Infinity;
    if (bi < 0) return out;
    let bd = Infinity;
    for (let a = bi - 1; a <= bi; a++) {
      const b = a + 1;
      if (a < 0 || b >= road.n) continue;
      const ax = road.xs[a], az = road.zs[a], sx = road.xs[b] - ax, sz = road.zs[b] - az, len2 = sx * sx + sz * sz;
      const t = clamp(((x - ax) * sx + (z - az) * sz) / len2, 0, 1);
      const px = ax + sx * t - x, pz = az + sz * t - z, d2 = px * px + pz * pz;
      if (d2 < bd) {
        bd = d2;
        const len = Math.sqrt(len2), dx = sx / len, dz = sz / len;
        const ya = road.ys[a] ?? road.raw[a], yb = road.ys[b] ?? road.raw[b];
        out.y = ya + (yb - ya) * t; out.s = (a + t) * STEP; out.i = a; out.t = t; out.dx = dx; out.dz = dz;
        out.lat = (x - ax) * -dz + (z - az) * dx; // + = right of travel direction
      }
    }
    out.d = Math.sqrt(bd);
    return out;
  }
  const _q = Q();
  function heightAt0(x, z, q) { // the ground before the city streets are levelled into it
    const H = baseH(x, z);
    roadQuery(x, z, q);
    if (q.d >= FLAT + BLEND) return H;
    const ry = q.y - 0.22;
    if (q.d <= FLAT) return ry;
    return lerp(ry, H, smooth((q.d - FLAT) / BLEND));
  }
  // ---- one street surface (B3): every lattice street is levelled across (zero cross-slope) and its
  // pavement + sidewalks + a short shoulder follow its centreline profile; where two streets meet, a Coons
  // patch (Px + Pz - node) keeps both centreline profiles exact. Near the boulevard the street is lifted
  // (as before) so it meets the boulevard's deck flush. The terrain mesh, groundAt, the paved quads and
  // everything placed on a street all read the same heightAt / streetSurfaceY.
  const STREET_LIFT = 0.05, SHOULDER = 2.6, SH_BLEND = 9;
  let streetsReady = false;
  const profMemo = new Map(), _pq = Q();
  function profileAt(axis, idx, t) { // centreline height of line (axis, idx) at t (z for an x-line, x for a z-line), 2 m samples
    const f = Math.floor(t / 2), u = t / 2 - f;
    const a = profS(axis, idx, f);
    return u < 1e-9 ? a : a + (profS(axis, idx, f + 1) - a) * u;
  }
  const profKey = (axis, idx, f) => ((f + 2097152) * 16384 + (idx + 8192)) * 2 + axis;
  const profCacheOK = (z) => road.nFinal > 0 && z + 100 < road.zs[road.nFinal - 1]; // only where the road near here is final (both threads grow it lazily)
  function profS(axis, idx, f) {
    const key = profKey(axis, idx, f);
    let v = profMemo.get(key);
    if (v !== undefined) return v;
    const c = idx * CHUNK, t = f * 2, x = axis ? t : c, z = axis ? c : t;
    v = heightAt0(x, z, _pq);
    if (profCacheOK(z)) { if (profMemo.size > 400000) profMemo.clear(); profMemo.set(key, v); }
    return v;
  }
  const seedProf = (axis, idx, t, z, v) => { // a ground sample exactly on a line at an even coordinate is a profile sample
    const f = t / 2;
    if (f !== Math.floor(f) || !profCacheOK(z)) return;
    const key = profKey(axis, idx, f);
    if (!profMemo.has(key)) { if (profMemo.size > 400000) profMemo.clear(); profMemo.set(key, v); }
  };
  // half-width of street edge (kind, i, j), 0 when there is no street (one memo lookup on the hot path)
  const halfMemo = new Map();
  function edgeHalf(kind, i, j) {
    const key = ekey(kind, i, j);
    let v = halfMemo.get(key);
    if (v === undefined) { v = edgeOn(kind, i, j) ? edgeInfo(kind, i, j).half : 0; if (halfMemo.size > 200000) halfMemo.clear(); halfMemo.set(key, v); }
    return v;
  }
  // the half-width of line (axis, idx)'s street at along-coordinate t (or of the next edge within `reach` of a node), 0 if none
  function lineHalfAt(axis, idx, t, reach) {
    const k = Math.floor(t / CHUNK);
    let h = axis ? edgeHalf(1, k, idx) : edgeHalf(0, idx, k);
    if (h) return h;
    const r = t - k * CHUNK;
    if (r < reach && (h = axis ? edgeHalf(1, k - 1, idx) : edgeHalf(0, idx, k - 1))) return h;
    if (CHUNK - r < reach && (h = axis ? edgeHalf(1, k + 1, idx) : edgeHalf(0, idx, k + 1))) return h;
    return 0;
  }
  function heightAt(x, z, q = _q) {
    const H0 = heightAt0(x, z, q);
    q.street = 0;
    if (!streetsReady) return H0;
    const i = Math.round(x / CHUNK), j = Math.round(z / CHUNK), dx = Math.abs(x - i * CHUNK), dz = Math.abs(z - j * CHUNK);
    if (dx === 0) seedProf(0, i, z, z, H0);
    if (dz === 0) seedProf(1, j, x, z, H0);
    let a = 0, b = 0;
    if (dx < 9.4 + SHOULDER + SH_BLEND) {
      let h = lineHalfAt(0, i, z, 16);
      if (h) {
        if (h < 9.4) { // within 22 m of a node a narrower x-edge widens to its neighbour's width (gen.js paveEdge)
          const k = Math.floor(z / CHUNK), r = z - k * CHUNK;
          if (r < 22) h = Math.max(h, edgeHalf(0, i, k - 1));
          if (CHUNK - r < 22) h = Math.max(h, edgeHalf(0, i, k + 1));
        }
        if (dx < h + SHOULDER + SH_BLEND) { a = dx <= h + SHOULDER ? 1 : 1 - smooth((dx - h - SHOULDER) / SH_BLEND); if (dx < h) q.street = 1; }
      }
    }
    if (dz < 9.4 + SHOULDER + SH_BLEND) {
      const h = lineHalfAt(1, j, x, 16);
      if (h && dz < h + SHOULDER + SH_BLEND) { b = dz <= h + SHOULDER ? 1 : 1 - smooth((dz - h - SHOULDER) / SH_BLEND); if (dz < h) q.street = 1; }
    }
    if (a === 0 && b === 0) return H0;
    if (a > 0 && b > 0 && !q.street) { // the paved fillet inside a corner's kerb return (gen.js cityNode, radius 2.6)
      const hx = lineHalfAt(0, i, z, 16), hz = lineHalfAt(1, j, x, 16);
      if (dx < hx + 2.6 && dz < hz + 2.6 && Math.hypot(hx + 2.6 - dx, hz + 2.6 - dz) > 2.65) q.street = 1;
    }
    const d = q.d, lift = d < FLAT + BLEND ? 0.2 * smooth((FLAT + BLEND - d) / BLEND) : 0; // meet the boulevard flush
    let T;
    if (b === 0) T = lerp(H0, profileAt(0, i, z), a);
    else if (a === 0) T = lerp(H0, profileAt(1, j, x), b);
    else {
      const px = profileAt(0, i, z), pz = profileAt(1, j, x), hn = profileAt(0, i, j * CHUNK);
      T = (1 - a) * (1 - b) * H0 + a * (1 - b) * px + (1 - a) * b * pz + a * b * (px + pz - hn);
    }
    return T + lift * Math.max(a, b);
  }
  const _ssq = Q();
  // the paved surface of a city street (or the legacy back streets): a bridge deck, else the levelled ground + 5 cm
  function streetSurfaceY(x, z) {
    const b = bridgeAt(x, z);
    if (b !== null) return b + 0.02;
    return heightAt(x, z, _ssq) + STREET_LIFT;
  }
  const intersectionDist = (s) => xingNear(s).d;
  // the boulevard's sidewalk is cut where a cross street meets it (x, z: the point on the sidewalk)
  function xingCut(s, x, z) {
    const xn = xingNear(s);
    const j = road.xj[xn.m];
    if (j !== -1 && inBox(x, z)) { // in the city: cut exactly where the (possibly angled) cross street's pavement is
      if (xn.d > 60 || Math.abs(z - j * CHUNK) > edgeInfo(1, Math.floor(x / CHUNK), j).half + 0.3) return false;
    } else if (xn.d > xingHalf(xn.m) + 0.3) return false;
    return j === -1 || !inBox(x, z) || edgeOn(1, Math.floor(x / CHUNK), j) > 0 || edgeOn(1, Math.floor(x / CHUNK) - 1, j) > 0 || edgeOn(1, Math.floor(x / CHUNK) + 1, j) > 0;
  }
  // Is there a sidewalk + buildings on this side (+1 right / -1 left) of the road here?
  function citySide(z, side) {
    if (z >= CITY.Z0 && z < CITY.Z1) return districtAt2(roadXAtZ(z) - side * 12, z) !== 'water';
    const d = districtAtLegacy(z);
    return d !== 'causeway' && d !== 'coast';
  }
  function buildingSide(z, side) {
    if (!citySide(z, side)) return false;
    if (z >= CITY.Z0 && z < CITY.Z1) {
      const x = roadXAtZ(z) - side * 25, d2 = districtAt2(x, z);
      return d2 !== 'park' && d2 !== 'water' && d2 !== 'hills' && !(side === OCEAN_LAT && (x - roadXAtZ(z)) * OCEAN_SIDE > coastDist(z) - 70);
    }
    const d = districtAt(z);
    if (d === 'park') return CHI ? side !== OCEAN_LAT : side === OCEAN_LAT; // Grant Park by the lake / Central Park inland
    return !((d === 'deco' || d === 'beach') && side === OCEAN_LAT); // beachfront districts have a promenade on the ocean side
  }
  const _gq = Q();
  function groundAt(x, z) { // the drivable surface
    const h = heightAt(x, z, _gq);
    const d = _gq.d;
    if (d < ROAD_HALF) return _gq.y + 0.03;
    if (d < ROAD_EDGE + SIDEWALK && citySide(z, Math.sign(_gq.lat)) && !xingCut(_gq.s, x, z)) {
      return d < ROAD_EDGE ? _gq.y + 0.03 : _gq.y + 0.17;
    }
    if (d < ROAD_EDGE) return lerp(_gq.y + 0.03, _gq.y - 0.12, (d - ROAD_HALF) / (ROAD_EDGE - ROAD_HALF));
    const b = bridgeAt(x, z);
    if (b !== null) return b + 0.03;
    if (_gq.street) return h + STREET_LIFT; // on a street's carriageway: exactly the paved surface
    return Math.max(h, WATER - 0.6);
  }
  function roadPoint(s, lat = 0) {
    const f = clamp(s / STEP, 0, road.nFinal - 2), i = Math.floor(f), t = f - i;
    const x = lerp(road.xs[i], road.xs[i + 1], t), z = lerp(road.zs[i], road.zs[i + 1], t);
    const dx = road.xs[i + 1] - road.xs[i], dz = road.zs[i + 1] - road.zs[i], l = Math.hypot(dx, dz) || 1;
    return { x: x + (-dz / l) * lat, z: z + (dx / l) * lat, y: lerp(road.ys[i], road.ys[i + 1], t), h: Math.atan2(dx, dz) };
  }

  // ---- landmarks: placed once per cycle along the drive, nudged forward off bridges and open coast.
  // side 'sea' = the water side of the road, 'land' = the other; lat = metres from the centreline
  // (or 'shore' = out at the waterline); r = how much of the city is cleared around it.
  const LANDMARKS = {
    ca: [['usbank', 420, 'land', 48, 36], ['disney', 760, 'sea', 46, 36], ['capitol', 1100, 'land', 34, 22], ['griffith', 1500, 'land', 430, 70],
      ['theme', 1850, 'sea', 52, 38], ['hollywood', 2150, 'land', 640, 140], ['pier', 2450, 'sea', 'shore', 0]],
    sf: [['freedom', 380, 'land', 34, 26], ['atlantis', 700, 'sea', 42, 30], ['panorama', 1000, 'land', 42, 30], ['miamitower', 1350, 'land', 46, 32],
      ['colony', 1700, 'land', 21, 14], ['lifeguard', 2000, 'sea', 'shore', 0]],
    chi: [['willis', 450, 'land', 54, 44], ['bean', 800, 'land', 42, 32], ['buckingham', 1150, 'sea', 52, 38], ['hancock', 1500, 'land', 48, 38],
      ['marina', 1850, 'land', 46, 36], ['wrigley', 2150, 'sea', 38, 28], ['navypier', 2500, 'sea', 'shore', 0]],
    ny: [['esb', 500, 'land', 52, 42], ['flatiron', 850, 'sea', 34, 26], ['timessq', 1200, 'land', 34, 26], ['timessq2', 1200, 'sea', 34, 26],
      ['chrysler', 1550, 'land', 46, 36], ['wtc', 1950, 'sea', 60, 46], ['liberty', 2300, 'sea', 'shore', 0]],
  }[region] || [];
  const LM_PERIOD = 9000, LM_CYCLES = 3;
  // cycle 0 overrides for the 2x box (docs/CITY_PLAN.md §3): [s0, side, lat, r]; later cycles keep the table above
  const LM_C0 = { ca: { griffith: [7000, 'land', 1600, 70], hollywood: [7600, 'land', 2100, 140] }, chi: { wrigley: [7250, 'land', 900, 28] } }[region] || {};
  let lmList = null;
  function landmarks() {
    if (lmList) return lmList;
    lmList = [];
    const okDist = (d) => d !== 'causeway' && d !== 'coast';
    let sExit = 0; // where the boulevard leaves the city box (+ its fade)
    while (roadPoint(sExit).z < CITY.Z1 + CITY.FADE) { sExit += 100; ensureRoadIndex(Math.ceil((sExit + 400) / STEP)); }
    for (let c = 0; c < LM_CYCLES; c++) {
      let shift = 0, prevS = -1e9, moved = false;
      for (const row of LANDMARKS) {
        const [id, s0, sideK, latK, r] = c === 0 && LM_C0[row[0]] ? [row[0], ...LM_C0[row[0]]] : row;
        let s = (c === 0 && LM_C0[id] ? s0 : s0 + c * LM_PERIOD + shift), tries = 0;
        ensureRoadIndex(Math.ceil((s + 400) / STEP));
        // later cycles never stand inside the city box (its own cycle-0 landmarks are there): they queue up just past
        // it, 350 m apart, without shifting the rest of the cycle (cycle 2 and the legacy road stay where they were)
        if (c > 0 && (s < sExit || moved)) { s = Math.max(s, sExit, prevS + 350); moved = true; ensureRoadIndex(Math.ceil((s + 400) / STEP)); }
        while (!okDist(districtAt(roadPoint(s).z)) && tries++ < 60) { s += 150; if (!(c === 0 && LM_C0[id])) shift += 150; ensureRoadIndex(Math.ceil((s + 400) / STEP)); }
        if (tries > 60 || moved && s > (c + 1) * LM_PERIOD) continue; // a queued landmark never runs into the next cycle
        const side = sideK === 'sea' ? OCEAN_LAT : -OCEAN_LAT;
        const p0 = roadPoint(s);
        const lat = latK === 'shore' ? coastDist(p0.z) + (id === 'liberty' ? 420 : id === 'lifeguard' ? -28 : 25) : latK;
        const p = roadPoint(s, side * lat);
        lmList.push({ id, s, side, lat, r, x: p.x, z: p.z, h: p.h, y: p0.y, c });
        prevS = s;
      }
    }
    return lmList;
  }
  // hills raised under the Hollywood sign and Griffith Observatory (LA only)
  let hillList = null;
  function hillAt(x, z) {
    if (!CA || !lmList) return 0;
    if (lmReady && !hillList) hillList = lmList.filter((L) => L.id === 'hollywood' || L.id === 'griffith');
    let h = 0;
    for (const L of hillList || lmList) {
      if (L.id !== 'hollywood' && L.id !== 'griffith') continue;
      if (Math.abs(x - L.x) > 330 || Math.abs(z - L.z) > 330) continue;
      const R = L.id === 'hollywood' ? 330 : 230, top = L.id === 'hollywood' ? 120 : 62;
      const d = Math.hypot(x - L.x, z - L.z);
      if (d < R) h = Math.max(h, 9 + top * smooth(1 - d / R) * (0.92 + 0.08 * noise(x / 60, z / 60)));
    }
    return h;
  }
  function landmarkNear(x, z, pad = 0) { // the landmark whose cleared ground contains (x, z), if any
    const L = landmarks();
    for (let i = 0; i < L.length; i++) { const l = L[i]; if (l.r > 0 && Math.abs(x - l.x) < l.r + pad && Math.abs(z - l.z) < l.r + pad) return l; }
    return null;
  }

  // =====================================================================================
  // The open city: a 6.4 km x 5.44 km box laid out in the road-relative frame
  // (L = metres inland of the road centreline, z = metres along the drive). Streets run on the
  // world-axis 64 m lattice; districts, water and parks are analytic features in (L, z).
  // Everything here is pure in (seed, region, args) and shared by both threads.
  // =====================================================================================
  // (declared above landmarks(): CHUNK, GRID, SX, SZ, crng, cityL, inBox, cityK, zBoxK, lmReady)
  const pmod = (a, n) => ((a % n) + n) % n;
  function hash2(a, b, c = 0) {
    let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ seed;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  const toX = (L, z) => roadXAtZ(z) - OCEAN_SIDE * L;

  // ---- districts, cores, water (design-2 §2.2) ----
  let cores = [], zones = [], waters = [], islands = [], seaName = '';
  {
    const jz = () => (crng() - 0.5) * 300, jl = () => (crng() - 0.5) * 200;
    const Z0 = CITY.Z0, Z1 = CITY.Z1, BIG = 1e6;
    // jitter for the districts added with the 2x box (docs/CITY_PLAN.md §3): hashed, never crng(), so the
    // original districts and phaseX keep their random draws
    const hz = (k) => (hash2(k, 11, 0xC17) - 0.5) * 300, hl = (k) => (hash2(k, 13, 0xC17) - 0.5) * 200;
    // core: [name, L, z, r, peak, zmax]; zone: {name, kind, flav, rect:[L0,L1,z0,z1] | disc:[L,z,r]}
    // water: {name, type:'l'|'z'|'d', ...geometry, bed, rule:'x'|'z'|'z2'|'mod'|'artx'|'artz'|'none', label}
    if (CA) {
      seaName = 'Pacific Ocean';
      const a = jz(), b = jl();
      cores = [['Downtown LA', 3000 + b, 1700 + a, 700, 1.0], ['Century City', 900 + jl(), 600 + jz(), 320, 0.65], ['Ocean Front', 150, 420 + jz() / 3, 260, 0.75],
        ['Wilshire Center', 2200 + hl(1), 3400 + hz(1) / 2, 380, 0.6], ['Santa Monica', 220, 7400 + hz(2) / 2, 360, 0.7], ['Burbank', 4900 + hl(3), 7800 + hz(3) / 2, 420, 0.55]];
      const ch = 3700 + jl() * 0.5;
      zones = [
        { name: 'Port of LA', kind: 'industrial', rect: [-BIG, 1200, -BIG, -80] },
        { name: 'MacArthur Park', kind: 'park', disc: [2400 + b, 1300 + a, 110] },
        { name: 'Exposition Park', kind: 'park', rect: [2700 + b, 3000 + b, 900 + a, 1100 + a] },
        { name: 'Koreatown', kind: 'mid', rect: [1500, 2600, 2300 + jz() / 2, 3100] },
        { name: 'Arts District', kind: 'industrial', flav: 'loft', rect: [ch - 200, ch + 600, 2500 + jz(), 5200] },
        { name: 'Hollywood', kind: 'mid', rect: [1200, 2600, 5000, 6000] },
        { name: 'Griffith Park', kind: 'park', rect: [1300, 2700, 6300, 7600] },
        { name: 'Silver Lake', kind: 'mid', rect: [2700, ch - 60, 4600, 5800] },
        { name: 'Burbank Studios', kind: 'industrial', flav: 'loft', rect: [4300, 5600, 8200, 9500] },
        { name: 'Sun Valley Yards', kind: 'industrial', rect: [5600, BIG, 6800, BIG] },
        { name: 'Venice', kind: 'beach', rect: [-BIG, 350, -BIG, 5600] },
        { name: 'Santa Monica Beach', kind: 'beach', rect: [-BIG, 350, 5600, BIG] },
        { name: 'Brentwood', kind: 'resid', rect: [350, 1200, 6000, BIG] },
        { name: 'East LA', kind: 'resid', rect: [ch + 600, BIG, -BIG, 2600] },
        { name: 'Glendale', kind: 'resid', rect: [ch + 600, BIG, 2600, BIG] },
      ];
      waters = [{ name: 'LA River', type: 'l', Lc: ch, half: 18, z0: Z0 + 60, z1: Z1 - 60, bed: 5, rule: 'artz', channel: true },
        { name: 'Echo Park Lake', type: 'd', L: 2500, z: 2350, r: 70, bed: -2.5, rule: 'none' },
        { name: 'Silver Lake Reservoir', type: 'd', L: 3100, z: 5200, r: 130, bed: -2.5, rule: 'none' }];
    } else if (MIA) {
      seaName = 'Atlantic Ocean';
      const bay = 1350 + jl() * 0.5, bh = 380, rz = 1400 + jz() / 2;
      cores = [['Brickell', 2100 + jl() / 2, 1050 + jz() / 2, 400, 0.85], ['Downtown Miami', 2200 + jl() / 2, 1800 + jz() / 2, 650, 1.0], ['Collins Condos', 150, 1000 + jz(), 450, 0.7],
        ['Edgewater', bay + bh + 320, 3200 + hz(1) / 2, 320, 0.7], ['Mid-Beach', 150, 4600 + hz(2) / 2, 420, 0.65], ['Sunny Isles', 150, 8300 + hz(3) / 2, 420, 0.85], ['Aventura', bay + bh + 370, 8000 + hz(4) / 2, 380, 0.75]];
      zones = [
        { name: 'Bayfront Park', kind: 'park', rect: [bay + bh + 10, bay + bh + 110, 1500 + jz() / 3, 2100] },
        { name: 'Little Havana', kind: 'mid', flav: 'havana', rect: [2700, 3700, 600 + jz() / 3, rz - 40] },
        { name: 'Wynwood', kind: 'industrial', flav: 'loft', rect: [2300, 3000, 2700 + jz() / 2, 3600] },
        { name: 'Design District', kind: 'mid', rect: [2300, 3200, 3800, 4700] },
        { name: 'Morningside Park', kind: 'park', rect: [bay + bh + 10, bay + bh + 220, 5800, 6300] },
        { name: 'Little Haiti', kind: 'mid', flav: 'havana', rect: [3000, 3900, 4800, 5900] },
        { name: 'Oleta River Park', kind: 'park', rect: [bay + bh + 10, bay + bh + 560, 8900, 9500] },
        { name: 'Haulover Park', kind: 'park', rect: [60, 400, 7000, 7600] },
        { name: 'Doral', kind: 'industrial', rect: [5400, BIG, -BIG, 4200] },
        { name: 'South Beach', kind: 'beach', flav: 'deco', rect: [-BIG, 450, -BIG, 4000] },
        { name: 'North Beach', kind: 'beach', flav: 'deco', rect: [-BIG, 450, 4000, BIG] },
        { name: 'Miami Beach', kind: 'resid', rect: [450, bay, -BIG, BIG] },
        { name: 'Coral Gables', kind: 'resid', rect: [3700, BIG, -BIG, BIG] },
      ];
      waters = [
        { name: 'Biscayne Bay', type: 'l', Lc: bay, half: bh, z0: Z0 + 200, z1: Z1 - 200, bed: -3.5, rule: 'mod' },
        { name: 'Miami River', type: 'z', zc: rz, half: 22, L0: bay + bh - 20, L1: 5000, bed: -3.5, rule: 'artx' },
        { name: 'Little River', type: 'z', zc: 5300, half: 14, L0: bay + bh - 20, L1: 3900, bed: -3.5, rule: 'artx' },
      ];
      for (let j = Math.ceil((Z0 + 300) / 64); j * 64 < Z1 - 300; j++) if (pmod(j, 12) === 4) islands.push([bay, j * 64, 110]);
    } else if (CHI) {
      seaName = 'Lake Michigan';
      const rz = 1960 + jz() / 3, br = 1500 + jl() / 2;
      cores = [['The Loop', 800, 1250 + jz() / 3, 600, 1.0, rz], ['Streeterville', 300, 2300 + jz() / 3, 350, 0.8],
        ['South Loop', 500, -100 + hz(1) / 3, 330, 0.6], ['Uptown', 280, 8300 + hz(2) / 2, 320, 0.55]];
      zones = [
        { name: 'Grant Park', kind: 'park', rect: [12, 300, 500, rz - 30] },
        { name: 'Lincoln Park', kind: 'park', rect: [12, 400, 3700 + jz() / 2, 6300] },
        { name: 'Montrose Harbor', kind: 'park', rect: [12, 380, 7500, 8000] },
        { name: 'River North', kind: 'mid', rect: [300, br - 20, rz + 30, 2900] },
        { name: 'West Loop', kind: 'mid', flav: 'loft', rect: [br + 30, 2400, 700, 2400] },
        { name: 'Goose Island', kind: 'industrial', rect: [br + 30, br + 300, 2600, 3400] },
        { name: 'Pilsen', kind: 'mid', flav: 'loft', rect: [br + 30, 2400, -BIG, 700] },
        { name: 'Lakeview', kind: 'mid', rect: [400, br - 50, 6300, 7500] },
        { name: 'Logan Square', kind: 'resid', flav: 'bungalow', rect: [br + 30, 2400, 4200, 6300] },
        { name: 'Humboldt Park', kind: 'park', rect: [3300, 3900, 3000, 3700] },
        { name: 'Andersonville', kind: 'resid', flav: 'bungalow', rect: [400, 2400, 8600, BIG] },
        { name: 'Bungalow Belt', kind: 'resid', flav: 'bungalow', rect: [2400, BIG, -BIG, BIG] },
      ];
      waters = [
        { name: 'Chicago River', type: 'z', zc: rz, half: 28, L0: 45, L1: br, bed: -3.5, rule: 'x' },
        { name: 'North Branch', type: 'l', Lc: br, half: 25, z0: rz, z1: Z1 - 100, bed: -3.5, rule: 'z2' },
        { name: 'South Branch', type: 'l', Lc: br, half: 25, z0: Z0 + 100, z1: rz, bed: -3.5, rule: 'z2' },
        { name: 'Humboldt Lagoon', type: 'd', L: 3600, z: 3420, r: 70, bed: -2.5, rule: 'none' },
      ];
    } else if (NY) {
      seaName = 'Hudson River';
      const er = 3150 + jl() * 0.4, cp = jz() / 2;
      cores = [['Midtown', 1100, 1000 + jz() / 2, 650, 1.0], ['Financial District', 700, 2050 + jz() / 3, 420, 0.95], ['Downtown Brooklyn', 3600 + jl() / 3, 2000 + jz() / 2, 300, 0.6],
        ['Upper East Side', 2000, 4700 + hz(1) / 3, 400, 0.6], ['Harlem 125th', 1200, 6400 + hz(2) / 3, 260, 0.45], ['Long Island City', er + 550, 6000 + hz(3) / 2, 380, 0.75]];
      zones = [
        { name: 'Central Park', kind: 'park', rect: [600, 1500, 2600 + cp, 4200 + cp] },
        { name: "Hell's Kitchen", kind: 'mid', rect: [0, 600, 1300, 2600] },
        { name: 'Upper West Side', kind: 'mid', flav: 'brown', rect: [0, 600, 4300 + cp, 6000] },
        { name: 'Fort Tryon Park', kind: 'park', rect: [0, 350, 8600, 9300] },
        { name: "Randall's Island", kind: 'park', rect: [er - 450, er - 160, 7000, 7700] },
        { name: 'Harlem', kind: 'resid', flav: 'brown', rect: [0, er - 150, 6000, 8000] },
        { name: 'Washington Heights', kind: 'resid', flav: 'brown', rect: [0, er - 150, 8000, BIG] },
        { name: 'Prospect Park', kind: 'park', rect: [er + 1250, er + 2150, 600, 1900] },
        { name: 'Williamsburg', kind: 'industrial', flav: 'loft', rect: [er + 300, er + 1350, 4400, 5600] },
        { name: 'Greenpoint', kind: 'resid', flav: 'brown', rect: [er + 300, er + 1850, 6100, 7000] },
        { name: 'Bushwick', kind: 'industrial', flav: 'loft', rect: [er + 2150, BIG, 3000, 5000] },
        { name: 'Queens', kind: 'resid', rect: [er, BIG, 7000, BIG] },
        { name: 'Navy Yard', kind: 'industrial', rect: [er + 150, er + 300, -BIG, BIG] },
        { name: 'East Side Docks', kind: 'industrial', rect: [er - 300, er - 150, -BIG, BIG] },
        { name: 'Brooklyn', kind: 'resid', flav: 'brown', rect: [er, BIG, -BIG, BIG] },
        { name: 'Manhattan', kind: 'resid', flav: 'brown', rect: [-BIG, er, -BIG, BIG] },
      ];
      waters = [
        { name: 'East River', type: 'l', Lc: er, half: 150, z0: Z0 + 100, z1: Z1 - 100, bed: -3.5, rule: 'mod' },
        { name: 'The Reservoir', type: 'd', L: 1050, z: 3300 + cp, r: 120, bed: -2.5, rule: 'none' },
        { name: 'Harlem River', type: 'z', zc: 7800, half: 60, L0: 1600, L1: er, bed: -3.5, rule: 'x' },
        { name: 'Prospect Park Lake', type: 'd', L: er + 1700, z: 900, r: 110, bed: -2.5, rule: 'none' },
        { name: 'Newtown Creek', type: 'z', zc: 5650, half: 25, L0: er + 150, L1: er + 1650, bed: -3.5, rule: 'x' },
      ];
    }
  }
  // signed distance (m) from (L, z) to the nearest water body (negative inside); sets _wf
  let _wf = null;
  function waterDL(L, z) {
    let best = 1e9; _wf = null;
    for (let k = 0; k < waters.length; k++) {
      const f = waters[k]; let d;
      if (f.type === 'l') { const dz = z < f.z0 ? f.z0 - z : z > f.z1 ? z - f.z1 : 0; d = (dz ? Math.hypot(L - f.Lc, dz) : Math.abs(L - f.Lc)) - f.half; }
      else if (f.type === 'z') { const dl = L < f.L0 ? f.L0 - L : L > f.L1 ? L - f.L1 : 0; d = (dl ? Math.hypot(z - f.zc, dl) : Math.abs(z - f.zc)) - f.half; }
      else d = Math.hypot(L - f.L, z - f.z) - f.r;
      if (d < best) { best = d; _wf = f; }
    }
    for (let k = 0; k < islands.length; k++) { const s = islands[k][2] - Math.hypot(L - islands[k][0], z - islands[k][1]); if (s > best) best = s; }
    return best;
  }
  const waterD = (x, z) => (z < CITY.Z0 - 50 || z > CITY.Z1 + 50 ? 1e9 : waterDL(cityL(x, z), z));
  function skylineL(L, z) {
    let s = 0;
    for (let k = 0; k < cores.length; k++) {
      const c = cores[k]; if (c[5] !== undefined && z > c[5]) continue;
      const dl = (L - c[1]) / c[3], dz = (z - c[2]) / c[3], v = c[4] * Math.exp(-(dl * dl + dz * dz));
      if (v > s) s = v;
    }
    return clamp(s + 0.08 * noise(L / 300 + 11.7, z / 300 - 4.4), 0, 1);
  }
  const skyline = (x, z) => skylineL(cityL(x, z), z);
  function zoneAt(L, z) {
    for (let k = 0; k < zones.length; k++) {
      const zn = zones[k];
      if (zn.rect) { const r = zn.rect; if (L >= r[0] && L < r[1] && z >= r[2] && z < r[3]) return zn; }
      else { const d = zn.disc; if (Math.hypot(L - d[0], z - d[1]) < d[2]) return zn; }
    }
    return null;
  }
  const FALLBACK_ZONES = { resid: 1, beach: 0 }; // zones whose kind only applies when no core says otherwise
  function hillsAt(x, z) {
    if (!CA || !lmReady) return false;
    for (const l of lmList) {
      if (l.id !== 'hollywood' && l.id !== 'griffith' || l.c > 0) continue;
      const R = (l.id === 'hollywood' ? 330 : 230) + 150;
      if (Math.abs(x - l.x) < R && Math.abs(z - l.z) < R && Math.hypot(x - l.x, z - l.z) < R) return true;
    }
    return false;
  }
  const LEG2 = { downtown: 'core', resid: 'resid', deco: 'beach', beach: 'beach', park: 'park', coast: 'rural' };
  function districtAt2(x, z) {
    if (!inBox(x, z)) {
      const d = districtAtLegacy(z);
      if (d === 'causeway') return waterAt(x, z) ? 'water' : 'rural';
      if ((x - roadXAtZ(z)) * OCEAN_SIDE > coastDist(z)) return 'water';
      return LEG2[d] || 'resid';
    }
    const L = cityL(x, z), u = -L, c = coastDist(z);
    if (u > c) return 'water';
    if (u > c - 70) return 'beach';
    if (waterDL(L, z) < 0) return 'water';
    if (hillsAt(x, z)) return 'hills';
    const zn = zoneAt(L, z);
    if (zn && !(zn.kind in FALLBACK_ZONES)) return zn.kind;
    const sk = skylineL(L, z);
    if (sk > 0.55) return 'core';
    if (sk > 0.25) return 'mid';
    if (zn) return zn.kind;
    return noise(x / 700 + 3.7, z / 700 - 8.2) > 0.55 ? 'mid' : 'resid';
  }
  function flavourAt(x, z) {
    if (!inBox(x, z)) return null;
    const zn = zoneAt(cityL(x, z), z);
    if (zn && zn.flav) return zn.flav;
    if (MIA && cityL(x, z) < 450) return 'deco';
    return null;
  }
  function districtName(x, z) {
    if (!inBox(x, z)) return null;
    const L = cityL(x, z);
    if (-L > coastDist(z)) return seaName;
    if (waterDL(L, z) < 0 && _wf) return _wf.name;
    for (const c of cores) if (Math.hypot(L - c[1], z - c[2]) < c[3] * 0.8 && (c[5] === undefined || z <= c[5])) return c[0];
    const zn = zoneAt(L, z);
    return zn ? zn.name : null;
  }
  let _labels = null;
  function districtLabels() {
    if (_labels) return _labels;
    const out = [], at = (L, z) => [toX(L, z), z];
    for (const c of cores) { const [x, z] = at(c[1], c[2]); out.push({ name: c[0], kind: 'core', x, z, r: c[3] }); }
    for (const zn of zones) {
      let L, z, r;
      if (zn.disc) [L, z, r] = zn.disc;
      else {
        const q = zn.rect, l0 = Math.max(q[0], -200), l1 = Math.min(q[1], CITY.LAND), z0 = Math.max(q[2], CITY.Z0), z1 = Math.min(q[3], CITY.Z1);
        L = (l0 + l1) / 2; z = (z0 + z1) / 2; r = Math.max(60, Math.min(l1 - l0, z1 - z0) / 2);
      }
      const [x, zz] = at(L, z); out.push({ name: zn.name, kind: zn.kind, x, z: zz, r });
    }
    for (const f of waters) {
      let L, z, r;
      if (f.type === 'l') { L = f.Lc; z = (f.z0 + f.z1) / 2; r = f.half; } else if (f.type === 'z') { L = (f.L0 + f.L1) / 2; z = f.zc; r = f.half; } else { L = f.L; z = f.z; r = f.r; }
      const [x, zz] = at(L, z); out.push({ name: f.name, kind: 'water', x, z: zz, r });
    }
    { const z = (CITY.Z0 + CITY.Z1) / 2, [x, zz] = at(-1200, z); out.push({ name: seaName, kind: 'water', x, z: zz, r: 1000 }); }
    return (_labels = out.slice(0, 40));
  }
  function waterAt(x, z) {
    const u = (x - roadXAtZ(z)) * OCEAN_SIDE;
    if (u > coastDist(z)) return true;
    if (inBox(x, z)) return waterDL(-u, z) < 0;
    return causewayK(z) > 0.4 && baseH(x, z) < 0;
  }

  // ---- the street lattice (design-2 §2.4) ----
  const phaseX = (crng() * GRID.AX) | 0;
  // in-box profiles (docs/CITY_PLAN.md §1.3): 3.3-3.4 m lanes, 2.6 m parking strips
  const ART = Object.freeze({ street: true, art: true, half: 10.0, lanes: [2.25, 5.55], parking: 8.7, median: 0.6 });
  const LOC4 = Object.freeze({ street: true, art: false, half: 6.8, lanes: [1.7, 5.1], parking: 0, median: 0 });
  const LOC2 = Object.freeze({ street: true, art: false, half: 5.6, lanes: [K.LANE], parking: 4.3, median: 0 });
  // the legacy back streets outside the box keep their 5.2 m half; lanes now sit inside it
  const LEG4 = Object.freeze({ street: true, art: false, half: K.GRID_HALF, lanes: [1.3, 3.9], parking: 0, median: 0 });
  const NOLINE = Object.freeze({ street: false, art: false, half: 0, lanes: [], parking: 0, median: 0 });
  const LOC2P = CA ? 0.6 : MIA ? 0.5 : CHI ? 0.55 : 1;
  function lineInfo(axis, idx) {
    const S = axis ? SZ : SX, c = idx * CHUNK;
    if (pmod(c, S) !== 0) return NOLINE;
    const k = c / S;
    if (axis ? (idx === 0 || pmod(k, GRID.AZ) === 0) : pmod(k + phaseX, GRID.AX) === 0) return ART;
    if (NY) return axis ? LOC2 : ART;
    return hash2(axis, idx, 77) < LOC2P ? LOC2 : LOC4;
  }
  const rowOf = (info) => info.half + K.WALK;
  // bridge lines per water feature
  function bridgeLine(f, axis, idx) {
    const info = lineInfo(axis, idx);
    if (!info.street) return false;
    switch (f.rule) {
      case 'x': return axis === 0;
      case 'z': return axis === 1;
      case 'z2': return axis === 1 && pmod(idx, 2) === 0;
      case 'mod': return axis === 1 && (MIA ? pmod(idx, 12) === 4 : [6, 14, 22].includes(pmod(idx, 24)));
      case 'artx': return axis === 0 && info.art;
      case 'artz': return axis === 1 && info.art;
      default: return false;
    }
  }
  const WET = 7; // water + its bank
  // bridge spans, enumerated at init: key (axis, idx) -> [{a, b, ya, yb, arch, name}]
  const spanMap = new Map(), spanList = [];
  const lineKey = (axis, idx) => idx * 2 + axis;
  function buildSpans() {
    const b = bounds();
    for (const f of waters) {
      if (f.rule === 'none') continue;
      for (const axis of [0, 1]) {
        const lo = axis ? Math.ceil(CITY.Z0 / CHUNK) : Math.ceil(b.x0 / CHUNK), hi = axis ? Math.floor(CITY.Z1 / CHUNK) : Math.floor(b.x1 / CHUNK);
        for (let idx = lo; idx <= hi; idx++) {
          if (!bridgeLine(f, axis, idx)) continue;
          const c = idx * CHUNK;
          // the stretch of this line near the feature: scan it at 2 m
          let t0, t1;
          if (axis === 1) { // a z-line (constant z) crossing: x range from the feature's L range
            const z = c;
            if (f.type === 'l') { if (z < f.z0 - f.half || z > f.z1 + f.half) continue; const xa = toX(f.Lc - f.half - 40, z), xb = toX(f.Lc + f.half + 40, z); t0 = Math.min(xa, xb); t1 = Math.max(xa, xb); }
            else if (f.type === 'z') { if (Math.abs(z - f.zc) > f.half + WET) continue; const xa = toX(f.L0 - 40, z), xb = toX(f.L1 + 40, z); t0 = Math.min(xa, xb); t1 = Math.max(xa, xb); }
            else continue;
          } else { // an x-line (constant x)
            if (f.type === 'z') { t0 = f.zc - f.half - 40; t1 = f.zc + f.half + 40; }
            else if (f.type === 'l') { t0 = f.z0 - f.half; t1 = f.z1 + f.half; }
            else continue;
          }
          let run = null;
          const flush = () => {
            if (!run) return;
            const len = run[1] - run[0];
            if (len > 8) {
              const P = (t) => (axis ? [t, c] : [c, t]);
              const [xa, za] = P(run[0] - 6), [xb, zb] = P(run[1] + 6);
              const ya = Math.max(baseH(xa, za), WATER + 1.6), yb = Math.max(baseH(xb, zb), WATER + 1.6);
              const sp = { axis, idx, a: run[0], b: run[1], ya, yb, arch: Math.min(NY ? 6 : 2.5, len / 30), name: f.name };
              const k = lineKey(axis, idx);
              (spanMap.get(k) || spanMap.set(k, []).get(k)).push(sp);
              spanList.push(sp);
            }
            run = null;
          };
          for (let t = t0; t <= t1; t += 2) {
            const x = axis ? t : c, z = axis ? c : t;
            const wet = inBox(x, z) && waterDL(cityL(x, z), z) < WET && _wf === f;
            if (wet) { if (!run) run = [t, t]; else run[1] = t; } else flush();
          }
          flush();
        }
      }
    }
  }
  function spanAt(axis, idx, t) {
    const arr = spanMap.get(lineKey(axis, idx));
    if (!arr) return null;
    for (let k = 0; k < arr.length; k++) if (t >= arr[k].a - 0.01 && t <= arr[k].b + 0.01) return arr[k];
    return null;
  }
  const spanY = (sp, t) => { const u = clamp((t - sp.a) / (sp.b - sp.a), 0, 1); return lerp(sp.ya, sp.yb, u) + sp.arch * Math.sin(Math.PI * u); };

  const _sq = Q();
  function legacyStreetPt(x, z) {
    const d = districtAtLegacy(z);
    if (d === 'coast' || d === 'causeway' || baseH(x, z) < 1.0) return false;
    if ((x - roadXAtZ(z)) * OCEAN_SIDE > coastDist(z) - 70) return false;
    roadQuery(x, z, _sq);
    return _sq.d >= 47;
  }
  const edgeMemo = new Map();
  const ekey = (kind, i, j) => ((i + 60000) * 262144 + (j + 60000)) * 2 + kind;
  const bigPark = (cx, cz) => parkAt(cx, cz) === 2;
  function edgeEval(kind, i, j) {
    const x0 = i * CHUNK, z0 = j * CHUNK;
    const xm = kind ? x0 + 32 : x0, zm = kind ? z0 : z0 + 32;
    if (!inBox(xm, zm)) { // the legacy back-street grid outside the city box
      return (kind ? legacyStreetPt(x0 + 4, z0) && legacyStreetPt(x0 + CHUNK - 4, z0) : legacyStreetPt(x0, z0 + 4) && legacyStreetPt(x0, z0 + CHUNK - 4)) ? 1 : 0;
    }
    const info = lineInfo(kind, kind ? j : i);
    if (!info.street) return 0;
    if (!info.art && (kind ? bigPark(i, j - 1) && bigPark(i, j) : bigPark(i - 1, j) && bigPark(i, j))) return 0;
    let bridge = false, hMin = Infinity, hMax = -Infinity;
    for (const t of [1, 16, 32, 48, 63]) {
      const x = kind ? x0 + t : x0, z = kind ? z0 : z0 + t;
      const L = cityL(x, z);
      if (-L > coastDist(z) - 70) return 0;
      if (waterDL(L, z) < WET) {
        if (spanAt(kind, kind ? j : i, kind ? x : z)) { bridge = true; continue; }
        return 0;
      }
      if (hillsAt(x, z)) return 0;
      if (landmarkNear(x, z, 6)) return 0;
      if (Math.abs(L) < 120) {
        roadQuery(x, z, _sq);
        if (kind === 0 ? _sq.d < 47 : _sq.d < 47 && _sq.d > ROAD_EDGE + SIDEWALK && Math.abs(_sq.lat) > 0 && false) return 0;
      }
      const h = baseH(x, z); if (h < hMin) hMin = h; if (h > hMax) hMax = h;
    }
    if (!bridge && hMax - hMin > 8) return 0;
    return bridge ? 2 : 1;
  }
  function edgeOn(kind, i, j) {
    const key = ekey(kind, i, j);
    let v = edgeMemo.get(key);
    if (v === undefined) {
      v = edgeEval(kind, i, j);
      if (edgeMemo.size > 200000) edgeMemo.clear();
      edgeMemo.set(key, v);
    }
    return v;
  }
  function edgeTouchesRoad(kind, i, j) {
    const x0 = i * CHUNK, z0 = j * CHUNK;
    for (const t of [1, 16, 32, 48, 63]) {
      const x = kind ? x0 + t : x0, z = kind ? z0 : z0 + t;
      if (Math.abs(cityL(x, z)) > 60) continue;
      roadQuery(x, z, _sq); if (_sq.d < 20) return true;
    }
    return false;
  }
  // a street's profile is decided per 64 m edge, from the edge's midpoint, so a whole edge shares one width
  // (it used to switch at the box border wherever that fell along the edge)
  const infoMemo = new Map();
  function edgeInfo(kind, i, j) {
    const key = ekey(kind, i, j);
    let v = infoMemo.get(key);
    if (v === undefined) {
      v = inBox(kind ? i * CHUNK + 32 : i * CHUNK, kind ? j * CHUNK : j * CHUNK + 32) ? lineInfo(kind, kind ? j : i) : LEG4;
      if (infoMemo.size > 200000) infoMemo.clear();
      infoMemo.set(key, v);
    }
    return v;
  }
  const infoAt = (axis, idx, x, z) => (axis ? edgeInfo(1, Math.floor(x / CHUNK), idx) : edgeInfo(0, idx, Math.floor(z / CHUNK)));
  function rowHit(x, z, pad = 0) {
    const i = Math.round(x / CHUNK), j = Math.round(z / CHUNK);
    const dx = Math.abs(x - i * CHUNK), dz = Math.abs(z - j * CHUNK);
    if (dx < 12 + pad) {
      const inf = infoAt(0, i, x, z);
      if ((inf.street || !inBox(x, z)) && dx < rowOf(inf) + pad && edgeOn(0, i, Math.floor(z / CHUNK))) return true;
    }
    if (dz < 12 + pad) {
      const inf = infoAt(1, j, x, z);
      if (dz < rowOf(inf) + pad && edgeOn(1, Math.floor(x / CHUNK), j)) return true;
    }
    return false;
  }
  function bridgeAt(x, z) {
    if (z < CITY.Z0 || z >= CITY.Z1) return null;
    const L = cityL(x, z);
    if (L > CITY.LAND || waterDL(L, z) > WET + 2) return null;
    const j = Math.round(z / CHUNK), i = Math.round(x / CHUNK);
    const iz = lineInfo(1, j);
    if (iz.street && Math.abs(z - j * CHUNK) < iz.half + 0.4) {
      const sp = spanAt(1, j, x);
      if (sp && edgeOn(1, Math.floor(x / CHUNK), j) === 2) return spanY(sp, x);
    }
    const ix = lineInfo(0, i);
    if (ix.street && Math.abs(x - i * CHUNK) < ix.half + 0.4) {
      const sp = spanAt(0, i, z);
      if (sp && edgeOn(0, i, Math.floor(z / CHUNK)) === 2) return spanY(sp, z);
    }
    return null;
  }
  const bridges = () => spanList.map((sp) => (sp.axis ? { x0: sp.a, z0: sp.idx * CHUNK, x1: sp.b, z1: sp.idx * CHUNK, name: sp.name } : { x0: sp.idx * CHUNK, z0: sp.a, x1: sp.idx * CHUNK, z1: sp.b, name: sp.name }));
  const pavedAt = (x, z) => rowHit(x, z, 0) || bridgeAt(x, z) !== null;
  function parkAt(cx, cz) {
    const xc = (cx + 0.5) * CHUNK, zc = (cz + 0.5) * CHUNK;
    if (!inBox(xc, zc)) { // legacy rule
      const d = districtAtLegacy(zc);
      if (d === 'coast' || d === 'causeway') return 0;
      if (d === 'park' && ((xc - roadXAtZ(zc)) * OCEAN_SIDE > 0) === CHI) return 2;
      return noise(cx * 0.37 + 9.1, cz * 0.41 - 3.3) > 0.42 || ((d === 'deco' || d === 'beach') && noise(cx * 0.5, cz * 0.5) > 0.3) ? 1 : 0;
    }
    const L = cityL(xc, zc), zn = zoneAt(L, zc);
    if (zn && zn.kind === 'park') return waterDL(L, zc) < 0 ? 0 : 2;
    const d = districtAt2(xc, zc);
    if (d === 'resid' || d === 'mid') return hash2(cx, cz, 4242) < (d === 'resid' ? 0.06 : 0.04) ? 1 : 0;
    return 0;
  }
  function chunkStreets(cx, cz) {
    const out = [];
    for (const [k, i, j] of [[0, cx, cz], [0, cx + 1, cz], [1, cx, cz], [1, cx, cz + 1], [0, cx, cz - 1], [0, cx + 1, cz - 1], [0, cx, cz + 1], [0, cx + 1, cz + 1], [1, cx - 1, cz], [1, cx + 1, cz], [1, cx - 1, cz + 1], [1, cx + 1, cz + 1]]) {
      const e = edgeOn(k, i, j); if (!e) continue;
      const x0 = i * CHUNK, z0 = j * CHUNK, info = infoAt(k, k ? j : i, k ? x0 + 32 : x0, k ? z0 : z0 + 32);
      out.push({ x0, z0, x1: k ? x0 + CHUNK : x0, z1: k ? z0 : z0 + CHUNK, half: info.half, info, bridge: e === 2, kind: k, i, j });
    }
    return out;
  }
  const snapNode = (x, z) => ({ x: Math.round(x / SX) * SX, z: Math.round(z / SZ) * SZ });
  function nodeHasCross(kind, i, j) { // does a street cross line `kind` at lattice node (i, j)?
    return kind ? (edgeOn(0, i, j) || edgeOn(0, i, j - 1)) : (edgeOn(1, i, j) || edgeOn(1, i - 1, j));
  }
  function gridLeg(x, z, dx, dz) {
    let i = Math.round(x / CHUNK), j = Math.round(z / CHUNK);
    const kind = dx !== 0 ? 1 : 0, sx = Math.sign(dx), sz = Math.sign(dz);
    let n = 0;
    for (; n < 8; n++) {
      const ei = sx < 0 ? i - 1 : i, ej = sz < 0 ? j - 1 : j;
      if (!edgeOn(kind, ei, ej) || edgeTouchesRoad(kind, ei, ej)) break;
      i += sx; j += sz;
      if (nodeHasCross(kind, i, j) || !edgeOn(kind, sx < 0 ? i - 1 : i, sz < 0 ? j - 1 : j)) { n++; break; }
    }
    if (n === 0) return null;
    const x1 = i * CHUNK, z1 = j * CHUNK, info = infoAt(kind, kind ? j : i, (x + x1) / 2, (z + z1) / 2);
    const v0 = (info.art ? 13 : 8) + 3 * hash2(i, j, kind);
    return { x1, z1, len: Math.hypot(x1 - x, z1 - z), art: info.art, lanes: info.lanes, v0 };
  }
  function nearestStreetPoint(x, z) {
    const i0 = Math.floor(x / CHUNK), j0 = Math.floor(z / CHUNK);
    let best = null, bd = Infinity;
    for (let r = 0; r <= 5; r++) {
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
        for (const k of [0, 1]) {
          const i = i0 + a, j = j0 + b;
          if (edgeOn(k, i, j) !== 1) continue;
          const px = k ? clamp(x, i * CHUNK + 8, i * CHUNK + CHUNK - 8) : i * CHUNK, pz = k ? j * CHUNK : clamp(z, j * CHUNK + 8, j * CHUNK + CHUNK - 8);
          const d = Math.hypot(px - x, pz - z);
          if (d < bd) { bd = d; best = { x: px, z: pz, h: k ? Math.PI / 2 : 0 }; }
        }
      }
      if (best && bd < (r + 0.5) * CHUNK) break;
    }
    if (best) best.y = groundAt(best.x, best.z);
    return best;
  }

  // ---- names (design-2 §2.6) ----
  const ord = (n) => { const m = n % 100; return n + (m >= 11 && m <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); };
  const ROAD_NAMES = { ca: 'Pacific Coast Hwy', sf: 'Collins Ave', chi: 'Lake Shore Dr', ny: 'West Side Hwy' };
  const XREF = roadXAtZ(2560), JREF = { ca: 26, sf: 22, chi: 20, ny: -10 }[region] ?? 0;
  const LOCAL_WORDS = {
    ca: ['Cloverfield', 'Centinela', 'Bundy', 'Barrington', 'Sawtelle', 'Overland', 'Robertson', 'Doheny', 'Crescent Heights', 'Gardner', 'Cahuenga', 'Gower', 'Normandie', 'Hoover', 'Alvarado', 'Hill', 'Spring', 'San Pedro', 'Central', 'Hooper', 'Compton', 'Santa Fe', 'Mission', 'Lorena', 'Indiana', 'Rimpau', 'Hauser', 'Orange', 'Sycamore', 'Mansfield', 'Wilton', 'Arlington', 'Gramercy', 'Kenmore', 'Catalina', 'Berendo'],
    sf: ['Palm', 'Hibiscus', 'Coral', 'Mango', 'Banyan', 'Sabal', 'Royal Poinciana', 'Ponce de Leon', 'Granada', 'Alhambra', 'Majorca', 'Sevilla', 'Valencia', 'Cordova', 'Toledo', 'Biltmore', 'Anastasia', 'Malaga', 'Navarre', 'Madeira', 'Catalonia', 'Almeria', 'Minorca', 'Aragon', 'Castile', 'Zamora', 'Salzedo', 'Galiano', 'Segovia', 'Columbus'],
    chi: [],
    ny: [],
  }[region];
  const SUFF = ['Ave', 'St', 'Blvd', 'Pl', 'Dr', 'Way', 'Ct', 'Ter'];
  const localName = (n, axis) => { const a = Math.abs(n), W2 = LOCAL_WORDS.length || 1; return LOCAL_WORDS[a % W2] + ' ' + SUFF[(Math.floor(a / W2) * 2 + axis + (n < 0 ? 5 : 0)) % SUFF.length]; };
  const LISTS = {
    ca: {
      xa: ['Lincoln Blvd', 'Sepulveda Blvd', 'La Cienega Blvd', 'La Brea Ave', 'Western Ave', 'Vermont Ave', 'Figueroa St', 'Alameda St', 'Soto St', 'Atlantic Blvd', 'Garfield Ave', 'Rosemead Blvd', 'San Gabriel Blvd', 'Santa Anita Ave', 'Baldwin Ave', 'Peck Rd', 'Azusa Ave', 'Citrus Ave', 'Grand Ave'],
      za: ['Sunset Blvd', 'Santa Monica Blvd', 'Melrose Ave', 'Beverly Blvd', 'Wilshire Blvd', 'Olympic Blvd', 'Pico Blvd', 'Venice Blvd', 'Washington Blvd', 'Jefferson Blvd', 'Exposition Blvd', 'Martin Luther King Jr Blvd', 'Slauson Ave', 'Florence Ave', 'Manchester Ave', 'Century Blvd', 'Imperial Hwy', 'Rosecrans Ave', 'Hollywood Blvd', 'Franklin Ave'],
    },
    sf: {
      xb: ['Washington Ave', 'Drexel Ave', 'Pennsylvania Ave', 'Euclid Ave', 'Meridian Ave', 'Jefferson Ave', 'Michigan Ave', 'Lenox Ave', 'Alton Rd', 'West Ave', 'Bay Rd', 'Purdy Ave', 'Sunset Dr', 'Prairie Ave', 'Royal Palm Ave', 'Sheridan Ave'],
      xa: ['Biscayne Blvd', 'Miami Ave', 'NW 12th Ave', 'NW 17th Ave', 'NW 22nd Ave', 'NW 27th Ave', 'NW 32nd Ave', 'Le Jeune Rd', 'Douglas Rd', 'Red Rd', 'NW 67th Ave', 'NW 72nd Ave', 'NW 77th Ave', 'NW 82nd Ave'],
      za: ['Flagler St', 'NE 2nd St', 'Calle Ocho', 'NE 14th St', 'Coral Way', 'NE 20th St', 'SW 22nd St', 'NE 36th St', 'Bird Rd', 'NE 54th St', 'Sunset Dr', 'NE 79th St', 'Kendall Dr', 'NE 125th St', 'SW 40th St', 'NE 163rd St'],
    },
    chi: {
      x: ['Michigan Ave', 'Wabash Ave', 'State St', 'Dearborn St', 'Clark St', 'LaSalle St', 'Wells St', 'Franklin St', 'Wacker Dr', 'Canal St', 'Clinton St', 'Jefferson St', 'Desplaines St', 'Halsted St', 'Green St', 'Peoria St', 'Sangamon St', 'Morgan St', 'Carpenter St', 'Aberdeen St', 'May St', 'Racine Ave', 'Throop St', 'Loomis St', 'Laflin St', 'Ashland Ave', 'Paulina St', 'Wood St', 'Wolcott Ave', 'Damen Ave', 'Hoyne Ave', 'Leavitt St', 'Oakley Blvd', 'Claremont Ave', 'Western Ave', 'Campbell Ave', 'Maplewood Ave', 'Rockwell St', 'Talman Ave', 'California Ave', 'Mozart St', 'Fairfield Ave', 'Washtenaw Ave', 'Sacramento Blvd', 'Whipple St', 'Albany Ave', 'Troy St', 'Kedzie Ave', 'Sawyer Ave', 'Spaulding Ave', 'Christiana Ave', 'Homan Ave', 'Trumbull Ave', 'St Louis Ave', 'Drake Ave', 'Central Park Ave', 'Lawndale Ave', 'Ridgeway Ave', 'Hamlin Ave', 'Avers Ave', 'Springfield Ave', 'Harding Ave', 'Pulaski Rd', 'Karlov Ave', 'Kedvale Ave', 'Keeler Ave', 'Tripp Ave', 'Kolin Ave', 'Kostner Ave', 'Kildare Ave', 'Kenton Ave', 'Knox Ave', 'Kilbourn Ave', 'Kenneth Ave', 'Kolmar Ave', 'Kilpatrick Ave', 'Cicero Ave', 'Laramie Ave', 'Leamington Ave', 'Lavergne Ave', 'Lockwood Ave', 'Long Ave', 'Lotus Ave', 'Central Ave', 'Mason Ave', 'Austin Blvd', 'Harlem Ave', 'Oak Park Ave', 'Ridgeland Ave', 'East Ave', 'Elmwood Ave', 'Scoville Ave'],
      zn: ['Washington St', 'Randolph St', 'Lake St', 'Kinzie St', 'Hubbard St', 'Grand Ave', 'Ohio St', 'Ontario St', 'Erie St', 'Huron St', 'Superior St', 'Chicago Ave', 'Pearson St', 'Chestnut St', 'Delaware Pl', 'Walton St', 'Oak St', 'Maple St', 'Elm St', 'Division St', 'Goethe St', 'Schiller St', 'Burton Pl', 'North Ave', 'Eugenie St', 'Wisconsin St', 'Menomonee St', 'Armitage Ave', 'Webster Ave', 'Dickens Ave', 'Belden Ave', 'Fullerton Pkwy', 'Wrightwood Ave', 'Diversey Pkwy', 'George St', 'Wellington Ave', 'Barry Ave', 'Belmont Ave', 'Melrose St', 'Roscoe St', 'School St', 'Addison St', 'Waveland Ave', 'Grace St', 'Byron St', 'Irving Park Rd', 'Montrose Ave', 'Wilson Ave', 'Sunnyside Ave', 'Lawrence Ave', 'Ainslie St', 'Argyle St', 'Foster Ave', 'Balmoral Ave', 'Berwyn Ave', 'Bryn Mawr Ave', 'Hollywood Ave', 'Thorndale Ave', 'Granville Ave', 'Devon Ave', 'Pratt Blvd', 'Touhy Ave', 'Howard St', 'Juneway Ter', 'Rogers Ave', 'Birchwood Ave', 'Jarvis Ave', 'Fargo Ave', 'Estes Ave', 'Greenleaf Ave', 'Lunt Ave', 'Morse Ave'],
      zs: ['Monroe St', 'Adams St', 'Jackson Blvd', 'Van Buren St', 'Congress Pkwy', 'Harrison St', 'Polk St', 'Taylor St', 'Roosevelt Rd'],
    },
    ny: {
      xm: ['12th Ave', '11th Ave', '10th Ave', '9th Ave', '8th Ave', '7th Ave', '6th Ave', '5th Ave', 'Madison Ave', 'Park Ave', 'Lexington Ave', '3rd Ave', '2nd Ave', '1st Ave', 'York Ave', 'East End Ave', 'Avenue A', 'Avenue B', 'Avenue C', 'Avenue D', 'FDR Dr'],
      xb: ['Furman St', 'Columbia St', 'Van Brunt St', 'Hicks St', 'Henry St', 'Clinton St', 'Court St', 'Smith St', 'Hoyt St', 'Bond St', 'Nevins St', 'Kent Ave', 'Wythe Ave', 'Bedford Ave', 'Driggs Ave', 'Union Ave', 'Lorimer St', 'Graham Ave', 'Manhattan Ave', 'Marcy Ave', 'Nostrand Ave', 'Tompkins Ave', 'Throop Ave', 'Bushwick Ave', 'Knickerbocker Ave', 'Wyckoff Ave', 'Irving Ave', 'Cypress Ave', 'Seneca Ave', 'Onderdonk Ave'],
      zb: ['Atlantic Ave', 'Pacific St', 'Dean St', 'Bergen St', 'St Marks Ave', 'Prospect Pl', 'Sterling Pl', 'Park Pl', 'Eastern Pkwy', 'Lincoln Pl', 'President St', 'Union St', 'Carroll St', 'Crown St', 'Montgomery St', 'Fulton St', 'DeKalb Ave', 'Myrtle Ave', 'Flushing Ave', 'Lafayette Ave', 'Greene Ave', 'Gates Ave', 'Putnam Ave', 'Madison St', 'Halsey St', 'Macon St', 'MacDonough St', 'Decatur St', 'Bainbridge St', 'Chauncey St', 'Hancock St', 'Jefferson Ave', 'Monroe St', 'Quincy St', 'Willoughby Ave', 'Hart St', 'Kosciuszko St', 'Pulaski St', 'Vernon Ave', 'Stuyvesant Ave'],
    },
  }[region];
  const inlandN = (idx) => Math.round((XREF - idx * CHUNK) * OCEAN_SIDE / SX);
  function streetName(axis, idx, x, z) {
    if (axis === 'road') return ROAD_NAMES[region] || 'Main Rd';
    const info = lineInfo(axis, idx);
    if (axis === 0) {
      const n = inlandN(idx), zz = z ?? 2560, xx = idx * CHUNK, Lp = cityL(xx, zz);
      if (CA) { if (info.art) { const a = Math.floor(n / GRID.AX); return a >= 0 && a < LISTS.xa.length ? LISTS.xa[a] : (a < 0 ? 'Ocean Ave ' + ord(-a) : ord(a) + ' Blvd'); } return localName(n, 0); }
      if (MIA) {
        const bay = waters[0];
        if (Lp < bay.Lc) return n >= 0 && n < LISTS.xb.length ? LISTS.xb[n] : 'Ocean Ter ' + ord(Math.abs(n) + 1);
        const m = n - Math.round((bay.Lc + bay.half) / SX);
        if (info.art) { const a = Math.floor(m / GRID.AX); return a >= 0 && a < LISTS.xa.length ? LISTS.xa[a] : 'W ' + ord(Math.abs(a) * 5 + 2) + ' Ct'; }
        return 'NW ' + ord(Math.max(1, m * 2 + 3)) + ' Ave';
      }
      if (CHI) return n >= 1 && n <= LISTS.x.length ? LISTS.x[n - 1] : n < 1 ? 'Lake Front ' + ord(2 - n) : 'W ' + ord(n) + ' Ave';
      if (NY) {
        const er = waters[0];
        if (Lp > er.Lc) { const b = n - Math.round((er.Lc - 200) / SX); return b >= 0 && b < LISTS.xb.length ? LISTS.xb[b] : 'Brooklyn ' + ord(Math.abs(b) + 1) + ' Ave'; }
        return n >= 0 && n < LISTS.xm.length ? LISTS.xm[n] : n < 0 ? 'Riverside ' + ord(-n) : 'Avenue ' + String.fromCharCode(65 + (n % 26));
      }
    } else {
      const m = idx - JREF;
      if (CA) { if (info.art) { const a = Math.floor(m / GRID.AZ); const k = pmod(a, LISTS.za.length); return a >= -9 && a < 11 ? LISTS.za[k] : ord(Math.abs(a)) + ' St'; } return localName(m, 1); }
      if (MIA) {
        if (info.art) { const a = Math.floor(m / GRID.AZ); return a >= 0 && a < LISTS.za.length ? LISTS.za[a] : (a < 0 ? 'SW ' : 'NE ') + ord(Math.abs(a) * 8 + 1) + ' Ter'; }
        return (m < 0 ? 'SW ' : 'NE ') + ord(Math.abs(m)) + ' St';
      }
      if (CHI) { if (m === 0) return 'Madison St'; if (m > 0) return m <= LISTS.zn.length ? LISTS.zn[m - 1] : 'W ' + ord(m * 8) + ' Ct'; const s = -m; return s <= LISTS.zs.length ? LISTS.zs[s - 1] : ord(s + 3) + ' St'; }
      if (NY) {
        const xx = x ?? toX(1500, idx * CHUNK), Lp = cityL(xx, idx * CHUNK);
        if (Lp > waters[0].Lc) return LISTS.zb[pmod(m, LISTS.zb.length)];
        return m <= 0 ? ['Chambers St', 'Warren St', 'Murray St', 'Park Pl', 'Barclay St', 'Vesey St', 'Fulton St', 'John St', 'Maiden Ln', 'Liberty St', 'Wall St'][Math.min(10, -m)] : 'W ' + ord(m) + ' St';
      }
    }
    return 'Main St';
  }
  let _names = null, _nameIdx = null;
  const NAME_CAP = 384; // sign-atlas slots: 16 columns x 24 rows (game.js)
  function buildNames() {
    _names = [ROAD_NAMES[region] || 'Main Rd']; _nameIdx = new Map([[_names[0], 0]]);
    const b = bounds();
    const add = (n) => { if (!_nameIdx.has(n) && _names.length < NAME_CAP) { _nameIdx.set(n, _names.length); _names.push(n); } };
    // sample every lattice cell along each line, so a line that only clips the box is named too
    for (let i = Math.floor(b.x0 / CHUNK) - 1; i <= Math.ceil(b.x1 / CHUNK) + 1; i++) {
      if (!lineInfo(0, i).street) continue;
      for (let z = CITY.Z0 + 1; z < CITY.Z1; z += 32) if (inBox(i * CHUNK, z)) add(streetName(0, i, i * CHUNK, z));
    }
    for (let j = Math.floor(CITY.Z0 / CHUNK); j <= Math.ceil(CITY.Z1 / CHUNK); j++) {
      if (!lineInfo(1, j).street) continue;
      for (let L = -200; L < CITY.LAND + 200; L += 32) { const x = toX(L, j * CHUNK); if (inBox(x, j * CHUNK)) add(streetName(1, j, x, j * CHUNK)); }
    }
    // then the back streets outside the box (the legacy grid the endless road runs through), nearest the box first,
    // north of it before south, so their plates read the same name as the map; slots stay in-box-first, so in-box cells never move
    const J1 = Math.ceil(CITY.Z1 / CHUNK), J0 = Math.floor(CITY.Z0 / CHUNK) - 1;
    const outLine = (j) => {
      const z = j * CHUNK;
      for (let L = -128; L <= 1280; L += 128) add(streetName(1, j, toX(L, z), z));
      const r = roadXAtZ(z + CHUNK / 2);
      for (let i = Math.floor((r - 1280) / CHUNK); i <= Math.ceil((r + 1280) / CHUNK); i++) add(streetName(0, i, i * CHUNK, z + CHUNK / 2));
    };
    for (let k = 0; k < 600 && _names.length < NAME_CAP; k++) { outLine(J1 + k); if (k % 3 === 2) outLine(J0 - ((k / 3) | 0)); }
  }
  const signNames = () => _names.slice();
  function signCell(axis, idx, x, z) { // -1 when the name has no plate in the atlas (far outside the box)
    const v = _nameIdx.get(streetName(axis, idx, x, z));
    return v === undefined ? -1 : v;
  }

  // ---- main-road crossings (design-2 §2.5): filled in addRoadSample ----
  function ensureXing(m) { let g = 0; while (road.xing.length <= m + 1 && g++ < 200000) addRoadSample(); }
  const xingS = (m) => { if (m < 0) return -1e9; ensureXing(m); return road.xing[m]; };
  const xingSig = (m) => { if (m < 0) return false; ensureXing(m); return road.xsig[m]; };
  function xingLower(s) { // last m with xing[m] <= s (or -1)
    const X = road.xing;
    let lo = 0, hi = X.length - 1;
    if (!X.length || X[0] > s) return -1;
    while (hi > lo) { const m = (lo + hi + 1) >> 1; if (X[m] <= s) lo = m; else hi = m - 1; }
    return lo;
  }
  function ensureXingS(s) { let g = 0; while ((!road.xing.length || road.xing[road.xing.length - 1] <= s + 200) && g++ < 200000) addRoadSample(); }
  function xingNear(s) {
    ensureXingS(s);
    const a = xingLower(s), X = road.xing;
    let m = a;
    if (a < 0) m = 0; else if (a + 1 < X.length && X[a + 1] - s < s - X[a]) m = a + 1;
    return { m, s: X[m], d: Math.abs(s - X[m]), sig: road.xsig[m] };
  }
  function xingNext(s, dir) {
    if (dir > 0) { ensureXingS(s + 9); return xingLower(s + 9) + 1; }
    ensureXingS(s);
    let m = xingLower(s - 9);
    if (m >= 0 && road.xing[m] >= s - 9) m--;
    return m;
  }
  function xingFrom(s) { ensureXingS(s); return xingLower(s - 1e-9) + 1; } // first m with xing[m] >= s
  const xingJ = (m) => { if (m < 0) return -1; ensureXing(m); return road.xj[m]; };
  const xingHalf = (m) => (m >= 0 && road.xj[m] !== -1 ? lineInfo(1, road.xj[m]).half : K.GRID_HALF);

  function debugPOIs() {
    const p500 = roadPoint(500), fb = { x: p500.x, z: p500.z, h: p500.h };
    const street = (L, z) => { if (!inBox(toX(L, z), z)) return null; const p = nearestStreetPoint(toX(L, z), z); return p; };
    const core = cores.length ? street(cores[0][1], cores[0][2]) : null;
    const pz = zones.find((zn) => zn.kind === 'park'), ind = zones.find((zn) => zn.kind === 'industrial');
    const centre = (zn) => { if (zn.disc) return [zn.disc[0], zn.disc[1]]; const q = zn.rect; return [(Math.max(q[0], 100) + Math.min(q[1], CITY.LAND - 100)) / 2, (Math.max(q[2], CITY.Z0 + 100) + Math.min(q[3], CITY.Z1 - 100)) / 2]; };
    let park = null;
    if (pz) { const [L, z] = centre(pz); park = { x: toX(L, z), z, h: 0 }; if (waterAt(park.x, park.z)) park = { x: toX(L + 80, z + 80), z: z + 80, h: 0 }; park.y = groundAt(park.x, park.z); }
    const industrial = ind ? street(...centre(ind)) : null;
    let bridge = null, bd = Infinity;
    for (const sp of spanList) {
      const c = sp.idx * CHUNK, tm = (sp.a + sp.b) / 2, x = sp.axis ? tm : c, z = sp.axis ? c : tm;
      if (!inBox(x, z) || bridgeAt(x, z) === null) continue;
      const d = Math.abs(z - 2200); if (d >= bd) continue;
      bd = d; const t = sp.a - 30;
      bridge = { x: sp.axis ? t : c, z: sp.axis ? c : t, h: sp.axis ? Math.PI / 2 : 0 };
    }
    if (bridge) bridge.y = groundAt(bridge.x, bridge.z);
    const f = waters[0];
    const water = f ? (() => { const L = f.type === 'l' ? f.Lc : f.type === 'z' ? (f.L0 + f.L1) / 2 : f.L, z = f.type === 'z' ? f.zc : 2200; return { x: toX(L, z), z, h: 0 }; })() : { x: toX(-600, 2200), z: 2200, h: 0 };
    return { core: core || fb, park: park || fb, bridge: bridge || fb, industrial: industrial || core || fb, water };
  }



  // ---- F2: a driving route over the street lattice, with the boulevard as a fast street (B3) ----
  // A* over lattice nodes (edgeOn, bridges included) plus one node per boulevard crossing (xing), joined along
  // the boulevard and to the two lattice nodes of the crossing z-street. Weighted, deterministic (ties by key).
  // Returns a polyline [{x, z}, ...] from (x0, z0) to (x1, z1), or null.
  function route(x0, z0, x1, z1, opts = {}) {
    const a = nearestStreetPoint(x0, z0), b = nearestStreetPoint(x1, z1);
    if (!a || !b) return null;
    const NK = (i, j) => (i + 60000) * 262144 + (j + 60000), RK = (m) => -1 - m;
    const SPEED = { art: 1.35, loc: 1.0, road: 1.8 }, HW = 0.95 / SPEED.loc;
    const margin = opts.margin || 900, maxExp = opts.maxExpand || 40000;
    const bx0 = Math.min(a.x, b.x) - margin, bx1 = Math.max(a.x, b.x) + margin, bz0 = Math.min(a.z, b.z) - margin, bz1 = Math.max(a.z, b.z) + margin;
    const posOf = (k) => { if (k < 0) { const p = roadPoint(road.xing[-1 - k]); return [p.x, p.z]; } const i = Math.floor(k / 262144) - 60000, j = (k % 262144) - 60000; return [i * CHUNK, j * CHUNK]; };
    // boulevard crossings inside the window: m -> the lattice nodes either side on its z-line
    const xingNodes = new Map(), nodeXing = new Map();
    if (Math.min(a.z, b.z) - margin < CITY.Z1) {
      ensureXingS(Math.min(bz1, CITY.Z1) + 200);
      const sA = xingNear(roadPosS(bz0)).m, sB = xingNear(roadPosS(Math.min(bz1, CITY.Z1))).m;
      for (let m = Math.max(0, sA - 1); m <= sB + 1 && m < road.xing.length; m++) {
        const j = road.xj[m]; if (j === -1) continue;
        const p = roadPoint(road.xing[m]), i = Math.floor(p.x / CHUNK);
        // the lattice nodes either side of the crossing on its z-line that have a street leading on (≤ 70 m away)
        const ns = [];
        for (const ii of [i, i + 1]) if (Math.abs(ii * CHUNK - p.x) < 70 && (edgeOn(1, ii, j) || edgeOn(1, ii - 1, j) || edgeOn(0, ii, j) || edgeOn(0, ii, j - 1))) ns.push(NK(ii, j));
        if (!ns.length) continue;
        xingNodes.set(m, ns);
        for (const n of ns) { const l = nodeXing.get(n); if (l) l.push(m); else nodeXing.set(n, [m]); }
      }
    }
    const nbrs = (k, out) => {
      out.length = 0;
      if (k < 0) {
        const m = -1 - k, p = roadPoint(road.xing[m]);
        for (const m2 of [m - 1, m + 1]) if (xingNodes.has(m2)) out.push(RK(m2), Math.abs(road.xing[m2] - road.xing[m]) / SPEED.road);
        for (const n of xingNodes.get(m) || []) { const [x, z] = posOf(n); out.push(n, Math.hypot(x - p.x, z - p.z) / SPEED.loc); }
        return;
      }
      const i = Math.floor(k / 262144) - 60000, j = (k % 262144) - 60000;
      for (const [kind, ei, ej, ni, nj] of [[0, i, j, i, j + 1], [0, i, j - 1, i, j - 1], [1, i, j, i + 1, j], [1, i - 1, j, i - 1, j]]) {
        const x = ni * CHUNK, z = nj * CHUNK;
        if (x < bx0 || x > bx1 || z < bz0 || z > bz1 || !edgeOn(kind, ei, ej)) continue;
        out.push(NK(ni, nj), CHUNK / (edgeInfo(kind, ei, ej).art ? SPEED.art : SPEED.loc));
      }
      for (const m of nodeXing.get(k) || []) { const p = roadPoint(road.xing[m]), [x, z] = posOf(k); out.push(RK(m), Math.hypot(x - p.x, z - p.z) / SPEED.loc); }
    };
    // the start and goal sit on edges: seed both ends of the start edge, finish from either end of the goal edge
    const ends = (p) => { const i = Math.floor(p.x / CHUNK), j = Math.floor(p.z / CHUNK), onX = p.h === 0;
      return onX ? [[NK(Math.round(p.x / CHUNK), j), Math.abs(p.z - j * CHUNK)], [NK(Math.round(p.x / CHUNK), j + 1), Math.abs((j + 1) * CHUNK - p.z)]]
        : [[NK(i, Math.round(p.z / CHUNK)), Math.abs(p.x - i * CHUNK)], [NK(i + 1, Math.round(p.z / CHUNK)), Math.abs((i + 1) * CHUNK - p.x)]]; };
    const goal = new Map(ends(b).map(([k, d]) => [k, d / SPEED.loc]));
    const hOf = (k) => { const [x, z] = posOf(k), dx = Math.abs(x - b.x), dz = Math.abs(z - b.z); return (dx + dz - 0.3 * Math.min(dx, dz)) * HW; }; // ~Manhattan: the lattice has no diagonals
    const g = new Map(), from = new Map(), heap = [];
    const push = (k, f) => { heap.push([f, k]); let c = heap.length - 1; while (c > 0) { const pp = (c - 1) >> 1; if (heap[pp][0] < f || (heap[pp][0] === f && heap[pp][1] <= k)) break; heap[c] = heap[pp]; c = pp; } heap[c] = [f, k]; };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { let c = 0; for (;;) { let l = 2 * c + 1, r = l + 1, m = c; const lt = (x, y) => x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]); if (l < heap.length && lt(heap[l], m === c ? last : heap[m])) m = l; if (r < heap.length && lt(heap[r], m === c ? last : heap[m])) m = r; if (m === c) break; heap[c] = heap[m]; c = m; } heap[c] = last; } return top; };
    for (const [k, d] of ends(a)) { const c = d / SPEED.loc; if (!g.has(k) || c < g.get(k)) { g.set(k, c); from.set(k, null); push(k, c + hOf(k)); } }
    let best = null, bestCost = Infinity, n = 0;
    const out = [];
    while (heap.length && n++ < maxExp) {
      const [f, k] = pop(), gk = g.get(k);
      if (f - hOf(k) > gk + 1e-9) continue; // stale
      if (f >= bestCost) break;
      if (goal.has(k) && gk + goal.get(k) < bestCost) { bestCost = gk + goal.get(k); best = k; }
      nbrs(k, out);
      for (let t = 0; t < out.length; t += 2) {
        const k2 = out[t], c = gk + out[t + 1];
        if (c < (g.has(k2) ? g.get(k2) : Infinity) - 1e-9) { g.set(k2, c); from.set(k2, k); push(k2, c + hOf(k2)); }
      }
    }
    if (best === null) return null;
    const keys = []; for (let k = best; k !== null && k !== undefined; k = from.get(k)) keys.push(k);
    keys.reverse();
    const pts = [{ x: a.x, z: a.z }];
    let prev = null;
    for (const k of keys) {
      if (k < 0 && prev !== null && prev < 0) { // along the boulevard: follow its curve
        const s0 = road.xing[-1 - prev], s1 = road.xing[-1 - k], nSeg = Math.max(1, Math.ceil(Math.abs(s1 - s0) / 24));
        for (let q = 1; q < nSeg; q++) { const p = roadPoint(s0 + ((s1 - s0) * q) / nSeg); pts.push({ x: p.x, z: p.z }); }
      }
      const [x, z] = posOf(k); pts.push({ x, z });
      prev = k;
    }
    pts.push({ x: b.x, z: b.z });
    // drop repeats
    return pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) > 0.5);
  }
  function roadPosS(z) { // arc length of the boulevard where it reaches z (z increases along the drive)
    let lo = 0, hi = road.nFinal - 1;
    if (hi < 1) return 0;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (road.zs[m] <= z) lo = m; else hi = m; }
    return lo * STEP;
  }

  // ---- F5: 24 hidden spots per region (B3): the foot of bridges, park corners, waterfronts, beach street ends,
  // landmark approaches, downtown back streets. Each on a drivable street (never on a landmark), well apart.
  let _spots = null;
  function hiddenSpots() {
    if (_spots) return _spots;
    const cands = []; // [category, x, z, hint]
    const add = (cat, x, z, hint) => cands.push([cat, x, z, hint]);
    for (const sp of spanList) {
      const c = sp.idx * CHUNK;
      for (const [t, end] of [[sp.a - 16, 0], [sp.b + 16, 1]]) { const x = sp.axis ? t : c, z = sp.axis ? c : t; if (inBox(x, z)) add(0, x, z, `at the foot of the ${sp.name} bridge`); void end; }
    }
    for (const zn of zones) {
      if (zn.kind !== 'park') continue;
      const pts = zn.disc ? [0, 1, 2, 3].map((k) => [zn.disc[0] + Math.cos(k * 1.57 + 0.4) * (zn.disc[2] + 20), zn.disc[1] + Math.sin(k * 1.57 + 0.4) * (zn.disc[2] + 20)])
        : (() => { const q = zn.rect, l0 = Math.max(q[0], 30), l1 = Math.min(q[1], CITY.LAND - 30), z0 = Math.max(q[2], CITY.Z0 + 30), z1 = Math.min(q[3], CITY.Z1 - 30); return [[l0, z0], [l1, z0], [l0, z1], [l1, z1]]; })();
      for (const [L, z] of pts) add(1, toX(L, z), z, `a corner of ${zn.name}`);
    }
    for (const f of waters) {
      if (f.type === 'l') for (let z = Math.max(f.z0, CITY.Z0) + 300; z < Math.min(f.z1, CITY.Z1) - 200; z += 900) for (const sd of [-1, 1]) add(2, toX(f.Lc + sd * (f.half + 30), z), z, `on the ${f.name} waterfront`);
      else if (f.type === 'z') for (let L = Math.max(f.L0, 60) + 200; L < Math.min(f.L1, CITY.LAND) - 100; L += 700) for (const sd of [-1, 1]) add(2, toX(L, f.zc + sd * (f.half + 30)), f.zc + sd * (f.half + 30), `on the ${f.name} waterfront`);
      else add(2, toX(f.L + f.r + 40, f.z), f.z, `beside ${f.name}`);
    }
    for (let z = CITY.Z0 + 400; z < CITY.Z1 - 200; z += 1100) add(3, toX(-(coastDist(z) - 90), z), z, NY ? 'by the river esplanade' : 'at the end of a beach street');
    for (const L of landmarks()) if (L.c === 0 && L.r > 0 && inBox(L.x, L.z)) add(4, L.x + (L.r + 30) * Math.sign(roadXAtZ(L.z) - L.x || 1), L.z + L.r * 0.5, `in the shadow of the ${L.id}`);
    for (const c of cores) for (const [dl, dz] of [[0.35, 0.2], [-0.25, -0.3]]) add(5, toX(c[1] + dl * c[3], c[2] + dz * c[3]), c[2] + dz * c[3], `a back street in ${c[0]}`);
    // snap to streets, keep valid ones, then pick round-robin by category in hash order, at least 280 m apart
    const pool = [[], [], [], [], [], []];
    cands.forEach(([cat, x, z, hint], k) => {
      const p = nearestStreetPoint(x, z);
      if (!p || !inBox(p.x, p.z) || landmarkNear(p.x, p.z, 6) || waterD(p.x, p.z) < WET + 2 || bridgeAt(p.x, p.z) !== null || Math.hypot(p.x - x, p.z - z) > 260) return;
      pool[cat].push({ x: p.x, z: p.z, hint, r: hash2(Math.round(p.x), Math.round(p.z), 5150 + k) });
    });
    for (const l of pool) l.sort((u, v) => u.r - v.r);
    const out = [];
    for (const minD of [600, 420, 280, 160, 80]) {
      let progress = true;
      while (out.length < 24 && progress) {
        progress = false;
        for (const l of pool) {
          if (out.length >= 24) break;
          const k = l.findIndex((c) => out.every((o) => Math.hypot(o.x - c.x, o.z - c.z) >= minD));
          if (k < 0) continue;
          const [c] = l.splice(k, 1); out.push(c); progress = true;
        }
      }
    }
    for (let z = CITY.Z0 + 200; out.length < 24 && z < CITY.Z1; z += 157) { // fallback: back streets along the box
      const p = nearestStreetPoint(toX(600 + ((z * 7) % 5600), z), z);
      if (p && inBox(p.x, p.z) && !landmarkNear(p.x, p.z, 6) && out.every((o) => Math.hypot(o.x - p.x, o.z - p.z) >= 80)) out.push({ x: p.x, z: p.z, hint: 'somewhere off the main drag' });
    }
    _spots = out.slice(0, 24).map((c, k) => ({ id: `${region}-${k}`, x: +c.x.toFixed(2), z: +c.z.toFixed(2), y: groundAt(c.x, c.z), hint: c.hint }));
    return _spots;
  }

  let _bounds = null;
  function bounds() {
    if (_bounds) return _bounds;
    let x0 = Infinity, x1 = -Infinity;
    for (let z = CITY.Z0; z <= CITY.Z1; z += 32) for (const l of [-450, CITY.LAND]) { const x = roadXAtZ(z) - OCEAN_SIDE * l; x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
    return (_bounds = { x0, x1, z0: CITY.Z0, z1: CITY.Z1 });
  }
  function mapBounds() {
    const b = bounds(), cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const hx = Math.max(10000, (b.x1 - b.x0) / 2), hz = Math.max(10000, (b.z1 - b.z0) / 2);
    return { x0: cx - hx, x1: cx + hx, z0: cz - hz, z1: cz + hz };
  }

  // ---- init: build the road through the box, place the landmarks, then the bridges and names ----
  ensureRoadZ(CITY.Z1 + CITY.FADE + 400);
  landmarks(); // fixed at creation so terrain (the hills) and both threads agree
  lmReady = true;
  buildSpans();
  buildNames();
  streetsReady = true;

  return {
    CA, SF, MIA, CHI, NY, region, landmarks, landmarkNear, hillAt, seed, noise, fbm, road, OCEAN_SIDE, OCEAN_LAT,
    roadXAtZ, coastDist, cliffiness, mountainFactor, caLand, causewayK, laK, districtAt, baseH, headingAt,
    addRoadSample, ensureRoadIndex, ensureRoadZ, Q, roadQuery, heightAt, heightAt0, streetSurfaceY, edgeInfo, edgeHalf, groundAt, roadPoint,
    intersectionDist, citySide, buildingSide, districtAtLegacy, waterD, ensureXing, xingHalf, xingFrom, xingJ, xingCut, lineInfoAt: infoAt, hash2, WET,
    CITY, GRID, cityL, inBox, cityK, bounds, mapBounds, districtAt2, flavourAt, skyline, districtName, districtLabels,
    waterAt, parkAt, bridgeAt, bridges, pavedAt, lineInfo, streetName, signNames, signCell, edgeOn, edgeTouchesRoad,
    rowHit, chunkStreets, snapNode, gridLeg, nearestStreetPoint, xingS, xingSig, xingNear, xingNext, debugPOIs, route, hiddenSpots,
  };
}
