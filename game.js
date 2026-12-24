// Two Lanes — an endless drive along the California coast or through a South Florida city.
// Main thread: rendering (PBR + HDR bloom + filmic grade), fixed-step vehicle physics, camera,
// seasons & weather, audio, UI. World geometry is generated in a worker (gen-worker.js).
import * as THREE from 'three';
import { createWorld, mulberry32, makeNoise2D, clamp, lerp, smooth, sstep, wrapAngle, K } from './world.js';
import { createGen, SIGN_WORDS, STREET_NAMES_BY_REGION } from './gen.js';
import { createCars, CARS, PAINT_SWATCHES } from './cars.js';
import * as TC from './traffic-cars.js';
import * as CT from './city-textures.js';
import * as POST from './post.js';
import * as FX from './features.js';
import { createSurfaces, patchSoftShadows, createMirror } from './surfaces.js';
POST.patchAtmosphere(THREE); // before any material compiles: height fog, sun inscatter, aerial perspective

// ---------------------------------------------------------------------------
// Params & quality
// ---------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const HASH = (location.hash || '').slice(1).match(/^(ca|sf|fl|chi|ny)(?:-(\d+))?$/);
const seedOf = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; }; // seed 0 is a valid seed
const SEED = (seedOf(params.get('seed')) ?? (HASH ? seedOf(HASH[2]) : null) ?? ((Math.random() * 1e9) | 0)) >>> 0;
const rawRegion = params.get('region') || (HASH && HASH[1]) || 'ca';
const REGION_ID = rawRegion === 'sf' || rawRegion === 'fl' ? 'sf' : rawRegion === 'chi' || rawRegion === 'ny' ? rawRegion : 'ca';
const CA = REGION_ID === 'ca', SF = !CA, CHI = REGION_ID === 'chi', NY = REGION_ID === 'ny';
const REGION_ORDER = ['ca', 'sf', 'chi', 'ny'];
const REGION_NAME = { ca: 'Los Angeles', sf: 'Miami', chi: 'Chicago', ny: 'New York' };
const nextRegion = () => REGION_ORDER[(REGION_ORDER.indexOf(REGION_ID) + 1) % REGION_ORDER.length];
const STREET_NAMES = STREET_NAMES_BY_REGION[REGION_ID];
let AUTOGO = params.get('go') === '1';
try { if (sessionStorage.getItem('twolanes.go') === '1') { AUTOGO = true; sessionStorage.removeItem('twolanes.go'); } } catch (e) { /* storage unavailable */ }
const DYNRES = params.get('dynres') !== '0';
const MOBILE = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
const QUALITY = {
  view: clamp(parseInt(params.get('view'), 10) || (MOBILE ? 6 : 8), 3, 10),
  shadow: MOBILE ? 2048 : 4096,
  bloomLevels: MOBILE ? 4 : 5,
  pr: Math.min(devicePixelRatio || 1, MOBILE ? 1.5 : 1.75),
};
const { ROAD_HALF, ROAD_EDGE, STEP, WATER, CHUNK, SEG, LANE } = K;
const VIEW_M = QUALITY.view * CHUNK;

const world = createWorld(SEED, REGION_ID);
const { road, roadQuery, roadPoint, groundAt } = world;

// ---------------------------------------------------------------------------
// Renderer, HDR target, bloom, composite
// ---------------------------------------------------------------------------
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.toneMapping = THREE.NoToneMapping; // tone mapping happens in the composite pass
renderer.shadowMap.enabled = true;
// step 2: desktop gets contact-hardening soft shadows (PCSS, surfaces.js) on the PCF path; mobile keeps PCFSoft
const PCSS = !MOBILE && patchSoftShadows(THREE);
renderer.shadowMap.type = PCSS ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
let prScale = 1;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfd8e0, 120, VIEW_M - 10);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 9000);

const depthTex = new THREE.DepthTexture(1, 1);
depthTex.type = THREE.UnsignedIntType;
const rtHDR = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: depthTex });
const FSV = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const fsMat = (uniforms, frag) => new THREE.ShaderMaterial({ uniforms, vertexShader: FSV, fragmentShader: frag, depthTest: false, depthWrite: false, toneMapped: false });
const brightMat = fsMat({ tSrc: { value: null }, threshold: { value: 1.5 } }, `
  uniform sampler2D tSrc; uniform float threshold; varying vec2 vUv;
  void main(){ vec3 c = min(texture2D(tSrc, vUv).rgb, vec3(40.0)); float br = max(c.r, max(c.g, c.b));
    float w = smoothstep(threshold, threshold + 0.8, br); gl_FragColor = vec4(c * w, 1.0); }`);
const downMat = fsMat({ tSrc: { value: null }, texel: { value: new THREE.Vector2() } }, `
  uniform sampler2D tSrc; uniform vec2 texel; varying vec2 vUv;
  void main(){ vec2 h = texel * 0.5;
    vec3 s = texture2D(tSrc, vUv).rgb * 4.0 + texture2D(tSrc, vUv - h).rgb + texture2D(tSrc, vUv + h).rgb
           + texture2D(tSrc, vUv + vec2(h.x, -h.y)).rgb + texture2D(tSrc, vUv - vec2(h.x, -h.y)).rgb;
    gl_FragColor = vec4(s / 8.0, 1.0); }`);
const upMat = fsMat({ tSrc: { value: null }, tAdd: { value: null }, texel: { value: new THREE.Vector2() } }, `
  uniform sampler2D tSrc, tAdd; uniform vec2 texel; varying vec2 vUv;
  void main(){ vec2 h = texel * 0.5;
    vec3 s = texture2D(tSrc, vUv + vec2(-h.x * 2.0, 0.0)).rgb + texture2D(tSrc, vUv + vec2(-h.x, h.y)).rgb * 2.0
           + texture2D(tSrc, vUv + vec2(0.0, h.y * 2.0)).rgb + texture2D(tSrc, vUv + vec2(h.x, h.y)).rgb * 2.0
           + texture2D(tSrc, vUv + vec2(h.x * 2.0, 0.0)).rgb + texture2D(tSrc, vUv + vec2(h.x, -h.y)).rgb * 2.0
           + texture2D(tSrc, vUv + vec2(0.0, -h.y * 2.0)).rgb + texture2D(tSrc, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
    gl_FragColor = vec4(s / 12.0 + texture2D(tAdd, vUv).rgb, 1.0); }`);
const LOOKS = ['cinematic', 'poster', 'riso'];
const compU = {
  tColor: { value: rtHDR.texture }, tDepth: { value: depthTex }, tBloom: { value: null }, res: { value: new THREE.Vector2(1, 1) },
  near: { value: camera.near }, far: { value: camera.far }, time: { value: 0 }, look: { value: 0 }, pr: { value: 1 },
  exposure: { value: 1 }, bloom: { value: 0.5 }, sat: { value: 1.08 }, contrast: { value: 1.06 },
  shadowTint: { value: new THREE.Color(0.18, 0.2, 0.32) }, hiTint: { value: new THREE.Color(1.0, 0.96, 0.9) }, ink: { value: new THREE.Color(0.1, 0.08, 0.14) },
  paper: { value: new THREE.Color(1.0, 0.96, 0.9) },
};
Object.assign(compU, POST.compositeUniforms(THREE));
const compMat = fsMat(compU, POST.compositeFrag({ mobile: MOBILE }));
const AO = MOBILE ? null : POST.createAO(THREE, fsMat);
if (AO) { compU.tAO.value = AO.texture; compU.aoOn.value = 1; }
const fsScene = new THREE.Scene(), fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), compMat);
fsQuad.frustumCulled = false;
fsScene.add(fsQuad);
const bloomDown = [], bloomUp = [];
for (let i = 0; i < QUALITY.bloomLevels; i++) {
  bloomDown.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
  if (i < QUALITY.bloomLevels - 1) bloomUp.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
}
function pass(mat, target) { fsQuad.material = mat; renderer.setRenderTarget(target); renderer.render(fsScene, fsCam); }
function renderBloom() {
  brightMat.uniforms.tSrc.value = rtHDR.texture;
  pass(brightMat, bloomDown[0]);
  for (let i = 1; i < bloomDown.length; i++) {
    downMat.uniforms.tSrc.value = bloomDown[i - 1].texture;
    downMat.uniforms.texel.value.set(1 / bloomDown[i - 1].width, 1 / bloomDown[i - 1].height);
    pass(downMat, bloomDown[i]);
  }
  let src = bloomDown[bloomDown.length - 1];
  for (let i = bloomDown.length - 2; i >= 0; i--) {
    upMat.uniforms.tSrc.value = src.texture; upMat.uniforms.tAdd.value = bloomDown[i].texture;
    upMat.uniforms.texel.value.set(1 / src.width, 1 / src.height);
    pass(upMat, bloomUp[i]);
    src = bloomUp[i];
  }
  return src;
}
let MIRROR = null; // step 4 planar water reflection (desktop), created with the water below
function resize() {
  const pr = QUALITY.pr * prScale;
  renderer.setPixelRatio(pr);
  renderer.setSize(innerWidth, innerHeight);
  const w = Math.max(1, Math.floor(innerWidth * pr)), h = Math.max(1, Math.floor(innerHeight * pr));
  rtHDR.setSize(w, h);
  for (let i = 0; i < bloomDown.length; i++) bloomDown[i].setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1)));
  for (let i = 0; i < bloomUp.length; i++) bloomUp[i].setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1)));
  compU.res.value.set(w, h); compU.pr.value = pr;
  if (AO) AO.resize(w, h);
  if (MIRROR) MIRROR.resize(w, h);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
resize();

// ---------------------------------------------------------------------------
// Lights, sky, environment reflections
// ---------------------------------------------------------------------------
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(QUALITY.shadow, QUALITY.shadow);
Object.assign(sun.shadow.camera, { left: -65, right: 65, top: 65, bottom: -65, near: 1, far: 800 });
if (PCSS) sun.shadow.radius = 3;
sun.shadow.bias = -0.0002; sun.shadow.normalBias = MOBILE ? 0.3 : 0.12;
scene.add(sun, sun.target);
const shC = new THREE.Vector3(), shL = new THREE.Vector3(), shU = new THREE.Vector3(), shRt = new THREE.Vector3(), shUp = new THREE.Vector3();
const hemi = new THREE.HemisphereLight(0xbcd0ff, 0x4a4030, 0.25);
scene.add(hemi);

const skyU = {
  zen: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() },
  moonDir: { value: new THREE.Vector3(0, 1, 0) }, cloudLit: { value: new THREE.Color() }, cloudShade: { value: new THREE.Color() },
  night: { value: 0 }, cover: { value: 0.3 }, time: { value: 0 }, sunSize: { value: 0.00045 }, envDesat: { value: 0 },
};
const skyMat = new THREE.ShaderMaterial({
  uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
  vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform vec3 zen, hor, sunDir, sunCol, moonDir, cloudLit, cloudShade; uniform float night, cover, time, sunSize, envDesat; varying vec3 vDir;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
    float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
    void main(){
      vec3 d = normalize(vDir); float h = d.y, day = 1.0 - night;
      vec3 c = mix(hor, zen, pow(clamp(h, 0.0, 1.0), 0.45));
      float mu = dot(d, sunDir);
      c += sunCol * (pow(max(mu, 0.0), 6.0) * 0.16 + pow(max(mu, 0.0), 60.0) * 0.5) * day * (1.0 - cover * 0.5);
      c = mix(c, hor * 1.12 + sunCol * pow(max(mu, 0.0), 3.0) * 0.12 * day, pow(1.0 - clamp(h, 0.0, 1.0), 10.0) * 0.55 * (1.0 - night * 0.6)); // Rayleigh-ish bright band at the horizon
      c += sunCol * pow(max(mu, 0.0), 900.0) * 1.6 * day * (1.0 - cover * 0.7); // tight halo around the disc
      c += sunCol * smoothstep(1.0 - sunSize, 1.0 - sunSize * 0.55, mu) * 24.0 * day * (1.0 - cover * 0.8);
      float mm = dot(d, moonDir);
      c += vec3(0.9, 0.92, 1.0) * smoothstep(0.99955, 0.9997, mm) * 4.0 * night + vec3(0.2, 0.25, 0.4) * pow(max(mm, 0.0), 30.0) * 0.4 * night;
      if (h > 0.0) {
        vec2 uv = d.xz / (h + 0.1) * 0.8 + vec2(time * 0.006, time * 0.002);
        float n = fbm(uv * 1.3), n2 = fbm(uv * 1.3 + sunDir.xz * 0.12);
        float cov = smoothstep(1.0 - cover - 0.08, 1.0 - cover + 0.3, n) * smoothstep(0.0, 0.16, h);
        float lit = clamp(0.55 + (n - n2) * 5.0, 0.0, 1.0);
        vec3 cc = mix(cloudShade, cloudLit, lit) + sunCol * pow(max(mu, 0.0), 10.0) * 0.5 * day;
        c = mix(c, cc, cov * 0.94);
      } else c = hor;
      c = mix(c, vec3((c.r + c.g + c.b) / 3.0) * vec3(0.92, 0.98, 1.1), envDesat); // lighting sees a soft, mostly neutral sky
      gl_FragColor = vec4(c, 1.0);
    }`,
});
const skyGeo = new THREE.SphereGeometry(6000, 48, 24);
const sky = new THREE.Mesh(skyGeo, skyMat);
sky.renderOrder = -10; sky.frustumCulled = false;
scene.add(sky);
const envScene = new THREE.Scene();
{
  const envSky = new THREE.Mesh(skyGeo, skyMat);
  envSky.onBeforeRender = () => { skyU.envDesat.value = 0.72; };
  envSky.onAfterRender = () => { skyU.envDesat.value = 0; };
  envScene.add(envSky);
}
// Reflections and ambient light also see the surroundings, not just sky: a neutral band from the ground up
// to ~12° (buildings, hills, street), so shade reads as soft grey instead of saturated sky blue.
const envBandMat = new THREE.MeshBasicMaterial({ color: 0x8a8580, side: THREE.BackSide, fog: false });
{
  const band = new THREE.Mesh(new THREE.CylinderGeometry(5000, 5000, 7060, 32, 1, true), envBandMat); band.position.y = 1060 - 3530; envScene.add(band);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(5000, 32), envBandMat); floor.rotation.x = -Math.PI / 2; floor.position.y = -6000; envScene.add(floor);
}
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null, envStamp = { t: -1, cover: -1, rain: -1, at: -99 };
function updateEnv(force) {
  const changed = Math.abs(envStamp.t - timeOfDay) > 0.003 || Math.abs(envStamp.cover - cover) > 0.04 || Math.abs(envStamp.rain - rain) > 0.05;
  // also refresh every few seconds, so the lighting can never stay stuck on a stale sky (a cold blue cast)
  if (!force && (!changed || simT - envStamp.at < 1.2) && simT - envStamp.at < 6) return;
  const old = envRT;
  envRT = pmrem.fromScene(envScene, 0, 1, 7000);
  scene.environment = envRT.texture;
  if (old) old.dispose();
  envStamp = { t: timeOfDay, cover, rain, at: simT };
}

const stars = (() => {
  const g = new THREE.BufferGeometry(), pos = [], r = mulberry32(99);
  for (let i = 0; i < 1800; i++) {
    const y = 0.04 + r() * 0.96, th = r() * Math.PI * 2, rr = Math.sqrt(1 - y * y);
    pos.push(Math.cos(th) * rr * 5500, y * 5500, Math.sin(th) * rr * 5500);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff6e0, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
  p.renderOrder = -9; p.frustumCulled = false;
  return p;
})();
scene.add(stars);

// Far horizon: mountain ranges inland (California) or a city skyline with lit windows (Florida)
const horizonU = { hor: { value: new THREE.Color() }, ridge: { value: new THREE.Color() }, night: { value: 0 }, snow: { value: 0 } };
const horizonMat = new THREE.ShaderMaterial({
  uniforms: horizonU, fog: false, side: THREE.DoubleSide, toneMapped: false,
  vertexShader: `attribute vec3 aF; varying vec3 vF; varying float vY; void main(){ vF = aF; vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform vec3 hor, ridge; uniform float night, snow; varying vec3 vF; varying float vY;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main(){
      vec3 c = mix(hor, ridge, vF.z);
      if (vF.x < -0.5) { // mountains: snowcaps in winter
        c = mix(c, vec3(0.9, 0.93, 0.98) * mix(1.0, 0.25, night), snow * smoothstep(0.55, 0.62, vY / max(vF.y, 1.0)) * smoothstep(120.0, 160.0, vF.y));
      } else { // skyline: lit windows at night
        vec2 cell = floor(vec2(vF.x / 4.0, vY / 3.6));
        float win = step(0.35, fract(vF.x / 4.0)) * step(0.3, fract(vY / 3.6)) * step(0.5, hash(cell + vF.y));
        c *= 1.0 - win * 0.12 * (1.0 - night);
        c += win * vec3(1.0, 0.78, 0.48) * night * 1.6 * step(2.0, vY);
      }
      gl_FragColor = vec4(c, 1.0);
    }`,
});
const horizon = (() => {
  const pos = [], aF = [], idx = [];
  const nz = makeNoise2D(mulberry32(SEED ^ 0xabc));
  if (CA) {
    [[1700, 0.85], [2500, 0.6], [3500, 0.38]].forEach(([Rr, k], li) => {
      const N = 512, base = pos.length / 3;
      for (let i = 0; i <= N; i++) {
        const th = (i / N) * Math.PI * 2, cx = Math.cos(th), sz = Math.sin(th);
        const inl = sstep(-0.15, 0.35, -cx);
        const n1 = 0.5 + 0.5 * nz(cx * (3 + li * 2) + li * 10, sz * (3 + li * 2)), n2 = 1 - Math.abs(nz(cx * 9 + li, sz * 9 - li));
        const Hm = [60 + 150 * n1 + 40 * n2, 110 + 280 * n1 + 60 * n2, 220 + 480 * n1 + 90 * n2][li];
        const h = Hm * inl - 12 * (1 - inl);
        pos.push(cx * Rr, h, sz * Rr, cx * Rr, -80, sz * Rr);
        aF.push(-1, Hm, k, -1, Hm, k);
        if (i < N) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
    });
  } else {
    const r = mulberry32(SEED ^ 0x5c1);
    for (let i = 0; i < 260; i++) {
      const th = r() * Math.PI * 2, cx = Math.cos(th), sz = Math.sin(th);
      if (cx < -0.25 && r() < 0.92) continue; // the ocean side stays open
      const Rr = 1300 + r() * 1400, k = lerp(0.85, 0.4, (Rr - 1300) / 1400);
      const cluster = Math.pow(0.5 + 0.5 * nz(cx * 2.5, sz * 2.5), 2);
      const H = 25 + r() * 60 + cluster * (120 + r() * 220), w = 30 + r() * 50;
      const px = cx * Rr, pz = sz * Rr, tx = -sz, tz = cx;
      const c0 = [px - tx * w / 2, pz - tz * w / 2], c1 = [px + tx * w / 2, pz + tz * w / 2];
      const base = pos.length / 3;
      pos.push(c0[0], -40, c0[1], c1[0], -40, c1[1], c1[0], H, c1[1], c0[0], H, c0[1]);
      aF.push(0, i, k, w, i, k, w, i, k, 0, i, k);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(aF, 3));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, horizonMat);
  m.renderOrder = -8; m.frustumCulled = false;
  return m;
})();
scene.add(horizon);

// Water: reflective, with a scrolling ripple normal map
function rippleTexture() {
  const N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const g = cv.getContext('2d'), img = g.createImageData(N, N), nz = makeNoise2D(mulberry32(42));
  const P = (x, y) => { const a = x / N * Math.PI * 2, b = y / N * Math.PI * 2; return nz(Math.cos(a) * 3, Math.sin(a) * 3 + Math.cos(b) * 3) + 0.5 * nz(Math.sin(b) * 6 + 20, Math.cos(a) * 6) + 0.25 * nz(Math.cos(b) * 12, Math.sin(a) * 12 + 5); };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = P(x + 1, y) - P(x - 1, y), dy = P(x, y + 1) - P(x, y - 1), i = (y * N + x) * 4;
    img.data[i] = 128 + dx * 150; img.data[i + 1] = 128 + dy * 150; img.data[i + 2] = 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(220, 220);
  return t;
}
const waterMat = new THREE.MeshStandardMaterial({ color: 0x1f4f66, roughness: 0.07, metalness: 0.15, normalMap: rippleTexture(), normalScale: new THREE.Vector2(0.35, 0.35), transparent: true, opacity: 0.93 });
const water = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), waterMat);
water.rotation.x = -Math.PI / 2; water.position.y = WATER; water.receiveShadow = true;
scene.add(water);
if (!MOBILE) { MIRROR = createMirror(THREE, WATER, 0.5); MIRROR.patch(waterMat); resize(); }
// open water in view? sampled every 20 frames: terrain under the water line ahead of the camera
const mirrorSt = { on: false, n: 0, frame: 0 };
function waterInView() {
  const fx = -Math.sin(camYawForWater()), fz = -Math.cos(camYawForWater());
  for (const d of [60, 180, 450, 1100]) for (const a of [-0.5, 0, 0.5]) {
    const ca = Math.cos(a), sa = Math.sin(a), x = camera.position.x + (fx * ca - fz * sa) * d, z = camera.position.z + (fz * ca + fx * sa) * d;
    if (world.heightAt(x, z) < WATER - 0.3) return true;
  }
  return false;
}
const _wd = new THREE.Vector3();
function camYawForWater() { camera.getWorldDirection(_wd); return Math.atan2(-_wd.x, -_wd.z); }

// Rain streaks drawn around the camera in the vertex shader
const rainU = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uRain: { value: 0 }, uWindX: { value: 2 } };
const rainMesh = (() => {
  const N = MOBILE ? 2500 : 6000, pos = new Float32Array(N * 6), aEnd = new Float32Array(N * 2), r = mulberry32(7);
  for (let i = 0; i < N; i++) {
    const x = r() * 60, y = r() * 40, z = r() * 60;
    pos.set([x, y, z, x, y, z], i * 6); aEnd[i * 2] = 0; aEnd[i * 2 + 1] = 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(aEnd, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: rainU, transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: `attribute float aEnd; uniform float uTime, uWindX; uniform vec3 uCam; varying float vA;
      void main(){ vec3 p = position; float sp = 22.0 + fract(p.x * 13.1) * 6.0;
        p.y = mod(p.y - uTime * sp, 40.0) - 12.0 + uCam.y;
        p.x = uCam.x + mod(p.x - uCam.x + uTime * uWindX + 30.0, 60.0) - 30.0;
        p.z = uCam.z + mod(p.z - uCam.z + 30.0, 60.0) - 30.0;
        p += vec3(uWindX * 0.03, 0.75, 0.0) * aEnd; vA = 1.0 - aEnd * 0.6;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `uniform float uRain; varying float vA; void main(){ gl_FragColor = vec4(vec3(0.75, 0.8, 0.88), 0.32 * uRain * vA); }`,
  });
  const l = new THREE.LineSegments(g, m);
  l.frustumCulled = false; l.renderOrder = 5;
  return l;
})();
scene.add(rainMesh);

// ---------------------------------------------------------------------------
// Textures (procedural canvases)
// ---------------------------------------------------------------------------
const ANISO = renderer.capabilities.getMaxAnisotropy();
function canvasTex(w, h, draw, srgb = true, repeat = true) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = ANISO;
  return t;
}
const texR = mulberry32(1234);
function speckle(g, x, y, w, h, n, alpha, size = 1.5) {
  for (let i = 0; i < n; i++) { const v = (texR() * 255) | 0; g.fillStyle = `rgba(${v},${v},${v},${alpha})`; g.fillRect(x + texR() * w, y + texR() * h, size, size); }
}
const roadTex = canvasTex(1024, 1024, (g, W, H) => {
  const px = W / (2 * ROAD_EDGE), a0 = (ROAD_EDGE - ROAD_HALF) * px, a1 = W - a0;
  if (CA) { g.fillStyle = '#9c8c72'; g.fillRect(0, 0, W, H); speckle(g, 0, 0, W, H, 9000, 0.3, 2); }
  const ax = CA ? a0 : 0, aw = CA ? a1 - a0 : W;
  g.fillStyle = CA ? '#45464a' : '#404145'; g.fillRect(ax, 0, aw, H);
  speckle(g, ax, 0, aw, H, 40000, 0.14, 1.5);
  g.fillStyle = 'rgba(20,20,22,.18)';
  for (const ln of [-5.4, -1.8, 1.8, 5.4]) for (const off of [-0.75, 0.75]) g.fillRect(W / 2 + (ln + off - 0.4) * px, 0, 0.8 * px, H); // tyre-worn tracks in each lane
  for (let i = 0; i < 5; i++) { // patches and cracks
    g.fillStyle = 'rgba(25,25,28,.25)'; g.fillRect(a0 + texR() * (a1 - a0 - 80), texR() * H, 30 + texR() * 70, 20 + texR() * 120);
    g.strokeStyle = 'rgba(15,15,15,.35)'; g.lineWidth = 1; g.beginPath();
    let x = a0 + texR() * (a1 - a0), y = texR() * H; g.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (texR() - 0.5) * 30; y += texR() * 30; g.lineTo(x, y); }
    g.stroke();
  }
  if (SF) { g.fillStyle = '#8f8b84'; g.fillRect(0, 0, 0.3 * px, H); g.fillRect(W - 0.3 * px, 0, 0.3 * px, H); }
  const lw = 0.15 * px, edgeLat = ROAD_HALF - 0.2;
  g.fillStyle = 'rgba(240,238,228,.92)';
  g.fillRect(W / 2 - edgeLat * px - lw / 2, 0, lw, H);
  g.fillRect(W / 2 + edgeLat * px - lw / 2, 0, lw, H);
  g.fillStyle = 'rgba(236,188,64,.95)';
  g.fillRect(W / 2 - lw * 1.6, 0, lw, H); g.fillRect(W / 2 + lw * 0.6, 0, lw, H);
  g.fillStyle = 'rgba(240,238,228,.9)'; // dashed lane dividers: 3 m dashes, 8 m apart (the texture spans 16 m)
  for (const ln of [-3.6, 3.6]) for (const y0 of [0, H / 2]) g.fillRect(W / 2 + ln * px - lw / 2, y0, lw, H * 3 / 16);
});
roadTex.wrapS = THREE.ClampToEdgeWrapping;
const sidewalkTex = canvasTex(256, 256, (g, W, H) => {
  g.fillStyle = '#c4beb3'; g.fillRect(0, 0, W, H); speckle(g, 0, 0, W, H, 6000, 0.12, 1.5);
  g.fillStyle = 'rgba(70,65,60,.45)'; g.fillRect(0, 0, W, 2); g.fillRect(0, 0, 2, H);
  g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(2, 2, W - 4, 3);
});
// Facades: 8 bays × 8 floors per tile; albedo, roughness and lit-window maps.
function facadeTextures(style) {
  const N = 512, cw = N / 8, fh = N / 8, r = mulberry32(style.length * 977 + style.charCodeAt(0));
  const cells = [];
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) cells.push({ i, j, lit: r() < 0.38, warm: r() < 0.75, blind: r() });
  const win = (i, j) => {
    if (style === 'deco') return [i * cw + cw * 0.3, j * fh + fh * 0.28, cw * 0.4, fh * 0.42];
    if (style === 'condo') return [i * cw + cw * 0.08, j * fh + fh * 0.2, cw * 0.84, fh * 0.6];
    if (style === 'brick') return [i * cw + cw * 0.24, j * fh + fh * 0.22, cw * 0.52, fh * 0.56];
    if (style === 'tower') return [i * cw + 3, j * fh + fh * 0.16, cw - 6, fh * 0.74];
    return [i * cw + cw * 0.3, j * fh + fh * 0.25, cw * 0.4, fh * 0.48];
  };
  const map = canvasTex(N, N, (g) => {
    g.fillStyle = style === 'tower' ? '#c8ccd0' : '#f2efe8'; g.fillRect(0, 0, N, N);
    speckle(g, 0, 0, N, N, 5000, 0.06, 2);
    if (style === 'brick') { // running-bond courses: light mortar lines, bricks a touch uneven (the hue comes from vertex colour)
      for (let y = 0, row = 0; y < N; y += 6, row++) {
        g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(0, y, N, 1);
        for (let x = (row % 2) * 7; x < N; x += 14) { g.fillStyle = `rgba(0,0,0,${(0.03 + r() * 0.1).toFixed(3)})`; g.fillRect(x + 1, y + 1, 12, 5); g.fillStyle = 'rgba(255,255,255,.3)'; g.fillRect(x, y, 1, 6); }
      }
    }
    for (const c of cells) {
      const [x, y, w, h] = win(c.i, c.j);
      if (style === 'deco') { g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x - 6, y - 7, w + 12, 5); }
      if (style === 'brick') { g.fillStyle = '#efe8dc'; g.fillRect(x - 5, y - 8, w + 10, 6); g.fillRect(x - 3, y + h + 2, w + 6, 4); } // stone lintel and sill
      if (style === 'house') { g.fillStyle = '#5a8a9a'; g.fillRect(x - 7, y, 6, h); g.fillRect(x + w + 1, y, 6, h); }
      g.fillStyle = '#e8e6e0'; g.fillRect(x - 2, y - 2, w + 4, h + 4);
      const gr = g.createLinearGradient(x, y, x + w, y + h);
      gr.addColorStop(0, '#2a3a4a'); gr.addColorStop(1, '#1a2430');
      g.fillStyle = gr; g.fillRect(x, y, w, h);
      if (c.blind > 0.6) { g.fillStyle = 'rgba(220,215,200,.55)'; g.fillRect(x, y, w, h * (c.blind - 0.5)); }
      if (style === 'condo' || style === 'tower') { g.fillStyle = 'rgba(210,214,220,.9)'; g.fillRect(x + w / 2 - 1, y, 2, h); }
    }
    if (style === 'tower') { g.fillStyle = 'rgba(150,160,170,.9)'; for (let j = 0; j < 8; j++) g.fillRect(0, j * fh, N, fh * 0.14); }
  });
  const rough = canvasTex(N, N, (g) => {
    g.fillStyle = style === 'tower' ? '#606060' : '#d8d8d8'; g.fillRect(0, 0, N, N);
    g.fillStyle = '#141414';
    for (const c of cells) { const [x, y, w, h] = win(c.i, c.j); g.fillRect(x, y, w, h); }
  }, false);
  const lit = canvasTex(N, N, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, N, N);
    for (const c of cells) {
      if (!c.lit) continue;
      const [x, y, w, h] = win(c.i, c.j);
      g.fillStyle = c.warm ? '#ffd9a0' : '#cfe4ff'; g.fillRect(x, y, w, h);
      if (c.blind > 0.6) { g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(x, y, w, h * (c.blind - 0.5)); }
    }
  });
  return { map, rough, lit };
}
const signTex = canvasTex(1024, 1024, (g, W) => {
  const cs = W / 4, cols = ['#ff3d9a', '#2ff3ff', '#b45cff', '#ffe14d', '#3dff9a', '#ff6a3d'];
  g.clearRect(0, 0, W, W);
  SIGN_WORDS.forEach((word, i) => {
    const cx = (i % 4) * cs + cs / 2, cy = ((i / 4) | 0) * cs + cs / 2, color = cols[i % cols.length];
    const size = Math.min(cs * 0.36, (cs * 1.6) / word.length);
    g.font = `800 ${size}px "Archivo", "Arial Black", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = color; g.shadowBlur = 22; g.fillStyle = color; g.fillText(word, cx, cy);
    g.shadowBlur = 0; g.fillStyle = '#ffffff'; g.fillText(word, cx, cy);
    g.strokeStyle = color; g.lineWidth = 4; g.shadowColor = color; g.shadowBlur = 14;
    g.strokeRect(cx - cs * 0.46, cy - cs * 0.3, cs * 0.92, cs * 0.6);
  });
}, true, false);

// Street-name plates: an atlas of every street name in the city (world.signNames(), slot = world.signCell()).
// 16 columns × SIGN_ROWS (≥ 16, up to 24 for 384 names) of 256×64 cells when there are more than 16 names;
// the legacy 4×4 layout otherwise. gen.js maps cells with the same row count.
const SIGN_NAMES = world.signNames(), SIGN_N = SIGN_NAMES.length > 16 ? 16 : 4;
const SIGN_ROWS = SIGN_N === 16 ? Math.max(16, Math.ceil(SIGN_NAMES.length / 16)) : 4;
const streetSignTex = canvasTex(SIGN_N === 16 ? (MOBILE ? 2048 : 4096) : 1024, SIGN_N === 16 ? (MOBILE ? 32 : 64) * SIGN_ROWS : 512, (g, W, H) => {
  const cw = W / SIGN_N, ch = H / SIGN_ROWS, pad = Math.max(2, ch * 0.05);
  SIGN_NAMES.forEach((name, i) => {
    if (i >= SIGN_N * SIGN_ROWS) return;
    const x = (i % SIGN_N) * cw, y = ((i / SIGN_N) | 0) * ch;
    g.fillStyle = '#1f6a44'; g.fillRect(x, y, cw, ch);
    g.strokeStyle = '#f4f1ec'; g.lineWidth = Math.max(2, ch * 0.03); g.strokeRect(x + pad, y + pad, cw - pad * 2, ch - pad * 2);
    g.fillStyle = '#f4f1ec'; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = ch * 0.42; g.font = `700 ${size}px Archivo, Arial, sans-serif`;
    const w = g.measureText(name).width; if (w > cw * 0.88) { size *= cw * 0.88 / w; g.font = `700 ${size}px Archivo, Arial, sans-serif`; }
    g.fillText(name, x + cw / 2, y + ch / 2 + 1);
  });
}, true, false);
const billboardTex = canvasTex(1024, 1024, (g, W) => {
  const c = W / 2;
  const ads = [
    { bg: ['#ff8a5b', '#ffcf6a'], ink: '#1b1d2a', big: 'SUNSET', small: 'Open late on the boardwalk' },
    { bg: ['#1b2a4a', '#3a6ad8'], ink: '#f4f1ec', big: 'NIGHT SWIM', small: 'Rooftop pool · Fridays' },
    { bg: ['#f4f1ec', '#d8e8e0'], ink: '#1f6a44', big: 'COLD BREW', small: 'Corner of Palm & 2nd' },
    { bg: ['#2b2d33', '#ff4f8b'], ink: '#f4f1ec', big: 'SURF CO.', small: 'Boards · Wax · Lessons' },
  ];
  ads.forEach((a, i) => {
    const x = (i % 2) * c, y = ((i / 2) | 0) * c, h = c * 0.42, y0 = y + (c - h) / 2;
    const gr = g.createLinearGradient(x, y0, x + c, y0 + h); gr.addColorStop(0, a.bg[0]); gr.addColorStop(1, a.bg[1]);
    g.fillStyle = gr; g.fillRect(x, y, c, c);
    g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.arc(x + c * 0.82, y + c * 0.5, c * 0.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = a.ink; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.font = `800 ${c * 0.13}px Archivo, Arial, sans-serif`; g.fillText(a.big, x + c * 0.07, y + c * 0.52);
    g.font = `500 ${c * 0.045}px Archivo, Arial, sans-serif`; g.fillText(a.small, x + c * 0.07, y + c * 0.6);
  });
}, true, false);

// ---------------------------------------------------------------------------
// Materials (+ seasons, wind and wet-ground shader hooks)
// ---------------------------------------------------------------------------
const seasonU = {
  uSeason: { value: new THREE.Vector4(0, 1, 0, 0) }, uCA: { value: CA ? 1 : 0 }, uWet: { value: 0 }, uTime: { value: 0 },
  uWind: { value: 1 }, uHoliday: { value: 0 }, uNight: { value: 0 }, uRain: { value: 0 }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
};
function seasonize(mat, sway) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, seasonU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSea; varying vec2 vSea; varying vec3 vWP; uniform float uTime, uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSea = aSea;
        vec4 wp0 = modelMatrix * vec4(transformed, 1.0);
        ${sway ? `if ((aSea.x > 0.5 && aSea.x < 1.5) || aSea.x > 3.5) {
          float ph = uTime * 1.7 + wp0.x * 0.23 + wp0.z * 0.19 + aSea.y * 6.0;
          transformed.x += sin(ph) * 0.06 * uWind; transformed.z += cos(ph * 0.83) * 0.05 * uWind; transformed.y += sin(ph * 1.3) * 0.02 * uWind; }` : ''}
        vWP = wp0.xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSea; varying vec3 vWP; uniform vec4 uSeason; uniform float uCA, uWet, uHoliday;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float st = vSea.x, sr = vSea.y; vec3 c = diffuseColor.rgb;
          if (st > 0.5 && st < 1.5) {
            // winter thins the canopy out to bare twigs instead of turning it into a grey ball
            if (uSeason.w > 0.01) { float hs = fract(sin(dot(floor(vWP * 2.6), vec3(12.9898, 78.233, 37.719))) * 43758.5453); if (hs < uSeason.w * 0.86) discard; }
            vec3 fall = mix(vec3(0.72, 0.2, 0.03), vec3(0.85, 0.52, 0.06), sr); fall = mix(fall, vec3(0.42, 0.06, 0.04), step(0.82, sr));
            vec3 spring = mix(c * vec3(1.15, 1.3, 1.0), vec3(0.95, 0.55, 0.68), step(0.78, sr) * 0.85);
            vec3 winter = mix(c, vec3(0.3, 0.24, 0.18), 0.55);
            c = c * uSeason.y + spring * uSeason.x + fall * uSeason.z + winter * uSeason.w;
          } else if (st > 1.5 && st < 2.5) {
            if (uCA > 0.5) {
              vec3 green = mix(vec3(0.14, 0.3, 0.06), vec3(0.26, 0.4, 0.09), sr);
              vec3 spring = mix(green * 1.15, vec3(0.75, 0.55, 0.08), step(0.86, sr));
              c = c * uSeason.y + spring * uSeason.x + mix(c, c * vec3(0.85, 0.78, 0.7), 0.5) * uSeason.z + mix(c, green, 0.85) * uSeason.w;
              vec3 wn = normalize(cross(dFdx(vWP), dFdy(vWP)));
              float snow = smoothstep(52.0, 66.0, vWP.y + sr * 10.0) * smoothstep(0.7, 0.88, abs(wn.y)) * uSeason.w;
              c = mix(c, vec3(0.9, 0.93, 0.97), snow);
            } else {
              c = c * (uSeason.x + uSeason.y) + c * vec3(1.08, 1.02, 0.8) * uSeason.w + c * 0.94 * uSeason.z;
            }
          } else if (st > 3.5 && st < 4.5) {
            c *= uSeason.y + uSeason.x * 1.08 + uSeason.z * 0.95 + uSeason.w * 0.86;
          } else if (st > 4.5) {
            vec3 bloom = mix(vec3(0.8, 0.08, 0.4), vec3(0.95, 0.3, 0.6), sr);
            c = mix(c, bloom, step(0.3, sr) * (uSeason.x + uSeason.y * 0.85 + uSeason.z * 0.3 + uSeason.w * 0.15));
          }
          diffuseColor.rgb = c * (1.0 - uWet * 0.28);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.28, uWet * step(1.5, vSea.x) * step(vSea.x, 2.5));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vSea.x > 2.5 && vSea.x < 3.5 && uHoliday > 0.01) {
          float band = vWP.y * 1.6 + vSea.y * 7.0;
          float on = smoothstep(0.8, 0.92, fract(band));
          float k = mod(floor(band), 4.0);
          vec3 lc = k < 1.0 ? vec3(1.0, 0.12, 0.08) : k < 2.0 ? vec3(0.1, 1.0, 0.3) : k < 3.0 ? vec3(1.0, 0.75, 0.2) : vec3(0.2, 0.5, 1.0);
          totalEmissiveRadiance += lc * on * uHoliday * 6.0;
        }`);
  };
  mat.customProgramCacheKey = () => 'season-' + (sway ? 1 : 0);
  return mat;
}
// Shop interiors seen through street-level glass: four different shops side by side, 6 m each
function shopTexture() {
  const W = 1024, H = 256, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), r = mulberry32(911);
  const walls = ['#e9dcc4', '#d9e4e6', '#f0d9cf', '#d8d2e8', '#e4e0d4', '#cfe0d2'], goods = ['#c0392b', '#2e86de', '#f6b93b', '#38ada9', '#e15f41', '#6a89cc', '#f8c291', '#78e08f'];
  for (let k = 0; k < 4; k++) {
    const x0 = k * 256;
    const wall = walls[(r() * walls.length) | 0];
    g.fillStyle = wall; g.fillRect(x0, 0, 256, H);
    // ceiling with a row of warm downlights, floor
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x0, 0, 256, 34);
    for (let i = 0; i < 5; i++) { const gr = g.createRadialGradient(x0 + 26 + i * 51, 30, 1, x0 + 26 + i * 51, 30, 40); gr.addColorStop(0, 'rgba(255,240,200,0.95)'); gr.addColorStop(1, 'rgba(255,230,180,0)'); g.fillStyle = gr; g.fillRect(x0 + i * 51 - 14, 0, 80, 90); }
    g.fillStyle = 'rgba(60,45,35,0.55)'; g.fillRect(x0, H - 40, 256, 40);
    const kind = (r() * 3) | 0;
    if (kind === 0) { // shelves of goods
      for (let row = 0; row < 4; row++) {
        const y = 60 + row * 38;
        g.fillStyle = '#6b5a4a'; g.fillRect(x0 + 8, y + 26, 240, 5);
        for (let x = x0 + 12; x < x0 + 244; x += 9 + r() * 8) { g.fillStyle = goods[(r() * goods.length) | 0]; const h = 12 + r() * 13; g.fillRect(x, y + 26 - h, 6 + r() * 5, h); }
      }
    } else if (kind === 1) { // café: counter, menu boards, pendant lamps
      g.fillStyle = '#2d2a26'; g.fillRect(x0 + 20, 70, 90, 46); g.fillStyle = '#f3efe6'; for (let i = 0; i < 6; i++) g.fillRect(x0 + 28, 78 + i * 6, 50 + r() * 20, 2);
      g.fillStyle = '#8a5a3a'; g.fillRect(x0 + 12, 160, 232, 56); g.fillStyle = '#5a3a24'; g.fillRect(x0 + 12, 160, 232, 8);
      for (let i = 0; i < 3; i++) { g.fillStyle = '#222'; g.fillRect(x0 + 150 + i * 32, 34, 2, 30); g.fillStyle = '#ffd27a'; g.beginPath(); g.arc(x0 + 151 + i * 32, 70, 9, Math.PI, 0); g.fill(); }
    } else { // boutique: racks of clothes, a mannequin
      g.fillStyle = '#9a9a9a'; g.fillRect(x0 + 20, 92, 140, 3);
      for (let x = x0 + 24; x < x0 + 156; x += 7) { g.fillStyle = goods[(r() * goods.length) | 0]; g.fillRect(x, 95, 6, 50 + r() * 26); }
      g.fillStyle = '#efe7dc'; g.beginPath(); g.arc(x0 + 205, 84, 10, 0, 7); g.fill(); g.fillRect(x0 + 193, 96, 24, 60); g.fillRect(x0 + 197, 156, 6, 50); g.fillRect(x0 + 207, 156, 6, 50);
    }
    // a couple of shoppers
    for (let i = 0; i < 1 + ((r() * 3) | 0); i++) {
      const px = x0 + 30 + r() * 196, c = ['#2d3436', '#5f27cd', '#b33939', '#1e3799', '#3d3d3d'][(r() * 5) | 0];
      g.fillStyle = '#c69c7a'; g.beginPath(); g.arc(px, 120, 9, 0, 7); g.fill();
      g.fillStyle = c; g.fillRect(px - 11, 130, 22, 56); g.fillStyle = '#2a2a30'; g.fillRect(px - 9, 186, 8, 30); g.fillRect(px + 1, 186, 8, 30);
    }
    // glass sheen: a soft diagonal reflection and darkening toward the sides
    const sh = g.createLinearGradient(x0, 0, x0 + 256, H); sh.addColorStop(0, 'rgba(255,255,255,0.0)'); sh.addColorStop(0.45, 'rgba(255,255,255,0.16)'); sh.addColorStop(0.55, 'rgba(255,255,255,0.0)'); sh.addColorStop(1, 'rgba(255,255,255,0.08)');
    g.fillStyle = sh; g.fillRect(x0, 0, 256, H);
    g.fillStyle = 'rgba(20,24,30,0.25)'; g.fillRect(x0, 0, 4, H); g.fillRect(x0 + 252, 0, 4, H);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}
let shopTex = null;
try { shopTex = CT.shopTexture ? CT.shopTexture(THREE, REGION_ID) : null; } catch (e) { console.warn('shopTexture failed', e); }
shopTex = shopTex || shopTexture();
const std = (o) => new THREE.MeshStandardMaterial(o);
const facTex = (style) => { let t = null; try { t = CT.facadeTextures ? CT.facadeTextures(THREE, style, REGION_ID) : null; } catch (e) { console.warn('facadeTextures failed', e); } return t || facadeTextures(style); };
const FAC = { deco: facTex('deco'), condo: facTex('condo'), tower: facTex('tower'), house: facTex('house'), brick: facTex('brick') };
const facadeMat = (t, metal = 0) => std({ map: t.map, roughnessMap: t.rough, emissiveMap: t.lit, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true, roughness: 1, metalness: metal });
const MATS = {
  terrain: seasonize(std({ vertexColors: true, roughness: 0.95 }), false),
  props: seasonize(std({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide }), true),
  trim: std({ vertexColors: true, roughness: 0.72 }),
  glass: std({ color: 0x52697a, roughness: 0.06, metalness: 0.45, emissive: 0xffc890, emissiveIntensity: 0 }),
  shopglass: std({ map: shopTex, emissiveMap: shopTex, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.05, metalness: 0.1 }),
  rail: std({ color: 0xa9d0dc, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.35, depthWrite: false }),
  neon: new THREE.MeshBasicMaterial({ vertexColors: true }),
  sign: new THREE.MeshBasicMaterial({ map: signTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  pool: std({ color: 0x3fd0e8, roughness: 0.04, metalness: 0.1, emissive: 0x18a8c8, emissiveIntensity: 0.15 }),
  road: std({ map: roadTex, roughness: 0.88 }),
  road2: std({ color: 0x4a4b50, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
  paint: std({ color: 0xeeeeea, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }),
  sidewalk: std({ map: sidewalkTex, roughness: 0.9 }),
  streetsign: std({ map: streetSignTex, roughness: 0.6, side: THREE.DoubleSide }),
  billboard: std({ map: billboardTex, roughness: 0.5, emissive: 0xffffff, emissiveMap: billboardTex, emissiveIntensity: 0 }),
  facade_deco: facadeMat(FAC.deco), facade_condo: facadeMat(FAC.condo), facade_tower: facadeMat(FAC.tower, 0.55), facade_house: facadeMat(FAC.house), facade_brick: facadeMat(FAC.brick),
  chrome: std({ vertexColors: true, metalness: 1, roughness: 0.07 }), // polished steel: the Bean, the Disney Hall sails, the Chrysler crown
  metal: std({ vertexColors: true, metalness: 0.75, roughness: 0.38 }),
};
// step 1 surfaces (surfaces.js): ground noise + rock normals on the terrain, chrome smudge vs rust roughness maps
const SURF = createSurfaces(THREE);
SURF.ground(MATS.terrain); SURF.chrome(MATS.chrome);
MATS.rust = SURF.rust(std({ vertexColors: true, roughness: 0.8, metalness: 0.4 }));
// step 3 light: awning cloth lit through from behind; a Fresnel rim on facades (car paint gets one below)
MATS.fabric = SURF.fabric(std({ vertexColors: true, roughness: 0.88 }));
POST.wetRoad(MATS.road, seasonU, 'road'); POST.wetRoad(MATS.road2, seasonU, 'road'); POST.wetRoad(MATS.paint, seasonU, 'paint'); POST.wetRoad(MATS.sidewalk, seasonU, 'walk');
const NO_SHADOW = new Set(['neon', 'sign', 'paint', 'road', 'road2', 'sidewalk', 'rail', 'pool', 'streetsign', 'billboard']);
const FACADES = [MATS.facade_deco, MATS.facade_condo, MATS.facade_tower, MATS.facade_house, MATS.facade_brick];
for (const m of FACADES) SURF.rim(m, 0.6);
if (CT.patchFacadeMaterial && !MOBILE) for (const m of FACADES) { try { CT.patchFacadeMaterial(THREE, m, seasonU); } catch (e) { console.warn('patchFacadeMaterial failed', e); } }

// ---------------------------------------------------------------------------
// World streaming: requests go to the worker, results become meshes
// ---------------------------------------------------------------------------
const chunks = new Map(), segments = new Map(), pending = new Map(), uploads = [], fallbackQueue = [];
const hkey = (cx, cz) => cx * 1048576 + cz;
let worker = null, workerReady = false, fallbackGen = null;
function useFallback() {
  if (fallbackGen) return;
  if (worker) { worker.terminate(); worker = null; }
  workerReady = false;
  fallbackGen = createGen(THREE, SEED, REGION_ID);
  for (const req of pending.values()) fallbackQueue.push(req);
}
function startWorker() {
  try {
    worker = new Worker(new URL('./gen-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'ready') { workerReady = true; return; }
      if (m.type === 'error') { console.warn('world generation:', m.message); pending.delete(m.key); return; }
      uploads.push(m);
    };
    worker.onerror = (e) => { console.warn('worker failed, generating on the main thread:', e.message); useFallback(); };
    const threeUrl = import.meta.resolve ? import.meta.resolve('three') : new URL('./vendor/three.module.min.js', import.meta.url).href;
    worker.postMessage({ type: 'init', seed: SEED, region: REGION_ID, threeUrl });
  } catch (err) { useFallback(); }
}
startWorker();
setTimeout(() => { if (!workerReady && !fallbackGen) useFallback(); }, 20000); // the worker loads gen.js plus the fleet and city modules: give slow phones time before falling back to the main thread

function request(req) {
  pending.set(req.key, req);
  if (fallbackGen) fallbackQueue.push(req);
  else worker.postMessage(req);
}
function buildGeometry(a, index) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(a.color, 3));
  if (a.uv) g.setAttribute('uv', new THREE.BufferAttribute(a.uv, 2));
  g.setAttribute('aSea', new THREE.BufferAttribute(a.aSea, 2));
  if (index) g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}
function meshesFrom(groups, ox, oz) {
  const out = [];
  for (const name in groups) {
    const mat = MATS[name];
    if (!mat) continue;
    const mesh = new THREE.Mesh(buildGeometry(groups[name]), mat);
    mesh.position.set(ox, 0, oz);
    mesh.castShadow = !NO_SHADOW.has(name); mesh.receiveShadow = name !== 'neon' && name !== 'sign';
    if (name === 'rail' || name === 'sign') mesh.renderOrder = 2;
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    scene.add(mesh); out.push(mesh);
  }
  return out;
}
function upload(m) {
  if (m.type === 'chunk') {
    const key = hkey(m.cx, m.cz);
    pending.delete('c' + key);
    if (chunks.has(key) || !chunkWanted(m.cx, m.cz)) return;
    const t = m.terrain;
    const terrain = new THREE.Mesh(buildGeometry(t, t.index), MATS.terrain);
    terrain.position.set(m.ox, 0, m.oz); terrain.receiveShadow = true;
    terrain.matrixAutoUpdate = false; terrain.updateMatrix();
    scene.add(terrain);
    chunks.set(key, { cx: m.cx, cz: m.cz, meshes: [terrain, ...meshesFrom(m.groups, m.ox, m.oz)], foot: m.foot, footS: m.footS });
    footAt.dirty = true; cacheFoot(m.cx, m.cz, m.foot);
  } else if (m.type === 'segment') {
    pending.delete('s' + m.k);
    if (segments.has(m.k) || !segWanted(m.k)) return;
    segments.set(m.k, { meshes: meshesFrom(m.groups, m.ox, m.oz), lights: m.lights, foot: m.foot, footS: m.footS });
    footAt.dirty = true; cacheSegFoot(m.k, m.foot);
  }
}
function dispose(entry) { for (const mesh of entry.meshes) { scene.remove(mesh); mesh.geometry.dispose(); } }
let segRange = [0, 0];
function segWanted(k) { return k >= segRange[0] - 1 && k <= segRange[1] + 1; }
function chunkWanted(cx, cz) { return Math.hypot((cx + 0.5) * CHUNK - car.x, (cz + 0.5) * CHUNK - car.z) < VIEW_M + CHUNK * 1.5; }
function streamWorld(budgetMs, maxUploads) {
  const t0 = performance.now();
  world.ensureRoadZ(car.z + VIEW_M + 300);
  let n = 0; // uploads first, spread over frames so nothing hitches
  while (uploads.length && n < maxUploads && (n === 0 || performance.now() - t0 < budgetMs)) { upload(uploads.shift()); n++; }
  if (fallbackGen) {
    while (fallbackQueue.length && performance.now() - t0 < budgetMs + 4) {
      const req = fallbackQueue.shift();
      if (!pending.has(req.key)) continue;
      uploads.push((req.type === 'chunk' ? fallbackGen.chunk(req.cx, req.cz) : fallbackGen.segment(req.k)).msg);
    }
  }
  const ci = Math.floor(car.s / STEP);
  segRange = [Math.max(0, Math.floor((ci - 300) / SEG)), Math.floor((ci + 480) / SEG)];
  for (const [k, s] of segments) if (!segWanted(k)) { dispose(s); segments.delete(k); }
  for (const [key, c] of chunks) if (!chunkWanted(c.cx, c.cz)) { dispose(c); chunks.delete(key); }
  const MAXQ = fallbackGen ? 2 : 4;
  const segOrder = [];
  for (let k = segRange[0]; k <= segRange[1]; k++) if (!segments.has(k) && !pending.has('s' + k)) segOrder.push(k);
  segOrder.sort((a, b) => Math.abs(a * SEG - ci) - Math.abs(b * SEG - ci));
  const todo = [];
  const ccx = Math.floor(car.x / CHUNK), ccz = Math.floor(car.z / CHUNK), fx = Math.sin(car.h), fz = Math.cos(car.h), RV = QUALITY.view;
  for (let a = -RV - 1; a <= RV + 1; a++) for (let b = -RV - 1; b <= RV + 1; b++) {
    const cx = ccx + a, cz = ccz + b, key = hkey(cx, cz);
    if (chunks.has(key) || pending.has('c' + key)) continue;
    const dx = (cx + 0.5) * CHUNK - car.x, dz = (cz + 0.5) * CHUNK - car.z, dist = Math.hypot(dx, dz);
    if (dist > VIEW_M + CHUNK * 0.7) continue;
    todo.push({ cx, cz, key, p: dist * (1.25 - 0.5 * ((dx * fx + dz * fz) / (dist || 1))) });
  }
  todo.sort((p, q) => p.p - q.p);
  let si = 0, ti = 0;
  while (pending.size < MAXQ && (si < segOrder.length || ti < todo.length)) {
    const segNext = si < segOrder.length ? Math.abs(segOrder[si] * SEG - ci) * STEP : Infinity;
    const chunkNext = ti < todo.length ? todo[ti].p : Infinity;
    if (segNext <= chunkNext + 60) { const k = segOrder[si++]; request({ type: 'segment', k, key: 's' + k }); }
    else { const c = todo[ti++]; request({ type: 'chunk', cx: c.cx, cz: c.cz, key: 'c' + c.key }); }
  }
  return todo.length + segOrder.length + pending.size + uploads.length;
}

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------
const VM = {
  paint: new THREE.MeshPhysicalMaterial({ color: 0xb0090f, metalness: 0.5, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.04 }),
  chrome: std({ color: 0xe8eaec, metalness: 1, roughness: 0.12 }),
  glass: std({ color: 0x0b1118, metalness: 0.65, roughness: 0.03, transparent: true, opacity: 0.78 }),
  rubber: std({ color: 0x18181a, roughness: 0.92 }),
  dark: std({ color: 0x1c1d20, roughness: 0.6 }),
  seat: std({ color: 0x2a1d1a, roughness: 0.7 }),
  head: std({ color: 0xffffff, emissive: 0xfff2d8, emissiveIntensity: 0.4, roughness: 0.2 }),
  tail: std({ color: 0x400000, emissive: 0xff1a10, emissiveIntensity: 1.2, roughness: 0.3 }),
  plate: std({ color: 0xf2f2ea, roughness: 0.6 }),
  white: std({ color: 0xf6f2ea, roughness: 0.5 }),
};
SURF.chrome(VM.chrome); SURF.rim(VM.paint, 1.2);
const carsLib = createCars(THREE, VM);
// The player's car: chosen in the garage, remembered between visits. Starts on a procedural car and
// swaps to the detailed model as soon as it has loaded.
let player = null, carSpec = CARS[0], heroReady = false;
// Collision box of a car: the body's bounding box in the car's own frame, shrunk a hair so contact reads
// as touching. hl/hw = half length/width, oz = forward offset of the box centre from the car origin.
function carHalf(rig) {
  const C = rig.car, keep = C.matrix.clone(), pos = C.position.clone(), rot = C.rotation.clone();
  C.position.set(0, 0, 0); C.rotation.set(0, 0, 0); C.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(rig.body);
  C.position.copy(pos); C.rotation.copy(rot); C.matrix.copy(keep); C.updateMatrixWorld(true);
  if (b.isEmpty()) return { hl: 2.2, hw: 0.95, oz: 0 };
  return { hl: Math.max(1.2, (b.max.z - b.min.z) / 2 - 0.03), hw: Math.max(0.6, (b.max.x - b.min.x) / 2 - 0.03), oz: (b.max.z + b.min.z) / 2 };
}
let placeholderTimer = 0;
// step 5: exhaust backfire flames. HDR emissive cones (well above the bloom threshold) at the tail pipes,
// lit for a fraction of a second when the throttle snaps shut at speed. Visual only.
const flameMats = [new THREE.Color(7, 2.4, 0.5), new THREE.Color(1.6, 2.6, 9)].map((c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
const flameGeos = [[0.06, 0.5], [0.03, 0.22]].map(([r, h]) => new THREE.ConeGeometry(r, h, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -h / 2));
const flame = { t: 0, k: 0, groups: [], lastThr: 0 };
function exhaustTips(car) {
  car.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(car.matrixWorld).invert(), box = new THREE.Box3(), m = new THREE.Matrix4(), parts = [];
  car.traverse((o) => { if (!o.isMesh || !o.geometry) return; if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox.clone().applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld)); box.union(b); parts.push([o, b]); });
  const tips = [], c = new THREE.Vector3(), sz = new THREE.Vector3();
  for (const [o, b] of parts) {
    if (!(o.material === VM.chrome || /exhaust|muffler|tailpipe/i.test(o.name))) continue;
    b.getCenter(c); b.getSize(sz);
    if (c.z < box.min.z + 0.4 && c.y < 0.75 && sz.x < 0.3 && sz.y < 0.3) tips.push(new THREE.Vector3(c.x, c.y, b.min.z));
  }
  if (!tips.length) for (const x of [0.4, -0.4]) tips.push(new THREE.Vector3(x, box.min.y + 0.28, box.min.z + 0.02));
  return tips.slice(0, 4);
}
function attachFlames(rig) {
  flame.groups = exhaustTips(rig.car).map((p) => {
    const g = new THREE.Group(); g.position.copy(p); g.visible = false;
    for (let i = 0; i < 2; i++) g.add(new THREE.Mesh(flameGeos[i], flameMats[i]));
    rig.car.add(g); return g;
  });
}
function updateFlames(dt, speed) {
  const drop = flame.lastThr - throttle; flame.lastThr = throttle;
  if (drop > 0.04 && speed > 9 && flame.t <= 0 && Math.random() < 0.6) flame.t = 0.1 + Math.random() * 0.22;
  flame.t -= dt;
  const on = flame.t > 0;
  for (const g of flame.groups) {
    g.visible = on;
    if (on) { const f = 0.6 + Math.random() * 0.7; g.scale.set(f, f, 0.7 + Math.random() * 0.9); g.rotation.z = Math.random() * 6.28; }
  }
}
function installPlayer(rig, placeholder = false) {
  const old = player;
  if (old) scene.remove(old.car);
  player = rig; scene.add(rig.car);
  attachFlames(rig);
  rig.half = carHalf(rig);
  WB = rig.wheelBase;
  // a procedural stand-in while the hero model loads stays hidden (up to 4 s), so the car never pops shape
  clearTimeout(placeholderTimer);
  rig.car.visible = !placeholder;
  if (placeholder) placeholderTimer = setTimeout(() => { if (player === rig) rig.car.visible = true; }, 4000);
}
function chooseCar(id, paintHex) {
  const spec = CARS.find((c) => c.id === id) || CARS[0];
  carSpec = spec;
  VM.paint.color.setHex(paintHex ?? spec.color);
  if (spec.model) {
    if (!player) installPlayer(carsLib.buildProcedural(CARS[1]), true);
    return carsLib.buildModel(spec).then((rig) => { if (carSpec === spec) installPlayer(rig); heroReady = true; })
      .catch((e) => { console.warn('car model failed to load, using a procedural car', e); heroReady = true; if (carSpec === spec) installPlayer(carsLib.buildProcedural(CARS[1])); });
  }
  installPlayer(carsLib.buildProcedural(spec));
  heroReady = true;
  return Promise.resolve();
}
let WB = 2.8;

// Oncoming traffic: a pool of lower-detail versions of the procedural cars, reused
const TRAFFIC_COLORS = NY ? [0xf2b705, 0x2b2d33, 0xf2b705, 0xf4efe4, 0xf2b705, 0xb8bcc4, 0xf2b705, 0x1a2a4a] // yellow cabs
  : [0xf2c45a, 0x7fd1c7, 0xf4efe4, 0x8fb2f0, 0xe0533a, 0x2b2d33, 0xb8bcc4, 0x5a7a4a, 0xb0090f, 0x1f6fff];
const traffic = [];
const makeTrafficCar = (i, pool) => {
  let rig = null;
  try { rig = TC.buildNpcCar ? TC.buildNpcCar(carsLib, THREE, i, { region: REGION_ID, pool, seed: SEED }) : null; } catch (e) { console.warn('buildNpcCar failed', e); }
  if (!rig) {
    const paint = new THREE.MeshPhysicalMaterial({ color: TRAFFIC_COLORS[i % TRAFFIC_COLORS.length], metalness: 0.45, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.08 });
    const specs = CARS.filter((c) => !c.model);
    rig = carsLib.buildProcedural(specs[(i + 1) % specs.length], { lod: true, paint });
  }
  if (rig.beam && rig.beam.parent) rig.car.remove(rig.beam, rig.beam.target);
  rig.car.userData.rig = rig;
  rig.car.scale.setScalar(K.NPC_SCALE || 1); rig.car.userData.baseScale = K.NPC_SCALE || 1; // NPC traffic a little larger than life (docs/CITY_PLAN.md §1.3); the bbox halves follow
  rig.car.userData.half = carHalf(rig);
  rig.car.rotation.order = 'YXZ';
  rig.car.visible = false; scene.add(rig.car);
  return rig.car;
};
const trafficPool = Array.from({ length: MOBILE ? 12 : 18 }, (_, i) => makeTrafficCar(i, 'traffic'));
const gridPool = Array.from({ length: MOBILE ? 8 : 24 }, (_, i) => makeTrafficCar(i + 3, 'grid'));
const trafficRng = mulberry32(SEED ^ 0x7a1);

// ---------------------------------------------------------------------------
// Vehicle physics: fixed 120 Hz step, rendered with interpolation
// ---------------------------------------------------------------------------
const car = { x: 0, z: 0, y: 0, h: 0, vx: 0, vz: 0, yawRate: 0, slideT: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, pitch: 0, roll: 0, pv: 0, rv: 0, yv: 0, spin: 0, s: 0, lat: 0, d: 0, odo: 0, v: 0, vL: 0, comp: [0, 0, 0, 0] };
const prev = { x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0, steer: 0, spin: 0 };
const input = { up: false, down: false, left: false, right: false, hand: false, axis: 0 }; // axis: analog steering from the touch pad (-1..1, + = left)
let autoDrive = true, throttle = 0, brake = 0, shake = 0, cruise = CA ? 24.6 : 20.1, wetTime = 0;
const PHYS_DT = 1 / 120;
let physAcc = 0, alpha = 0;
const _cq = world.Q();
function curvatureAhead(s, dist) {
  let maxC = 0;
  const i0 = Math.floor(s / STEP), n = Math.floor(dist / STEP);
  for (let k = 0; k < n; k += 2) {
    const i = i0 + k;
    if (i + 4 >= road.nFinal) break;
    maxC = Math.max(maxC, (Math.abs(wrapAngle(road.hd[i + 4] - road.hd[i])) / (4 * STEP)) * (1 - 0.55 * (k / n)));
  }
  return maxC;
}
function wallLimit(z, side, s) {
  return world.districtAt(z) === 'causeway' ? ROAD_EDGE - 0.6 : Infinity;
}
const spring = (x, v, target, w, zeta, dt) => { v += (w * w * (target - x) - 2 * zeta * w * v) * dt; return [x + v * dt, v]; };
function physicsStep(dt) {
  roadQuery(car.x, car.z, _cq);
  if (_cq.d !== Infinity) { car.s = _cq.s; car.lat = _cq.lat; car.d = _cq.d; } else car.d = 99;
  const manualSteer = clamp((input.left ? 1 : 0) - (input.right ? 1 : 0) + input.axis, -1, 1);
  if (Math.abs(manualSteer) > 0.08 && autoDrive) setAuto(false);
  const fx = Math.sin(car.h), fz = Math.cos(car.h), lx = Math.cos(car.h), lz = -Math.sin(car.h);
  let vF = car.vx * fx + car.vz * fz, vL = car.vx * lx + car.vz * lz;
  let thr = 0, brk = 0;
  if (autoDrive) {
    if (input.up) cruise = Math.min(cruise + dt * 6, 40);
    if (input.down) cruise = Math.max(cruise - dt * 8, 6);
    const la = 10 + Math.abs(vF) * 0.8;
    const tp = roadPoint(car.s + la, LANE);
    const al = wrapAngle(Math.atan2(tp.x - car.x, tp.z - car.z) - car.h);
    const steerTarget = clamp(Math.atan(2 * WB * Math.sin(al) / Math.hypot(tp.x - car.x, tp.z - car.z)), -0.55, 0.55);
    const c = curvatureAhead(car.s, 40 + vF * 2.5);
    let gapA = stopLineGap(car.s, 1, vF);
    for (const t of traffic) if (t.lane > 0 && Math.abs(t.lat - car.lat) < 2) { const d = t.s - car.s; if (d > 0 && d < gapA) gapA = d; }
    const vt = Math.min(cruise, isCityAt(car.s) ? CITY_SPEED + Math.max(0, cruise - 24.6) : 99, Math.sqrt(2.8 / Math.max(c, 1e-4)), car.d > ROAD_EDGE ? 10 : 99, Math.sqrt(2 * 3.5 * Math.max(0, gapA - 8)));
    if (vF < vt - 0.3) thr = clamp((vt - vF) * 0.4, 0.12, 1);
    else if (vF > vt + 0.8) brk = clamp((vF - vt) * 0.18, 0, 1);
    car.steer += (steerTarget - car.steer) * (1 - Math.exp(-dt * 6));
  } else {
    const steerTarget = manualSteer * (0.55 / (1 + Math.abs(vF) / 13));
    if (input.up) thr = 1;
    if (input.down) brk = 1;
    const rate = input.axis !== 0 ? 3.2 : manualSteer === 0 ? 2.4 : 1.5; // analog pad follows the finger; keys ease in, return faster
    car.steer += clamp(steerTarget - car.steer, -rate * dt, rate * dt);
  }
  throttle += (thr - throttle) * (1 - Math.exp(-dt * 5));
  brake = brk;
  const onRoad = car.d < ROAD_EDGE + 0.3 || world.pavedAt(car.x, car.z) || (world.citySide(car.z, 1) && world.baseH(car.x, car.z) > 0.8); // city streets & plazas count as paved
  const inWater = groundAt(car.x, car.z) < WATER - 0.3;
  const vmax = carSpec.vmax;
  let acc = throttle * carSpec.acc * Math.max(0, 1 - vF / vmax);
  if (brk > 0) { if (vF > 0.3) acc -= 11 * brk; else if (!autoDrive) acc -= 4 * brk; }
  if (input.hand) acc -= Math.sign(vF) * 5;
  acc -= 0.25 * Math.sign(vF) + 0.0011 * vF * Math.abs(vF);
  if (!onRoad) acc -= Math.sign(vF) * (1.2 + Math.abs(vF) * (inWater ? 0.45 : 0.05));
  acc -= 9.8 * Math.sin(-car.pitch) * 0.6;
  const vF0 = vF;
  vF += acc * dt;
  if (vF0 > 0 && vF < 0 && (autoDrive || !(brk > 0))) vF = 0;
  if (throttle < 0.01 && !(brk > 0) && Math.abs(vF) < 0.2) vF = 0;
  vF = clamp(vF, -8, vmax);
  // yaw: bicycle model with a lateral-grip limit; the handbrake lets the tail step out
  const maxLat = input.hand ? 14 : onRoad ? carSpec.grip : 6;
  const lim = maxLat / Math.max(Math.abs(vF), 1);
  const yawT = clamp((vF * Math.tan(car.steer)) / WB, -lim, lim) * (input.hand ? 1.45 : 1);
  // after a hard hit the tyres let go for a moment, so the impulse (push and spin) is not erased at once
  const slide = car.slideT > 0;
  car.yawRate += (yawT - car.yawRate) * (1 - Math.exp(-dt * (input.hand ? 4 : slide ? 2.5 : 11)));
  car.h += car.yawRate * dt;
  vL *= Math.exp(-(input.hand ? 1.6 : slide ? 3 : onRoad ? 13 : 7) * dt);
  if (slide) car.slideT = Math.max(0, car.slideT - dt);
  const nfx = Math.sin(car.h), nfz = Math.cos(car.h), nlx = Math.cos(car.h), nlz = -Math.sin(car.h);
  car.vx = nfx * vF + nlx * vL; car.vz = nfz * vF + nlz * vL;
  car.x += car.vx * dt; car.z += car.vz * dt;
  car.v = vF; car.vL = vL;
  car.odo += Math.hypot(car.vx, car.vz) * dt;
  // walls: buildings line the sidewalks in the city; barriers on the causeways
  if (_cq.d !== Infinity) {
    const side = Math.sign(car.lat) || 1, wl = wallLimit(car.z, side, car.s);
    if (Math.abs(car.lat) > wl) {
      const rx = -_cq.dz, rz = _cq.dx, push = Math.abs(car.lat) - wl;
      car.x -= rx * side * push; car.z -= rz * side * push;
      const vOut = (car.vx * rx + car.vz * rz) * side;
      if (vOut > 0) {
        const fr = Math.exp(-dt * 1.5); // scraping along a wall costs a little speed, per second not per step
        car.vx = (car.vx - rx * side * vOut * 1.25) * fr; car.vz = (car.vz - rz * side * vOut * 1.25) * fr;
        if (vOut > 3) { shake = Math.min(1, vOut * 0.08); thud(vOut); }
      }
    }
  }
  // suspension: each wheel finds the ground; the body rides on damped springs
  const hw = WB / 2, tr = player.track;
  const gFL = groundAt(car.x + nfx * hw + nlx * tr, car.z + nfz * hw + nlz * tr), gFR = groundAt(car.x + nfx * hw - nlx * tr, car.z + nfz * hw - nlz * tr);
  const gBL = groundAt(car.x - nfx * hw + nlx * tr, car.z - nfz * hw + nlz * tr), gBR = groundAt(car.x - nfx * hw - nlx * tr, car.z - nfz * hw - nlz * tr);
  const gy = (gFL + gFR + gBL + gBR) / 4;
  [car.y, car.yv] = spring(car.y, car.yv, gy, 16, 0.85, dt);
  if (car.y < gy - 0.04) { car.y = gy - 0.04; car.yv = Math.max(car.yv, 0); }
  const latAcc = vF * car.yawRate;
  const pT = -Math.atan2((gFL + gFR) / 2 - (gBL + gBR) / 2, WB) - clamp(acc * 0.0045, -0.04, 0.04);
  const rT = Math.atan2((gFL + gBL) / 2 - (gFR + gBR) / 2, tr * 2) - clamp(latAcc * 0.0065, -0.06, 0.06);
  // a stiff, well-damped body: it settles on the ground plane and only leans a few hundredths of a radian
  const pG = -Math.atan2((gFL + gFR) / 2 - (gBL + gBR) / 2, WB), rG = Math.atan2((gFL + gBL) / 2 - (gFR + gBR) / 2, tr * 2);
  [car.pitch, car.pv] = spring(car.pitch, car.pv, pT, 14, 0.9, dt);
  [car.roll, car.rv] = spring(car.roll, car.rv, rT, 12, 0.9, dt);
  if (Math.abs(car.pitch - pG) > 0.05) { car.pitch = pG + Math.sign(car.pitch - pG) * 0.05; car.pv = 0; }
  if (Math.abs(car.roll - rG) > 0.06) { car.roll = rG + Math.sign(car.roll - rG) * 0.06; car.rv = 0; }
  car.bodyPitch = car.pitch - pG; car.bodyRoll = car.roll - rG;
  const planeY = (px, pz) => car.y + pz * Math.sin(-car.pitch) + px * Math.sin(car.roll);
  car.comp = [gFL - planeY(tr, hw), gFR - planeY(-tr, hw), gBL - planeY(tr, -hw), gBR - planeY(-tr, -hw)];
  car.spin += (vF * dt) / player.R;
  wetTime = inWater ? wetTime + dt : 0; // drove into the sea? back to the road
  if (wetTime > 1.6) toast(returnToRoad());
}
// ---------------------------------------------------------------------------
// Rigid bodies: every car is a hard 2-D box (oriented, SAT), pushed and spun by impulses. Nothing deforms.
// Footprints of buildings, walls, kerbs and parked cars are static boxes (infinite mass).
// ---------------------------------------------------------------------------
const SLOP = 0.005, REST = 0.2, MU = 0.45, ACTIVE_R = 120;
const PB = { kind: 'player', x: 0, z: 0, h: 0, vx: 0, vz: 0, w: 0, hl: 2.2, hw: 0.95, oz: 0, m: 1500, invM: 1 / 1500, I: 1, invI: 1, mode: 'ai' };
function setMass(o, m) { o.m = m; o.invM = 1 / m; o.I = m * (4 * o.hl * o.hl + 4 * o.hw * o.hw) / 12; o.invI = 1 / o.I; }
// give an NPC record (traffic / grid / cop) its body fields
let npcId = 0;
function initBody(o, kind, mesh, m) {
  const hf = mesh.userData.half;
  o.id = ++npcId;
  o.kind = kind; o.mesh = mesh; o.hl = hf.hl; o.hw = hf.hw; o.oz = hf.oz;
  setMass(o, m);
  o.vx = o.vx || 0; o.vz = o.vz || 0; o.w = 0; o.mode = 'ai'; o.freeT = 0; o.calmT = 0; o.act = false; o.touch = false;
  o.px = o.x; o.pz = o.z; o.ph = o.h; o.gy = groundAt(o.x, o.z); o.pitch = 0; o.roll = 0;
  return o;
}
function boxOf(o) {
  const s = Math.sin(o.h), c = Math.cos(o.h);
  o.fx = s; o.fz = c; o.rx = c; o.rz = -s;
  o.cx = o.x + s * o.oz; o.cz = o.z + c * o.oz; o.rad = Math.hypot(o.hl, o.hw);
}
// SAT between two boxes {cx,cz,fx,fz,rx,rz,hl,hw}. Fills c = {nx,nz,pen,px,pz}; n points from A to B.
const _cv = new Float64Array(8);
function corners(o, out) {
  const ax = o.fx * o.hl, az = o.fz * o.hl, bx = o.rx * o.hw, bz = o.rz * o.hw;
  out[0] = o.cx + ax + bx; out[1] = o.cz + az + bz; out[2] = o.cx + ax - bx; out[3] = o.cz + az - bz;
  out[4] = o.cx - ax - bx; out[5] = o.cz - az - bz; out[6] = o.cx - ax + bx; out[7] = o.cz - az + bz;
}
function obbContact(A, B, c) {
  const dx = B.cx - A.cx, dz = B.cz - A.cz;
  let best = Infinity, nx = 0, nz = 0, fromA = true;
  for (let i = 0; i < 4; i++) {
    const ux = i === 0 ? A.fx : i === 1 ? A.rx : i === 2 ? B.fx : B.rx, uz = i === 0 ? A.fz : i === 1 ? A.rz : i === 2 ? B.fz : B.rz;
    const ra = A.hl * Math.abs(A.fx * ux + A.fz * uz) + A.hw * Math.abs(A.rx * ux + A.rz * uz);
    const rb = B.hl * Math.abs(B.fx * ux + B.fz * uz) + B.hw * Math.abs(B.rx * ux + B.rz * uz);
    const d = dx * ux + dz * uz, ov = ra + rb - Math.abs(d);
    if (ov <= 0) return false;
    if (ov < best - 1e-4) { best = ov; const sg = d < 0 ? -1 : 1; nx = ux * sg; nz = uz * sg; fromA = i < 2; }
  }
  // contact point: the deepest vertex of the other box (midpoint of two for an edge-on contact)
  corners(fromA ? B : A, _cv);
  const sg = fromA ? 1 : -1;
  let i0 = -1, i1 = -1, d0 = Infinity, d1 = Infinity;
  for (let k = 0; k < 4; k++) {
    const d = (_cv[k * 2] * nx + _cv[k * 2 + 1] * nz) * sg;
    if (d < d0) { d1 = d0; i1 = i0; d0 = d; i0 = k; } else if (d < d1) { d1 = d; i1 = k; }
  }
  c.px = _cv[i0 * 2]; c.pz = _cv[i0 * 2 + 1];
  if (d1 - d0 < 0.05) { c.px = (c.px + _cv[i1 * 2]) / 2; c.pz = (c.pz + _cv[i1 * 2 + 1]) / 2; }
  c.nx = nx; c.nz = nz; c.pen = best;
  return true;
}
function applyImp(o, jx, jz, ja) { o.vx += jx * o.invM; o.vz += jz * o.invM; o.w += ja * o.invI; }
// position + velocity response for one contact; returns the normal impulse (N·s)
function resolve(A, B, c) {
  const im = A.invM + B.invM;
  if (im <= 0) return 0;
  const s = Math.max(0, c.pen - SLOP) / im;
  if (s > 0) {
    const ax = c.nx * s * A.invM, az = c.nz * s * A.invM, bx = c.nx * s * B.invM, bz = c.nz * s * B.invM;
    A.x -= ax; A.z -= az; A.cx -= ax; A.cz -= az; B.x += bx; B.z += bz; B.cx += bx; B.cz += bz;
  }
  const rAx = c.px - A.x, rAz = c.pz - A.z, rBx = c.px - B.x, rBz = c.pz - B.z;
  const vrx = (B.vx + B.w * rBz) - (A.vx + A.w * rAz), vrz = (B.vz - B.w * rBx) - (A.vz - A.w * rAx);
  const vn = vrx * c.nx + vrz * c.nz;
  if (vn >= 0) return 0;
  const kA = rAz * c.nx - rAx * c.nz, kB = rBz * c.nx - rBx * c.nz;
  const j = -(1 + REST) * vn / (im + kA * kA * A.invI + kB * kB * B.invI);
  applyImp(A, -j * c.nx, -j * c.nz, -j * kA); applyImp(B, j * c.nx, j * c.nz, j * kB);
  // Coulomb friction along the contact
  const tx = -c.nz, tz = c.nx;
  const wrx = (B.vx + B.w * rBz) - (A.vx + A.w * rAz), wrz = (B.vz - B.w * rBx) - (A.vz - A.w * rAx);
  const vt = wrx * tx + wrz * tz, tA = rAz * tx - rAx * tz, tB = rBz * tx - rBx * tz;
  let jt = -vt / (im + tA * tA * A.invI + tB * tB * B.invI);
  jt = clamp(jt, -MU * j, MU * j);
  applyImp(A, -jt * tx, -jt * tz, -jt * tA); applyImp(B, jt * tx, jt * tz, jt * tB);
  A.touch = B.touch = true;
  return j;
}

// ---- static solids: footprints near the player in a 16 m hash grid
const FOOT_CELL = 16, footGrid = new Map(), FOOT_R = 160;
let nearFoot = new Float64Array(0), nearN = 0, footStamp = new Int32Array(0), footQuery = 0;
const footAt = { x: 1e9, z: 1e9, dirty: true };
const fkey = (ix, iz) => (ix + 32768) * 65536 + (iz + 32768);
function gatherFootprints() {
  if (!footAt.dirty && Math.hypot(car.x - footAt.x, car.z - footAt.z) < 10) return;
  footAt.x = car.x; footAt.z = car.z; footAt.dirty = false;
  footGrid.clear();
  const list = [];
  const add = (f) => {
    if (!f) return;
    for (let i = 0; i + 4 < f.length; i += 5) {
      const dx = f[i] - car.x, dz = f[i + 1] - car.z, r = Math.hypot(f[i + 3], f[i + 4]) + FOOT_R;
      if (dx * dx + dz * dz < r * r) list.push(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4]);
    }
  };
  const W = FOOT_R + 110;
  for (const c of chunks.values()) if (Math.abs((c.cx + 0.5) * CHUNK - car.x) < W && Math.abs((c.cz + 0.5) * CHUNK - car.z) < W) { add(c.foot); add(c.footS); }
  for (const sg of segments.values()) { add(sg.foot); add(sg.footS); }
  nearN = list.length / 5;
  if (nearFoot.length < nearN * 9) { nearFoot = new Float64Array(nearN * 9 + 90); footStamp = new Int32Array(nearN + 10); }
  for (let k = 0; k < nearN; k++) { // stored as a ready box: cx, cz, fx, fz, rx, rz, hl, hw, rad (h = +rot, hl = halfZ, hw = halfX)
    const x = list[k * 5], z = list[k * 5 + 1], rot = list[k * 5 + 2], hx = list[k * 5 + 3], hz = list[k * 5 + 4], s = Math.sin(rot), c = Math.cos(rot), o = k * 9;
    nearFoot[o] = x; nearFoot[o + 1] = z; nearFoot[o + 2] = s; nearFoot[o + 3] = c; nearFoot[o + 4] = c; nearFoot[o + 5] = -s; nearFoot[o + 6] = hz; nearFoot[o + 7] = hx; nearFoot[o + 8] = Math.hypot(hx, hz);
    const r = nearFoot[o + 8];
    for (let ix = Math.floor((x - r) / FOOT_CELL); ix <= Math.floor((x + r) / FOOT_CELL); ix++) for (let iz = Math.floor((z - r) / FOOT_CELL); iz <= Math.floor((z + r) / FOOT_CELL); iz++) {
      const key = fkey(ix, iz); let a = footGrid.get(key);
      if (!a) footGrid.set(key, a = []);
      a.push(k);
    }
  }
}
const STATIC = { x: 0, z: 0, cx: 0, cz: 0, fx: 0, fz: 1, rx: 1, rz: 0, hl: 1, hw: 1, vx: 0, vz: 0, w: 0, invM: 0, invI: 0, touch: false };
const _ct = { nx: 0, nz: 0, pen: 0, px: 0, pz: 0 };
// collide one dynamic body against the static boxes; returns the largest impulse
function collideStatics(o) {
  if (!nearN) return 0;
  footQuery++;
  let jMax = 0;
  const r = o.rad + 0.5;
  for (let ix = Math.floor((o.cx - r) / FOOT_CELL); ix <= Math.floor((o.cx + r) / FOOT_CELL); ix++) for (let iz = Math.floor((o.cz - r) / FOOT_CELL); iz <= Math.floor((o.cz + r) / FOOT_CELL); iz++) {
    const a = footGrid.get(fkey(ix, iz));
    if (!a) continue;
    for (let n = 0; n < a.length; n++) {
      const k = a[n];
      if (footStamp[k] === footQuery) continue;
      footStamp[k] = footQuery;
      const f = k * 9, dx = nearFoot[f] - o.cx, dz = nearFoot[f + 1] - o.cz, rr = nearFoot[f + 8] + o.rad;
      if (dx * dx + dz * dz > rr * rr) continue;
      STATIC.cx = STATIC.x = nearFoot[f]; STATIC.cz = STATIC.z = nearFoot[f + 1];
      STATIC.fx = nearFoot[f + 2]; STATIC.fz = nearFoot[f + 3]; STATIC.rx = nearFoot[f + 4]; STATIC.rz = nearFoot[f + 5]; STATIC.hl = nearFoot[f + 6]; STATIC.hw = nearFoot[f + 7];
      if (obbContact(o, STATIC, _ct)) jMax = Math.max(jMax, resolve(o, STATIC, _ct));
    }
  }
  return jMax;
}

// ---- the solver: player + NPCs within ACTIVE_R, sweep-and-prune on x, 4 iterations, statics last
const solverBodies = [];
let hitJ = 0, lastBumpToast = -9, lastThud = -9, wasTouching = false;
function solveContacts() {
  const B = solverBodies;
  for (const o of B) { boxOf(o); o.touch = false; o.vx0 = o.vx; o.vz0 = o.vz; o.w0 = o.w; }
  let jPlayer = 0;
  for (let it = 0; it < 4; it++) {
    B.sort((p, q) => (p.cx - p.rad) - (q.cx - q.rad));
    for (let i = 0; i < B.length; i++) {
      const A = B[i], xMax = A.cx + A.rad;
      for (let k = i + 1; k < B.length; k++) {
        const C = B[k];
        if (C.cx - C.rad > xMax) break;
        const dx = C.cx - A.cx, dz = C.cz - A.cz, rr = A.rad + C.rad;
        if (dx * dx + dz * dz > rr * rr || !obbContact(A, C, _ct)) continue;
        const j = resolve(A, C, _ct);
        if (A === PB || C === PB) jPlayer += j;
      }
    }
    // statics: the player, cops, and NPCs knocked loose (lane-following NPCs trust their lanes, so a kerb never frees them)
    for (const o of B) if (o === PB || o.kind === 'cop' || o.mode === 'free' || o.mode === 'stalled') { const j = collideStatics(o); if (o === PB) jPlayer += j; }
  }
  return jPlayer;
}
// after the solve: NPCs on autopilot absorb small nudges; a real hit sets them free
function settleNpc(o) {
  if (!o.touch || (o.mode !== 'ai' && o.mode !== 'recover')) return;
  const dv = Math.hypot(o.vx - o.vx0, o.vz - o.vz0), dw = Math.abs(o.w - o.w0);
  if (dv < 1.2 && dw < 0.15) {
    o.v = Math.max(0, o.vx * Math.sin(o.h) + o.vz * Math.cos(o.h));
    o.w = o.w0;
    if (o.kind === 'traffic') { // keep the solved position: back to road coordinates
      roadQuery(o.x, o.z, _tq);
      if (_tq.d !== Infinity) { o.s = _tq.s; o.lat = clamp(_tq.lat, o.lane0 - 0.5, o.lane0 + 0.5); }
    }
  } else { o.mode = 'free'; o.freeT = 0; o.calmT = 0; }
}
// free bodies coast: rolling drag, brakes after 0.4 s, sliding friction sideways, spin decays
function freeStep(o, dt) {
  o.freeT += dt;
  let s = Math.sin(o.h), c = Math.cos(o.h);
  let vF = o.vx * s + o.vz * c, vL = o.vx * c - o.vz * s;
  vF *= Math.exp(-0.6 * dt);
  if (o.freeT > 0.4 || o.mode === 'stalled') vF -= Math.sign(vF) * Math.min(Math.abs(vF), 6 * dt);
  vL -= Math.sign(vL) * Math.min(Math.abs(vL), 8 * dt);
  o.w *= Math.exp(-2.5 * dt);
  if (Math.abs(o.w) < 0.02 && Math.abs(vF) < 0.3) o.w *= 0.5;
  o.h += o.w * dt;
  s = Math.sin(o.h); c = Math.cos(o.h);
  o.vx = s * vF + c * vL; o.vz = c * vF - s * vL;
  o.x += o.vx * dt; o.z += o.vz * dt;
  o.v = vF;
  if (Math.hypot(o.vx, o.vz) < 0.6 && Math.abs(o.w) < 0.1) o.calmT += dt; else o.calmT = 0;
}
function savePrev() { prev.x = car.x; prev.y = car.y; prev.z = car.z; prev.h = car.h; prev.pitch = car.pitch; prev.roll = car.roll; prev.steer = car.steer; prev.spin = car.spin; }
function allNpcs() { return [...traffic, ...gridCars, ...chase.cops]; }
function stepPhysics(dt) {
  const t0 = performance.now();
  physAcc += dt;
  const npcs = allNpcs(), act = [];
  for (const o of npcs) { o.act = (o.x - car.x) ** 2 + (o.z - car.z) ** 2 < ACTIVE_R * ACTIVE_R; if (o.act) act.push(o); }
  PB.hl = player.half.hl; PB.hw = player.half.hw; PB.oz = player.half.oz; setMass(PB, carSpec.mass ?? 1500);
  let n = 0;
  while (physAcc >= PHYS_DT && n < 12) {
    savePrev();
    for (const o of act) { o.px = o.x; o.pz = o.z; o.ph = o.h; }
    physicsStep(PHYS_DT);
    for (const o of act) npcStep(o, PHYS_DT);
    // the player joins the solve as a body view
    PB.x = car.x; PB.z = car.z; PB.h = car.h; PB.vx = car.vx; PB.vz = car.vz; PB.w = car.yawRate;
    const x0 = car.x, z0 = car.z;
    solverBodies.length = 0; solverBodies.push(PB, ...act);
    const j = solveContacts();
    car.x = PB.x; car.z = PB.z; car.vx = PB.vx; car.vz = PB.vz; car.yawRate = PB.w;
    if (PB.touch && !wasTouching) { prev.x += car.x - x0; prev.z += car.z - z0; } // the first frame of an impact never shows overlap
    wasTouching = PB.touch;
    for (const o of act) settleNpc(o);
    if (j > 300) playerHit(j);
    physAcc -= PHYS_DT; n++;
  }
  if (n === 12) physAcc = 0;
  alpha = physAcc / PHYS_DT;
  stats.physMs = lerp(stats.physMs || 0, performance.now() - t0, 0.1);
}
function playerHit(j) {
  car.slideT = Math.max(car.slideT, Math.min(0.8, j / 1500 * 0.12));
  shake = Math.max(shake, Math.min(1, j / 9000));
  hitJ = Math.max(hitJ, j);
  if (j > 1500 && simT - lastThud > 0.25) { lastThud = simT; thud(j / 600); }
  if (j > 4000 && simT - lastBumpToast > 1) { lastBumpToast = simT; toast('bump'); }
}
// NPCs are drawn at the same interpolated time as the player; pitch and roll follow the ground under the box
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4();
let npcFrame = 0;
let npcDt = 0;
function renderNpcs(a, dt = 0) {
  npcFrame++; npcDt = dt;
  const list = allNpcs();
  for (let i = 0; i < list.length; i++) {
    const o = list[i], M = o.mesh;
    if (!M || !M.visible) continue;
    const x = lerp(o.px, o.x, a), z = lerp(o.pz, o.z, a), h = o.ph + wrapAngle(o.h - o.ph) * a;
    if ((i + npcFrame) % 3 === 0 || o.pitch === undefined) {
      const s = Math.sin(h), c = Math.cos(h), L = o.hl * 0.8, W = o.hw * 0.8;
      const gF = (groundAt(x + s * L + c * W, z + c * L - s * W) + groundAt(x + s * L - c * W, z + c * L + s * W)) / 2;
      const gB = (groundAt(x - s * L + c * W, z - c * L - s * W) + groundAt(x - s * L - c * W, z - c * L + s * W)) / 2;
      const gl = (groundAt(x + c * W, z - s * W)), gr = groundAt(x - c * W, z + s * W);
      o.pitch = -Math.atan2(gF - gB, 2 * L); o.roll = Math.atan2(gl - gr, 2 * W); o.gy = (gF + gB) / 2;
    } else o.gy = lerp(o.gy, groundAt(x, z), 0.5);
    M.position.set(x, o.gy + 0.02, z);
    M.rotation.set(o.pitch, h, o.roll, 'YXZ');
    if (TC.updateNpcLights) TC.updateNpcLights(M, o, npcDt);
  }
}
function inView(x, z) {
  _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _frustum.setFromProjectionMatrix(_pm);
  return _frustum.containsPoint(_v4.set(x, groundAt(x, z) + 1, z));
}
const R = { x: 0, y: 0, z: 0, h: 0 }; // interpolated render pose
function applyCarPose() {
  const a = alpha;
  R.x = lerp(prev.x, car.x, a); R.y = lerp(prev.y, car.y, a); R.z = lerp(prev.z, car.z, a);
  R.h = prev.h + wrapAngle(car.h - prev.h) * a;
  const C = player.car;
  C.position.set(R.x, R.y, R.z);
  C.rotation.set(lerp(prev.pitch, car.pitch, a), R.h, lerp(prev.roll, car.roll, a), 'YXZ');
  const st = lerp(prev.steer, car.steer, a), sp = lerp(prev.spin, car.spin, a);
  player.wheels.forEach((w, i) => {
    w.spin.rotation.x = sp;
    if (w.front) w.pivot.rotation.y = st;
    w.pivot.position.y = player.R + clamp(car.comp[i], -0.12, 0.1);
  });
}
function placeCar(x, z, h, spd = 0) {
  car.x = x; car.z = z; car.h = h; car.y = groundAt(x, z); car.yv = 0;
  car.vx = Math.sin(h) * spd; car.vz = Math.cos(h) * spd; car.yawRate = 0; car.steer = 0; car.pitch = 0; car.roll = 0; car.pv = 0; car.rv = 0; car.slideT = 0;
  roadQuery(x, z, _cq);
  if (_cq.d !== Infinity) { car.s = _cq.s; car.lat = _cq.lat; car.d = _cq.d; } else car.d = 99;
  savePrev(); camInit = false; wetTime = 0; footAt.dirty = true;
}
// back to the nearest street: the boulevard if it is close, else the nearest open-city street
function returnToRoad() {
  const q = roadQuery(car.x, car.z, world.Q());
  const spd = Math.min(Math.max(car.v, 0), 14);
  if (q.d > 150) {
    const p = world.nearestStreetPoint(car.x, car.z);
    if (p) {
      const h = Math.cos(p.h - car.h) >= 0 ? p.h : p.h + Math.PI, fx = Math.sin(h), fz = Math.cos(h);
      placeCar(p.x - fz * LANE, p.z + fx * LANE, h, Math.min(spd, 8));
      return 'back on the street';
    }
  }
  const s = q.d !== Infinity ? q.s : car.s;
  const p = roadPoint(s, LANE);
  placeCar(p.x, p.z, p.h, spd);
  car.s = s; car.lat = LANE; car.d = LANE;
  return 'back on the road';
}
// ---------------------------------------------------------------------------
// The living city: signals, two-way traffic, pedestrians, police chases
// ---------------------------------------------------------------------------
const CITY_SPEED = 15.6;
const xingHalf = (m) => (world.xingHalf ? world.xingHalf(m) : K.GRID_HALF); // half-width of the cross street at crossing m // 35 mph in town
const SIG_CYCLE = 26;
function signalState(m) { const t = (simT + m * 7.3 + 1000 * SIG_CYCLE) % SIG_CYCLE; return t < 15 ? 'g' : t < 18 ? 'y' : 'r'; }
const isCityAt = (s) => { const i = clamp(Math.floor(s / STEP), 0, road.nFinal - 1); return world.citySide(road.zs[i], 1); };
// distance (along travel direction `dir`) to the next stop line this car must respect, or Infinity
function stopLineGap(s, dir, v) {
  const m = world.xingNext(s, dir), xs = world.xingS(m);
  const stopS = xs - dir * (xingHalf(m) + 3.4), d = (stopS - s) * dir;
  if (d < 0.5 || d > 140 || !isCityAt(xs) || !world.xingSig(m)) return Infinity;
  const st = signalState(m);
  if (st === 'g' || (st === 'y' && d < v * 1.3)) return Infinity;
  return d;
}

// ---- signal lamps (instanced, recoloured every frame)
const lampGeo = new THREE.BoxGeometry(0.26, 0.26, 0.05);
const lamps = new THREE.InstancedMesh(lampGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), 192);
lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage); lamps.frustumCulled = false; lamps.count = 0;
scene.add(lamps);
const LAMP_ON = [new THREE.Color(6, 0.4, 0.3), new THREE.Color(6, 3.2, 0.3), new THREE.Color(0.4, 6, 1.4)], LAMP_OFF = new THREE.Color(0.06, 0.06, 0.06);
const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _e4 = new THREE.Euler(), _v4 = new THREE.Vector3(), _s4 = new THREE.Vector3(1, 1, 1);
function updateSignals() {
  let n = 0;
  const m0 = world.xingNear(car.s).m - 2;
  for (let m = Math.max(1, m0); m < m0 + 8 && n < 180; m++) {
    const sb = world.xingS(m);
    if (sb / STEP >= road.nFinal - 4 || !isCityAt(sb) || !world.xingSig(m)) continue;
    const st = signalState(m), xh = xingHalf(m), xj = world.xingJ ? world.xingJ(m) : -1;
    for (const side of [1, -1]) {
      if (!world.citySide(roadPoint(sb).z, side)) continue;
      if (xj !== -1) { // in the open city the poles stand only where a cross street meets this side (as gen.js builds them)
        const q = roadPoint(sb, side * 20), i = Math.floor(q.x / CHUNK);
        if (!(world.edgeOn(1, i, xj) || world.edgeOn(1, i + side, xj) || world.edgeOn(1, i - side, xj))) continue;
      }
      for (const hl of [LANE, K.LANE2]) {
        const hd = roadPoint(sb - side * (xh + 2.2), side * hl), lz = -side * 0.21, cs = Math.cos(hd.h), sn = Math.sin(hd.h);
        [['r', 0.82], ['y', 0.42], ['g', 0.02]].forEach(([k, dy], j) => {
          _v4.set(hd.x + lz * sn, hd.y + 0.17 + 4.7 + dy + 0.12, hd.z + lz * cs);
          _q4.setFromEuler(_e4.set(0, hd.h, 0));
          lamps.setMatrixAt(n, _m4.compose(_v4, _q4, _s4));
          lamps.setColorAt(n, st === k ? LAMP_ON[j] : LAMP_OFF);
          n++;
        });
      }
    }
  }
  lamps.count = n;
  lamps.instanceMatrix.needsUpdate = true;
  if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
}

// ---- two-way traffic: follows the car ahead, stops at red lights. Think per frame, move per physics step.
const _tq = world.Q();
// distance ahead to the nearest body roughly in front of o (along heading h), within a lane-wide corridor
function bodyGapAhead(o, h, maxD, corridor = 2.2) {
  const fx = Math.sin(h), fz = Math.cos(h);
  let gap = Infinity, v = 0;
  const test = (q, qv) => {
    if (q === o) return;
    const dx = q.x - o.x, dz = q.z - o.z, a = dx * fx + dz * fz;
    if (a <= 0 || a > maxD) return;
    if (Math.abs(dx * fz - dz * fx) > corridor + (q.hw || 1) - 1) return;
    const d = a - (q.hl || 2.2) + 2.2;
    if (d < gap) { gap = d; v = qv; }
  };
  test(car, Math.max(0, car.vx * fx + car.vz * fz));
  for (const q of traffic) if (q.mode !== 'ai' || q.lane !== o.lane) test(q, q.mode === 'ai' ? q.v * Math.cos(q.h - h) : 0);
  for (const q of gridCars) test(q, q.mode === 'ai' ? q.v * Math.cos(q.h - h) : 0);
  for (const q of chase.cops) test(q, q.v || 0);
  return [gap, v];
}
function trafficPose(t) { // pose on the lane from (s, lat)
  const p = roadPoint(t.s, t.lat);
  t.x = p.x; t.z = p.z; t.h = p.h + (t.lane < 0 ? Math.PI : 0);
}
function trafficThink(t, dt) {
  const dir = t.lane;
  if (t.mode !== 'ai') { // knocked loose: keep road coordinates up to date for despawn and other drivers
    roadQuery(t.x, t.z, _tq); if (_tq.d !== Infinity) { t.s = _tq.s; t.lat = _tq.lat; }
    return;
  }
  let gap = Infinity, leadV = 0;
  for (const o of traffic) if (o !== t && o.mode === 'ai' && o.lane === t.lane && Math.abs(o.lat - t.lat) < 1.2) { const d = (o.s - t.s) * dir; if (d > 0 && d < gap) { gap = d; leadV = o.v; } }
  if (Math.abs(car.lat - t.lat) < 2 && car.d < ROAD_EDGE + 1) { const d = (car.s - t.s) * dir; if (d > 0 && d < gap) { gap = d; leadV = Math.max(0, car.v * dir); } }
  if (t.act) { const [g2, v2] = bodyGapAhead(t, t.h, 60); if (g2 < gap) { gap = g2; leadV = v2; } }
  gap = Math.min(gap, stopLineGap(t.s, dir, t.v));
  const limit = isCityAt(t.s) ? Math.min(t.v0, CITY_SPEED) : t.v0;
  t.want = Math.min(limit, Math.sqrt(2 * 4 * Math.max(0, gap - 7)), gap < 25 ? leadV + (gap - 9) * 0.4 : Infinity);
  if (!t.act) { // far away: kinematic, per frame, never free
    t.v = Math.max(0, t.v + clamp(t.want - t.v, -7 * dt, 2.4 * dt));
    t.s += t.v * dir * dt; trafficPose(t);
    t.px = t.x; t.pz = t.z; t.ph = t.h; t.vx = Math.sin(t.h) * t.v; t.vz = Math.cos(t.h) * t.v; t.w = 0;
  }
}
function trafficStep(t, dt) {
  if (t.mode === 'ai') {
    t.v = Math.max(0, t.v + clamp(t.want - t.v, -7 * dt, 2.4 * dt));
    const x0 = t.x, z0 = t.z, h0 = t.h;
    t.s += t.v * t.lane * dt; trafficPose(t);
    t.vx = (t.x - x0) / dt; t.vz = (t.z - z0) / dt; t.w = wrapAngle(t.h - h0) / dt;
  } else if (t.mode === 'recover') {
    const r = t.rec; r.t += dt;
    const k = smooth(r.t / 1.2), p = roadPoint(t.s, t.lat), ph = p.h + (t.lane < 0 ? Math.PI : 0);
    const nx = lerp(r.x, p.x, k), nz = lerp(r.z, p.z, k), nh = r.h + wrapAngle(ph - r.h) * k;
    t.vx = (nx - t.x) / dt; t.vz = (nz - t.z) / dt; t.w = wrapAngle(nh - t.h) / dt;
    t.x = nx; t.z = nz; t.h = nh;
    if (r.t >= 1.2) { t.mode = 'ai'; t.v = 0; t.rec = null; }
  } else {
    freeStep(t, dt);
    if (t.mode === 'free' && t.calmT > 1) { // settled: back into the lane if it is roughly lined up, else it stays put
      roadQuery(t.x, t.z, _tq);
      const lane = t.lane0, roadH = Math.atan2(_tq.dx, _tq.dz) + (t.lane < 0 ? Math.PI : 0);
      if (_tq.d !== Infinity && Math.abs(_tq.lat - lane) < 1.4 && Math.abs(wrapAngle(t.h - roadH)) < 0.5) {
        t.mode = 'recover'; t.s = _tq.s; t.lat = lane; t.rec = { x: t.x, z: t.z, h: t.h, t: 0 }; t.vx = t.vz = t.w = 0;
      } else { t.mode = 'stalled'; t.stallT = 0; }
    }
  }
}
// a spot is clear if no car body (or the player) is within d metres
function spotClear(x, z, d = 9) {
  if ((car.x - x) ** 2 + (car.z - z) ** 2 < d * d) return false;
  for (const o of allNpcs()) if ((o.x - x) ** 2 + (o.z - z) ** 2 < d * d) return false;
  return true;
}
function spawnTraffic(s, lat, lane, v0, mode = 'ai') {
  const mesh = trafficPool.pop(); mesh.visible = true;
  const t = { s, lane, lat, lane0: lat, v: v0, v0, want: v0, x: 0, z: 0, h: 0 };
  trafficPose(t); initBody(t, 'traffic', mesh, 1400);
  t.vx = Math.sin(t.h) * v0; t.vz = Math.cos(t.h) * v0;
  t.mode = mode; traffic.push(t);
  return t;
}
function despawnNpc(list, pool, i) { const o = list[i]; o.mesh.visible = false; pool.push(o.mesh); list.splice(i, 1); }
function updateTraffic(dt) {
  const city = isCityAt(car.s);
  for (let i = traffic.length - 1; i >= 0; i--) {
    const t = traffic[i];
    t.act = (t.x - car.x) ** 2 + (t.z - car.z) ** 2 < ACTIVE_R * ACTIVE_R;
    const rel = t.s - car.s;
    if (rel < -160 || rel > 640 || t.s / STEP >= road.nFinal - 3 || t.s < 4) { despawnNpc(traffic, trafficPool, i); continue; }
    if (t.mode === 'stalled') { // a wreck in the road: cleared away once nobody is looking
      t.stallT += dt;
      const d2 = (t.x - car.x) ** 2 + (t.z - car.z) ** 2;
      if ((d2 > 90 * 90 || t.stallT > 20) && !inView(t.x, t.z)) { despawnNpc(traffic, trafficPool, i); continue; }
    }
    trafficThink(t, dt);
  }
  // keep a few cars around in each lane; more in town. The boulevard only matters when you are on it.
  if (car.d > 300) return;
  for (const lane of [1, -1]) {
    const want = city ? (MOBILE ? 6 : 8) : 3;
    if (traffic.filter((t) => t.lane === lane).length >= want || !trafficPool.length || trafficRng() > dt * 2) continue;
    const s = lane > 0 ? car.s + (trafficRng() < 0.75 ? 160 + trafficRng() * 300 : -110 - trafficRng() * 40) : car.s + 220 + trafficRng() * 300;
    const lat = lane * (trafficRng() < 0.5 ? LANE : K.LANE2); // inner (passing) or outer (slow) lane
    if (s / STEP >= road.nFinal - 4 || s < 10 || traffic.some((t) => Math.abs(t.lat - lat) < 1 && Math.abs(t.s - s) < 30)) continue;
    const p = roadPoint(s, lat);
    if (!spotClear(p.x, p.z)) continue;
    spawnTraffic(s, lat, lane, (city ? 14 : 20) + trafficRng() * 6 + (Math.abs(lat) === LANE ? 3 : 0));
  }
}

// ---- back-street traffic: cars on the city street lattice, turning at the corners (bicycle steering)
const gridCars = [], nodeRes = new Map();
function legAt(x, z, dx, dz) {
  const L = world.gridLeg(x, z, dx, dz);
  if (!L) return null;
  return { x0: x, z0: z, dx, dz, x1: L.x1, z1: L.z1, len: L.len, art: L.art, lanes: L.lanes && L.lanes.length ? L.lanes : [LANE], v0: L.v0 || 11 };
}
function chooseNextLeg(c) {
  const L = c.leg, opts = [];
  for (const [dx, dz, turn] of [[L.dx, L.dz, 0], [-L.dz, L.dx, 1], [L.dz, -L.dx, 1]]) {
    const n = legAt(L.x1, L.z1, dx, dz);
    if (!n) continue;
    const w = turn === 0 ? (L.art && n.art ? 6 : 2) : (n.art && !L.art ? 2 : 1);
    opts.push([n, w]);
  }
  if (!opts.length) { const back = legAt(L.x1, L.z1, -L.dx, -L.dz); c.next = back; return; }
  let tot = 0; for (const o of opts) tot += o[1];
  let r = trafficRng() * tot;
  for (const o of opts) { r -= o[1]; if (r <= 0) { c.next = o[0]; return; } }
  c.next = opts[opts.length - 1][0];
}
const laneOff = (leg, i) => leg.lanes[Math.min(i, leg.lanes.length - 1)];
function legPoint(leg, s, lane) { const lo = laneOff(leg, lane); return [leg.x0 + leg.dx * s - leg.dz * lo, leg.z0 + leg.dz * s + leg.dx * lo]; }
function gridThink(c, dt) {
  if (c.mode !== 'ai') return;
  if (!c.next) chooseNextLeg(c);
  const L = c.leg, sCur = (c.x - L.x0) * L.dx + (c.z - L.z0) * L.dz, toNode = L.len - sCur;
  let want = c.v0;
  if (c.next && (c.next.dx !== L.dx || c.next.dz !== L.dz) && toNode < 30) want = Math.min(want, 5.5 + Math.max(0, toNode - 8) * 0.35); // slow for the turn
  if (toNode < 16 && toNode > -4) { // one car at a time through a junction: whoever got there first
    const nk = L.x1 * 1e6 + L.z1, own = nodeRes.get(nk);
    if (own && own !== c && own.mesh.visible && gridCars.includes(own) && Math.hypot(own.x - L.x1, own.z - L.z1) < 15) want = Math.min(want, Math.max(0, (toNode - 9.5) * 0.9));
    else nodeRes.set(nk, c);
  }
  const [gap, leadV] = bodyGapAhead(c, c.h, 26);
  if (gap < 26) want = Math.min(want, Math.max(0, (gap - 7.5) * 0.8), leadV + Math.max(0, gap - 9) * 0.5);
  c.want = want;
  if (!c.act) { c.px = c.x; c.pz = c.z; c.ph = c.h; gridDrive(c, dt); c.px = c.x; c.pz = c.z; c.ph = c.h; }
}
function gridDrive(c, dt) { // follow the lane with a bicycle model: the car turns, it never slides sideways
  c.v = Math.max(0, c.v + clamp(c.want - c.v, -8 * dt, 2.5 * dt));
  let L = c.leg, sCur = (c.x - L.x0) * L.dx + (c.z - L.z0) * L.dz;
  if (sCur >= L.len && c.next) { c.leg = L = c.next; c.next = null; c.li = Math.min(c.li, L.lanes.length - 1); sCur = (c.x - L.x0) * L.dx + (c.z - L.z0) * L.dz; c.v0 = L.v0 * c.vk; }
  c.lo = laneOff(L, c.li); // this car's lane offset from the street's centre line
  const look = 4 + c.v * 0.45, sa = sCur + look;
  const [tx, tz] = sa <= L.len || !c.next ? legPoint(L, Math.min(sa, L.len + 4), c.li) : legPoint(c.next, sa - L.len, c.li);
  const err = wrapAngle(Math.atan2(tx - c.x, tz - c.z) - c.h), lim = Math.max(0.3, c.v) * Math.tan(0.5) / 2.7 * dt;
  const dh = clamp(err, -lim, lim);
  c.h += dh; c.w = dh / dt;
  c.vx = Math.sin(c.h) * c.v; c.vz = Math.cos(c.h) * c.v;
  c.x += c.vx * dt; c.z += c.vz * dt;
}
function gridStep(c, dt) {
  if (c.mode === 'ai') gridDrive(c, dt);
  else { freeStep(c, dt); if (c.mode === 'free' && c.calmT > 1) { c.mode = 'stalled'; c.stallT = 0; } }
}
function spawnGridCar(ix, iz, leg, v0, lane, mode = 'ai') {
  const mesh = gridPool.pop(); mesh.visible = true;
  const [x, z] = legPoint(leg, 0, lane);
  const c = { leg, next: null, li: lane, x, z, h: Math.atan2(leg.dx, leg.dz), v: v0, v0, vk: v0 / leg.v0, want: v0 };
  initBody(c, 'grid', mesh, 1400);
  c.vx = Math.sin(c.h) * v0; c.vz = Math.cos(c.h) * v0; c.mode = mode;
  gridCars.push(c);
  return c;
}
function updateGridCars(dt) {
  for (let i = gridCars.length - 1; i >= 0; i--) {
    const c = gridCars[i];
    const d2 = (c.x - car.x) ** 2 + (c.z - car.z) ** 2;
    c.act = d2 < ACTIVE_R * ACTIVE_R;
    if (d2 > 330 * 330 || (c.mode !== 'ai' && d2 > 90 * 90 && !inView(c.x, c.z))) { despawnNpc(gridCars, gridPool, i); continue; }
    gridThink(c, dt);
  }
  if (nodeRes.size > 400) nodeRes.clear();
  // spawn at a street corner out of the player's immediate view
  if (!gridPool.length || trafficRng() > dt * 3) return;
  const n = world.snapNode(car.x + (trafficRng() - 0.5) * 440, car.z + (trafficRng() - 0.4) * 440), ix = n.x, iz = n.z;
  const dd = Math.hypot(ix - car.x, iz - car.z);
  if (dd < 70 || dd > 300 || gridCars.some((o) => Math.hypot(o.x - ix, o.z - iz) < 20)) return;
  const legs = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => legAt(ix, iz, dx, dz)).filter(Boolean);
  if (!legs.length) return;
  const leg = legs[(trafficRng() * legs.length) | 0], lane = (trafficRng() * leg.lanes.length) | 0;
  const [x, z] = legPoint(leg, 0, lane);
  if (!spotClear(x, z, 8)) return;
  spawnGridCar(ix, iz, leg, leg.v0 * (0.85 + trafficRng() * 0.3), lane);
}
function npcStep(o, dt) {
  if (o.kind === 'traffic') trafficStep(o, dt);
  else if (o.kind === 'grid') gridStep(o, dt);
  else copStep(o, dt);
}

// ---- pedestrians: instanced people on the sidewalks, crossing at crosswalks on red
const PED_MAX = MOBILE ? 40 : 120;
const pedBody = (() => {
  const legs = new THREE.BoxGeometry(0.3, 0.84, 0.2).translate(0, 0.42, 0);
  const torso = new THREE.CapsuleGeometry(0.2, 0.42, 3, 8).scale(1.1, 1, 0.7).translate(0, 1.14, 0);
  const g = new THREE.BufferGeometry();
  const parts = [legs.toNonIndexed(), torso.toNonIndexed()];
  const pos = [], nrm = [];
  for (const q of parts) { pos.push(...q.attributes.position.array); nrm.push(...q.attributes.normal.array); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
})();
const peds = { body: new THREE.InstancedMesh(pedBody, std({ color: 0xffffff, roughness: 0.85 }), PED_MAX), head: new THREE.InstancedMesh(new THREE.SphereGeometry(0.12, 10, 8).translate(0, 1.62, 0), std({ color: 0xffffff, roughness: 0.7 }), PED_MAX), list: [] };
for (const m of [peds.body, peds.head]) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); }
const CLOTHES = [0xf4f1ec, 0x2b2d33, 0x3a5fa8, 0xd9573f, 0xf2c45a, 0x5a8a4a, 0x8a5a9a, 0xe8a0b4, 0x6ac0c8, 0x9a7a5a].map((h) => new THREE.Color(h));
const SKIN = [0xf2d0b4, 0xd8a888, 0xb07a58, 0x7a4a30, 0x5a3420].map((h) => new THREE.Color(h));
const pedRng = mulberry32(SEED ^ 0x9ed);
const _pq = world.Q();
let pedsDown = 0;
function spawnPed(p, near) {
  const side = pedRng() < 0.5 ? -1 : 1;
  let s = car.s + (near ? (pedRng() - 0.4) * 300 : (pedRng() < 0.5 ? 200 : -150) + pedRng() * 60);
  if (world.intersectionDist(s) < 10) s += 12;
  p.s = s; p.side = side; p.lat = side * (ROAD_EDGE + 0.9 + pedRng() * 2.1); p.dir = pedRng() < 0.5 ? -1 : 1;
  p.speed = 1.0 + pedRng() * 0.7; p.phase = pedRng() * 6; p.cross = null; p.dodge = 0; p.alive = car.d < 150 && isCityAt(s) && world.citySide(roadPoint(s).z, side);
}
function updatePeds(dt) {
  if ((!isCityAt(car.s) || car.d > 150) && !peds.list.some((p) => p.alive)) { peds.body.count = peds.head.count = 0; return; }
  while (peds.list.length < PED_MAX) {
    const p = { body: CLOTHES[(pedRng() * CLOTHES.length) | 0], skin: SKIN[(pedRng() * SKIN.length) | 0], scale: 0.92 + pedRng() * 0.16 };
    spawnPed(p, true); peds.list.push(p);
  }
  let n = 0;
  const carSpd = Math.hypot(car.vx, car.vz);
  for (const p of peds.list) {
    if (p.fall) { // knocked over: thrown, tumbles flat, lies there, then gets back up
      const f = p.fall; f.t += dt;
      const gy = groundAt(f.x, f.z);
      if (f.t < 4.2) {
        f.vy -= 9.8 * dt; f.y += f.vy * dt;
        const onGround = f.y <= gy;
        if (onGround) { f.y = gy; f.vy = f.vy < -2 ? -f.vy * 0.25 : 0; const k = Math.exp(-dt * 5); f.vx *= k; f.vz *= k; }
        f.x += f.vx * dt; f.z += f.vz * dt;
        f.ang = Math.min(Math.PI / 2 - 0.04, f.ang + dt * (onGround ? 9 : 6));
        f.roll += f.spin * dt * (onGround ? 0 : 1);
      } else {
        f.y = gy; f.ang -= dt * 2.2; f.roll *= Math.exp(-dt * 4);
        if (f.ang <= 0) { // back on their feet: rejoin the sidewalk where they landed
          roadQuery(f.x, f.z, _pq);
          p.fall = null; p.cross = null; p.dodge = 0;
          if (_pq.d !== Infinity) {
            const sg = Math.sign(_pq.lat) || 1;
            p.s = _pq.s; p.lat = _pq.lat; p.side = sg;
            if (Math.abs(p.lat) < ROAD_EDGE + 0.5) { p.side = -sg; p.cross = { to: sg * (ROAD_EDGE + 1.4) }; } // landed in the road: walk back to the kerb
          }
        }
      }
      if (p.fall) {
        _v4.set(f.x, f.y, f.z); _q4.setFromEuler(_e4.set(Math.max(0, f.ang), f.yaw, f.roll, 'YXZ')); _s4.setScalar(p.scale);
        _m4.compose(_v4, _q4, _s4);
        peds.body.setMatrixAt(n, _m4); peds.head.setMatrixAt(n, _m4);
        peds.body.setColorAt(n, p.body); peds.head.setColorAt(n, p.skin);
        n++; continue;
      }
    }
    if (!p.alive || Math.abs(p.s - car.s) > 260) { spawnPed(p, false); if (!p.alive) continue; }
    if (p.cross) { // crossing the road at a crosswalk
      const goal = p.cross.to, dl = goal - p.lat;
      p.lat += Math.sign(dl) * Math.min(Math.abs(dl), p.speed * 1.2 * dt);
      if (Math.abs(dl) < 0.05) { p.side = -p.side; p.cross = null; }
    } else {
      p.s += p.dir * p.speed * dt;
      const id = world.intersectionDist(p.s);
      if (id < 6.7 && id > 6.2 && pedRng() < 0.6 && (() => { const x = world.xingNear(p.s); return x.sig && signalState(x.m) === 'r'; })()) p.cross = { to: -p.side * (ROAD_EDGE + 1.4) };
      else if (id < 5.4) p.dir = -p.dir; // no sidewalk across the side street: turn around
    }
    if (p.dodge > 0) { p.dodge -= dt; p.lat += Math.sign(p.lat || 1) * 3.5 * dt; }
    const pt = roadPoint(p.s, p.lat), dx = pt.x - car.x, dz = pt.z - car.z;
    const r2 = dx * dx + dz * dz;
    const along = dx * Math.sin(car.h) + dz * Math.cos(car.h), across = dx * Math.cos(car.h) - dz * Math.sin(car.h);
    if (Math.abs(along) < 2.6 && Math.abs(across) < 1.35 && carSpd > 2.5) { // inside the car's footprint: they go down
      const k = 0.75 + pedRng() * 0.3, side = (pedRng() - 0.5) * 3;
      p.fall = { x: pt.x, z: pt.z, y: groundAt(pt.x, pt.z), vx: car.vx * k + Math.cos(car.h) * side, vz: car.vz * k - Math.sin(car.h) * side,
        vy: Math.min(7, 1.6 + carSpd * 0.16), t: 0, ang: 0, yaw: Math.atan2(car.vx, car.vz), roll: 0, spin: (pedRng() - 0.5) * 6 };
      pedsDown++; car.vx *= 0.97; car.vz *= 0.97; shake = Math.min(1, shake + 0.15 + carSpd * 0.01); thud(3 + carSpd * 0.4);
      p.cross = null;
      continue;
    }
    if (r2 < 16 && carSpd > 3 && carSpd < 14 && p.dodge <= 0) { p.dodge = 0.6; if (p.cross) { p.side = -p.side; p.cross = null; } } // they can only jump clear of slow cars
    p.lat = clamp(p.lat, -(ROAD_EDGE + K.SIDEWALK - 0.3), ROAD_EDGE + K.SIDEWALK - 0.3);
    p.phase += dt * p.speed * 6;
    const bob = Math.abs(Math.sin(p.phase)) * 0.05, ground = groundAt(pt.x, pt.z);
    const face = p.cross ? pt.h + (p.cross.to > p.lat ? -Math.PI / 2 : Math.PI / 2) : pt.h + (p.dir > 0 ? 0 : Math.PI);
    _v4.set(pt.x, ground + bob, pt.z); _q4.setFromEuler(_e4.set(Math.sin(p.phase) * 0.04, face, 0)); _s4.setScalar(p.scale);
    _m4.compose(_v4, _q4, _s4);
    peds.body.setMatrixAt(n, _m4); peds.head.setMatrixAt(n, _m4);
    peds.body.setColorAt(n, p.body); peds.head.setColorAt(n, p.skin);
    n++;
  }
  _s4.set(1, 1, 1);
  peds.body.count = peds.head.count = n;
  for (const m of [peds.body, peds.head]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}

// ---- police chase (K): cruisers pursue, ram and box you in; lose them to escape
const chase = { on: false, cops: [], escape: 0, busted: 0, spawnT: 0, slowmo: 0 };
const copPaint = new THREE.MeshPhysicalMaterial({ color: 0x14161a, metalness: 0.4, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 });
const copRed = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.3, 0.2) }), copBlue = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.8, 7) });
const copPool = Array.from({ length: 4 }, () => {
  if (TC.buildPolice) {
    try {
      const rig = TC.buildPolice(carsLib, THREE);
      if (rig.beam && rig.beam.parent) rig.car.remove(rig.beam, rig.beam.target);
      rig.car.scale.setScalar(K.NPC_SCALE || 1); rig.car.userData.baseScale = K.NPC_SCALE || 1;
      rig.car.userData.half = carHalf(rig); rig.car.rotation.order = 'YXZ'; rig.car.userData.rig = rig;
      rig.car.visible = false; scene.add(rig.car);
      if (rig.red && rig.blue) return { mesh: rig.car, red: rig.red, blue: rig.blue };
    } catch (e) { console.warn('buildPolice failed', e); }
  }
  const rig = carsLib.buildProcedural(CARS.find((c) => c.id === 'gran'), { lod: true, paint: copPaint });
  rig.car.remove(rig.beam, rig.beam.target);
  rig.car.scale.setScalar(K.NPC_SCALE || 1); rig.car.userData.baseScale = K.NPC_SCALE || 1; // same size as the other cruisers
  rig.car.userData.half = carHalf(rig); rig.car.rotation.order = 'YXZ';
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.36, 1.6), new THREE.MeshStandardMaterial({ color: 0xf4f1ec, roughness: 0.4 })); door.position.set(0, 0.6, 0); rig.car.add(door);
  const r = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.22), copRed), b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.22), copBlue);
  r.position.set(0.28, 1.36, -0.15); b.position.set(-0.28, 1.36, -0.15); rig.car.add(r, b);
  rig.car.visible = false; scene.add(rig.car);
  return { mesh: rig.car, red: r, blue: b };
});
const copLights = [new THREE.PointLight(0xff2020, 0, 26, 1.6), new THREE.PointLight(0x2050ff, 0, 26, 1.6)];
copLights.forEach((l) => scene.add(l));
function setChase(on) {
  if (on === chase.on) return;
  chase.on = on; chase.escape = 0; chase.busted = 0; chase.spawnT = 0;
  for (const c of chase.cops) c.rig.mesh.visible = false;
  chase.cops = [];
  if (on) { setAuto(false); spawnCop(); spawnCop(); toast('police chase'); }
  copLights.forEach((l) => (l.intensity = 0));
  $('chase').classList.toggle('hidden', !on);
}
function spawnCop() {
  const rig = copPool.find((r) => !chase.cops.some((c) => c.rig === r));
  if (!rig) return;
  let k = chase.cops.length, p = null;
  const sp = car.d > 12 && world.nearestStreetPoint ? world.nearestStreetPoint(car.x, car.z) : null;
  const offRoad = sp && Math.hypot(sp.x - car.x, sp.z - car.z) < 15;
  for (let tries = 0; tries < 8; tries++) { // a free spot on the road behind the player
    if (offRoad) { // in the open city: along the player's street, behind them if possible, facing them
      const ax = Math.sin(sp.h), az = Math.cos(sp.h), back = (Math.sin(car.h) * ax + Math.cos(car.h) * az) >= 0 ? -1 : 1;
      const d = (50 + k * 18 + (tries >> 1) * 14) * (tries % 2 ? -back : back), cx = sp.x + ax * d, cz = sp.z + az * d;
      const q = world.nearestStreetPoint(cx, cz);
      if (!q || Math.hypot(q.x - cx, q.z - cz) > 6) continue;
      if (spotClear(q.x, q.z, 7)) { p = { x: q.x, z: q.z, h: Math.atan2(car.x - q.x, car.z - q.z) }; break; }
      continue;
    }
    const q = roadPoint(Math.max(20, car.s - 80 - k * 22 - tries * 14), (k % 2 ? -1 : 1) * LANE);
    if (spotClear(q.x, q.z, 7)) { p = q; break; }
  }
  for (let tries = 0; !p && offRoad && tries < 8; tries++) { // no room on the street: come from the boulevard
    const q = roadPoint(Math.max(20, car.s - 80 - k * 22 - tries * 14), (k % 2 ? -1 : 1) * LANE);
    if (spotClear(q.x, q.z, 7)) p = q;
  }
  if (!p) return;
  const c = { rig, x: p.x, z: p.z, h: p.h, v: Math.max(offRoad ? 10 : 18, Math.hypot(car.vx, car.vz)), hit: 0, want: 0, tx: p.x, tz: p.z, best: Infinity, stuckT: 0 };
  initBody(c, 'cop', rig.mesh, 1800);
  c.vx = Math.sin(c.h) * c.v; c.vz = Math.cos(c.h) * c.v;
  chase.cops.push(c);
  rig.mesh.visible = true;
}
function copStep(c, dt) {
  if (c.mode === 'free' || c.mode === 'stalled') {
    freeStep(c, dt);
    if (c.freeT > 0.8) { c.mode = 'ai'; c.v = Math.max(0, c.vx * Math.sin(c.h) + c.vz * Math.cos(c.h)); c.w = 0; }
    return;
  }
  const turn = wrapAngle(Math.atan2(c.tx - c.x, c.tz - c.z) - c.h), yawMax = 1.9 / (1 + c.v / 30);
  const dh = clamp(turn, -yawMax * dt, yawMax * dt);
  c.h += dh; c.w = dh / dt;
  c.v += clamp(c.want - c.v, -10 * dt, 9 * dt);
  if (Math.abs(turn) > 1.2) c.v = Math.max(8, c.v - 12 * dt);
  c.vx = Math.sin(c.h) * c.v; c.vz = Math.cos(c.h) * c.v;
  c.x += c.vx * dt; c.z += c.vz * dt;
}
function updateChase(dt) {
  if (!chase.on) return;
  const pv = Math.hypot(car.vx, car.vz);
  chase.spawnT += dt;
  if (chase.spawnT > 25 && chase.cops.length < 4) { chase.spawnT = 0; spawnCop(); }
  let minD = Infinity, nearest = null;
  for (const c of chase.cops) {
    const ahead = Math.min(1.2, Math.hypot(car.x - c.x, car.z - c.z) / 40);
    c.tx = car.x + car.vx * 0.5 * ahead; c.tz = car.z + car.vz * 0.5 * ahead;
    const dist = Math.hypot(c.tx - c.x, c.tz - c.z);
    { // go round a car that sits between the cruiser and the player (a queue behind a stopped player)
      const fx = Math.sin(c.h), fz = Math.cos(c.h);
      let blk = null, ba = Infinity;
      for (const o of allNpcs()) {
        if (o === c) continue;
        const rx = o.x - c.x, rz = o.z - c.z, al = rx * fx + rz * fz, la = rx * fz - rz * fx;
        if (al > 0 && al < 22 && al < dist - 4 && Math.abs(la) < 3.2 && al < ba) { ba = al; blk = la; }
      }
      if (blk !== null) { const sd = blk >= 0 ? -1 : 1; c.tx = c.x + fx * 14 + fz * sd * 4.5; c.tz = c.z + fz * 14 - fx * sd * 4.5; }
    }
    c.want = dist > 30 ? Math.min(60, pv + 14) : Math.min(60, pv + 4);
    c.act = (c.x - car.x) ** 2 + (c.z - car.z) ** 2 < ACTIVE_R * ACTIVE_R;
    if (!c.act) { copStep(c, dt); c.px = c.x; c.pz = c.z; c.ph = c.h; } // far behind: kinematic catch-up
    if (c.touch && c.hit <= 0 && (c.x - car.x) ** 2 + (c.z - car.z) ** 2 < 36) { c.hit = 0.6; }
    c.hit -= dt;
    const flash = Math.floor(simT * 6) % 2 === 0;
    c.rig.red.material = flash ? copRed : copBlue; c.rig.blue.material = flash ? copBlue : copRed;
    const gd = Math.hypot(c.x - car.x, c.z - car.z);
    if (gd < c.best - 2 || gd < 12) { c.best = gd; c.stuckT = 0; } else c.stuckT += dt;
    if (gd < minD) { minD = gd; nearest = c; }
  }
  const stuck = chase.cops.find((c) => c.stuckT > 6); // wedged on a building or lost the player: take it off and send a fresh one
  if (stuck) { stuck.rig.mesh.visible = false; chase.cops.splice(chase.cops.indexOf(stuck), 1); spawnCop(); }
  if (nearest) {
    const f = Math.floor(simT * 6) % 2;
    copLights[0].position.set(nearest.x + 0.3, groundAt(nearest.x, nearest.z) + 2, nearest.z); copLights[0].intensity = f ? 30 : 4;
    copLights[1].position.set(nearest.x - 0.3, groundAt(nearest.x, nearest.z) + 2, nearest.z); copLights[1].intensity = f ? 4 : 30;
  }
  chase.minD = minD;
  if (minD > 180) chase.escape += dt; else chase.escape = Math.max(0, chase.escape - dt * 0.5);
  if (pv < 1.5 && minD < 7) chase.busted += dt; else chase.busted = Math.max(0, chase.busted - dt);
  $('chaseBar').style.width = Math.min(100, (chase.escape / 12) * 100) + '%';
  $('chaseMsg').textContent = minD > 180 ? 'Out of sight' : minD > 60 ? 'Pulling away' : 'Close behind';
  if (chase.escape >= 12) { setChase(false); bigMessage('Escaped'); }
  else if (chase.busted >= 3.5) { setChase(false); chase.slowmo = 2.2; bigMessage('Busted'); setTimeout(() => { returnToRoad(); car.vx = car.vz = 0; }, 2000); }
}
let bigTimer = 0;
function bigMessage(text) { const el = $('bigmsg'); el.textContent = text; el.classList.remove('hidden'); clearTimeout(bigTimer); bigTimer = setTimeout(() => el.classList.add('hidden'), 2600); }

// ---------------------------------------------------------------------------
// Time of day, seasons, weather → lighting
// ---------------------------------------------------------------------------
const PRESETS = CA ? [0.29, 0.45, 0.728, 0.752, 0.9] : [0.3, 0.5, 0.7, 0.756, 0.88];
const PRESET_NAMES = ['sunrise', 'midday', 'golden hour', 'sunset', 'night'];
let presetIdx = 2, timeOfDay = PRESETS[presetIdx], timeTarget = timeOfDay, dayCycle = false, night = 0;
const SEASONS = ['spring', 'summer', 'fall', 'winter'];
const WEATHER = CA
  ? [{ cover: 0.32, rain: 0 }, { cover: 0.1, rain: 0 }, { cover: 0.3, rain: 0 }, { cover: 0.62, rain: 1 }]
  : [{ cover: 0.3, rain: 0 }, { cover: 0.52, rain: 1 }, { cover: 0.42, rain: 0.5 }, { cover: 0.14, rain: 0 }];
const seasonFromDate = () => [3, 3, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3][new Date().getMonth()];
let seasonIdx = seasonFromDate(), autoSeasons = false, seasonTimer = 0, weatherOverride = null, headlights = 'auto';
let cover = WEATHER[seasonIdx].cover, rain = 0;
// ---- F3 weather events: thunderstorms (lightning, thunder, wind) and rolling fog banks
const WEATHER_MODES = ['auto', 'clear', 'rain', 'storm', 'fog'];
let weatherMode = 0;
const storm = { k: 0, flash: 0, next: 4, env: [], thunder: [], on: false }, fogBank = { k: 0 };
const stormRng = mulberry32(SEED ^ 0x570a);
function thunder(gain) {
  if (!audio.ctx || !audio.on) return;
  const ctx = audio.ctx, t = ctx.currentTime, len = Math.floor(ctx.sampleRate * 3.5), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
  let lp = 0; for (let i = 0; i < len; i++) { lp += 0.06 * ((Math.random() * 2 - 1) - lp); d[i] = lp * 6 * Math.pow(1 - i / len, 1.6) * (0.6 + 0.4 * Math.sin(i / ctx.sampleRate * 9)); }
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; f.type = 'lowpass'; f.frequency.value = 260; g.gain.value = 0.5 * gain;
  src.connect(f); f.connect(g); g.connect(audio.master); src.start(t);
}
function updateWeatherEvents(dt, wx, shower) {
  const wm = WEATHER_MODES[weatherMode];
  const cycle = Math.floor(simT / 180), roll = (Math.sin(cycle * 12.9898 + SEED * 0.001) * 43758.5453) % 1;
  storm.on = wm === 'storm' || (wm === 'auto' && weatherOverride === null && wx.rain > 0.4 && shower > 0 && Math.abs(roll) < 0.45);
  storm.k += ((storm.on ? 1 : 0) - storm.k) * (1 - Math.exp(-dt * 0.4));
  // lightning: a double flicker, then thunder after the light (≈ 340 m/s from a strike 0.3–2 km away)
  storm.flash = 0;
  if (storm.k > 0.6 && dt > 0) {
    storm.next -= dt;
    if (storm.next <= 0) {
      storm.next = 5 + stormRng() * 12;
      const dist = 300 + stormRng() * 1700;
      storm.env.push(0); storm.thunder.push([dist / 340, 1.3 - dist / 2000]);
    }
  }
  for (let i = storm.env.length - 1; i >= 0; i--) {
    const t = storm.env[i] += dt;
    storm.flash = Math.max(storm.flash, t < 0.08 ? 1 : t < 0.16 ? 0.25 : t < 0.26 ? 0.8 : Math.max(0, 1 - (t - 0.26) / 0.35) * 0.5);
    if (t > 0.7) storm.env.splice(i, 1);
  }
  for (let i = storm.thunder.length - 1; i >= 0; i--) { storm.thunder[i][0] -= dt; if (storm.thunder[i][0] <= 0) { thunder(storm.thunder[i][1]); storm.thunder.splice(i, 1); } }
  // fog banks: rolling in on the coast in the morning (LA, Miami), or always in fog mode
  const morning = sstep(0.22, 0.27, timeOfDay) * sstep(0.4, 0.33, timeOfDay);
  const coast = CA || REGION_ID === 'sf' ? 1 : 0.35;
  const fogT = wm === 'fog' ? 0.75 + 0.25 * Math.sin(simT / 23) : wm === 'auto' ? morning * coast * clamp(0.5 + 0.6 * Math.sin(simT / 40 + 0.7), 0, 1) * 0.8 : 0;
  fogBank.k += (fogT - fogBank.k) * (1 - Math.exp(-dt * 0.25));
}
function setWeatherMode(i, announce = true) {
  weatherMode = ((i % WEATHER_MODES.length) + WEATHER_MODES.length) % WEATHER_MODES.length;
  if (announce) toast('weather · ' + WEATHER_MODES[weatherMode]);
  const b = btn('weather'); if (b) b.querySelector('.v').textContent = WEATHER_MODES[weatherMode];
}
const sunDir = new THREE.Vector3(), tmpV = new THREE.Vector3(), tmpC = new THREE.Color(), tmpC2 = new THREE.Color();
const KEYS = [
  { e: -0.35, zen: 0x040814, hor: 0x161e34, sun: 0x9fb4ff, sunI: 0.35, env: 0.35, exp: 1.05, cl: 0x2a3350, cs: 0x0e1426, water: 0x0a1a28, ridge: 0x0c1220, fog: 0x121a2c },
  { e: -0.08, zen: 0x1c2450, hor: 0xc9788a, sun: 0xff9a7a, sunI: 0.45, env: 0.5, exp: 1.15, cl: 0xe8889a, cs: 0x3a3058, water: 0x2a3050, ridge: 0x3a2f58, fog: 0x7a5a7a },
  { e: 0.03, zen: 0x3a5aa0, hor: 0xffa060, sun: 0xff8a40, sunI: 2.3, env: 0.7, exp: 1.0, cl: 0xffb070, cs: 0x8a5a78, water: 0x2a4a6a, ridge: 0x6a4a6a, fog: 0xe8a07a },
  { e: 0.18, zen: 0x4a7ed0, hor: 0xffd6a8, sun: 0xffd29a, sunI: 3.0, env: 0.9, exp: 0.95, cl: 0xfff0dc, cs: 0xb0a0b8, water: 0x2a5878, ridge: 0x9a8aa0, fog: 0xf0d6b8 },
  { e: 0.55, zen: 0x2f6fd8, hor: 0xc4dcf0, sun: 0xfff6ea, sunI: 3.4, env: 1.0, exp: 0.9, cl: 0xffffff, cs: 0xb8c4d8, water: 0x1f5f80, ridge: 0x8aa0c0, fog: 0xc8dcec },
];
const CF = ['zen', 'hor', 'sun', 'cl', 'cs', 'water', 'ridge', 'fog'];
for (const k of KEYS) for (const f of CF) k[f] = new THREE.Color(k[f]);
const PAL = { sunI: 1, env: 1, exp: 1 };
for (const f of CF) PAL[f] = new THREE.Color();
function samplePalette(e) {
  let a = KEYS[0], b = KEYS[KEYS.length - 1], t = 0;
  if (e <= a.e) b = a; else if (e >= b.e) a = b;
  else for (let i = 0; i < KEYS.length - 1; i++) if (e >= KEYS[i].e && e <= KEYS[i + 1].e) { a = KEYS[i]; b = KEYS[i + 1]; t = (e - a.e) / (b.e - a.e); break; }
  t = smooth(t);
  for (const f of CF) PAL[f].copy(a[f]).lerp(b[f], t);
  for (const f of ['sunI', 'env', 'exp']) PAL[f] = lerp(a[f], b[f], t);
}
const seasonTarget = new THREE.Vector4();
function setSeason(i, announce = true) {
  seasonIdx = ((i % 4) + 4) % 4; settings.season = seasonIdx; saveSettings();
  if (announce) toast(SEASONS[seasonIdx]);
  btn('season').querySelector('.v').textContent = SEASONS[seasonIdx];
}
const ENV_MATS = [...Object.values(MATS), ...Object.values(VM), waterMat].filter((m) => 'envMapIntensity' in m);
function updateSky(dt) {
  const ang = (timeOfDay - 0.25) * Math.PI * 2;
  sunDir.set(-Math.cos(ang) * 0.8 * (CA || NY ? 1 : -1), Math.sin(ang), 0.5).normalize(); // sets over the Pacific / the Hudson; rises over the Atlantic / the lake
  const elev = sunDir.y;
  night = sstep(0.03, -0.16, elev);
  samplePalette(elev);
  // seasons & weather
  seasonTarget.set(seasonIdx === 0 ? 1 : 0, seasonIdx === 1 ? 1 : 0, seasonIdx === 2 ? 1 : 0, seasonIdx === 3 ? 1 : 0);
  seasonU.uSeason.value.lerp(seasonTarget, 1 - Math.exp(-dt * 1.2));
  const wx = WEATHER[seasonIdx];
  const shower = (Math.sin(simT / 70) + Math.sin(simT / 37 + 1.3)) > 0.2 ? 1 : 0;
  const wm = WEATHER_MODES[weatherMode];
  let rainT = weatherOverride !== null ? weatherOverride : wm === 'auto' ? wx.rain * shower : wm === 'rain' ? 0.75 : wm === 'storm' ? 1 : 0;
  updateWeatherEvents(dt, wx, shower);
  rainT = Math.max(rainT, storm.k);
  rain += (rainT - rain) * (1 - Math.exp(-dt * 0.35));
  cover += (Math.min(1, (wm === 'clear' ? 0.08 : wm === 'fog' ? 0.55 : wx.cover) + rain * 0.45 + storm.k * 0.3) - cover) * (1 - Math.exp(-dt * 0.3));
  const Ws = seasonU.uSeason.value;
  seasonU.uWet.value = clamp(rain * 1.4, 0, 1);
  seasonU.uNight.value = night; seasonU.uRain.value = rain; seasonU.uSunDir.value.copy(sunDir);
  if (TC.setNpcNight) TC.setNpcNight(Math.max(night, rain * 0.4));
  seasonU.uHoliday.value = Ws.w * night * (SF ? 1 : 0.5);
  seasonU.uWind.value = 0.8 + rain * 1.6 + (SF ? Ws.z * 0.8 : 0) + storm.k * 1.4;
  const gloom = 1 - rain * 0.5;
  skyU.zen.value.copy(PAL.zen).lerp(tmpC.setRGB(0.32, 0.36, 0.42), rain * 0.6 * (1 - night));
  skyU.hor.value.copy(PAL.hor).lerp(tmpC.setRGB(0.5, 0.53, 0.58), rain * 0.55 * (1 - night));
  skyU.sunCol.value.copy(PAL.sun);
  skyU.sunDir.value.copy(sunDir);
  skyU.moonDir.value.set(sunDir.x * -0.6, Math.max(-sunDir.y, 0.3), 0.6).normalize();
  skyU.cloudLit.value.copy(PAL.cl).lerp(tmpC.setRGB(0.55, 0.58, 0.62), rain * 0.6 * (1 - night));
  skyU.cloudShade.value.copy(PAL.cs).lerp(tmpC.setRGB(0.25, 0.27, 0.3), rain * 0.6 * (1 - night));
  skyU.night.value = night; skyU.cover.value = cover; skyU.time.value = simT;
  stars.material.opacity = night * (1 - cover) * 0.95;
  const lightDir = elev > -0.06 ? sunDir : tmpV.copy(skyU.moonDir.value);
  sun.color.copy(PAL.sun); sun.intensity = PAL.sunI * (1 - cover * 0.55) * gloom;
  // the shadow map is centred ~25 m ahead of the car (where the eye looks) and snapped to whole texels
  // in light space, so shadow edges do not crawl as the car moves
  const ahead = 25 * clamp(car.v / 12, 0.3, 1);
  shC.set(R.x + Math.sin(R.h) * ahead, R.y, R.z + Math.cos(R.h) * ahead);
  shL.set(lightDir.x, Math.max(lightDir.y, 0.12), lightDir.z).normalize();
  shU.set(0, 1, 0); if (Math.abs(shL.y) > 0.99) shU.set(1, 0, 0);
  shRt.crossVectors(shU, shL).normalize(); shUp.crossVectors(shL, shRt);
  const texel = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
  const a1 = Math.round(shC.dot(shRt) / texel) * texel - shC.dot(shRt), a2 = Math.round(shC.dot(shUp) / texel) * texel - shC.dot(shUp);
  shC.addScaledVector(shRt, a1).addScaledVector(shUp, a2);
  sun.position.copy(shC).addScaledVector(shL, 300);
  sun.target.position.copy(shC);
  hemi.color.copy(PAL.zen).lerp(tmpC.setRGB(1, 0.96, 0.9), 0.45); hemi.groundColor.copy(PAL.sun).multiplyScalar(0.35).lerp(tmpC.setRGB(0.42, 0.38, 0.33), 0.5); hemi.intensity = lerp(0.6, 0.2, night) + night * 0.35; // sky plus warm bounce off sunlit streets
  scene.fog.color.copy(PAL.fog).lerp(tmpC.setRGB(0.48, 0.5, 0.54), rain * 0.6 * (1 - night));
  const fb = fogBank.k;
  scene.fog.color.lerp(tmpC.copy(PAL.fog).lerp(tmpC2.setRGB(0.78, 0.8, 0.82), 0.5 * (1 - night)), fb * 0.7);
  scene.fog.near = 120 * (1 - rain * 0.6) * (1 - fb * 0.95); scene.fog.far = (VIEW_M - 10) * (1 - rain * 0.35) * (1 - fb * 0.78);
  horizonU.hor.value.copy(scene.fog.color); horizonU.ridge.value.copy(PAL.ridge).lerp(scene.fog.color, rain * 0.5);
  horizonU.night.value = night; horizonU.snow.value = Ws.w;
  waterMat.color.copy(PAL.water); waterMat.normalMap.offset.set(simT * 0.003, simT * 0.002);
  const nightGlow = Math.max(night, rain * 0.4);
  for (const m of FACADES) m.emissiveIntensity = nightGlow * 1.1;
  MATS.glass.emissiveIntensity = nightGlow * 0.22; // shop windows light up
  MATS.shopglass.emissiveIntensity = 0.22 + nightGlow * 0.75;
  MATS.billboard.emissiveIntensity = nightGlow * 0.9;
  MATS.neon.color.setScalar(lerp(1.3, 2.6, nightGlow));
  MATS.sign.color.setScalar(lerp(0.8, 1.8, nightGlow));
  MATS.pool.emissiveIntensity = 0.15 + night * 1.2;
  const headOn = headlights === 'on' || (headlights === 'auto' && nightGlow > 0.25);
  player.beam.intensity = headOn ? 120 : 0;
  VM.head.emissiveIntensity = headOn ? 3 : 0.3;
  VM.tail.emissiveIntensity = brake > 0.05 || input.hand ? 6 : headOn ? 2.2 : 1.0;
  compU.exposure.value = PAL.exp * (1 + rain * 0.15) * (1 + storm.flash * 2.2);
  if (storm.flash > 0.01) { skyU.zen.value.lerp(tmpC.setRGB(0.75, 0.78, 0.95), storm.flash * 0.8); skyU.hor.value.lerp(tmpC.setRGB(0.85, 0.85, 1.0), storm.flash * 0.7); skyU.cloudLit.value.lerp(tmpC.setRGB(1.2, 1.2, 1.4), storm.flash); hemi.intensity += storm.flash * 2.5; }
  POST.gradeFor(REGION_ID, night, rain, compU);
  compU.bloom.value = lerp(0.3, 0.55, nightGlow);
  compU.shadowTint.value.copy(PAL.zen).lerp(tmpC.setRGB(0.21, 0.21, 0.22), lerp(0.88, 0.45, night)).convertLinearToSRGB();
  compU.hiTint.value.setRGB(1, 1, 1).lerp(tmpC2.copy(PAL.sun).convertLinearToSRGB(), 0.35 * (1 - night));
  compU.sat.value = 1.1 - rain * 0.2;
  compU.ink.value.copy(PAL.zen).multiplyScalar(0.25);
  const envI = PAL.env * (1 - rain * 0.25);
  for (const m of ENV_MATS) m.envMapIntensity = envI;
  rainU.uRain.value = rain; rainU.uTime.value = simT; rainU.uCam.value.copy(camera.position); rainU.uWindX.value = 2 + seasonU.uWind.value * 2;
  envBandMat.color.copy(PAL.fog).lerp(tmpC.setRGB(0.5, 0.48, 0.45), 0.6).multiplyScalar(lerp(0.95, 0.06, night) * (1 - rain * 0.3));
  updateEnv(false);
}

// Street lights near the camera light the road at night
const streetLights = Array.from({ length: 6 }, () => { const l = new THREE.PointLight(0xffc98a, 0, 30, 1.6); scene.add(l); return l; });
function updateStreetLights() {
  if (!streetLights.length) return;
  const cand = [], fx = Math.sin(R.h), fz = Math.cos(R.h);
  for (const s of segments.values()) for (let i = 0; i < s.lights.length; i += 3) {
    const dx = s.lights[i] - R.x, dz = s.lights[i + 2] - R.z, d2 = dx * dx + dz * dz;
    if (d2 < 130 * 130) cand.push([d2 * (dx * fx + dz * fz < -10 ? 4 : 1), i, s.lights]);
  }
  cand.sort((a, b) => a[0] - b[0]);
  const glow = Math.max(night, rain * 0.4);
  streetLights.forEach((l, k) => {
    if (k < cand.length) { const [, i, arr] = cand[k]; l.position.set(arr[i], arr[i + 1], arr[i + 2]); l.intensity = glow * 22; }
    else l.intensity = 0;
  });
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------
const CAM_MODES = ['chase', 'driver', 'cinematic'];
let camMode = 0, camYaw = 0, camInit = false, camFov = 62;
const look = { yaw: 0, pitch: 0, dragging: false, pointer: null, lastX: 0, lastY: 0, idle: 99 };
const cine = { x: 0, y: 0, z: 0, set: false, s: 0 };
const photo = { on: false, yaw: 0, pitch: 0.25, dist: 10, save: false };
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), lookPos = new THREE.Vector3();
const ex = (rate, dt) => 1 - Math.exp(-rate * dt);
function updateCamera(dt) {
  if (!look.dragging) { look.idle += dt; if (look.idle > 1.5) { look.yaw *= Math.exp(-dt * 1.5); look.pitch *= Math.exp(-dt * 1.5); } }
  const mode = CAM_MODES[camMode], speed = Math.hypot(car.vx, car.vz);
  if (garageOpen) { photo.yaw += dt * 0.35; photo.pitch = 0.12; photo.dist = 6.4; }
  if (photo.on || garageOpen) {
    const cp = Math.cos(photo.pitch);
    camera.position.set(R.x + Math.sin(photo.yaw) * cp * photo.dist, R.y + 1 + Math.sin(photo.pitch) * photo.dist, R.z + Math.cos(photo.yaw) * cp * photo.dist);
    camera.position.y = Math.max(camera.position.y, groundAt(camera.position.x, camera.position.z) + 0.5);
    camera.lookAt(R.x, R.y + 0.9, R.z);
    camFov = lerp(camFov, 45, ex(4, dt) + 0.02);
  } else if (mode === 'chase') {
    const slip = clamp(car.yawRate * 0.18 - Math.atan2(car.vL, Math.max(speed, 3)) * 0.6, -0.35, 0.35);
    camYaw += wrapAngle(R.h - slip - camYaw) * ex(3.6, dt);
    const yaw = camYaw + look.yaw;
    const dist = 7.0 + speed * 0.045, up = 2.25 + look.pitch * 6;
    const tx = R.x - Math.sin(yaw) * dist, tz = R.z - Math.cos(yaw) * dist;
    const target = tmpV.set(tx, Math.max(R.y + up, groundAt(tx, tz) + 0.8), tz);
    if (!camInit) { camPos.copy(target); lookPos.set(R.x, R.y + 1.2, R.z); camYaw = R.h; camInit = true; }
    camPos.lerp(target, ex(9, dt));
    lookPos.lerp(camLook.set(R.x + Math.sin(yaw) * 6, R.y + 1.25, R.z + Math.cos(yaw) * 6), ex(14, dt));
    camera.position.copy(camPos);
    camera.lookAt(lookPos);
    camFov = lerp(camFov, 60 + speed * 0.28, ex(2, dt));
  } else if (mode === 'driver') {
    const C = player.car;
    C.updateMatrixWorld();
    camera.position.set(0.38, player.camH, -0.3).applyMatrix4(C.matrixWorld);
    camera.lookAt(camLook.set(0.38 + Math.sin(look.yaw) * 10, player.camH - 0.15 + look.pitch * 10, 10).applyMatrix4(C.matrixWorld));
    camFov = lerp(camFov, 72, ex(3, dt));
  } else {
    if (!cine.set || car.s > cine.s + 45 || Math.hypot(R.x - cine.x, R.z - cine.z) > 260) {
      const s = car.s + 110 + Math.random() * 90;
      if (s / STEP < road.nFinal - 2) {
        const side = Math.random() < 0.5 ? -1 : 1, lat = world.citySide(roadPoint(s).z, side) ? 4.3 : 10 + Math.random() * 18;
        const p = roadPoint(s, side * lat);
        cine.x = p.x; cine.z = p.z; cine.y = Math.max(groundAt(p.x, p.z), WATER) + 1.1 + Math.random() * (lat < 5 ? 1.6 : 5); cine.s = s; cine.set = true;
      }
    }
    camera.position.set(cine.x, cine.y, cine.z);
    camera.lookAt(camLook.set(R.x, R.y + 0.9, R.z));
    camFov = lerp(camFov, clamp(900 / Math.max(camera.position.distanceTo(camLook), 1), 18, 60), ex(3, dt));
  }
  if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake * 0.25; camera.position.y += (Math.random() - 0.5) * shake * 0.25; shake = Math.max(0, shake - dt * 1.8); }
  camera.fov = camFov;
  camera.updateProjectionMatrix();
  sky.position.copy(camera.position); stars.position.copy(camera.position);
  horizon.position.set(camera.position.x, 0, camera.position.z);
  water.position.x = Math.round(camera.position.x / 50) * 50; water.position.z = Math.round(camera.position.z / 50) * 50;
}

// ---------------------------------------------------------------------------
// Audio: engine, wind, rain, horn and the car radio
// ---------------------------------------------------------------------------
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const audio = {
  ctx: null, on: true,
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.on ? 0.6 : 0; this.master.connect(ctx.destination);
    this.filt = ctx.createBiquadFilter(); this.filt.type = 'lowpass'; this.filt.Q.value = 0.8;
    this.eng = ctx.createGain(); this.eng.gain.value = 0.04;
    this.filt.connect(this.eng); this.eng.connect(this.master);
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth';
    this.o2 = ctx.createOscillator(); this.o2.type = 'triangle';
    const g2 = ctx.createGain(); g2.gain.value = 0.7;
    this.o1.connect(this.filt); this.o2.connect(g2); g2.connect(this.filt);
    this.o1.start(); this.o2.start();
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    this.wf = ctx.createBiquadFilter(); this.wf.type = 'bandpass'; this.wf.Q.value = 0.4;
    this.wind = ctx.createGain(); this.wind.gain.value = 0;
    src.connect(this.wf); this.wf.connect(this.wind); this.wind.connect(this.master); src.start();
    const wbuf = ctx.createBuffer(1, len, ctx.sampleRate), wd = wbuf.getChannelData(0);
    for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
    const rs = ctx.createBufferSource(); rs.buffer = wbuf; rs.loop = true;
    const rf = ctx.createBiquadFilter(); rf.type = 'highpass'; rf.frequency.value = 1800;
    this.rainG = ctx.createGain(); this.rainG.gain.value = 0;
    rs.connect(rf); rf.connect(this.rainG); this.rainG.connect(this.master); rs.start();
    this.sirenO = ctx.createOscillator(); this.sirenO.type = 'triangle'; this.sirenO.frequency.value = 700;
    this.sirenG = ctx.createGain(); this.sirenG.gain.value = 0;
    this.sirenO.connect(this.sirenG); this.sirenG.connect(this.master); this.sirenO.start();
    radio.init(ctx, this.master);
  },
  update(v, thr, offroad) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, av = Math.abs(v), tops = [8, 15, 23, 32, 42, 60].map((x) => x * carSpec.vmax / 60);
    if (this.o1.type !== carSpec.sound[2]) this.o1.type = carSpec.sound[2];
    let g = 0; while (g < tops.length - 1 && av > tops[g]) g++;
    const lo = g ? tops[g - 1] * 0.6 : 0, rpm = clamp((av - lo) / (tops[g] - lo), 0, 1);
    const f = carSpec.sound[0] + rpm * carSpec.sound[1] + thr * 6;
    this.o1.frequency.setTargetAtTime(f, t, 0.08); this.o2.frequency.setTargetAtTime(f * 0.5, t, 0.08);
    this.filt.frequency.setTargetAtTime(220 + rpm * 400 + thr * 320, t, 0.1);
    this.eng.gain.setTargetAtTime((0.03 + thr * 0.035) * (radio.on ? 0.7 : 1), t, 0.15);
    this.wind.gain.setTargetAtTime(Math.min(0.55, (av / 45) ** 2 * (CA ? 0.55 : 0.32)) + (offroad ? Math.min(0.35, av / 40) : 0), t, 0.2);
    this.wf.frequency.setTargetAtTime(offroad ? 160 : 380 + av * 12, t, 0.2);
    this.rainG.gain.setTargetAtTime(rain * 0.08, t, 0.5);
    const near = chase.on && chase.minD < 400 ? 1 - chase.minD / 400 : 0;
    this.sirenG.gain.setTargetAtTime(near * 0.07, t, 0.2);
    if (near > 0) this.sirenO.frequency.setTargetAtTime(Math.floor(t * 1.6) % 2 ? 960 : 680, t, 0.04);
  },
  horn() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const f of [392, 494]) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), lp = this.ctx.createBiquadFilter();
      o.type = 'square'; o.frequency.value = f; lp.type = 'lowpass'; lp.frequency.value = 1600;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08, t + 0.02); g.gain.setTargetAtTime(0, t + 0.45, 0.04);
      o.connect(lp); lp.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.7);
    }
  },
  setOn(on) { this.on = on; if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.6 : 0, this.ctx.currentTime, 0.1); },
};
function thud(v) {
  if (!audio.ctx) return;
  const ctx = audio.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
  g.gain.setValueAtTime(Math.min(0.5, v * 0.04), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  o.connect(g); g.connect(audio.master); o.start(t); o.stop(t + 0.3);
}
const STATION = CA ? {
  name: '101.9 Coastline FM', bpm: 74, swing: 0.16, style: 'lofi',
  chords: [[53, 57, 60, 64, 67], [52, 55, 59, 62, 66], [50, 53, 57, 60, 64], [48, 52, 55, 59, 62]], bass: [41, 40, 38, 36], prog: [0, 1, 2, 3], scale: [72, 74, 76, 79, 81, 84, 86],
} : {
  name: '104.3 Neon Coast', bpm: 104, swing: 0.08, style: 'neon',
  chords: [[57, 60, 64, 67, 71], [53, 57, 60, 64], [50, 53, 57, 60, 64], [52, 56, 59, 62]], bass: [45, 41, 38, 40], prog: [0, 1, 2, 3], scale: [69, 72, 74, 76, 79, 81, 84],
};
const radio = {
  on: true, ctx: null, step: 0, bar: 0, next: 0, prevNote: 3,
  init(ctx, dest) {
    this.ctx = ctx;
    this.out = ctx.createGain(); this.out.gain.value = this.on ? 0.5 : 0;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 70;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = CA ? 3200 : 5200;
    this.out.connect(hp); hp.connect(lp); lp.connect(dest);
    this.pad = ctx.createBiquadFilter(); this.pad.type = 'lowpass'; this.pad.frequency.value = CA ? 1100 : 1600; this.pad.connect(this.out);
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    if (CA) {
      const cb = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), cd = cb.getChannelData(0);
      for (let i = 0; i < cd.length; i++) cd[i] = Math.random() < 0.0006 ? (Math.random() * 2 - 1) : (Math.random() * 2 - 1) * 0.015;
      const cs = ctx.createBufferSource(); cs.buffer = cb; cs.loop = true;
      const cg = ctx.createGain(); cg.gain.value = 0.18; cs.connect(cg); cg.connect(this.out); cs.start();
    }
    this.next = ctx.currentTime + 0.3;
    setInterval(() => this.tick(), 25);
  },
  setOn(on) { this.on = on; if (this.out) this.out.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.2); },
  tick() {
    const ctx = this.ctx, six = 60 / STATION.bpm / 4;
    if (this.next < ctx.currentTime - 0.2) this.next = ctx.currentTime + 0.05;
    while (this.next < ctx.currentTime + 0.15) {
      if (this.on) this.play(this.step, this.next + (this.step % 2 ? STATION.swing * six : 0), six);
      this.next += six; this.step = (this.step + 1) % 16; if (this.step === 0) this.bar++;
    }
  },
  voice(type, freq, t, dur, vol, attack, release, dest = this.out, detune = 0) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq; o.detune.value = detune;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.setTargetAtTime(0, t + Math.max(attack, dur), release / 3);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + release * 1.5 + 0.05);
  },
  noiseHit(t, vol, type, freq, decay, q = 0.7) {
    const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
    s.connect(f); f.connect(g); g.connect(this.out); s.start(t, Math.random() * 0.5); s.stop(t + decay + 0.05);
  },
  kick(t, vol) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t + 0.35);
  },
  tone(freq, t, vol, decay, type = 'sine') {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t + decay + 0.05);
  },
  play(step, t, six) {
    const S = STATION, ci = S.prog[this.bar % S.prog.length], chord = S.chords[ci], root = S.bass[ci], r = Math.random();
    if (S.style === 'lofi') {
      if (step === 0) for (const n of chord) { this.voice('triangle', mtof(n), t, six * 15, 0.03, 0.6, 1.2, this.pad, -6); this.voice('sine', mtof(n), t, six * 15, 0.025, 0.8, 1.2, this.pad, 7); }
      if (step === 0 || step === 10) this.voice('sine', mtof(root), t, six * 5, 0.2, 0.01, 0.4);
      if (step === 0 || (step === 7 && r < 0.5) || step === 10) this.kick(t, 0.55);
      if (step === 4 || step === 12) { this.noiseHit(t, 0.14, 'bandpass', 1500, 0.16); this.voice('triangle', 190, t, 0.03, 0.05, 0.002, 0.08); }
      if (step % 2 === 0) this.noiseHit(t, step % 4 === 2 ? 0.05 : 0.025, 'highpass', 7000, 0.04);
      if (step % 2 === 0 && r < 0.22) {
        this.prevNote = clamp(this.prevNote + ((Math.random() * 5) | 0) - 2, 0, S.scale.length - 1);
        const f = mtof(S.scale[this.prevNote]);
        this.voice('sine', f, t, 0.05, 0.07, 0.004, 1.4); this.voice('sine', f * 2, t, 0.03, 0.015, 0.004, 0.5);
      }
    } else { // synth pads, a tumbao bass line, clave and congas
      if (step === 0) for (const n of chord) { this.voice('sawtooth', mtof(n), t, six * 15, 0.012, 0.4, 0.9, this.pad, -9); this.voice('sawtooth', mtof(n), t, six * 15, 0.012, 0.4, 0.9, this.pad, 9); }
      if ([3, 6, 11, 14].includes(step)) {
        const n = root + (step === 14 ? 7 : 0);
        this.voice('triangle', mtof(n), t, six * 2, 0.2, 0.005, 0.15); this.voice('sine', mtof(n - 12), t, six * 2, 0.12, 0.005, 0.15);
      }
      if (step === 0 || step === 8) this.kick(t, 0.45);
      if ((this.bar % 2 === 0 ? [0, 6, 12] : [4, 8]).includes(step)) this.tone(2600, t, 0.07, 0.05, 'triangle');
      if (step === 7 || step === 14 || step === 15) this.tone(step === 15 ? 330 : 240, t, 0.12, 0.18);
      if (step % 2 === 1) this.noiseHit(t, 0.025, 'highpass', 8000, 0.03);
      if (step === 4 || step === 12) this.noiseHit(t, 0.1, 'bandpass', 1800, 0.12);
      if (r < 0.5) this.voice('square', mtof(chord[(step * 3) % chord.length] + 12), t, six * 0.6, 0.012, 0.003, 0.12);
    }
  },
};

// ---------------------------------------------------------------------------
// Route map
// ---------------------------------------------------------------------------
const mapCv = document.getElementById('map'), mapCtx = mapCv.getContext('2d');
const MAP_THEME = CHI ? { bg: '#e8e8e4', sea: '#5a9ab8', ink: '#1a2230', behind: 'rgba(26,34,48,.35)', car: '#e0403a', grid: 'rgba(26,34,48,.12)', street: '#ffffff' }
  : NY ? { bg: '#ece8e0', sea: '#4a7aa8', ink: '#1b1d22', behind: 'rgba(27,29,34,.35)', car: '#e8402f', grid: 'rgba(27,29,34,.12)', street: '#ffffff' }
  : CA ? { bg: '#f3e2c4', sea: '#5a86c8', ink: '#2a1830', behind: 'rgba(42,24,48,.35)', car: '#ff6b57', grid: 'rgba(42,24,48,.12)', street: '#fff8ea' }
  : { bg: '#ece6dc', sea: '#3fa7c8', ink: '#1b1d2a', behind: 'rgba(27,29,42,.35)', car: '#ff3d9a', grid: 'rgba(27,29,42,.12)', street: '#ffffff' };
let mapTimer = 0;
// building footprints seen so far, kept after the chunk is unloaded, for the street-level map tiles
const footCache = new Map();
function cacheFoot(cx, cz, f) {
  if (!f || !f.length) return;
  const k = hkey(cx, cz);
  if (footCache.has(k)) return;
  footCache.set(k, f);
  if (footCache.size > 25000) footCache.delete(footCache.keys().next().value);
  if (typeof tilesFootAdded === 'function') tilesFootAdded(cx, cz);
}
// the boulevard's own buildings (built per road segment, not per chunk): binned into chunks so the maps show them too.
// Stored per segment, so a segment that loads again replaces its entries, and the oldest segments are evicted.
const segFoot = new Map(), segFootChunks = new Map(); // chunk key -> Map(segment -> footprints); segment -> chunk keys
function cacheSegFoot(k, f) {
  if (!f || !f.length || segFootChunks.has(k)) return;
  const bins = new Map();
  for (let i = 0; i + 4 < f.length; i += 5) {
    const cx = Math.floor(f[i] / CHUNK), cz = Math.floor(f[i + 1] / CHUNK), key = hkey(cx, cz);
    let a = bins.get(key); if (!a) { a = { cx, cz, f: [] }; bins.set(key, a); }
    a.f.push(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4]);
  }
  for (const [key, a] of bins) {
    let m = segFoot.get(key); if (!m) { m = new Map(); segFoot.set(key, m); }
    m.set(k, a.f);
    if (typeof tilesFootAdded === 'function') tilesFootAdded(a.cx, a.cz);
  }
  segFootChunks.set(k, [...bins.keys()]);
  if (segFootChunks.size > 4000) { // evict the oldest segment (Map keeps insertion order)
    const [k0, keys] = segFootChunks.entries().next().value; segFootChunks.delete(k0);
    for (const key of keys) { const m = segFoot.get(key); if (m) { m.delete(k0); if (!m.size) segFoot.delete(key); } }
  }
}
// ---- map colours: district kinds are tinted over the region's paper colour
const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mixHex = (a, b, t) => { const p = hexRgb(a), q = hexRgb(b); return '#' + p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
const DISTRICT_TINT = { core: '#8a7a96', mid: '#a89a8c', resid: '#c9b48e', industrial: '#8f9298', park: '#8fbf6a', beach: '#f2d68a', hills: '#b7a46e', rural: '#b9c497' };
const DCOL = {};
for (const k in DISTRICT_TINT) DCOL[k] = mixHex(MAP_THEME.bg, DISTRICT_TINT[k], k === 'park' || k === 'beach' ? 0.55 : 0.32);
DCOL.water = MAP_THEME.sea;
const DRGB = {}; for (const k in DCOL) DRGB[k] = hexRgb(DCOL[k]);
const DISTRICT_LABEL = { core: 'Downtown', mid: 'Midtown', resid: 'Neighbourhood', industrial: 'Industrial', park: 'Park', beach: 'Beach', hills: 'Hills', water: 'Water', rural: 'Outskirts' };
const MAP_PARK = mixHex(MAP_THEME.bg, '#6fae4a', 0.5), MAP_BLOCK = 'rgba(90,80,100,.16)', MAP_BLDG = 'rgba(70,62,84,.5)', MAP_WALK = 'rgba(255,255,255,.35)';
const MAP_ART = '#f2c45a', MAP_CASE = 'rgba(40,32,50,.55)';

// ---- the LOD tile cache shared by the city map and the minimap. Tiles are 256 px, north-up, +x drawn LEFT.
const lineAt = (kind, idx, x, z) => (world.lineInfoAt ? world.lineInfoAt(kind, idx, x, z) : world.lineInfo(kind, idx)); // street profile at a point (legacy outside the box)
const LV = [4, 2, 1, 0.5, 0.25, 0.125, 0.0625, 0.03125], TILE = 256, TILE_MAX = MOBILE ? 64 : 110;
const tiles = new Map(), bakeQueue = new Map();
let useClock = 0, mapFrame = 0; // mapFrame: bumped per map draw; tiles drawn in the latest draw are never evicted
const mapStat = { lastMs: 0, bakeMs: 0, baked: 0, miniMs: 0, labels: { streets: 0, districts: 0 } };
const tKey = (z, tx, tz) => z * 1e12 + (tx + 5e5) * 1e6 + (tz + 5e5);
const levelFor = (pxPerM) => clamp(Math.ceil(Math.log2(4 / pxPerM) - 1e-6), 0, 7);
const levelNear = (pxPerM) => clamp(Math.round(Math.log2(4 / pxPerM)), 0, 7); // the nearest level: tiles scaled 0.71-1.41x, not always blown up
const mkCanvas = (w, h) => { if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h); const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
// one district raster per sample count, with a one-sample ring from the neighbouring tiles so smoothing matches across tile edges
const SCV = {};
const sampleCanvas = (n) => { if (!SCV[n]) { const cv = mkCanvas(n + 2, n + 2); SCV[n] = { cv, g: cv.getContext('2d') }; } return SCV[n]; };
const SIGN_KIND = (k) => DRGB[k] || DRGB.rural;
const ROAD_BAND = 640; // outside the box only the corridor along the boulevard is built up; beyond it the map shows open country
function mapKind(x, z, cell) {
  const k = world.districtAt2(x, z);
  if (!world.inBox(x, z)) return k === 'water' || Math.abs(x - world.roadXAtZ(z)) < ROAD_BAND ? k : 'rural';
  if (k !== 'water' && world.waterD(x, z) < cell * 0.5) return 'water'; // thin rivers and canals stay continuous between samples
  return k;
}
const _mqT = world.Q();
function bakeTile(z, tx, tz) {
  const t0 = performance.now();
  const k = LV[z], span = TILE / k, x0 = tx * span, z0 = tz * span, x1 = x0 + span, z1 = z0 + span;
  const cv = mkCanvas(TILE, TILE), g = cv.getContext('2d');
  const P = (x, zz) => [(x1 - x) * k, (z1 - zz) * k];
  let nb = 0;
  // 1. districts and water, sampled on a coarse grid and smoothed up
  const st = z >= 5 ? 4 : 8, n = TILE / st, N2 = n + 2, cell = st / k, SC = sampleCanvas(n);
  const img = SC.g.createImageData(N2, N2), d = img.data;
  for (let v = 0; v < N2; v++) for (let u = 0; u < N2; u++) {
    const c = SIGN_KIND(mapKind(x1 - (u - 0.5) * cell, z1 - (v - 0.5) * cell, cell)), i = (v * N2 + u) * 4;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  SC.g.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true; g.drawImage(SC.cv, 1, 1, n, n, 0, 0, TILE, TILE);
  g.lineCap = 'butt';
  const SX = world.GRID.SX / CHUNK, SZ = world.GRID.SZ / CHUNK;
  if (z >= 5) { // region band: arterials sampled every 256 m, bridges from the list
    g.strokeStyle = z >= 6 ? 'rgba(150,100,30,.38)' : 'rgba(150,100,30,.6)'; g.lineWidth = z >= 6 ? 1 : 1.5; g.beginPath();
    const i0 = Math.floor(x0 / CHUNK / SX) * SX, i1 = Math.ceil(x1 / CHUNK), j0 = Math.floor(z0 / CHUNK / SZ) * SZ, j1 = Math.ceil(z1 / CHUNK);
    // per 64 m edge (128 m at z 6), land only (bridges come from the list below), so a piece never runs out over the water; arterials are in the box only
    const ES = z >= 6 ? 2 : 1, bb = world.bounds(), ja = Math.max(Math.floor(z0 / CHUNK), Math.floor(bb.z0 / CHUNK)), jb = Math.min(j1, Math.ceil(bb.z1 / CHUNK)), ia = Math.max(Math.floor(x0 / CHUNK), Math.floor(bb.x0 / CHUNK)), ib = Math.min(i1, Math.ceil(bb.x1 / CHUNK));
    for (let i = Math.max(i0, Math.floor(bb.x0 / CHUNK / SX) * SX); i <= ib; i += SX) {
      if (!world.lineInfo(0, i).art) continue;
      for (let j = ja; j < jb; j += ES) if (world.edgeOn(0, i, j) === 1 && lineAt(0, i, i * CHUNK, (j + 0.5) * CHUNK).art) { const [a, b] = P(i * CHUNK, j * CHUNK), [, c2] = P(i * CHUNK, (j + ES) * CHUNK); g.moveTo(a, b); g.lineTo(a, c2); }
    }
    for (let j = Math.max(j0, Math.floor(bb.z0 / CHUNK / SZ) * SZ); j <= jb; j += SZ) {
      if (!world.lineInfo(1, j).art) continue;
      for (let i = ia; i < ib; i += ES) if (world.edgeOn(1, i, j) === 1 && lineAt(1, j, (i + 0.5) * CHUNK, j * CHUNK).art) { const [a, b] = P(i * CHUNK, j * CHUNK), [c2] = P((i + ES) * CHUNK, j * CHUNK); g.moveTo(a, b); g.lineTo(c2, b); }
    }
    g.stroke();
  } else { // neighbourhood / street level: every block, park and street
    const c0 = Math.floor(x0 / CHUNK), c1 = Math.ceil(x1 / CHUNK) - 1, r0 = Math.floor(z0 / CHUNK), r1 = Math.ceil(z1 / CHUNK) - 1;
    const street = z <= 1;
    for (let cx = c0; cx <= c1; cx++) for (let cz = r0; cz <= r1; cz++) {
      const xa = cx * CHUNK, za = cz * CHUNK, kind = world.districtAt2(xa + CHUNK / 2, za + CHUNK / 2);
      if (kind === 'water') continue;
      const eW = world.edgeOn(0, cx, cz), eE = world.edgeOn(0, cx + 1, cz), eS = world.edgeOn(1, cx, cz), eN = world.edgeOn(1, cx, cz + 1);
      const pk = world.parkAt(cx, cz);
      if (!pk && !(eW || eE || eS || eN)) continue;
      // the same widths the 3D world uses: each street's own half-width (wider in the city box), then its sidewalk (3.6 m in the box, 2.6 m on legacy back streets)
      const mx = xa + CHUNK / 2, mz = za + CHUNK / 2;
      const half = (e, kd, i, x, zz) => (e ? (lineAt(kd, i, x, zz).half || K.GRID_HALF) : 0);
      const walk = (h, x, zz) => (!h ? 0 : world.inBox(x, zz) ? K.WALK : 2.6); // in-box or legacy, per edge at its midpoint (as world.edgeInfo decides)
      const hW = half(eW, 0, cx, xa, mz), hE = half(eE, 0, cx + 1, xa + CHUNK, mz), hS = half(eS, 1, cz, mx, za), hN = half(eN, 1, cz + 1, mx, za + CHUNK);
      const [ax, ay] = P(xa + hW, za + hS), [bx, by] = P(xa + CHUNK - hE, za + CHUNK - hN);
      if (street && !pk) { g.fillStyle = MAP_WALK; g.fillRect(bx, by, ax - bx, ay - by); }
      const sw = street && !pk ? 1 : 0, iW = walk(hW, xa, mz) * k * sw, iE = walk(hE, xa + CHUNK, mz) * k * sw, iS = walk(hS, mx, za) * k * sw, iN = walk(hN, mx, za + CHUNK) * k * sw;
      g.fillStyle = pk ? MAP_PARK : MAP_BLOCK;
      g.fillRect(bx + iE, by + iN, ax - bx - iE - iW, ay - by - iN - iS);
    }
    // streets: arterial casing first, then fills; bridges cased dark with a light deck
    const segs = [];
    for (let i = c0; i <= c1 + 1; i++) for (let j = r0; j <= r1; j++) { const e = world.edgeOn(0, i, j); if (e) segs.push([0, i, j, e]); }
    for (let i = c0; i <= c1; i++) for (let j = r0; j <= r1 + 1; j++) { const e = world.edgeOn(1, i, j); if (e) segs.push([1, i, j, e]); }
    const draw = (filter, style, widthOf) => {
      g.strokeStyle = style; g.beginPath(); let w = 0;
      for (const [kd, i, j, e] of segs) {
        const info = kd ? lineAt(1, j, (i + 0.5) * CHUNK, j * CHUNK) : lineAt(0, i, i * CHUNK, (j + 0.5) * CHUNK);
        if (!filter(info, e)) continue;
        w = Math.max(w, widthOf(info, e));
        const [a, b] = P(i * CHUNK, j * CHUNK), [c2, d2] = kd ? P((i + 1) * CHUNK, j * CHUNK) : P(i * CHUNK, (j + 1) * CHUNK);
        g.moveTo(a, b); g.lineTo(c2, d2);
      }
      g.lineWidth = w; if (w) g.stroke();
    };
    const W = (info) => Math.max(1, 2 * (info.half || K.GRID_HALF) * k);
    draw((info, e) => info.art || e === 2, MAP_CASE, (info) => W(info) + 2);
    draw((info, e) => e !== 2 && !info.art, MAP_THEME.street, W);
    draw((info, e) => e !== 2 && info.art, MAP_ART, W);
    draw((info, e) => e === 2, '#f6f3ee', (info) => Math.max(1, W(info) - 1));
    { // the boulevard's legacy cross-street stubs (78 m 'road2' pieces every block), which the lattice edges do not hold
      const q = roadQuery((x0 + x1) / 2, (z0 + z1) / 2, _mqT);
      if (q.d < span) {
        g.strokeStyle = MAP_THEME.street; g.lineWidth = Math.max(1, 10.4 * k); g.beginPath();
        for (let m = world.xingFrom(Math.max(0, q.s - span * 1.5)); world.xingS(m) < q.s + span * 1.5; m++) {
          if (world.xingJ(m) !== -1) continue;
          const sb = world.xingS(m), pc = roadPoint(sb, 0);
          for (const side of [-1, 1]) {
            if (!world.citySide(pc.z, side)) continue;
            const a = roadPoint(sb, side * ROAD_EDGE), b = roadPoint(sb, side * 78), [ax, ay] = P(a.x, a.z), [bx, by] = P(b.x, b.z);
            g.moveTo(ax, ay); g.lineTo(bx, by);
          }
        }
        g.stroke();
      }
    }
    if (street) { // buildings we have seen (real footprints)
      g.fillStyle = MAP_BLDG;
      for (let cx = c0 - 1; cx <= c1 + 1; cx++) for (let cz = r0 - 1; cz <= r1 + 1; cz++) {
        const sm = segFoot.get(hkey(cx, cz));
        for (const f of [footCache.get(hkey(cx, cz)), ...(sm ? sm.values() : [])]) if (f) for (let i = 0; i + 4 < f.length; i += 5) {
          const x = f[i], zz = f[i + 1], cs = Math.cos(f[i + 2]), sn = Math.sin(f[i + 2]), hx = f[i + 3] - 0.2, hz = f[i + 4] - 0.2;
          g.beginPath();
          [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].forEach(([a, b], q) => { const [px, py] = P(x + a * cs + b * sn, zz - a * sn + b * cs); q ? g.lineTo(px, py) : g.moveTo(px, py); });
          g.closePath(); g.fill(); nb++;
        }
      }
    }
  }
  if (z >= 4) { // bridges in the region view: from the list
    for (const b of world.bridges()) {
      const [a, c] = P(b.x0, b.z0), [e, f] = P(b.x1, b.z1);
      if (Math.max(a, e) < -4 || Math.min(a, e) > TILE + 4 || Math.max(c, f) < -4 || Math.min(c, f) > TILE + 4) continue;
      g.strokeStyle = MAP_CASE; g.lineWidth = 3; g.beginPath(); g.moveTo(a, c); g.lineTo(e, f); g.stroke();
      g.strokeStyle = '#f6f3ee'; g.lineWidth = 1.4; g.stroke();
    }
  }
  const ms = performance.now() - t0;
  mapStat.bakeMs = lerp(mapStat.bakeMs, ms, 0.2); mapStat.baked++;
  const mb = world.mapBounds(), keep = z >= 6 && x1 > mb.x0 && x0 < mb.x1 && z1 > mb.z0 && z0 < mb.z1; // the region overview stays; overview tiles the minimap bakes far down the road do not
  return { cv, used: ++useClock, frame: mapFrame, z, nb, keep };
}
// the region overview (z 7) from four cached z 6 tiles at half size: ~0 ms instead of a ~40 ms bake
function composeTile(tx, tz) {
  const kids = [];
  for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const t = tiles.get(tKey(6, 2 * tx + a, 2 * tz + b)); if (!t) return null; kids.push([a, b, t]); }
  const cv = mkCanvas(TILE, TILE), g = cv.getContext('2d'), h = TILE / 2;
  g.imageSmoothingEnabled = true;
  for (const [a, b, t] of kids) g.drawImage(t.cv, (1 - a) * h, (1 - b) * h, h, h); // +x and +z are drawn left and up
  const span = TILE / LV[7], x0 = tx * span, z0 = tz * span, mb = world.mapBounds();
  return { cv, used: ++useClock, frame: mapFrame, z: 7, nb: 0, keep: x0 + span > mb.x0 && x0 < mb.x1 && z0 + span > mb.z0 && z0 < mb.z1 };
}
const z7Kids = (tx, tz, pri) => { for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) wantTile(6, 2 * tx + a, 2 * tz + b, pri); };
function wantTile(z, tx, tz, pri) {
  const key = tKey(z, tx, tz);
  if (tiles.has(key)) return;
  const q = bakeQueue.get(key);
  if (!q || q.pri > pri) bakeQueue.set(key, { z, tx, tz, pri, key });
}
function evictTiles() { // the region overview (keep) is never evicted and does not count; nor is a tile drawn in the latest map draw
  let n = 0; for (const t of tiles.values()) if (!t.keep) n++;
  if (n <= TILE_MAX) return;
  const arr = [...tiles.entries()].filter(([, t]) => !t.keep && t.frame !== mapFrame).sort((a, b) => a[1].used - b[1].used);
  for (let i = 0; i < arr.length && n > TILE_MAX; i++, n--) tiles.delete(arr[i][0]);
}
function pumpBakes(budgetMs) {
  if (!bakeQueue.size) return 0;
  const t0 = performance.now();
  const order = [...bakeQueue.values()].sort((a, b) => a.pri - b.pri);
  let n = 0;
  for (const q of order) {
    if (n && performance.now() - t0 > budgetMs) break;
    bakeQueue.delete(q.key);
    if (q.z === 7) { // compose from z 6 when they are cached, else bake those first (a z 7 bake costs ~40 ms)
      const t = composeTile(q.tx, q.tz);
      if (t) { tiles.set(q.key, t); n++; continue; }
      if (!q.kids) { z7Kids(q.tx, q.tz, q.pri - 1); bakeQueue.set(q.key, { ...q, kids: true }); continue; }
    }
    tiles.set(q.key, bakeTile(q.z, q.tx, q.tz)); n++;
  }
  evictTiles();
  return n;
}
function tilesFootAdded(cx, cz) { // new footprints: drop the street-level tiles that cover that chunk (and its overhang into the next tile)
  for (const z of [0, 1]) {
    const span = TILE / LV[z];
    for (let tx = Math.floor((cx * CHUNK - 32) / span); tx <= Math.floor((cx * CHUNK + CHUNK + 32) / span); tx++)
      for (let tz = Math.floor((cz * CHUNK - 32) / span); tz <= Math.floor((cz * CHUNK + CHUNK + 32) / span); tz++) tiles.delete(tKey(z, tx, tz));
  }
}
// Draw tiles of level z for the view centred on (cx, cz) at `s` px/m. The caller's transform puts the
// view centre at (0, 0). Missing tiles come from the nearest coarser cached ancestor (never a blank frame).
function blitTiles(g, cx, cz, s, halfW, halfH, z, priBase = 0) {
  const span = TILE / LV[z];
  const tx0 = Math.floor((cx - halfW / s) / span), tx1 = Math.floor((cx + halfW / s) / span);
  const tz0 = Math.floor((cz - halfH / s) / span), tz1 = Math.floor((cz + halfH / s) / span);
  let missing = 0;
  for (let tx = tx0; tx <= tx1; tx++) for (let tz = tz0; tz <= tz1; tz++) {
    const sx = -((tx + 1) * span - cx) * s, sy = -((tz + 1) * span - cz) * s, sz = span * s;
    const t = tiles.get(tKey(z, tx, tz));
    if (t) { t.used = ++useClock; t.frame = mapFrame; g.drawImage(t.cv, sx, sy, sz + 0.6, sz + 0.6); continue; }
    missing++;
    const dc = Math.hypot((tx + 0.5) * span - cx, (tz + 0.5) * span - cz) * s;
    wantTile(z, tx, tz, priBase + dc);
    for (let za = z + 1; za <= 7; za++) { // coarser ancestor: crop and scale up
      const spA = TILE / LV[za], ax = Math.floor(tx * span / spA), az = Math.floor(tz * span / spA), A = tiles.get(tKey(za, ax, az));
      if (!A) continue;
      A.used = ++useClock; A.frame = mapFrame;
      const u = ((ax + 1) * spA - (tx + 1) * span) * LV[za], v = ((az + 1) * spA - (tz + 1) * span) * LV[za], w = span * LV[za];
      g.drawImage(A.cv, u, v, w, w, sx, sy, sz + 0.6, sz + 0.6);
      break;
    }
  }
  return missing;
}
// the boulevard as a decimated polyline (every 8 m), grown as the road is extended
const roadLine = { xs: [], zs: [], n: 0 };
function syncRoadLine() {
  for (let i = roadLine.n * 4; i < road.nFinal; i += 4) { roadLine.xs.push(road.xs[i]); roadLine.zs.push(road.zs[i]); roadLine.n++; }
}
function drawBoulevard(g, P, s, cx, cz, R2, win = 0) { // win > 0: only the road within win metres (along s) of the nearest point
  syncRoadLine();
  const pxMin = 2.5, w = Math.max(2.4, K.ROAD_EDGE * 2 * s);
  const pts = [];
  let lx = 1e9, ly = 1e9, prevIn = false, i0 = 0, i1 = roadLine.n;
  if (win) { const q = roadQuery(cx, cz, _mqT), D = STEP * 4; if (q.d !== Infinity) { i0 = Math.max(0, Math.floor((q.s - win - q.d) / D)); i1 = Math.min(roadLine.n, Math.ceil((q.s + win + q.d) / D) + 1); } }
  for (let i = i0; i < i1; i++) {
    const x = roadLine.xs[i], z = roadLine.zs[i], inV = (x - cx) * (x - cx) + (z - cz) * (z - cz) < R2;
    if (!inV && !prevIn) { if (pts.length && pts[pts.length - 1] !== null) pts.push(null); prevIn = false; lx = 1e9; continue; }
    prevIn = inV;
    const [px, py] = P(x, z);
    if (Math.abs(px - lx) + Math.abs(py - ly) < pxMin && inV) continue;
    pts.push([px, py]); lx = px; ly = py;
  }
  const path = () => { g.beginPath(); let pen = false; for (const p of pts) { if (!p) { pen = false; continue; } pen ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); pen = true; } };
  g.lineCap = 'round'; g.lineJoin = 'round';
  path(); g.strokeStyle = MAP_THEME.ink; g.lineWidth = w + 2; g.stroke();
  g.strokeStyle = MAP_ART; g.lineWidth = w; g.stroke();
}
function drawLandmarks(g, P, s, cx, cz, R2, named, occ) {
  const vis = world.landmarks().filter((L) => (L.x - cx) ** 2 + (L.z - cz) ** 2 <= R2), pts = vis.map((L) => P(L.x, L.z));
  vis.forEach((L, k) => { // icons first, so a label is never drawn over another landmark's icon
    const [x, y] = pts[k], big = named;
    g.fillStyle = MAP_THEME.ink; g.beginPath(); g.roundRect ? g.roundRect(x - (big ? 7 : 4), y - (big ? 7 : 4), big ? 14 : 8, big ? 14 : 8, 3) : g.rect(x - 6, y - 6, 12, 12); g.fill();
    g.fillStyle = MAP_THEME.bg; g.beginPath(); g.arc(x, y, big ? 2.6 : 1.6, 0, 7); g.fill();
  });
  if (named) {
    g.font = '600 12px Archivo, system-ui, sans-serif';
    vis.forEach((L, k) => {
      const name = LANDMARK_NAME[L.id]; if (!name) return;
      const [x, y] = pts[k], w = g.measureText(name).width + 4;
      if (pts.some(([px, py], q) => q !== k && px + 8 > x + 10 && px - 8 < x + 10 + w && py + 8 > y - 8 && py - 8 < y + 8)) return;
      if (occ && !occ.take(x + 10, y - 8, w, 16)) return;
      haloText(g, name, x + 11, y, 'left');
    });
  }
  if (occ) for (const [x, y] of pts) occ.block(x - 7, y - 7, 14, 14); // later labels (districts, streets) keep off the icons
}
function haloText(g, t, x, y, align = 'center', color = MAP_THEME.ink) {
  g.textAlign = align; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.lineWidth = 3.5; g.strokeStyle = MAP_THEME.bg; g.strokeText(t, x, y); g.fillStyle = color; g.fillText(t, x, y);
}
// label occupancy: 24 px cells; a label is drawn only where none of its cells is taken
function makeOcc(W, H) {
  const C = 24, nx = Math.ceil(W / C) + 1, ny = Math.ceil(H / C) + 1, used = new Uint8Array(nx * ny);
  return { take(x, y, w, h) {
    const a = Math.floor(x / C), b = Math.floor(y / C), c = Math.floor((x + w) / C), d = Math.floor((y + h) / C);
    if (a < 0 || b < 0 || c >= nx || d >= ny) return false;
    for (let i = a; i <= c; i++) for (let j = b; j <= d; j++) if (used[j * nx + i]) return false;
    for (let i = a; i <= c; i++) for (let j = b; j <= d; j++) used[j * nx + i] = 1;
    return true;
  }, block(x, y, w, h) { // mark as taken whatever is there (icons, UI panels)
    const a = Math.max(0, Math.floor(x / C)), b = Math.max(0, Math.floor(y / C)), c = Math.min(nx - 1, Math.floor((x + w) / C)), d = Math.min(ny - 1, Math.floor((y + h) / C));
    for (let i = a; i <= c; i++) for (let j = b; j <= d; j++) used[j * nx + i] = 1;
  } };
}
function drawPin(g, x, y, sz) {
  g.fillStyle = MAP_THEME.car; g.strokeStyle = MAP_THEME.ink; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x - sz, y - sz * 1.2, x - sz * 0.9, y - sz * 2.4, x, y - sz * 2.4); g.bezierCurveTo(x + sz * 0.9, y - sz * 2.4, x + sz, y - sz * 1.2, x, y); g.fill(); g.stroke();
  g.fillStyle = MAP_THEME.bg; g.beginPath(); g.arc(x, y - sz * 1.6, sz * 0.38, 0, 7); g.fill();
}
function drawCarArrow(g, x, y, ang, sz = 1) {
  g.save(); g.translate(x, y); g.rotate(ang); g.scale(sz, sz);
  g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 6); g.lineTo(0, 3); g.lineTo(-6, 6); g.closePath();
  g.lineJoin = 'round'; g.strokeStyle = MAP_THEME.bg; g.lineWidth = 4.5; g.stroke(); // a paper halo so it stands out on any line
  g.fillStyle = MAP_THEME.car; g.strokeStyle = MAP_THEME.ink; g.lineWidth = 1.5; g.fill(); g.stroke();
  g.restore();
}
function drawNpcDots(g, P, cx, cz, R2) {
  g.fillStyle = MAP_THEME.ink;
  for (const t of traffic) { if ((t.x - cx) ** 2 + (t.z - cz) ** 2 > R2) continue; const [x, y] = P(t.x, t.z); g.fillRect(x - 1.5, y - 1.5, 3, 3); }
  for (const t of gridCars) { if ((t.x - cx) ** 2 + (t.z - cz) ** 2 > R2) continue; const [x, y] = P(t.x, t.z); g.fillRect(x - 1.5, y - 1.5, 3, 3); }
  for (const c of chase.cops) { const [x, y] = P(c.x, c.z); g.fillStyle = (simT * 4) % 2 < 1 ? '#e0303a' : '#2f6fe0'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
}
// the street the car (or a point) is on: boulevard, grid line or nothing
function streetAt(x, z) {
  const q = roadQuery(x, z, _mq);
  if (q.d < ROAD_EDGE + 1) return world.streetName('road');
  const i = Math.round(x / CHUNK), j = Math.round(z / CHUNK);
  const dx = Math.abs(x - i * CHUNK), dz = Math.abs(z - j * CHUNK);
  const tryX = () => { const info = lineAt(0, i, x, z); return dx < (info.half || K.GRID_HALF) + 2 && world.edgeOn(0, i, Math.floor(z / CHUNK)) ? world.streetName(0, i, x, z) : null; };
  const tryZ = () => { const info = lineAt(1, j, x, z); return dz < (info.half || K.GRID_HALF) + 2 && world.edgeOn(1, Math.floor(x / CHUNK), j) ? world.streetName(1, j, x, z) : null; };
  return dx < dz ? tryX() || tryZ() : tryZ() || tryX();
}
const _mq = world.Q();
const districtLabelAt = (x, z) => world.districtName(x, z) || DISTRICT_LABEL[world.districtAt2(x, z)] || REGION_NAME[REGION_ID];

// ---- the minimap: heading-up, blitted from the tile cache; O (or a tap) cycles its range
const MAP_RANGES = [420, 1200, 3000];
function setMapRange(r) { settings.mapRange = r; saveSettings(); toast('minimap · ' + fmtDist(r)); mapTimer = 0; } // in the readout's units (ft / mi)
const cycleMapRange = () => setMapRange(MAP_RANGES[(MAP_RANGES.indexOf(settings.mapRange) + 1) % MAP_RANGES.length]);
let mapNight = -1;
function drawMap() {
  mapFrame++;
  const nv = Math.round(night * 10) / 10; // dim the paper at night
  if (nv !== mapNight) { mapNight = nv; mapCv.style.filter = nv ? `brightness(${(1 - 0.3 * nv).toFixed(2)}) saturate(${(1 - 0.15 * nv).toFixed(2)})` : ''; }
  const dpr = Math.min(devicePixelRatio || 1, 2), S = mapCv.clientWidth || 150;
  if (mapCv.width !== Math.round(S * dpr)) mapCv.width = mapCv.height = Math.round(S * dpr);
  const g = mapCtx, Rm = S / 2, range = settings.mapRange || 420, scale = (Rm - 8) / range;
  const t0 = performance.now();
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, S, S);
  g.save(); g.beginPath(); g.arc(Rm, Rm, Rm - 2, 0, Math.PI * 2); g.clip();
  g.fillStyle = MAP_THEME.bg; g.fillRect(0, 0, S, S);
  g.translate(Rm, Rm); g.rotate(R.h);
  const z = clamp(levelFor(scale * dpr) - 1, 0, 7); // one level finer than the scale: sharp at every range, never a z 7 bake
  blitTiles(g, R.x, R.z, scale, Rm * 1.42, Rm * 1.42, z, 1e5);
  const P = (x, zz) => [-(x - R.x) * scale, -(zz - R.z) * scale], R2 = (range * 1.5) ** 2;
  drawBoulevard(g, P, scale, R.x, R.z, R2, range * 4);
  FXs.drawRoute(g, P, 3);
  drawNpcDots(g, P, R.x, R.z, R2);
  drawLandmarks(g, P, scale, R.x, R.z, R2, false, null);
  g.restore();
  drawCarArrow(g, Rm, Rm, 0);
  g.strokeStyle = MAP_THEME.ink; g.lineWidth = 2; g.beginPath(); g.arc(Rm, Rm, Rm - 2, 0, Math.PI * 2); g.stroke();
  const lx = Rm + Math.sin(R.h) * (Rm - 14), ly = Rm - Math.cos(R.h) * (Rm - 14);
  g.fillStyle = MAP_THEME.ink; g.beginPath(); g.arc(lx, ly, 9, 0, 7); g.fill();
  g.fillStyle = MAP_THEME.bg; g.font = '600 10px "JetBrains Mono", ui-monospace, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('N', lx, ly + 0.5);
  if (waypoint) { // the destination, pinned to the rim when it is off the map; drawn after the N badge so it is never hidden under it
    const x = -(waypoint.x - R.x) * scale, y = -(waypoint.z - R.z) * scale, c = Math.cos(R.h), sn = Math.sin(R.h);
    let sx = x * c - y * sn, sy = x * sn + y * c; // heading-up screen offset from the centre
    const d = Math.hypot(sx, sy), lim = Rm - 14;
    if (d > lim) { // on the rim; next to the N badge it slides along the rim, out from under the badge
      let a = Math.atan2(sy, sx);
      const b = Math.atan2(ly - Rm, lx - Rm), need = 20 / lim, df = wrapAngle(a - b);
      if (Math.abs(df) < need) a = b + (df < 0 ? -need : need);
      sx = Math.cos(a) * lim; sy = Math.sin(a) * lim;
    }
    drawPin(g, Rm + sx, Rm + sy + 8, 5);
  }
  if (range > 420) { g.font = '600 9px Archivo, system-ui, sans-serif'; g.fillStyle = MAP_THEME.ink; g.textAlign = 'center'; g.fillText(fmtDist(range), Rm, S - 12); }
  mapStat.miniMs = lerp(mapStat.miniMs, performance.now() - t0, 0.3);
}
let streetTimer = 0;
function updateMapStreet(dt) {
  streetTimer -= dt;
  if (streetTimer > 0) return;
  streetTimer = 0.25;
  const st = car.d < ROAD_EDGE ? world.streetName('road') : streetAt(car.x, car.z);
  const dn = districtLabelAt(car.x, car.z);
  const txt = st ? `${TOUCH ? '' : 'on '}${st} · ${dn}` : dn; // phones: no 'on', the strip is narrow
  const el = $('mapStreet'); if (el && el.textContent !== txt) el.textContent = txt;
}
// idle tile work while driving: the minimap's tiles and the region overview, a little per frame
let idleTick = 0;
function mapIdle() {
  if (bigMap.open) return;
  syncRoadLine();
  const mb = world.mapBounds();
  if (road.zs[road.nFinal - 1] < mb.z1 + 200 && (idleTick & 3) === 0) world.ensureRoadZ(Math.min(mb.z1 + 200, road.zs[road.nFinal - 1] + 250)); // the boulevard grows across the map in slices
  if ((idleTick++ & (MOBILE ? 3 : 1)) === 0 && bakeQueue.size) pumpBakes(2); // phones bake background map tiles every 4th frame
  else if ((idleTick & 31) === 0) { // queue the region overview (z 7 and 6) so the first zoom-out is never empty
    for (const z of [7, 6]) { const span = TILE / LV[z]; for (let tx = Math.floor(mb.x0 / span); tx <= Math.floor(mb.x1 / span); tx++) for (let tz = Math.floor(mb.z0 / span); tz <= Math.floor(mb.z1 / span); tz++) wantTile(z, tx, tz, 2e5 + z); }
  }
}

// ---- the full-screen city map (B): smooth zoom to the cursor, keyboard pan, legend, pick a destination
const bigMap = { open: false, cx: 0, cz: 0, scale: 0.35, target: 0.35, ax: null, ay: null, drag: null, moved: 0, keys: new Set(), legend: false, hover: null, pinch: null, ptrs: new Map(), dirty: true };
const bigCv = document.getElementById('bigmapCv'), bigCtx = bigCv.getContext('2d');
let waypoint = null;
const fmtDist = (m) => (m < 300 ? Math.round(m * 3.28084 / 10) * 10 + ' ft' : (m / 1609.34).toFixed(m < 16000 ? 1 : 0) + ' mi');
const S_MIN = 0.025, S_MAX = 4; // 0.025 px/m: a 540 px tall window still shows 21.6 km
const bmSize = () => [bigCv.clientWidth || innerWidth, bigCv.clientHeight || innerHeight];
function clampView() {
  const mb = world.mapBounds();
  bigMap.cx = clamp(bigMap.cx, mb.x0, mb.x1); bigMap.cz = clamp(bigMap.cz, mb.z0, mb.z1);
}
function screenToWorld(sx, sy, s = bigMap.scale) { const [W, H] = bmSize(); return { x: bigMap.cx - (sx - W / 2) / s, z: bigMap.cz - (sy - H / 2) / s }; }
function mapZoom(s, ax, ay, instant = false) {
  const [W, H] = bmSize();
  bigMap.target = clamp(s, S_MIN, S_MAX); bigMap.ax = ax ?? W / 2; bigMap.ay = ay ?? H / 2;
  if (instant) { const w = screenToWorld(bigMap.ax, bigMap.ay); bigMap.scale = bigMap.target; bigMap.cx = w.x + (bigMap.ax - W / 2) / bigMap.scale; bigMap.cz = w.z + (bigMap.ay - H / 2) / bigMap.scale; clampView(); }
  bigMap.dirty = true;
}
// the map area the UI panels leave free (canvas px): below the info panel, above the button bar
function bmFree() {
  const [W, H] = bmSize(), r = bigCv.getBoundingClientRect(), top = document.querySelector('#bigmap .bm-top'), bar = document.querySelector('#bigmap .bm-bar');
  const t = top ? top.getBoundingClientRect() : null, b = bar ? bar.getBoundingClientRect() : null;
  return { y0: t && t.height ? t.bottom - r.top : 0, y1: b && b.height ? b.top - r.top : H, W, H, top: t, bar: b, cv: r };
}
function mapFit(b = world.bounds()) {
  const F = bmFree(), y0 = F.y0 + 12, y1 = Math.max(y0 + 100, F.y1 - 12);
  bigMap.scale = bigMap.target = clamp(Math.min((F.W - 60) / (b.x1 - b.x0), (y1 - y0) / (b.z1 - b.z0)), S_MIN, S_MAX);
  bigMap.cx = (b.x0 + b.x1) / 2; bigMap.cz = (b.z0 + b.z1) / 2 - (F.H / 2 - (y0 + y1) / 2) / bigMap.scale; // the city's centre in the middle of the free area
  bigMap.dirty = true;
}
function mapView() { const [W, H] = bmSize(), s = bigMap.scale; return { x0: bigMap.cx - W / 2 / s, x1: bigMap.cx + W / 2 / s, z0: bigMap.cz - H / 2 / s, z1: bigMap.cz + H / 2 / s }; }
function updateBigMap(dt) {
  if (!bigMap.open) return;
  const [W, H] = bmSize();
  // smooth zoom toward the anchor point
  if (Math.abs(bigMap.scale - bigMap.target) > bigMap.target * 1e-4) {
    const w = screenToWorld(bigMap.ax, bigMap.ay);
    bigMap.scale = Math.abs(bigMap.scale - bigMap.target) < bigMap.target * 2e-3 ? bigMap.target : lerp(bigMap.scale, bigMap.target, 1 - Math.exp(-Math.min(dt, 0.1) * 14));
    bigMap.cx = w.x + (bigMap.ax - W / 2) / bigMap.scale; bigMap.cz = w.z + (bigMap.ay - H / 2) / bigMap.scale;
    bigMap.dirty = true;
  }
  if (bigMap.keys.size) { // held keys pan; Shift ×3
    const k = bigMap.keys, sp = 0.6 * Math.max(W, H) / bigMap.scale * Math.min(dt, 0.1) * (k.has('Shift') ? 3 : 1);
    if (k.has('ArrowLeft') || k.has('KeyA')) bigMap.cx += sp;
    if (k.has('ArrowRight') || k.has('KeyD')) bigMap.cx -= sp;
    if (k.has('ArrowUp') || k.has('KeyW')) bigMap.cz += sp;
    if (k.has('ArrowDown') || k.has('KeyS')) bigMap.cz -= sp;
    if (k.has('Equal') || k.has('NumpadAdd')) mapZoom(bigMap.target * Math.exp(dt * 2.2));
    if (k.has('Minus') || k.has('NumpadSubtract')) mapZoom(bigMap.target * Math.exp(-dt * 2.2));
    bigMap.dirty = true;
  }
  clampView();
  const baked = pumpBakes(bigMap.dirty ? 6 : 10);
  if (bigMap.dirty || baked || ((performance.now() / 100) | 0) !== bigMap.pulse) drawBigMap(); // idle: 10 Hz for the pulsing ring
}
function drawBigMap() {
  if (!bigMap.open) return;
  const t0 = performance.now();
  mapFrame++;
  bigMap.dirty = false; bigMap.pulse = (performance.now() / 100) | 0;
  const dpr = Math.min(devicePixelRatio || 1, 2), [Wc, Hc] = bmSize();
  if (bigCv.width !== Math.round(Wc * dpr) || bigCv.height !== Math.round(Hc * dpr)) { bigCv.width = Math.round(Wc * dpr); bigCv.height = Math.round(Hc * dpr); }
  const g = bigCtx, s = bigMap.scale, cx = bigMap.cx, cz = bigMap.cz;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = MAP_THEME.bg; g.fillRect(0, 0, Wc, Hc);
  const z = levelNear(s * dpr);
  g.save(); g.translate(Wc / 2, Hc / 2);
  g.imageSmoothingEnabled = true;
  blitTiles(g, cx, cz, s, Wc / 2, Hc / 2, z);
  g.restore();
  const P = (x, zz) => [Wc / 2 - (x - cx) * s, Hc / 2 - (zz - cz) * s], R2 = ((Math.hypot(Wc, Hc) / 2 + 40) / s) ** 2;
  drawBoulevard(g, P, s, cx, cz, R2);
  FXs.drawRoute(g, P, 4);
  if (s >= 0.25) drawNpcDots(g, P, cx, cz, R2);
  const occ = makeOcc(Wc, Hc), F = bmFree(), barY = F.y1;
  // no labels under the UI: the info panel, the button bar, the compass, the scale bar and the legend
  for (const q of [F.top, F.bar]) if (q && q.width) occ.block(q.left - F.cv.left - 6, q.top - F.cv.top - 6, q.width + 12, q.height + 12);
  const scaleY = barY - 34;
  occ.block(Wc - 56, 48, 44, 54); occ.block(14, scaleY - 24, 220, 44);
  if (bigMap.legend) occ.block(Wc - 200, 116, 188, LEGEND.length * 19 + 24);
  // the player: arrow with a pulsing ring; an edge chevron with the distance when off screen
  const [px, py] = P(R.x, R.z);
  const onScr = px > 10 && px < Wc - 10 && py > Math.max(10, F.y0) && py < barY - 10; // under the UI panels counts as off screen
  if (onScr) {
    const rr = 12 + 4 * Math.sin(performance.now() / 250);
    g.strokeStyle = MAP_THEME.car; g.lineWidth = 2; g.globalAlpha = 0.7; g.beginPath(); g.arc(px, py, rr, 0, 7); g.stroke(); g.globalAlpha = 1;
    drawCarArrow(g, px, py, -R.h, 1.3); occ.take(px - 14, py - 14, 28, 28);
  }
  // route line and destination
  if (waypoint) {
    const [wx, wy] = P(waypoint.x, waypoint.z);
    g.setLineDash([6, 6]); g.strokeStyle = MAP_THEME.car; g.lineWidth = 2.5; g.beginPath(); g.moveTo(px, py); g.lineTo(wx, wy); g.stroke(); g.setLineDash([]);
    drawPin(g, wx, wy, 9); occ.take(wx - 10, wy - 24, 20, 24);
  }
  // labels: landmarks, districts (zoomed out), bridges and parks, streets (zoomed in)
  drawLandmarks(g, P, s, cx, cz, R2, s >= 0.05, occ);
  let nStreets = 0, nDistricts = 0;
  if (s <= 1.5) {
    for (const L of world.districtLabels()) {
      if ((L.x - cx) ** 2 + (L.z - cz) ** 2 > R2) continue;
      const span = (L.r || 600) * 2 * s;
      if (span < 44 && L.kind !== 'water') continue;
      if (L.kind === 'water' && span < 40) continue;
      const [x, y] = P(L.x, L.z), fs = clamp(span / 14, 11, 18), t = L.name.toUpperCase();
      g.font = `600 ${fs.toFixed(0)}px Archivo, system-ui, sans-serif`;
      const w = g.measureText(t).width + t.length * 1.5;
      if (!occ.take(x - w / 2, y - fs / 2, w, fs)) continue;
      g.save(); g.globalAlpha = 0.78; if ('letterSpacing' in g) g.letterSpacing = '1.5px';
      haloText(g, t, x, y, 'center', L.kind === 'water' ? '#1f4f7a' : L.kind === 'park' ? '#2f6a2a' : MAP_THEME.ink);
      g.restore(); nDistricts++;
    }
  }
  if (s >= 0.25) {
    g.font = 'italic 600 11px Archivo, system-ui, sans-serif';
    for (const b of world.bridges()) {
      const mx = (b.x0 + b.x1) / 2, mz = (b.z0 + b.z1) / 2;
      if ((mx - cx) ** 2 + (mz - cz) ** 2 > R2 || !b.name) continue;
      const [x, y] = P(mx, mz), w = g.measureText(b.name).width;
      if (occ.take(x - w / 2, y + 6, w, 14)) haloText(g, b.name, x, y + 13);
    }
  }
  if (s >= 0.12) nStreets = drawStreetLabels(g, P, s, cx, cz, Wc, Hc, occ);
  // compass, scale bar (metric + imperial), legend
  drawCompass(g, Wc - 34, 80);
  drawScaleBar(g, 20, scaleY, s);
  if (bigMap.legend) drawLegend(g, Wc - 196, 120);
  if (!onScr) { // where the car is, from the edge of the map
    const ang = Math.atan2(py - Hc / 2, px - Wc / 2), ex = clamp(px, 26, Wc - 26), eyLo = Math.max(70, F.y0 + 30), ey = clamp(py, eyLo, Math.max(eyLo, barY - 70)); // between the info panel and the scale bar
    g.save(); g.translate(ex, ey); g.rotate(ang); g.fillStyle = MAP_THEME.car; g.strokeStyle = MAP_THEME.ink; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(12, 0); g.lineTo(-6, -9); g.lineTo(-2, 0); g.lineTo(-6, 9); g.closePath(); g.fill(); g.stroke(); g.restore();
    g.font = '600 11px Archivo, system-ui, sans-serif'; haloText(g, 'You · ' + fmtDist(Math.hypot(R.x - cx, R.z - cz)), clamp(ex, 60, Wc - 60), ey + (ey > Hc / 2 ? -18 : 18));
  }
  mapStat.labels = { streets: nStreets, districts: nDistricts };
  const ms = performance.now() - t0;
  mapStat.lastMs = ms; stats.bigMapMs = lerp(stats.bigMapMs || ms, ms, 0.2);
  updateBmInfo();
}
function drawStreetLabels(g, P, s, cx, cz, Wc, Hc, occ) {
  let n = 0;
  const allLines = s >= 0.9, gap = 2 ** Math.round(Math.log2(420 / s)); // world metres, a power of two, so labels hold still while panning and zooming
  g.font = `600 ${s >= 2 ? 12 : 11}px Archivo, system-ui, sans-serif`;
  const view = mapView();
  for (const kind of [0, 1]) {
    const step = (kind ? world.GRID.SZ : world.GRID.SX) / CHUNK;
    const lo = kind ? view.z0 : view.x0, hi = kind ? view.z1 : view.x1;
    const a0 = kind ? view.x0 : view.z0, a1 = kind ? view.x1 : view.z1, mid = kind ? cx : cz;
    for (let idx = Math.ceil(lo / CHUNK / step) * step; idx * CHUNK <= hi; idx += step) {
      const info0 = world.lineInfo(kind, idx);
      if (!allLines && !(info0 && info0.art)) continue;
      // label positions along the line: on a world grid near the middle of the view, outward, every ~420 px
      const base = Math.round(mid / gap) * gap, n0 = n;
      for (const m of [0, 1, -1, 2, -2, 3, -3, 4, -4, 0.5, -0.5, 1.5, -1.5]) {
        if (m % 1 && n > n0) break; // half steps only for a line that got no label on the grid
        const along = base + m * gap;
        if (along < a0 + 40 / s || along > a1 - 40 / s) continue;
        const e = Math.floor(along / CHUNK);
        const on = kind ? world.edgeOn(1, e, idx) : world.edgeOn(0, idx, e);
        if (!on) continue;
        const x = kind ? along : idx * CHUNK, z = kind ? idx * CHUNK : along, info = lineAt(kind, idx, x, z);
        if (!allLines && !info.art) continue; // outside the box the lattice's arterials are back streets
        if (!world.inBox(x, z) && world.signCell(kind, idx, x, z) < 0) continue; // outside the box: only names the street signs there show
        const name = world.streetName(kind, idx, x, z);
        if (!name) continue;
        const [sx, sy] = P(x, z), w = g.measureText(name).width + 6;
        const ok = kind ? occ.take(sx - w / 2, sy - 8, w, 16) : occ.take(sx - 8, sy - w / 2, 16, w);
        if (!ok) continue;
        g.save(); g.translate(sx, sy); if (!kind) g.rotate(-Math.PI / 2);
        haloText(g, name, 0, 0, 'center', info.art ? '#5a3a10' : MAP_THEME.ink);
        g.restore(); n++;
      }
    }
  }
  // the boulevard's own name, along the road near the middle of the view
  const q = roadQuery(cx, cz, _mq);
  if (q.d !== Infinity && q.d * s < Math.min(Wc, Hc) / 2) {
    const p = roadPoint(q.s, 0), [sx, sy] = P(p.x, p.z), name = world.streetName('road');
    g.font = '700 12px Archivo, system-ui, sans-serif';
    const w = g.measureText(name).width + 8;
    let ang = Math.atan2(-Math.cos(p.h), -Math.sin(p.h)); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
    if (occ.take(sx - w / 2, sy - 10, w, 20)) { g.save(); g.translate(sx, sy); g.rotate(ang); haloText(g, name, 0, 0); g.restore(); n++; }
  }
  return n;
}
function drawCompass(g, x, y) {
  g.save(); g.translate(x, y);
  g.fillStyle = 'rgba(255,255,255,.75)'; g.strokeStyle = MAP_THEME.ink; g.lineWidth = 1.5;
  g.beginPath(); g.arc(0, 0, 18, 0, 7); g.fill(); g.stroke();
  g.fillStyle = MAP_THEME.car; g.beginPath(); g.moveTo(0, -15); g.lineTo(5, 0); g.lineTo(-5, 0); g.closePath(); g.fill();
  g.fillStyle = MAP_THEME.ink; g.beginPath(); g.moveTo(0, 15); g.lineTo(5, 0); g.lineTo(-5, 0); g.closePath(); g.fill();
  g.font = '700 10px Archivo, system-ui, sans-serif'; haloText(g, 'N', 0, -26);
  g.restore();
}
function drawScaleBar(g, x, y, s) {
  const m = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].filter((v) => v * s <= 140).pop() || 10;
  const FT = 0.3048, MI = 1609.34;
  const imp = [[50, FT], [100, FT], [200, FT], [500, FT], [1000, FT], [2000, FT], [0.5, MI], [1, MI], [2, MI], [5, MI], [10, MI]].filter(([v, u]) => v * u * s <= 140).pop() || [50, FT];
  const wm = m * s, wi = imp[0] * imp[1] * s;
  g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(x - 6, y - 22, Math.max(wm, wi) + 70, 40);
  g.fillStyle = MAP_THEME.ink; g.fillRect(x, y - 2, wm, 3); g.fillRect(x, y - 6, 1.5, 7); g.fillRect(x + wm - 1.5, y - 6, 1.5, 7);
  g.fillRect(x, y + 3, wi, 3); g.fillRect(x, y + 3, 1.5, 7); g.fillRect(x + wi - 1.5, y + 3, 1.5, 7);
  g.font = '600 11px Archivo, system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
  g.fillText(m >= 1000 ? m / 1000 + ' km' : m + ' m', x + wm + 6, y - 9);
  g.fillText(imp[1] === FT ? imp[0] + ' ft' : imp[0] + ' mi', x + wi + 6, y + 9);
}
const LEGEND = [['line', MAP_ART, 'Boulevard / arterial', 5], ['line', MAP_THEME.street, 'Street', 4], ['bridge', '#f6f3ee', 'Bridge', 4], ['fill', MAP_PARK, 'Park'], ['fill', DCOL.water, 'Water'],
  ['fill', DCOL.core, 'Downtown'], ['fill', DCOL.resid, 'Neighbourhood'], ['fill', DCOL.industrial, 'Industrial'], ['fill', DCOL.beach, 'Beach'], ['lm', '', 'Landmark'], ['you', '', 'You'], ['pin', '', 'Destination'], ['cop', '', 'Police']];
function drawLegend(g, x, y) {
  const h = LEGEND.length * 19 + 16;
  g.fillStyle = 'rgba(255,255,255,.88)'; g.strokeStyle = MAP_THEME.ink; g.lineWidth = 1; g.fillRect(x, y, 180, h); g.strokeRect(x, y, 180, h);
  g.font = '600 11px Archivo, system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
  LEGEND.forEach(([kind, col, label, w], i) => {
    const yy = y + 16 + i * 19, xx = x + 12;
    if (kind === 'line' || kind === 'bridge') { g.fillStyle = MAP_CASE; g.fillRect(xx, yy - w / 2 - 1, 26, w + 2); g.fillStyle = col; g.fillRect(xx, yy - w / 2, 26, w); }
    else if (kind === 'fill') { g.fillStyle = col; g.fillRect(xx, yy - 6, 26, 12); g.strokeStyle = 'rgba(0,0,0,.2)'; g.strokeRect(xx, yy - 6, 26, 12); }
    else if (kind === 'lm') { g.fillStyle = MAP_THEME.ink; g.fillRect(xx + 6, yy - 7, 14, 14); g.fillStyle = MAP_THEME.bg; g.beginPath(); g.arc(xx + 13, yy, 2.6, 0, 7); g.fill(); }
    else if (kind === 'you') drawCarArrow(g, xx + 13, yy, 0, 0.8);
    else if (kind === 'pin') drawPin(g, xx + 13, yy + 8, 5);
    else { g.fillStyle = '#e0303a'; g.beginPath(); g.arc(xx + 13, yy, 4, 0, 7); g.fill(); }
    g.fillStyle = MAP_THEME.ink; g.fillText(label, xx + 36, yy);
  });
}
function updateBmInfo() {
  const el = $('bmInfo');
  let t = waypoint ? 'Destination ' + fmtDist(Math.hypot(waypoint.x - R.x, waypoint.z - R.z)) + ' away' : (TOUCH ? 'Tap' : 'Click') + ' anywhere to set a destination';
  if (bigMap.hover) {
    const p = screenToWorld(bigMap.hover[0], bigMap.hover[1]);
    const st = streetAt(p.x, p.z);
    t = [districtLabelAt(p.x, p.z), st, fmtDist(Math.hypot(p.x - R.x, p.z - R.z)) + ' away'].filter(Boolean).join(' · ');
  }
  if (el.textContent !== t) el.textContent = t;
}
function bigMapWorld(clientX, clientY) {
  const r = bigCv.getBoundingClientRect();
  return screenToWorld(clientX - r.left, clientY - r.top);
}
function setBigMap(on) {
  if (on === bigMap.open) return;
  if (on) bigMap.wasPaused = paused && !menuOpen; // a pause the player chose stays on when the map closes
  bigMap.open = on; paused = on || menuOpen || bigMap.wasPaused; ui.paused.classList.toggle('hidden', !paused);
  bigMap.keys.clear();
  if (!on) bakeQueue.clear(); // tiles still queued for the closed map would otherwise bake (up to ~20 ms each) while driving; the minimap re-queues its own
  if (on) {
    setMenu(false); paused = true; bigMap.cx = R.x; bigMap.cz = R.z;
    bigMap.scale = bigMap.target = bigMap.scale || 0.35;
    // the region overview first, synchronously, so zooming out is never empty
    const mb = world.mapBounds(), span = TILE / LV[7];
    for (let tx = Math.floor(mb.x0 / span); tx <= Math.floor(mb.x1 / span); tx++) for (let tz = Math.floor(mb.z0 / span); tz <= Math.floor(mb.z1 / span); tz++) {
      if (tiles.has(tKey(7, tx, tz))) continue;
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const k6 = tKey(6, 2 * tx + a, 2 * tz + b); if (!tiles.has(k6)) { tiles.set(k6, bakeTile(6, 2 * tx + a, 2 * tz + b)); bakeQueue.delete(k6); } }
      tiles.set(tKey(7, tx, tz), composeTile(tx, tz));
    }
    bigMap.dirty = true;
  }
  $('bigmap').classList.toggle('hidden', !on);
  applyChrome();
  if (on) { drawBigMap(); pumpBakes(120); drawBigMap(); } // the tiles in view, at once (cached ones cost nothing)
}
// a free destination goes on the nearest drivable street (or the boulevard's lanes), so arriving within 22 m can happen
function snapToStreet(x, z) {
  const sp = world.nearestStreetPoint(x, z), q = roadQuery(x, z, _mqT);
  const rp = q.d !== Infinity ? roadPoint(q.s, clamp(q.lat, -K.LANE2, K.LANE2)) : null;
  const ds = sp ? Math.hypot(sp.x - x, sp.z - z) : Infinity, dr = rp ? Math.hypot(rp.x - x, rp.z - z) : Infinity;
  return dr < ds ? rp : sp || { x, z };
}
function goToLandmark(L) { // stop in the outer lane in front of it
  const p = roadPoint(L.s, L.side * K.LANE2);
  setWaypoint(p.x, p.z, LANDMARK_NAME[L.id]);
}
function setWaypoint(x, z, label) {
  waypoint = x === null ? null : { x, z, label: label || null };
  FXs.setDest(waypoint ? x : null, z, { x: R.x, z: R.z });
  beacon.visible = !!waypoint;
  if (waypoint) { beacon.position.set(x, groundAt(x, z), z); toast(label ? 'Destination · ' + label : 'Destination set'); }
  $('wp').hidden = !waypoint;
  bigMap.dirty = true; drawBigMap();
}
bigCv.addEventListener('pointerdown', (e) => {
  bigMap.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (bigMap.ptrs.size === 2) { const [a, b] = [...bigMap.ptrs.values()]; bigMap.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: bigMap.target }; bigMap.drag = null; }
  else { bigMap.drag = { x: e.clientX, y: e.clientY, cx: bigMap.cx, cz: bigMap.cz }; bigMap.moved = 0; }
  try { bigCv.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
});
bigCv.addEventListener('pointermove', (e) => {
  const r = bigCv.getBoundingClientRect();
  if (bigMap.ptrs.has(e.pointerId)) bigMap.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (bigMap.pinch && bigMap.ptrs.size === 2) {
    const [a, b] = [...bigMap.ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    mapZoom(bigMap.pinch.s * d / Math.max(10, bigMap.pinch.d), (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
    return;
  }
  if (!bigMap.drag) { bigMap.hover = [e.clientX - r.left, e.clientY - r.top]; updateBmInfo(); return; }
  const dx = e.clientX - bigMap.drag.x, dy = e.clientY - bigMap.drag.y; bigMap.moved = Math.max(bigMap.moved, Math.hypot(dx, dy));
  bigMap.cx = bigMap.drag.cx + dx / bigMap.scale; bigMap.cz = bigMap.drag.cz + dy / bigMap.scale; bigMap.target = bigMap.scale; clampView(); bigMap.dirty = true;
});
const endBmPtr = (e) => {
  bigMap.ptrs.delete(e.pointerId);
  if (bigMap.pinch) { if (bigMap.ptrs.size < 2) bigMap.pinch = null; bigMap.drag = null; return; }
  if (e.type === 'pointerup' && bigMap.drag && bigMap.moved < 6) { // a click, not a drag: snap to the nearest landmark if one is close, else drop a pin
    const p = bigMapWorld(e.clientX, e.clientY);
    let L = null, bd = 14;
    for (const l of world.landmarks()) { const d = Math.hypot(l.x - p.x, l.z - p.z) * bigMap.scale; if (d < bd) { bd = d; L = l; } }
    if (L) goToLandmark(L); else { const q = snapToStreet(p.x, p.z); setWaypoint(q.x, q.z); }
  }
  bigMap.drag = null;
};
bigCv.addEventListener('pointerup', endBmPtr); bigCv.addEventListener('pointercancel', endBmPtr);
bigCv.addEventListener('pointerleave', () => { bigMap.hover = null; });
bigCv.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = bigCv.getBoundingClientRect(), dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1); // Firefox scrolls in lines
  mapZoom(bigMap.target * Math.exp(-clamp(dy, -300, 300) * 0.0015), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
function setLegend(on) { bigMap.legend = on; bigMap.dirty = true; const b = document.querySelector('#bigmap [data-bm=legend]'); if (b) b.classList.toggle('on', on); }
for (const b of document.querySelectorAll('#bigmap [data-bm]')) b.addEventListener('click', () => {
  const a = b.dataset.bm;
  if (a === 'close') setBigMap(false);
  else if (a === 'clear') setWaypoint(null);
  else if (a === 'in') mapZoom(bigMap.target * 1.6);
  else if (a === 'out') mapZoom(bigMap.target / 1.6);
  else if (a === 'me') { bigMap.cx = R.x; bigMap.cz = R.z; bigMap.dirty = true; }
  else if (a === 'fit') mapFit();
  else if (a === 'legend') setLegend(!bigMap.legend);
  else if (a === 'next') { // the next landmark ahead of the car; past the last one, back to the first
    const all = world.landmarks().slice().sort((p, q) => p.s - q.s), L = all.find((l) => l.s > car.s + 60) || all[0];
    if (L) { goToLandmark(L); bigMap.cx = L.x; bigMap.cz = L.z; bigMap.dirty = true; }
  }
});
function bigMapKey(e, down) { // keys while the city map is open (the game is paused)
  const c = e.code;
  if (c === 'ShiftLeft' || c === 'ShiftRight') { down ? bigMap.keys.add('Shift') : bigMap.keys.delete('Shift'); return true; }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS', 'Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract'].includes(c)) {
    if (down) { bigMap.keys.add(c); if (!e.repeat && (c === 'Equal' || c === 'NumpadAdd')) mapZoom(bigMap.target * 1.25); if (!e.repeat && (c === 'Minus' || c === 'NumpadSubtract')) mapZoom(bigMap.target / 1.25); }
    else bigMap.keys.delete(c);
    e.preventDefault(); return true;
  }
  if (!down || e.repeat) return true;
  if (c === 'KeyB' || c === 'Escape' || c === 'KeyM') setBigMap(false);
  else if (c === 'Digit0' || c === 'Numpad0') mapFit();
  else if (c === 'KeyC' || c === 'Space') { bigMap.cx = R.x; bigMap.cz = R.z; bigMap.dirty = true; e.preventDefault(); }
  else if (c === 'KeyL') setLegend(!bigMap.legend);
  return true;
}
addEventListener('resize', () => { bigMap.dirty = true; drawBigMap(); });
mapCv.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); cycleMapRange(); });

// the destination beacon: a tall column of light you can see over the rooftops
const beacon = (() => {
  const grp = new THREE.Group();
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xffa21a, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const col = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.4, 420, 20, 1, true).translate(0, 210, 0), beamMat);
  const ring = new THREE.Mesh(new THREE.RingGeometry(3.2, 4.2, 40).rotateX(-Math.PI / 2).translate(0, 0.15, 0), new THREE.MeshBasicMaterial({ color: 0xffc04a, transparent: true, opacity: 0.8, depthWrite: false }));
  grp.add(col, ring); grp.visible = false; scene.add(grp);
  return grp;
})();
let wpRot = 0;
function updateWaypoint() {
  if (!waypoint) return;
  const dx = waypoint.x - R.x, dz = waypoint.z - R.z, d = Math.hypot(dx, dz);
  beacon.position.y = groundAt(waypoint.x, waypoint.z);
  beacon.children[1].scale.setScalar(1 + 0.15 * Math.sin(simT * 4));
  const rel = wrapAngle(Math.atan2(dx, dz) - R.h);
  wpRot += wrapAngle(-rel - wpRot); // unwrapped, so the CSS transition never spins the long way round through ±180°
  const tf = `rotate(${(wpRot * 180 / Math.PI).toFixed(1)}deg)`, el = $('wpArrow'), dEl = $('wpDist'), txt = (waypoint.label ? waypoint.label + ' · ' : '') + fmtDist(d);
  if (el.style.transform !== tf) el.style.transform = tf;
  if (dEl.textContent !== txt) dEl.textContent = txt;
  if (d < 22) { bigMessage(waypoint.label || 'Arrived'); setWaypoint(null); }
}

// ---------------------------------------------------------------------------
// UI, settings, input
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const ui = { hud: $('hud'), buttons: $('buttons'), help: $('help'), title: $('title'), spd: $('spd'), dist: $('dist'), mode: $('mode'), paused: $('paused'),
  station: $('station'), region: $('regionName'), toast: $('toast'), coords: $('coords'), clock: $('clock'), seasonName: $('seasonName'), photobar: $('photobar'), mapWrap: $('mapwrap'), menuBtn: $('menuBtn'), place: $('place'), touchpad: $('touchpad') };
const LS_KEY = 'twolanes.settings.v3';
const settings = { look: 0, radio: true, sound: true, map: true, cam: 0, season: null, autoSeasons: false, car: 'rosso', paint: null, mapRange: 420 };
try { Object.assign(settings, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) { /* storage unavailable */ }
if (!MAP_RANGES.includes(settings.mapRange)) settings.mapRange = 420;
function saveSettings() { try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } }
let started = false, paused = false, uiHidden = false, ready = false, simT = 0;
let TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
document.body.classList.toggle('touch', TOUCH);
const btn = (a) => ui.buttons.querySelector(`[data-act="${a}"]`);
document.body.classList.add('region-' + REGION_ID);
ui.region.textContent = REGION_NAME[REGION_ID];
ui.station.textContent = STATION.name;
$('seedLabel').textContent = 'SEED ' + String(SEED).padStart(9, '0');
for (const b of document.querySelectorAll('.region')) b.classList.toggle('current', b.dataset.region === REGION_ID);
let toastTimer = 0;
function toast(msg) { ui.toast.textContent = msg; ui.toast.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => ui.toast.classList.add('hidden'), 1500); }
function setAuto(on) { autoDrive = on; btn('auto').classList.toggle('on', on); $('autoBtn').classList.toggle('on', on); }
function setCam(i) { camMode = ((i % CAM_MODES.length) + CAM_MODES.length) % CAM_MODES.length; cine.set = false; settings.cam = camMode; saveSettings(); btn('cam').querySelector('.v').textContent = CAM_MODES[camMode]; }
function setLook(i) { settings.look = ((i % LOOKS.length) + LOOKS.length) % LOOKS.length; saveSettings(); compU.look.value = settings.look; btn('look').querySelector('.v').textContent = LOOKS[settings.look]; }
function nextTime() { presetIdx = (presetIdx + 1) % PRESETS.length; timeTarget = PRESETS[presetIdx]; dayCycle = false; toast(PRESET_NAMES[presetIdx]); btn('time').querySelector('.v').textContent = PRESET_NAMES[presetIdx]; }
function setSound(on) { settings.sound = on; saveSettings(); audio.setOn(on); btn('sound').classList.toggle('on', on); }
function setRadio(on) { settings.radio = on; saveSettings(); radio.setOn(on); btn('radio').classList.toggle('on', on); if (on) flashStation(); }
let stationTimer = 0;
function flashStation() { ui.station.classList.add('show'); clearTimeout(stationTimer); stationTimer = setTimeout(() => ui.station.classList.remove('show'), 5000); }
function setMap(on) { settings.map = on; saveSettings(); btn('minimap').classList.toggle('on', on); applyChrome(); }
function setAutoSeasons(on) { autoSeasons = on; settings.autoSeasons = on; saveSettings(); seasonTimer = 0; toast(on ? 'seasons cycle on' : 'seasons cycle off'); }
function navigate(region, seed) {
  if (params.has('region') || params.has('seed') || params.has('go')) {
    const u = new URL(location.href);
    u.searchParams.set('region', region);
    if (seed) u.searchParams.set('seed', seed); else u.searchParams.delete('seed');
    u.searchParams.set('go', '1');
    location.href = u.toString();
    return;
  }
  try { sessionStorage.setItem('twolanes.go', '1'); } catch (e) { /* storage unavailable */ }
  location.hash = seed ? `${region}-${seed}` : region;
  location.reload();
}
const gotoRegion = (id) => navigate(id, 0);
const newRoad = () => navigate(REGION_ID, ((Math.random() * 1e9) | 0) >>> 0);
function toggleHelp() { ui.help.classList.toggle('hidden'); btn('help').classList.toggle('on', !ui.help.classList.contains('hidden')); }
function applyChrome() {
  const hide = uiHidden || photo.on || garageOpen || !started || bigMap.open;
  ui.hud.classList.toggle('hidden', hide); ui.buttons.classList.toggle('hidden', hide || !menuOpen); ui.menuBtn.classList.toggle('hidden', hide || menuOpen);
  ui.mapWrap.classList.toggle('hidden', hide || !settings.map); ui.photobar.classList.toggle('hidden', !photo.on);
  ui.touchpad.classList.toggle('hidden', hide || !TOUCH || menuOpen);
  if (hide) ui.help.classList.add('hidden');
}
function toggleUI() { uiHidden = !uiHidden; applyChrome(); }
function togglePause() { if (photo.on) return; paused = !paused; ui.paused.classList.toggle('hidden', !paused); }
let menuOpen = false;
function setMenu(on) {
  menuOpen = on; paused = on; ui.paused.classList.toggle('hidden', !on);
  if (!on) ui.help.classList.add('hidden');
  applyChrome();
}
function setPhoto(on) { photo.on = on; if (on) { photo.yaw = R.h + Math.PI + 0.7; photo.pitch = 0.18; photo.dist = 9; } applyChrome(); }
// ---- the garage: pick a car and paint while the car turns slowly in the world
let garageOpen = false;
function setGarage(on) {
  garageOpen = on;
  $('garage').classList.toggle('hidden', !on);
  if (on) { photo.yaw = R.h + Math.PI * 0.8; showCarInfo(); }
  applyChrome();
}
function showCarInfo() {
  const c = carSpec;
  $('gName').textContent = c.name; $('gClass').textContent = c.klass;
  const top = Math.round(c.vmax * 2.237), zero = (26.8 / c.acc).toFixed(1), g = (c.grip / 9.81).toFixed(2);
  $('gTop').textContent = top + ' mph'; $('gAcc').textContent = zero + ' s'; $('gGrip').textContent = g + ' g';
  $('gTopBar').style.width = Math.min(100, (top / 185) * 100) + '%';
  $('gAccBar').style.width = Math.min(100, (c.acc / 13) * 100) + '%';
  $('gGripBar').style.width = Math.min(100, (c.grip / 13.5) * 100) + '%';
  $('gCredit').textContent = c.credit || 'Original design';
  for (const b of $('gList').children) b.classList.toggle('on', b.dataset.id === c.id);
  for (const b of $('gPaint').children) b.classList.toggle('on', +b.dataset.hex === VM.paint.color.getHex());
}
function buildGarage() {
  const list = $('gList'), sw = $('gPaint');
  CARS.forEach((c, i) => {
    const b = document.createElement('button'); b.dataset.id = c.id;
    b.innerHTML = `<span class="n">${String(i + 1).padStart(2, '0')}</span><b>${c.name}</b><span class="k">${c.klass}</span>`;
    b.addEventListener('click', (e) => { e.stopPropagation(); settings.car = c.id; settings.paint = null; saveSettings(); chooseCar(c.id).then(showCarInfo); showCarInfo(); });
    list.appendChild(b);
  });
  for (const hex of PAINT_SWATCHES) {
    const b = document.createElement('button'); b.dataset.hex = hex; b.style.setProperty('--c', '#' + hex.toString(16).padStart(6, '0'));
    b.addEventListener('click', (e) => { e.stopPropagation(); VM.paint.color.setHex(hex); settings.paint = hex; saveSettings(); showCarInfo(); });
    sw.appendChild(b);
  }
  $('gDrive').addEventListener('click', (e) => { e.stopPropagation(); setGarage(false); });
  $('garage').addEventListener('pointerdown', (e) => e.stopPropagation());
}
function cycleHeadlights() { headlights = headlights === 'auto' ? 'on' : headlights === 'on' ? 'off' : 'auto'; toast('headlights · ' + headlights); }

ui.buttons.addEventListener('click', (e) => {
  const a = e.target.closest('button')?.dataset.act;
  if (!a) return;
  e.stopPropagation();
  ({ chase: () => { setMenu(false); setChase(!chase.on); }, resume: () => setMenu(false), auto: () => setAuto(!autoDrive), cam: () => setCam(camMode + 1), time: nextTime, look: () => setLook(settings.look + 1), season: () => setSeason(seasonIdx + 1),
     photo: () => { setMenu(false); setPhoto(true); }, radio: () => setRadio(!radio.on), sound: () => setSound(!audio.on), map: () => { setMenu(false); setBigMap(true); }, minimap: () => setMap(!settings.map),
     reset: () => { setMenu(false); toast(returnToRoad()); }, garage: () => { setMenu(false); setGarage(true); }, region: () => gotoRegion(nextRegion()), new: newRoad, help: toggleHelp, weather: () => setWeatherMode(weatherMode + 1) })[a]();
  e.target.blur();
});
ui.buttons.addEventListener('pointerdown', (e) => e.stopPropagation());
ui.menuBtn.addEventListener('click', (e) => { e.stopPropagation(); setMenu(true); });
ui.menuBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
ui.photobar.addEventListener('pointerdown', (e) => e.stopPropagation());
ui.photobar.addEventListener('click', (e) => {
  const a = e.target.closest('button')?.dataset.act;
  if (a === 'shoot') photo.save = true; else if (a === 'exit') setPhoto(false); else if (a === 'look') setLook(settings.look + 1); else if (a === 'time') nextTime(); else if (a === 'season') setSeason(seasonIdx + 1);
});
setAuto(true); setLook(settings.look); setCam(settings.cam);
if (Number.isInteger(settings.season) && settings.season >= 0 && settings.season < 4) seasonIdx = settings.season; // a stale or hand-edited save never breaks the weather table
autoSeasons = !!settings.autoSeasons;
btn('season').querySelector('.v').textContent = SEASONS[seasonIdx];
btn('time').querySelector('.v').textContent = PRESET_NAMES[presetIdx];
setWeatherMode(0, false);
seasonU.uSeason.value.set(seasonIdx === 0 ? 1 : 0, seasonIdx === 1 ? 1 : 0, seasonIdx === 2 ? 1 : 0, seasonIdx === 3 ? 1 : 0);
cover = WEATHER[seasonIdx].cover;
btn('sound').classList.toggle('on', settings.sound); btn('radio').classList.toggle('on', settings.radio); btn('minimap').classList.toggle('on', settings.map);
audio.on = settings.sound; radio.on = settings.radio; ui.station.classList.toggle('off', !settings.radio);

function wakeAudio() { audio.init(); if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume(); }
function start() { if (started || !ready) return; started = true; ui.title.classList.add('hidden'); clearInterval(postcardTimer); applyChrome(); wakeAudio(); if (radio.on) flashStation(); }
for (const b of document.querySelectorAll('.region')) b.addEventListener('click', (e) => { e.stopPropagation(); if (b.dataset.region === REGION_ID) start(); else gotoRegion(b.dataset.region); });
ui.title.addEventListener('click', start);
addEventListener('pointerdown', wakeAudio);

const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'hand' };
addEventListener('keydown', (e) => {
  wakeAudio();
  if (!started) { const d = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code); if (d >= 0) gotoRegion(REGION_ORDER[d]); else start(); return; }
  if (bigMap.open) { bigMapKey(e, true); return; }
  const k = KEYMAP[e.code];
  if (k && !photo.on) { input[k] = true; e.preventDefault(); if (k === 'hand' && autoDrive) setAuto(false); return; }
  if (e.repeat) return;
  if (garageOpen) { if (e.code === 'KeyV' || e.code === 'Escape' || e.code === 'Enter') setGarage(false); return; }
  if (menuOpen && e.code !== 'Escape' && e.code !== 'KeyM' && e.code !== 'KeyH') return;
  if (photo.on) {
    if (e.code === 'Enter' || e.code === 'Space') { photo.save = true; e.preventDefault(); }
    else if (e.code === 'KeyF' || e.code === 'Escape') setPhoto(false);
    else if (e.code === 'KeyX') setLook(settings.look + 1);
    else if (e.code === 'KeyT') nextTime();
    else if (e.code === 'KeyZ') setSeason(seasonIdx + 1);
    return;
  }
  switch (e.code) {
    case 'KeyR': toast(returnToRoad()); break;
    case 'KeyE': setAuto(!autoDrive); break;
    case 'KeyC': setCam(camMode + 1); toast('camera · ' + CAM_MODES[camMode]); break;
    case 'KeyT': nextTime(); break;
    case 'KeyY': dayCycle = !dayCycle; toast(dayCycle ? 'day cycle on' : 'day cycle off'); break;
    case 'KeyZ': if (e.shiftKey) setAutoSeasons(!autoSeasons); else setSeason(seasonIdx + 1); break;
    case 'KeyX': setLook(settings.look + 1); toast('look · ' + LOOKS[settings.look]); break;
    case 'KeyF': setPhoto(true); break;
    case 'KeyQ': setRadio(!radio.on); toast(radio.on ? STATION.name : 'radio off'); break;
    case 'KeyV': if (e.shiftKey) { setSound(!audio.on); toast(audio.on ? 'sound on' : 'muted'); } else setGarage(!garageOpen); break;
    case 'KeyM': setMenu(!menuOpen); break;
    case 'KeyB': if (e.shiftKey) setMap(!settings.map); else setBigMap(true); break;
    case 'KeyO': cycleMapRange(); break;
    case 'KeyL': cycleHeadlights(); break;
    case 'KeyK': setChase(!chase.on); break;
    case 'KeyJ': audio.horn(); break;
    case 'KeyH': toggleHelp(); break;
    case 'KeyU': toggleUI(); break;
    case 'KeyN': newRoad(); break;
    case 'KeyG': gotoRegion(nextRegion()); break;
    case 'KeyP': togglePause(); break;
    case 'KeyI': setWeatherMode(weatherMode + 1); break;
    case 'Escape': if (menuOpen) setMenu(false); break; // the menu lives on M; Esc only closes it
  }
});
addEventListener('keyup', (e) => { const k = KEYMAP[e.code]; if (k) input[k] = false; if (bigMap.open) bigMapKey(e, false); });
addEventListener('blur', () => { for (const k in input) input[k] = false; });
canvas.addEventListener('pointerdown', (e) => {
  if (!started) { start(); return; }
  if (e.pointerType === 'touch' && !TOUCH) { TOUCH = true; document.body.classList.add('touch'); applyChrome(); }
  look.dragging = true; look.pointer = e.pointerId; look.lastX = e.clientX; look.lastY = e.clientY;
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
});
canvas.addEventListener('pointermove', (e) => {
  if (!look.dragging || e.pointerId !== look.pointer) return;
  const dx = e.clientX - look.lastX, dy = e.clientY - look.lastY;
  if (photo.on) { photo.yaw -= dx * 0.008; photo.pitch = clamp(photo.pitch + dy * 0.005, -0.05, 1.3); }
  else { look.yaw = clamp(look.yaw - dx * 0.006, -Math.PI, Math.PI); look.pitch = clamp(look.pitch + dy * 0.004, -0.3, 0.8); }
  look.lastX = e.clientX; look.lastY = e.clientY; look.idle = 0;
});
const endPointer = (e) => { if (e.pointerId === look.pointer) { look.dragging = false; look.idle = 0; } };
canvas.addEventListener('pointerup', endPointer); canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', (e) => { if (photo.on) { photo.dist = clamp(photo.dist * (1 + e.deltaY * 0.001), 4, 60); e.preventDefault(); } }, { passive: false });

// ---- touch controls: an analog steering pad and pedal buttons, each tracking its own finger
{
  const pad = $('steerZone'), knob = $('steerKnob'), RANGE = 70;
  let sid = null, sx = 0;
  const setKnob = (dx) => { knob.style.transform = `translateX(${dx}px)`; };
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (sid !== null) return;
    sid = e.pointerId; sx = e.clientX;
    try { pad.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    pad.classList.add('active');
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId !== sid) return;
    const dx = clamp(e.clientX - sx, -RANGE, RANGE);
    const a = dx / RANGE;
    input.axis = -Math.sign(a) * Math.pow(Math.abs(a), 1.4); // finer control near the centre
    setKnob(dx);
  });
  const endSteer = (e) => { if (e.pointerId !== sid) return; sid = null; input.axis = 0; setKnob(0); pad.classList.remove('active'); };
  pad.addEventListener('pointerup', endSteer); pad.addEventListener('pointercancel', endSteer);
  const hold = (id, key) => {
    const el = $(id), ids = new Set();
    const on = (e) => { e.preventDefault(); e.stopPropagation(); ids.add(e.pointerId); try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } input[key] = true; el.classList.add('active'); if ((key === 'hand' || key === 'down') && autoDrive) setAuto(false); };
    const off = (e) => { ids.delete(e.pointerId); if (!ids.size) { input[key] = false; el.classList.remove('active'); } };
    el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off);
  };
  hold('gasBtn', 'up'); hold('brakeBtn', 'down'); hold('handBtn', 'hand');
  const tap = (id, fn) => $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
  tap('autoBtn', () => setAuto(!autoDrive));
  tap('resetBtn', () => { toast(returnToRoad()); });
  tap('chaseBtn', () => setChase(!chase.on));
  $('touchpad').addEventListener('contextmenu', (e) => e.preventDefault());
}
addEventListener('resize', resize);

let lastPlace = '', placeTimer = 0;
const BASE_LL = { ca: [34.0195, -118.4912], sf: [25.7907, -80.13], chi: [41.8781, -87.6298], ny: [40.7484, -73.9857] }[REGION_ID];
const PLACE = {
  ca: { downtown: 'Downtown LA', beach: 'LA beach cities', resid: 'Los Angeles', coast: 'Pacific coast' },
  sf: { downtown: 'Downtown Miami', deco: 'Art deco strip', resid: 'Miami', causeway: 'Causeway' },
  chi: { downtown: 'The Loop', resid: 'Chicago neighbourhoods', park: 'Grant Park' },
  ny: { downtown: 'Midtown Manhattan', resid: 'Brownstone blocks', park: 'Central Park', causeway: 'Over the river' },
}[REGION_ID];
const LANDMARK_NAME = {
  usbank: 'U.S. Bank Tower', disney: 'Walt Disney Concert Hall', capitol: 'Capitol Records Building', griffith: 'Griffith Observatory', theme: 'LAX Theme Building',
  hollywood: 'Hollywood Sign', pier: 'Santa Monica Pier', freedom: 'Freedom Tower', atlantis: 'The Atlantis', panorama: 'Panorama Tower', miamitower: 'Miami Tower',
  colony: 'Ocean Drive', lifeguard: 'South Beach', willis: 'Willis Tower', bean: 'Cloud Gate · Millennium Park', buckingham: 'Buckingham Fountain', hancock: '875 North Michigan',
  marina: 'Marina City', wrigley: 'Wrigley Building', navypier: 'Navy Pier', esb: 'Empire State Building', flatiron: 'Flatiron Building', timessq: 'Times Square',
  chrysler: 'Chrysler Building', wtc: 'One World Trade Center', liberty: 'Statue of Liberty',
};
const fmtCoord = (v, pos, neg) => Math.abs(v).toFixed(4) + '°' + (v >= 0 ? pos : neg);
function updateHud() {
  ui.spd.textContent = String(Math.round(Math.hypot(car.vx, car.vz) * 2.23694));
  ui.dist.textContent = (car.odo / 1609.34).toFixed(1) + ' mi';
  ui.mode.textContent = autoDrive ? 'Auto ' + Math.round(cruise * 2.23694) : input.hand ? 'Handbrake' : 'Manual';
  const lat = BASE_LL[0] + car.z / 111320, lon = BASE_LL[1] - car.x / (111320 * Math.cos(lat * Math.PI / 180));
  ui.coords.textContent = fmtCoord(lat, 'N', 'S') + '  ' + fmtCoord(lon, 'E', 'W');
  const mins = Math.floor(timeOfDay * 24 * 60);
  ui.clock.textContent = String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
  ui.seasonName.textContent = SEASONS[seasonIdx] + (rain > 0.3 ? ' · rain' : '');
  const near = world.landmarks().find((l) => Math.abs(l.s - car.s) < 140 && LANDMARK_NAME[l.id]);
  const place = near && car.d < 200 ? LANDMARK_NAME[near.id] : car.d > 60 ? districtLabelAt(car.x, car.z) : PLACE[world.districtAt(car.z)] || REGION_NAME[REGION_ID];
  if (place !== lastPlace) { lastPlace = place; ui.region.textContent = place; ui.place.classList.remove('hidden'); clearTimeout(placeTimer); placeTimer = setTimeout(() => ui.place.classList.add('hidden'), 4000); }
}

// ---------------------------------------------------------------------------
// Boot & main loop
// ---------------------------------------------------------------------------
chooseCar(settings.car || 'rosso', settings.paint);
buildGarage();
{
  world.ensureRoadIndex(400);
  const p = roadPoint(500, LANE);
  car.x = p.x; car.z = p.z; car.h = p.h; car.s = 500; car.lat = LANE; car.d = LANE; camYaw = p.h; car.y = groundAt(p.x, p.z);
  car.vx = Math.sin(p.h) * 16; car.vz = Math.cos(p.h) * 16;
  savePrev(); applyCarPose();
}
let last = performance.now(), bootFrames = 0, frameEma = 1 / 60, resTimer = 0, loadPct = 0;
const _hz = new THREE.Vector3();
// ---- features (GPS route, district cards)
const FXs = FX.createFeatures({ THREE, scene, world, REGION_ID, MOBILE, groundAt, toast: (m) => toast(m),
  chime() {
    if (!audio.ctx || !audio.on) return;
    const t = audio.ctx.currentTime;
    [784, 988, 1319].forEach((f, i) => { const o = audio.ctx.createOscillator(), g = audio.ctx.createGain(); o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * 0.09); g.gain.linearRampToValueAtTime(0.09, t + i * 0.09 + 0.02); g.gain.setTargetAtTime(0, t + i * 0.09 + 0.08, 0.08);
      o.connect(g); g.connect(audio.master); o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.6); });
  } });
const _fxSt = { x: 0, z: 0, y: 0, h: 0, simT: 0, started: false };
const _sd = new THREE.Vector3(), _sp = new THREE.Vector3();
const GFX_STATE = { mirror: true, shafts: true };
function renderFrame() {
  SURF.update(simT, camera, sun, hemi.color, sun.color, night);
  compU.time.value = simT % 1000; compU.near.value = camera.near; compU.far.value = camera.far;
  if (MIRROR) { // planar reflection, every other frame, only with open water in view
    if (mirrorSt.n++ % 20 === 0) mirrorSt.on = GFX_STATE.mirror && waterInView();
    const want = mirrorSt.on && (mirrorSt.frame++ & 1) === 0;
    if (want) {
      water.visible = false; const rv = rainMesh.visible; rainMesh.visible = false;
      MIRROR.U.uMirOn.value = MIRROR.render(renderer, scene, camera) ? 1 : 0;
      water.visible = true; rainMesh.visible = rv;
    } else if (!mirrorSt.on) MIRROR.U.uMirOn.value = 0;
  }
  // light shafts: sun on (or near) the screen, by day; stronger in fog and haze, gone in heavy rain
  if (GFX_STATE.shafts) {
    camera.getWorldDirection(_sd);
    const facing = _sd.dot(sunDir);
    _sp.copy(camera.position).addScaledVector(sunDir, 1000).project(camera);
    compU.sunUV.value.set(_sp.x * 0.5 + 0.5, _sp.y * 0.5 + 0.5);
    const k = sstep(0.05, 0.45, facing) * sstep(-0.02, 0.12, sunDir.y) * (1 - night) * (1 - rain * 0.8);
    compU.shaftK.value = k * (0.22 + fogBank.k * 0.5);
    compU.shaftCol.value.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity / 3);
  } else compU.shaftK.value = 0;
  renderer.setRenderTarget(rtHDR);
  renderer.render(scene, camera);
  stats.calls = renderer.info.render.calls; stats.tris = renderer.info.render.triangles;
  camera.getWorldDirection(_hz); _hz.y = 0;
  if (_hz.lengthSq() > 1e-6) { _hz.normalize().multiplyScalar(2000).add(camera.position); _hz.project(camera); compU.horizonY.value = clamp(_hz.y * 0.5 + 0.5, -1, 2); }
  if (AO && compU.aoOn.value > 0.5) AO.render(pass, depthTex, camera);
  compU.tBloom.value = renderBloom().texture;
  pass(compMat, null);
}
// per-effect switches for cost measurement (surfaces.js flags, plus the screen passes)
const GFX_EXTRA = {};
function GFX_SET(name, on) { if (SURF.set(name, on)) return true; const f = GFX_EXTRA[name]; if (f) { f(on); return true; } return false; }
const GFX_NAMES = () => [...Object.keys(SURF.FLAGS), ...Object.keys(GFX_EXTRA)];
GFX_EXTRA.ao = (on) => { compU.aoOn.value = on && AO ? 1 : 0; };
GFX_EXTRA.bloom = (on) => { compU.bloom.value = on ? 0.45 : 0; };
GFX_EXTRA.shadows = (on) => { sun.castShadow = on; };
GFX_EXTRA.softShadows = (on) => { sun.shadow.radius = on && PCSS ? 3 : 1; };
GFX_EXTRA.mirror = (on) => { GFX_STATE.mirror = on; mirrorSt.n = 0; };
GFX_EXTRA.shafts = (on) => { GFX_STATE.shafts = on; };
GFX_EXTRA.flames = (on) => { flame.t = on ? 1e9 : 0; }; // on = hold the flames lit (for screenshots and cost)
GFX_EXTRA.acesFull = (on) => { compU.acesFull.value = on ? 1 : 0; };
// Loading screen: rotating tips while the world builds, then three postcards shot in the real world.
const TIPS = ['Press K to start a police chase.', 'V opens the garage: ten cars to choose from.', 'R puts you back on the road.', 'Shift+Z lets the seasons cycle on their own.',
  'F opens photo mode.', 'Space is the handbrake. Slide it.', 'Side streets are open: turn off the main road and explore.', 'T changes the time of day.',
  'M opens the menu. B opens the city map: click anywhere to set a destination.', 'G switches city: Los Angeles, Miami, Chicago, New York.', 'Landmarks are named as you pass them.', 'O changes the minimap range. In the city map, 0 shows the whole city.'];
let tipIdx = Math.floor(Math.random() * TIPS.length);
const showTip = () => { const el = $('tip'); el.style.opacity = 0; setTimeout(() => { el.textContent = TIPS[tipIdx++ % TIPS.length]; el.style.opacity = 0.85; }, 400); };
showTip();
const tipTimer = setInterval(showTip, 3600);
function capturePostcards() {
  const keep = { t: timeOfDay, tt: timeTarget };
  const figs = document.querySelectorAll('#title .pc');
  const clock = (t) => { const m = Math.floor(t * 1440); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  const shots = [
    { s: car.s + 8.5, lat: -2.6, up: 0.9, look: -8.5, t: PRESETS[2], aim: 0.55 }, // hero shot of the car, golden hour
    { s: car.s + 40, lat: 0, up: 46, look: 190, t: PRESETS[1], aim: 0 },          // over the road, midday
    { s: car.s + 150, lat: 4.4, up: 1.6, look: 70, t: PRESETS[3], aim: 3.0 },    // the street at sunset
  ];
  shots.forEach((sh, i) => {
    timeOfDay = timeTarget = sh.t; updateSky(0); updateEnv(true);
    const p = roadPoint(sh.s, sh.lat), q = roadPoint(sh.s + sh.look, sh.look < 0 ? LANE : 0);
    camera.position.set(p.x, Math.max(groundAt(p.x, p.z), WATER) + sh.up, p.z);
    camera.lookAt(q.x, q.y + sh.aim, q.z);
    camera.fov = sh.up > 10 ? 55 : 46; camera.updateProjectionMatrix();
    updateStreetLights();
    renderFrame();
    const cv = figs[i].querySelector('canvas'), g = cv.getContext('2d');
    const W = canvas.width, H = canvas.height, ar = cv.width / cv.height;
    let sw = W, shh = W / ar; if (shh > H) { shh = H; sw = H * ar; }
    g.drawImage(canvas, (W - sw) / 2, (H - shh) / 2, sw, shh, 0, 0, cv.width, cv.height);
    figs[i].querySelector('figcaption').textContent = `${PLACE[world.districtAt(p.z)] || ''} · ${clock(sh.t)}`;
  });
  timeOfDay = keep.t; timeTarget = keep.tt; updateSky(0); updateEnv(true); camInit = false;
  document.body.classList.add('shots');
  let front = 0;
  postcardTimer = setInterval(() => { figs.forEach((f, k) => f.classList.toggle('front', k === front)); front = (front + 1) % figs.length; }, 3200);
}
let postcardTimer = 0;
const stats = { frames: 0 };
function frame(now) {
  const rawDt = (now - last) / 1000;
  if (chase.slowmo > 0) chase.slowmo -= rawDt;
  const dt = Math.min(0.1, rawDt) * (chase.slowmo > 0 ? 0.3 : 1);
  last = now; stats.frames++;
  if (!ready) {
    const left = streamWorld(30, 6);
    const pct = Math.max(loadPct, Math.min(99, Math.round(100 * (1 - left / (Math.PI * QUALITY.view * QUALITY.view + 12)))));
    loadPct = pct; $('loadfill').style.width = pct + '%'; $('loadpct').textContent = pct + '%';
    bootFrames++;
    if ((left === 0 && heroReady && bootFrames > 10) || bootFrames > 2400) {
      ready = true; document.body.classList.add('ready'); $('start').textContent = 'Choose where to drive';
      clearInterval(tipTimer);
      if (!AUTOGO) capturePostcards();
      updateEnv(true);
      if (AUTOGO) start();
    }
  } else {
    streamWorld(4, 2);
    frameEma = lerp(frameEma, rawDt, 0.05); resTimer += rawDt;
    if (started && DYNRES && resTimer > 3) {
      resTimer = 0;
      if (frameEma > 1 / 36 && prScale > 0.55) { prScale = Math.max(0.55, prScale - 0.12); resize(); }
      else if (frameEma < 1 / 58 && prScale < 1) { prScale = Math.min(1, prScale + 0.08); resize(); }
    }
  }
  const frozen = paused || photo.on || garageOpen;
  if (!paused) {
    simT += dt;
    seasonU.uTime.value = simT;
    if (dayCycle) timeTarget = (timeTarget + dt / 720) % 1;
    let dT = timeTarget - timeOfDay; if (dT < -0.5) dT += 1; if (dT > 0.5) dT -= 1;
    timeOfDay = (timeOfDay + dT * Math.min(1, dt * (dayCycle ? 10 : 1.4)) + 1) % 1;
    if (autoSeasons) { seasonTimer += dt; if (seasonTimer > 90) { seasonTimer = 0; setSeason(seasonIdx + 1); } }
    if (ready && !frozen) { gatherFootprints(); updateTraffic(dt); updateGridCars(dt); updateChase(dt); stepPhysics(dt); updatePeds(dt); }
  }
  applyCarPose();
  renderNpcs(alpha, frozen ? 0 : dt);
  updateSky(paused ? 0 : dt);
  updateCamera(paused ? 0 : Math.min(dt, 0.05));
  updateStreetLights();
  if (ready) updateSignals();
  audio.update(frozen ? 0 : car.v, frozen ? 0 : throttle, car.d > ROAD_EDGE + 0.3);
  updateFlames(frozen ? 0 : dt, frozen ? 0 : Math.abs(car.v));
  if (ready) { _fxSt.x = R.x; _fxSt.z = R.z; _fxSt.y = R.y; _fxSt.h = R.h; _fxSt.simT = simT; _fxSt.started = started && !frozen; FXs.update(frozen ? 0 : dt, _fxSt); }
  stats.fps = 1 / Math.max(1e-3, frameEma);
  if (started) {
    updateHud(); updateWaypoint();
    if (bigMap.open) updateBigMap(rawDt);
    else {
      mapIdle(); updateMapStreet(dt);
      mapTimer -= dt; if (settings.map && mapTimer <= 0 && !photo.on && !uiHidden) { mapTimer = 0.1; drawMap(); }
    }
  }
  if (!bigMap.open || !started) renderFrame(); // the city map covers the whole screen
  if (photo.save) {
    photo.save = false;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png'); a.download = `two-lanes-${REGION_ID}-${SEED}-${Date.now()}.png`; a.click();
    toast('photo saved');
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Hooks for the automated tests (tests/smoke.cjs)
window.__game = {
  gfx: (name, on) => GFX_SET(name, on), gfxList: () => GFX_NAMES(),
  bench: (n = 6) => { // render n frames back to back, GPU-synced: ms per frame (camera and world frozen)
    const gl = renderer.getContext(), px = new Uint8Array(4); renderFrame(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = performance.now(); for (let i = 0; i < n; i++) { renderFrame(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return (performance.now() - t0) / n;
  },
  setBigMap, bigMap, mapZoom: (s, ax, ay, instant) => mapZoom(s, ax, ay, instant), mapPan: (dx, dz) => { bigMap.cx += dx; bigMap.cz += dz; clampView(); bigMap.dirty = true; }, mapView, mapFit: () => mapFit(),
  footHot: () => { let best = null, n = 0; for (const [k, f] of footCache) if (f.length > n) { n = f.length; best = { x: f[0], z: f[1], n: f.length / 5 }; } return best; }, // a cached chunk with the most buildings
  mapStats: () => ({ tiles: tiles.size, queue: bakeQueue.size, lastMs: mapStat.lastMs, bakeMs: mapStat.bakeMs, miniMs: mapStat.miniMs, scale: bigMap.scale, target: bigMap.target, labels: { ...mapStat.labels }, feet: footCache.size, bldg: [...tiles.values()].reduce((a, t) => a + (t.z <= 1 ? t.nb : 0), 0) }),
  drawBigMap, drawMap, cycleMapRange, bakeTile: (z, tx, tz) => bakeTile(z, tx, tz), settings, screenToWorld: (x, y) => screenToWorld(x, y), setWaypoint, goToLandmark, waypoint: () => waypoint, beacon, car, road, chunks, segments, traffic, gridCars, peds, stats, setAuto, SEED, REGION_ID, ROAD_EDGE, world,
  isReady: () => ready, start, returnToRoad, setGarage, CARS, chooseCar, photo, setChase, signalState, chaseState: () => chase, setSeason: (i) => setSeason(i, false), setWeather: (v) => { weatherOverride = v; },
  setTime: (t) => { timeOfDay = timeTarget = t; }, setCam, setLook, setPhoto, setMap,
  setWeatherMode: (i) => setWeatherMode(i, false), weather: () => ({ mode: WEATHER_MODES[weatherMode], storm: storm.k, flash: storm.flash, fog: fogBank.k, rain }),
  debug: { sunDir: () => sunDir.clone(), mirrorOn: () => MIRROR ? MIRROR.U.uMirOn.value : -1, renderer, rtHDR, MATS, compU, seasonU, photoCam: (yaw, pitch, dist) => { setPhoto(true); Object.assign(photo, { yaw, pitch, dist }); } }, // tests: a fixed photo camera (e.g. straight down to compare with the map)
  features: FXs, post: () => ({ ao: !!AO && compU.aoOn.value > 0.5, refl: compU.reflOn.value > 0.5, fxaa: compU.fxaa.value > 0.5, horizonY: compU.horizonY.value }),
  state: () => ({ pedsDown, pedsFallen: peds.list.filter((p) => p.fall).length, chase: chase.on, cops: chase.cops.length, copDist: chase.minD, peds: peds.body.count, traffic: traffic.length, gridCars: gridCars.length, car: carSpec.id, garage: garageOpen, heroReady, autoDrive, camMode, look: settings.look, photo: photo.on, map: settings.map, bigMap: bigMap.open, paused, started, prScale, cruise, steer: car.steer, axis: input.axis, season: seasonIdx, rain, worker: !!workerReady, fallback: !!fallbackGen, pending: pending.size, wetTime, simT, y: car.y, mapRange: settings.mapRange }),
};

// rigid-body test hooks
const boxView = (o, x, z, h) => ({ id: o.id || 0, kind: o.kind, x, z, h, cx: x + Math.sin(h) * o.oz, cz: z + Math.cos(h) * o.oz, hl: o.hl, hw: o.hw, oz: o.oz, vx: o.vx, vz: o.vz, w: o.w, mode: o.mode, v: o.v });
function playerView() { return { kind: 'player', hl: player.half.hl, hw: player.half.hw, oz: player.half.oz, vx: car.vx, vz: car.vz, w: car.yawRate, mode: 'ai', v: car.v }; }
Object.assign(window.__game, {
  bodies: () => [{ ...boxView(playerView(), car.x, car.z, car.h), pitch: car.bodyPitch, roll: car.bodyRoll }, ...allNpcs().map((o) => boxView(o, o.x, o.z, o.h))],
  renderBoxes: () => [boxView(playerView(), player.car.position.x, player.car.position.z, player.car.rotation.y),
    ...allNpcs().filter((o) => o.mesh.visible).map((o) => boxView(o, o.mesh.position.x, o.mesh.position.z, o.mesh.rotation.y))],
  spawnTestCar(kind, x, z, h, v = 0) {
    if (kind === 'cop') {
      const rig = copPool.find((r) => !chase.cops.some((c) => c.rig === r)); if (!rig) return null;
      const c = { rig, x, z, h, v, hit: 0, want: v, tx: x + Math.sin(h) * 100, tz: z + Math.cos(h) * 100, best: Infinity, stuckT: 0 };
      initBody(c, 'cop', rig.mesh, 1800); c.vx = Math.sin(h) * v; c.vz = Math.cos(h) * v; chase.cops.push(c); rig.mesh.visible = true;
      return c.id;
    }
    if (kind === 'grid') {
      if (!gridPool.length) return null;
      const leg = { x0: x, z0: z, dx: Math.sin(h), dz: Math.cos(h), x1: x + Math.sin(h) * 1e4, z1: z + Math.cos(h) * 1e4, len: 1e4, art: false, lanes: [0], v0: Math.max(v, 1) };
      const c = spawnGridCar(x, z, leg, v, 0); c.want = c.v0 = v; c.next = leg;
      return c.id;
    }
    if (!trafficPool.length) return null;
    roadQuery(x, z, _tq);
    const lane = Math.cos(h - Math.atan2(_tq.dx, _tq.dz)) >= 0 ? 1 : -1;
    const t = spawnTraffic(_tq.s, _tq.lat, lane, v);
    t.v0 = Math.max(v, 0.01); t.want = v; t.test = true;
    return t.id;
  },
  clearNpcs() { while (traffic.length) despawnNpc(traffic, trafficPool, 0); while (gridCars.length) despawnNpc(gridCars, gridPool, 0); },
  setPlayer(o) { placeCar(o.x ?? car.x, o.z ?? car.z, o.h ?? car.h, 0); car.vx = o.vx ?? 0; car.vz = o.vz ?? 0; savePrev(); },
  teleport(x, z, h = 0) { world.ensureRoadZ(z + 400); placeCar(x, z, h, 0); },
  // the game's own footprint → box mapping (h = +rot, hl = halfZ, hw = halfX) against a car box; for the T1 check
  footContact(box, f) {
    const A = { ...box }; boxOf(A);
    const s = Math.sin(f[2]), c = Math.cos(f[2]);
    const S = { cx: f[0], cz: f[1], fx: s, fz: c, rx: c, rz: -s, hl: f[4], hw: f[3] };
    const out = {}; return obbContact(A, S, out) ? out.pen : 0;
  },
  player: () => player, playerHalf: () => ({ ...player.half }),
  npcMeshes: () => [...trafficPool, ...gridPool, ...copPool.map((c) => c.mesh), ...allNpcs().map((o) => o.mesh)], mapTheme: MAP_THEME, physStats: () => ({ physMs: stats.physMs, hitJ }),
});
