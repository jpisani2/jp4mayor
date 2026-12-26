// Builds the 3D world for a compiled hole.
import * as THREE from 'three';
import { S, TIMES, OBJ, WATER_COLORS } from '../core/data.js';
import { paintHole, mix, noiseCanvas } from '../core/painter.js';
import { clamp, mulberry32, fbm, DEG, hashStr, pointInPoly, smoothstep } from '../core/util.js';
import { speciesGeometry, SPECIES_INFO, hasSpecies, foliageTexture } from './models.js';
import { buildGolfer } from './golfer.js';
import { bakeClouds, skyMaterial, toneMapped } from './sky.js';
import { terrainMaterial, farGroundMaterial, surfaceMask, treeShadeTexture, buildGrass } from './ground.js';
import { engine } from './engine.js';
import { getSettings } from '../core/store.js';

export const to3 = (x, y, h) => new THREE.Vector3(x, h, -y);

const shared = { time: { value: 0 }, wind: { value: new THREE.Vector2(0.3, 0) }, sunView: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(1, 1, 1) }, shadowCenter: { value: new THREE.Vector3() },
  ballView: { value: new THREE.Vector4(0, 0, -1, 0) }, lensClear: { value: 0 } }; // ball in view space (w: on/off) and radius kept free of leaves around the camera

// Foliage: leaf-atlas texture with alpha-to-coverage edges, wind sway and light glowing through leaves
function swayMaterial(opts) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: opts.rough ?? 0.78, metalness: 0, side: opts.side || THREE.DoubleSide,
    map: foliageTexture(), alphaTest: 0.42, alphaToCoverage: true,
  });
  const sway = { value: opts.amp }, base = { value: opts.base };
  const trans = { value: opts.trans ?? 0.45 };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.time; sh.uniforms.uWind = shared.wind; sh.uniforms.uSway = sway; sh.uniforms.uSwayBase = base;
    sh.uniforms.uSunView = shared.sunView; sh.uniforms.uSunCol = shared.sunCol; sh.uniforms.uTrans = trans;
    sh.uniforms.uBall = shared.ballView; sh.uniforms.uLens = shared.lensClear;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunView; uniform vec3 uSunCol; uniform float uTrans; uniform vec4 uBall; uniform float uLens;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        // see-through window: foliage between the camera and the ball dissolves, as does foliage at the lens
        float ballD = length(uBall.xyz), along = dot(-vViewPosition, uBall.xyz) / max(ballD, 0.001);
        float hole = clamp(along * 0.17, 0.5, 6.0), offLine = length(-vViewPosition - uBall.xyz * (along / max(ballD, 0.001)));
        float seeThru = uBall.w * (1.0 - smoothstep(hole * 0.55, hole, offLine)) * step(0.0, along) * (1.0 - smoothstep(ballD - 0.5, ballD - 0.1, along));
        #ifdef USE_MAP
          if (vMapUv.y < 0.26) seeThru *= 0.72; // bark turns translucent rather than leaving a gap in the trunk
        #endif
        seeThru = max(seeThru, 1.0 - smoothstep(uLens * 0.6, uLens + 0.001, length(vViewPosition)));
        if (seeThru > 0.004 && seeThru >= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        // foliage cards are lit by their canopy-shaped normals on both sides (no back-face flip)
        normal = normalize(vNormal);`)
      .replace('#include <alphatest_fragment>', `
        #ifdef USE_MAP
          // keep distant foliage dense: boost alpha as the texture minifies
          vec2 tsz = vMapUv * 2048.0;
          vec2 tdx = dFdx(tsz), tdy = dFdy(tsz);
          float tlod = max(0.0, 0.5 * log2(max(dot(tdx, tdx), dot(tdy, tdy))));
          diffuseColor.a *= 1.0 + tlod * 0.3;
          // sprays seen edge-on would show up as thin spikes: fade them (bark lives below v = 0.25)
          if (vMapUv.y > 0.26) {
            vec3 fN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
            diffuseColor.a *= smoothstep(0.06, 0.34, abs(dot(fN, normalize(vViewPosition))));
          }
        #endif
        #include <alphatest_fragment>`)
      .replace('#include <opaque_fragment>', `
        // translucency: sunlight scattering through leaves when looking toward the sun
        float bl = pow(max(dot(normalize(vViewPosition), -uSunView), 0.0), 4.0);
        outgoingLight += diffuseColor.rgb * uSunCol * bl * uTrans;
        #include <opaque_fragment>`);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec2 uWind; uniform float uSway; uniform float uSwayBase;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      #else
        vec3 ip = vec3(0.0);
      #endif
      float swh = max(position.y - uSwayBase, 0.0);
      float ph = uTime * 1.7 + ip.x * 0.37 + ip.z * 0.23;
      float gu = sin(ph) * 0.6 + sin(ph * 2.3 + 1.7) * 0.3;
      float wl = length(uWind);
      transformed.x += (uWind.x * (0.5 + gu * 0.5) + gu * 0.25 * (0.3 + wl)) * swh * uSway;
      transformed.z += (uWind.y * (0.5 + gu * 0.5) + gu * 0.18 * (0.3 + wl)) * swh * uSway;`);
  };
  m.customProgramCacheKey = () => 'foliage';
  return m;
}
let foliageDepth = null;
function foliageDepthMaterial() {
  if (!foliageDepth) foliageDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: foliageTexture(), alphaTest: 0.5 });
  return foliageDepth;
}

function waterNormalTexture() {
  const N = 256, h = new Float32Array(N * N);
  const rnd = mulberry32(42);
  // organic ripples: tileable noise at two scales plus a few soft crossing swells
  const n1 = noiseCanvas(N, 4, 11, 1).getContext('2d').getImageData(0, 0, N, N).data;
  const n2 = noiseCanvas(N, 10, 23, 1).getContext('2d').getImageData(0, 0, N, N).data;
  const waves = [];
  for (let k = 0; k < 6; k++) waves.push([Math.floor(rnd() * 7) - 3 || 2, Math.floor(rnd() * 7) - 3, rnd() * 6.28, 0.18 / (1 + k * 0.4)]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x;
    let v = (n1[k * 4] / 255 - 0.5) * 1.6 + (n2[k * 4] / 255 - 0.5) * 0.7;
    for (const [kx, ky, ph, a] of waves) v += Math.sin((kx * x + ky * y) / N * Math.PI * 2 + ph) * a;
    h[k] = v;
  }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = h[y * N + ((x + 1) % N)] - h[y * N + ((x - 1 + N) % N)];
    const dy = h[((y + 1) % N) * N + x] - h[((y - 1 + N) % N) * N + x];
    const l = Math.hypot(dx, dy, 1.2);
    const k = (y * N + x) * 4;
    data[k] = (-dx / l * 0.5 + 0.5) * 255; data[k + 1] = (-dy / l * 0.5 + 0.5) * 255; data[k + 2] = (1.2 / l * 0.5 + 0.5) * 255; data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
let waterNormals = null;

function waterMaterial(env, shallow, deep, opacity = 0.9, scale = 0.08, depthAware = false) {
  if (!waterNormals) waterNormals = waterNormalTexture();
  const m = new THREE.ShaderMaterial({
    transparent: true, fog: true, depthWrite: true,
    defines: depthAware ? { USE_DEPTH: '' } : {},
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: shared.time, uNormal: { value: waterNormals }, uSun: { value: env.sunDir }, uSunCol: { value: env.sunCol },
      uSkyH: { value: env.horizon }, uSkyT: { value: env.top }, uShallow: { value: new THREE.Color(shallow) }, uDeep: { value: new THREE.Color(deep) },
      uOpacity: { value: opacity }, uScale: { value: scale }, uTrees: { value: new THREE.Color(env.trees || '#26331c') }, uTreeAmt: { value: depthAware && env.trees ? 1 : 0 },
    }]),
    vertexShader: `
      varying vec3 vW;
      #ifdef USE_DEPTH
        attribute float aDepth; attribute float aIn; varying float vDepth; varying float vIn;
      #endif
      #include <fog_pars_vertex>
      void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz; vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
      #ifdef USE_DEPTH
        vDepth = aDepth; vIn = aIn;
      #endif
      #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float uTime; uniform sampler2D uNormal; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uSkyH; uniform vec3 uSkyT;
      uniform vec3 uShallow; uniform vec3 uDeep; uniform float uOpacity; uniform float uScale; uniform vec3 uTrees; uniform float uTreeAmt;
      varying vec3 vW;
      #ifdef USE_DEPTH
        varying float vDepth; varying float vIn;
      #endif
      #include <common>
      #include <fog_pars_fragment>
      void main(){
        #ifdef USE_DEPTH
          if (vIn < 0.5) discard;
        #endif
        vec2 uv = vW.xz * uScale;
        vec3 n1 = texture2D(uNormal, uv + vec2(uTime*0.021, uTime*0.013)).xyz*2.0-1.0;
        vec3 n2 = texture2D(uNormal, uv*1.73 + vec2(-uTime*0.017, uTime*0.011)).xyz*2.0-1.0;
        vec3 n3 = texture2D(uNormal, uv*0.31 + vec2(uTime*0.006, -uTime*0.004)).xyz*2.0-1.0;
        vec3 n = normalize(vec3(n1.x+n2.x+n3.x*0.6, 7.0, n1.y+n2.y+n3.y*0.6));
        vec3 V = normalize(cameraPosition - vW);
        float fres = 0.03 + 0.97*pow(1.0 - max(dot(n,V),0.0), 4.0);
        vec3 R = reflect(-V, n);
        vec3 sky = mix(uSkyH, uSkyT, pow(max(R.y,0.0),0.5));
        // the far bank and its trees, mirrored: reflections near the horizon hit forest, not sky
        float ra = atan(R.z, R.x), crown = 0.15 + 0.035 * sin(ra * 23.0) + 0.022 * sin(ra * 61.0 + 1.7) + 0.012 * sin(ra * 149.0);
        sky = mix(sky, uTrees * (0.7 + 1.6 * clamp(R.y / 0.16, 0.0, 1.0)), smoothstep(crown + 0.05, crown - 0.05, R.y) * uTreeAmt);
        vec3 base = mix(uDeep, uShallow, 0.35 + 0.25*n.x);
        vec3 col = mix(base, sky, clamp(fres*1.1, 0.0, 0.95));
        float sp = pow(max(dot(R, uSun), 0.0), 260.0) * 4.0 + pow(max(dot(R, uSun), 0.0), 30.0) * 0.15;
        col += uSunCol * sp;
        float alpha = uOpacity;
        #ifdef USE_DEPTH
          // shallow water is clear and tinted, deep water dark; foam laps the shoreline
          float dep = max(vDepth, 0.0);
          float s = smoothstep(0.0, 1.6, dep);
          vec3 tint = mix(uShallow * 1.25 + vec3(0.05, 0.05, 0.0), uDeep, s);
          col = mix(tint, sky, clamp(fres * 1.1, 0.0, 0.95)) + uSunCol * sp;
          alpha = mix(0.32, uOpacity, smoothstep(0.0, 0.9, dep)) + fres * 0.3;
          float foam = smoothstep(0.16, 0.0, dep + n1.x * 0.05) * (0.55 + 0.45 * sin(uTime * 1.7 + vW.x * 0.9 + vW.z * 0.7));
          col = mix(col, vec3(0.93, 0.95, 0.95), foam * 0.75);
          alpha = max(alpha, foam * 0.85);
        #endif
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  m.uniforms.uTime = shared.time; // merge() copies values, which would freeze the ripples
  return m;
}

// Camera-facing ribbon used for the shot tracer, aim arc and putt line
export class Ribbon {
  constructor(max, color, opts = {}) {
    this.max = max; this.n = 0; this.pts = [];
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 2 * 3); this.col = new Float32Array(max * 2 * 4);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let i = 0; i < max - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.geo.setIndex(idx);
    this.mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false, depthTest: opts.depthTest ?? true });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    this.color = new THREE.Color(color); this.opts = opts;
  }
  set(points) { this.pts = points.slice(0, this.max); this.n = this.pts.length; }
  update(camera) {
    const n = this.n, P = this.pts, o = this.opts;
    const tmp = new THREE.Vector3(), t = new THREE.Vector3(), side = new THREE.Vector3(), toCam = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const p = P[i];
      const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
      t.subVectors(b, a).normalize();
      toCam.subVectors(camera.position, p).normalize();
      if (o.flat) side.set(-t.z, 0, t.x).normalize();
      else {
        side.crossVectors(t, toCam);
        // when the path points at the camera the cross product degenerates: fall back to horizontal
        if (side.length() < 0.35) side.set(-t.z, 0, t.x);
        side.normalize();
      }
      const dist = camera.position.distanceTo(p);
      const w = (o.width || 0.05) + dist * (o.grow ?? 0.0035);
      tmp.copy(p).addScaledVector(side, w);
      this.pos.set([tmp.x, tmp.y, tmp.z], i * 6);
      tmp.copy(p).addScaledVector(side, -w);
      this.pos.set([tmp.x, tmp.y, tmp.z], i * 6 + 3);
      let al = o.alphaFn ? o.alphaFn(i / Math.max(1, n - 1), i) : 1;
      al *= o.opacity ?? 1;
      const c = this.color;
      this.col.set([c.r, c.g, c.b, al, c.r, c.g, c.b, al], i * 8);
    }
    this.geo.setDrawRange(0, Math.max(0, (n - 1) * 6));
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.color.needsUpdate = true;
    this.mesh.visible = n > 1;
  }
}

export function buildScene(world, opts = {}) {
  const hole = world.hole, C = world.climate, time = TIMES[hole.time] || TIMES.midday;
  const quality = opts.quality || engine.quality;
  const scene = new THREE.Scene();
  const disposables = [];
  // Environment ------------------------------------------------------------------------
  const el = time.elev * DEG, az = time.az * DEG;
  const sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
  let hor = C.sky.horizon, top = C.sky.top;
  if (hole.time === 'sunset') { hor = mix(hor, '#ffb27a', 0.6); top = mix(top, '#3a4f8a', 0.45); }
  if (hole.time === 'morning') { hor = mix(hor, '#ffe0c0', 0.35); top = mix(top, '#5a8ad8', 0.2); }
  const env = {
    sunDir, sunCol: new THREE.Color(time.sun), horizon: new THREE.Color(hor), top: new THREE.Color(top),
    groundHaze: new THREE.Color(mix(hor, C.sky.ground, 0.3)),
  };
  const lowSun = time.elev < 20, exposure = time.elev < 10 ? 1.4 : lowSun ? 1.12 : 0.9;
  if (C.backdrop !== 'ocean' && C.backdrop !== 'mesas') env.trees = C.fall ? '#3a2c18' : '#25311c';
  const haze = toneMapped(env.horizon, exposure);
  scene.fog = new THREE.Fog(haze, 90, 4300 / (time.haze || 1));
  scene.background = haze;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), skyMaterial(env, null, shared.time));
  sky.renderOrder = -10; sky.frustumCulled = false;
  scene.add(sky); disposables.push(sky.geometry, sky.material);

  // Image-based lighting: prefilter the sky into an environment map so every surface gets
  // soft, directional sky light and subtle reflections.
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMaterial({ ...env, groundHaze: new THREE.Color(C.sky.ground).multiplyScalar(0.55) }, null, shared.time));
  envScene.add(envSky);
  scene.environmentIntensity = time.elev < 10 ? 1.05 : lowSun ? 0.85 : 0.62;
  engine.renderer.toneMappingExposure = exposure;
  // Both are drawn straight into graphics memory with no other copy, so when a phone has taken that
  // memory back they have to be made again (update() checks), or the course would be left nearly black.
  let clouds = null, envRT = null, madeIn = -1;
  function bakeSky() {
    clouds?.dispose(); envRT?.dispose();
    madeIn = engine.context;
    clouds = bakeClouds(engine.renderer, C.clouds, sunDir);
    sky.material.uniforms.uCl.value = envSky.material.uniforms.uCl.value = clouds.texture;
    const pmrem = new THREE.PMREMGenerator(engine.renderer);
    envRT = pmrem.fromScene(envScene, 0.02, 0.1, 200);
    pmrem.dispose();
    scene.environment = envRT.texture;
  }
  bakeSky();
  disposables.push({ dispose() { clouds.dispose(); envRT.dispose(); } }, envSky.geometry, envSky.material);
  shared.sunCol.value.copy(env.sunCol);

  const hemi = new THREE.HemisphereLight(new THREE.Color(mix(top, '#ffffff', 0.5)), new THREE.Color(C.sky.ground), time.hemi * 0.45 + (lowSun ? 0.3 : 0));
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(new THREE.Color(time.sun), time.int * (lowSun ? 1.5 : 1.3));
  sun.castShadow = quality !== 'low';
  const sm = quality === 'high' ? 2048 : 1024;
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 600;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  // Terrain mesh -------------------------------------------------------------------------
  const { hw, hh, hr, x0, y0, x1, y1, heights } = world;
  const pos = new Float32Array(hw * hh * 3), uv = new Float32Array(hw * hh * 2);
  for (let j = 0; j < hh; j++) for (let i = 0; i < hw; i++) {
    const k = j * hw + i, x = x0 + i * hr, y = y0 + j * hr;
    pos[k * 3] = x; pos[k * 3 + 1] = heights[k]; pos[k * 3 + 2] = -y;
    uv[k * 2] = (x - x0) / (x1 - x0); uv[k * 2 + 1] = (y - y0) / (y1 - y0);
  }
  const idx = new Uint32Array((hw - 1) * (hh - 1) * 6);
  let q = 0;
  for (let j = 0; j < hh - 1; j++) for (let i = 0; i < hw - 1; i++) {
    const a = j * hw + i, b = a + 1, c = a + hw, d = c + 1;
    idx[q++] = a; idx[q++] = b; idx[q++] = d; idx[q++] = a; idx[q++] = d; idx[q++] = c;
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  tg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  tg.setIndex(new THREE.BufferAttribute(idx, 1));
  tg.computeVertexNormals();
  disposables.push(tg);
  // painted color map
  const maxTex = Math.min(engine.renderer.capabilities.maxTextureSize, quality === 'low' ? 2048 : 4096);
  const ppm = Math.min(quality === 'high' ? 5 : 4, maxTex / (x1 - x0), maxTex / (y1 - y0));
  const cv = document.createElement('canvas');
  cv.width = Math.round((x1 - x0) * ppm); cv.height = Math.round((y1 - y0) * ppm);
  const cctx = cv.getContext('2d');
  paintHole(cctx, hole, { scale: ppm, ox: x0, oy: y1 }, { mode: 'texture', world, bounds: { x0, y0, x1, y1 } });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = engine.renderer.capabilities.getMaxAnisotropy();
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  disposables.push(tex);

  // per-surface mask: R grass, G sand/waste, B hard path, A short-mown turf
  const mask = surfaceMask(world);
  disposables.push(mask.tex);
  const treeShade = treeShadeTexture(world, mask, sunDir);
  disposables.push(treeShade);
  const tmat = terrainMaterial(tex, mask, treeShade, shared);
  disposables.push(tmat);
  const terrain = new THREE.Mesh(tg, tmat);
  terrain.receiveShadow = true;
  scene.add(terrain);

  // Far terrain ring + backdrop --------------------------------------------------------------
  buildFar(scene, world, env, disposables, quality);

  // Water ------------------------------------------------------------------------------------
  for (const w of world.waters) {
    // grid over the pond carrying per-vertex depth (water level minus lake bed)
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const p of w.poly) { bx0 = Math.min(bx0, p[0]); bx1 = Math.max(bx1, p[0]); by0 = Math.min(by0, p[1]); by1 = Math.max(by1, p[1]); }
    bx0 -= 2; by0 -= 2; bx1 += 2; by1 += 2;
    const res = Math.max(0.6, Math.max(bx1 - bx0, by1 - by0) / 140);
    const nx = Math.ceil((bx1 - bx0) / res) + 1, ny = Math.ceil((by1 - by0) / res) + 1;
    const vp = new Float32Array(nx * ny * 3), dep = new Float32Array(nx * ny), ins = new Float32Array(nx * ny), ix = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = bx0 + i * res, y = by0 + j * res, k = j * nx + i;
      vp.set([x, w.level, -y], k * 3);
      dep[k] = w.level - world.heightAt(x, y);
      ins[k] = !Number.isNaN(world.waterAt(x, y)) || pointInPoly(x, y, w.poly) ? 1 : 0;
    }
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; ix.push(a, d, b, a, c, d); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(vp, 3));
    g.setAttribute('aDepth', new THREE.BufferAttribute(dep, 1));
    g.setAttribute('aIn', new THREE.BufferAttribute(ins, 1));
    g.setIndex(ix);
    const wc = WATER_COLORS[w.shape.props.color] || WATER_COLORS.blue;
    const m = new THREE.Mesh(g, waterMaterial(env, wc.shallow, wc.deep, 0.93, 0.08, true));
    m.material.side = THREE.DoubleSide; m.renderOrder = 2;
    scene.add(m); disposables.push(g, m.material);
  }
  for (const cr of world.creeks) {
    const n = cr.pts.length, vp = [], ix = [], dep = [], ins = [];
    const K = 6; // vertices across the stream
    for (let i = 0; i < n; i++) {
      const a = cr.pts[Math.max(0, i - 1)], b = cr.pts[Math.min(n - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const w = cr.halfW + 0.45, p = cr.pts[i], lv = cr.levels[i];
      for (let k = 0; k < K; k++) {
        const s = -1 + (2 * k) / (K - 1), x = p[0] - dy * w * s, y = p[1] + dx * w * s;
        vp.push(x, lv, -y); dep.push(lv - world.heightAt(x, y)); ins.push(1);
      }
      if (i < n - 1) for (let k = 0; k < K - 1; k++) { const q0 = i * K + k; ix.push(q0, q0 + 1, q0 + K, q0 + 1, q0 + K + 1, q0 + K); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3)); g.setIndex(ix);
    g.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1)); g.setAttribute('aIn', new THREE.Float32BufferAttribute(ins, 1));
    const m = new THREE.Mesh(g, waterMaterial(env, '#4a9ab0', '#1a4a5a', 0.9, 0.14, true));
    m.material.side = THREE.DoubleSide; m.renderOrder = 2;
    scene.add(m); disposables.push(g, m.material);
  }

  // Vegetation & objects ------------------------------------------------------------------------
  const treeMat = swayMaterial({ amp: 0.012, base: 2, side: THREE.DoubleSide });
  const shrubMat = swayMaterial({ amp: 0.06, base: 0.25, side: THREE.DoubleSide });
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
  const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
  disposables.push(treeMat, shrubMat, rockMat, propMat);
  const groups = new Map();
  const addInst = (o) => {
    if (!hasSpecies(o.kind)) return;
    const info = SPECIES_INFO[o.kind];
    const seed = o.seed ?? hashStr(o.kind + o.x.toFixed(1) + o.y.toFixed(1));
    const variant = info ? seed % info.v : 0;
    const lod = !!o.auto && (OBJ[o.kind]?.cat === 'tree' || OBJ[o.kind]?.cat === 'shrub') && o.kind !== 'reeds';
    const key = o.kind + ':' + variant + (lod ? ':lod' : '');
    if (!groups.has(key)) groups.set(key, { kind: o.kind, variant, lod, list: [] });
    groups.get(key).list.push({ ...o, seed });
  };
  for (const o of hole.objects) addInst(o);
  for (const o of world.decor) addInst(o);
  for (const o of world.farTrees || []) addInst(o);
  const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), vS = new THREE.Vector3(), vP = new THREE.Vector3(), yAx = new THREE.Vector3(0, 1, 0), cTmp = new THREE.Color();
  for (const g of groups.values()) {
    const geo = speciesGeometry(g.kind, g.variant, { fall: !!C.fall, lod: g.lod });
    const def = OBJ[g.kind];
    const cat = def?.cat;
    const mat = cat === 'tree' ? treeMat : cat === 'shrub' ? shrubMat : cat === 'rock' ? rockMat : propMat;
    const mesh = new THREE.InstancedMesh(geo, mat, g.list.length);
    const tiny = ['stake', 'plate', 'lily', 'teemarker', 'rake', 'flowers'].includes(g.kind);
    mesh.castShadow = !tiny && quality !== 'low'; mesh.receiveShadow = true;
    if (mat === treeMat || mat === shrubMat) mesh.customDepthMaterial = foliageDepthMaterial();
    g.list.forEach((o, i) => {
      const s = o.s || 1;
      let h = world.heightAt(o.x, o.y);
      if (g.kind === 'lily') h = (world.waterAt(o.x, o.y) || h) + 0.02;
      else if (g.kind === 'plate') h += 0.005;
      else if (cat === 'tree' || cat === 'rock') h -= 0.15 * s;
      qt.setFromAxisAngle(yAx, o.r || 0);
      m4.compose(vP.set(o.x, h, -o.y), qt, vS.set(s, s, s));
      mesh.setMatrixAt(i, m4);
      const rnd = mulberry32(o.seed || i);
      if (o.color || o.set) cTmp.set(o.color || ({ black: '#202020', blue: '#2a62d8', white: '#f5f5f5', gold: '#e8b830', red: '#d23a2e' })[o.set] || '#fff');
      else if (cat === 'tree' || cat === 'shrub') { const v = 0.82 + rnd() * 0.3; cTmp.setRGB(v * (0.95 + rnd() * 0.1), v, v * (0.9 + rnd() * 0.15)); }
      else cTmp.setRGB(1, 1, 1);
      mesh.setColorAt(i, cTmp);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
  // Grass blades follow the camera and read their color from the painted ground
  const grass = buildGrass(scene, world, tex, shared, quality, disposables);
  // Fountains
  const fountains = world.decor.filter((d) => d.kind === 'fountain');
  for (const f of fountains) scene.add(makeFountain(f, disposables));

  // Pin, cup, ball ------------------------------------------------------------------------------
  const pinH = world.heightAt(world.pin.x, world.pin.y);
  const pinGroup = new THREE.Group(); pinGroup.position.set(world.pin.x, pinH, -world.pin.y);
  const n = world.normalAt(world.pin.x, world.pin.y);
  const cupGeo = new THREE.CircleGeometry(0.054, 24).rotateX(-Math.PI / 2);
  const cup = new THREE.Mesh(cupGeo, new THREE.MeshBasicMaterial({ color: 0x0b0b0b, polygonOffset: true, polygonOffsetFactor: -2 }));
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.046, 0.054, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf2f2f2, polygonOffset: true, polygonOffsetFactor: -3 }));
  const cupHolder = new THREE.Group();
  cupHolder.quaternion.setFromUnitVectors(yAx, new THREE.Vector3(n[0], n[2], -n[1]));
  cupHolder.position.y = 0.004; cupHolder.add(cup, ring); pinGroup.add(cupHolder);
  const cupGlow = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.2, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
  cupGlow.visible = false; cupHolder.add(cupGlow);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.3, 8).translate(0, 1.15, 0), new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.4 }));
  pole.castShadow = true;
  const poleBand = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.3, 8).translate(0, 0.15, 0), new THREE.MeshStandardMaterial({ color: 0x222222 }));
  const flagGeo = new THREE.PlaneGeometry(0.55, 0.36, 12, 4).translate(0.275, 0, 0);
  const flagBase = flagGeo.attributes.position.array.slice();
  const flagMat = new THREE.MeshStandardMaterial({ color: opts.flagColor || 0xf2c41a, side: THREE.DoubleSide, roughness: 0.8 });
  const flag = new THREE.Mesh(flagGeo, flagMat); flag.position.y = 2.1; flag.castShadow = true;
  const flagPivot = new THREE.Group(); flagPivot.add(flag);
  const flagStick = new THREE.Group(); flagStick.add(pole, poleBand, flagPivot);
  pinGroup.add(flagStick);
  scene.add(pinGroup);
  disposables.push(cupGeo, flagGeo, pole.geometry);

  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.034, 20, 14), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, emissive: 0x222222 }));
  scene.add(ball);
  // faint copy drawn over everything, so a ball in flight still shows behind a hill or a rock
  const ballGhost = new THREE.Mesh(ball.geometry, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
  ballGhost.renderOrder = 7; ballGhost.visible = false; ball.add(ballGhost);
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.05, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
  scene.add(ballShadow);

  // overlays
  const tracer = new Ribbon(900, 0xffffff, { width: 0.004, grow: 0.0034, alphaFn: (t) => 0.1 + 0.8 * t });
  const aimArc = new Ribbon(200, 0xffffff, { width: 0, grow: 0.0021, alphaFn: (t, i) => (i % 2 ? 0.0 : 0.85) * (1 - t * 0.4) });
  const puttLine = new Ribbon(400, 0xffffff, { width: 0.012, grow: 0.0008, flat: true, alphaFn: (t, i) => ((i >> 1) % 2 ? 0.0 : 0.9) * (1 - t * 0.7) });
  scene.add(tracer.mesh, aimArc.mesh, puttLine.mesh);
  const target = new THREE.Group();
  const tRing = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, fog: false, toneMapped: false }));
  const tDot = new THREE.Mesh(new THREE.CircleGeometry(0.16, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd34a, transparent: true, opacity: 0.95, depthWrite: false, fog: false, toneMapped: false }));
  const tRing2 = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.46, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd34a, transparent: true, opacity: 0.7, depthWrite: false, fog: false, toneMapped: false }));
  target.add(tRing, tRing2, tDot); target.renderOrder = 6;
  for (const c of target.children) { c.renderOrder = 6; c.material.depthTest = false; }
  scene.add(target);

  // golfer
  const golfer = buildGolfer(getSettings().golfer);
  scene.add(golfer.group);
  let poseA = null, golferKey = '', shadowDirty = true, shadowReady = false;
  const pose0 = golfer.pose, club0 = golfer.setClub;
  golfer.pose = (a, o) => { if (a !== poseA) { poseA = a; shadowDirty = true; } pose0(a, o); };
  golfer.setClub = (id) => { shadowDirty = true; club0(id); };
  const fwd = new THREE.Vector3(), aimAt = new THREE.Vector3(), shC = shared.shadowCenter.value;

  // Green reading grid
  let grid = null;
  function setGreenGrid(green) {
    if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); grid = null; }
    if (!green) return;
    grid = buildGreenGrid(world, green);
    scene.add(grid);
  }

  const windVec = opts.wind ? new THREE.Vector2(opts.wind.x, -opts.wind.y) : new THREE.Vector2(0.5, 0);
  shared.wind.value.copy(windVec).multiplyScalar(0.25);
  flagPivot.rotation.y = Math.atan2(-windVec.y, windVec.x); // the flag streams the way the wind blows
  const ws = windVec.length();

  let clearOn = 0, clearLens = 0;
  function setClearing(on, lens) { clearOn = on; clearLens = lens; }

  function update(dt, t, camera, focus) {
    if (madeIn !== engine.context) { bakeSky(); treeShade.redraw(); shadowDirty = true; }
    shared.time.value = t;
    sky.position.copy(camera.position);
    camera.updateMatrixWorld();
    const bv = fwd.copy(ball.position).applyMatrix4(camera.matrixWorldInverse);
    shared.ballView.value.set(bv.x, bv.y, bv.z, clearOn); shared.lensClear.value = clearLens;
    shared.sunView.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);
    // flag wave
    const P = flagGeo.attributes.position.array;
    const amp = 0.02 + Math.min(0.12, ws * 0.012), speed = 4 + ws * 1.2;
    for (let i = 0; i < P.length; i += 3) {
      const x = flagBase[i];
      P[i + 2] = Math.sin(x * 9 - t * speed) * amp * (x / 0.55) + Math.sin(x * 17 - t * speed * 1.7) * amp * 0.3 * (x / 0.55);
      P[i + 1] = flagBase[i + 1] - x * Math.max(0, 0.25 - ws * 0.03);
    }
    flagGeo.attributes.position.needsUpdate = true;
    flagGeo.computeVertexNormals();
    grass.update(camera);
    if (focus) {
      // center the shadow area ahead of the view; re-render it only when something changed
      camera.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq() > 1e-6) fwd.normalize();
      aimAt.copy(focus).addScaledVector(fwd, 32);
      if (!shadowReady || aimAt.distanceToSquared(shC) > 100) {
        shC.copy(aimAt); shadowDirty = true; shadowReady = true;
        sun.target.position.copy(shC);
        sun.position.copy(shC).addScaledVector(sunDir, 300);
        sun.target.updateMatrixWorld();
      }
      const gp = golfer.group.position, key = `${golfer.group.visible}${gp.x.toFixed(2)},${gp.z.toFixed(2)},${golfer.group.rotation.y.toFixed(3)},${flagStick.visible}`;
      if (key !== golferKey) { golferKey = key; shadowDirty = true; }
    }
    if (shadowDirty) { shadowDirty = false; engine.renderer.shadowMap.needsUpdate = true; }
    tracer.update(camera); aimArc.update(camera); puttLine.update(camera);
    if (grid) grid.material.uniforms.uTime.value = t;
    for (const f of fountains) if (f.mat) f.mat.uniforms.uTime.value = t;
  }
  function dispose() {
    for (const d of disposables) d.dispose?.();
    scene.traverse((o) => { if (o.isInstancedMesh) o.dispose(); else o.geometry?.dispose(); o.skeleton?.dispose(); });
    sun.dispose(); // frees the shadow map, the largest single texture in the game
    if (grid) { grid.geometry.dispose(); grid.material.dispose(); }
    tracer.geo.dispose(); aimArc.geo.dispose(); puttLine.geo.dispose();
  }
  return { scene, env, sun, sunDir, update, dispose, setClearing, ball, ballGhost, ballShadow, tracer, aimArc, puttLine, target, golfer, setGreenGrid, pinGroup, flagStick, terrain, cupGlow, setNearGrass: grass.setBall, setDetail: grass.setDensity };
}

function makeFountain(f, disposables) {
  const N = 500, g = new THREE.BufferGeometry();
  const p = new Float32Array(N * 3), a = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) { a[i * 4] = Math.random(); a[i * 4 + 1] = Math.random() * 6.28; a[i * 4 + 2] = 5 + Math.random() * 2.5; a[i * 4 + 3] = 0.5 + Math.random() * 1.2; }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aP', new THREE.BufferAttribute(a, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `attribute vec4 aP; uniform float uTime; varying float vA;
      void main(){ float t = fract(uTime*0.55 + aP.x); float vy = aP.z; float r = aP.w * t;
      vec3 pos = vec3(cos(aP.y)*r, vy*t - 4.9*t*t*1.6, sin(aP.y)*r);
      vA = 1.0 - t; vec4 mv = modelViewMatrix * vec4(pos,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(140.0 / -mv.z, 1.0, 9.0); }`,
    fragmentShader: `varying float vA; void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard; gl_FragColor = vec4(0.85,0.93,1.0, (0.5 - d) * 1.2 * vA); }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.position.set(f.x, f.level, -f.y); pts.frustumCulled = false;
  f.mat = mat;
  disposables.push(g, mat);
  return pts;
}

function buildGreenGrid(world, green) {
  const poly = green.poly;
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const p of poly) { bx0 = Math.min(bx0, p[0]); bx1 = Math.max(bx1, p[0]); by0 = Math.min(by0, p[1]); by1 = Math.max(by1, p[1]); }
  bx0 -= 3; by0 -= 3; bx1 += 3; by1 += 3;
  const res = 0.5, nx = Math.ceil((bx1 - bx0) / res) + 1, ny = Math.ceil((by1 - by0) / res) + 1;
  const pos = new Float32Array(nx * ny * 3), sl = new Float32Array(nx * ny * 3);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = bx0 + i * res, y = by0 + j * res, k = j * nx + i;
    const h = world.heightAt(x, y);
    const e = 0.4;
    const gx = (world.heightAt(x + e, y) - world.heightAt(x - e, y)) / (2 * e), gy = (world.heightAt(x, y + e) - world.heightAt(x, y - e)) / (2 * e);
    pos.set([x, h + 0.025, -y], k * 3);
    const inside = pointInPoly(x, y, poly) ? 1 : 0;
    sl.set([gx, -gy, inside], k * 3);
  }
  // soften mask
  const ix = [];
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; ix.push(a, b, d, a, d, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSlope', new THREE.BufferAttribute(sl, 3)); g.setIndex(ix);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `attribute vec3 aSlope; varying vec3 vS; varying vec2 vXZ; void main(){ vS = aSlope; vXZ = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uTime; varying vec3 vS; varying vec2 vXZ;
      void main(){
        vec2 g = vS.xy; float s = length(g) * 100.0;
        vec2 q = vXZ / 1.0; vec2 w = abs(fract(q - 0.5) - 0.5) / (fwidth(q) * 1.6); float line = 1.0 - min(min(w.x, w.y), 1.0);
        vec3 c = s < 1.0 ? mix(vec3(0.35,0.65,1.0), vec3(0.45,1.0,0.6), s) : s < 2.5 ? mix(vec3(0.45,1.0,0.6), vec3(1.0,0.9,0.3), (s-1.0)/1.5) : mix(vec3(1.0,0.9,0.3), vec3(1.0,0.32,0.22), clamp((s-2.5)/2.0,0.0,1.0));
        vec2 d = normalize(-g + vec2(1e-6));
        float along = dot(vXZ, d), across = dot(vXZ, vec2(-d.y, d.x));
        vec2 cell = vec2(fract(along * 1.0 - uTime * (0.25 + s * 0.18)) - 0.5, fract(across * 1.0) - 0.5);
        float dotv = smoothstep(0.13, 0.04, length(cell * vec2(0.7, 1.0)));
        float a = (line * 0.7 + dotv * 0.9) * vS.z;
        gl_FragColor = vec4(mix(vec3(1.0), c, 0.85), a);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat); mesh.renderOrder = 4;
  return mesh;
}

// Far surroundings ------------------------------------------------------------------------------------
function buildFar(scene, world, env, disposables, quality) {
  const C = world.climate, hole = world.hole;
  const { x0, y0, x1, y1 } = world;
  const rnd = mulberry32(hole.terrain.seed + 5);
  const D = [0, 8, 20, 36, 56, 80, 110, 150, 200, 260, 340, 440, 570, 740, 960, 1250, 1650, 2200, 3000, 4200];
  const perim = 2 * ((x1 - x0) + (y1 - y0));
  const N = Math.ceil(perim / 12);
  const back = C.backdrop;
  const clampDom = (x, y) => [clamp(x, x0, x1), clamp(y, y0, y1)];
  const amp = { hills: 18, mountains: 45, mesas: 6, volcano: 22, ocean: 5 }[back] ?? 12;
  const oceanSide = back === 'ocean' || back === 'volcano' ? (hole.terrain.seed % 2 ? 1 : -1) : 0;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const heightFar = (x, y, d) => {
    const [px, py] = clampDom(x, y);
    let h = world.plane(px, py) + fbm(x / 160, y / 160, 3, 4) * amp * smoothstep(0, 220, d) + fbm(x / 40, y / 40, 8, 2) * 2 * smoothstep(0, 60, d);
    if (back === 'mountains') h += Math.max(0, fbm(x / 500, y / 500, 11, 3)) * 160 * smoothstep(300, 1500, d);
    if (oceanSide && (x - cx) * oceanSide > 0) h = h * (1 - smoothstep(60, 260, d)) + (-6) * smoothstep(60, 260, d);
    return h;
  };
  const pts = [], cols = [];
  const ground = new THREE.Color(hole.ground === 'native' ? C.c.native : C.c.rough);
  const far = new THREE.Color(hole.ground === 'native' ? C.c.native : C.c.deep);
  const perimPt = (u, d) => {
    const ax0 = x0 - d, ax1 = x1 + d, ay0 = y0 - d, ay1 = y1 + d;
    const w = ax1 - ax0, h = ay1 - ay0, L = 2 * (w + h);
    let s = u * L;
    if (s < w) return [ax0 + s, ay0]; s -= w;
    if (s < h) return [ax1, ay0 + s]; s -= h;
    if (s < w) return [ax1 - s, ay1]; s -= w;
    return [ax0, ay1 - s];
  };
  // inner ring must hit domain corners exactly: sample u from perimeter positions of the domain
  const us = [];
  const W0 = x1 - x0, H0 = y1 - y0, L0 = 2 * (W0 + H0);
  const pushSide = (len, n) => { for (let i = 0; i < n; i++) us.push((us.length ? 0 : 0) + 0); void len; };
  void pushSide;
  const corners = [0, W0 / L0, (W0 + H0) / L0, (2 * W0 + H0) / L0, 1];
  for (let c = 0; c < 4; c++) {
    const a = corners[c], b = corners[c + 1], n = Math.max(2, Math.round((b - a) * N));
    for (let i = 0; i < n; i++) us.push(a + (b - a) * (i / n));
  }
  const M = us.length;
  for (let k = 0; k < D.length; k++) {
    for (let i = 0; i < M; i++) {
      const [x, y] = perimPt(us[i], D[k]);
      const h = heightFar(x, y, D[k]);
      pts.push(x, h, -y);
      const t = clamp(D[k] / 400, 0, 1);
      const c = ground.clone().lerp(far, t * 0.6).multiplyScalar(0.92 + fbm(x / 60, y / 60, 4, 2) * 0.16);
      if (oceanSide && (x - cx) * oceanSide > 0 && h < -1) c.set(C.c.native);
      cols.push(c.r, c.g, c.b);
    }
  }
  const ix = [];
  for (let k = 0; k < D.length - 1; k++) for (let i = 0; i < M; i++) {
    const a = k * M + i, b = k * M + ((i + 1) % M), c = (k + 1) * M + i, d = (k + 1) * M + ((i + 1) % M);
    ix.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(ix); g.computeVertexNormals();
  // make sure faces point up
  const nrm = g.attributes.normal;
  let upCount = 0;
  for (let i = 0; i < nrm.count; i++) upCount += nrm.getY(i);
  if (upCount < 0) { for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.setIndex(ix); g.computeVertexNormals(); }
  const mat = farGroundMaterial(hole.ground !== 'native');
  const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true;
  scene.add(mesh); disposables.push(g, mat);

  // ocean
  if (oceanSide) {
    const og = new THREE.PlaneGeometry(9000, 9000, 1, 1).rotateX(-Math.PI / 2);
    const wc = WATER_COLORS[C.water] || WATER_COLORS.blue;
    const om = new THREE.Mesh(og, waterMaterial(env, wc.shallow, wc.deep, 1, 0.02));
    om.position.set(cx + oceanSide * (4500 + (x1 - x0) / 2 + 120), -2.2, -cy);
    scene.add(om); disposables.push(og, om.material);
  }
  // far trees
  const kinds = C.surround;
  const trees = [];
  const count = quality === 'low' ? 100 : quality === 'medium' ? 200 : 300;
  const dens = C.surroundDensity;
  for (let i = 0; i < count * dens; i++) {
    const u = rnd(), d = 4 + Math.pow(rnd(), 1.6) * 320;
    const [x, y] = perimPt(u, d);
    if (oceanSide && (x - cx) * oceanSide > 0 && d > 70) continue;
    if (fbm(x / 70, y / 70, 17, 2) < -0.2) continue;
    trees.push({ kind: kinds[Math.floor(rnd() * kinds.length)], x, y, s: 0.9 + rnd() * 0.6, r: rnd() * 6.28, seed: Math.floor(rnd() * 1e6), h: heightFar(x, y, d) });
  }
  const groups = new Map();
  for (const t of trees) { const info = SPECIES_INFO[t.kind]; const v = info ? t.seed % info.v : 0; const k = t.kind + v; if (!groups.has(k)) groups.set(k, { kind: t.kind, v, list: [] }); groups.get(k).list.push(t); }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), yAx = new THREE.Vector3(0, 1, 0), vp = new THREE.Vector3(), vs = new THREE.Vector3();
  const tmat = swayMaterial({ amp: 0.008, base: 2 });
  disposables.push(tmat);
  for (const gr of groups.values()) {
    const geo = speciesGeometry(gr.kind, gr.v, { fall: !!C.fall, lod: true });
    if (!geo) continue;
    const im = new THREE.InstancedMesh(geo, OBJ[gr.kind]?.cat === 'rock' ? new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }) : tmat, gr.list.length);
    const tc = new THREE.Color();
    gr.list.forEach((t, i) => {
      q.setFromAxisAngle(yAx, t.r); m4.compose(vp.set(t.x, t.h - 0.2, -t.y), q, vs.set(t.s, t.s, t.s)); im.setMatrixAt(i, m4);
      const v = 0.8 + (t.seed % 100) / 330; tc.setRGB(v, v * (0.97 + (t.seed % 7) / 100), v * 0.95); im.setColorAt(i, tc);
    });
    im.computeBoundingSphere();
    scene.add(im);
  }
  // distant landscape: a ring-shaped heightfield (ridges, rock, snow, forest) with baked sun shading;
  // fog supplies aerial perspective so ranges fade into the haze
  const segs = 384, rows = 14, R0 = 1500, R1 = 3100;
  const sunDirX = env.sunDir.x, sunDirY = env.sunDir.y, sunDirZ = env.sunDir.z;
  const ridged = (x, y, s) => 1 - Math.abs(fbm(x, y, s, 4));
  const isOcean = (a) => oceanSide && Math.cos(a) * oceanSide > 0.12;
  const heightAt = (a, t) => {
    const ca = Math.cos(a), sa = Math.sin(a);
    const X = ca * (2 + t * 1.5), Y = sa * (2 + t * 1.5);
    const rise = smoothstep(0, 0.55, t);
    if (isOcean(a)) return -30;
    if (back === 'mountains') return rise * (120 + Math.max(0, fbm(X * 0.9, Y * 0.9, 21, 4) + 0.35) * 820 + ridged(X * 3, Y * 3, 22) * 260 * t);
    if (back === 'mesas') {
      const m = fbm(X * 1.2, Y * 1.2, 23, 3) + (t - 0.5) * 0.25;
      const plateau = smoothstep(-0.02, 0.06, m) * (150 + fbm(X * 3, Y * 3, 4, 2) * 30) + smoothstep(0.18, 0.24, m) * 70;
      return rise * (20 + plateau + Math.max(0, fbm(X * 6, Y * 6, 8, 3)) * 25);
    }
    if (back === 'volcano') {
      const va = oceanSide > 0 ? Math.PI : 0;
      const dA = Math.abs(((a - va) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
      const cone = Math.max(0, 1 - Math.hypot(dA / 0.55, (t - 0.6) / 0.45)) ** 1.2 * 720;
      return rise * (40 + cone + fbm(X * 3, Y * 3, 9, 4) * 60 + ridged(X * 5, Y * 5, 3) * 40);
    }
    if (back === 'ocean') return rise * (25 + fbm(X * 2.5, Y * 2.5, 5, 3) * 40);
    return rise * (40 + (fbm(X * 1.4, Y * 1.4, 25, 4) + 0.4) * 140 + fbm(X * 6, Y * 6, 26, 2) * 20);
  };
  const bp = new Float32Array((segs + 1) * rows * 3), hgts = new Float32Array((segs + 1) * rows);
  for (let i = 0; i <= segs; i++) for (let r = 0; r < rows; r++) {
    const a = (i / segs) * Math.PI * 2, t = r / (rows - 1), rad = R0 + (R1 - R0) * t;
    const hgt = heightAt(a, t) - 40 * (1 - t);
    const k = i * rows + r;
    hgts[k] = hgt;
    bp.set([cx + Math.cos(a) * rad, hgt, -cy + Math.sin(a) * rad], k * 3);
  }
  const bi = [];
  for (let i = 0; i < segs; i++) for (let r = 0; r < rows - 1; r++) {
    const a = i * rows + r, b = (i + 1) * rows + r;
    bi.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.BufferAttribute(bp, 3)); bg.setIndex(bi);
  bg.computeVertexNormals();
  const BN = bg.attributes.normal, bc = new Float32Array(bp.length);
  const P = {
    mountains: { low: '#2e4a33', mid: '#646b70', high: '#8a9096', snow: '#f2f5f8' },
    mesas: { low: '#8f6e54', mid: '#97705a', high: '#b8977a', snow: '#ab8567' },
    volcano: { low: '#2f5530', mid: '#3d6638', high: '#55704a', snow: '#6a6458' },
    ocean: { low: '#7d9450', mid: '#8fa262', high: '#a8ad78', snow: '#a8ad78' },
    hills: { low: '#3a5a32', mid: C.fall ? '#7d5a38' : '#46663a', high: C.fall ? '#8f7444' : '#55744a', snow: '#5d7a4f' },
  }[back] || { low: '#3a5a32', mid: '#46663a', high: '#55744a', snow: '#5d7a4f' };
  const cl = { low: new THREE.Color(P.low), mid: new THREE.Color(P.mid), high: new THREE.Color(P.high), snow: new THREE.Color(P.snow) };
  const tc = new THREE.Color();
  for (let k = 0; k < hgts.length; k++) {
    const hgt = hgts[k], ny = BN.getY(k);
    const x = bp[k * 3], z = bp[k * 3 + 2];
    const n1 = fbm(x / 140, z / 140, 41, 3);
    if (back === 'mountains') {
      const snowline = 560 + n1 * 140;
      if (hgt > snowline && ny > 0.45) tc.copy(cl.snow);
      else if (hgt > 260 + n1 * 80) tc.copy(cl.mid).lerp(cl.high, smoothstep(260, 700, hgt));
      else tc.copy(cl.low).lerp(cl.mid, smoothstep(120, 300, hgt));
    } else if (back === 'mesas') {
      tc.copy(cl.mid).lerp(cl.high, 0.5 + 0.5 * Math.sin(hgt * 0.09 + n1 * 2));
      if (ny > 0.85) tc.lerp(cl.low, 0.4);
    } else tc.copy(cl.low).lerp(cl.mid, smoothstep(30, 140, hgt) + n1 * 0.3).lerp(cl.high, ny > 0.9 ? 0.25 : 0);
    // baked lighting: sun diffuse + sky fill
    const lit = Math.max(0, BN.getX(k) * sunDirX + BN.getY(k) * sunDirY + BN.getZ(k) * sunDirZ);
    tc.multiplyScalar(0.42 + lit * 0.85 + ny * 0.12);
    bc.set([tc.r, tc.g, tc.b], k * 3);
  }
  bg.setAttribute('color', new THREE.BufferAttribute(bc, 3));
  const bmat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true });
  const bmesh = new THREE.Mesh(bg, bmat);
  scene.add(bmesh); disposables.push(bg, bmat);
}
