// city-textures.js — B2: facade / shop canvas textures and the interior-mapping facade shader patch.
// Main thread only (game.js); it uses canvas. Deterministic (own mulberry32), no Math.random.
//
// facadeTextures(THREE, style, region) → { map, rough, lit } (map.alpha < 0.75 marks glass for the shader)
// shopTexture(THREE, region) → CanvasTexture of street-level shop interiors
// patchFacadeMaterial(THREE, mat, U) → onBeforeCompile: interior mapping + night rooms (chains existing hooks)
import { WIN, TEX, LIT } from './city-style.js';

const FACADE = { deco: [3.0, 3.4], condo: [3.6, 3.2], tower: [1.6, 3.8], house: [3.0, 3.0], brick: [2.4, 3.4] }; // = gen.js FACADE (bay m, floor m)
function rng(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function canvas(w, h) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv; }
function tex(THREE, cv, srgb, aniso = 8) {
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
  return t;
}
const rgba = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;
function noise(g, r, x, y, w, h, n, a, s0 = 1, s1 = 3, dark = true) {
  for (let i = 0; i < n; i++) { const v = dark ? (r() * 90) | 0 : 160 + ((r() * 95) | 0), s = s0 + r() * (s1 - s0); g.fillStyle = rgba(v, v, v, a * (0.4 + r() * 0.6)); g.fillRect(x + r() * w, y + r() * h, s, s); }
}

// ---------------------------------------------------------------------------
// Facades: 8 bays × 8 floors per tile
// ---------------------------------------------------------------------------
export function facadeTextures(THREE, style, region) {
  if (typeof document === 'undefined' || !WIN[style]) return null;
  const flav = (TEX[region] || TEX.sf)[style] || 'stucco';
  const N = 1024, cw = N / 8, fh = N / 8, r = rng(style.length * 977 + style.charCodeAt(0) * 31 + flav.length * 7 + (region || '').length * 131);
  const [wx, wy, ww, wh] = WIN[style];
  const litFrac = LIT[region] || 0.42;
  const cells = [];
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    cells.push({ i, j, lit: r() < litFrac, warm: r(), blind: r(), ac: (region === 'ny' || region === 'chi') && (flav === 'brick' || flav === 'stone') && r() < 0.16, port: flav === 'deco' && i % 4 === 3 && r() < 0.5, shut: r() });
  }
  const rect = (c) => [c.i * cw + wx * cw, c.j * fh + wy * fh, ww * cw, wh * fh];
  const glassCv = canvas(N, N), gm = glassCv.getContext('2d'); // glass mask: white = glass
  gm.fillStyle = '#000'; gm.fillRect(0, 0, N, N); gm.fillStyle = '#fff';
  const mapCv = canvas(N, N), g = mapCv.getContext('2d');
  // --- wall material
  const wallBase = { stucco: '#f3f0ea', deco: '#f6f3ee', condo: '#f2f1ee', glass: '#d4dade', whiteglass: '#f4f4f2', steel: '#4a4e54', stone: '#ece6da', brick: '#f0e6dc' }[flav];
  g.fillStyle = wallBase; g.fillRect(0, 0, N, N);
  if (flav === 'brick') { // running bond: per-brick tone variation, recessed mortar
    const bh = 9, bw = 22;
    for (let y = 0, row = 0; y < N; y += bh, row++) {
      for (let x = -((row % 2) * bw) / 2; x < N; x += bw) {
        const v = r(), tone = 205 + v * 45, burnt = r() < 0.08 ? 0.75 : 1;
        g.fillStyle = rgba(tone * burnt, (tone - 18 - v * 20) * burnt, (tone - 30 - v * 25) * burnt); g.fillRect(x + 1, y + 1, bw - 2, bh - 2);
      }
      g.fillStyle = 'rgba(255,250,240,.55)'; g.fillRect(0, y, N, 1);
    }
    noise(g, r, 0, 0, N, N, 9000, 0.05, 1, 2);
  } else if (flav === 'stone') { // limestone ashlar
    for (let y = 0, row = 0; y < N; y += 16, row++) {
      for (let x = (row % 2) * 24; x < N + 48; x += 48) { const t = 225 + r() * 22; g.fillStyle = rgba(t, t - 6, t - 16); g.fillRect(x - 48 + 1, y + 1, 46, 14); }
      g.fillStyle = 'rgba(90,80,70,.25)'; g.fillRect(0, y, N, 1);
    }
    noise(g, r, 0, 0, N, N, 7000, 0.05, 1, 3);
  } else if (flav === 'stucco' || flav === 'deco' || flav === 'condo' || flav === 'whiteglass') { // troweled stucco / painted concrete
    noise(g, r, 0, 0, N, N, 14000, 0.035, 2, 7);
    noise(g, r, 0, 0, N, N, 6000, 0.05, 1, 2, false);
  } else noise(g, r, 0, 0, N, N, 5000, 0.04, 1, 3);
  // floor lines / spandrels
  if (flav === 'condo' || flav === 'whiteglass') for (let j = 0; j < 8; j++) { g.fillStyle = 'rgba(0,0,0,.10)'; g.fillRect(0, j * fh + fh - 6, N, 2); g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(0, j * fh + fh - 4, N, 4); }
  if (flav === 'glass' || flav === 'steel') for (let j = 0; j < 8; j++) { // curtain-wall spandrel panels
    const y0 = j * fh + (wy + wh) * fh;
    g.fillStyle = flav === 'steel' ? '#24272c' : '#7a8894'; g.fillRect(0, y0, N, fh - (wy + wh) * fh + wy * fh);
    g.fillStyle = flav === 'steel' ? 'rgba(255,255,255,.06)' : 'rgba(255,255,255,.18)'; g.fillRect(0, y0, N, 2);
  }
  if (flav === 'deco') for (let j = 0; j < 8; j++) { // grooved horizontal bands at each floor
    g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(0, j * fh + 10, N, 3); g.fillRect(0, j * fh + 18, N, 3);
  }
  // --- windows
  for (const c of cells) {
    const [x, y, w, h] = rect(c);
    // surrounds
    if (flav === 'brick') {
      g.fillStyle = '#e8e0d0'; g.fillRect(x - 7, y - 12, w + 14, 10); // stone lintel
      g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x - 7, y - 3, w + 14, 2);
      g.fillStyle = '#e4dccc'; g.fillRect(x - 6, y + h + 1, w + 12, 7); // sill
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x - 6, y + h + 8, w + 12, 3);
    } else if (flav === 'stone') {
      g.fillStyle = 'rgba(60,50,40,.35)'; g.fillRect(x - 6, y - 6, w + 12, h + 12);
      g.fillStyle = '#efe9de'; g.fillRect(x - 4, y - 4, w + 8, h + 8);
      g.fillStyle = '#d8d0c2'; g.fillRect(x - 8, y + h + 2, w + 16, 8);
    } else if (flav === 'deco') {
      g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(x - 10, y - 14, w + 20, 9); // eyebrow shadow
      g.fillStyle = '#fbfaf6'; g.fillRect(x - 10, y - 18, w + 20, 5);
    } else if (flav === 'stucco') {
      g.fillStyle = 'rgba(0,0,0,.10)'; g.fillRect(x - 5, y - 5, w + 10, h + 10);
      g.fillStyle = '#efe9dd'; g.fillRect(x - 6, y + h + 2, w + 12, 6);
    }
    // the frame (reveal): darker top/left edge, light bottom edge
    const frameC = { stucco: c.shut < 0.5 ? '#3a3632' : '#f2efe8', deco: '#f8f8f4', condo: '#bfc4c8', glass: '#9aa4ac', whiteglass: '#f4f4f2', steel: '#16181c', stone: '#2a2c30', brick: c.shut < 0.6 ? '#f2eee6' : '#2a2c2e' }[flav];
    g.fillStyle = frameC; g.fillRect(x, y, w, h);
    if (c.port) { // Miami porthole
      const cx = x + w / 2, cy = y + h / 2, rad = Math.min(w, h) * 0.42;
      g.fillStyle = wallBase; g.fillRect(x - 2, y - 2, w + 4, h + 4);
      g.fillStyle = '#f8f8f4'; g.beginPath(); g.arc(cx, cy, rad + 5, 0, 7); g.fill();
      gm.beginPath(); gm.arc(cx, cy, rad, 0, 7); gm.fill();
      g.fillStyle = '#2a3a48'; g.beginPath(); g.arc(cx, cy, rad, 0, 7); g.fill();
      continue;
    }
    const fw = flav === 'glass' || flav === 'whiteglass' ? 3 : flav === 'steel' ? 2 : 4;
    const gx = x + fw, gy = y + fw, gw2 = w - fw * 2, gh2 = h - fw * 2;
    // glass with a sky reflection gradient (seen where the shader is off)
    const gr = g.createLinearGradient(gx, gy, gx, gy + gh2);
    gr.addColorStop(0, flav === 'steel' ? '#4a5058' : '#5d7890'); gr.addColorStop(0.55, '#2b3a48'); gr.addColorStop(1, '#1a232c');
    g.fillStyle = gr; g.fillRect(gx, gy, gw2, gh2);
    gm.fillRect(gx, gy, gw2, gh2);
    // muntins / mullions (opaque, so the shader keeps them)
    g.fillStyle = frameC; gm.fillStyle = '#000';
    const bar = (bx, by, bw, bh) => { g.fillRect(bx, by, bw, bh); gm.fillRect(bx, by, bw, bh); };
    if (flav === 'brick' || flav === 'stone' || flav === 'stucco') bar(gx, gy + gh2 * 0.48, gw2, 4); // double-hung meeting rail
    if (flav === 'condo' || flav === 'whiteglass') bar(gx + gw2 / 2 - 2, gy, 4, gh2); // sliding door
    if (flav === 'glass' || flav === 'steel') { bar(gx + gw2 / 2 - 1, gy, flav === 'steel' ? 5 : 2, gh2); }
    if (flav === 'deco') { bar(gx, gy + gh2 * 0.33, gw2, 3); bar(gx + gw2 / 2 - 1.5, gy, 3, gh2); }
    if (flav === 'steel') { g.fillStyle = '#0e0f12'; g.fillRect(x - 3, y - 2, 6, h + 4); } // I-beam mullion shadow
    gm.fillStyle = '#fff';
    if (c.ac) { // a window AC unit in the lower sash
      const ax = gx + gw2 * 0.18, aw = gw2 * 0.64, ah = gh2 * 0.24, ay = gy + gh2 - ah - 2;
      g.fillStyle = '#d8d6d0'; g.fillRect(ax, ay, aw, ah); g.fillStyle = 'rgba(0,0,0,.3)';
      for (let k = 2; k < ah - 2; k += 4) g.fillRect(ax + 3, ay + k, aw - 6, 1.5);
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(ax, ay + ah, aw, 3);
      gm.fillStyle = '#000'; gm.fillRect(ax, ay, aw, ah); gm.fillStyle = '#fff';
    }
    if (c.blind > 0.62) { g.fillStyle = 'rgba(230,224,210,.75)'; g.fillRect(gx, gy, gw2, gh2 * (c.blind - 0.45)); }
    // grime streaks below the sill
    if (flav !== 'glass' && flav !== 'steel' && flav !== 'whiteglass') {
      const sg = g.createLinearGradient(0, y + h + 8, 0, y + h + 40); sg.addColorStop(0, 'rgba(40,34,28,.16)'); sg.addColorStop(1, 'rgba(40,34,28,0)');
      g.fillStyle = sg; g.fillRect(x + 2, y + h + 8, w - 4, 32);
    }
  }
  // fold the glass mask into the albedo alpha (0.5 = glass), so the shader can find the panes
  const id = g.getImageData(0, 0, N, N), md = gm.getImageData(0, 0, N, N).data, p = id.data;
  for (let k = 0; k < p.length; k += 4) p[k + 3] = md[k] > 127 ? 128 : 255;
  g.putImageData(id, 0, 0);
  // --- roughness (G channel) and the lit-window mask (fallback when the shader is off)
  const R = 256, s = R / N, roughCv = canvas(R, R), rg = roughCv.getContext('2d');
  rg.drawImage(glassCv, 0, 0, R, R);
  const wallR = flav === 'glass' || flav === 'steel' ? 120 : flav === 'whiteglass' || flav === 'condo' ? 190 : 225;
  const rid = rg.getImageData(0, 0, R, R), rp = rid.data;
  for (let k = 0; k < rp.length; k += 4) { const m = rp[k] / 255, v = wallR + (20 - wallR) * m; rp[k] = rp[k + 1] = rp[k + 2] = v; rp[k + 3] = 255; }
  rg.putImageData(rid, 0, 0);
  const litCv = canvas(R, R), lg = litCv.getContext('2d');
  lg.fillStyle = '#000'; lg.fillRect(0, 0, R, R);
  for (const c of cells) {
    if (!c.lit) continue;
    const [x, y, w, h] = rect(c);
    const lc = c.warm < 0.62 ? ['#ffd29a', '#ffb870'] : c.warm < 0.85 ? ['#fff0d8', '#e8d8c0'] : ['#cfe2ff', '#9ab8ff'];
    const gr = lg.createLinearGradient(0, y * s, 0, (y + h) * s); gr.addColorStop(0, lc[0]); gr.addColorStop(1, lc[1]);
    lg.fillStyle = gr; lg.fillRect(x * s, y * s, w * s, h * s);
  }
  lg.globalCompositeOperation = 'multiply'; lg.drawImage(glassCv, 0, 0, R, R); lg.globalCompositeOperation = 'source-over';
  const map = tex(THREE, mapCv, true, 8), rough = tex(THREE, roughCv, false, 4), lit = tex(THREE, litCv, true, 4);
  map.premultiplyAlpha = false;
  // the window cell in uv space (texture flipY: v grows upward) and the room proportions, for the shader
  const [bay, floor] = FACADE[style];
  map.userData.b2 = {
    style, flav,
    win: [wx, 1 - (wy + wh), ww, wh],
    room: [ww * bay, wh * floor, flav === 'glass' || flav === 'steel' || flav === 'whiteglass' ? 4.5 : 3.6], // window w, h (m), room depth (m)
    fy: -1 - Math.max(0.5, (1 - wy - wh) * floor) / (wh * floor / 2), // floor (below the sill) in window half-heights
    cy: 1 + Math.max(0.25, wy * floor * 0.8) / (wh * floor / 2), // ceiling
    lit: litFrac,
  };
  return { map, rough, lit };
}

// ---------------------------------------------------------------------------
// Shop interiors seen through street-level glass: eight shops side by side, 6 m each
// ---------------------------------------------------------------------------
export function shopTexture(THREE, region) {
  if (typeof document === 'undefined') return null;
  const W = 2048, H = 256, cv = canvas(W, H), g = cv.getContext('2d'), r = rng(911 + (region || '').length * 17);
  const TEMP = region === 'ny' || region === 'chi';
  const walls = TEMP ? ['#e4dccc', '#d0d8d4', '#efe2d2', '#d8d2c8', '#c8d0d8', '#e8e0d0'] : ['#e9dcc4', '#d9e4e6', '#f0d9cf', '#d8d2e8', '#e4e0d4', '#cfe0d2'];
  const goods = ['#c0392b', '#2e86de', '#f6b93b', '#38ada9', '#e15f41', '#6a89cc', '#f8c291', '#78e08f', '#e8e8e0', '#3d3d3d'];
  const kinds = TEMP ? [0, 3, 1, 0, 2, 4, 3, 1] : [1, 0, 2, 4, 1, 3, 2, 0];
  for (let k = 0; k < 8; k++) {
    const x0 = k * 256, wall = walls[(r() * walls.length) | 0], kind = kinds[k];
    g.fillStyle = wall; g.fillRect(x0, 0, 256, H);
    g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(x0, 0, 256, 30); // ceiling
    for (let i = 0; i < 5; i++) { const gr = g.createRadialGradient(x0 + 26 + i * 51, 28, 1, x0 + 26 + i * 51, 28, 44); gr.addColorStop(0, 'rgba(255,244,214,0.95)'); gr.addColorStop(1, 'rgba(255,230,180,0)'); g.fillStyle = gr; g.fillRect(x0 + i * 51 - 18, 0, 88, 96); }
    const fl = g.createLinearGradient(0, H - 44, 0, H); fl.addColorStop(0, 'rgba(70,55,42,0.5)'); fl.addColorStop(1, 'rgba(40,30,24,0.75)');
    g.fillStyle = fl; g.fillRect(x0, H - 44, 256, 44);
    if (kind === 0) { // shelves of goods (bodega / pharmacy)
      for (let row = 0; row < 4; row++) {
        const y = 56 + row * 38;
        g.fillStyle = '#6b5a4a'; g.fillRect(x0 + 8, y + 26, 240, 5);
        for (let x = x0 + 12; x < x0 + 244; x += 8 + r() * 7) { g.fillStyle = goods[(r() * goods.length) | 0]; const h = 12 + r() * 14; g.fillRect(x, y + 26 - h, 5 + r() * 5, h); }
      }
      g.fillStyle = '#ececec'; g.fillRect(x0 + 180, 150, 60, 66); g.fillStyle = 'rgba(160,210,255,.5)'; g.fillRect(x0 + 184, 156, 52, 40); // drinks fridge
    } else if (kind === 1) { // café: counter, menu boards, pendant lamps
      g.fillStyle = '#2d2a26'; g.fillRect(x0 + 20, 64, 96, 48); g.fillStyle = '#f3efe6'; for (let i = 0; i < 6; i++) g.fillRect(x0 + 28, 72 + i * 6, 50 + r() * 26, 2);
      g.fillStyle = '#8a5a3a'; g.fillRect(x0 + 12, 158, 232, 58); g.fillStyle = '#5a3a24'; g.fillRect(x0 + 12, 158, 232, 8);
      for (let i = 0; i < 3; i++) { g.fillStyle = '#222'; g.fillRect(x0 + 150 + i * 32, 30, 2, 32); g.fillStyle = '#ffd27a'; g.beginPath(); g.arc(x0 + 151 + i * 32, 68, 9, Math.PI, 0); g.fill(); }
    } else if (kind === 2) { // boutique: racks of clothes, a mannequin
      g.fillStyle = '#9a9a9a'; g.fillRect(x0 + 20, 90, 140, 3);
      for (let x = x0 + 24; x < x0 + 156; x += 7) { g.fillStyle = goods[(r() * goods.length) | 0]; g.fillRect(x, 93, 6, 50 + r() * 28); }
      g.fillStyle = '#efe7dc'; g.beginPath(); g.arc(x0 + 205, 82, 10, 0, 7); g.fill(); g.fillRect(x0 + 193, 94, 24, 60); g.fillRect(x0 + 197, 154, 6, 52); g.fillRect(x0 + 207, 154, 6, 52);
    } else if (kind === 3) { // bar / restaurant: warm, dark wood, bottles, a neon in the window
      g.fillStyle = 'rgba(60,30,10,.55)'; g.fillRect(x0, 0, 256, H);
      g.fillStyle = '#4a2a18'; g.fillRect(x0 + 10, 150, 236, 66);
      for (let x = x0 + 20; x < x0 + 236; x += 7) { g.fillStyle = ['#2a6a3a', '#8a5a2a', '#d8c8a0', '#5a1a1a'][(r() * 4) | 0]; g.fillRect(x, 84 + r() * 6, 4, 24); }
      g.fillStyle = '#6b4a30'; g.fillRect(x0 + 14, 110, 228, 4);
      g.shadowColor = '#ff3d6a'; g.shadowBlur = 12; g.strokeStyle = '#ff6a8a'; g.lineWidth = 3; g.beginPath(); g.arc(x0 + 200, 56, 16, 0, 7); g.stroke(); g.shadowBlur = 0;
    } else { // salon / office: chairs, mirrors, a desk
      for (let i = 0; i < 3; i++) { g.fillStyle = '#c8d0d8'; g.fillRect(x0 + 24 + i * 72, 60, 46, 70); g.fillStyle = '#2a2a2e'; g.fillRect(x0 + 32 + i * 72, 150, 32, 30); g.fillRect(x0 + 44 + i * 72, 180, 8, 36); }
    }
    for (let i = 0; i < 1 + ((r() * 3) | 0); i++) { // a couple of people
      const px = x0 + 30 + r() * 196, c = ['#2d3436', '#5f27cd', '#b33939', '#1e3799', '#3d3d3d', '#7a6a5a'][(r() * 6) | 0];
      g.fillStyle = ['#c69c7a', '#8a5a3a', '#e0b896', '#5a3a28'][(r() * 4) | 0]; g.beginPath(); g.arc(px, 118, 9, 0, 7); g.fill();
      g.fillStyle = c; g.fillRect(px - 11, 128, 22, 58); g.fillStyle = '#2a2a30'; g.fillRect(px - 9, 186, 8, 30); g.fillRect(px + 1, 186, 8, 30);
    }
    // vinyl lettering / hours on the glass, sheen and dark edges
    g.fillStyle = 'rgba(255,255,255,.55)'; for (let i = 0; i < 4; i++) g.fillRect(x0 + 18, 196 + i * 5, 26 + r() * 18, 2);
    const sh = g.createLinearGradient(x0, 0, x0 + 256, H); sh.addColorStop(0, 'rgba(255,255,255,0.0)'); sh.addColorStop(0.42, 'rgba(255,255,255,0.18)'); sh.addColorStop(0.52, 'rgba(255,255,255,0.0)'); sh.addColorStop(1, 'rgba(255,255,255,0.08)');
    g.fillStyle = sh; g.fillRect(x0, 0, 256, H);
    g.fillStyle = 'rgba(20,24,30,0.3)'; g.fillRect(x0, 0, 4, H); g.fillRect(x0 + 252, 0, 4, H);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4;
  t.repeat.set(0.5, 1); // 8 shops in the width of the old 4-shop atlas keeps a shop 6 m wide
  return t;
}

// ---------------------------------------------------------------------------
// Interior mapping (desktop): a virtual room behind every pane, ray-cast per pixel.
// Each window cell gets its own room depth, wall/floor colours, furniture, blinds or curtains, and at
// night a lamp colour and an on/off state from the cell hash (lit share per region).
// ---------------------------------------------------------------------------
const GLSL_HEAD = /* glsl */`
uniform vec4 uB2Win; uniform vec3 uB2Room; uniform vec2 uB2FC; uniform float uB2Lit, uB2Day;
uniform float uB2Time;
float b2m = 0.0, b2on = 0.0; vec3 b2E = vec3(0.0);
vec4 b2h4(vec2 p) { vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw) * q.zywx); }
vec3 b2wall(float h) { return h < 0.3 ? vec3(0.78, 0.74, 0.66) : h < 0.55 ? vec3(0.70, 0.72, 0.70) : h < 0.75 ? vec3(0.80, 0.70, 0.58) : h < 0.9 ? vec3(0.60, 0.66, 0.74) : vec3(0.74, 0.58, 0.52); }
vec3 b2floor(float h) { return h < 0.5 ? vec3(0.36, 0.24, 0.15) : h < 0.8 ? vec3(0.45, 0.42, 0.38) : vec3(0.22, 0.24, 0.30); }
vec3 b2furn(float h) { return h < 0.3 ? vec3(0.18, 0.16, 0.15) : h < 0.55 ? vec3(0.42, 0.30, 0.22) : h < 0.8 ? vec3(0.30, 0.36, 0.48) : vec3(0.55, 0.50, 0.44); }
`;
const GLSL_BODY = /* glsl */`
{
  float a0 = diffuseColor.a; diffuseColor.a = 1.0;
  b2m = 1.0 - smoothstep(0.68, 0.8, a0);
  vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 Nn = normalize(normal);
  if (b2m > 0.001 && abs(dot(Nn, upV)) < 0.5) {
    vec3 Tn = normalize(cross(Nn, upV)); b2on = 1.0;
    vec2 cu = vMapUv * 8.0, ci = floor(cu), cf = cu - ci;
    vec2 wp = (cf - uB2Win.xy) / uB2Win.zw * 2.0 - 1.0;
    vec4 hA = b2h4(ci), hB = b2h4(ci + 17.31), hC = b2h4(ci - 41.7);
    vec4 hT = b2h4(floor(ci / 8.0) + 3.1); // per tile (≈ per building): lit share, palette shift
    vec3 rd = normalize(-vViewPosition);
    vec3 d = vec3(dot(rd, Tn), dot(rd, upV), -dot(rd, Nn));
    float ndv = clamp(d.z, 0.0, 1.0);
    d.z = max(d.z, 0.03);
    float depth = uB2Room.z * (0.6 + 0.9 * hA.x);
    d = vec3(d.x / (0.5 * uB2Room.x), d.y / (0.5 * uB2Room.y), d.z / depth);
    d.x = abs(d.x) < 1e-4 ? 1e-4 : d.x; d.y = abs(d.y) < 1e-4 ? 1e-4 : d.y;
    float RX = 1.25 + 1.2 * hA.y, off = (hA.z - 0.5) * 0.9;
    vec3 p = vec3(wp.x + off, wp.y, 0.0);
    vec3 tt = vec3(((d.x > 0.0 ? RX : -RX) - p.x) / d.x, ((d.y > 0.0 ? uB2FC.y : uB2FC.x) - p.y) / d.y, 1.0 / d.z);
    float t = min(min(tt.x, tt.y), tt.z);
    vec3 h = p + d * t;
    vec3 wallC = b2wall(fract(hA.w + hT.y * 0.37));
    vec3 c; float face = 0.0; // 0 back, 1 side, 2 floor, 3 ceiling
    if (t == tt.z) {
      c = wallC;
      float fx = (hB.x - 0.5) * (RX - 0.6);
      if (abs(h.x - fx) < 0.35 + 0.55 * hB.y && h.y < uB2FC.x + 0.45 + 0.45 * hB.z) c = b2furn(hB.w);                // sofa / desk / bed
      else if (hB.y > 0.45 && abs(h.x + fx * 0.7) < 0.28 && abs(h.y - 0.15) < 0.2) c = mix(vec3(0.2, 0.25, 0.35), vec3(0.75, 0.55, 0.3), hB.z); // a picture
      else if (hC.w > 0.7 && abs(h.x - fx) < 0.12 && h.y < uB2FC.x + 1.6) c = vec3(0.12, 0.16, 0.1);                   // a plant / lamp stand
    } else if (t == tt.y) {
      face = d.y > 0.0 ? 3.0 : 2.0;
      c = d.y > 0.0 ? vec3(0.86, 0.85, 0.82) : b2floor(hB.z);
      if (d.y < 0.0 && abs(h.x - (hB.x - 0.5) * (RX - 0.6)) < 0.6 && h.z > 0.45) c = b2furn(hB.w) * 0.8; // furniture on the floor
    } else { face = 1.0; c = wallC * 0.82; if (hC.x > 0.75 && h.z > 0.3 && h.z < 0.7 && h.y < uB2FC.y - 0.4 && h.y > uB2FC.x + 0.2) c = vec3(0.32, 0.22, 0.15); } // a door
    // blinds and curtains right behind the glass
    float cov = hC.x > 0.7 ? 0.1 + 0.6 * hC.y : 0.0;
    float curt = hC.z > 0.62 ? 0.25 + 0.3 * hC.w : 0.0;
    bool blind = wp.y > 1.0 - 2.0 * cov, curtain = abs(wp.x) > 1.0 - 2.0 * curt;
    vec3 sheer = hC.z > 0.8 ? vec3(0.62, 0.36, 0.30) : vec3(0.88, 0.85, 0.78);
    // daylight from the window: bright near the glass, dim at the back; the ceiling a little darker
    float day = mix(1.0, 0.38, clamp(h.z, 0.0, 1.0)) * (face == 3.0 ? 0.7 : face == 2.0 ? 0.85 : 1.0);
    // night: a lamp in the middle of the ceiling
    vec3 lp = vec3(off * 0.3, uB2FC.y - 0.15, 0.55);
    float lamp = 0.25 + 1.1 / (1.0 + 1.8 * dot(h - lp, h - lp));
    float glow = clamp(emissive.r, 0.0, 1.5);
    float litOn = step(hA.y * 0.6 + hB.z * 0.4, uB2Lit * (0.55 + 0.9 * hT.x));
    vec3 lc = hC.y < 0.62 ? vec3(1.0, 0.74, 0.46) : hC.y < 0.86 ? vec3(1.0, 0.92, 0.80) : vec3(0.72, 0.84, 1.0);
    if (hB.x > 0.93) lc = vec3(0.45, 0.6, 1.0) * (0.7 + 0.3 * sin(uB2Time * 9.0 + hA.x * 40.0) * sin(uB2Time * 3.7)); // a TV
    vec3 room = c * day * uB2Day * (1.0 - min(glow, 1.0)) + c * lc * lamp * litOn * glow * 1.6;
    vec3 cover = sheer * (uB2Day * 1.1 * (1.0 - min(glow, 1.0)) + lc * litOn * glow * 0.9);
    if (blind) { room = cover * (0.8 + 0.2 * step(0.5, fract(wp.y * 9.0))); }
    else if (curtain) room = cover * (0.85 + 0.15 * sin(wp.x * 40.0));
    // reveal shadow at the top and sides of the opening, and fade to the average when the cells get tiny (no shimmer)
    float edge = smoothstep(1.0, 0.72, wp.y) * mix(0.75, 1.0, smoothstep(1.0, 0.8, abs(wp.x)));
    room *= mix(0.55, 1.0, edge);
    float fw = clamp(length(fwidth(cu)) * 2.2 - 0.4, 0.0, 1.0);
    vec3 avg = wallC * 0.6 * uB2Day * (1.0 - min(glow, 1.0)) + vec3(1.0, 0.8, 0.55) * litOn * glow * 0.9;
    room = mix(room, avg, fw);
    float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    b2E = room * (1.0 - fres);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.025, 0.03, 0.035), b2m);
    roughnessFactor = mix(roughnessFactor, 0.06, b2m);
  } else b2m = 0.0;
}
`;

export function patchFacadeMaterial(THREE, mat, U) {
  if (!mat || !mat.map || !mat.map.userData || !mat.map.userData.b2 || mat.userData.b2patched) return;
  const info = mat.map.userData.b2;
  const own = {
    uB2Win: { value: new THREE.Vector4(...info.win) },
    uB2Room: { value: new THREE.Vector3(...info.room) },
    uB2FC: { value: new THREE.Vector2(info.fy, info.cy) },
    uB2Lit: { value: info.lit },
    uB2Day: { value: info.flav === 'steel' ? 0.1 : 0.14 },
  };
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (sh, renderer) {
    if (prev) prev.call(this, sh, renderer);
    Object.assign(sh.uniforms, own);
    sh.uniforms.uB2Time = (U && U.uTime) || { value: 0 };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_HEAD)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + GLSL_BODY)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance = mix(totalEmissiveRadiance, b2E * b2m, b2on);');
  };
  mat.customProgramCacheKey = function () { return (prevKey ? prevKey.call(this) : '') + '|b2int2'; };
  mat.userData.b2patched = true;
  mat.needsUpdate = true;
}
