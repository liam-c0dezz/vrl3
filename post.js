// post.js — the graphics layer on top of game.js's HDR pipeline (owned by B4).
// - patchAtmosphere(THREE): exponential-ish height fog with sun inscatter + aerial perspective (ShaderChunk patch,
//   must run before any material compiles). Uses only the standard fog uniforms, so every material gets it.
// - createAO(...): half-resolution depth-only SSAO (8 taps, normals from depth, interleaved noise, depth-aware blur).
// - compositeFrag(opts): the final composite: FXAA, AO, wet-road streak reflections, bloom, ACES, looks, regional grade.
// - wetRoad(mat, U, kind): wet asphalt + puddles + ripples on road materials; writes the reflection mask to alpha.
// - gradeFor(region, night, rain, out): lift/gamma/gain + split tone per region.

export function patchAtmosphere(THREE) {
  const C = THREE.ShaderChunk;
  if (C.__twoLanesFog) return;
  C.__twoLanesFog = true;
  C.lights_pars_begin = '#define FOG_HAS_LIGHTS\n' + C.lights_pars_begin;
  C.fog_pars_vertex = '#ifdef USE_FOG\n\tvarying float vFogDepth;\n\tvarying vec3 vFogW;\n#endif';
  // vFogW: the fragment's offset from the camera in world space (R^T * view-space position)
  C.fog_vertex = '#ifdef USE_FOG\n\tvFogDepth = - mvPosition.z;\n\tvFogW = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;\n#endif';
  C.fog_pars_fragment = `#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogW;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`;
  C.fog_fragment = `#ifdef USE_FOG
	{
	float fogDist = length( vFogW );
	#ifdef FOG_EXP2
		float fogLin = 1.0 - exp( - fogDensity * fogDensity * fogDist * fogDist );
	#else
		float fogLin = smoothstep( fogNear, fogFar, fogDist );
		float fogLen = max( fogFar - fogNear, 1.0 );
		// aerial perspective: a thin exponential haze that starts right at the camera
		float fogHaze = 1.0 - exp( - fogDist * 1.2 / ( fogNear + fogLen ) );
		fogLin = max( fogLin, fogHaze * 0.28 );
	#endif
	// height: rays that climb (tower tops, hills) cross thinner air; rays down into a valley cross more
	float fogH = clamp( exp( - vFogW.y * 0.5 * 0.0065 ), 0.45, 1.35 );
	float fogFactor = clamp( fogLin * fogH, 0.0, 1.0 );
	vec3 fogC = fogColor;
	#if defined( FOG_HAS_LIGHTS ) && NUM_DIR_LIGHTS > 0
		vec3 fogSunW = ( vec4( directionalLights[ 0 ].direction, 0.0 ) * viewMatrix ).xyz;
		float fogMu = max( dot( vFogW / max( fogDist, 1e-3 ), fogSunW ), 0.0 );
		fogC += directionalLights[ 0 ].color * ( pow( fogMu, 6.0 ) * 0.07 + pow( fogMu, 48.0 ) * 0.16 );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogC, fogFactor );
	}
#endif`;
}

// ---- SSAO at half resolution ----------------------------------------------------------------
export function createAO(THREE, fsMat) {
  const mk = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const rtA = mk(), rtB = mk();
  const U = { tDepth: { value: null }, near: { value: 0.3 }, far: { value: 9000 }, tanXY: { value: new THREE.Vector2(1, 1) }, res: { value: new THREE.Vector2(1, 1) }, radius: { value: 1.4 }, power: { value: 1.1 } };
  const aoMat = fsMat(U, `
    uniform sampler2D tDepth; uniform float near, far, radius, power; uniform vec2 tanXY, res; varying vec2 vUv;
    float lin(vec2 uv){ float z = texture2D(tDepth, uv).x * 2.0 - 1.0; return 2.0 * near * far / (far + near - z * (far - near)); }
    vec3 vpos(vec2 uv){ float z = lin(uv); return vec3((uv * 2.0 - 1.0) * tanXY * z, -z); }
    void main(){
      float z = lin(vUv);
      if (z > 180.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
      vec2 px = 2.0 / res; // one half-res texel
      vec3 P = vec3((vUv * 2.0 - 1.0) * tanXY * z, -z);
      vec3 pr = vpos(vUv + vec2(px.x, 0.0)), pl = vpos(vUv - vec2(px.x, 0.0)), pu = vpos(vUv + vec2(0.0, px.y)), pd = vpos(vUv - vec2(0.0, px.y));
      vec3 dx = abs(pr.z - P.z) < abs(P.z - pl.z) ? pr - P : P - pl;
      vec3 dy = abs(pu.z - P.z) < abs(P.z - pd.z) ? pu - P : P - pd;
      vec3 N = normalize(cross(dx, dy));
      if (dot(N, P) > 0.0) N = -N;
      float rUV = min(radius / (z * 2.0 * tanXY.y), 0.12);
      float ang = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float occ = 0.0;
      // 8 samples over the full radius (corners, under cars) + 4 in a tight ring for contact gaps
      // (kerb joints, window reveals, where a wall meets the pavement)
      for (int i = 0; i < 12; i++) {
        float a = ang + float(i) * 2.3999632, r = i < 8 ? sqrt((float(i) + 0.5) / 8.0) : 0.12 + 0.05 * float(i - 8);
        vec2 o = vec2(cos(a), sin(a)) * r * rUV * vec2(res.y / res.x, 1.0);
        vec3 v = vpos(vUv + o) - P;
        float vv = dot(v, v);
        occ += max(0.0, dot(v, N) - 0.002 * z) / (vv + 0.04) * (1.0 - smoothstep(radius * radius, radius * radius * 4.0, vv));
      }
      float ao = clamp(1.0 - occ * radius * 0.13, 0.0, 1.0);
      gl_FragColor = vec4(pow(ao, power), z, 0.0, 1.0);
    }`);
  const BU = { tSrc: { value: null }, dir: { value: new THREE.Vector2() } };
  const blurMat = fsMat(BU, `
    uniform sampler2D tSrc; uniform vec2 dir; varying vec2 vUv;
    void main(){
      vec2 c = texture2D(tSrc, vUv).rg; float s = c.r, w = 1.0;
      for (int i = -2; i <= 2; i++) { if (i == 0) continue;
        vec2 t = texture2D(tSrc, vUv + dir * float(i)).rg;
        float k = exp(-abs(t.g - c.g) / (c.g * 0.04 + 0.05)) * (i == -2 || i == 2 ? 0.5 : 1.0);
        s += t.r * k; w += k; }
      gl_FragColor = vec4(s / w, c.g, 0.0, 1.0);
    }`);
  return {
    texture: rtA.texture,
    resize(w, h) { const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1); rtA.setSize(W, H); rtB.setSize(W, H); U.res.value.set(w, h); },
    render(pass, depthTex, camera) {
      U.tDepth.value = depthTex; U.near.value = camera.near; U.far.value = camera.far;
      const ty = Math.tan(camera.fov * Math.PI / 360); U.tanXY.value.set(ty * camera.aspect, ty);
      pass(aoMat, rtA);
      BU.tSrc.value = rtA.texture; BU.dir.value.set(1 / rtA.width, 0); pass(blurMat, rtB);
      BU.tSrc.value = rtB.texture; BU.dir.value.set(0, 1 / rtA.height); pass(blurMat, rtA);
    },
  };
}

// ---- composite ------------------------------------------------------------------------------
export const compositeUniforms = (THREE) => ({
  tAO: { value: null }, aoOn: { value: 0 }, aoStr: { value: 0.8 }, horizonY: { value: 0.5 }, reflOn: { value: 1 }, fxaa: { value: 1 },
  gLift: { value: new THREE.Vector3() }, gGamma: { value: new THREE.Vector3(1, 1, 1) }, gGain: { value: new THREE.Vector3(1, 1, 1) },
  gSplitS: { value: new THREE.Vector3(1, 1, 1) }, gSplitH: { value: new THREE.Vector3(1, 1, 1) },
  shaftK: { value: 0 }, sunUV: { value: new THREE.Vector2(0.5, 0.8) }, shaftCol: { value: new THREE.Vector3(1, 0.9, 0.7) }, acesFull: { value: 1 },
});
export function compositeFrag({ mobile }) {
  const TAPS = mobile ? 3 : 8;
  return `
  uniform sampler2D tColor, tDepth, tBloom, tAO; uniform vec2 res; uniform float near, far, time, look, pr, exposure, bloom, sat, contrast;
  uniform float aoOn, aoStr, horizonY, reflOn, fxaa, shaftK, acesFull; uniform vec2 sunUV; uniform vec3 shaftCol;
  uniform vec3 shadowTint, hiTint, ink, paper, gLift, gGamma, gGain, gSplitS, gSplitH; varying vec2 vUv;
  float lin(vec2 uv){ float z = texture2D(tDepth, uv).x * 2.0 - 1.0; return 2.0 * near * far / (far + near - z * (far - near)); }
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float bayer(vec2 p){ vec2 q = mod(floor(p), 4.0); int i = int(q.x + q.y * 4.0);
    float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return (m[i] + 0.5) / 16.0; }
  vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
  // full ACES fitted curve (Stephen Hill): sRGB -> ACEScg-ish input matrix, RRT+ODT rational fit, output matrix.
  // It rolls highlights off toward white with the film-like hue shift the one-curve fit lacks.
  vec3 rrtOdt(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
  vec3 acesFitted(vec3 c){
    const mat3 I = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
    const mat3 O = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
    return clamp(O * rrtOdt(I * c), 0.0, 1.0); }
  vec3 toSRGB(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }
  float tl(vec3 c){ float l = dot(c, vec3(0.299, 0.587, 0.114)); return l / (1.0 + l); }
  vec3 tc(vec2 uv){ return texture2D(tColor, uv).rgb; }
  void main(){
    vec2 px = 1.0 / res, q = vUv - 0.5;
    vec4 c0 = texture2D(tColor, vUv);
    vec3 c;
    if (look < 0.5) { // subtle lens chromatic aberration toward the edges
      vec2 o = q * dot(q, q) * 0.012;
      c = vec3(texture2D(tColor, vUv - o).r, c0.g, texture2D(tColor, vUv + o).b);
    } else c = c0.rgb;
    if (fxaa > 0.5) { // FXAA on a tonemapped luma, in HDR: catches shader and specular aliasing MSAA leaves
      float lNW = tl(tc(vUv + vec2(-px.x, px.y))), lNE = tl(tc(vUv + px)), lSW = tl(tc(vUv - px)), lSE = tl(tc(vUv + vec2(px.x, -px.y))), lM = tl(c0.rgb);
      float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
      if (lMax - lMin > max(0.04, lMax * 0.15)) {
        vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
        float red = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
        dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -6.0, 6.0) * px;
        vec3 a = 0.5 * (tc(vUv - dir * 0.1667) + tc(vUv + dir * 0.1667));
        vec3 b = a * 0.5 + 0.25 * (tc(vUv - dir * 0.5) + tc(vUv + dir * 0.5));
        float lb = tl(b);
        c = (lb < lMin || lb > lMax) ? a : b;
      }
    }
    float dP = lin(vUv);
    if (aoOn > 0.5) { // ambient occlusion: contact shadows under cars, in corners, along kerbs
      float ao = texture2D(tAO, vUv).r;
      c *= mix(1.0, ao, aoStr * (1.0 - smoothstep(90.0, 150.0, dP)));
    }
    float wet = clamp((1.0 - c0.a) * 2.0, 0.0, 1.0);
    if (reflOn > 0.5 && wet > 0.01 && vUv.y < horizonY) { // wet asphalt: a mirror tap + vertical streaks of lamps, neon and lights
      float span = horizonY - vUv.y, j = 0.5 + (hash(gl_FragCoord.xy) - 0.5) * 0.35;
      float fres = 0.12 + 0.5 * (1.0 - smoothstep(0.0, 0.3, span));
      // mirror about the horizon: the sky and far skyline (valid when the mirrored point is farther than this pixel)
      vec2 uvM = vec2(vUv.x, min(vUv.y + 2.0 * span, 0.998));
      vec3 mir = min(tc(uvM), vec3(8.0)) * step(dP, lin(uvM));
      // streaks from the bloom chain: smooth, bright-only, so few taps give clean light columns
      vec3 st = vec3(0.0);
      for (int k = 0; k < ${TAPS}; k++) {
        float t = (float(k) + j) / ${TAPS}.0;
        vec2 uv2 = vec2(vUv.x, vUv.y + t * min(0.28, span * 2.0));
        st += texture2D(tBloom, uv2).rgb * (1.0 - t * 0.7);
      }
      st *= 2.6 / ${TAPS}.0;
      c = c * (1.0 - wet * 0.25) + (mir * fres + st) * wet;
    }
    c += texture2D(tBloom, vUv).rgb * bloom;
    if (shaftK > 0.001) { // light shafts: march toward the sun, counting open sky (far depth) along the way
      vec2 dl = sunUV - vUv; float j = hash(gl_FragCoord.xy + time), s = 0.0;
      for (int k = 0; k < ${mobile ? 8 : 20}; k++) {
        vec2 uv = vUv + dl * ((float(k) + j) / ${mobile ? 8 : 20}.0) * 0.92;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) continue;
        s += step(0.99995, texture2D(tDepth, uv).x);
      }
      s /= ${mobile ? 8 : 20}.0;
      float fall = exp(-length(dl * vec2(res.x / res.y, 1.0)) * 2.4);
      c += shaftCol * s * fall * shaftK;
    }
    if (look > 0.5) { // ink outlines from depth discontinuities
      float d = dP, o = max(1.0, pr * 0.8);
      float lap = abs(lin(vUv - vec2(px.x * o, 0.0)) + lin(vUv + vec2(px.x * o, 0.0)) - 2.0 * d)
                + abs(lin(vUv + vec2(0.0, px.y * o)) + lin(vUv - vec2(0.0, px.y * o)) - 2.0 * d);
      float edge = smoothstep(0.025, 0.08, lap / d) * (1.0 - smoothstep(70.0, 260.0, d));
      c = mix(c, ink * 0.3, edge * 0.85);
    }
    c = acesFull > 0.5 ? acesFitted(c * exposure * 2.0) : aces(c * exposure); // x2.0 matches mid grey of the old fit
    c = toSRGB(c);
    if (look < 0.5) { // regional grade: lift / gamma / gain, then a split tone
      c = pow(max(c * gGain + gLift * (1.0 - c), 0.0), 1.0 / gGamma);
      float Lg = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c *= mix(gSplitS, gSplitH, smoothstep(0.15, 0.75, Lg));
    }
    float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(L), c, sat);
    c = (c - 0.5) * contrast + 0.5;
    c = mix(c, c * shadowTint * 2.2, (1.0 - smoothstep(0.0, 0.45, L)) * 0.22);
    c = mix(c, c * hiTint, smoothstep(0.5, 1.0, L) * 0.4);
    if (look > 0.5 && look < 1.5) c = floor(c * 7.0 + hash(gl_FragCoord.xy) * 0.6 + 0.2) / 7.0; // poster: few tones per channel
    if (look > 1.5) { // riso print
      c = floor(c * 5.0 + bayer(gl_FragCoord.xy / max(1.0, floor(pr)))) / 5.0;
      vec2 hp = mat2(0.7071, -0.7071, 0.7071, 0.7071) * gl_FragCoord.xy / (5.0 * pr);
      float L2 = dot(c, vec3(0.299, 0.587, 0.114)), r = sqrt(clamp(1.0 - L2, 0.0, 1.0)) * 0.55;
      float m = 1.0 - smoothstep(r - 0.08, r + 0.08, length(fract(hp) - 0.5));
      c = mix(c, c * toSRGB(ink) * 1.6, m * 0.45 * (1.0 - smoothstep(0.25, 0.7, L2)));
      c *= paper;
    }
    c += (hash(gl_FragCoord.xy + fract(time) * 97.0) - 0.5) * (look > 1.5 ? 0.09 : 0.03);
    c *= 1.0 - dot(q, q) * (look > 0.5 ? 0.55 : 0.42);
    gl_FragColor = vec4(c, 1.0);
  }`;
}

// ---- regional grade ---------------------------------------------------------------------------
// lift (added to shadows), gamma, gain, split tone (shadows / highlights multipliers). Day and night sets.
const G = {
  ca: { lift: [0.012, 0.006, 0.0], gamma: [1.02, 1.0, 0.97], gain: [1.03, 1.0, 0.95], ss: [0.98, 0.99, 1.04], sh: [1.04, 1.01, 0.95] }, // warm haze
  sf: { lift: [0.0, 0.012, 0.014], gamma: [1.0, 1.02, 1.02], gain: [1.03, 0.99, 1.0], ss: [0.94, 1.03, 1.05], sh: [1.05, 0.99, 1.0] }, // teal shadows, pink highlights
  chi: { lift: [0.0, 0.004, 0.014], gamma: [0.98, 1.0, 1.02], gain: [0.98, 1.0, 1.03], ss: [0.96, 1.0, 1.06], sh: [1.0, 1.0, 1.01] }, // cool steel
  ny: { lift: [0.008, 0.006, 0.002], gamma: [1.01, 1.0, 0.98], gain: [1.02, 1.0, 0.97], ss: [0.99, 1.0, 1.02], sh: [1.03, 1.01, 0.96] }, // golden neutral
  night: { lift: [0.0, 0.006, 0.02], gamma: [1.0, 1.0, 1.03], gain: [1.04, 1.0, 0.94], ss: [0.9, 0.98, 1.12], sh: [1.08, 1.0, 0.88] }, // blue shadows, sodium highlights
};
export function gradeFor(region, night, rain, U) {
  const a = G[region] || G.ca, b = G.night, k = night, dry = 1 - rain * 0.6;
  const mixv = (key, out, neutral) => { for (let i = 0; i < 3; i++) { const v = a[key][i] + (b[key][i] - a[key][i]) * k; out.setComponent(i, neutral + (v - neutral) * dry); } };
  mixv('lift', U.gLift.value, 0); mixv('gamma', U.gGamma.value, 1); mixv('gain', U.gGain.value, 1); mixv('ss', U.gSplitS.value, 1); mixv('sh', U.gSplitH.value, 1);
}

// ---- wet roads: puddles, darkening, ripples; alpha = 1 - 0.5 * reflectivity for the composite ----
export function wetRoad(mat, U, kind) {
  const prevOBC = mat.onBeforeCompile;
  const puddleK = kind === 'walk' ? 0.4 : kind === 'paint' ? 0.7 : 1.0;
  mat.onBeforeCompile = (sh, r) => {
    if (prevOBC) prevOBC(sh, r);
    sh.uniforms.uWet = U.uWet; sh.uniforms.uTime = U.uTime; sh.uniforms.uRain = U.uRain;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWetP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWetP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWetP; uniform float uWet, uTime, uRain;
        float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y); }
        float wPuddle = 0.0, wWet = 0.0;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (uWet > 0.001) {
          vec2 wp = vWetP.xz;
          float n = wNoise(wp * 0.11) * 0.65 + wNoise(wp * 0.37 + 7.3) * 0.35;
          wWet = smoothstep(0.0, 0.6, uWet);
          wPuddle = smoothstep(0.6 - uWet * 0.12, 0.68 - uWet * 0.1, n) * smoothstep(0.35, 0.9, uWet) * ${puddleK.toFixed(2)};
          roughnessFactor = mix(roughnessFactor, 0.34, wWet * 0.85);
          roughnessFactor = mix(roughnessFactor, 0.03, wPuddle);
          diffuseColor.rgb *= 1.0 - 0.32 * wWet - 0.25 * wPuddle;
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (wPuddle > 0.01 && uRain > 0.05) { // raindrop rings on the puddles
          vec2 wp = vWetP.xz * 1.7; vec2 cell = floor(wp), f = fract(wp) - 0.5;
          float ph = fract(uTime * 0.9 + wHash(cell) * 7.0), d = length(f - (vec2(wHash(cell + 3.1), wHash(cell + 5.7)) - 0.5) * 0.5);
          float ring = sin((d - ph * 0.5) * 60.0) * (1.0 - ph) * smoothstep(0.5 * ph + 0.08, 0.5 * ph, d);
          vec3 pw = vec3(f.x, 0.0, f.y) * ring * 0.18 * uRain * wPuddle;
          normal = normalize(normal + (viewMatrix * vec4(pw, 0.0)).xyz);
        }`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        gl_FragColor.a = 1.0 - 0.5 * clamp(wWet * 0.4 + wPuddle * 0.9, 0.0, 1.0);`);
  };
  mat.customProgramCacheKey = () => 'wet-' + kind;
  return mat;
}
