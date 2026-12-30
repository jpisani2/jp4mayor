// Ground rendering: photographed turf/sand detail over the painted hole map, camera-following
// grass blades, and long-range tree shadows.
import * as THREE from 'three';
import { S, OBJ } from '../core/data.js';
import { mulberry32, fbm, polyBBox, distToSeg, clamp } from '../core/util.js';
import { shapePoly } from '../core/hole.js';
import { rasterPoly } from '../core/compile.js';
import { tex } from './assets.js';
import { REG, tuftGeometry, foliageTexture } from './models.js';

const MAX_BLADE = 0.6; // meters represented by a full red channel in the grass map
const GRASS_TINT = 'vec3(1.06, 0.93, 0.74)'; // skylight is blue; sunlit turf photographs yellower than its paint color

// Terrain material --------------------------------------------------------------------------
// Sand and cart paths meet the grass along exact edges: `edge` holds the distance to the nearest one, which
// stays sharp however close the camera gets. Bunkers are also drawn sunken by the height of their lip. Each
// point follows the line of sight down into the bunker until it meets sand, or the turf face on the far side.
// Only the picture changes; the ball still plays off the same ground.
export function terrainMaterial(map, mask, treeShade, shared, { edge, soil, sunDir, world }) {
  const damp = new THREE.Color(soil); damp.multiplyScalar(0.08 / Math.max(0.02, damp.r * 0.21 + damp.g * 0.72 + damp.b * 0.07)); // freshly cut soil is dark, whatever its color
  const m = new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uTurf: { value: tex.turf }, uRough: { value: tex.rough }, uTurfN: { value: tex.turfN }, uRoughN: { value: tex.roughN }, uSandN: { value: tex.sandN },
      uMask: { value: mask.tex }, uMaskXf: { value: mask.xf }, uShade: { value: treeShade }, uShCenter: shared.shadowCenter,
      uEdge: { value: edge.tex }, uEdgeXf: { value: edge.xf }, uSoil: { value: damp },
      uSunH: { value: new THREE.Vector3(sunDir.x, sunDir.z, 0).normalize().setZ(Math.hypot(sunDir.x, sunDir.z) / Math.max(0.05, sunDir.y)) },
      uDom: { value: new THREE.Vector4(world.x0, world.y0, world.x1 - world.x0, world.y1 - world.y0) },
    });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP;
        uniform sampler2D uTurf, uRough, uTurfN, uRoughN, uSandN, uMask, uShade;
        uniform sampler2D uEdge; uniform vec4 uMaskXf, uEdgeXf, uDom; uniform vec3 uShCenter, uSoil, uSunH;
        // x: meters inside (+) or outside (-) the nearest edge, y: lip height, or below 0 for a path
        vec2 edgeAt(vec2 p) { return textureLod(uEdge, (vec2(p.x, -p.y) - uEdgeXf.xy) / uEdgeXf.zw, 0.0).xy; }
        vec2 maskUv(vec2 p) { return vec2((p.x - uMaskXf.x) / uMaskXf.z, (-p.y - uMaskXf.y) / uMaskXf.w); }
        const vec3 TURF_MEAN = vec3(0.1353, 0.2359, 0.0265), ROUGH_MEAN = vec3(0.1271, 0.1609, 0.0345);
        // photo / its own average = variation around 1.0, so the painted map keeps control of color
        vec3 vary(vec3 c, vec3 mean, float chroma) { vec3 v = c / mean; return mix(vec3(dot(v, vec3(0.3, 0.6, 0.1))), min(v, vec3(3.0)), chroma); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 muv = maskUv(vWP.xz);
        vec4 msk = texture2D(uMask, muv);
        float camD = length(vWP - cameraPosition);
        vec2 gP = vWP.xz, gN = vec2(0.0);
        vec2 dX = dFdx(gP), dY = dFdy(gP);
        vec2 ed = edgeAt(gP), inward = vec2(0.0);
        float edW = max(fwidth(ed.x) * 0.7, 0.008), face = 0.0, lipShade = 1.0;
        if (ed.x > -0.95 && min(length(dX), length(dY)) < 0.4) {
          float lip = max(ed.y, 0.0), isPath = step(ed.y, -0.5);
          // grass grows unevenly over an edge
          float rag = clamp((textureLod(uRough, gP * 0.45, 5.0).g / ROUGH_MEAN.g - 1.0) * 0.16, -0.07, 0.09) * (1.0 - 0.75 * isPath);
          float d = ed.x + rag, dq = d, dep = 0.0;
          vec2 q = gP;
          if (lip > 0.02 && d > -edW) {
            vec3 N = inverseTransformDirection(normalize(vNormal), viewMatrix), V = normalize(cameraPosition - vWP);
            float vn = max(dot(V, N), 0.03);
            vec3 Vh = V - N * vn;
            float hl = max(length(Vh), 0.001), T = lip * hl / vn, t = 0.0, s = max(d, 0.0);
            vec2 go = -Vh.xz / hl;
            for (int i = 0; i < 6; i++) {
              t += max(s, 0.012);
              if (t >= T) break;
              s = edgeAt(gP + go * t).x + rag;
              if (s < 0.012) { face = 1.0; break; }
            }
            t = min(t, T); q = gP + go * t; dep = t / T; dq = edgeAt(q).x + rag;
          }
          inward = vec2(edgeAt(q + vec2(0.3, 0.0)).x, edgeAt(q + vec2(0.0, 0.3)).x) - edgeAt(q).x;
          inward /= max(length(inward), 0.0001);
          float inside = smoothstep(-edW, edW, d);
          // the painted map and the mask are blurred across the edge: read each side from a little further in
          vec2 toUv = vec2(1.0, -1.0) / uDom.zw, dxU = dX * toUv, dyU = dY * toUv;
          vec2 inP = q + inward * max(0.0, 0.55 - dq), outP = gP - inward * max(0.0, 0.55 + d);
          vec3 cIn = textureGrad(map, vMapUv + (inP - gP) * toUv, dxU, dyU).rgb, cOut = textureGrad(map, vMapUv + (outP - gP) * toUv, dxU, dyU).rgb;
          vec4 mOut = textureLod(uMask, maskUv(gP - inward * max(0.0, 1.0 + d)), 0.0);
          if (lip > 0.02) {
            cOut *= 1.0 - 0.22 * smoothstep(-0.3, 0.0, d); // the uncut collar is thicker, so darker
            // the lip shades the sand on its sunny side, and sand close under it gets less sky
            float reach = min(lip * uSunH.z, 1.9), sd = edgeAt(q + uSunH.xy * reach).x + rag;
            lipShade = mix(1.0, mix(0.4, 1.0, smoothstep(-0.03 - reach * 0.05, 0.05 + reach * 0.05, sd)) * mix(0.7, 1.0, smoothstep(0.0, lip * 2.5, dq)), inside * (1.0 - face));
          } else cIn *= mix(0.8, 1.0, smoothstep(0.0, 0.1, d));
          diffuseColor.rgb = mix(cOut, cIn, inside);
          msk = mix(mOut, vec4(0.0, 1.0 - isPath, isPath, 0.0), inside);
          if (face > 0.5) { // cut turf: roots and grass hanging over bare soil, or stacked sods on a tall one
            float along = dot(q, vec2(-inward.y, inward.x)), n = textureLod(uRough, vec2(along * 1.3, dep * lip * 0.9), 0.0).g / ROUGH_MEAN.g;
            vec3 turf = cOut * n, bare = mix(uSoil, vec3(dot(uSoil, vec3(0.33))), 0.3) * (0.95 + 0.9 * n);
            float sod = smoothstep(0.32, 0.5, abs(fract(dep * lip / 0.09 + n * 0.12) - 0.5));
            vec3 fc = lip > 0.3 ? mix(turf * 0.95, bare * 0.5, sod * 0.8) : mix(turf, bare, smoothstep(0.3, 0.75, dep + (n - 1.0) * 0.6));
            diffuseColor.rgb = mix(diffuseColor.rgb, fc * mix(1.1, 0.7, dep), inside);
            msk = mix(msk, vec4(0.0), inside);
          }
          face *= inside;
          if (inside > 0.5) gP = q;
        }
        const mat2 rot = mat2(0.799, 0.602, -0.602, 0.799);        vec2 gQ = rot * gP;
        vec3 det = vec3(1.0);
        if (msk.r > 0.01) {
          vec3 a = vec3(1.0), b = vec3(1.0); vec2 na = vec2(0.0), nb = vec2(0.0);
          if (msk.a > 0.01) {
            a = vary(textureGrad(uTurf, gP * 0.7, dX * 0.7, dY * 0.7).rgb, TURF_MEAN, 0.35);
            a *= mix(vec3(1.0), vary(textureGrad(uTurf, gQ * 0.13, rot * dX * 0.13, rot * dY * 0.13).rgb, TURF_MEAN, 0.3), 0.4);
            if (camD < 45.0) na = (textureGrad(uTurfN, gP * 0.7, dX * 0.7, dY * 0.7).xy * 2.0 - 1.0) * 0.55;
          }
          if (msk.a < 0.99) {
            b = vary(textureGrad(uRough, gP * 0.45, dX * 0.45, dY * 0.45).rgb, ROUGH_MEAN, 0.4);
            b *= vary(textureGrad(uRough, gQ * 0.07, rot * dX * 0.07, rot * dY * 0.07).rgb, ROUGH_MEAN, 0.35);
            if (camD < 60.0) nb = textureGrad(uRoughN, gP * 0.45, dX * 0.45, dY * 0.45).xy * 2.0 - 1.0;
          }
          det = mix(vec3(1.0), mix(b, a, msk.a), msk.r);
          gN = mix(nb, na, msk.a) * msk.r;
        }
        float hard = max(msk.g, msk.b);
        if (hard > 0.01) {
          vec2 s1 = textureGrad(uSandN, gP * 0.6, dX * 0.6, dY * 0.6).xy * 2.0 - 1.0;
          vec2 s2 = textureGrad(uSandN, gQ * 1.9, rot * dX * 1.9, rot * dY * 1.9).xy * 2.0 - 1.0;
          gN = mix(gN, (s1 * 1.1 + s2 * 0.6) * mix(0.35, 1.0, msk.g), hard);
        }
        if (msk.g > 0.01) { // sand: raked grain, damp patches, and a little less than paper white
          float gr = 1.0 + (gN.x + gN.y) * 0.5 * (1.0 - smoothstep(20.0, 70.0, camD));
          float damp = textureGrad(uRough, gQ * 0.09, rot * dX * 0.09, rot * dY * 0.09).g / ROUGH_MEAN.g;
          det = mix(det, vec3(0.8, 0.76, 0.68) * gr * mix(1.0, damp, 0.16), msk.g);
        }
        diffuseColor.rgb *= det * mix(vec3(1.0), ${GRASS_TINT}, msk.r) * lipShade;
        // tree shadows beyond the reach of the real-time shadow map
        diffuseColor.rgb *= 1.0 - texture2D(uShade, muv).r * 0.62 * smoothstep(52.0, 68.0, distance(vWP.xz, uShCenter.xz));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + mat3(viewMatrix) * vec3(gN.x, 0.0, gN.y) * (1.0 - smoothstep(25.0, 60.0, camD)));
        if (face > 0.0) normal = normalize(mix(normal, mat3(viewMatrix) * vec3(inward.x, 0.9, inward.y), face));`);
  };
  return m;
}

// The land beyond the hole: same turf photo at larger scales so it doesn't read as flat paint
export function farGroundMaterial(grassy) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRough = { value: tex.rough };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGP = transformed.xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vGP; uniform sampler2D uRough;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float fa = dot(texture2D(uRough, vGP * 0.45).rgb, vec3(2.36, 3.73, 2.9)), fb = dot(texture2D(uRough, vGP.yx * 0.043).rgb, vec3(2.36, 3.73, 2.9)), fc = dot(texture2D(uRough, vGP * 0.0061).rgb, vec3(2.36, 3.73, 2.9));
        diffuseColor.rgb *= fa * fb * mix(1.0, fc, 0.8) * ${grassy ? GRASS_TINT + ' * 0.88' : 'vec3(1.0)'};`);
  };
  m.customProgramCacheKey = () => 'far' + grassy;
  return m;
}

// Per-surface mask: R grass, G sand/waste, B hard path, A short-mown turf
export function surfaceMask(world) {
  const f = 2, w = Math.ceil(world.sw / f), h = Math.ceil(world.sh / f);
  const data = new Uint8Array(w * h * 4);
  const GRASS = new Set([S.ROUGH, S.DEEP, S.FIRSTCUT, S.OOB, S.FAIRWAY, S.TEE, S.FRINGE, S.GREEN, S.WATER]);
  const SHORT = new Set([S.FAIRWAY, S.TEE, S.FRINGE, S.GREEN, S.FIRSTCUT]);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const s = world.surf[Math.min(world.sh - 1, j * f) * world.sw + Math.min(world.sw - 1, i * f)];
    const k = (j * w + i) * 4;
    data[k] = GRASS.has(s) ? 255 : 0;
    data[k + 1] = s === S.BUNKER || s === S.NATIVE ? 255 : 0;
    data[k + 2] = s === S.PATH || s === S.MULCH ? 255 : 0;
    data[k + 3] = SHORT.has(s) ? 255 : 0;
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return { tex: t, xf: new THREE.Vector4(world.x0, world.y0, w * f * world.sr, h * f * world.sr) };
}

// Distance to the nearest sand or path edge (+ inside, - outside, up to 2 m either way) and how high the
// lip stands there; paths have no lip and are marked -1
export function edgeField(world) {
  const R = 2, res = 0.5, w = Math.ceil((world.x1 - world.x0) / res) + 1, h = Math.ceil((world.y1 - world.y0) / res) + 1;
  const D = new Float32Array(w * h).fill(-R), L = new Float32Array(w * h);
  for (const sh of world.hole.shapes) {
    const sand = sh.type === 'bunker' || sh.type === 'fbunker' || sh.type === 'pot';
    if (!sand && sh.type !== 'path') continue;
    const poly = shapePoly(sh); if (poly.length < 2) continue;
    const half = sand ? 0 : (sh.props.width || 2) / 2, reach = half + R, bb = polyBBox(poly);
    const i0 = Math.max(0, Math.floor((bb.x0 - reach - world.x0) / res)), i1 = Math.min(w - 1, Math.ceil((bb.x1 + reach - world.x0) / res));
    const j0 = Math.max(0, Math.floor((bb.y0 - reach - world.y0) / res)), j1 = Math.min(h - 1, Math.ceil((bb.y1 + reach - world.y0) / res));
    const nx = i1 - i0 + 1, ny = j1 - j0 + 1; if (nx < 1 || ny < 1) continue;
    const gx = world.x0 + i0 * res, gy = world.y0 + j0 * res, dist = new Float32Array(nx * ny).fill(reach);
    for (let s = 0; s < poly.length - (sand ? 0 : 1); s++) {
      const a = poly[s], b = poly[(s + 1) % poly.length];
      const u0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - gx) / res)), u1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) + reach - gx) / res));
      const v0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - gy) / res)), v1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) + reach - gy) / res));
      for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
        const k = v * nx + u, d = distToSeg(gx + u * res, gy + v * res, a[0], a[1], b[0], b[1]);
        if (d < dist[k]) dist[k] = d;
      }
    }
    const inside = sand ? rasterPoly(poly, gx, gy, res, nx, ny) : null;
    const lip = sh.type === 'pot' ? clamp((sh.props.depth ?? 1.5) * 0.32, 0.2, 0.7) : clamp(0.07 + (sh.props.depth ?? 0.8) * 0.16, 0.1, 0.32);
    for (let v = 0; v < ny; v++) for (let u = 0; u < nx; u++) {
      const k = v * nx + u, g = (j0 + v) * w + i0 + u, d = clamp(sand ? (inside[k] ? dist[k] : -dist[k]) : half - dist[k], -R, R);
      if (d <= D[g]) continue;
      D[g] = d; L[g] = sand ? lip * (1 + 0.45 * fbm((gx + u * res) / 5, (gy + v * res) / 5, 41, 2)) : -1;
    }
  }
  const data = new Uint16Array(w * h * 2), half = THREE.DataUtils.toHalfFloat;
  for (let k = 0; k < w * h; k++) { data[k * 2] = half(D[k]); data[k * 2 + 1] = half(L[k]); }
  const t = new THREE.DataTexture(data, w, h, THREE.RGFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return { tex: t, xf: new THREE.Vector4(world.x0 - res / 2, world.y0 - res / 2, w * res, h * res), at: (x, y) => D[clamp(Math.round((y - world.y0) / res), 0, h - 1) * w + clamp(Math.round((x - world.x0) / res), 0, w - 1)] };
}

// Soft tree shadows for the whole hole, cast along the sun direction
export function treeShadeTexture(world, mask, sunDir) {
  const ppm = 1.5, W = mask.xf.z, H = mask.xf.w;
  const c = document.createElement('canvas'), g = c.getContext('2d'), t = new THREE.CanvasTexture(c);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  const sl = Math.hypot(sunDir.x, sunDir.z) || 1e-3, k = Math.min(3.5, sl / Math.max(0.05, sunDir.y));
  const ux = -sunDir.x / sl, uy = sunDir.z / sl, ang = Math.atan2(uy, ux); // world y is -z
  // The canvas is emptied once its picture is in graphics memory, so losing that means drawing it again
  t.redraw = () => {
    c.width = Math.min(1024, Math.round(W * ppm)); c.height = Math.min(2048, Math.round(H * ppm));
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    g.setTransform(c.width / W, 0, 0, -c.height / H, -world.x0 * c.width / W, c.height + world.y0 * c.height / H);
    for (const o of [...world.hole.objects, ...world.decor]) {
      const cp = OBJ[o.kind]?.col?.canopy;
      if (!cp || OBJ[o.kind].cat !== 'tree') continue;
      const s = o.s || 1, r = cp[1] * s, len = cp[0] * s * k;
      g.save(); g.translate(o.x + ux * len, o.y + uy * len); g.rotate(ang); g.scale(Math.min(3, Math.hypot(1, k * cp[2] / cp[1])), 1);
      const gr = g.createRadialGradient(0, 0, r * 0.45, 0, 0, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.restore();
    }
    t.needsUpdate = true;
    t.onUpdate = () => { c.width = c.height = 1; t.onUpdate = null; };
  };
  t.redraw();
  return t;
}

// Grass blades ------------------------------------------------------------------------------
// Two patches of tufts slide along with the camera. The vertex shader wraps each tuft into the
// patch, reads terrain height, blade length and turf color from textures, and plants it there,
// so blades are dense near the player without storing millions of them.
function heightTexture(world) {
  const { hw, hh, hr, heights: h } = world, d = new Float32Array(hw * hh * 4);
  for (let j = 0; j < hh; j++) for (let i = 0; i < hw; i++) {
    const k = j * hw + i;
    const dx = (h[j * hw + Math.min(hw - 1, i + 1)] - h[j * hw + Math.max(0, i - 1)]) / (2 * hr);
    const dy = (h[Math.min(hh - 1, j + 1) * hw + i] - h[Math.max(0, j - 1) * hw + i]) / (2 * hr);
    d[k * 4] = h[k]; d[k * 4 + 1] = -dx; d[k * 4 + 2] = dy; d[k * 4 + 3] = 1;
  }
  const t = new THREE.DataTexture(d, hw, hh, THREE.RGBAFormat, THREE.FloatType);
  t.magFilter = t.minFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}
// R blade length, G fescue (1) vs turf (0), B coverage
function grassMap(world) {
  const w = world.sw, h = world.sh, d = new Uint8Array(w * h * 4);
  const links = world.hole.climate === 'links', desert = world.hole.ground === 'native';
  const set = {
    [S.ROUGH]: [0.1, 0, 1], [S.OOB]: [0.1, 0, 1],
    [S.DEEP]: links ? [0.48, 1, 0.85] : [0.27, 0, 1], [S.NATIVE]: desert ? [0.3, 1, 0.05] : [0.3, 1, 0.4],
  };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const s = set[world.surf[j * w + i]]; if (!s) continue;
    if (!Number.isNaN(world.waterAt(world.x0 + (i + 0.5) * world.sr, world.y0 + (j + 0.5) * world.sr))) continue;
    const k = (j * w + i) * 4;
    d[k] = s[0] / MAX_BLADE * 255; d[k + 1] = s[1] * 255; d[k + 2] = s[2] * 255; d[k + 3] = 255;
  }
  const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return { tex: t, xf: new THREE.Vector4(world.x0, world.y0, w * world.sr, h * world.sr) };
}

export function buildGrass(scene, world, groundTex, edge, shared, quality, disposables) {
  const layers = quality === 'high' ? [[24, 17000, 3, 1], [92, 21000, 2, 1.9]] : quality === 'medium' ? [[19, 9000, 3, 1.05], [76, 11000, 2, 2.1]] : [];
  if (!layers.length) return { update() {}, setBall() {}, setDensity() {} };
  const hgt = heightTexture(world), gm = grassMap(world);
  disposables.push(hgt, gm.tex);
  const ball = { value: new THREE.Vector3(1e6, 0, 0) };
  const items = layers.map(([size, count, cards, scale], li) => {
    const geo = tuftGeometry(cards), n = Math.floor(Math.sqrt(count)), off = new Float32Array(n * n * 4), rnd = mulberry32(91 + li);
    const order = Array.from({ length: n * n }, (_, i) => i).sort(() => rnd() - 0.5); // shuffled so a partial draw stays even
    order.forEach((c, k) => off.set([((c % n) + rnd()) / n, (Math.floor(c / n) + rnd()) / n, rnd(), rnd()], k * 4));
    geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
    geo.instanceCount = n * n;
    const center = { value: new THREE.Vector2() };
    const mat = grassMaterial({
      uCenter: center, uSize: { value: size }, uScale: { value: scale }, uBall: ball, uHgt: { value: hgt }, uHInfo: { value: new THREE.Vector3(world.hw, world.hh, world.hr) },
      uDom: { value: new THREE.Vector4(world.x0, world.y0, world.x1 - world.x0, world.y1 - world.y0) }, uGMap: { value: gm.tex }, uGXf: { value: gm.xf }, uEdge: { value: edge.tex }, uEdgeXf: { value: edge.xf },
      uGround: { value: groundTex }, uTuft: { value: new THREE.Color(world.climate.c.tuft) }, uTime: shared.time, uWind: shared.wind, uSunView: shared.sunView, uSunCol: shared.sunCol,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; mesh.receiveShadow = true;
    scene.add(mesh); disposables.push(geo, mat);
    return { mesh, geo, center, size, total: n * n };
  });
  const fwd = new THREE.Vector3();
  return {
    setBall(x, y) { ball.value.set(x, 0, -y); },
    setDensity(k) { for (const it of items) it.geo.instanceCount = Math.floor(it.total * k); },
    update(camera) {
      const p = camera.position, high = p.y - world.heightAt(p.x, -p.z);
      camera.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq() > 1e-6) fwd.normalize();
      for (const it of items) {
        it.mesh.visible = high < it.size * 0.32;
        it.center.value.set(p.x + fwd.x * it.size * 0.36, p.z + fwd.z * it.size * 0.36);
      }
    },
  };
}

function grassMaterial(uniforms) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide, map: foliageTexture(), alphaTest: 0.38, alphaToCoverage: true });
  const v4 = (r) => `vec4(${r.map((v) => v.toFixed(6)).join(',')})`, v3 = (r) => `vec3(${r.map((v) => v.toFixed(4)).join(',')})`;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aOff;
      uniform highp sampler2D uHgt; uniform sampler2D uGMap, uGround, uEdge;
      uniform vec4 uDom, uGXf, uEdgeXf; uniform vec3 uHInfo, uBall, uTuft; uniform vec2 uCenter, uWind; uniform float uSize, uScale, uTime;
      varying vec3 vBlade;
      // must match the terrain mesh: each cell splits along its (0,0)-(1,1) diagonal
      float groundAt(vec2 p, out vec3 n) {
        vec2 g = clamp((p - uDom.xy) / uHInfo.z, vec2(0.0), uHInfo.xy - 1.001);
        ivec2 i = ivec2(floor(g)); vec2 f = fract(g);
        vec4 a = texelFetch(uHgt, i, 0), d = texelFetch(uHgt, i + ivec2(1, 1), 0); float r = a.x;
        n = normalize(vec3(a.y, 1.0, a.z));
        if (f.x >= f.y) { float b = texelFetch(uHgt, i + ivec2(1, 0), 0).x; r = a.x + (b - a.x) * f.x + (d.x - b) * f.y; }
        else { float c = texelFetch(uHgt, i + ivec2(0, 1), 0).x; r = a.x + (d.x - c) * f.x + (c - a.x) * f.y; }
        return r;
      }`)
      .replace('#include <begin_vertex>', `
        vec2 w = mod(aOff.xy * uSize - uCenter + uSize * 0.5, uSize) - uSize * 0.5 + uCenter;
        vec2 wp = vec2(w.x, -w.y), dom = (wp - uDom.xy) / uDom.zw;
        // beside sand or a path the maps are blurred: read length and color from a step back into the grass
        vec2 e0 = textureLod(uEdge, (wp - uEdgeXf.xy) / uEdgeXf.zw, 0.0).xy, from = wp, away = vec2(0.0);
        if (e0.x > -0.95 && e0.x < 0.1) {
          away = vec2(textureLod(uEdge, (wp + vec2(0.3, 0.0) - uEdgeXf.xy) / uEdgeXf.zw, 0.0).x, textureLod(uEdge, (wp + vec2(0.0, 0.3) - uEdgeXf.xy) / uEdgeXf.zw, 0.0).x) - e0.x;
          away /= max(length(away), 0.0001);
          from -= away * (1.0 + e0.x);
        }
        vec4 gm = textureLod(uGMap, (from - uGXf.xy) / uGXf.zw, 0.0);
        float ht = gm.r * ${MAX_BLADE.toFixed(2)} * (0.7 + aOff.z * 0.6) * (0.86 + 0.22 * sin(w.x * 0.9 + sin(w.y * 0.7) * 1.6));
        float rim = step(0.02, e0.y) * smoothstep(-0.6, -0.05, e0.x); // the uncut collar of a bunker
        ht *= e0.x > 0.02 ? 0.0 : 1.0 + rim * (0.15 + 0.6 * aOff.w);
        if (e0.y > 0.02 && e0.x > -0.95) { // by a bunker, keep the view down to a ball in the sand open
          vec2 bc = cameraPosition.xz - uBall.xz;
          ht *= smoothstep(0.25, 1.0, distance(w, uBall.xz + bc * clamp(dot(w - uBall.xz, bc) / max(dot(bc, bc), 0.01), 0.0, 1.0)));
        }
        ht *= 1.0 - smoothstep(0.36, 0.49, distance(w, uCenter) / uSize);
        ht *= smoothstep(0.5, 1.5, distance(w, cameraPosition.xz)) * smoothstep(0.08, 0.5, distance(w, uBall.xz));
        if (aOff.w > gm.b || dom.x < 0.001 || dom.y < 0.001 || dom.x > 0.999 || dom.y > 0.999) ht = 0.0;
        vec3 transformed = vec3(0.0, -9999.0, 0.0);
        vBlade = vec3(0.0);
        if (ht > 0.012) {
          vec3 gn; float gy = groundAt(wp, gn);
          float a = aOff.z * 40.0, ca = cos(a), sa = sin(a), wd = max(ht, 0.07) * uScale * 1.15;
          vec2 lean = vec2(cos(a * 1.7), sin(a * 1.7)) * 0.22;
          float gust = sin(uTime * 1.9 + w.x * 0.35 + w.y * 0.27) * 0.6 + sin(uTime * 4.3 + w.x * 1.3) * 0.25;
          lean += uWind * (0.35 + 0.35 * gust) + vec2(gust * 0.04);
          vec2 sag = lean + vec2(away.x, -away.y) * rim * (0.5 + 0.6 * aOff.z); // hangs over the lip
          vec2 xz = vec2(position.x * ca - position.z * sa, position.x * sa + position.z * ca) * wd + sag * position.y * ht;
          transformed = vec3(w.x + xz.x, gy - 0.012 + position.y * ht + dot(xz, -gn.xz / gn.y) * (1.0 - position.y), w.y + xz.y);
          vec3 base = textureLod(uGround, (from - uDom.xy) / uDom.zw, 1.0).rgb * (1.0 - 0.12 * rim);
          float fes = step(0.5, gm.g);
          vBlade = mix(base, uTuft, fes * 0.65) * mix(${v3(REG.grass.gain)}, ${v3(REG.fescue.gain)}, fes) * (0.82 + aOff.w * 0.4) * ${GRASS_TINT};
          vBlade *= vec3(1.0 + (aOff.z - 0.5) * 0.16, 1.0, 1.0);
          vec4 rg = mix(${v4(REG.grass)}, ${v4(REG.fescue)}, fes);
          // each tuft shows a slice of the blade strip so neighbours differ
          float u = fes > 0.5 ? uv.x : fract(aOff.z * 7.0) * 0.55 + uv.x * 0.45;
          vMapUv = mix(rg.xy, rg.zw, vec2(u, uv.y));
          vNormal = normalize((viewMatrix * vec4(gn + vec3(lean.x, 0.0, lean.y) * 0.5, 0.0)).xyz);
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBlade; uniform vec3 uSunView, uSunCol;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vBlade;')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
      .replace('#include <alphatest_fragment>', `
        vec2 tsz = vMapUv * 2048.0, tdx = dFdx(tsz), tdy = dFdy(tsz);
        diffuseColor.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(tdx, tdx), dot(tdy, tdy)))) * 0.32;
        #include <alphatest_fragment>`)
      .replace('#include <opaque_fragment>', `
        outgoingLight += diffuseColor.rgb * uSunCol * pow(max(dot(normalize(vViewPosition), -uSunView), 0.0), 3.0) * 0.5;
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'blades';
  return m;
}
