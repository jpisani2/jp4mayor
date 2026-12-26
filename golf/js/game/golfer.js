// The golfer: a skinned human model (see README for the source) posed entirely in code.
// Model space while posing: +Z is toward the ball, +X toward the target, +Y up, meters.
// The swing is driven by one number, `a`: 0 at address, up to 2.7 at the top of the backswing,
// down through 0 at impact and on to -2.9 in the finish. The arms and legs are then solved so the
// hands stay on the club and the feet stay on the ground.
import * as THREE from 'three';
import { mergeGeometries } from './merge.js';
import { tex } from './assets.js';
import { poseHands, GRIP } from './grip.js';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const SLEEVE = 0.215; // polo sleeve length from the shoulder joint

// Swing key poses. Each row: a, pelvis turn, chest turn, forward bend (x address bend), side tilt,
// pelvis shift to target, pelvis height, hands [x,y,z], shaft direction, club-face direction,
// eyes on target 0..1, right heel lift, shoulder reach
const BACK = [
  [0, 0, 0, 1, 0.13, 0.01, 0, [0.03, 0.8, 0.47], null, [1, 0, 0], 0, 0, 0],
  [0.7, 0.18, 0.55, 1, 0.09, -0.015, 0, [-0.4, 0.85, 0.42], [-0.99, 0.05, 0.12], [0.2, 0, 0.9], 0, 0, 0.15],
  [1.6, 0.5, 1.15, 0.98, 0.0, -0.025, 0, [-0.52, 1.28, 0.2], [-0.12, 0.95, -0.3], [0.1, 0.2, 1], 0, 0, 0.3],
  [2.7, 0.8, 1.6, 0.95, -0.03, -0.02, 0.005, [-0.33, 1.63, 0.05], [0.85, 0.51, -0.2], [0.25, 0.22, 0.86], 0, 0, 0.4],
];
const THROUGH = [
  [2.7, 0.8, 1.6, 0.95, -0.03, -0.02, 0.005, [-0.33, 1.63, 0.05], [0.85, 0.51, -0.2], [0.25, 0.22, 0.86], 0, 0, 0.4],
  [1.6, 0.1, 1.0, 1.0, 0.08, 0.05, -0.02, [-0.42, 1.12, 0.2], [-0.37, 0.86, -0.37], [0, 0.27, 1], 0, 0.05, 0.3],
  [0.7, -0.35, 0.4, 1.02, 0.17, 0.09, -0.01, [-0.17, 0.81, 0.38], [-0.97, 0.21, 0.05], [0.32, 0.09, 0.85], 0, 0.2, 0.12],
  [0, -0.65, -0.2, 1.09, 0.195, 0.085, -0.018, [0.08, 0.8, 0.47], null, [1, 0, 0], 0, 0.35, 0],
  [-0.7, -0.95, -0.75, 0.92, 0.24, 0.13, 0.02, [0.48, 0.93, 0.4], [0.91, 0.36, 0.23], [0.27, 0.2, -0.89], 0.1, 0.55, 0.1],
  [-1.6, -1.3, -1.3, 0.62, 0.2, 0.16, 0.03, [0.5, 1.4, 0.1], [0.25, 0.93, -0.25], [0, -0.2, -1], 0.6, 0.85, 0.2],
  [-2.9, -1.55, -1.85, 0.12, 0.1, 0.2, 0.045, [0.2, 1.62, -0.18], [-0.69, -0.52, 0.52], [0.44, -0.4, -0.04], 1, 1.15, 0.25],
];
// Address posture for the longest and shortest clubs (others blend between them) and for the putter:
// forward bend, half stance width, ball position, hands [x,y,z], extra side tilt, share of the club's
// length the hands sit above the ground, and how far each shoulder reaches forward and down
const STANCE = {
  long: { bend: 0.75, width: 0.25, ball: 0.13, hands: [0.04, 0.7, 0.33], side: 0.06, lie: 0.85, L: [0.16, -0.03], R: [0.25, 0.25] },
  short: { bend: 0.68, width: 0.17, ball: 0.01, hands: [0.02, 0.73, 0.34], side: 0, lie: 0.79, L: [0.2, -0.05], R: [0.23, 0.25] },
  putt: { bend: 0.8, width: 0.15, ball: 0.05, hands: [0, 0.69, 0.13], side: 0.1, lie: 0.96, L: [0.18, -0.05], R: [0.4, -0.05] },
};
const blend = (a, b, t) => (Array.isArray(a) ? a.map((x, i) => lerp(x, b[i], t)) : lerp(a, b, t));
const flat = (r) => [r[1], r[2], r[3], r[4], r[5], r[6], ...r[7], r[10], r[11], r[12]];
for (const T of [BACK, THROUGH]) T.forEach((r) => { r.num = flat(r); });

// Smooth curve through key rows (cubic Hermite with finite-difference slopes)
function sample(T, a) {
  const dir = T[1][0] > T[0][0] ? 1 : -1;
  let i = 0; while (i < T.length - 2 && (a - T[i + 1][0]) * dir > 0) i++;
  const p = T[i], q = T[i + 1], h = q[0] - p[0], t = clamp((a - p[0]) / h, 0, 1), o = T[i - 1], n = T[i + 2];
  const t2 = t * t, t3 = t2 * t;
  return {
    i, t, num: p.num.map((pv, k) => {
      const s = (q.num[k] - pv) / h;
      const m0 = o ? ((pv - o.num[k]) / (p[0] - o[0]) + s) / 2 : s, m1 = n ? ((n.num[k] - q.num[k]) / (n[0] - q[0]) + s) / 2 : s;
      return (2 * t3 - 3 * t2 + 1) * pv + (t3 - 2 * t2 + t) * h * m0 + (3 * t2 - 2 * t3) * q.num[k] + (t3 - t2) * h * m1;
    }),
  };
}

// Quaternion taking the orthonormal pair (a, b) to (a2, b2); b2 is squared up against a2
const _b1 = new THREE.Matrix4(), _b2 = new THREE.Matrix4(), _t1 = v3(), _t2 = v3(), _t3 = v3();
function align(a, b, a2, b2, out = new THREE.Quaternion()) {
  _t1.copy(b).addScaledVector(a, -a.dot(b)).normalize(); _t2.crossVectors(a, _t1); _b1.makeBasis(a, _t1, _t2);
  _t1.copy(b2).addScaledVector(a2, -a2.dot(b2)); if (_t1.lengthSq() < 1e-8) _t1.set(0.3, 0.5, 0.7).addScaledVector(a2, -a2.dot(_t1)); _t1.normalize();
  _t2.crossVectors(a2, _t1); _b2.makeBasis(a2, _t1, _t2);
  return out.setFromRotationMatrix(_b2.multiply(_b1.transpose()));
}
const eul = (side, bend, yaw) => new THREE.Quaternion().setFromAxisAngle(Z, side).multiply(new THREE.Quaternion().setFromAxisAngle(X, bend)).multiply(new THREE.Quaternion().setFromAxisAngle(Y, -yaw));

// Model file -------------------------------------------------------------------------------
export function parseGolfer(buf) {
  const n = new Uint32Array(buf, 0, 1)[0], meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const nv = meta.verts; let o = 4 + n;
  const take = (T, len) => { const a = new T(buf, o, len); o += a.byteLength; return a; };
  const p = take(Int16Array, nv * 4), nor = take(Int8Array, nv * 4), uv = take(Uint16Array, nv * 2), si = take(Uint8Array, nv * 4), sw = take(Uint8Array, nv * 4), zone = take(Uint8Array, nv * 4), idx = take(Uint16Array, meta.tris * 3);
  const pos = new Float32Array(nv * 3), uvf = new Float32Array(nv * 2), zn = new Float32Array(nv * 2);
  for (let i = 0; i < nv; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = p[i * 4 + k] / 10000;
    uvf[i * 2] = uv[i * 2] / 65535; uvf[i * 2 + 1] = 1 - uv[i * 2 + 1] / 65535;
    let z = zone[i * 4] / 40; if (z === 2 && pos[i * 3] > 0) z = 6; // left hand wears the glove
    zn[i * 2] = z; zn[i * 2 + 1] = zone[i * 4 + 1] / 255 * 0.64;
  }
  const J = {}; meta.bones.forEach((b, i) => { J[b] = v3(...meta.joints[i]); });
  const H = {}; for (const s of ['L', 'R']) H[s] = { f: v3(...meta.hand[s].f), k: v3(...meta.hand[s].k), p: v3(...meta.hand[s].p) };
  const tris = poseHands({ pos, nor, idx, si, sw, zone: (i) => zn[i * 2], setFade: (i, v) => { zn[i * 2 + 1] = v; }, bones: meta.bones, joints: J, frames: H });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(uvf, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true));
  g.setAttribute('aZone', new THREE.BufferAttribute(zn, 2));
  g.setIndex(new THREE.BufferAttribute(tris, 1));
  return { geo: g, bones: meta.bones, J, H, means: meta.means };
}

// Clothes and skin: the photo supplies folds and shading, settings supply the color
function bodyMaterial(colors, means) {
  const m = new THREE.MeshStandardMaterial({ map: tex.golfer.map, normalMap: tex.golfer.normal, roughness: 0.82, metalness: 0 });
  const mean = [0, 1, 2, 3, 4, 5, 2].map((i) => v3(...means[i]));
  const tint = [colors.shirt, colors.pants, colors.skin, colors.skin, '#e9e8e4', '#ffffff', '#f4f3ef'].map((c) => new THREE.Color(c));
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uMean = { value: mean }; sh.uniforms.uTint = { value: tint };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aZone; varying vec2 vZone;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvZone = aZone;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vZone; uniform vec3 uMean[7]; uniform vec3 uTint[7]; float gNorm = 1.0, gRough = 1.0;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        int zi = int(vZone.x + 0.5);
        vec3 tx = diffuseColor.rgb, mn = uMean[zi], tn = uTint[zi];
        const vec3 LW = vec3(0.3, 0.6, 0.1);
        float lr = dot(tx, LW) / dot(mn, LW);
        if (zi == 5) diffuseColor.rgb = tx;
        else if (zi == 2 || zi == 3) { diffuseColor.rgb = tn * mix(min(tx / mn, vec3(1.6)), vec3(1.0), zi == 2 ? vZone.y : 0.0); gRough = 0.72; }
        else if (zi == 4) diffuseColor.rgb = tn * clamp(pow(lr, 0.5), 0.35, 1.05);
        else if (zi == 6) diffuseColor.rgb = tn * mix(clamp(pow(lr, 0.6), 0.3, 1.05), 0.95, vZone.y);
        else {
          diffuseColor.rgb = tn * clamp(pow(lr, 0.9), 0.0, 1.5);
          if (zi == 0) { // polo sleeve ends in a hem; past it is bare arm
            float bare = smoothstep(${SLEEVE.toFixed(3)}, ${(SLEEVE + 0.004).toFixed(3)}, vZone.y);
            diffuseColor.rgb *= 1.0 - 0.45 * smoothstep(${(SLEEVE - 0.022).toFixed(3)}, ${(SLEEVE - 0.019).toFixed(3)}, vZone.y) * (1.0 - smoothstep(${(SLEEVE - 0.018).toFixed(3)}, ${(SLEEVE - 0.015).toFixed(3)}, vZone.y));
            vec3 arm = uTint[2] * mix(1.0, lr, 0.16) * mix(0.72, 1.0, smoothstep(${SLEEVE.toFixed(3)}, ${(SLEEVE + 0.035).toFixed(3)}, vZone.y));
            diffuseColor.rgb = mix(diffuseColor.rgb, arm, bare);
            gNorm = mix(1.0, 0.2, bare); gRough = mix(1.0, 0.72, bare);
          }
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= gRough;')
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * gNorm;'));
  };
  m.customProgramCacheKey = () => 'golfer';
  return m;
}

// Cap ---------------------------------------------------------------------------------------
function capGeometry() {
  // crown: squashed dome, open at the bottom; brim: a curved visor
  const dome = new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.53).scale(0.0905, 0.097, 0.11);
  const button = new THREE.SphereGeometry(0.008, 8, 5).scale(1, 0.6, 1).translate(0, 0.097, 0);
  const nu = 18, nv = 5, pos = [], idx = [];
  for (const top of [1, 0]) for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = (i / nu * 2 - 1), a = u * 1.12, v = j / nv, ext = 0.072 * v * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(u), 2.6)));
    pos.push(Math.sin(a) * 0.0905, 0.004 - 0.012 * v - 0.017 * u * u * (0.3 + v * 0.7) + (top ? 0.0022 : -0.0012), Math.cos(a) * 0.109 + ext);
  }
  const row = nu + 1, off = row * (nv + 1);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * row + i; idx.push(a, a + row, a + 1, a + 1, a + row, a + row + 1, off + a, off + a + 1, off + a + row, off + a + 1, off + a + row + 1, off + a + row); }
  for (let i = 0; i < nu; i++) { const a = nv * row + i; idx.push(a, off + a, a + 1, a + 1, off + a, off + a + 1); }
  const brim = new THREE.BufferGeometry(); brim.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); brim.setIndex(idx); brim.computeVertexNormals();
  return mergeGeometries([dome, button, brim]).rotateX(-0.1);
}

// Clubs: origin at the butt of the grip, shaft along -Y, face toward +X, toe toward +Z ---------
const isWood = (id) => /^\dW$/.test(id), isHybrid = (id) => /^\dH$/.test(id);
const clubLength = (id) => (id === 'DR' ? 1.13 : isWood(id) ? 1.07 : id === 'PT' ? 0.87 : /^[PGSL]W$/.test(id) ? 0.9 : isHybrid(id) ? 1.0 : 1.0 - (parseInt(id) || 7) * 0.0105);
function ironHead(loftDeg) {
  const s = new THREE.Shape();
  s.moveTo(-0.006, 0.004); s.lineTo(0.004, -0.004); s.quadraticCurveTo(0.05, -0.008, 0.074, 0.002); s.quadraticCurveTo(0.088, 0.026, 0.078, 0.05); s.quadraticCurveTo(0.068, 0.056, 0.055, 0.049); s.lineTo(0.006, 0.026); s.lineTo(-0.006, 0.03); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.008, bevelEnabled: true, bevelSize: 0.0015, bevelThickness: 0.0015, bevelSegments: 1, curveSegments: 6 });
  return g.translate(0, 0, -0.004).rotateY(-Math.PI / 2).rotateZ(loftDeg * Math.PI / 180);
}
function headGeometry(id) {
  if (id === 'DR' || isWood(id) || isHybrid(id)) {
    const k = id === 'DR' ? 1 : isWood(id) ? 0.8 : 0.62, g = new THREE.SphereGeometry(1, 24, 16), P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      let x = P.getX(i), y = P.getY(i); const z = P.getZ(i);
      if (y < 0) y *= 0.62; // flat sole
      x = Math.min(x, 0.52 + 0.06 * (1 - z * z)); // flat, slightly bulged face
      P.setXYZ(i, x * 0.062 * k - 0.018 * k, y * 0.036 * k + 0.012 * k, z * 0.062 * k + 0.036 * k);
    }
    g.computeVertexNormals(); return g;
  }
  if (id === 'PT') {
    const bar = new THREE.BoxGeometry(0.02, 0.026, 0.105).translate(0, 0.004, 0.03);
    const wing = new THREE.CylinderGeometry(0.045, 0.045, 0.012, 20, 1, false, Math.PI, Math.PI).translate(-0.008, -0.002, 0.03);
    return mergeGeometries([bar, wing]);
  }
  const loft = { PW: 46, GW: 50, SW: 55, LW: 59 }[id] || 18 + (parseInt(id) || 7) * 3;
  return ironHead(loft);
}
const HEAD_CENTER = (id) => (id === 'PT' ? v3(0.012, 0, 0.03) : id === 'DR' ? v3(0.018, 0, 0.036) : isWood(id) || isHybrid(id) ? v3(0.015, 0, 0.028) : v3(0.012, 0, 0.038));

export function buildGolfer(colors) {
  const src = tex.golfer.model, { J, H, bones: names } = src;
  const base = new THREE.Group(), turn = new THREE.Group(), root = new THREE.Group();
  base.add(turn); turn.add(root); turn.rotation.y = Math.PI / 2; // game space: faces +X, target is -Z

  // skeleton: every bone is a direct child of the root and is given its full pose each update
  const B = {}, list = names.map((n) => { const b = new THREE.Bone(); b.position.copy(J[n]); root.add(b); B[n] = b; return b; });
  const body = new THREE.SkinnedMesh(src.geo, bodyMaterial(colors, src.means));
  body.frustumCulled = false; root.add(body);
  body.bind(new THREE.Skeleton(list, names.map((n) => new THREE.Matrix4().makeTranslation(-J[n].x, -J[n].y, -J[n].z))), new THREE.Matrix4());
  const cap = new THREE.Mesh(capGeometry(), new THREE.MeshStandardMaterial({ color: colors.cap, roughness: 0.85, side: THREE.DoubleSide }));
  cap.position.set(0, 1.711 - J.Head.y, 0.021 - J.Head.z); B.Head.add(cap);

  const club = new THREE.Group(); root.add(club);
  const steel = new THREE.MeshStandardMaterial({ color: '#c4c8cd', metalness: 0.9, roughness: 0.28 });
  const dark = new THREE.MeshStandardMaterial({ color: '#17191d', metalness: 0.35, roughness: 0.3 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#1d1e20', roughness: 0.95 });
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0105, 0.27, 10).translate(0, -0.135, 0), rubber);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0072, 0.0046, 1, 8).translate(0, -0.5, 0), steel);
  const head = new THREE.Mesh(new THREE.BufferGeometry(), dark);
  club.add(grip, shaft, head);

  let id = 'DR', len = 1.13, putt = false, S = STANCE.long, bend0 = S.bend, crouch = 0, stance = S.width, ballX = S.ball, hands0 = v3(...S.hands);
  const ground = { L: 0, R: 0 };
  const pos = {}, rot = {}; names.forEach((n) => { pos[n] = v3(); rot[n] = new THREE.Quaternion(); });
  const off = (a, b, q) => _t3.copy(J[b]).sub(J[a]).applyQuaternion(q);
  const attach = (child, parent) => pos[child].copy(pos[parent]).add(off(parent, child, rot[parent]));

  // Two-bone limb: bends toward `pole`, returns nothing, writes both bones
  const dA = v3(), dB = v3(), nR = v3(), n2 = v3(), mid = v3(), to = v3(), perp = v3();
  function limb(up, lo, end, target, pole) {
    const l1 = J[lo].distanceTo(J[up]), l2 = J[end].distanceTo(J[lo]);
    to.copy(target).sub(pos[up]); const d = clamp(to.length(), 0.05, (l1 + l2) * 0.9995); to.normalize();
    perp.copy(pole).addScaledVector(to, -to.dot(pole)); if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1).addScaledVector(to, -to.z); perp.normalize();
    const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
    mid.copy(pos[up]).addScaledVector(to, l1 * c).addScaledVector(perp, l1 * Math.sqrt(1 - c * c));
    dA.copy(J[lo]).sub(J[up]).normalize(); dB.copy(J[end]).sub(J[lo]).normalize();
    nR.crossVectors(dA, dB).normalize(); // hinge axis in the rest pose
    n2.crossVectors(perp, to).normalize(); // hinge axis wanted
    const a2 = mid.clone().sub(pos[up]).normalize(), b2 = pos[up].clone().addScaledVector(to, d).sub(mid).normalize();
    align(dA, nR, a2, n2, rot[up]); pos[lo].copy(mid); align(dB, nR, b2, n2, rot[lo]);
    pos[end].copy(mid).addScaledVector(b2, l2);
  }

  const wristOff = (s, q) => H[s].f.clone().multiplyScalar(GRIP.f).addScaledVector(H[s].p, GRIP.p).applyQuaternion(q);
  const gripAxis = {}; for (const s of ['L', 'R']) gripAxis[s] = H[s].k.clone().multiplyScalar(Math.cos(GRIP.diag)).addScaledVector(H[s].f, Math.sin(GRIP.diag));

  const clubFrame = (c, fn) => align(Y, X, c.clone().negate().normalize(), fn);
  const addressShaft = (g) => { // from the hands to a club head resting at the ball
    const L = len - 0.07, dy = clamp((g.y - 0.018) / L, 0, 0.985), x = clamp((ballX - g.x) / L, -0.3, 0.3);
    return v3(x, -dy, Math.sqrt(Math.max(0.01, 1 - dy * dy - x * x)));
  };
  const headAt = (g, c) => g.clone().addScaledVector(c, len - 0.07);

  const g = v3(), c = v3(), fn = v3(), ballAt = v3(), tmp = v3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qClub = new THREE.Quaternion();
  let addr = null; // shaft and hands at address for this club

  const frameOf = (row, impact) => clubFrame(row[8] ? v3(...row[8]) : impact, v3(...row[9]));

  function pose(a, opts = {}) {
    let P, look = 0, heel = 0, reach = 0;
    if (putt) {
      // shoulders rock like a pendulum; everything below the ribs stays still
      P = { py: a * 0.04, cy: a * 0.42, bend: 1, side: 0.1, sx: 0.01, sy: 0 };
    } else {
      const down = a < 0 ? 1 : clamp(opts.down || 0, 0, 1);
      const sb = a >= 0 ? sample(BACK, a) : null, st = down > 0 ? sample(THROUGH, a) : null;
      const n = sb && st ? sb.num.map((x, i) => lerp(x, st.num[i], down)) : (sb || st).num;
      P = { py: n[0], cy: n[1], bend: n[2], side: n[3], sx: n[4], sy: n[5] };
      g.set(n[6], n[7], n[8]); look = n[9]; heel = n[10]; reach = n[11];
      const settle = clamp(1 - Math.abs(a) / 0.7, 0, 1); // hands start from this club's own address position
      g.addScaledVector(tmp.copy(hands0).sub(v3(...BACK[0][7])), settle);
      const frame = (T, s, out) => { out.copy(frameOf(T[s.i], T === BACK ? addr?.c || addressShaft(hands0) : impactShaft())); return out.slerp(frameOf(T[s.i + 1], T === BACK ? addr?.c || addressShaft(hands0) : impactShaft()), s.t); };
      if (sb) { frame(BACK, sb, qClub); if (st) qClub.slerp(frame(THROUGH, st, qb), down); } else frame(THROUGH, st, qClub);
    }
    const atBall = putt ? 1 : clamp(1 - Math.abs(a) / 0.7, 0, 1) * (1 - clamp(opts.down || 0, 0, 1)); // how much of the address posture remains
    P.side += S.side * atBall;
    const breathe = opts.t ? Math.sin(opts.t * 1.7) : 0;
    const bend = bend0 * P.bend + breathe * 0.004;

    // pelvis, then lower it until both legs can reach their feet
    rot.Pelvis.copy(eul(P.side * 0.3, bend * 0.5, P.py));
    const feet = { L: { x: stance, yaw: 0.28 }, R: { x: -stance, yaw: -0.08 } };
    const gm = (ground.L + ground.R) / 2;
    pos.Pelvis.set(P.sx, 0.838 + P.sy + gm - crouch + (putt ? 0.015 : 0), -0.02 - bend * 0.17);
    for (const s of ['L', 'R']) {
      const f = feet[s], ft = J[s + '_Foot'], tt = J[s + '_Toe0'], sg = s === 'L' ? 1 : -1;
      const lift = s === 'R' ? heel : 0, spin = s === 'R' ? lift * 0.75 : -Math.max(0, look) * -0.12;
      qa.setFromAxisAngle(Y, f.yaw); const toe = v3(f.x + sg * 0.034, tt.y + ground[s], ft.z).add(tmp.set(0, 0, tt.z - ft.z).applyQuaternion(qa));
      rot[s + '_Toe0'].setFromAxisAngle(Y, f.yaw + spin);
      rot[s + '_Foot'].setFromAxisAngle(Y, f.yaw + spin).multiply(qb.setFromAxisAngle(X, lift));
      f.ankle = toe.clone().sub(tmp.copy(tt).sub(ft).applyQuaternion(rot[s + '_Foot'])); pos[s + '_Toe0'].copy(toe);
    }
    const legLen = J.L_Thigh.distanceTo(J.L_Calf) + J.L_Calf.distanceTo(J.L_Foot);
    for (let k = 0; k < 3; k++) for (const s of ['L', 'R']) {
      attach(s + '_Thigh', 'Pelvis'); const d = pos[s + '_Thigh'].distanceTo(feet[s].ankle) - legLen * 0.992;
      if (d > 0) pos.Pelvis.y -= d * 1.05;
    }
    for (const s of ['L', 'R']) {
      attach(s + '_Thigh', 'Pelvis');
      const pole = v3(0, 0.1, 1).applyQuaternion(rot[s + '_Toe0']).add(v3(0, 0, 0.7).applyQuaternion(rot.Pelvis)); pole.x += s === 'L' ? -0.12 : 0.12;
      limb(s + '_Thigh', s + '_Calf', s + '_Foot', feet[s].ankle, pole); pos[s + '_Foot'].copy(feet[s].ankle);
    }

    // spine: turn and bend shared along its length
    const chest = eul(P.side, bend, P.cy);
    rot.Spine.copy(rot.Pelvis).slerp(chest, 0.3); rot.Spine1.copy(rot.Pelvis).slerp(chest, 0.65); rot.Spine2.copy(chest);
    attach('Spine', 'Pelvis'); attach('Spine1', 'Spine'); attach('Spine2', 'Spine1'); attach('Neck', 'Spine2');

    // shoulders reach a little toward the hands
    for (const s of ['L', 'R']) {
      const cl = s + '_Clavicle', on = s === 'L' ? Math.max(0, a >= 0 ? reach : 0) : a < 0 ? reach : 0;
      attach(cl, 'Spine2');
      rot[cl].copy(chest).multiply(qa.setFromAxisAngle(Y, (s === 'L' ? -1 : 1) * (on + lerp(0.08, S[s][0], atBall)))).multiply(qa.setFromAxisAngle(Z, (s === 'L' ? 1 : -1) * (Math.max(0, on) * 0.35 - S[s][1] * atBall)));
      attach(s + '_UpperArm', cl);
    }

    if (putt) {
      const pv = pos.L_UpperArm.clone().add(pos.R_UpperArm).multiplyScalar(0.5); if (!addr) addr = { pivot: pv.clone() };
      const c0 = addressShaft(hands0), ax = v3(0, Math.sin(0.28), Math.cos(0.28)); // swing slightly on a tilted plane
      qa.setFromAxisAngle(ax, -a);
      g.copy(hands0).sub(addr.pivot).applyQuaternion(qa).add(addr.pivot);
      qClub.copy(clubFrame(c0, X)).premultiply(qa);
    }
    // keep the grip within reach of both arms
    const handQ = {}, armLen = J.L_UpperArm.distanceTo(J.L_Forearm) + J.L_Forearm.distanceTo(J.L_Hand);
    const aim = () => {
      c.set(0, -1, 0).applyQuaternion(qClub); fn.copy(X).applyQuaternion(qClub);
      for (const s of ['L', 'R']) { // palms face each other across the handle, turned a little so the thumbs sit on top
        const sg = s === 'L' ? -1 : 1, r = GRIP.roll[s];
        align(gripAxis[s], H[s].p, c, tmp.crossVectors(c, fn).multiplyScalar(Math.sin(r)).addScaledVector(fn, Math.cos(r)).multiplyScalar(sg), handQ[s] ??= new THREE.Quaternion());
      }
    };
    aim();
    const wrist = (s) => g.clone().addScaledVector(c, s === 'L' ? 0 : GRIP.gap).sub(wristOff(s, handQ[s]));
    for (let k = 0; k < 6; k++) for (const s of ['L', 'R']) {
      const w = wrist(s), d = w.distanceTo(pos[s + '_UpperArm']) - armLen * 0.985;
      if (d > 0) g.addScaledVector(tmp.copy(pos[s + '_UpperArm']).sub(w).normalize(), d);
      // the lead arm stays long going back, the trail arm long going through
      const want = putt ? 0 : s === 'L' ? 0.965 * clamp(1 + a / 0.7, 0, 1) : a > -1.6 ? 0.95 * clamp(-a / 0.5, 0, 1) : 0.95 * clamp((2.6 + a) / 1, 0, 1);
      if (d + armLen * 0.985 < armLen * want && k < 4) { tmp.copy(w).sub(pos[s + '_UpperArm']); tmp.x *= clamp(Math.abs(a) / 0.7, 0, 1); g.addScaledVector(tmp.normalize(), armLen * want - (d + armLen * 0.985)); }
    }
    for (const s of ['L', 'R']) {
      const sg = s === 'L' ? 1 : -1, w = wrist(s);
      const pole = v3(sg * 0.55, -0.75, -0.45).applyQuaternion(chest).add(v3(0, -0.5, 0));
      limb(s + '_UpperArm', s + '_Forearm', s + '_Hand', w, pole);
      rot[s + '_Hand'].copy(handQ[s]);
      // let the forearm share the wrist's roll so the skin doesn't wring
      const fr = s + '_Forearm'; dB.copy(pos[s + '_Hand']).sub(pos[fr]).normalize();
      qa.copy(rot[fr]).invert().premultiply(handQ[s]); const tw = 2 * Math.atan2(qa.x * dB.x + qa.y * dB.y + qa.z * dB.z, qa.w);
      const roll = Math.atan2(Math.sin(tw), Math.cos(tw)); rot[fr].premultiply(qa.setFromAxisAngle(dB, roll * 0.5));
    }

    // head: eyes on the ball until it's gone, then up to follow it
    attach('Head', 'Neck');
    tmp.copy(ballAt).sub(pos.Head); tmp.y -= 0.08; tmp.normalize();
    tmp.lerp(v3(0.95, 0.12, 0.12), clamp(look, 0, 1)); if (putt && a < -0.2) tmp.lerp(v3(0.9, -0.3, 0.35), clamp((-a - 0.2) * 1.6, 0, 0.5)); tmp.normalize();
    align(Z, Y, tmp, v3(0, 1, 0.0001).lerp(v3(0, 1, 0).applyQuaternion(chest), 0.5), rot.Head);
    const ang = rot.Head.angleTo(chest); if (ang > 1.25) rot.Head.slerp(chest, 1 - 1.25 / ang);
    rot.Neck.copy(chest).slerp(rot.Head, 0.45); attach('Head', 'Neck');

    for (const n of names) { B[n].position.copy(pos[n]); B[n].quaternion.copy(rot[n]); }
    club.position.copy(g).addScaledVector(c, -0.07); club.quaternion.copy(qClub);
  }
  function impactShaft() { // hands lead slightly, club head back at the ball
    const t = headAt(hands0, addressShaft(hands0)), h = v3(...THROUGH[3][7]).add(tmp.copy(hands0).sub(v3(...BACK[0][7])));
    return t.sub(h).normalize();
  }

  function setClub(cid) {
    id = cid; len = clubLength(id); putt = id === 'PT'; addr = null;
    const k = clamp((1.13 - len) / 0.23, 0, 1); // 0 driver .. 1 wedge
    S = {}; for (const n in STANCE.long) S[n] = putt ? STANCE.putt[n] : blend(STANCE.long[n], STANCE.short[n], k);
    bend0 = S.bend; stance = S.width; ballX = S.ball; hands0 = v3(...S.hands);
    shaft.scale.y = len; head.geometry.dispose(); head.geometry = headGeometry(id); head.position.set(0, -len, 0);
    head.material = id === 'DR' || isWood(id) || isHybrid(id) ? dark : steel;
    const gl = { ...ground }; ground.L = ground.R = 0;
    root.position.set(0, 0, 0); ballAt.copy(headAt(hands0, addressShaft(hands0))).setY(0.02); pose(0);
    // after reach limits, re-aim the club so its head sits exactly on the turf
    // shorter clubs need more bend and knee flex: crouch until the shaft sits at a natural angle
    crouch = 0;
    for (let i = 0; i < 24; i++) {
      hands0.copy(g).setX(S.hands[0]); const high = g.y - 0.018 - S.lie * (len - 0.07);
      if (high > 0) { bend0 = Math.min(putt ? 1.04 : 0.9, bend0 + high * 0.5); crouch = Math.min(0.05, crouch + high * 0.25); }
      addr = null; pose(0);
    }
    const c0 = addressShaft(hands0); addr = null; pose(0); addr = putt ? addr : { c: c0 };
    head.quaternion.copy(qClub).invert(); // sole flat on the ground at address
    ballAt.copy(headAt(hands0, c0)).add(HEAD_CENTER(id)); ballAt.x += 0.022; ballAt.y = 0.02;
    root.position.set(-ballAt.x, 0, -ballAt.z);
    Object.assign(ground, gl); pose(0);
  }
  // Ground height under each foot relative to the ball, so shoes follow slopes.
  // `heightAt(dx, dz)` takes offsets in game space for a golfer with no rotation.
  function setGround(heightAt) {
    for (const s of ['L', 'R']) { const mx = (s === 'L' ? stance : -stance) + root.position.x, mz = 0.05 + root.position.z; ground[s] = clamp(heightAt(mz, -mx), -0.45, 0.45); }
  }
  setClub('DR');
  base.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { group: base, pose, setClub, setGround };
}
