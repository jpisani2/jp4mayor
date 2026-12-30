// What the stored shots say about each club and about putting. Shots played before Dec 30, 2026 have no side, pin,
// left, kind, set or hit, so everything that needs those counts only the shots that have them.
// A shot that was taken back with a mulligan (redo) was still hit, so it counts here.
import { S, CLUBS } from './data.js';
import { M2YD } from './util.js';

const GOOD = new Set([S.TEE, S.FAIRWAY, S.FIRSTCUT, S.FRINGE, S.GREEN]); // lies that cost no distance
const FULL_KINDS = new Set(['normal', 'draw', 'fade', 'high']);
const RECENT = 60; // full swings that count toward the usual distance, so it follows how the player hits it now
const STRAIGHT = 0.3; // swing error, either way, that still flies about where it was aimed

const lost = (s) => s.state === 'water' || s.state === 'oob';
const sorted = (a) => [...a].sort((x, y) => x - y);
// The value a share k of the way up a list of numbers
const at = (a, k) => { const v = sorted(a), i = (v.length - 1) * k, j = Math.floor(i); return v[j] + ((v[j + 1] ?? v[j]) - v[j]) * (i - j); };

// A full swing from a good lie that nothing got in the way of: what a club's distance is judged by
function isFull(s, club) {
  if (s.power < 0.9 || !GOOD.has(s.from) || s.hit) return false;
  // older shots don't say whether they were a chip or a flop, or hit a tree: a very short one is left out
  return s.kind ? FULL_KINDS.has(s.kind) : s.carry * M2YD > club.carry * 0.75;
}

// plays: newest first. power: the player power setting now. Lengths are in meters.
export function clubStats(plays, power = 1) {
  const by = new Map(CLUBS.map((c) => [c.id, []]));
  for (const p of plays) {
    const shots = p.shots || [], first = shots.findIndex((s) => !s.redo); // up to here they are all tee shots
    shots.map((s, i) => ({ ...s, tee: i <= first && p.par >= 4, date: p.date })).reverse().forEach((s) => by.get(s.club)?.push(s));
  }
  return CLUBS.filter((c) => !c.putter).map((club) => {
    const shots = by.get(club.id), swings = shots.filter((s) => isFull(s, club));
    // the player power setting changes every distance, so only shots made at this one are comparable
    const full = swings.filter((s) => !s.set || s.set === power).slice(0, RECENT), carries = full.map((s) => s.carry);
    const share = (f) => Math.round(shots.filter(f).length / shots.length * 100);
    const drives = shots.filter((s) => s.tee && s.state !== 'holed');
    const usual = full.length ? at(carries, 0.5) : null;
    const tries = shots.filter((s) => s.pin != null && !s.tee && s.from !== S.GREEN && usual && s.pin <= usual * 1.1);
    const left = shots.length ? share((s) => s.acc < -STRAIGHT) : 0, right = shots.length ? share((s) => s.acc > STRAIGHT) : 0;
    return {
      club, count: shots.length, full: full.length, otherPower: swings.some((s) => s.set && s.set !== power),
      carry: usual, total: full.some((s) => !lost(s)) ? at(full.filter((s) => !lost(s)).map((s) => s.total), 0.5) : null,
      range: full.length >= 5 ? [at(carries, 0.15), at(carries, 0.85)] : null,
      longest: Math.max(0, ...shots.filter((s) => !lost(s)).map((s) => s.total)),
      left, right, straight: 100 - left - right, lost: shots.filter(lost).length,
      fairways: drives.length ? [drives.filter((s) => !lost(s) && [S.FAIRWAY, S.FIRSTCUT, S.GREEN, S.FRINGE].includes(s.to)).length, drives.length] : null,
      greens: tries.length ? [tries.filter((s) => !lost(s) && (s.to === S.GREEN || s.state === 'holed')).length, tries.length] : null,
      pattern: full.filter((s) => s.side != null),
    };
  });
}

// Putts by how long they were. Bands are in the player's own units; tap-ins the game gives aren't counted.
export function puttStats(plays, metric) {
  const unit = metric ? 1 : 0.3048, edges = metric ? [0, 1, 2, 4, 8, Infinity] : [0, 3, 6, 12, 25, Infinity];
  const all = plays.flatMap((p) => (p.shots || []).filter((s) => s.club === 'PT' && s.pin != null && !s.tapin));
  const bands = edges.slice(1).map((hi, i) => {
    const lo = edges[i], list = all.filter((s) => s.pin >= lo * unit && s.pin < hi * unit);
    return { label: lo === 0 ? `Under ${hi}` : hi === Infinity ? `Over ${lo}` : `${lo} to ${hi}`, made: list.filter((s) => s.state === 'holed').length, of: list.length };
  });
  const far = all.filter((s) => s.pin >= edges[4] * unit && s.state !== 'holed');
  return { bands, count: all.length, longest: Math.max(0, ...all.filter((s) => s.state === 'holed').map((s) => s.pin)), lagFrom: edges[4], lag: far.length ? at(far.map((s) => s.left), 0.5) : null };
}
