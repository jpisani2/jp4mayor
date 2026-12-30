// Shows a shot again from new angles: beside the golfer for the swing, then from past where the ball ends up, looking
// back as it comes in, and slowed down for the moments worth seeing.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/util.js';
import { sfx } from '../core/audio.js';
import { blockersIn, clearestView } from './sight.js';
import { to3 } from './scene.js';

const SET = 0.4, BACK = 0.75, HOLD = 1.2; // seconds at address, for the backswing, and on the ball once it has stopped
const SLOWED = 0.35;
// What to slow down for, from how long before to how long after
const MOMENTS = { land: [0.15, 0.4], splash: [0.15, 0.6], cup: [0.7, 0.3], lip: [0.4, 0.5], pin: [0.2, 0.3], trunk: [0.15, 0.3], branch: [0.15, 0.3], rock: [0.15, 0.3], cactus: [0.15, 0.3] };

export class Replay {
  // session.flight is this replay's own copy of the shot while it runs. onEnd puts everything back.
  constructor(session, onEnd) {
    this.s = session; this.f = session.flight; this.onEnd = onEnd;
    this.t = 0; this.rate = 1; this.held = 0; this.view = null;
    const { r, start, putt, short } = this.f, w = session.world, landing = r.events.find((e) => e.type === 'land' || e.type === 'splash');
    this.top = Math.min(1.1, this.f.res.power) * (putt ? 0.55 : 2.7);
    this.slow = r.events.filter((e) => MOMENTS[e.type]).map((e) => [e.t - MOMENTS[e.type][0], e.t + MOMENTS[e.type][1]]);
    // putts and short shots are filmed from the far end throughout
    const landT = landing?.t ?? 0;
    this.cut = short ? -1 : Math.max(1, landT * 0.5, landT - 2);
    const points = [];
    for (const p of r.path) if (!points.length || p.t - points[points.length - 1].t >= 0.2) points.push({ ...p, weight: 1 });
    points.push({ ...r.path[r.path.length - 1], weight: 4 });
    const ground = (x, y) => { const lv = w.waterAt(x, y); return Math.max(w.heightAt(x, y), Number.isNaN(lv) ? -Infinity : lv); };
    // a camera placed from a spot: so far along (dx, dy), so far to the right of it, and so high
    const spot = (o, dx, dy, along, side, up, i) => {
      const x = o.x + dx * along + dy * side, y = o.y + dy * along - dx * side, c = { x, y, h: ground(x, y) + up };
      return { ...c, at: () => c, penalty: i * 0.015 + (w.inDomain(x, y) ? 0 : 0.6) };
    };
    const choose = (views, seen) => {
      const xs = [...seen, ...views].map((p) => p.x), ys = [...seen, ...views].map((p) => p.y);
      return clearestView(w, blockersIn(w, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), views, seen);
    };
    const hx = Math.sin(this.f.aim.heading), hy = Math.cos(this.f.aim.heading);
    this.golfer = to3(start.x - hy * 0.45, start.y + hx * 0.45, start.h + 0.75); // stands to the left of the ball
    if (!short) {
      const views = [[-3.4, 2.6, 0.9], [-3, 3.4, 1], [-4.6, 1.6, 1.4], [-3.4, -2.8, 1.1], [-5, 3.6, 2], [-6.5, 0.6, 2.4]].map(([a, s, u], i) => spot(start, hx, hy, a, s, u, i));
      this.behind = choose(views, points.filter((p) => p.t <= this.cut));
    }
    // seen from past the end of the shot: where it stopped, or where it came down if it spun back from there
    const to = putt ? r.end : r.landing, len = Math.hypot(to.x - start.x, to.y - start.y);
    const dx = len < 0.3 ? hx : (to.x - start.x) / len, dy = len < 0.3 ? hy : (to.y - start.y) / len;
    const spun = !putt && (r.landing.x - r.end.x) * dx + (r.landing.y - r.end.y) * dy > 0;
    const k = putt ? clamp(len * 0.3, 1.5, 2.6) : short ? clamp(len * 0.25, 3, 7) : 22, up = putt ? 0.55 : short ? 1.2 : 2.6;
    const views = [[1, 0.35, 1], [1, -0.35, 1], [1.2, 0, 1.4], [0.7, 0.8, 1], [0.7, -0.8, 1], [1.6, 0.5, 2.2], [1.6, -0.5, 2.2], [2.2, 0, 3.5], [0.3, 1.4, 2], [0.3, -1.4, 2], [3, 1, 6], [3, -1, 6], [-1, 1.2, 3], [-1, -1.2, 3]]
      .map(([a, s, u], i) => spot(spun ? r.landing : r.end, dx, dy, a * k, s * k, u * up, i));
    this.ahead = choose(views, points.filter((p) => p.t >= this.cut));
    session.ballPos = { x: start.x, y: start.y, h: start.h };
    this.film(0);
  }
  update(dt) {
    const { s, f } = this, swing = (this.t += dt) - SET - BACK;
    if (this.struck) {
      const slow = this.slow.some(([a, b]) => f.t > a && f.t < b);
      this.rate += ((slow ? SLOWED : 1) - this.rate) * (1 - Math.exp(-dt * 14));
      f.t += dt * this.rate;
      s.trackBall(f);
      s.poseThrough(dt * this.rate);
      if (f.t >= f.r.duration && (this.held += dt) > HOLD) { this.end(); return; }
    } else if (swing < 0) s.sc.golfer.pose(this.top * smoothstep(0, BACK, this.t - SET));
    else {
      if (!this.swung) { this.swung = true; sfx.swing(f.res.power); }
      if (s.poseDown(this.top, swing, f.putt)) { this.struck = true; s.followT = 0; s.strike(f); }
    }
    this.film(dt);
  }
  film(dt) {
    const { s, f } = this, b = s.ballPos, view = f.t < this.cut ? this.behind : this.ahead, cut = view !== this.view;
    const ball = to3(b.x, b.y, b.h), look = ball.clone();
    s.camPosT.copy(to3(view.x, view.y, view.h));
    if (f.putt) look.lerp(to3(f.r.end.x, f.r.end.y, f.r.end.h ?? b.h), 0.4); // keeps the hole in the picture too
    else if (f.t < 0.4) look.lerp(this.golfer, 1 - smoothstep(0, 0.4, f.t)); // the golfer, until the ball is away
    // a longer lens while the ball is far off
    const away = ball.distanceTo(s.camPosT), lens = view === this.behind ? clamp(55 / away, 0.5, 0.9) : f.short ? clamp((f.putt ? 5 : 14) / away, 0.6, 1) : 0.6;
    this.lens = cut ? lens : lerp(this.lens, lens, 1 - Math.exp(-dt * 4));
    s.fitFov(this.lens);
    if (view === this.ahead && !f.putt && !f.landed) this.lower(look, s.camPosT);
    s.camLookT.copy(look); s.camK = 20; s.lookK = 14;
    if (cut) { this.view = view; s.camPos.copy(s.camPosT); s.camLook.copy(look); s.lensClear = 0; }
  }
  // Turns the view down from a ball high in the air as far as the picture allows, so the ground it is heading for shows too
  lower(look, from) {
    const e = this.s.camera, d = look.clone().sub(from), flat = Math.hypot(d.x, d.z), up = Math.atan2(d.y, flat);
    look.copy(from).add(new THREE.Vector3(d.x, flat * Math.tan(up - clamp(up, 0, e.fov * Math.PI / 360 * 0.7)), d.z));
  }
  // A tap ends it early, but not one still left over from starting it
  skip() { if (this.t > 0.4) this.end(); }
  end() { if (!this.ended) { this.ended = true; this.onEnd(); } }
}
