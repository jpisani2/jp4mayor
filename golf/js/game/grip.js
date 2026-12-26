// Re-poses the model's loosely curled hands into a golf grip, once, when the model loads.
// The model has no finger bones, so the bending happens here, on the vertices.
// Hand space, in meters from the wrist joint: f = wrist to knuckles, k = little finger to thumb,
// p = straight out of the palm. Both hands use the same numbers (the right one is a mirror image).
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export const GRIP = {
  diag: 0.62, // the handle crosses the palm diagonally, from the heel pad to the index finger
  f: 0.074, p: 0.031, // where the handle passes the middle of the hand
  r: 0.0118, // handle radius
  gap: 0.084, // from the left hand to the right hand, along the handle
  roll: { L: 0, R: 0 }, // how far each hand is turned around the handle
};
const SIN = Math.sin(GRIP.diag), COS = Math.cos(GRIP.diag);

// Joints as modelled, knuckle to fingertip, as [f, p]; `h` is half the finger's thickness
const FINGERS = [
  { k: 0.021, h: 0.0085, j: [[0.0928, 0.001], [0.0977, 0.0357], [0.0791, 0.0406], [0.0618, 0.0337]] },
  { k: -0.0025, h: 0.0085, j: [[0.0928, 0.0012], [0.099, 0.0372], [0.0804, 0.0453], [0.0581, 0.0339]] },
  { k: -0.0255, h: 0.008, j: [[0.0888, 0.001], [0.0925, 0.0344], [0.0714, 0.0399], [0.0546, 0.0282]] },
  { k: -0.043, h: 0.0075, j: [[0.0776, 0.0037], [0.0789, 0.0334], [0.064, 0.0364], [0.0504, 0.0272]] },
];
const fingerOf = (k) => (k > 0.009 ? 0 : k > -0.014 ? 1 : k > -0.0345 ? 2 : 3);
const len2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
// the little-finger side of the palm folds in as the hand closes
const fold = (f, k) => Math.min(0, (k + 0.0025) * 0.25) * smooth(0.03, 0.075, f);

// Wrap one finger around the handle: each joint lands one bone further around it
function wrapFinger(F, extra) {
  const c = GRIP.f + F.k * Math.tan(GRIP.diag), R = GRIP.r + F.h + extra;
  const at = (t) => [c + (R / COS) * Math.cos(t), GRIP.p + R * Math.sin(t)];
  const j = F.j, out = [[j[0][0] + fold(j[0][0], F.k), j[0][1]]];
  let t = 2.4; const L = len2(j[0], j[1]);
  while (t > -1.2 && len2(at(t), out[0]) > L) t -= 0.02;
  out.push(at(t));
  for (let i = 1; i < 3; i++) { const l = len2(j[i], j[i + 1]); let u = t; while (u < t + 2.5 && len2(at(u), out[i]) < l) u += 0.02; t = u; out.push(at(t)); }
  return out;
}

// Thumb: base, knuckle, joint, tip as [f, k, p]. In the grip it lies along the top of the handle.
const THUMB = [[0.025, 0.025, 0.012], [0.054, 0.039, 0.034], [0.065, 0.048, 0.058], [0.064, 0.052, 0.082]];
const THUMB_GRIP = (() => {
  const tilt = 0.35, r = GRIP.r + 0.0085, n = [-COS * Math.cos(tilt), SIN * Math.cos(tilt), Math.sin(tilt)];
  const on = (s) => [GRIP.f + SIN * s + n[0] * r, COS * s + n[1] * r, GRIP.p + n[2] * r];
  const base = [0.056, 0.03, 0.035], a = dist(THUMB[1], THUMB[2]), b = dist(THUMB[2], THUMB[3]);
  let s = 0.06; while (s > 0 && dist(on(s), base) > a) s -= 0.0005;
  return [THUMB[0], base, on(s), on(s + b)];
})();

// Shortest rotation of v that takes direction a to direction b
function swing(v, a, b) {
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const x = [c[1] * v[2] - c[2] * v[1], c[2] * v[0] - c[0] * v[2], c[0] * v[1] - c[1] * v[0]], q = (c[0] * v[0] + c[1] * v[1] + c[2] * v[2]) / (1 + d);
  return [0, 1, 2].map((i) => v[i] * d + x[i] + c[i] * q);
}
const unit = (a, b) => { const l = dist(a, b); return [0, 1, 2].map((i) => (b[i] - a[i]) / l); };

// Bend a point with a chain of bones from `rest` to `goal`. `ok(i)` says which bones may claim it;
// `root` is where the point goes if it belongs to the part before the first joint, or to the first `still` bones.
function bend(v, rest, goal, root, ok, soft, still = 0) {
  let best = 9, u = 0, sum = 0; const cum = [0];
  for (let i = 0; i < rest.length - 1; i++) {
    const a = rest[i], b = rest[i + 1], l = dist(a, b), d = unit(a, b);
    const t = (v[0] - a[0]) * d[0] + (v[1] - a[1]) * d[1] + (v[2] - a[2]) * d[2], tc = Math.max(i ? 0 : -0.05, Math.min(l, t));
    const e = Math.hypot(v[0] - a[0] - d[0] * tc, v[1] - a[1] - d[1] * tc, v[2] - a[2] - d[2] * tc);
    if (ok(i) && e < best) { best = e; u = sum + tc; }
    sum += l; cum.push(sum);
  }
  let out = root;
  for (let i = still; i < rest.length - 1; i++) {
    const w = smooth(cum[i] - soft, cum[i] + soft, u); if (w <= 0) break;
    const a = rest[i], q = swing([v[0] - a[0], v[1] - a[1], v[2] - a[2]], unit(a, rest[i + 1]), unit(goal[i], goal[i + 1]));
    out = out.map((x, c) => x + (goal[i][c] + q[c] - x) * w);
  }
  return out;
}

// pos: Float32Array xyz, nor: Int8Array xyzw, idx: triangle list, si/sw: skin bones and weights,
// zone(i): surface number of a vertex, setFade(i, v): how much a vertex takes the plain arm tone.
// Returns the triangle list without the shirt-cuff lining.
export function poseHands({ pos, nor, idx, si, sw, zone, setFade, bones, joints, frames }) {
  const nv = pos.length / 3; let tris = idx;
  for (const s of ['L', 'R']) {
    const J = joints[s + '_Hand'], { f, k, p } = frames[s], hand = bones.indexOf(s + '_Hand'), fore = bones.indexOf(s + '_Forearm');
    const loc = (i) => { const x = pos[i * 3] - J.x, y = pos[i * 3 + 1] - J.y, z = pos[i * 3 + 2] - J.z; return [x * f.x + y * f.y + z * f.z, x * k.x + y * k.y + z * k.z, x * p.x + y * p.y + z * p.z]; };
    const skin = new Map(), arm = new Map(); // vertex -> hand-space position
    for (let i = 0; i < nv; i++) {
      let w = 0; for (let c = 0; c < 4; c++) if (si[i * 4 + c] === hand || si[i * 4 + c] === fore) w += sw[i * 4 + c];
      if (w < 200) continue;
      const v = loc(i); if (v[0] < -0.055) continue;
      (zone(i) === 0 ? arm : skin).set(i, v);
    }
    // the shirt cuff was folded inwards: drop that lining
    tris = tris.filter((_, n) => { const t = n - (n % 3); return ![0, 1, 2].every((c) => { const v = arm.get(tris[t + c]); return v && v[0] > -0.003; }); });
    const used = new Set(tris); for (const i of [...arm.keys()]) if (!used.has(i)) arm.delete(i);

    // weld seams, then measure distances along the skin, so touching fingers and palm stay apart
    const nodes = new Map(), nodeOf = new Map();
    for (const [i, v] of skin) { const key = `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)}`; if (!nodes.has(key)) nodes.set(key, { v, next: new Set() }); nodeOf.set(i, nodes.get(key)); }
    const faces = [];
    for (let t = 0; t < tris.length; t += 3) {
      const n = [0, 1, 2].map((c) => nodeOf.get(tris[t + c])); if (!n[0] || !n[1] || !n[2]) continue;
      faces.push(n); for (let c = 0; c < 3; c++) { n[c].next.add(n[(c + 1) % 3]); n[(c + 1) % 3].next.add(n[c]); }
    }
    const all = [...nodes.values()];
    const along = (tip) => {
      const d = new Map(), open = new Set([all.reduce((m, n) => (dist(n.v, tip) < dist(m.v, tip) ? n : m))]); d.set([...open][0], 0);
      while (open.size) { let m = null; for (const n of open) if (!m || d.get(n) < d.get(m)) m = n; open.delete(m); for (const n of m.next) { const e = d.get(m) + dist(m.v, n.v); if (e < (d.get(n) ?? 9)) { d.set(n, e); open.add(n); } } }
      return d;
    };
    const toThumb = along(THUMB[3]);
    const chains = FINGERS.map((F, i) => {
      const flat = ([a, b]) => [a, 0, b], l = [1, 2].map((n) => len2(F.j[n], F.j[n + 1]));
      return { rest: [[0.02, 0, 0], ...F.j.map(flat)], goal: [[0.02, 0, 0], ...wrapFinger(F, s === 'R' && i === 3 ? 0.016 : 0).map(flat)], d: along([F.j[3][0], F.k, F.j[3][1]]), far: l[1], mid: l[0] + l[1] }; // the right little finger rides on the left index finger
    });

    for (const n of all) {
      const v = n.v, C = chains[fingerOf(v[1])], d = C.d.get(n) ?? 9, dt = toThumb.get(n) ?? 9;
      const palm = [v[0] + fold(v[0], v[1]), 0, v[2]];
      let q = bend([v[0], 0, v[2]], C.rest, C.goal, palm, (i) => (i === 3 ? d < C.far + 0.012 : i === 2 ? d > C.far - 0.012 && d < C.mid + 0.012 : d > C.mid + (i ? -0.02 : 0.015)), 0.007, 1);
      q[1] += v[1];
      const th = smooth(0.085, 0.05, dt); if (th > 0) { const b = bend(v, THUMB, THUMB_GRIP, v, () => true, 0.008); q = q.map((x, c) => x + (b[c] - x) * th); }
      // narrow the heel of the hand to meet the forearm
      const t = 1 - smooth(0.012, 0.042, v[0]), lip = s === 'L' ? 0.0035 : 0.0015 - 0.003 * smooth(0.007, 0.001, v[0]);
      q[1] += (-0.0015 + (v[1] + 0.0015) * (0.0235 + lip) / 0.0335 - v[1]) * t; q[2] += (0.002 + (v[2] - 0.002) * (0.018 + lip) / 0.021 - v[2]) * t;
      n.q = q; n.n = [0, 0, 0];
    }
    const sign = s === 'L' ? 1 : -1; // hand space is mirrored on the right, which flips the winding
    for (const [a, b, c] of faces) {
      const x = b.q.map((e, i) => e - a.q[i]), y = c.q.map((e, i) => e - a.q[i]), m = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
      for (const n of [a, b, c]) for (let i = 0; i < 3; i++) n.n[i] += m[i] * sign;
    }
    for (const [i, n] of nodeOf) {
      const [a, b, c] = n.q, l = Math.hypot(...n.n) || 1; let [x, y, z] = n.n.map((e) => e / l * 127);
      const near = smooth(0.02, 0.004, n.v[0]); // light the edge of the hand like the forearm it meets
      if (near > 0) { let m = null, md = 9; for (const [e, v] of arm) { const g = dist(v, n.q); if (g < md) { md = g; m = e; } } const o = [0, 1, 2].map((e) => nor[m * 4 + e]), mix = (g, axis) => g + (o[0] * axis.x + o[1] * axis.y + o[2] * axis.z - g) * near; x = mix(x, f); y = mix(y, k); z = mix(z, p); }
      pos[i * 3] = J.x + f.x * a + k.x * b + p.x * c; pos[i * 3 + 1] = J.y + f.y * a + k.y * b + p.y * c; pos[i * 3 + 2] = J.z + f.z * a + k.z * b + p.z * c;
      nor[i * 4] = f.x * x + k.x * y + p.x * z; nor[i * 4 + 1] = f.y * x + k.y * y + p.y * z; nor[i * 4 + 2] = f.z * x + k.z * y + p.z * z;
      setFade(i, 1 - smooth(0.008, 0.036, n.v[0]));
    }
    // hand and forearm are separate shells: give both the same bend across the wrist so no gap opens
    for (const [i, v] of [...arm, ...skin]) {
      const w = Math.round(smooth(-0.045, 0.03, v[0]) * 255);
      si[i * 4] = hand; si[i * 4 + 1] = fore; si[i * 4 + 2] = si[i * 4 + 3] = 0; sw[i * 4] = w; sw[i * 4 + 1] = 255 - w; sw[i * 4 + 2] = sw[i * 4 + 3] = 0;
    }
  }
  return tris;
}
