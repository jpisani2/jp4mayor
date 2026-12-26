// Line of sight: works out what stands between the camera and the ball, so the flight camera can
// pick a spot with a clear view instead of ending up behind (or inside) a tree.
import { clamp } from '../core/util.js';

const PAD = 1.15; // leaves reach a little past the collision shapes

// squared distance to a tree's canopy, scaled so that anything below 1 is among the leaves
const canopyDist = (c, x, y, h) => {
  const [cy, rad, hh] = c.canopy;
  return ((x - c.x) ** 2 + (y - c.y) ** 2) / (rad * PAD) ** 2 + ((h - c.base - cy) / (hh * PAD)) ** 2;
};
const topOf = (c) => c.base + Math.max(c.canopy ? c.canopy[0] + c.canopy[2] * PAD : 0, c.solid?.[1] || 0, c.box?.[1] || 0);

// things tall enough to block a view, within a rectangle
export function blockersIn(world, x0, y0, x1, y1) {
  return world.colliders.list.filter((c) => c.x > x0 - 8 && c.x < x1 + 8 && c.y > y0 - 8 && c.y < y1 + 8 && topOf(c) - c.base > 1.3);
}

export function insideCanopy(list, x, y, h) {
  return list.some((c) => c.canopy && c.canopy[2] > 0.6 && canopyDist(c, x, y, h) < 1);
}

// How badly the view from a to b (each {x, y, h}) is blocked: 0 is clear, 1 is behind leaves, 2.5 is behind a hill
export function blockage(world, list, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dh = b.h - a.h, len = Math.hypot(dx, dy) || 1e-6;
  // the ground: leaves can be made see-through, a hillside cannot
  const n = clamp(Math.ceil(len / 5), 4, 40);
  for (let i = 1; i < n; i++) {
    const k = (i / n) * 0.98;
    if (world.heightAt(a.x + dx * k, a.y + dy * k) > a.h + dh * k + 0.1) return 2.5;
  }
  let worst = 0;
  for (const c of list) {
    const cx = c.x - a.x, cy = c.y - a.y;
    // quick reject: how far the trunk stands from the line, seen from above
    const k = clamp((cx * dx + cy * dy) / (len * len), 0, 1);
    const off = Math.hypot(cx - dx * k, cy - dy * k);
    if (off > c.R * PAD) continue;
    if (c.canopy) {
      // closest approach to the canopy, in a space where the canopy is a unit sphere
      const r = c.canopy[1] * PAD, v = c.canopy[2] * PAD;
      const px = -cx / r, py = -cy / r, ph = (a.h - c.base - c.canopy[0]) / v, qx = dx / r, qy = dy / r, qh = dh / v;
      const t = clamp(-(px * qx + py * qy + ph * qh) / (qx * qx + qy * qy + qh * qh || 1e-6), 0, 1);
      if ((px + qx * t) ** 2 + (py + qy * t) ** 2 + (ph + qh * t) ** 2 < 1) { worst = 1; continue; }
    }
    const z = a.h + dh * k - c.base;
    if (c.box && z < c.box[1]) return 2;
    if (c.solid && off < c.solid[0] && z < c.solid[1]) return 2;
    if (c.trunk && off < c.trunk[0] && z < c.trunk[1]) worst = Math.max(worst, 0.3);
  }
  return worst;
}

// Try camera spots from most to least preferred and return the one that sees the most of the shot.
// views: [{ penalty, at(p) -> {x, y, h} }], points: moments of the shot [{ t, x, y, h, weight }]
export function clearestView(world, list, views, points) {
  views.sort((a, b) => a.penalty - b.penalty);
  let best = null, bestCost = Infinity;
  for (const v of views) {
    if (bestCost <= v.penalty) break; // nothing further down the list can beat it
    let sum = 0, tot = 0;
    for (const p of points) {
      const c = v.at(p);
      tot += p.weight;
      sum += p.weight * (blockage(world, list, c, p) + (insideCanopy(list, c.x, c.y, c.h) ? 2 : 0));
    }
    const cost = v.penalty + (tot ? sum / tot : 0);
    if (cost < bestCost) { bestCost = cost; best = v; }
  }
  return best;
}
