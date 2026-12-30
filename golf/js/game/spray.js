// Sand and turf thrown up by the club and by the ball coming down. The whole path of every bit is known
// the moment it is thrown, so the graphics chip moves them all and nothing here runs from frame to frame.
import * as THREE from 'three';
import { S, SAND_COLORS } from '../core/data.js';
import { shapePoly } from '../core/hole.js';
import { clamp, pointInPoly } from '../core/util.js';
import { blockersIn, blockage } from './sight.js';

const MAX = 700; // bits in the air or on the ground at once; the oldest make way
const GRAIN = 0, DUST = 1, CLOD = 2, BLADE = 3;
const rnd = (a, b) => a + Math.random() * (b - a);
const mid = () => Math.random() + Math.random() - 1; // -1 to 1, mostly near 0

export function buildSpray(world, light, shared, quality) {
  const C = world.climate.c, amount = quality === 'low' ? 0.55 : 1;
  const lin = (hex, r = 1, g = r, b = r) => { const c = new THREE.Color(hex); return [c.r * r, c.g * g, c.b * b]; };
  // the ground's own tints (see terrainMaterial), so what flies off it matches it
  const turf = (hex) => lin(hex, 1.06, 0.93, 0.74), sandy = (hex) => lin(hex, 0.8, 0.76, 0.68);
  const soil = lin(C.soil);
  const GRASS = {
    [S.FAIRWAY]: C.fairway, [S.FIRSTCUT]: C.first, [S.GREEN]: C.green, [S.FRINGE]: C.fringe, [S.TEE]: C.tee,
    [S.ROUGH]: C.rough, [S.OOB]: C.rough, [S.DEEP]: C.deep,
  };
  const bunkers = world.hole.shapes.filter((s) => ['bunker', 'fbunker', 'pot'].includes(s.type)).map((s) => ({ poly: shapePoly(s), c: SAND_COLORS[s.props.sand] }));
  const sandAt = (x, y) => sandy((bunkers.findLast((b) => pointInPoly(x, y, b.poly))?.c || SAND_COLORS[world.climate.sand] || SAND_COLORS.white).c);

  const under = (c) => c.map((v, i) => v * [0.8, 0.67, 0.5][i]); // sand is darker below the surface

  const geo = new THREE.BufferGeometry(), attr = {};
  for (const [name, n] of [['position', 3], ['aVel', 3], ['aLife', 4], ['aLook', 4], ['aCol', 4]]) {
    attr[name] = new THREE.BufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, attr[name]);
  }
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      uNow: { value: 0 }, uPx: { value: 1 }, uMin: { value: 1 }, uAir: { value: light.wind }, uSoil: { value: new THREE.Vector3(...soil) },
      uSun: { value: light.sun }, uSky: { value: light.sky }, uSunView: shared.sunView,
    },
    // aLife: thrown at, lasts, comes down after, size (m). aLook: kind, own number, drag, weight. aCol: color, how sunlit
    vertexShader: `
      attribute vec3 aVel; attribute vec4 aLife, aLook, aCol;
      uniform float uNow, uPx, uMin; uniform vec3 uAir;
      varying vec4 vCol; varying vec4 vLook;
      void main(){
        float age = uNow - aLife.x;
        if (age < 0.0 || age >= aLife.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; return; }
        float t = min(age, aLife.z), k = aLook.z, old = age / aLife.y;
        vec3 v = uAir - vec3(0.0, aLook.w / k, 0.0); // the speed it settles at
        vec4 mv = viewMatrix * vec4(position + v * t + (aVel - v) * (1.0 - exp(-k * t)) / k, 1.0);
        bool dust = aLook.x == 1.0;
        float size = aLife.w * (dust ? 0.6 + 1.6 * sqrt(old) : 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = max(size * uPx / -mv.z, uMin);
        vCol = aCol;
        vLook = vec4(aLook.x, aLook.y, dust ? 0.85 * (1.0 - old) * (1.0 - old) * smoothstep(0.0, 0.05, old) : 1.0 - smoothstep(0.7, 1.0, old), aLook.y * 40.0 + t * (4.0 + aLook.y * 9.0));
      }`,
    fragmentShader: `
      uniform vec3 uSun, uSky, uSoil, uSunView;
      varying vec4 vCol; varying vec4 vLook;
      #include <common>
      void main(){
        vec2 c = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) * 2.0 - 1.0;
        float ca = cos(vLook.w), sa = sin(vLook.w), a = 1.0, day = 0.75, soft = fwidth(c.x) * 1.5;
        vec2 q = mat2(ca, sa, -sa, ca) * c;
        vec3 col = vCol.rgb;
        if (vLook.x < 0.5) { // a grain, round and lit from the sun's side
          float r = dot(c, c);
          a = 1.0 - smoothstep(1.0 - soft, 1.0, r);
          day = 0.1 + 0.95 * max(dot(vec3(c, sqrt(max(0.0, 1.0 - r))), uSunView), 0.0);
        } else if (vLook.x < 1.5) { // a puff
          float r = length(c) * (1.0 + 0.18 * sin(atan(q.y, q.x) * 3.0 + vLook.y * 30.0));
          a = 1.0 - smoothstep(0.1, 1.0, r);
          day = 0.8 + 0.35 * dot(c, uSunView.xy); // bright toward the sun and dark on the far side, or it would vanish against the sand
        } else if (vLook.x < 2.5) { // a clod: grass on one side, earth on the other, tumbling
          float flip = cos(vLook.w * 0.7), th;
          q.y /= max(abs(flip), 0.35); th = atan(q.y, q.x);
          float edge = 0.7 + 0.16 * sin(th * 3.0 + vLook.y * 20.0) + 0.1 * sin(th * 7.0 + vLook.y * 50.0);
          a = 1.0 - smoothstep(edge - soft, edge, length(q));
          col = mix(col, uSoil, 1.0 - smoothstep(-0.1, 0.1, flip + q.y * 0.35));
          day = 0.45 + 0.4 * abs(flip);
        } else a = 1.0 - smoothstep(0.0, max(soft, 0.05), abs(q.x) - 0.17 * (1.0 - q.y * q.y)); // a blade of grass
        a *= vLook.z;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col * (uSky + uSun * day * vCol.a), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const eye = new THREE.Vector3(), at = new THREE.Vector3();
  const mesh = new THREE.Points(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 4;

  let big = 1; // landings are filmed from far off, so they are drawn larger there, as the ball itself is
  let now = 0, next = 0, until = 0.5; // drawn (as nothing) in the first frames, so its shader isn't built in the middle of a shot
  // One bit from o. a: turned away from heading hd; up: angle above level
  function fling(o, hd, a, up, speed, look) {
    speed *= Math.sqrt(big);
    const i = next++ % MAX, { kind, life, drag, weight = 9.8, col } = look, size = look.size * big, sx = o.x + rnd(-0.05, 0.05), sy = o.y + rnd(-0.05, 0.05), g0 = world.heightAt(sx, sy) + 0.02;
    const vx = Math.sin(hd + a) * Math.cos(up) * speed, vy = Math.cos(hd + a) * Math.cos(up) * speed, vh = Math.sin(up) * speed;
    let down = 99;
    if (kind !== DUST) { // the same sum as in the shader, to find where it meets the ground
      const w = light.wind, fall = weight / drag;
      for (let t = 0.07, was = 0.02; t < life; t += 0.07) {
        const e = (1 - Math.exp(-drag * t)) / drag;
        const x = sx + w.x * t + (vx - w.x) * e, y = sy - w.z * t + (vy + w.z) * e, over = g0 - fall * t + (vh + fall) * e - world.heightAt(x, y) - size * 0.3;
        if (over <= 0) { down = t - 0.07 * -over / (was - over); break; }
        was = over;
      }
    }
    attr.position.setXYZ(i, sx, g0, -sy); attr.aVel.setXYZ(i, vx, vh, -vy);
    attr.aLife.setXYZW(i, now, life, down, size); attr.aLook.setXYZW(i, kind, Math.random(), drag, weight);
    const v = kind === GRAIN || kind === BLADE ? rnd(0.7, 1.3) : rnd(0.85, 1.15); attr.aCol.setXYZW(i, col[0] * v, col[1] * v, col[2] * v, o.sun);
    until = Math.max(until, now + life);
  }
  const times = (n, f) => { for (let i = Math.round(n * amount); i > 0; i--) f(); };
  // Where a burst starts, and whether the sun reaches it
  function spot(x, y) {
    const d = light.dir, a = { x, y, h: world.heightAt(x, y) + 0.5 }, b = { x: x + d.x * 40, y: y - d.z * 40, h: a.h + d.y * 40 };
    const list = blockersIn(world, Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y));
    return { x, y, sun: blockage(world, list, a, b) >= 1 ? 0.2 : 1 };
  }
  const sent = () => { for (const k in attr) attr[k].needsUpdate = true; };
  const grain = (col) => ({ kind: GRAIN, size: 0.016 + 0.05 * Math.random() ** 2, life: rnd(1.5, 2.6), drag: rnd(0.4, 1.6), col });
  const puff = (col, k = 1) => ({ kind: DUST, size: rnd(0.16, 0.42) * k, life: rnd(0.8, 1.7), drag: 2.2, weight: 4, col });
  const clod = (col, size) => ({ kind: CLOD, size, life: rnd(2.6, 4), drag: rnd(0.25, 0.6), col });
  const blade = (col, size) => ({ kind: BLADE, size, life: rnd(1.4, 2.4), drag: rnd(1.6, 3.4), col });

  return {
    mesh,
    // The club going through the ball. force: 0 to about 1; dig: how much of the ground this club takes with it
    strike(x, y, surf, hd, force, dig) {
      const k = clamp(force, 0, 1.1) * dig;
      if (k < 0.05 || surf === S.PATH || surf === S.WATER) return;
      const o = spot(x, y);
      if (surf === S.BUNKER || surf === S.NATIVE) {
        const n = surf === S.BUNKER ? 1 : 0.4, c = n === 1 ? sandAt(x, y) : sandy(C.native), damp = under(c);
        // a sheet of sand: the fastest goes lowest and furthest
        times((110 + 170 * k) * n, () => { const s = Math.sqrt(Math.random()); fling(o, hd, mid() * 0.75, 1.35 - s * rnd(0.2, 0.65), (4.6 + 5.4 * k) * (0.3 + 0.7 * s), grain(Math.random() < 0.35 ? damp : c)); });
        times(34 + 56 * k, () => { const s = Math.sqrt(Math.random()); fling(o, hd, mid() * 0.7, 1.42 - s * rnd(0.15, 0.6), (5 + 7 * k) * (0.2 + 0.8 * s), puff(Math.random() < 0.5 ? damp : c)); });
      } else {
        const bed = surf === S.MULCH, long = surf === S.DEEP ? 2 : surf === S.ROUGH || surf === S.OOB ? 1.5 : 1, c = bed ? lin(C.mulch) : turf(GRASS[surf] || C.rough);
        if (k > 0.45 && !bed) times(surf === S.GREEN ? 1 : rnd(1.5, 3.4), () => fling(o, hd, mid() * 0.3, rnd(0.75, 1.15), rnd(4.5, 7) * k, clod(c, rnd(0.11, 0.2))));
        times(34 * k + 3, () => fling(o, hd, mid() * 0.7, rnd(0.45, 1.25), rnd(1.5, 7.5) * (0.35 + 0.65 * k), clod(Math.random() < 0.55 ? soil : c, 0.014 + 0.055 * Math.random() ** 2)));
        times(6 * k, () => fling(o, hd, mid() * 0.5, rnd(0.5, 1.2), rnd(1.5, 6) * k, puff(soil, 0.4)));
        if (!bed) times((20 * k + 4) * long, () => fling(o, hd, mid() * 0.8, rnd(0.5, 1.3), rnd(1.5, 6) * (0.4 + 0.6 * k), blade(c, rnd(0.02, 0.045) * long)));
      }
      sent();
    },
    // The ball hitting the ground. impact: speed into it (m/s); hd: the way it was going
    land(x, y, surf, hd, impact) {
      const k = clamp((impact - 1.5) / 16, 0, 1);
      if (k <= 0 || surf === S.PATH || surf === S.WATER) return;
      const o = spot(x, y);
      big = clamp(eye.distanceTo(at.set(x, world.heightAt(x, y), -y)) / 11, 1, 3.2);
      if (surf === S.BUNKER || surf === S.NATIVE) {
        const n = surf === S.BUNKER ? 1 : 0.4, c = n === 1 ? sandAt(x, y) : sandy(C.native), damp = under(c);
        times((25 + 95 * k) * n, () => { const a = rnd(-Math.PI, Math.PI); fling(o, hd, a, rnd(0.85, 1.4), rnd(1, 2 + 4 * k) * (1 + 0.35 * Math.cos(a)), grain(Math.random() < 0.5 ? damp : c)); });
        times(6 + 26 * k, () => fling(o, hd, mid() * 2, rnd(0.8, 1.45), rnd(0.8, 2 + 5 * k), puff(Math.random() < 0.7 ? damp : c, 1 + 0.4 * k)));
      } else {
        const fine = surf === S.GREEN || surf === S.FRINGE, c = surf === S.MULCH ? lin(C.mulch) : turf(GRASS[surf] || C.rough);
        times(fine ? 0 : 7 * k, () => fling(o, hd, mid() * 1.5, rnd(0.7, 1.35), rnd(0.8, 3), puff(soil, 0.45)));
        const go = (size) => [mid() * 1.6, rnd(0.7, 1.35), rnd(0.8, 1.4 + 2.6 * k) * (fine ? 0.75 : 1), size];
        times((fine ? 3 : 6) + (fine ? 6 : 14) * k, () => { const [a, up, s, z] = go(rnd(0.01, fine ? 0.022 : 0.045)); fling(o, hd, a, up, s, clod(Math.random() < 0.4 ? soil : c, z)); });
        times((fine ? 3 : 8) * (0.4 + k), () => { const [a, up, s, z] = go(rnd(0.02, fine ? 0.04 : 0.07)); fling(o, hd, a, up, s, blade(c, z)); });
      }
      big = 1;
      sent();
    },
    update(dt, camera, renderer) {
      now += dt; eye.copy(camera.position);
      mesh.visible = now < until;
      if (!mesh.visible) return;
      const high = renderer.domElement.height, u = mat.uniforms;
      u.uNow.value = now; u.uPx.value = high / (2 * Math.tan(camera.fov * Math.PI / 360));
      u.uMin.value = 1.1 * high / innerHeight; // never so small from far away that it is lost
    },
    dispose() { geo.dispose(); mat.dispose(); },
  };
}
