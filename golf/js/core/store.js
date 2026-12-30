// Persistent storage on IndexedDB. Everything lives on this device, inside the
// installed home-screen app's own storage.
// The game was first called Fairway Forge. Keep 'fairway-forge' here and in the backup
// format below: changing it would hide existing saves and reject older backup files.
const DB_NAME = 'fairway-forge';
const DB_VER = 1;
const STORES = ['holes', 'courses', 'plays', 'rounds', 'kv'];
let dbp = null;

// iPhones can cut a home-screen app off from its storage while it sits in the background. The
// open connection is then useless, so it is dropped and opened again rather than kept forever.
const OPEN_LIMIT = 6000, WORK_LIMIT = 10000, BULK_LIMIT = 60000;
const NO_RETRY = ['QuotaExceededError', 'DataError', 'DataCloneError']; // a new connection won't help these

// What callers get when storage fails: the message is worded for the player.
export class StorageError extends Error {
  constructor(mode, cause) {
    super(mode === 'readonly' ? 'Couldn’t read your saved data. Try again, or reopen the game.'
      : cause?.name === 'QuotaExceededError' ? 'Not saved: this device is out of storage space.'
        : 'Not saved: the game couldn’t reach its storage.');
    this.name = 'StorageError'; this.cause = cause;
  }
}

function open() {
  if (dbp) return dbp;
  const p = dbp = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new DOMException('Storage took too long to open', 'TimeoutError')), OPEN_LIMIT);
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === 'kv' ? 'k' : 'id' });
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      const conn = req.result;
      if (dbp !== p) { conn.close(); return; } // too late: already replaced
      conn.onclose = conn.onversionchange = () => drop(p);
      resolve(conn);
    };
    req.onerror = () => { clearTimeout(timer); reject(req.error); };
  });
  return p;
}
function drop(p) {
  if (dbp === p) dbp = null;
  p.then((conn) => conn.close(), () => {});
}
// One transaction. fn gets the store, or a lookup function when several stores are named.
function run(conn, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const many = Array.isArray(store);
    const t = conn.transaction(store, mode);
    let out, failure = null;
    const fail = (e) => { failure = failure || e; try { t.abort(); } catch { /* already ended */ } reject(failure); };
    const timer = setTimeout(() => fail(new DOMException('Storage took too long', 'TimeoutError')), many ? BULK_LIMIT : WORK_LIMIT);
    t.oncomplete = () => { clearTimeout(timer); resolve(out); };
    t.onabort = () => { clearTimeout(timer); reject(failure || t.error || new DOMException('Storage was interrupted', 'AbortError')); };
    new Promise((r) => r(fn(many ? (s) => t.objectStore(s) : t.objectStore(store)))).then((r) => { out = r; }, fail);
  });
}
async function tx(store, mode, fn) {
  for (let last = false; ; last = true) {
    const p = open();
    try { return await run(await p, store, mode, fn); } catch (e) {
      const retry = !NO_RETRY.includes(e?.name);
      if (retry) drop(p);
      if (last || !retry) throw new StorageError(mode, e);
    }
  }
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const db = {
  async all(store) { return tx(store, 'readonly', (s) => reqP(s.getAll())); },
  async get(store, id) { return tx(store, 'readonly', (s) => reqP(s.get(id))); },
  async put(store, obj) { return tx(store, 'readwrite', (s) => reqP(s.put(obj))); },
  async del(store, id) { return tx(store, 'readwrite', (s) => reqP(s.delete(id))); },
  async clear(store) { return tx(store, 'readwrite', (s) => reqP(s.clear())); },
};

// Settings ----------------------------------------------------------------------------
export const DEFAULT_SETTINGS = {
  units: 'y', swing: 'swipe', difficulty: 'amateur', quality: 'auto', volume: 0.8, ambience: 0.7, sfx: 0.9,
  haptics: true, power: 1, tee: 'blue', golfer: { shirt: '#1f6fd1', pants: '#2b2f38', cap: '#ffffff', skin: '#e0ac85' },
  showTracer: true, intro: true, camShake: true, leftHanded: false, mulligans: 0,
};
let settings = null;
// If the stored settings can't be read at launch the game runs on the defaults, but they are never
// written over what is stored: that is read first, and changes made meanwhile (early) go on top.
let known = false, early = {}, reading = null;
function readSettings() {
  reading ??= db.get('kv', 'settings').then((r) => {
    settings = { ...DEFAULT_SETTINGS, ...(r?.v || {}), ...early };
    settings.golfer = { ...DEFAULT_SETTINGS.golfer, ...(r?.v?.golfer || {}), ...(early.golfer || {}) };
    known = true; early = {};
  }).finally(() => { reading = null; });
  return reading;
}
export async function loadSettings() {
  try { await readSettings(); } catch { settings ??= { ...DEFAULT_SETTINGS }; }
  return settings;
}
// Tries again if they couldn't be read at launch. Returns whether the player's own settings just came in.
export async function retrySettings() {
  if (known) return false;
  await loadSettings();
  return known;
}
export function settingsKnown() { return known; }
export function getSettings() { return settings || { ...DEFAULT_SETTINGS }; }
export async function saveSettings(patch) {
  const old = getSettings();
  settings = { ...old, ...patch };
  if (!known) {
    // the golfer arrives whole: keep only the color that was changed
    const look = patch.golfer && Object.fromEntries(Object.entries(patch.golfer).filter(([k, v]) => v !== old.golfer[k]));
    early = { ...early, ...patch, golfer: { ...early.golfer, ...look } };
    await readSettings();
  }
  await db.put('kv', { k: 'settings', v: settings });
  return settings;
}
export async function kvGet(k) { try { return (await db.get('kv', k))?.v; } catch { return undefined; } }
export async function kvSet(k, v) { return db.put('kv', { k, v }); }
export async function kvDel(k) { return db.del('kv', k); }
// Notes about this device: a single hole in progress, when the last backup was made, recorded errors.
// They stay out of backups, which would otherwise bring old ones back.
const LOCAL = ['inplay', 'backup', 'errors'];

export async function requestPersist() {
  try {
    if (navigator.storage?.persist) {
      const already = await navigator.storage.persisted();
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch { /* ignore */ }
  return false;
}
export async function storageInfo() {
  const out = { persisted: false, usage: 0, quota: 0 };
  try {
    if (navigator.storage?.persisted) out.persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); out.usage = e.usage; out.quota = e.quota; }
  } catch { /* ignore */ }
  return out;
}

// Backup ----------------------------------------------------------------------------------
export async function exportAll() {
  const data = { app: 'fairway-forge', v: 1, date: Date.now() };
  for (const s of STORES) data[s] = await db.all(s);
  data.kv = data.kv.filter((o) => !LOCAL.includes(o.k));
  return data;
}
const changedAt = (o) => o.updated || o.date || 0;
const listIn = (data, s) => (Array.isArray(data[s]) ? data[s] : []).filter((o) => o?.[s === 'kv' ? 'k' : 'id'] != null);
export function readBackup(text) {
  let data = null;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  if (data?.app !== 'fairway-forge') throw new Error('Not a Linksmith backup file');
  return data;
}
// Holes and courses changed on this device since the backup was made.
export async function newerThanBackup(data) {
  const out = [];
  for (const s of ['holes', 'courses']) {
    const mine = new Map((await db.all(s)).map((o) => [o.id, o]));
    for (const o of listIn(data, s)) { const m = mine.get(o.id); if (m && changedAt(m) > changedAt(o)) out.push(m); }
  }
  return out;
}
// Adds the backup to what's here, all or nothing. Newer work on this device is kept unless
// replaceNewer is set, which covers holes and courses only: scores never go backwards.
export async function importAll(data, replaceNewer = false) {
  await tx(STORES, 'readwrite', async (at) => {
    for (const s of STORES) {
      const replace = replaceNewer && (s === 'holes' || s === 'courses');
      for (const o of listIn(data, s)) {
        if (s === 'kv' && LOCAL.includes(o.k)) continue;
        const mine = replace ? null : await reqP(at(s).get(s === 'kv' ? o.k : o.id));
        if (!mine || changedAt(mine) <= changedAt(o)) at(s).put(o);
      }
    }
  });
  await loadSettings();
}
