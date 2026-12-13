// features.js — game features hosted by game.js (owned by B4), main thread only.
// F2 GPS route (world.route → minimap/big-map line + an instanced chevron strip on the road ahead)
// F4 district cards (a phone-style toast when entering a new district)
// (F5 hidden collectibles removed at the user's request)

const FLAVOUR = {
  ca: { core: 'Glass towers, freeway ramps, food trucks at noon.', mid: 'Stucco, palms and taco stands.', resid: 'Bungalows, jacarandas, sprinklers ticking.', industrial: 'Warehouses, murals and loading docks.', park: 'Shade, joggers and the smell of eucalyptus.', beach: 'Salt air, skaters and the Pacific.', hills: 'Canyon curves and a view of the basin.', rural: 'Open road, chaparral and big sky.' },
  sf: { core: 'Brickell glass and bay breeze.', mid: 'Pastel deco and café cubano.', resid: 'Coral stone houses under royal palms.', industrial: 'Port cranes and cargo yards.', park: 'Banyans and iguanas.', beach: 'Ocean Drive neon and turquoise water.', hills: 'Causeway views over Biscayne Bay.', rural: 'Mangroves and sawgrass.' },
  chi: { core: 'The Loop: steel, stone and the rumble of the L.', mid: 'Three-flats, corner taverns, deep dish.', resid: 'Brick bungalows and back alleys.', industrial: 'Rail yards and grain elevators.', park: 'Lakefront green and the skyline over the trees.', beach: 'Lake Michigan, wind off the water.', hills: 'Riverbanks and drawbridges.', rural: 'Prairie at the edge of the grid.' },
  ny: { core: 'Midtown canyons, yellow cabs, steam from the street.', mid: 'Brownstones, bodegas, fire escapes.', resid: 'Stoops, trees and parked cars bumper to bumper.', industrial: 'Waterfront piers and old warehouses.', park: 'Stone walls, elms and a hot-dog cart.', beach: 'Boardwalk and the Atlantic.', hills: 'The Palisades across the river.', rural: 'The quiet end of the island.' },
};
const CITY = { ca: 'Los Angeles', sf: 'Miami', chi: 'Chicago', ny: 'New York' };

export function createFeatures(ctx) {
  const { THREE, scene, world, REGION_ID, MOBILE, toast, groundAt } = ctx;
  try { localStorage.removeItem('twolanes.spots.' + REGION_ID); } catch (e) { /* storage unavailable */ } // the removed hidden-spot progress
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


  return {
    update(dt, st) { updateCard(dt, st); updateRoute(dt, st); },
    setDest, drawRoute, showCard,
    route: () => (R.pts ? { n: R.pts.length, approx: R.approx, ms: R.ms, pts: R.pts } : null),
  };
}
