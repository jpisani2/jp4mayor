// Replicas of real courses. Each is a data file in courses/, added to the player's own holes
// and courses with one tap; from then on they are ordinary holes that can be edited.
import { mulberry32 } from './util.js';
import { normalizeHole } from './hole.js';

export const REAL_COURSES = [
  { id: 'tpc-michigan', name: 'TPC Michigan', place: 'Dearborn, Michigan', holes: 18, par: 72, yards: 7025, file: './courses/tpc-michigan.json' },
];

// The file keeps each tree as [kind, x, y, size, distant]; everything else is a normal hole
export function expandHole(raw, data, i, now = Date.now()) {
  const { n, objects, shapes, ...rest } = raw, id = `${data.id}-${n}`, rnd = mulberry32(9000 + n);
  return normalizeHole({
    ...rest, ...data.look, id, name: `${data.name} #${n}`, parAuto: false, status: 'saved', created: now - i, updated: now - i, features: [],
    shapes: shapes.map((s, k) => ({ id: `${id}-s${k}`, ...s })),
    objects: objects.map(([kind, x, y, s, distant], k) => ({ id: `${id}-t${k}`, kind: data.kinds[kind], x, y, s, r: rnd() * Math.PI * 2, seed: Math.floor(rnd() * 1e6), ...(distant ? { auto: true } : {}) })),
  });
}

export async function loadRealCourse(entry) {
  const res = await fetch(entry.file).catch(() => null);
  if (!res?.ok) throw new Error(`Couldn’t download ${entry.name}. Check your connection and try again.`);
  const data = await res.json(), now = Date.now();
  const holes = data.holes.map((raw, i) => expandHole(raw, data, i, now));
  return { holes, course: { id: entry.id, name: entry.name, holes: holes.map((x) => x.id), created: now, updated: now } };
}
