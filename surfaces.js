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
    vec3 sfWN(){ return normalize(cross(dFdx(vSfW), dFdy(vSfW))); }`;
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
  const CAUSTIC = `
    float sfCaustic(vec2 p, float t){ // two drifting, sharpened noise layers: bright wavy lines
      float a = sfN(vec3(p * 0.9, t * 0.35)), b = sfN(vec3(p * 1.3 + 4.0, t * 0.27 + 2.0));
      float l = 1.0 - abs(a - b) * 2.4; return pow(clamp(l, 0.0, 1.0), 6.0); }`;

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
        .replace('#include <common>', '#include <common>\n' + CAUSTIC + '\nfloat sfRock = 0.0, sfG = 0.5;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (uGfxA.x > 0.5 || uGfxA.y > 0.5) {
            vec3 wn = sfWN(); sfRock = smoothstep(0.86, 0.66, abs(wn.y)) * uGfxA.y;
            sfG = sfF3(vSfW * 0.42);
            float broad = sfN(vSfW * 0.035);
            float k = uGfxA.x * (1.0 - sfRock);
            diffuseColor.rgb *= mix(1.0, mix(0.84, 1.1, sfG) * mix(0.9, 1.07, broad), k);
            // rock: strata bands and darker crevices
            float strata = sfN(vec3(vSfW.x * 0.08, vSfW.y * 1.4, vSfW.z * 0.08));
            diffuseColor.rgb *= mix(1.0, mix(0.72, 1.12, strata) * mix(0.8, 1.05, sfG), sfRock);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor + (sfG - 0.5) * 0.12 * uGfxA.x - sfRock * 0.08, 0.04, 1.0);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (uGfxA.x > 0.5 || sfRock > 0.01) {
            float hRock = sfF3(vSfW * 1.6) + sfN(vSfW * 0.3) * 1.5;
            float hGrit = sfN(vSfW * 3.2);
            float far = 1.0 - smoothstep(40.0, 120.0, length(vViewPosition)); // no shimmer in the distance
            normal = sfBump(-vViewPosition, normal, hRock * sfRock + hGrit * 0.25 * uGfxA.x * (1.0 - sfRock), 1.4 * far);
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
        .replace('#include <common>', '#include <common>\n' + CAUSTIC)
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
