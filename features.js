// features.js — game features hosted by game.js (owned by B4), main thread only.
// F2 GPS route (world.route → minimap/big-map line + an instanced chevron strip on the road ahead)
// F4 district cards (a phone-style toast when entering a new district)
// F5 hidden collectibles (world.hiddenSpots → glowing tokens, pickup within 4 m, saved per region)

const FLAVOUR = {
  ca: { core: 'Glass towers, freeway ramps, food trucks at noon.', mid: 'Stucco, palms and taco stands.', resid: 'Bungalows, jacarandas, sprinklers ticking.', industrial: 'Warehouses, murals and loading docks.', park: 'Shade, joggers and the smell of eucalyptus.', beach: 'Salt air, skaters and the Pacific.', hills: 'Canyon curves and a view of the basin.', rural: 'Open road, chaparral and big sky.' },
  sf: { core: 'Brickell glass and bay breeze.', mid: 'Pastel deco and café cubano.', resid: 'Coral stone houses under royal palms.', industrial: 'Port cranes and cargo yards.', park: 'Banyans and iguanas.', beach: 'Ocean Drive neon and turquoise water.', hills: 'Causeway views over Biscayne Bay.', rural: 'Mangroves and sawgrass.' },
  chi: { core: 'The Loop: steel, stone and the rumble of the L.', mid: 'Three-flats, corner taverns, deep dish.', resid: 'Brick bungalows and back alleys.', industrial: 'Rail yards and grain elevators.', park: 'Lakefront green and the skyline over the trees.', beach: 'Lake Michigan, wind off the water.', hills: 'Riverbanks and drawbridges.', rural: 'Prairie at the edge of the grid.' },
  ny: { core: 'Midtown canyons, yellow cabs, steam from the street.', mid: 'Brownstones, bodegas, fire escapes.', resid: 'Stoops, trees and parked cars bumper to bumper.', industrial: 'Waterfront piers and old warehouses.', park: 'Stone walls, elms and a hot-dog cart.', beach: 'Boardwalk and the Atlantic.', hills: 'The Palisades across the river.', rural: 'The quiet end of the island.' },
};
const CITY = { ca: 'Los Angeles', sf: 'Miami', chi: 'Chicago', ny: 'New York' };

export function createFeatures(ctx) {
  const { THREE, scene, world, REGION_ID, MOBILE, toast, groundAt, mulberry32, SEED } = ctx;
  const $ = (id) => document.getElementById(id);

  // ---- F4 district card ---------------------------------------------------------------------
  const card = { last: null, cand: null, candT: 0, shownAt: -99, timer: 0 };
  function showCard(name, kind) {
    const el = $('dcard'); if (!el) return;
    $('dcardCity').textContent = CITY[REGION_ID] || '';
    $('dcardName').textContent = name;
    $('dcardLine').textContent = (FLAVOUR[REGION_ID] || FLAVOUR.ca)[kind] || '';
    el.classList.remove('hidden'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(card.timer); card.timer = setTimeout(() => { el.classList.remove('show'); }, 4200);
  }
  function updateCard(dt, st) {
    if (!world.districtName) return;
    const name = world.districtName(st.x, st.z) || null;
    if (!name) return;
    if (name === card.last) { card.cand = null; return; }
    if (name !== card.cand) { card.cand = name; card.candT = 0; return; }
    card.candT += dt;
    // a new district must hold for 2 s (no flicker at borders), and cards are at least 8 s apart
    if (card.candT > 2 && st.simT - card.shownAt > 8) {
      const first = card.last === null;
      card.last = name; card.shownAt = st.simT; card.cand = null;
      if (!first || st.started) showCard(name, world.districtAt2 ? world.districtAt2(st.x, st.z) : 'mid');
    }
  }

  // ---- F2 GPS route ---------------------------------------------------------------------------
  const R = { pts: null, dest: null, t: 0, i0: 0, ms: 0, approx: false };
  function computeRoute(x0, z0, x1, z1) {
    const t0 = performance.now();
    let pts = null;
    try { pts = world.route ? world.route(x0, z0, x1, z1) : null; } catch (e) { console.warn('route failed', e); }
    R.approx = !pts || pts.length < 2;
    if (R.approx) pts = [{ x: x0, z: z0 }, { x: x1, z: z1 }];
    R.ms = performance.now() - t0;
    R.pts = pts; R.i0 = 0; R.t = 0;
  }
  function setDest(x, z, st) {
    if (x === null || x === undefined) { R.pts = null; R.dest = null; chev.visible = false; return; }
    R.dest = { x, z }; computeRoute(st.x, st.z, x, z);
  }
  // distance from (x,z) to the route, and the index of the nearest segment (searched near the last one)
  function nearest(x, z) {
    const P = R.pts; let best = Infinity, bi = R.i0, bt = 0;
    const a0 = Math.max(0, R.i0 - 4), a1 = Math.min(P.length - 1, R.i0 + 40);
    for (let i = a0; i < a1; i++) {
      const ax = P[i].x, az = P[i].z, dx = P[i + 1].x - ax, dz = P[i + 1].z - az, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (d < best) { best = d; bi = i; bt = t; }
    }
    return { d: best, i: bi, t: bt };
  }
  const CHEV_N = MOBILE ? 28 : 48, CHEV_STEP = 7;
  const chevGeo = (() => { // a flat chevron pointing +z, 1.6 m wide
    const s = new THREE.Shape();
    s.moveTo(-0.8, -0.35); s.lineTo(0, 0.45); s.lineTo(0.8, -0.35); s.lineTo(0.8, -0.05); s.lineTo(0, 0.75); s.lineTo(-0.8, -0.05); s.closePath();
    return new THREE.ShapeGeometry(s).rotateX(Math.PI / 2);
  })();
  const chevMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.25, 1.6), transparent: true, opacity: 0.8, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const chev = new THREE.InstancedMesh(chevGeo, chevMat, CHEV_N);
  chev.frustumCulled = false; chev.visible = false; chev.renderOrder = 3; chev.count = 0;
  scene.add(chev);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
  function updateRoute(dt, st) {
    if (!R.pts) return;
    R.t += dt;
    const n = nearest(st.x, st.z);
    R.i0 = n.i;
    if (R.t > 2) { R.t = 0; if (n.d > 25 || R.approx) computeRoute(st.x, st.z, R.dest.x, R.dest.z); }
    // chevrons every 7 m along the route from the car, up to CHEV_N, animated forward
    const P = R.pts; let i = R.i0, along = -((st.simT * 6) % CHEV_STEP) - n.t * Math.hypot(P[i + 1].x - P[i].x, P[i + 1].z - P[i].z) + CHEV_STEP * 1.5;
    let k = 0;
    while (k < CHEV_N && i < P.length - 1) {
      const ax = P[i].x, az = P[i].z, dx = P[i + 1].x - ax, dz = P[i + 1].z - az, L = Math.hypot(dx, dz);
      if (L < 1e-3) { i++; continue; }
      while (along <= L && k < CHEV_N) {
        if (along >= 0) {
          const x = ax + dx / L * along, z = az + dz / L * along;
          const fade = Math.min(1, k / 3 + 0.2) * (1 - k / CHEV_N);
          _p.set(x, groundAt(x, z) + 0.12, z); _q.setFromEuler(_e.set(0, Math.atan2(dx, dz), 0)); _s.setScalar(0.6 + 0.4 * fade);
          chev.setMatrixAt(k++, _m.compose(_p, _q, _s));
        }
        along += CHEV_STEP;
      }
      along -= L; i++;
    }
    chev.count = k; chev.visible = k > 0 && !R.approx; chev.instanceMatrix.needsUpdate = true;
  }
  function drawRoute(g, P, w) {
    if (!R.pts) return;
    const pts = R.pts;
    g.save(); g.lineJoin = 'round'; g.lineCap = 'round';
    for (const [col, lw] of [['rgba(40,0,40,.45)', w + 3], [R.approx ? 'rgba(230,40,200,.6)' : '#e62ac8', w]]) {
      g.strokeStyle = col; g.lineWidth = lw; if (R.approx) g.setLineDash([lw * 2, lw * 2]);
      g.beginPath();
      for (let i = Math.max(0, R.i0); i < pts.length; i++) { const [x, y] = P(pts[i].x, pts[i].z); if (i === Math.max(0, R.i0)) g.moveTo(x, y); else g.lineTo(x, y); }
      g.stroke(); g.setLineDash([]);
    }
    g.restore();
  }

  // ---- F5 hidden collectibles --------------------------------------------------------------------
  const LS = 'twolanes.spots.' + REGION_ID;
  let saved = { found: [], seen: [] };
  try { const v = JSON.parse(localStorage.getItem(LS) || 'null'); if (v && Array.isArray(v.found)) saved = { found: v.found, seen: v.seen || [] }; } catch (e) { /* storage unavailable */ }
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(saved)); } catch (e) { /* ignore */ } };
  function fallbackSpots() { // until world.hiddenSpots exists: deterministic street points in the city box
    const out = [], r = mulberry32((SEED ^ 0x5f07) >>> 0), b = world.bounds();
    for (let tries = 0; tries < 400 && out.length < 24; tries++) {
      const x = b.x0 + (b.x1 - b.x0) * (0.08 + 0.84 * r()), z = b.z0 + (b.z1 - b.z0) * (0.08 + 0.84 * r());
      const p = world.nearestStreetPoint(x, z);
      if (!p || Math.hypot(p.x - x, p.z - z) > 60 || out.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 300)) continue;
      out.push({ id: `${REGION_ID}-${Math.round(p.x)}-${Math.round(p.z)}`, x: p.x, z: p.z, hint: 'a street corner' });
    }
    return out;
  }
  let spots = [];
  try { spots = world.hiddenSpots ? world.hiddenSpots() : []; } catch (e) { console.warn('hiddenSpots failed', e); }
  if (!spots || spots.length < 12) spots = fallbackSpots();
  spots = spots.map((s, i) => ({ ...s, id: String(s.id ?? i), found: false, seen: false }));
  for (const s of spots) { s.found = saved.found.includes(s.id); s.seen = s.found || saved.seen.includes(s.id); }
  const tokGeo = (() => { // a spinning coin + a faint light column (one geometry, vertex colours, additive)
    const coin = new THREE.CylinderGeometry(0.75, 0.75, 0.14, 24).rotateX(Math.PI / 2).translate(0, 1.4, 0);
    const ring = new THREE.TorusGeometry(0.95, 0.06, 6, 28).translate(0, 1.4, 0);
    const col = new THREE.CylinderGeometry(0.35, 0.6, 26, 10, 1, true).translate(0, 13, 0);
    const parts = [[coin, [3.2, 2.2, 0.6], [3.2, 2.2, 0.6]], [ring, [2.6, 0.5, 2.2], [2.6, 0.5, 2.2]], [col, [0.5, 0.3, 0.12], [0, 0, 0]]];
    const pos = [], colr = [], idx = []; let base = 0;
    for (const [gm, c0, c1] of parts) {
      const g = gm, P = g.attributes.position;
      let ymin = Infinity, ymax = -Infinity; for (let i = 0; i < P.count; i++) { ymin = Math.min(ymin, P.getY(i)); ymax = Math.max(ymax, P.getY(i)); }
      for (let i = 0; i < P.count; i++) { pos.push(P.getX(i), P.getY(i), P.getZ(i)); const t = (P.getY(i) - ymin) / Math.max(1e-3, ymax - ymin); colr.push(c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t); }
      const I = g.index.array; for (let i = 0; i < I.length; i++) idx.push(I[i] + base);
      base += P.count;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setIndex(idx);
    return g;
  })();
  const tokens = new THREE.InstancedMesh(tokGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }), Math.max(1, spots.length));
  tokens.frustumCulled = false; tokens.renderOrder = 4;
  scene.add(tokens);
  for (const s of spots) { s.y0 = Number.isFinite(s.y) ? s.y : null; s.y = s.y0 ?? groundAt(s.x, s.z); }
  const foundN = () => spots.filter((s) => s.found).length;
  function updateHudCount() { const el = $('spots'); if (el) { el.textContent = `◆ ${foundN()}/${spots.length}`; el.hidden = false; } }
  updateHudCount();
  let tokT = 0;
  function updateSpots(dt, st) {
    tokT += dt;
    let k = 0, dirty = false;
    for (const s of spots) {
      const dx = s.x - st.x, dz = s.z - st.z, d2 = dx * dx + dz * dz;
      if (!s.seen && d2 < 150 * 150) { s.seen = true; saved.seen.push(s.id); dirty = true; }
      if (!s.found && st.started && d2 < 16 && Math.abs((st.y ?? s.y) - s.y) < 6) {
        s.found = true; saved.found.push(s.id); dirty = true;
        const n = foundN();
        toast(`Hidden spot found · ${n}/${spots.length}${s.hint ? ' · ' + s.hint : ''}`);
        if (ctx.chime) ctx.chime();
        updateHudCount();
      }
      if (s.found || d2 > 600 * 600) continue;
      if (s.y0 === null) s.y = groundAt(s.x, s.z);
      _p.set(s.x, s.y + 0.25 * Math.sin(tokT * 2 + s.x), s.z); _q.setFromEuler(_e.set(0, tokT * 1.8 + s.z, 0)); _s.setScalar(1);
      tokens.setMatrixAt(k++, _m.compose(_p, _q, _s));
    }
    tokens.count = k; tokens.instanceMatrix.needsUpdate = true;
    if (dirty) save();
  }
  function drawSpots(g, P, scale) { // big map: seen spots as diamonds, found ones filled
    g.save();
    for (const s of spots) {
      if (!s.seen) continue;
      const [x, y] = P(s.x, s.z), r = 5;
      g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath();
      g.fillStyle = s.found ? '#e62ac8' : 'rgba(255,255,255,.85)'; g.strokeStyle = '#3a1038'; g.lineWidth = 1.5; g.fill(); g.stroke();
    }
    g.restore();
  }

  return {
    update(dt, st) { updateCard(dt, st); updateRoute(dt, st); updateSpots(dt, st); },
    setDest, drawRoute, drawSpots, showCard,
    route: () => (R.pts ? { n: R.pts.length, approx: R.approx, ms: R.ms, pts: R.pts } : null),
    spots: () => spots.map((s) => ({ id: s.id, x: s.x, z: s.z, y: s.y, found: s.found, seen: s.seen, hint: s.hint })),
    spotCount: () => ({ found: foundN(), total: spots.length }),
    resetSpots() { saved = { found: [], seen: [] }; save(); for (const s of spots) { s.found = s.seen = false; } updateHudCount(); },
  };
}
