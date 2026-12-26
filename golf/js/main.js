// App bootstrap & navigation.
import { loadSettings, requestPersist, db } from './core/store.js';
import { audioUnlock, applyVolumes } from './core/audio.js';
import { initEngine, setView } from './game/engine.js';
import { PlaySession } from './game/play.js';
import { Editor } from './editor/editor.js';
import { initScreens, showHome, showLibrary, importPayload, disposeHomeBg } from './ui/screens.js';
import { toast, storageToast } from './ui/ui.js';
import { normalizeHole } from './core/hole.js';

const api = {
  play(holes, opts = {}) {
    setView(null);
    disposeHomeBg();
    document.querySelectorAll('.screen').forEach((s) => s.remove());
    const s = new PlaySession({
      holes: holes.map(normalizeHole), index: opts.index || 0, round: opts.round || null,
      onExit: (res) => { if (res.edit) api.edit(res.edit); else showHome(); },
    });
    window.__ff.session = s;
    s.start().catch((e) => { console.error(e); toast('Something went wrong loading the hole'); s.exit({}); });
  },
  edit(hole) {
    setView(null);
    document.querySelectorAll('.screen').forEach((s) => s.remove());
    window.__ff.editor = new Editor({
      hole,
      onExit: (h) => { showLibrary(false, h.status === 'saved' ? 'saved' : 'draft').catch((e) => { storageToast(e); showHome(); }); },
      onPlay: (h) => api.play([h], {}),
    });
  },
};

window.__ff = { api, db };
// Any save or load that fails without its own handling still gets a message
window.addEventListener('unhandledrejection', (e) => { if (e.reason?.name === 'StorageError') { e.preventDefault(); storageToast(e.reason); } });
async function importFromLink() {
  const m = location.hash.match(/import=([^&]+)/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  try { await importPayload(decodeURIComponent(m[1]), !!document.querySelector('.screen')); } catch (e) { toast(e.message || 'Could not import shared code'); }
}
async function boot() {
  await loadSettings();
  initEngine(document.getElementById('gl'));
  initScreens(api);
  applyVolumes();
  document.addEventListener('pointerdown', () => { audioUnlock(); requestPersist(); }, { once: true });
  document.addEventListener('pointerup', audioUnlock); // any touch brings the sound back after a call, also one on the swing pad
  // prevent iOS double-tap zoom & pinch zoom of the page
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  await showHome();
  document.getElementById('splash')?.classList.add('gone');
  setTimeout(() => document.getElementById('splash')?.remove(), 800);
  // shared code via link
  window.addEventListener('hashchange', importFromLink); // opened in a tab where the game is already running
  await importFromLink();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  void db;
}
boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', `<div style="position:fixed;inset:0;display:grid;place-items:center;color:#fff;font:16px system-ui;padding:24px;text-align:center;background:#0d1a12">Linksmith couldn't start: ${String(e.message || e)}</div>`);
});
