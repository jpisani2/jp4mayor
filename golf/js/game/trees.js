// Trees and shrubs: the leaf materials, and the switching between near, middle and far versions of each plant.
import * as THREE from 'three';
import { OBJ, S } from '../core/data.js';
import { mulberry32 } from '../core/util.js';
import { speciesGeometry, SPECIES_INFO, foliageTexture } from './models.js';

// Leaf sprays (models.js, GeoBuilder.card) open out toward the viewer here, so no spray is ever seen edge-on or
// smeared. `toward` is the direction to the viewer in view space. They rustle a little in the wind.
const openCards = (toward, after = '') => `
  vec4 mvPosition = vec4(transformed, 1.0);
  float cardK = 1.0;
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
    cardK = length(instanceMatrix[1].xyz);
  #endif
  mvPosition = modelViewMatrix * mvPosition;
  vec3 cardOff = vec3(0.0);
  float cardR = length(aCorner);
  if (cardR > 0.0) {
    vec3 cf = ${toward}, cr = normalize(cross(viewMatrix[1].xyz, cf) + vec3(1e-4, 0.0, 0.0)), cu = cross(cf, cr);
    vec2 co = aCorner * cardK;
    ${after}
    cardOff = cr * co.x + cu * co.y;
    mvPosition.xyz += cardOff;
  }
  gl_Position = projectionMatrix * mvPosition;`;

// Leaves overlap many times over, so their light is worked out the cheap way: four shadow samples and not 25, and
// one look-up of the sky's light. On something this rough and busy the difference can't be seen.
const leafShadow = THREE.ShaderChunk.shadowmap_pars_fragment.replace('#if defined( SHADOWMAP_TYPE_PCF )', `#if 1
      vec2 tx = 1.2 / shadowMapSize;
      shadow = 0.25 * (texture2DCompare(shadowMap, shadowCoord.xy + tx * vec2(-0.4, -1.0), shadowCoord.z) + texture2DCompare(shadowMap, shadowCoord.xy + tx * vec2(1.0, -0.4), shadowCoord.z)
        + texture2DCompare(shadowMap, shadowCoord.xy + tx * vec2(0.4, 1.0), shadowCoord.z) + texture2DCompare(shadowMap, shadowCoord.xy + tx * vec2(-1.0, 0.4), shadowCoord.z));
    #elif defined( SHADOWMAP_TYPE_PCF )`);
const leafSky = `#if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
  iblIrradiance += getIBLIrradiance(geometryNormal);
  radiance += iblIrradiance * RECIPROCAL_PI;
#endif`;

// Foliage: leaf-atlas texture with alpha-to-coverage edges, wind sway and light glowing through leaves
export function foliageMaterial(shared, opts) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: opts.rough ?? 0.78, metalness: 0, side: THREE.DoubleSide,
    map: foliageTexture(), alphaTest: 0.42, alphaToCoverage: true,
  });
  const sway = { value: opts.amp }, base = { value: opts.base };
  const trans = { value: opts.trans ?? 0.45 };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.time; sh.uniforms.uWind = shared.wind; sh.uniforms.uSway = sway; sh.uniforms.uSwayBase = base;
    sh.uniforms.uSunView = shared.sunView; sh.uniforms.uSunCol = shared.sunCol; sh.uniforms.uTrans = trans;
    sh.uniforms.uBall = shared.ballView; sh.uniforms.uLens = shared.lensClear;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <shadowmap_pars_fragment>', leafShadow).replace('#include <lights_fragment_maps>', leafSky)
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
          // boughs seen edge-on would show up as thin spikes: fade them (bark lives below v = 0.25)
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
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aCorner; uniform vec3 uSunView; uniform float uTime; uniform vec2 uWind; uniform float uSway; uniform float uSwayBase;')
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
      transformed.z += (uWind.y * (0.5 + gu * 0.5) + gu * 0.18 * (0.3 + wl)) * swh * uSway;`)
      .replace('#include <project_vertex>', openCards('normalize(-mvPosition.xyz)', `
        float fl = sin(uTime * 3.1 + position.x * 5.0 + position.z * 3.0 + ip.x) * min(0.09, 0.015 + 0.03 * wl);
        co = vec2(co.x - co.y * fl, co.y + co.x * fl);
        // each spray is rounded like a small dome, so a crown reads as many boughs and not one smooth ball
        vNormal = normalize(vNormal + (cr * co.x + cu * co.y) / (cardR * cardK) * 0.7 + cf * 0.12);`))
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        #if defined( USE_SHADOWMAP )
          // look the shadow up a little toward the sun, or every spray would lie half in its own shadow
          if (cardR > 0.0) worldPosition.xyz += (vec4(cardOff * 0.5 + uSunView * cardR * cardK * 0.75, 0.0) * viewMatrix).xyz;
        #endif`);
  };
  m.customProgramCacheKey = () => 'foliage';
  return m;
}
let depth = null;
function foliageDepth() {
  if (!depth) {
    depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: foliageTexture(), alphaTest: 0.5 });
    depth.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aCorner;').replace('#include <project_vertex>', openCards('vec3(0.0, 0.0, 1.0)'));
    };
  }
  return depth;
}

export const isPlant = (kind) => OBJ[kind]?.cat === 'tree' || OBJ[kind]?.cat === 'shrub';
// Meters from the camera at which a tree of normal size changes to its middle and far versions
const REACH = { high: [48, 120], medium: [32, 85], low: [0, 45] };
const SLACK = 1.12; // it changes back only once well inside, so nothing flickers at the line

// Ferns and low shrubs for the floor of a wood: only where several trees stand close together and nothing in play
// is near. They are scenery the ball passes through, and the ones around a ball are left out (setBall).
const FLOOR = { parkland: ['bush', 'fern', 'fern'], autumn: ['bush', 'bush', 'fern'], alpine: ['fern', 'bush'], tropical: ['fern', 'fern', 'bush'] };
const WILD = new Set([S.ROUGH, S.DEEP, S.NATIVE, S.OOB]);
export function undergrowth(world, plants) {
  const kinds = FLOOR[world.hole.climate], out = [];
  if (!kinds) return out;
  const cell = 11, grid = new Map(), id = (i, j) => i * 4096 + j;
  const trees = plants.filter((o) => OBJ[o.kind].cat === 'tree' && world.inDomain(o.x, o.y));
  for (const o of trees) { const k = id(Math.floor(o.x / cell), Math.floor(o.y / cell)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(o); }
  const clear = (x, y) => {
    if (!world.inDomain(x, y) || !WILD.has(world.surfAt(x, y)) || !Number.isNaN(world.waterAt(x, y))) return false;
    for (let a = 0; a < 6.2; a += 0.785) {
      const c = Math.cos(a), s = Math.sin(a), far = world.surfAt(x + c * 7, y + s * 7);
      if (world.surfAt(x + c * 1.8, y + s * 1.8) === S.PATH || (far !== S.PATH && !WILD.has(far))) return false;
    }
    return true;
  };
  for (const o of trees) {
    let near = 0;
    const ci = Math.floor(o.x / cell), cj = Math.floor(o.y / cell);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const p of grid.get(id(i, j)) || []) if (p !== o && Math.hypot(p.x - o.x, p.y - o.y) < cell) near++;
    if (near < 2) continue;
    const rnd = mulberry32(o.seed + 77);
    for (let k = Math.round(rnd() * 2.4); k > 0; k--) {
      const a = rnd() * Math.PI * 2, d = 1 + rnd() * 3.2, x = o.x + Math.cos(a) * d, y = o.y + Math.sin(a) * d;
      const kind = kinds[Math.floor(rnd() * kinds.length)], s = (kind === 'fern' ? 0.5 : 0.42) + rnd() * 0.35;
      if (out.length < 700 && clear(x, y)) out.push({ kind, x, y, h: world.heightAt(x, y) - 0.04, s, r: rnd() * 6.28, seed: Math.floor(rnd() * 1e6), low: true });
    }
  }
  return out;
}

// items: { kind, x, y, h (ground height), s, r, seed, low (undergrowth) }
export function buildForest(scene, shared, items, { fall, quality }) {
  const mats = { tree: foliageMaterial(shared, { amp: 0.012, base: 2 }), shrub: foliageMaterial(shared, { amp: 0.06, base: 0.25 }) };
  const groups = new Map(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), V = new THREE.Vector3(), c = new THREE.Color();
  for (const o of items) {
    const v = o.seed % SPECIES_INFO[o.kind].v, key = o.kind + v;
    if (!groups.has(key)) groups.set(key, { kind: o.kind, v, list: [] });
    const s = o.s || 1, rnd = mulberry32(o.seed), b = 0.82 + rnd() * 0.3, tree = OBJ[o.kind].cat === 'tree';
    c.setRGB(b * (0.95 + rnd() * 0.1), b, b * (0.9 + rnd() * 0.15));
    m4.compose(P.set(o.x, o.h - (tree ? 0.15 * s : 0), -o.y), q.setFromAxisAngle(up, o.r || 0), V.set(s, s, s));
    groups.get(key).list.push({ m: m4.toArray(), c: c.toArray(), x: o.x, z: -o.y, s: tree ? Math.max(0.6, s) : o.low ? 0.5 : 0.75, low: !!o.low, lv: -1, d: 0 });
  }
  for (const g of groups.values()) {
    const shrub = OBJ[g.kind].cat === 'shrub', geos = [0, 1, 2].map((lod) => speciesGeometry(g.kind, g.v, { fall, lod }));
    const size = (k) => geos[k].attributes.position.count;
    g.levels = size(1) < size(0) * 0.8 ? (size(2) < size(1) * 0.8 ? 3 : 2) : 1; // cacti and grasses are light enough as they are
    const sphere = new THREE.Sphere();
    g.meshes = geos.slice(0, g.levels).map((geo) => {
      const im = new THREE.InstancedMesh(geo, shrub ? mats.shrub : mats.tree, g.list.length);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(g.list.length * 3), 3);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.instanceColor.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = quality !== 'low' && g.kind !== 'flowers'; im.receiveShadow = true;
      im.customDepthMaterial = foliageDepth();
      scene.add(im);
      return im;
    });
    g.list.forEach((t, i) => g.meshes[0].setMatrixAt(i, m4.fromArray(t.m)));
    g.meshes[0].computeBoundingSphere(); sphere.copy(g.meshes[0].boundingSphere);
    for (const im of g.meshes) im.boundingSphere = sphere;
  }
  const last = new THREE.Vector3(1e9, 0, 0), reach = REACH[quality] || REACH.high;
  let near = 1, bx = 1e9, bz = 1e9;
  // Sorts the plants into their versions, nearest first (what is hidden behind them then costs little to draw).
  // Shadows need no redrawing for it: a tree throws nearly the same one at every level.
  function update(camera) {
    const p = camera.position;
    if (p.distanceToSquared(last) < 30) return;
    last.copy(p);
    for (const g of groups.values()) {
      const n = [0, 0, 0];
      for (const t of g.list) {
        const d = t.d = Math.hypot(t.x - p.x, t.z - p.z), far = d / t.s;
        let lv = far < reach[0] * near ? 0 : far < reach[1] ? 1 : 2;
        if (t.lv >= 0 && lv < t.lv && far * SLACK > (lv ? reach[1] : reach[0] * near)) lv = t.lv;
        lv = Math.min(lv, g.levels - 1);
        t.lv = lv;
      }
      g.list.sort((a, b) => a.d - b.d);
      for (const t of g.list) {
        if (t.low && Math.hypot(t.x - bx, t.z - bz) < 2.4) continue;
        const im = g.meshes[t.lv], k = n[t.lv]++;
        im.instanceMatrix.array.set(t.m, k * 16); im.instanceColor.array.set(t.c, k * 3);
      }
      g.meshes.forEach((im, k) => { im.count = n[k]; im.visible = n[k] > 0; im.instanceMatrix.needsUpdate = im.instanceColor.needsUpdate = true; });
    }
  }
  return {
    update,
    setDetail(k) { near = 0.5 + 0.5 * k; last.x = 1e9; }, // the frame-rate watch (engine.js) asks for less when a phone struggles
    setBall(x, y) { bx = x; bz = -y; last.x = 1e9; },
    dispose() { mats.tree.dispose(); mats.shrub.dispose(); },
  };
}
