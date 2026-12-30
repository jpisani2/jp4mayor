// Offline support: cache the app shell so the installed app works without a connection.
const VERSION = 'ff-v15';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/main.js', './js/vendor/three.module.min.js',
  './js/core/util.js', './js/core/data.js', './js/core/hole.js', './js/core/compile.js', './js/core/painter.js',
  './js/core/store.js', './js/core/errors.js', './js/core/version.js', './js/core/clubstats.js', './js/core/share.js', './js/core/realcourses.js', './js/core/haptics.js', './js/core/audio.js',
  './js/game/engine.js', './js/game/assets.js', './js/game/ground.js', './js/game/sky.js', './js/game/golfer.js', './js/game/grip.js', './js/game/merge.js', './js/game/models.js', './js/game/trees.js', './js/game/scene.js', './js/game/physics.js', './js/game/swing.js', './js/game/sight.js', './js/game/spray.js', './js/game/replay.js', './js/game/play.js',
  './js/editor/editor.js', './js/ui/ui.js', './js/ui/screens.js',
  './textures/foliage_rgb.webp', './textures/foliage_a.webp', './textures/turf.webp', './textures/turf_n.webp', './textures/rough.webp', './textures/rough_n.webp', './textures/sand_n.webp', './textures/golfer.webp', './textures/golfer_n.webp', './textures/golfer.bin',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first, so updates pushed to GitHub show up, but only for so long: on a weak signal the
// saved copy opens instead. The first file that can't be had in time switches the whole launch to
// the saved copy, so the waits don't add up. The exception is a launch where changed code has
// already arrived: that is an update coming in, and mixing it with older files could break it.
const PAGE_WAIT = 3000, FILE_WAIT = 6000, SAVED_ONLY = 60000;
let savedOnlyUntil = 0, updating = false;
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(answer(e));
});
async function answer(e) {
  const req = e.request, page = req.mode === 'navigate';
  if (page) { savedOnlyUntil = 0; updating = false; } // every launch gives the network a fresh chance
  const saved = await caches.match(req, { ignoreSearch: true }) || (page ? await caches.match('./index.html') : undefined);
  if (saved && Date.now() < savedOnlyUntil) return saved;
  const net = fromNetwork(e, saved);
  if (!saved) return net;
  const got = net.catch(() => null);
  let res = await Promise.race([got, new Promise((r) => setTimeout(() => r(null), page ? PAGE_WAIT : FILE_WAIT))]);
  if (!res && updating) res = await got;
  if (res && Date.now() >= savedOnlyUntil) return res;
  if (!updating) savedOnlyUntil = Date.now() + SAVED_ONLY;
  return saved;
}
async function fromNetwork(e, saved) {
  const isCode = !/\.(webp|png|bin)$/.test(new URL(e.request.url).pathname);
  const old = saved && isCode ? saved.clone() : null;
  const res = await fetch(e.request);
  if (!res.ok) return res;
  const copy = res.clone();
  const body = await res.clone().arrayBuffer(); // all of it: a weak signal can start a file and never finish
  if (old) {
    if (same(body, await old.arrayBuffer())) return res;
    updating = true;
  }
  e.waitUntil(caches.open(VERSION).then((c) => c.put(e.request, copy)).catch(() => {}));
  return res;
}
function same(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a), y = new Uint8Array(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}
