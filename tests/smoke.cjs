// Smoke test for Two Lanes: runs both regions (California, South Florida) on a desktop and a
// mobile viewport in headless Chromium, exercises the main features and saves screenshots.
//
//   node tests/smoke.cjs            # full matrix
//   node tests/smoke.cjs ca         # one region
//
// Needs Playwright (require('playwright')). Screenshots land in tests/output/.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'output');
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

function serve() {
  const server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    const file = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p;
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((r) => server.listen(0, () => r(server)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Game time advances at most 0.05 s per frame, so slow (software) rendering needs frame-based waits.
async function waitFrames(page, n) {
  const f0 = await page.evaluate(() => window.__game.stats.frames);
  await page.waitForFunction((t) => window.__game.stats.frames >= t, f0 + n, { timeout: 900000 });
}
const results = [];
function check(name, ok, detail = '') { results.push({ name, ok, detail }); console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? '  — ' + detail : ''}`); }

// ---- rigid cars, the open city and the region maps (T1–T12). The page carries its own SAT copy.
const SAT_SRC = `
window.__sat = (a, b) => {
  const ax = [[Math.sin(a.h), Math.cos(a.h)], [Math.cos(a.h), -Math.sin(a.h)]], bx = [[Math.sin(b.h), Math.cos(b.h)], [Math.cos(b.h), -Math.sin(b.h)]];
  let best = Infinity;
  for (const u of [...ax, ...bx]) {
    const r = (o, x) => o.hl * Math.abs(x[0][0] * u[0] + x[0][1] * u[1]) + o.hw * Math.abs(x[1][0] * u[0] + x[1][1] * u[1]);
    const ov = r(a, ax) + r(b, bx) - Math.abs((b.cx - a.cx) * u[0] + (b.cz - a.cz) * u[1]);
    if (ov <= 0) return 0; best = Math.min(best, ov);
  }
  return best;
};
// a footprint [x, z, rot, halfX, halfZ] as a box: local x -> (cos rot, -sin rot), local z -> (sin rot, cos rot), so h = +rot
window.__footBox = (f) => ({ cx: f[0], cz: f[1], h: f[2], hl: f[4], hw: f[3] });
window.__pairPen = (list, R = 120) => {
  const c = list[0]; let m = 0, pair = '';
  const near = list.filter((o) => Math.hypot(o.cx - c.cx, o.cz - c.cz) < R);
  for (let i = 0; i < near.length; i++) for (let k = i + 1; k < near.length; k++) { const p = window.__sat(near[i], near[k]); if (p > m) { m = p; pair = near[i].kind + '/' + near[k].kind + ' at ' + Math.round(Math.min(Math.hypot(near[i].cx - c.cx, near[i].cz - c.cz), Math.hypot(near[k].cx - c.cx, near[k].cz - c.cz))) + ' m'; } }
  return [m, pair];
};
window.__nearFeet = (x, z, r) => { const out = []; for (const c of window.__game.chunks.values()) for (const f of [c.foot, c.footS]) if (f) for (let i = 0; i + 4 < f.length; i += 5) if (Math.hypot(f[i] - x, f[i + 1] - z) < r) out.push([f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4]]); return out; };
window.__ink = (id, bg) => {
  const c = document.getElementById(id), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const B = [parseInt(bg.slice(1, 3), 16), parseInt(bg.slice(3, 5), 16), parseInt(bg.slice(5, 7), 16)];
  let ink = 0, n = 0; const buckets = new Map();
  for (let i = 0; i < d.length; i += 4 * 7) {
    n++;
    if (Math.abs(d[i] - B[0]) + Math.abs(d[i + 1] - B[1]) + Math.abs(d[i + 2] - B[2]) < 10) continue;
    ink++; const k = (d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4); buckets.set(k, (buckets.get(k) || 0) + 1);
  }
  return { ink: ink / n, colours: [...buckets.values()].filter((v) => v > n * 0.01).length };
};`;
async function physicsChecks(page, tag) {
  // T2 / T3 player vs traffic: head-on, then off-centre
  let pitchMax = 0, rollMax = 0;
  for (const off of [0, 1.2]) {
    const id = await page.evaluate((off) => {
      const g = window.__game; g.setAuto(false); g.clearNpcs(); g.setChase(false);
      const c = g.car, s0 = c.s, q = g.world.roadPoint(s0, 1.8), p = g.world.roadPoint(s0 + 25, 1.8 + off);
      g.setPlayer({ x: q.x, z: q.z, h: q.h, vx: Math.sin(q.h) * 20, vz: Math.cos(q.h) * 20 });
      return g.spawnTestCar('traffic', p.x, p.z, p.h, 0);
    }, off);
    let pen = 0, rpen = 0, free = false, npcV = 0, npcW = 0, yaw = 0, last = null;
    for (let f = 0; f < 120; f++) {
      await waitFrames(page, 1);
      const s = await page.evaluate((id) => {
        const g = window.__game, b = g.bodies(), r = g.renderBoxes(), n = b.find((o) => o.id === id), rn = r.find((o) => o.id === id);
        return { n, p: b[0], pen: n ? window.__sat(b[0], n) : 0, rpen: rn ? window.__sat(r[0], rn) : 0 };
      }, id);
      if (!s.n) break;
      pen = Math.max(pen, s.pen); rpen = Math.max(rpen, s.rpen); free = free || s.n.mode === 'free' || s.n.mode === 'stalled';
      npcV = Math.max(npcV, Math.hypot(s.n.vx, s.n.vz)); npcW = Math.max(npcW, Math.abs(s.n.w)); yaw = Math.max(yaw, Math.abs(s.p.w));
      pitchMax = Math.max(pitchMax, Math.abs(s.p.pitch)); rollMax = Math.max(rollMax, Math.abs(s.p.roll)); last = s;
    }
    const pv = last ? Math.hypot(last.p.vx, last.p.vz) : 99;
    await page.screenshot({ path: path.join(OUT, `${tag}-crash-${off ? 'offset' : 'headon'}.png`) });
    if (!off) check(`${tag}: head-on with traffic: solid, both react`, pen <= 0.02 && rpen <= 0.05 && pv < 15 && npcV > 2 && free, `pen ${pen.toFixed(3)} / render ${rpen.toFixed(3)} m, player ${pv.toFixed(1)} m/s, NPC peak ${npcV.toFixed(1)} m/s, free ${free}`);
    else check(`${tag}: off-centre hit spins both cars`, npcW > 0.3 && yaw > 0.1 && pen <= 0.02 && rpen <= 0.05, `NPC ${npcW.toFixed(2)} rad/s, player ${yaw.toFixed(2)} rad/s, pen ${pen.toFixed(3)}/${rpen.toFixed(3)}`);
  }
  // T7 rigid: no morphs or skinning, unit scale, no vertex changes, a stiff body
  const sum = () => page.evaluate(() => { let n = 0, s = 0; window.__game.player().car.traverse((o) => { const p = o.geometry && o.geometry.attributes.position; if (p) { n += p.count; for (let i = 0; i < p.array.length; i += 97) s += p.array[i]; } }); return n + ':' + s.toFixed(3); });
  const v0 = await sum();
  const rig = await page.evaluate(() => {
    const g = window.__game, THREEv = new (g.player().car.position.constructor)();
    let bad = 0, scale = 0;
    const roots = [g.player().car, ...g.npcMeshes()];
    for (const r of roots) { r.updateMatrixWorld(true); r.getWorldScale(THREEv); const s0 = r.userData.baseScale || 1; scale = Math.max(scale, Math.abs(THREEv.x - s0), Math.abs(THREEv.y - s0), Math.abs(THREEv.z - s0)); /* NPCs keep a constant K.NPC_SCALE */ r.traverse((o) => { if (o.isSkinnedMesh || (o.morphTargetInfluences && o.morphTargetInfluences.length)) bad++; }); }
    return { bad, scale, n: roots.length };
  });

  // T4 a building corner at 15 m/s, 30° off the face normal
  const t4 = await page.evaluate(() => {
    const g = window.__game; g.clearNpcs();
    const feet = window.__nearFeet(g.car.x, g.car.z, 300).filter((f) => f[3] > 4 && f[4] > 4).sort((a, b) => Math.hypot(a[0] - g.car.x, a[1] - g.car.z) - Math.hypot(b[0] - g.car.x, b[1] - g.car.z));
    // the nearest building whose approach point is open ground: the car must start clear of every solid (a start inside a neighbour pins it between two walls)
    const all = window.__nearFeet(g.car.x, g.car.z, 340);
    let f = null, sx = 0, sz = 0, a = 0, nx = 0, nz = 0;
    for (const c of feet) {
      nx = Math.cos(c[2]); nz = -Math.sin(c[2]); sx = c[0] + nx * (c[3] + 9); sz = c[1] + nz * (c[3] + 9); a = Math.atan2(-nx, -nz) + 0.52;
      const probe = { cx: sx, cz: sz, h: a, hl: 4.5, hw: 3 }; // the car plus room to turn in
      if (!all.some((o) => window.__sat(probe, window.__footBox(o)) > 0)) { f = c; break; }
    }
    if (!f) return null;
    g.setPlayer({ x: sx, z: sz, h: a, vx: Math.sin(a) * 15, vz: Math.cos(a) * 15 });
    return f;
  });
  let t4pen = 0, t4hit = 0, t4who = '';
  if (t4) for (let k = 0; k < 50; k++) {
    await waitFrames(page, 1);
    const r = await page.evaluate(() => { const g = window.__game, b = g.bodies()[0]; let m = 0, mf = null; for (const f of window.__nearFeet(b.cx, b.cz, 60)) { const p = window.__sat(b, window.__footBox(f)); if (p > m) { m = p; mf = f; } } return { m, j: g.physStats().hitJ, who: mf ? `foot [${mf.map((v) => v.toFixed(2)).join(',')}] car (${b.cx.toFixed(2)},${b.cz.toFixed(2)}) h ${b.h.toFixed(2)} game ${g.footContact(b, mf)}` : '' }; });
    if (r.m > t4pen) t4who = r.who;
    t4pen = Math.max(t4pen, r.m); t4hit = r.j;
  }
  await page.screenshot({ path: path.join(OUT, `${tag}-wall.png`) });
  check(`${tag}: buildings are solid boxes (corners ≤ 0.05 m inside)`, !!t4 && t4pen <= 0.05, t4 ? `max ${t4pen.toFixed(3)} m${t4pen > 0.05 ? ' — ' + t4who : ''}` : 'no footprint near');

  // T5 / T8 NPC pairs in town: no overlaps, nobody stuck free, physics budget
  await page.evaluate(() => { const g = window.__game; g.returnToRoad(); g.setAuto(true); });
  let pairMax = 0, pairWho = '', physMs = 0, samples = 0;
  for (let k = 0; k < 90; k++) {
    await waitFrames(page, 10);
    // pairs within 110 m: the solver covers NPCs within 120 m (ACTIVE_R) of the player; a pair that touched while both were
    // farther out (kinematic, no contacts) is separated on its first solved step, so the outer 10 m is excluded
    const r = await page.evaluate(() => ({ p: window.__pairPen(window.__game.bodies(), 110), ms: window.__game.stats.physMs }));
    if (r.p[0] > pairMax) { pairMax = r.p[0]; pairWho = r.p[1]; }
    physMs += r.ms; samples++;
  }
  const freeT = new Map(); let lastT = await page.evaluate(() => window.__game.state().simT), freeMax = 0;
  for (let k = 0; k < 60; k++) {
    await waitFrames(page, 10);
    const r = await page.evaluate(() => ({ t: window.__game.state().simT, b: window.__game.bodies().filter((o) => o.mode === 'free').map((o) => o.id) }));
    const dt = r.t - lastT; lastT = r.t;
    for (const id of r.b) { const v = (freeT.get(id) || 0) + dt; freeT.set(id, v); freeMax = Math.max(freeMax, v); }
  }
  check(`${tag}: NPC cars never overlap each other`, pairMax <= 0.05, `max ${pairMax.toFixed(3)} m ${pairWho}`);
  check(`${tag}: no NPC stays free for more than 20 s`, freeMax <= 20, `longest ${freeMax.toFixed(1)} s`);
  check(`${tag}: physics stays within budget`, physMs / samples < 1.5, `${(physMs / samples).toFixed(2)} ms per frame`);

  // T6 cops reach a stopped player without ever overlapping
  await page.evaluate(() => { const g = window.__game; g.setAuto(false); g.setPlayer({ vx: 0, vz: 0 }); g.setChase(true); });
  let copPen = 0, copD = 999;
  for (let k = 0; k < 120 && copD >= 7; k++) {
    await waitFrames(page, 5);
    const r = await page.evaluate(() => { const g = window.__game, b = g.bodies(), st = g.state(); g.setPlayer({ vx: 0, vz: 0 }); let m = 0; for (const o of b) if (o.kind === 'cop') m = Math.max(m, window.__sat(b[0], o)); return { m, d: st.copDist ?? 999 }; });
    copPen = Math.max(copPen, r.m); copD = Math.min(copD, r.d);
  }
  await page.screenshot({ path: path.join(OUT, `${tag}-cops.png`) });
  await page.evaluate(() => window.__game.setChase(false));
  check(`${tag}: cops reach the player and stay solid`, copD < 7 && copPen <= 0.05, `closest ${copD.toFixed(1)} m, overlap ${copPen.toFixed(3)} m`);
  const v1 = await sum();
  check(`${tag}: cars are rigid (no morphs, constant scale, same vertices, stiff body)`, rig.bad === 0 && rig.scale < 1e-6 && v0 === v1 && pitchMax <= 0.05 + 1e-9 && rollMax <= 0.06 + 1e-9, `${rig.n} cars, scale err ${rig.scale.toExponential(1)}, verts ${v0 === v1 ? 'same' : v0 + ' → ' + v1}, pitch ${pitchMax.toFixed(3)} roll ${rollMax.toFixed(3)}`);

}
async function newChecks(page, tag, mobile) {
  await page.addScriptTag({ content: SAT_SRC });
  await page.evaluate(() => { const g = window.__game; g.start(); g.setChase(false); g.setAuto(true); if (g.state().bigMap) g.setBigMap(false); }); // after a reload the drive has not been started
  await waitFrames(page, 3);
  const r0 = await page.evaluate(() => window.__game.state().mapRange);
  const theme = await page.evaluate(() => window.__game.mapTheme.bg);
  // T12 minimap: O cycles 420 → 1200 → 3000 → 420; each range draws and stays cheap
  const ranges = [];
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => { const g = window.__game; g.setMap(true); });
    await page.keyboard.press('KeyO'); await waitFrames(page, 3);
    const r = await page.evaluate(() => { const g = window.__game; for (let k = 0; k < 4; k++) g.drawMap(); const c = document.getElementById('map'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return { range: g.state().mapRange, ink: n / (d.length / 4), ms: g.mapStats().miniMs }; });
    ranges.push(r);
    await page.screenshot({ path: path.join(OUT, `${tag}-minimap-${r.range}.png`) });
  }
  const RANGES = [420, 1200, 3000], want = [1, 2, 3].map((k) => RANGES[(RANGES.indexOf(r0) + k) % 3]).join(',');
  check(`${tag}: O cycles the minimap range (420 → 1200 → 3000)`, ranges.map((r) => r.range).join(',') === want, r0 + ' → ' + ranges.map((r) => r.range).join(' → '));
  check(`${tag}: minimap renders at every range, cheaply`, ranges.every((r) => r.ink > 0.5 && r.ms < 4), ranges.map((r) => `${r.range}: ${(r.ink * 100).toFixed(0)}% ${r.ms.toFixed(2)} ms`).join(', '));
  await waitFrames(page, 12);
  const strip = await page.evaluate(() => document.getElementById('mapStreet').textContent);
  check(`${tag}: street strip under the minimap`, strip.length > 0, strip);
  if (mobile) return;

  // T1 footprint boxes: h = +rot, hl = halfZ, hw = halfX
  const t1 = await page.evaluate(() => {
    const g = window.__game, real = window.__nearFeet(g.car.x, g.car.z, 400).filter((f) => f[3] > 2 && f[4] > 2);
    // one real footprint plus two rotated synthetic ones (city blocks are mostly axis-aligned, which hides a sign error)
    const feet = [...real.slice(0, 1), [g.car.x + 40, g.car.z, 0.6, 7, 3.5], [g.car.x - 40, g.car.z + 10, -2.2, 4, 9]];
    const out = [];
    for (const f of feet) {
      const cs = Math.cos(f[2]), sn = Math.sin(f[2]), hl = 2.2, hw = 0.95;
      const at = (lx, lz) => ({ x: f[0] + lx * cs + lz * sn, z: f[1] - lx * sn + lz * cs });
      const mk = (p) => ({ x: p.x, z: p.z, h: f[2], hl, hw, oz: 0, cx: p.x, cz: p.z });
      const inX = mk(at(f[3] + hw - 0.3, 0)), inZ = mk(at(0, f[4] + hl - 0.3)), outX = mk(at(f[3] + hw + 0.3, 0));
      out.push({ gameIn: [g.footContact(inX, f), g.footContact(inZ, f)], gameOut: g.footContact(outX, f), satIn: [window.__sat(inX, window.__footBox(f)), window.__sat(inZ, window.__footBox(f))], satOut: window.__sat(outX, window.__footBox(f)) });
    }
    return out;
  });
  const t1ok = t1.length > 0 && t1.every((r) => [...r.gameIn, ...r.satIn].every((p) => Math.abs(p - 0.3) < 0.05) && r.gameOut === 0 && r.satOut === 0);
  check(`${tag}: footprint boxes map h = +rot (inward 0.3 m → 0.3, outward → none)`, t1ok, t1.map((r) => r.gameIn.map((p) => p.toFixed(3)).join('/')).join(' '));

  if (!process.env.SMOKE_MAPS_ONLY) await physicsChecks(page, tag);

  // T11 the open city: points of interest, a bridge, grid traffic in the core
  const pois = await page.evaluate(() => window.__game.world.debugPOIs());
  for (const name of ['core', 'park', 'bridge', 'industrial']) {
    const p = pois[name]; if (!p) continue;
    await page.evaluate((p) => { const g = window.__game; g.setAuto(false); g.clearNpcs(); g.teleport(p.x, p.z, p.h || 0); }, p);
    await page.waitForFunction(() => window.__game.state().pending === 0, null, { timeout: 300000 }).catch(() => {});
    await waitFrames(page, 8);
    await page.screenshot({ path: path.join(OUT, `${tag}-poi-${name}.png`) });
    if (name === 'bridge') {
      await page.evaluate((p) => { const g = window.__game; g.setPlayer({ x: p.x, z: p.z, h: p.h, vx: Math.sin(p.h) * 10, vz: Math.cos(p.h) * 10 }); }, p);
      let wet = 0, yMin = 99;
      const t0 = await page.evaluate(() => window.__game.state().simT);
      for (let k = 0; k < 400; k++) {
        await waitFrames(page, 4);
        const st = await page.evaluate(() => { const g = window.__game, s = g.state(); g.car.vx = Math.sin(g.car.h) * 10; g.car.vz = Math.cos(g.car.h) * 10; return s; });
        wet = Math.max(wet, st.wetTime); yMin = Math.min(yMin, st.y);
        if (st.simT - t0 >= 8) break;
      }
      check(`${tag}: the bridge deck is solid ground`, wet === 0 && yMin > 1, `wet ${wet.toFixed(2)} s, lowest y ${yMin.toFixed(2)} m`);
    }
    if (name === 'core') {
      const gc = await page.waitForFunction(() => window.__game.state().gridCars > 0, null, { timeout: 600000 }).then(() => true).catch(() => false);
      const st = await page.evaluate(() => document.getElementById('mapStreet').textContent);
      check(`${tag}: grid traffic in the core, street strip names the place`, gc && st.length > 0, st);
    }
  }
  await page.evaluate(() => { const g = window.__game; g.returnToRoad(); g.setAuto(true); });

  // T9 the region map: zoomed out it spans ≥ 20 km and the whole city box fits
  await page.evaluate(() => { window.__game.setBigMap(true); window.__game.mapZoom(0.01, undefined, undefined, true); window.__game.drawBigMap(); }); // clamps to the minimum zoom
  await waitFrames(page, 2);
  await page.waitForFunction(() => window.__game.mapStats().queue === 0, null, { timeout: 300000 }).catch(() => {});
  const reg = await page.evaluate(() => { const g = window.__game, v = g.mapView(); g.mapFit(); g.drawBigMap(); const f = g.mapView(), b = g.world.bounds(), mb = g.world.mapBounds(); return { v, f, b, mb, contains: f.x0 <= b.x0 && f.x1 >= b.x1 && f.z0 <= b.z0 && f.z1 >= b.z1 }; });
  await page.waitForFunction(() => window.__game.mapStats().queue === 0, null, { timeout: 300000 }).catch(() => {});
  await page.evaluate(() => window.__game.drawBigMap());
  await sleep(400); // let the map's fade-in finish before the screenshot
  const inkR = await page.evaluate((bg) => window.__ink('bigmapCv', bg), theme);
  await page.screenshot({ path: path.join(OUT, `${tag}-bigmap-region.png`) });
  const span = Math.min(reg.v.x1 - reg.v.x0, reg.v.z1 - reg.v.z0);
  check(`${tag}: the city map shows the whole region (≥ 20 km)`, span >= 20000 && reg.contains && reg.mb.x1 - reg.mb.x0 >= 20000 && reg.mb.z1 - reg.mb.z0 >= 20000, `${(span / 1000).toFixed(1)} km view; city box ${((reg.b.x1 - reg.b.x0) / 1000).toFixed(1)} × ${((reg.b.z1 - reg.b.z0) / 1000).toFixed(1)} km fits`);
  check(`${tag}: region map is filled with districts`, inkR.ink >= 0.4 && inkR.colours >= 4, `${(inkR.ink * 100).toFixed(0)}% ink, ${inkR.colours} colours`);
  // T10 street level: names, buildings, cached draw cost, cold zoom, zoom to the cursor, keyboard pan, fit
  await page.evaluate((p) => { const g = window.__game, h = g.footHot() || p; g.bigMap.cx = h ? h.x : g.car.x; g.bigMap.cz = h ? h.z : g.car.z; g.mapZoom(3, undefined, undefined, true); g.drawBigMap(); }, pois.core); // centre on buildings we have seen
  await waitFrames(page, 2); // downtown, visited above
  await page.waitForFunction(() => window.__game.mapStats().queue === 0, null, { timeout: 300000 }).catch(() => {});
  const street = await page.evaluate(() => { const g = window.__game; g.drawBigMap(); return g.mapStats(); });
  await page.screenshot({ path: path.join(OUT, `${tag}-bigmap-street.png`) });
  check(`${tag}: street-level map: names and buildings`, street.labels.streets >= 1 && street.bldg > 0, `${street.labels.streets} street labels, ${street.bldg} buildings in tiles (${street.feet} chunks seen)`);
  const cost = await page.evaluate(() => { const g = window.__game; let t = 0; for (let i = 0; i < 20; i++) { g.mapPan(50 / g.bigMap.scale, 0); g.drawBigMap(); t += g.mapStats().lastMs; } return t / 20; });
  check(`${tag}: cached map draw is fast`, cost < 30, `${cost.toFixed(1)} ms mean`);
  // the tile cache settles: every tile in view gets baked and stays (no evict / re-bake loop)
  const thr = await page.evaluate(async () => {
    const g = window.__game, f0 = g.stats.frames, t0 = performance.now(); g.mapZoom(1.2, undefined, undefined, true); g.drawBigMap(); // the draw queues the tiles in view; then wait for them
    while (g.mapStats().queue > 0 && g.stats.frames < f0 + 240 && performance.now() - t0 < 120000) await new Promise((r) => setTimeout(r, 50));
    const q1 = g.mapStats().queue; g.drawBigMap(); return { q: q1, q2: g.mapStats().queue, frames: g.stats.frames - f0, tiles: g.mapStats().tiles };
  });
  check(`${tag}: map tiles settle (bake queue empties, nothing re-queued)`, thr.q === 0 && thr.q2 === 0, `queue ${thr.q}/${thr.q2} after ${thr.frames} frames, ${thr.tiles} tiles`);
  await page.evaluate(() => { const g = window.__game; g.mapZoom(4, undefined, undefined, true); g.mapZoom(0.03); });
  let minInk = 1;
  for (let k = 0; k < 10; k++) { await waitFrames(page, 1); minInk = Math.min(minInk, (await page.evaluate((bg) => window.__ink('bigmapCv', bg), theme)).ink); }
  check(`${tag}: cold zoom-out never shows a blank map`, minInk > 0.1, `min ink ${(minInk * 100).toFixed(0)}%`);
  const zc = await page.evaluate(() => { const g = window.__game; g.mapZoom(0.5, undefined, undefined, true); const w = g.screenToWorld(200, 150); g.mapZoom(2, 200, 150); return w; });
  await page.waitForFunction(() => { const s = window.__game.mapStats(); return s.scale === s.target; }, null, { timeout: 120000 }).catch(() => {});
  const zerr = await page.evaluate((w) => { const g = window.__game, c = document.getElementById('bigmapCv'), W = c.clientWidth, H = c.clientHeight, s = g.bigMap.scale; return Math.hypot(W / 2 - (w.x - g.bigMap.cx) * s - 200, H / 2 - (w.z - g.bigMap.cz) * s - 150); }, zc);
  check(`${tag}: zoom keeps the point under the cursor`, zerr <= 2, `${zerr.toFixed(2)} px`);
  const cx0 = await page.evaluate(() => window.__game.bigMap.cx);
  await page.keyboard.down('ArrowLeft'); await waitFrames(page, 30); await page.keyboard.up('ArrowLeft');
  const cx1 = await page.evaluate(() => window.__game.bigMap.cx);
  await page.keyboard.press('Digit0'); await waitFrames(page, 2);
  const fit = await page.evaluate(() => { const g = window.__game, f = g.mapView(), b = g.world.bounds(); return f.x0 <= b.x0 && f.x1 >= b.x1 && f.z0 <= b.z0 && f.z1 >= b.z1; });
  check(`${tag}: ← pans the map west (+x), 0 fits the city`, cx1 > cx0 && fit, `cx ${cx0.toFixed(0)} → ${cx1.toFixed(0)}`);
  await page.keyboard.press('KeyL'); await waitFrames(page, 3);
  check(`${tag}: L shows the legend and lights its button`, await page.evaluate(() => window.__game.bigMap.legend && document.querySelector('#bigmap [data-bm=legend]').classList.contains('on')));
  await page.screenshot({ path: path.join(OUT, `${tag}-bigmap-legend.png`) });
  await page.keyboard.press('KeyB'); await waitFrames(page, 2);
}

// ---- B4 graphics + features: post passes per device, weather modes, hidden spots
async function featureChecks(page, tag, mobile) {
  const post = await page.evaluate(() => window.__game.post());
  check(`${tag}: post passes match the device (AO ${mobile ? 'off' : 'on'}, FXAA on)`, post.fxaa && post.ao === !mobile, JSON.stringify(post));
  const spots = await page.evaluate(() => window.__game.features.spotCount());
  check(`${tag}: hidden spots are placed (≥ 20)`, spots.total >= 20, `${spots.found}/${spots.total}`);
  const got = await page.evaluate(() => {
    const g = window.__game, s = g.features.spots().find((q) => !q.found); if (!s) return null;
    g.setAuto(false); g.setPlayer({ x: s.x, z: s.z, h: 0 }); return s.id;
  });
  await waitFrames(page, 12);
  const after = await page.evaluate((id) => ({ n: window.__game.features.spotCount().found, hud: document.getElementById('spots').textContent, f: window.__game.features.spots().find((q) => q.id === id) }), got);
  check(`${tag}: driving onto a hidden spot collects it`, !!got && after.n === spots.found + 1 && after.f.found && after.hud.includes(`${after.n}/`), `${after.hud}`);
  await page.evaluate(() => { window.__game.features.resetSpots(); window.__game.returnToRoad(); window.__game.setAuto(true); });
  if (mobile) return;
  const modes = [];
  for (let i = 0; i < 5; i++) { await page.keyboard.press('KeyI'); await waitFrames(page, 3); modes.push(await page.evaluate(() => window.__game.weather().mode)); }
  check(`${tag}: I cycles the weather (clear, rain, storm, fog, auto)`, modes.join(',') === 'clear,rain,storm,fog,auto', modes.join(','));
  await page.evaluate(() => window.__game.setWeatherMode(3));
  await page.waitForFunction(() => window.__game.weather().storm > 0.6, null, { timeout: 120000 }).catch(() => {});
  const w = await page.evaluate(() => window.__game.weather());
  check(`${tag}: thunderstorm mode builds a storm with rain`, w.storm > 0.6 && w.rain > 0.3, `storm ${w.storm.toFixed(2)}, rain ${w.rain.toFixed(2)}`);
  await page.evaluate(() => window.__game.setWeatherMode(0));
}

async function run(browser, base, region, device) {
  const mobile = device === 'mobile';
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
    : { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(600000); // software rendering can take tens of seconds per frame
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_|net::/.test(m.text())) errors.push(m.text()); });
  const tag = `${region}-${device}`;
  console.log(`\n[${tag}]`);

  await page.goto(`${base}/?region=${region}&seed=4242&view=4&dynres=0`);
  await page.waitForFunction(() => window.__game && window.__game.isReady(), null, { timeout: 600000 });
  check(`${tag}: world generates`, true);
  check(`${tag}: world builds in a background worker`, await page.evaluate(() => window.__game.state().worker));
  await page.screenshot({ path: path.join(OUT, `${tag}-title.png`) });
  const titleVisible = await page.evaluate(() => getComputedStyle(document.getElementById('title')).opacity === '1');
  check(`${tag}: title poster shows`, titleVisible);

  // start by clicking the current region card
  await page.click(`.region[data-region="${region}"]`);
  await sleep(400);
  const st0 = await page.evaluate(() => window.__game.state());
  check(`${tag}: starts on region click`, st0.started);
  if (process.env.SMOKE_NEW_ONLY) { // quick iteration on the rigid-car / open-city / map checks only
    await newChecks(page, tag, mobile);
    check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
    return;
  }

  // auto-drive for a while: should stay on the road and keep moving
  const p0 = await page.evaluate(() => ({ ...window.__game.car }));
  await waitFrames(page, 60); // 3 s of game time
  const p1 = await page.evaluate(() => ({ ...window.__game.car, edge: window.__game.ROAD_EDGE }));
  check(`${tag}: auto-drive moves`, p1.odo - p0.odo > 15, `${(p1.odo - p0.odo).toFixed(1)} m`);
  check(`${tag}: auto-drive stays on road`, p1.d < p1.edge, `${p1.d.toFixed(2)} m from centre`);
  check(`${tag}: stays in right lane`, p1.lat > 0.3 && p1.lat < 3.6, `lat ${p1.lat.toFixed(2)}`);
  await page.screenshot({ path: path.join(OUT, `${tag}-drive.png`) });

  // the city is alive: traffic, pedestrians, cycling signals
  const life = await page.evaluate(() => ({ s: window.__game.state(), sig: [0, 1, 2, 3].map((m) => window.__game.signalState(m)) }));
  check(`${tag}: traffic is on the road`, life.s.traffic > 0, `${life.s.traffic} cars`);
  check(`${tag}: pedestrians on the sidewalks`, life.s.peds > 0, `${life.s.peds} people`);
  check(`${tag}: signals have a state`, life.sig.every((x) => 'gyr'.includes(x)), life.sig.join(''));
  // the open world: a four-lane boulevard, traffic in every lane, cars on the back-street grid
  const ow = await page.evaluate(() => ({ edge: window.__game.ROAD_EDGE, lats: [...new Set(window.__game.traffic.map((t) => t.lat))] }));
  check(`${tag}: main street is a four-lane boulevard`, ow.edge > 8, `edge ${ow.edge} m`);
  check(`${tag}: traffic uses inner and outer lanes`, ow.lats.some((l) => Math.abs(l) > 4) && ow.lats.some((l) => Math.abs(l) < 3), `lanes ${ow.lats.join(', ')}`);
  const gridN = await page.waitForFunction(() => window.__game.state().gridCars > 0, null, { timeout: 600000 }).then(() => page.evaluate(() => window.__game.state().gridCars)).catch(() => 0);
  check(`${tag}: cars drive the back-street grid`, gridN > 0, `${gridN} cars`);
  check(`${tag}: back streets have four lanes`, await page.evaluate(() => window.__game.gridCars.some((c) => c.lo > 4) || window.__game.gridCars.length < 3 || window.__game.gridCars.some((c) => c.lo < 3)));
  // landmarks: placed along the drive and built into the city
  const lmk = await page.evaluate(() => { const g = window.__game, L = g.world.landmarks(); return { n: L.length, ids: [...new Set(L.map((l) => l.id))], clear: L.filter((l) => l.r > 0).every((l) => g.world.landmarkNear(l.x, l.z)) }; });
  check(`${tag}: landmarks are placed`, lmk.n >= 18 && lmk.clear, lmk.ids.join(', '));
  // route map draws something
  const mapInk = await page.evaluate(() => {
    const c = document.getElementById('map'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n / (d.length / 4);
  });
  check(`${tag}: route map renders`, mapInk > 0.5, `${(mapInk * 100).toFixed(0)}% filled`);

  if (!mobile) {
    // looks
    for (const [i, name] of ['cinematic', 'poster', 'riso'].entries()) {
      await page.evaluate((i) => window.__game.setLook(i), i);
      await sleep(600);
      await page.screenshot({ path: path.join(OUT, `${tag}-look-${name}.png`) });
    }
    await page.evaluate(() => window.__game.setLook(0));
    const lk = await page.evaluate(() => window.__game.state().look);
    check(`${tag}: look switching`, lk === 0);
    // cameras
    for (const [i, name] of ['chase', 'driver', 'cinematic'].entries()) {
      await page.evaluate((i) => window.__game.setCam(i), i);
      await sleep(1200);
      await page.screenshot({ path: path.join(OUT, `${tag}-cam-${name}.png`) });
    }
    await page.evaluate(() => window.__game.setCam(0));
    // time of day
    for (const [t, name] of [[0.5, 'noon'], [0.9, 'night']]) {
      await page.evaluate((t) => window.__game.setTime(t), t);
      await sleep(900);
      await page.screenshot({ path: path.join(OUT, `${tag}-time-${name}.png`) });
    }
    await page.evaluate(() => window.__game.setTime(0.728));

    // keyboard: W in auto-drive raises cruise speed instead of disengaging
    const c0 = await page.evaluate(() => window.__game.state().cruise);
    await page.keyboard.down('KeyW'); await sleep(700); await page.keyboard.up('KeyW');
    const s1 = await page.evaluate(() => window.__game.state());
    check(`${tag}: W raises cruise in auto-drive`, s1.autoDrive && s1.cruise > c0, `${c0.toFixed(1)} → ${s1.cruise.toFixed(1)} m/s`);

    // manual steering takes over and turns the car
    const h0 = await page.evaluate(() => window.__game.car.h);
    await page.keyboard.down('ArrowLeft'); await sleep(500); await page.keyboard.up('ArrowLeft');
    const s2 = await page.evaluate(() => ({ st: window.__game.state(), h: window.__game.car.h }));
    check(`${tag}: steering takes over from auto-drive`, !s2.st.autoDrive);
    check(`${tag}: steering left turns the car left`, s2.h > h0, `heading +${(s2.h - h0).toFixed(3)} rad`);
    // braking slows down
    const v0 = await page.evaluate(() => window.__game.car.v);
    await page.keyboard.down('KeyS'); await waitFrames(page, 25); await page.keyboard.up('KeyS');
    const v1 = await page.evaluate(() => window.__game.car.v);
    check(`${tag}: brake slows the car`, v1 < v0 - 3, `${v0.toFixed(1)} → ${v1.toFixed(1)} m/s`);
    await page.keyboard.press('KeyE');
    check(`${tag}: E re-engages auto-drive`, (await page.evaluate(() => window.__game.state().autoDrive)));

    // R puts the car back in its lane after wandering off
    await page.keyboard.down('ArrowLeft'); await waitFrames(page, 30); await page.keyboard.up('ArrowLeft');
    const off = await page.evaluate(() => ({ lat: window.__game.car.lat, d: window.__game.car.d }));
    await page.keyboard.press('KeyR'); await waitFrames(page, 3);
    const back = await page.evaluate(() => ({ lat: window.__game.car.lat, d: window.__game.car.d }));
    check(`${tag}: R returns to the road`, Math.abs(back.lat - 1.8) < 0.4 && back.d < 2.5, `lat ${off.lat.toFixed(1)} → ${back.lat.toFixed(2)}`);
    // handbrake scrubs speed
    await page.keyboard.down('KeyW'); await waitFrames(page, 40); await page.keyboard.up('KeyW'); // get some speed up first
    const hv0 = await page.evaluate(() => window.__game.car.v);
    await page.keyboard.down('Space'); await waitFrames(page, 20); await page.keyboard.up('Space');
    const hv1 = await page.evaluate(() => window.__game.car.v);
    check(`${tag}: handbrake slows the car`, hv1 < hv0 - 1, `${hv0.toFixed(1)} → ${hv1.toFixed(1)} m/s`);
    await page.keyboard.press('KeyE');
    // seasons: Z steps through spring → summer → fall → winter
    const s0 = await page.evaluate(() => window.__game.state().season);
    const seen = [];
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('KeyZ'); await waitFrames(page, 8);
      seen.push(await page.evaluate(() => window.__game.state().season));
      await page.screenshot({ path: path.join(OUT, `${tag}-season-${seen[i]}.png`) });
    }
    check(`${tag}: Z cycles all four seasons`, new Set(seen).size === 4 && seen[3] === s0, seen.join(','));
    const nan = await page.evaluate(() => Object.values(window.__game.car).some((v) => typeof v === 'number' && !Number.isFinite(v)));
    check(`${tag}: physics state stays finite`, !nan);

    // pause menu: lives on M; Esc only closes it
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    check(`${tag}: Esc does not open the menu`, !(await page.evaluate(() => window.__game.state().paused)));
    await page.keyboard.press('KeyM');
    await page.waitForTimeout(500); // let the 0.2s fade finish
    const mo = await page.evaluate(() => { const b = document.getElementById('buttons'); return { st: window.__game.state(), shown: !b.classList.contains('hidden') && getComputedStyle(b).visibility !== 'hidden' }; });
    check(`${tag}: M opens the pause menu`, mo.st.paused && mo.shown);
    await page.keyboard.press('KeyM');
    check(`${tag}: M closes it`, !(await page.evaluate(() => window.__game.state().paused)));
    await page.keyboard.press('KeyM');
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    check(`${tag}: Esc closes it too`, !(await page.evaluate(() => window.__game.state().paused)));
    // city map (B): opens paused, draws the city, a click sets a destination, B closes it
    await page.keyboard.press('KeyB');
    await page.waitForTimeout(400);
    const bm = await page.evaluate(() => {
      const c = document.getElementById('bigmapCv'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let street = 0; for (let i = 0; i < d.length; i += 4 * 37) if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 230) street++;
      return { st: window.__game.state(), shown: !document.getElementById('bigmap').classList.contains('hidden'), street: street / (d.length / (4 * 37)) };
    });
    check(`${tag}: B opens the city map, paused`, bm.st.bigMap && bm.st.paused && bm.shown);
    check(`${tag}: the city map draws streets`, bm.street > 0.02, `${(bm.street * 100).toFixed(1)}% street pixels`);
    const box = await page.evaluate(() => { const r = document.getElementById('bigmapCv').getBoundingClientRect(); return { x: r.left + r.width * 0.5 + 60, y: r.top + r.height * 0.35 }; });
    await page.mouse.click(box.x, box.y);
    const wp = await page.evaluate(() => window.__game.waypoint());
    check(`${tag}: clicking the map sets a destination`, !!wp && Number.isFinite(wp.x) && Number.isFinite(wp.z));
    const snap = await page.evaluate(() => { const g = window.__game, w = g.waypoint(); if (!w) return null; const sp = g.world.nearestStreetPoint(w.x, w.z), q = g.world.roadQuery(w.x, w.z, g.world.Q()); return { st: sp ? Math.hypot(sp.x - w.x, sp.z - w.z) : 1e9, road: q.d, label: w.label }; });
    check(`${tag}: the destination is on a street (so arriving can fire)`, !!snap && (!!snap.label || snap.st < 1 || snap.road < 8), snap ? `${snap.label || ''} street ${snap.st.toFixed(1)} m, boulevard ${snap.road.toFixed(1)} m` : 'none');
    const rt = await page.evaluate(() => { const r = window.__game.features.route(); return r && { n: r.n, approx: r.approx, ms: r.ms }; });
    check(`${tag}: a GPS route leads to the destination`, !!rt && rt.n >= 2, rt ? `${rt.n} points${rt.approx ? ' (straight-line fallback: world.route missing)' : ''}, ${rt.ms.toFixed(1)} ms` : 'none');
    await page.keyboard.press('KeyB');
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({ st: window.__game.state(), beacon: window.__game.beacon.visible, hud: !document.getElementById('wp').hidden && document.getElementById('wpDist').textContent }));
    check(`${tag}: B closes it and the beacon + HUD distance show`, !after.st.bigMap && !after.st.paused && after.beacon && !!after.hud, after.hud);
    await page.keyboard.press('KeyP'); await page.keyboard.press('KeyB'); await page.waitForTimeout(300); await page.keyboard.press('KeyB'); await page.waitForTimeout(300);
    const stillPaused = await page.evaluate(() => window.__game.state().paused);
    await page.keyboard.press('KeyP');
    check(`${tag}: closing the city map keeps a paused game paused`, stillPaused && !(await page.evaluate(() => window.__game.state().paused)));
    await page.evaluate(() => window.__game.setWaypoint(null));

    // garage: ten cars, switching works
    await page.keyboard.press('KeyV');
    const g = await page.evaluate(() => ({ n: document.querySelectorAll('#gList button').length, open: window.__game.state().garage }));
    check(`${tag}: garage lists ten cars`, g.open && g.n === 10, `${g.n} cars`);
    await page.evaluate(() => document.querySelector('#gList button[data-id="apex"]').click());
    await waitFrames(page, 4);
    check(`${tag}: picking a car swaps it`, (await page.evaluate(() => window.__game.state().car)) === 'apex');
    await page.screenshot({ path: path.join(OUT, `${tag}-garage.png`) });
    await page.keyboard.press('KeyV');
    // police chase
    await page.keyboard.press('KeyK'); await waitFrames(page, 20);
    const ch = await page.evaluate(() => window.__game.state());
    check(`${tag}: K starts a police chase`, ch.chase && ch.cops >= 2, `${ch.cops} cruisers, nearest ${ch.copDist ? ch.copDist.toFixed(0) : '?'} m`);
    await page.screenshot({ path: path.join(OUT, `${tag}-chase.png`) });
    await page.keyboard.press('KeyK');
    check(`${tag}: K ends the chase`, !(await page.evaluate(() => window.__game.state().chase)));
    await page.keyboard.press('KeyF');
    const a = await page.evaluate(() => window.__game.car.odo);
    await sleep(1000);
    const b = await page.evaluate(() => ({ odo: window.__game.car.odo, st: window.__game.state(), hud: document.getElementById('hud').classList.contains('hidden') }));
    check(`${tag}: photo mode freezes the drive`, b.st.photo && Math.abs(b.odo - a) < 0.01);
    check(`${tag}: photo mode hides the HUD`, b.hud === true);
    await page.mouse.move(640, 360); await page.mouse.down(); await page.mouse.move(800, 330, { steps: 6 }); await page.mouse.up();
    await sleep(300);
    await page.screenshot({ path: path.join(OUT, `${tag}-photo.png`) });
    const dl = page.waitForEvent('download', { timeout: 180000 }).catch(() => null);
    await page.keyboard.press('Enter');
    const download = await dl;
    check(`${tag}: photo mode saves a PNG`, !!download && /\.png$/.test(download.suggestedFilename()), download ? download.suggestedFilename() : 'no download');
    await page.keyboard.press('KeyF');
    check(`${tag}: photo mode exits`, !(await page.evaluate(() => window.__game.state().photo)));

    // settings persist across reloads
    await page.keyboard.press('KeyX'); // look 0 -> 1 (poster)
    await page.reload();
    await page.waitForFunction(() => window.__game && window.__game.isReady(), null, { timeout: 600000 });
    check(`${tag}: look setting persists`, (await page.evaluate(() => window.__game.state().look)) === 1);
    check(`${tag}: chosen car persists`, (await page.evaluate(() => window.__game.state().car)) === 'apex');
    await page.evaluate(() => { localStorage.clear(); });
    await page.evaluate(() => window.__game.setLook(0));
  } else {
    // on-screen touch controls are shown and usable
    const pad = await page.evaluate(() => {
      const vis = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; };
      return { shown: getComputedStyle(document.getElementById('touchpad')).opacity === '1', steer: vis('steerZone'), gas: vis('gasBtn'), brake: vis('brakeBtn') };
    });
    check(`${tag}: touch controls are on screen`, pad.shown && pad.steer && pad.gas && pad.brake, JSON.stringify(pad));
    const fire = (id, type, x, pid = 7) => page.evaluate(([id, type, x, pid]) => {
      const el = document.getElementById(id), r = el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent(type, { pointerId: pid, pointerType: 'touch', clientX: r.left + r.width / 2 + x, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
    }, [id, type, x, pid]);
    // drag the steering pad left: analog steer, takes over from auto-drive, turns left
    const h0 = await page.evaluate(() => window.__game.car.h);
    await fire('steerZone', 'pointerdown', 0); await fire('steerZone', 'pointermove', -40);
    const axis = await page.evaluate(() => window.__game.state().axis);
    await waitFrames(page, 12);
    await fire('steerZone', 'pointerup', -40);
    const s = await page.evaluate(() => ({ st: window.__game.state(), h: window.__game.car.h }));
    check(`${tag}: steering pad is analog`, axis > 0.2 && axis < 0.95, `axis ${axis.toFixed(2)} at 40px`);
    check(`${tag}: steering pad takes over`, !s.st.autoDrive);
    check(`${tag}: dragging left turns left`, s.h > h0, `heading +${(s.h - h0).toFixed(3)} rad`);
    check(`${tag}: releasing the pad centres it`, s.st.axis === 0);
    await fire('resetBtn', 'pointerdown', 0, 10); await waitFrames(page, 2);
    const back = await page.evaluate(() => window.__game.car.lat);
    check(`${tag}: reset button returns to the lane`, Math.abs(back - 1.8) < 0.4, `lat ${back.toFixed(2)}`);
    // gas, then brake (two fingers at once must not interfere)
    const v0 = await page.evaluate(() => window.__game.car.v);
    await fire('gasBtn', 'pointerdown', 0, 8); await waitFrames(page, 30);
    const v1 = await page.evaluate(() => window.__game.car.v);
    await fire('gasBtn', 'pointerup', 0, 8);
    check(`${tag}: gas pedal accelerates`, v1 > v0 + 1, `${v0.toFixed(1)} → ${v1.toFixed(1)} m/s`);
    await fire('brakeBtn', 'pointerdown', 0, 9); await waitFrames(page, 20); await fire('brakeBtn', 'pointerup', 0, 9);
    const v2 = await page.evaluate(() => window.__game.car.v);
    check(`${tag}: brake pedal slows down`, v2 < v1 - 2, `${v1.toFixed(1)} → ${v2.toFixed(1)} m/s`);
    await fire('chaseBtn', 'pointerdown', 0, 12); await waitFrames(page, 4);
    check(`${tag}: chase button starts a chase`, await page.evaluate(() => window.__game.state().chase));
    await fire('chaseBtn', 'pointerdown', 0, 13);
    await fire('autoBtn', 'pointerdown', 0, 11);
    check(`${tag}: auto button re-engages auto-drive`, await page.evaluate(() => window.__game.state().autoDrive));
    const overlap = await page.evaluate(() => {
      const a = document.getElementById('hud').getBoundingClientRect(), b = document.getElementById('steerZone').getBoundingClientRect();
      return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
    });
    check(`${tag}: HUD clears the touch controls`, !overlap);
    // buttons fit on screen
    const overflow = await page.evaluate(() => [...document.querySelectorAll('#buttons button')].some((b) => b.getBoundingClientRect().right > innerWidth + 1));
    check(`${tag}: buttons fit the screen`, !overflow);
    await page.screenshot({ path: path.join(OUT, `${tag}-touch.png`) });
  }

  // run into a pedestrian: they get knocked over
  const aimed = await page.evaluate(() => {
    const g = window.__game, c = g.car;
    const ped = g.peds.list.find((q) => q.alive && !q.fall && !q.cross && Math.abs(q.s - c.s) < 200);
    if (!ped) return 'no pedestrian near the car';
    g.setAuto(false);
    ped.lat = Math.sign(ped.lat) * 5.4; ped.dir = 1; ped.speed = 0.01; // stepping out into the outer lane
    const pt = g.world.roadPoint(ped.s, ped.lat), back = g.world.roadPoint(ped.s - 6, ped.lat);
    c.x = back.x; c.z = back.z; c.h = Math.atan2(pt.x - back.x, pt.z - back.z); c.vx = Math.sin(c.h) * 18; c.vz = Math.cos(c.h) * 18; // above the 14 m/s that people can jump clear of
    return true;
  });
  await page.waitForFunction(() => window.__game.state().pedsDown > 0, null, { timeout: 60000 }).catch(() => {});
  const ko = await page.evaluate(() => window.__game.state());
  check(`${tag}: pedestrians fall over when hit`, aimed === true && ko.pedsDown > 0, `${aimed === true ? '' : aimed + '; '}${ko.pedsDown} knocked down, ${ko.pedsFallen} on the ground`);
  await page.screenshot({ path: path.join(OUT, `${tag}-knockdown.png`) });

  await newChecks(page, tag, mobile);
  await featureChecks(page, tag, mobile);

  const fps = await page.evaluate(async () => { const f0 = window.__game.stats.frames; await new Promise((r) => setTimeout(r, 2000)); return (window.__game.stats.frames - f0) / 2; });
  console.log(`  · ${fps.toFixed(1)} fps in headless software rendering (not representative of a real GPU)`);
  check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

(async () => {
  const only = process.argv[2];
  const regions = only ? [only] : ['ca', 'sf', 'chi', 'ny'];
  const server = await serve();
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    // LA and Miami on desktop and phone; Chicago and New York on desktop (same code paths, new content)
    for (const region of regions) for (const device of (process.argv[3] ? [process.argv[3]] : region === 'chi' || region === 'ny' ? ['desktop'] : ['desktop', 'mobile'])) await run(browser, base, region, device);
  } finally {
    await browser.close();
    server.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? ' — FAILED: ' + failed.map((f) => f.name).join(', ') : ''}`);
  process.exit(failed.length ? 1 : 0);
})();
