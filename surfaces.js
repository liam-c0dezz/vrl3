// surfaces.js — material-level upgrades, patched into three.js's built-in PBR shaders (no extra passes):
//   step 1  ground noise (albedo + roughness + micro bump), rock normal mapping on steep terrain, procedural
//           roughness maps that separate polished chrome from pitted rust
//   step 3  subsurface-style transmission on fabric (awnings), a Fresnel rim light on edges (car paint, facades)
//   step 4  animated caustics on surfaces just under the water line (shore, pools)
// Every effect reads a GFX uniform, so it can be switched off at run time (window.__game.gfx) to measure its cost.
// All noise is 3-D value noise in world space: no UVs needed, no seams, works on the vertex-coloured merged geometry.

export function createSurfaces(THREE) {
  // x ground, y rock, z rust/chrome, w fabric | x rim, y caustics
  const U = {
    uGfxA: { value: new THREE.Vector4(1, 1, 1, 1) }, uGfxB: { value: new THREE.Vector4(1, 1, 0, 0) },
    uSfTime: { value: 0 }, uRimCol: { value: new THREE.Color(0.6, 0.7, 0.9) }, uSunV: { value: new THREE.Vector3(0, 1, 0) },
    uSunC: { value: new THREE.Color(1, 1, 1) }, uWaterY: { value: 0 },
  };
  const NOISE = `
    uniform vec4 uGfxA, uGfxB; uniform float uSfTime, uWaterY; uniform vec3 uRimCol, uSunV, uSunC; varying vec3 vSfW;
    float sfH(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float sfN(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(sfH(i), sfH(i + vec3(1,0,0)), f.x), mix(sfH(i + vec3(0,1,0)), sfH(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(sfH(i + vec3(0,0,1)), sfH(i + vec3(1,0,1)), f.x), mix(sfH(i + vec3(0,1,1)), sfH(i + vec3(1,1,1)), f.x), f.y), f.z); }
    float sfF3(vec3 p){ return sfN(p) * 0.55 + sfN(p * 2.03 + 3.1) * 0.3 + sfN(p * 4.07 + 7.7) * 0.15; }
    // bump from a scalar field via screen-space derivatives (Mikkelsen's surface gradient, as three's bumpmap does)
    vec3 sfBump(vec3 pos, vec3 n, float h, float k){
      vec3 sx = dFdx(pos), sy = dFdy(pos), r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1);
      vec3 g = sign(det) * (dFdx(h) * k * r1 + dFdy(h) * k * r2); return normalize(abs(det) * n - g); }
    vec3 sfWN(){ return normalize(cross(dFdx(vSfW), dFdy(vSfW))); }
    float sfCaustic(vec2 p, float t){ // two drifting, sharpened noise layers: bright wavy lines
      float a = sfN(vec3(p * 0.9, t * 0.35)), b = sfN(vec3(p * 1.3 + 4.0, t * 0.27 + 2.0));
      float l = 1.0 - abs(a - b) * 2.4; return pow(clamp(l, 0.0, 1.0), 6.0); }`;
  const VERT = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSfW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vSfW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vSfW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE);
    Object.assign(sh.uniforms, U);
  };

  // chain a patch onto whatever onBeforeCompile the material already has (seasons, wet roads, facades);
  // the shared vertex/noise preamble goes in once per material
  function chain(mat, key, fn) {
    const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
    const first = !mat.userData.sfPatched; mat.userData.sfPatched = true;
    mat.onBeforeCompile = (sh, r) => { if (prev) prev(sh, r); if (first) VERT(sh); fn(sh); };
    mat.customProgramCacheKey = () => prevKey() + '|sf-' + key;
    return mat;
  }

  // ---- step 1: ground -----------------------------------------------------------------------------
  // fine grit + broad patches in the albedo and roughness; steep slopes get a strong rock normal map,
  // flat ground a faint one; below the water line, caustics (step 4)
  function ground(mat) {
    return chain(mat, 'ground', (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nfloat sfRock = 0.0, sfG = 0.5;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (uGfxA.x > 0.5 || uGfxA.y > 0.5) {
            vec3 wn = sfWN(); sfRock = smoothstep(0.86, 0.66, abs(wn.y)) * uGfxA.y;
            sfG = sfF3(vSfW * 0.42);
            float broad = sfN(vSfW * 0.035);
            float k = uGfxA.x * (1.0 - sfRock);
            diffuseColor.rgb *= mix(1.0, mix(0.9, 1.06, sfG) * mix(0.9, 1.07, broad), k);
            // rock: strata bands and darker crevices
            float strata = sfN(vec3(vSfW.x * 0.08, vSfW.y * 1.4, vSfW.z * 0.08));
            diffuseColor.rgb *= mix(1.0, mix(0.72, 1.12, strata) * mix(0.8, 1.05, sfG), sfRock);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor + (sfG - 0.5) * 0.12 * uGfxA.x - sfRock * 0.08, 0.04, 1.0);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (uGfxA.x > 0.5 || sfRock > 0.01) {
            float hRock = sfF3(vSfW * 1.6) + sfN(vSfW * 0.3) * 1.5;
            float hGrit = sfN(vSfW * 1.3) * 0.6 + sfN(vSfW * 2.9 + 5.0) * 0.4;
            float far = 1.0 - smoothstep(40.0, 120.0, length(vViewPosition)); // no shimmer in the distance
            normal = sfBump(-vViewPosition, normal, hRock * sfRock * 1.4 + hGrit * 0.05 * uGfxA.x * (1.0 - sfRock), far);
          }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (uGfxB.y > 0.5) {
            float dep = uWaterY - vSfW.y;
            if (dep > -0.15 && dep < 2.5) {
              float k = smoothstep(-0.15, 0.25, dep) * (1.0 - smoothstep(1.2, 2.5, dep));
              totalEmissiveRadiance += uSunC * diffuseColor.rgb * sfCaustic(vSfW.xz, uSfTime) * k * 0.9;
            }
          }`);
    });
  }

  // ---- step 1: chrome vs rust -------------------------------------------------------------------------
  // chrome: near-mirror with faint smudges and polish streaks (roughness 0.03-0.2);
  // rust: patchy pitted oxide (roughness 0.42-0.97), bare metal showing through where it is thin
  function chrome(mat) {
    return chain(mat, 'chrome', (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (uGfxA.z > 0.5) {
          float smudge = sfN(vSfW * 2.2) * 0.7 + sfN(vec3(vSfW.x * 30.0, vSfW.y * 0.6, vSfW.z * 30.0)) * 0.3;
          roughnessFactor = clamp(roughnessFactor * 0.6 + smudge * 0.1, 0.03, 0.2);
        }`);
    });
  }
  function rust(mat) {
    return chain(mat, 'rust', (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nfloat sfRust = 1.0;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (uGfxA.z > 0.5) {
            float patches = sfF3(vSfW * 0.7), pits = sfN(vSfW * 9.0);
            sfRust = smoothstep(0.32, 0.6, patches + pits * 0.15);
            vec3 oxide = mix(vec3(0.36, 0.16, 0.07), vec3(0.55, 0.27, 0.1), pits);
            diffuseColor.rgb = mix(diffuseColor.rgb * 0.8, oxide, sfRust * 0.85);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          if (uGfxA.z > 0.5) roughnessFactor = mix(0.42, 0.97, sfRust);`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
          if (uGfxA.z > 0.5) metalnessFactor = mix(0.85, 0.05, sfRust);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (uGfxA.z > 0.5) normal = sfBump(-vViewPosition, normal, sfN(vSfW * 7.0) * sfRust, 0.35 * (1.0 - smoothstep(30.0, 80.0, length(vViewPosition))));`);
    });
  }

  // ---- step 3: fabric (thin, lit through from behind) and the Fresnel rim ---------------------------
  function fabric(mat) {
    return chain(mat, 'fabric', (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (uGfxA.w > 0.5) normal = sfBump(-vViewPosition, normal, sfN(vSfW * 40.0) * 0.5, 0.15 * (1.0 - smoothstep(8.0, 25.0, length(vViewPosition))));`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          if (uGfxA.w > 0.5) {
            vec3 V = normalize(vViewPosition), L = normalize(uSunV);
            // light through the cloth: strongest looking toward the sun through it, a wrap term on the shaded side
            float through = pow(clamp(dot(-V, L), 0.0, 1.0), 4.0) * 0.9 + 0.25;
            float back = clamp(-dot(normal, L) * 0.6 + 0.4, 0.0, 1.0);
            reflectedLight.directDiffuse += diffuseColor.rgb * diffuseColor.rgb * uSunC * through * back * 0.55;
          }`);
    });
  }
  function rim(mat, strength = 1) {
    return chain(mat, 'rim' + strength, (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uGfxB.x > 0.5) {
          float fr = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          totalEmissiveRadiance += uRimCol * pow(fr, 5.0) * ${strength.toFixed(2)};
        }`);
    });
  }
  // pools: caustics over the whole surface
  function pool(mat) {
    return chain(mat, 'pool', (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (uGfxB.y > 0.5) totalEmissiveRadiance += uSunC * sfCaustic(vSfW.xz * 1.8, uSfTime * 1.3) * 0.55;`);
    });
  }

  // per frame: time, sun (view space), rim colour from the sky
  const _v = new THREE.Vector3();
  function update(t, camera, sun, skyColor, sunColor, night) {
    U.uSfTime.value = t;
    _v.copy(sun.position).sub(sun.target.position).normalize().transformDirection(camera.matrixWorldInverse);
    U.uSunV.value.copy(_v);
    U.uSunC.value.copy(sunColor).multiplyScalar(1 - night * 0.85);
    U.uRimCol.value.copy(skyColor).multiplyScalar(0.45 * (1 - night * 0.6));
  }
  const FLAGS = { ground: [U.uGfxA, 'x'], rock: [U.uGfxA, 'y'], rustChrome: [U.uGfxA, 'z'], fabric: [U.uGfxA, 'w'], rim: [U.uGfxB, 'x'], caustics: [U.uGfxB, 'y'] };
  function set(name, on) { const f = FLAGS[name]; if (f) f[0].value[f[1]] = on ? 1 : 0; return !!f; }
  return { U, ground, chrome, rust, fabric, rim, pool, update, set, FLAGS };
}

// ---- step 2: soft directional shadows (PCSS) ---------------------------------------------------------
// Percentage-closer soft shadows on the PCF path: an 8-tap blocker search estimates how far the shadow
// caster is above the receiver, then a 16-tap rotated Poisson filter widens the penumbra with that distance
// (sharp where a tyre meets the road, soft at the end of a palm's shadow). Enabled when shadow.radius > 1.5,
// so setting radius to 1 falls back to three's stock 17-tap PCF at run time. Desktop only (mobile keeps PCFSoft).
export function patchSoftShadows(THREE) {
  const C = THREE.ShaderChunk, key = 'shadowmap_pars_fragment';
  if (C[key].includes('sfPCSS')) return true;
  const fn = `
	const vec2 sfPD[16] = vec2[16]( vec2(-0.942, -0.399), vec2(0.946, -0.769), vec2(-0.094, -0.929), vec2(0.345, 0.294),
		vec2(-0.916, 0.458), vec2(-0.815, -0.879), vec2(-0.383, 0.277), vec2(0.975, 0.756), vec2(0.443, -0.975), vec2(0.537, -0.474),
		vec2(-0.265, -0.419), vec2(0.792, 0.191), vec2(-0.242, 0.997), vec2(-0.814, 0.914), vec2(0.200, 0.786), vec2(0.144, -0.141) );
	float sfPCSS( sampler2D sm, vec2 size, float radius, vec4 sc ) {
		float a = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
		mat2 R = mat2( cos( a ), sin( a ), - sin( a ), cos( a ) );
		float search = radius * 0.0006, bs = 0.0, bn = 0.0;
		for ( int i = 0; i < 8; i ++ ) { float d = unpackRGBAToDepth( texture2D( sm, sc.xy + R * sfPD[ i * 2 ] * search * 0.5 ) ); if ( d < sc.z ) { bs += d; bn += 1.0; } }
		if ( bn < 0.5 ) return 1.0;
		float pen = clamp( ( sc.z - bs / bn ) * radius * 0.018, 1.2 / size.x, search );
		float s = 0.0;
		for ( int i = 0; i < 16; i ++ ) s += texture2DCompare( sm, sc.xy + R * sfPD[ i ] * pen, sc.z );
		return s / 16.0;
	}
	float getShadow(`;
  const re = /if \( frustumTest \) \{\s*#if defined\( SHADOWMAP_TYPE_PCF \)/;
  if (!re.test(C[key]) || !C[key].includes('float getShadow(')) return false; // three changed: keep stock shadows
  C[key] = C[key].replace('float getShadow(', fn).replace(re,
    'if ( frustumTest ) {\n\t\t#if defined( SHADOWMAP_TYPE_PCF )\n\t\tif ( shadowRadius > 1.5 ) shadow = sfPCSS( shadowMap, shadowMapSize, shadowRadius, shadowCoord ); else {');
  // close the else after the PCF block
  C[key] = C[key].replace(/(texture2DCompare\( shadowMap, shadowCoord\.xy \+ vec2\( dx1, dy1 \), shadowCoord\.z \)\s*\) \* \( 1\.0 \/ 17\.0 \);)/, '$1 }');
  return C[key].includes('* ( 1.0 / 17.0 ); }');
}

// ---- step 4: planar reflection on the water ------------------------------------------------------------
// A mirrored camera (three's Reflector maths: reflected eye and target, oblique near plane so nothing under the
// water draws) renders the scene into a half-resolution target, every other frame, only while open water is in
// view. The water shader samples it with ripple distortion and a Schlick Fresnel weight.
export function createMirror(THREE, waterY, scale = 0.5) {
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true });
  const cam = new THREE.PerspectiveCamera(), M = new THREE.Matrix4(), N = new THREE.Vector3(0, 1, 0);
  const P0 = new THREE.Vector3(0, waterY, 0), eye = new THREE.Vector3(), view = new THREE.Vector3(), look = new THREE.Vector3(), tgt = new THREE.Vector3();
  const rot = new THREE.Matrix4(), plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();
  const U = { tMir: { value: rt.texture }, uMirM: { value: M }, uMirOn: { value: 0 } };
  function patch(mat) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      if (prev) prev(sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uMirM; varying vec4 vMir;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvMir = uMirM * (modelMatrix * vec4(transformed, 1.0));');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tMir; uniform float uMirOn; varying vec4 vMir;')
        .replace('#include <opaque_fragment>', `if (uMirOn > 0.5) {
            vec2 muv = vMir.xy / vMir.w + normal.xy * 0.035;
            vec3 refl = min(texture2D(tMir, muv).rgb, vec3(12.0));
            float cs = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
            float fr = 0.04 + 0.96 * pow(1.0 - cs, 5.0);
            outgoingLight = mix(outgoingLight, refl, clamp(fr * 1.1 + 0.08, 0.0, 0.92));
          }
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => 'mirror';
    return mat;
  }
  function resize(w, h) { rt.setSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))); }
  // returns false when the camera is under the water
  function render(renderer, scene, camera) {
    eye.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(P0.set(eye.x, waterY, eye.z), eye);
    if (view.dot(N) > 0) return false;
    view.reflect(N).negate().add(P0);
    rot.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rot).add(eye);
    tgt.subVectors(P0, look).reflect(N).negate().add(P0);
    cam.position.copy(view); cam.up.set(0, 1, 0).applyMatrix4(rot).reflect(N); cam.lookAt(tgt);
    cam.far = camera.far; cam.near = camera.near; cam.updateMatrixWorld(); cam.projectionMatrix.copy(camera.projectionMatrix);
    M.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    plane.setFromNormalAndCoplanarPoint(N, P0).applyMatrix4(cam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = cam.projectionMatrix.elements;
    q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.003; e[14] = clip.w;
    const sh = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(rt); renderer.render(scene, cam);
    renderer.shadowMap.autoUpdate = sh;
    return true;
  }
  return { U, patch, resize, render, rt, cam };
}
