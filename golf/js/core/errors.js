// Keeps a short record of anything that goes wrong. A phone has no console to look at, so the record
// can be copied as text instead. It never leaves the device by itself.
import { kvGet, kvSet, getSettings } from './store.js';
import { VERSION, RELEASED } from './version.js';

const KEEP = 20;
let list = [], loaded = null, timer = 0;

// Adds what was recorded before this launch
export function loadErrors() {
  loaded ??= kvGet('errors').then((old) => { list = [...(Array.isArray(old) ? old : []), ...list].slice(-KEEP); });
  return loaded;
}
async function save() {
  timer = 0;
  try { await loadErrors(); await kvSet('errors', list); } catch { /* storage may be the very thing that failed */ }
}
const describe = (e) => (e?.message ? `${e.name || 'Error'}: ${e.message}` : String(e));
const here = () => new URL('./', location.href).href;

export function noteError(e, where = '') {
  console.error(where, e, e?.cause ?? '');
  const what = describe(e) + (e?.cause ? ` (${describe(e.cause)})` : ''), last = list[list.length - 1];
  if (last && last.what === what && last.where === where) { last.times = (last.times || 1) + 1; last.at = Date.now(); }
  else list.push({ at: Date.now(), v: VERSION, where, what, stack: String(e?.stack || '').replaceAll(here(), '').slice(0, 1500) });
  if (list.length > KEEP) list.shift();
  timer ||= setTimeout(save, 500);
}
export const errorCount = () => list.length;

export function errorReport() {
  const s = getSettings(), app = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  return [
    'Linksmith error report', `Version ${VERSION} (${RELEASED}) · ${app ? 'home-screen app' : 'browser'}`, navigator.userAgent,
    `Screen ${innerWidth}×${innerHeight} at ${devicePixelRatio}x · graphics ${s.quality} · swing ${s.swing} · ${s.difficulty}`, '',
    ...(list.length ? [...list].reverse().map((x) => `${new Date(x.at).toLocaleString()} · v${x.v}${x.times > 1 ? ` · ${x.times} times` : ''}\n${x.where}\n${x.what}\n${x.stack}\n`) : ['No errors recorded.']),
  ].join('\n');
}
