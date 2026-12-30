// Menu screens: home, holes library, courses, stats, settings.
import * as THREE from 'three';
import { CLIMATES, scoreName, TEE_SETS, SURF, MULLIGANS } from '../core/data.js';
import { generateHole, emptyHole, holePar, holeYards, normalizeHole, holeSig, defaultTee, teeChoices } from '../core/hole.js';
import { compileHole } from '../core/compile.js';
import { renderThumb } from '../core/painter.js';
import { db, getSettings, saveSettings, retrySettings, settingsKnown, storageInfo, exportAll, importAll, readBackup, newerThanBackup, requestPersist, kvGet, kvSet, kvDel, DEFAULT_SETTINGS } from '../core/store.js';
import { noteError, errorCount } from '../core/errors.js';
import { VERSION, RELEASED } from '../core/version.js';
import { encodeHole, encodeCourse, decodePayload, shareLink } from '../core/share.js';
import { REAL_COURSES, loadRealCourse } from '../core/realcourses.js';
import { applyVolumes, sfx, audioUnlock } from '../core/audio.js';
import { clubStats, puttStats } from '../core/clubstats.js';
import { uid, M2YD, mulberry32, fmtDistLong, fmtShort } from '../core/util.js';
import { h, icon, btn, modal, toast, storageToast, confirmDialog, promptDialog, segmented, slider, toggle, copyText, reportBtn } from './ui.js';
import { buildScene, to3 } from '../game/scene.js';
import { setView, applyQuality, engine } from '../game/engine.js';
import { loadTextures } from '../game/assets.js';

let app = null;
export function initScreens(api) { app = api; }

function screen(cls, ...kids) {
  const el = h('div', { class: `screen ${cls}` }, ...kids);
  const root = document.getElementById('app');
  root.querySelectorAll('.screen').forEach((s) => s.remove());
  if (cls !== 'home') setView(null); // menus are opaque: stop rendering 3D behind them
  root.append(el);
  setTimeout(() => el.classList.add('in'), 16);
  return el;
}
function header(title, onBack, right) {
  return h('div', { class: 'scr-head' }, h('button', { class: 'hbtn', onclick: () => { sfx.click(); onBack(); } }, icon('back')), h('h2', {}, title), right || h('span'));
}
const thumbCache = new Map();
function thumb(hole, w = 150, hgt = 210) {
  const key = hole.id + ':' + hole.updated + ':' + w;
  if (!thumbCache.has(key)) thumbCache.set(key, renderThumb(hole, w, hgt, { dpr: 2 }).toDataURL('image/jpeg', 0.82));
  return h('img', { class: 'thumb', src: thumbCache.get(key), alt: '' });
}
const units = () => getSettings().units;
const yd = (hole) => `${holeYards(hole, units())}${units() === 'm' ? 'm' : 'y'}`;

// Home background ---------------------------------------------------------------------
let homeBg = null, homeBuilding = false;
async function startHomeBackground() {
  if (homeBg) { setView(homeBg.view); return; }
  if (homeBuilding) return;
  homeBuilding = true;
  try { await buildHomeBackground(); } catch (e) { noteError(e, 'Building the home background'); } finally { homeBuilding = false; }
}
async function buildHomeBackground() {
  const holes = (await db.all('holes')).filter((h0) => h0.status === 'saved').sort((a, b) => b.updated - a.updated);
  const hole = holes[0] ? normalizeHole(holes[0]) : generateHole({ par: 4, climate: ['parkland', 'desert', 'tropical', 'alpine', 'autumn', 'links'][new Date().getDate() % 6], seed: 20240 + new Date().getDate() });
  hole.time = hole.time === 'midday' ? 'afternoon' : hole.time;
  await new Promise((r) => setTimeout(r, 60));
  await loadTextures(engine.renderer);
  if (!document.querySelector('.screen')) return; // a hole was opened meanwhile, and needs the memory: home builds this again later
  const world = compileHole(hole);
  const sc = buildScene(world, { quality: engine.quality === 'high' ? 'medium' : engine.quality, wind: { x: 1, y: 2 } });
  sc.golfer.group.visible = false; sc.ball.visible = false; sc.ballShadow.visible = false; sc.target.visible = false;
  const cam = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 9000);
  const pin = world.pin, tee = defaultTee(hole)?.spot || [0, 0];
  const mid = [(pin.x + tee[0]) / 2, (pin.y + tee[1]) / 2];
  const len = Math.hypot(pin.x - tee[0], pin.y - tee[1]);
  const view = {
    scene: sc.scene, camera: cam,
    update: (dt, t) => {
      const a = t * 0.035;
      const r = len * 0.62;
      const cx = mid[0] + Math.sin(a) * r, cy = mid[1] - Math.cos(a) * r;
      cam.position.copy(to3(cx, cy, world.heightAt(cx, cy) + 38 + Math.sin(t * 0.1) * 6));
      cam.lookAt(to3(mid[0], mid[1] + len * 0.1, world.heightAt(mid[0], mid[1])));
      sc.update(dt, t, cam, to3(mid[0], mid[1], 0));
    },
  };
  homeBg = { view, sc };
  if (document.querySelector('.screen.home')) setView(view);
}
export function disposeHomeBg() { if (homeBg) { homeBg.sc.dispose(); homeBg = null; } }

// Home --------------------------------------------------------------------------------
// The shot to go on from in a hole that was left halfway. None if the hole has been changed since: its ground may have moved.
const leftAt = (now, hole, index = 0) => (now && hole && now.index === index && now.sig === holeSig(hole) ? now : null);
const nextUp = (r) => r.scores.filter(Boolean).length;
const homeCard = (title, text, onclick, cls = '') => h('button', { class: `resume-card ${cls}`, onclick: () => { sfx.click(); onclick(); } }, h('b', {}, title), h('span', {}, text));
async function roundCard(r) {
  if (!r) return null;
  const i = nextUp(r), raw = r.now && await db.get('holes', r.holeIds[i]), now = raw && leftAt(r.now, normalizeHole(raw), i);
  return homeCard('Resume round', `${r.courseName} · hole ${i + 1} of ${r.holeIds.length}${now ? `, stroke\u00a0${now.strokes + 1}` : ''}`, () => resumeRound(r));
}
async function holeCard() {
  const now = await kvGet('inplay'), raw = now && await db.get('holes', now.holeId);
  if (!raw) return null;
  const hole = normalizeHole(raw);
  return leftAt(now, hole) && homeCard('Resume hole', `${hole.name} · stroke\u00a0${now.strokes + 1}`, () => app.play([hole], { saved: now }));
}
export async function showHome() {
  // home always opens: it is where the game goes when something else fails
  let readable = true;
  const rounds = (await db.all('rounds').catch((e) => { readable = false; storageToast(e); return []; })).filter((r) => !r.complete && r.holeIds.length).sort((a, b) => b.updated - a.updated);
  if (readable && await retrySettings()) applyVolumes();
  const card = (p) => p.catch((e) => { noteError(e, 'Finding what to resume'); return null; });
  const cards = h('div', { class: 'resume-row' }, readable ? [await card(roundCard(rounds[0])), await card(holeCard())] : []);
  const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const el = screen('home',
    h('div', { class: 'home-shade' }),
    h('div', { class: 'logo' }, h('div', { class: 'logo-mark' }, h('span', { class: 'lm-flag' }), h('span', { class: 'lm-ball' })),
      h('h1', {}, 'LINK', h('b', {}, 'SMITH')), h('p', {}, 'Design it. Play it. Master it.')),
    h('div', { class: 'home-actions' },
      cards,
      h('div', { class: 'big-row' },
        h('button', { class: 'big-btn play', onclick: () => { sfx.click(); playMenu(); } }, icon('play'), h('b', {}, 'Play'), h('span', {}, 'Holes, courses & quick rounds')),
        h('button', { class: 'big-btn design', onclick: () => { sfx.click(); newHoleFlow(); } }, icon('edit'), h('b', {}, 'Design'), h('span', {}, 'Build a new hole'))),
      h('div', { class: 'small-row' },
        h('button', { class: 'sm-btn', onclick: () => { sfx.click(); showLibrary(); } }, icon('flag'), h('span', {}, 'My Holes')),
        h('button', { class: 'sm-btn', onclick: () => { sfx.click(); showCourses(); } }, icon('map'), h('span', {}, 'Courses')),
        h('button', { class: 'sm-btn', onclick: () => { sfx.click(); showStats(); } }, icon('chart'), h('span', {}, 'Stats')),
        h('button', { class: 'sm-btn', onclick: () => { sfx.click(); showSettings(); } }, icon('gear'), h('span', {}, 'Settings')))),
    !standalone ? h('div', { class: 'install-tip' }, h('b', {}, 'Install for the full experience'), h('span', {}, 'In Safari tap Share → “Add to Home Screen”. Your holes, courses and history are saved inside the installed app.')) : null);
  el.addEventListener('pointerdown', () => audioUnlock(), { once: true });
  startHomeBackground();
  if (homeBg) setView(homeBg.view);
  if (readable) offerBackup(cards).catch((e) => noteError(e, 'Checking for a backup'));
}

// Backup reminder ----------------------------------------------------------------------
// Everything lives on this phone only, so home asks for a backup when there is work that isn't in one:
// soon the first time, then every two weeks.
const DAY = 86400000, FIRST_BACKUP = 3 * DAY, NEXT_BACKUP = 14 * DAY, ASK_AGAIN = 7 * DAY;
const daysAgo = (t) => { const n = Math.floor((Date.now() - t) / DAY); return n < 1 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };
async function offerBackup(cards) {
  const { at = 0, later = 0 } = await kvGet('backup') || {};
  if (Date.now() < Math.max(later, at + NEXT_BACKUP)) return;
  // a hole or course that was only added or generated, never worked on, can be had again
  const worked = [...await db.all('holes'), ...await db.all('courses')].filter((x) => x.updated - x.created > 1000).map((x) => x.updated);
  const fresh = [...worked, ...(await db.all('plays')).map((p) => p.date)].filter((t) => t > at);
  if (!fresh.length || (!at && Date.now() - Math.min(...fresh) < FIRST_BACKUP)) return;
  const el = homeCard('Back up your game', at ? `Last backup ${daysAgo(at)}` : 'Your holes are only on this phone', async () => {
    const ready = exportAll(); // gathered while the question is up: iPhones only open the share sheet right after a tap
    ready.catch(() => {});
    const v = await modal({
      title: 'Back up your game',
      body: h('p', {}, 'Your holes, courses and scores are stored only on this device, and deleting the app deletes them. Save a copy to Files or send it to yourself.'),
      actions: [{ label: 'Later', value: 'later', cls: 'ghost' }, { label: 'Back Up Now', value: 'ok', cls: 'primary' }],
    });
    if (v === 'later') { await kvSet('backup', { at, later: Date.now() + ASK_AGAIN }); el.remove(); }
    else if (v === 'ok' && await doExport(ready)) el.remove();
  }, 'backup');
  cards.append(el);
}

// Play menu ----------------------------------------------------------------------------
async function playMenu() {
  const holes = (await db.all('holes')).map(normalizeHole);
  const saved = holes.filter((x) => x.status === 'saved');
  const courses = await db.all('courses');
  const v = await modal({
    title: 'Play', cls: 'sheet',
    body: h('div', { class: 'menu-list' },
      menuItem('dice', 'Quick Play', 'A fresh generated hole in any climate', 'quick'),
      menuItem('flag', 'Play a Hole', `${holes.length} hole${holes.length === 1 ? '' : 's'} designed · ${saved.length} in collection`, 'hole', !holes.length),
      menuItem('map', 'Play a Course', courses.length ? `${courses.length} course${courses.length === 1 ? '' : 's'}` : `Add ${REAL_COURSES[0].name} or build your own`, 'course'),
      menuItem('star', 'Random Round', 'Play 3, 6 or 9 holes from your collection', 'random', saved.length < 3)),
  });
  if (v === 'quick') quickPlay();
  else if (v === 'hole') showLibrary(true);
  else if (v === 'course') showCourses(true);
  else if (v === 'random') randomRound(saved);
}
function menuItem(ic, title, sub, value, disabled) {
  return h('button', { class: `menu-item ${disabled ? 'disabled' : ''}`, onclick: (e) => { if (disabled) return; sfx.click(); e.currentTarget.closest('.modal-wrap')._close(value); } }, icon(ic), h('div', {}, h('b', {}, title), h('span', {}, sub)));
}
const took = (n) => (n ? ` · ${n} mulligan${n > 1 ? 's' : ''}` : '');
// Before a hole or a round: which tees, how many mulligans, and whether it's for a score or for practice. The choices
// are remembered for next time. Null if it was closed.
async function startSheet(title, holes, okLabel) {
  const s = getSettings(), tees = teeChoices(holes);
  let tee = tees.some((t) => t.set === s.tee) ? s.tee : defaultTee(holes[0], s.tee)?.set;
  const grid = h('div', { class: 'tee-grid' }, tees.map((t) => h('button', { class: t.set === tee ? 'on' : '', onclick: (e) => {
    tee = t.set; saveSettings({ tee }); sfx.tick();
    grid.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
  } }, h('b', {}, h('i', { style: { background: TEE_SETS[t.set].color } }), TEE_SETS[t.set].label), h('span', {}, `${t.lens.reduce((a, m) => a + Math.round(m * (units() === 'm' ? 1 : M2YD)), 0).toLocaleString()} ${units() === 'm' ? 'm' : 'yds'}`))));
  const v = await modal({
    title, cls: 'sheet',
    body: h('div', { class: 'start' },
      tees.length > 1 ? [h('h4', {}, 'Tees'), grid] : null,
      h('h4', {}, 'Mulligans'), segmented(MULLIGANS, s.mulligans, (m) => { saveSettings({ mulligans: m }); }),
      h('p', { class: 'note' }, 'A mulligan takes your last shot back. The score still counts, just not as your best.'),
      h('p', { class: 'note' }, 'Practice keeps no score: hit any shot again, or move the ball anywhere.')),
    actions: [{ label: 'Practice', value: 'practice', cls: 'ghost' }, { label: okLabel, value: 'play', cls: 'primary' }],
  });
  return v && { tee, practice: v === 'practice' };
}
async function startHole(hole) {
  const how = await startSheet(hole.name, [hole], 'Play');
  if (how) app.play([hole], { practice: how.practice });
}
async function quickPlay() {
  const sel = await pickClimateAndPar('Quick Play', 'Generate & Play');
  if (!sel) return;
  const hole = generateHole({ par: sel.par, climate: sel.climate });
  hole.name = hole.name;
  await db.put('holes', hole);
  app.play([hole], {});
}
async function randomRound(saved) {
  const n = await modal({ title: 'Random Round', body: h('p', {}, 'Holes are drawn at random from your collection.'), actions: [3, 6, 9].filter((k) => k <= saved.length).map((k) => ({ label: `${k} holes`, value: k, cls: 'primary' })).concat([{ label: 'Cancel', value: null, cls: 'ghost' }]) });
  if (!n) return;
  const pick = [...saved].sort(() => Math.random() - 0.5).slice(0, n);
  startRound({ id: 'random', name: 'Random Round', holes: pick.map((x) => x.id) }, pick);
}
async function pickClimateAndPar(title, okLabel, withMode = false) {
  let climate = 'parkland', par = 4, mode = 'generate';
  const grid = h('div', { class: 'climate-grid' }, Object.entries(CLIMATES).map(([k, c]) => h('button', { class: `cl-card cl-${k} ${k === climate ? 'on' : ''}`, onclick: (e) => { climate = k; grid.querySelectorAll('.cl-card').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on'); sfx.tick(); } }, h('b', {}, c.name), h('span', {}, c.blurb))));
  const body = h('div', {}, h('h4', {}, 'Climate'), grid, h('h4', {}, 'Par'), segmented([[3, 'Par 3'], [4, 'Par 4'], [5, 'Par 5']], par, (v) => { par = v; }),
    withMode ? h('div', {}, h('h4', {}, 'Start from'), segmented([['generate', 'Generated layout'], ['blank', 'Simple template']], mode, (v) => { mode = v; }), h('p', { class: 'note' }, 'Generated layouts are fully editable: every bunker, tree and slope can be changed.')) : null);
  const v = await modal({ title, body, cls: 'sheet', actions: [{ label: 'Cancel', value: null, cls: 'ghost' }, { label: okLabel, value: 'ok', cls: 'primary' }] });
  return v === 'ok' ? { climate, par, mode } : null;
}
export async function newHoleFlow() {
  const sel = await pickClimateAndPar('New Hole', 'Start Designing', true);
  if (!sel) return;
  const hole = sel.mode === 'blank' ? emptyHole(sel.par, sel.climate) : generateHole({ par: sel.par, climate: sel.climate });
  await db.put('holes', hole);
  app.edit(hole);
}

// Library ---------------------------------------------------------------------------------
export async function showLibrary(playMode = false, tab = 'saved') {
  const holes = (await db.all('holes')).map(normalizeHole).sort((a, b) => b.updated - a.updated);
  const plays = await db.all('plays');
  const best = {}, count = {};
  for (const p of plays) { if (!p.mulligans) best[p.holeId] = Math.min(best[p.holeId] ?? 99, p.strokes); count[p.holeId] = (count[p.holeId] || 0) + 1; }
  const list = h('div', { class: 'card-grid' });
  const render = () => {
    list.innerHTML = '';
    const items = holes.filter((x) => (tab === 'saved' ? x.status === 'saved' : x.status !== 'saved'));
    if (!items.length) list.append(h('div', { class: 'empty' }, tab === 'saved' ? 'No holes in your collection yet. Design a hole, play it, and tap “Add to Collection” when you love it.' : 'No drafts. Tap + to design a hole.'));
    for (const hole of items) {
      const par = holePar(hole);
      list.append(h('button', { class: 'hole-card', onclick: () => holeActions(hole, playMode) },
        thumb(hole),
        h('div', { class: 'hcd-info' }, h('b', {}, hole.name), h('span', {}, `Par ${par} · ${yd(hole)} · ${CLIMATES[hole.climate].name}`),
          h('span', { class: 'hcd-stat' }, count[hole.id] ? `${best[hole.id] ? `Best ${best[hole.id]} (${scoreName(best[hole.id], par)}) · ` : ''}${count[hole.id]} play${count[hole.id] > 1 ? 's' : ''}` : 'Not played yet')),
        hole.status === 'saved' ? h('i', { class: 'hcd-star', html: icon('starFill').innerHTML }) : null));
    }
  };
  const tabs = segmented([['saved', `★ Collection (${holes.filter((x) => x.status === 'saved').length})`], ['draft', `Drafts (${holes.filter((x) => x.status !== 'saved').length})`]], tab, (v) => { tab = v; render(); });
  screen('lib',
    header(playMode ? 'Choose a Hole' : 'My Holes', () => showHome(), h('div', { class: 'head-btns' },
      h('button', { class: 'hbtn', title: 'Import', onclick: () => importCode() }, icon('download')),
      h('button', { class: 'hbtn', title: 'New', onclick: () => newHoleFlow() }, icon('plus')))),
    h('div', { class: 'scr-body' }, tabs, list));
  render();
}
async function holeActions(hole, playMode) {
  if (playMode) { startHole(hole); return; }
  const v = await modal({
    title: hole.name, cls: 'sheet',
    body: h('div', {}, h('div', { class: 'act-thumb' }, thumb(hole, 220, 260)),
      h('div', { class: 'menu-list' },
        menuItem('play', 'Play', `Par ${holePar(hole)} · ${yd(hole)}`, 'play'),
        menuItem('edit', 'Edit Design', 'Open in the designer', 'edit'),
        menuItem(hole.status === 'saved' ? 'star' : 'starFill', hole.status === 'saved' ? 'Remove from Collection' : 'Add to Collection', hole.status === 'saved' ? 'Move back to drafts' : 'Make it available for courses', 'star'),
        menuItem('copy', 'Duplicate', 'Make a copy to riff on', 'dup'),
        menuItem('share', 'Share', 'Get a code or link for a friend', 'share'),
        menuItem('trash', 'Delete', 'Permanently remove this hole', 'del'))),
  });
  if (v === 'play') startHole(hole);
  else if (v === 'edit') app.edit(hole);
  else if (v === 'star') { hole.status = hole.status === 'saved' ? 'draft' : 'saved'; hole.updated = Date.now(); await db.put('holes', hole); toast(hole.status === 'saved' ? 'Added to collection ★' : 'Moved to drafts'); showLibrary(false, hole.status === 'saved' ? 'saved' : 'draft'); }
  else if (v === 'dup') { const c = JSON.parse(JSON.stringify(hole)); c.id = uid(); c.name = `${hole.name} II`; c.status = 'draft'; c.created = c.updated = Date.now(); await db.put('holes', c); toast('Duplicated to drafts'); showLibrary(false, 'draft'); }
  else if (v === 'share') shareHole(hole);
  else if (v === 'del') { if (await confirmDialog('Delete hole?', `“${hole.name}” will be permanently deleted from this device. Its play history is kept.`, 'Delete', true)) { await db.del('holes', hole.id); toast('Deleted'); showLibrary(false, hole.status === 'saved' ? 'saved' : 'draft'); } }
}
async function shareHole(hole) {
  const code = await encodeHole(hole);
  shareCodeModal(`Share “${hole.name}”`, code);
}
function shareCodeModal(title, code) {
  const link = shareLink(code);
  const ta = h('textarea', { class: 'field code', readonly: true }, code);
  modal({
    title, cls: 'sheet',
    body: h('div', {}, h('p', { class: 'note' }, 'Anyone with Linksmith can import this. Opening the link imports it automatically.'), ta,
      h('div', { class: 'sh-actions' },
        btn('Copy code', async () => { toast(await copyText(code) ? 'Code copied' : 'Copy failed'); }, 'ghost'),
        btn('Copy link', async () => { toast(await copyText(link) ? 'Link copied' : 'Copy failed'); }, 'ghost'),
        navigator.share ? btn('Share…', () => navigator.share({ title: 'Linksmith hole', url: link }).catch(() => {}), 'primary') : null)),
    actions: [{ label: 'Done', value: 'x', cls: 'primary' }],
  });
}
export async function importCode(prefill = '') {
  const ta = h('textarea', { class: 'field code', placeholder: 'Paste a FF1… code or link' }, prefill);
  const v = await modal({ title: 'Import Hole or Course', body: ta, cls: 'sheet', actions: [{ label: 'Cancel', value: null, cls: 'ghost' }, { label: 'Import', value: 'ok', cls: 'primary' }] });
  if (v !== 'ok') return;
  try { await importPayload(ta.value); } catch (e) { toast(e.message || 'Could not import'); }
}
// Everything in a code is checked before any of it is stored: a hole that can't be drawn would keep the lists from opening
function readImport(data) {
  try {
    const fresh = (x) => {
      const hole = normalizeHole({ ...x, id: uid(), status: 'saved', created: Date.now(), updated: Date.now() });
      if (!hole.shapes.length) throw new Error('empty hole');
      yd(hole); holePar(hole); thumb(hole);
      return hole;
    };
    if (data.t === 'hole') return { holes: [fresh(data.hole)] };
    const byId = new Map();
    for (const x of data.holes) if (!byId.has(x.id)) byId.set(x.id, fresh(x)); // older codes repeat a hole that is played twice
    const ids = data.course.holes.map((id) => byId.get(id)?.id).filter(Boolean);
    if (!ids.length) throw new Error('empty course');
    return { holes: [...byId.values()], course: { id: uid(), name: data.course.name, holes: ids, created: Date.now(), updated: Date.now() } };
  } catch (e) { console.warn('import', e); throw new Error('That code is damaged. Nothing was imported.'); }
}
// open: go to the list it landed in. Not during a round or while designing, where it would close what's on screen.
export async function importPayload(text, open = true) {
  const { holes, course } = readImport(await decodePayload(text));
  for (const hole of holes) await db.put('holes', hole);
  if (course) await db.put('courses', course);
  toast(course ? `Imported course “${course.name}”` : `Imported “${holes[0].name}” ★`);
  if (!open) return;
  if (course) showCourses(); else showLibrary(false, 'saved');
}

// Courses -------------------------------------------------------------------------------
// A round is also closed when one of its holes is deleted. Only one with every hole scored counts as played.
const playedOut = (r) => r.complete && r.scores.filter(Boolean).length >= r.holeIds.length;
const roundTotals = (r) => r.scores.filter(Boolean).reduce((a, s) => ({ strokes: a.strokes + s.strokes, toPar: a.toPar + s.strokes - s.par, mulligans: a.mulligans + (s.mulligans || 0) }), { strokes: 0, toPar: 0, mulligans: 0 });
const parText = (n) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `${n}`);
export async function showCourses(playMode = false) {
  const courses = (await db.all('courses')).sort((a, b) => b.updated - a.updated);
  const holes = new Map((await db.all('holes')).map((x) => [x.id, normalizeHole(x)]));
  const rounds = await db.all('rounds');
  const saved = [...holes.values()].filter((x) => x.status === 'saved');
  const list = h('div', { class: 'course-list' });
  if (!courses.length) list.append(h('div', { class: 'empty' }, saved.length >= 3 ? 'Build your first course from the holes in your collection.' : `Courses are built from holes in your collection. You have ${saved.length} — add at least 3 to create a course (9 or 18 for a full round).`));
  for (const c of courses) {
    const hs = c.holes.map((id) => holes.get(id)).filter(Boolean);
    const par = hs.reduce((a, x) => a + holePar(x), 0);
    const len = hs.reduce((a, x) => a + holeYards(x, units()), 0);
    // measured against the par of the holes that were played, which may not be the course's holes now
    const done = rounds.filter((r) => r.courseId === c.id && playedOut(r)).map(roundTotals).sort((a, b) => a.toPar - b.toPar || a.strokes - b.strokes), best = done.find((t) => !t.mulligans);
    list.append(h('button', { class: 'course-card', onclick: () => courseActions(c, hs, playMode) },
      h('div', { class: 'cc-strip' }, hs.slice(0, 6).map((x) => thumb(x, 70, 100))),
      h('div', { class: 'cc-info' }, h('b', {}, c.name), h('span', {}, `${hs.length} holes · Par ${par} · ${len.toLocaleString()}${units() === 'm' ? 'm' : 'y'}`), h('span', { class: 'hcd-stat' }, done.length ? `${best ? `Best round ${best.strokes} (${parText(best.toPar)}) · ` : ''}${done.length} played` : 'Not played yet'))));
  }
  const toAdd = REAL_COURSES.filter((r) => !courses.some((c) => c.id === r.id));
  if (toAdd.length) list.append(h('h4', {}, 'Real courses'));
  for (const r of toAdd) {
    const card = h('button', { class: 'course-card real', onclick: () => addRealCourse(r, card, playMode) },
      icon('download'), h('div', { class: 'cc-info' }, h('b', {}, r.name), h('span', {}, `${r.place} · ${r.holes} holes · Par ${r.par} · ${r.yards.toLocaleString()}y`), h('span', { class: 'hcd-stat' }, 'Tap to add')));
    list.append(card);
  }
  screen('lib courses',
    header(playMode ? 'Choose a Course' : 'Courses', () => showHome(), h('button', { class: 'hbtn', onclick: () => { if (saved.length < 3) { toast('Add at least 3 holes to your collection first'); return; } courseBuilder(null); } }, icon('plus'))),
    h('div', { class: 'scr-body' }, list));
}
async function addRealCourse(r, card, playMode) {
  if (card.disabled) return;
  sfx.click();
  card.disabled = true;
  const status = card.querySelector('.hcd-stat');
  status.textContent = 'Adding…';
  try {
    const { holes, course } = await loadRealCourse(r);
    const have = new Set((await db.all('holes')).map((x) => x.id)); // the player's own changes to a hole added before are kept
    for (const hole of holes) if (!have.has(hole.id)) await db.put('holes', hole);
    await db.put('courses', course);
    toast(`${r.name} added`);
    if (card.isConnected) showCourses(playMode);
  } catch (e) {
    card.disabled = false; status.textContent = 'Tap to add';
    toast(e.message || 'Could not add the course', 3500);
  }
}
const NO_HOLES = 'Its holes were deleted. Add some with Edit Course.';
async function courseActions(c, hs, playMode) {
  if (playMode) { startRound(c, hs); return; }
  const v = await modal({ title: c.name, cls: 'sheet', body: h('div', { class: 'menu-list' },
    menuItem('play', 'Play Round', hs.length ? `${hs.length} holes` : NO_HOLES, 'play', !hs.length), menuItem('edit', 'Edit Course', 'Change holes and order', 'edit'),
    menuItem('card', 'Scorecards', 'Past rounds on this course', 'cards'), menuItem('share', 'Share Course', 'All holes in one code', 'share', !hs.length), menuItem('trash', 'Delete', 'Remove the course (holes are kept)', 'del')) });
  if (v === 'play') startRound(c, hs);
  else if (v === 'edit') courseBuilder(c);
  else if (v === 'share') shareCodeModal(`Share “${c.name}”`, await encodeCourse(c, hs));
  else if (v === 'cards') courseCards(c, hs);
  else if (v === 'del') { if (await confirmDialog('Delete course?', 'Your holes stay in your collection.', 'Delete', true)) { await db.del('courses', c.id); showCourses(); } }
}
async function courseCards(c, hs) {
  const rounds = (await db.all('rounds')).filter((r) => r.courseId === c.id && r.scores.some(Boolean)).sort((a, b) => b.updated - a.updated);
  const body = h('div', { class: 'round-list' });
  if (!rounds.length) body.append(h('p', { class: 'note' }, 'No rounds yet.'));
  for (const r of rounds) {
    const sc = r.scores.filter(Boolean), tot = roundTotals(r);
    body.append(h('div', { class: 'round-row' }, h('b', {}, new Date(r.startedAt).toLocaleDateString()), h('span', {}, `${tot.strokes} (${parText(tot.toPar)})${TEE_SETS[r.tee] ? ` · ${TEE_SETS[r.tee].label} tees` : ''}${took(tot.mulligans)}${playedOut(r) ? '' : r.complete ? ' · cut short' : ' · in progress'}`),
      h('div', { class: 'mini-scores' }, sc.map((s) => h('i', { class: `d${Math.max(-2, Math.min(2, s.strokes - s.par))}` }, s.strokes)))));
  }
  modal({ title: `${c.name} · Scorecards`, body, cls: 'sheet', actions: [{ label: 'Close', value: 1, cls: 'primary' }] });
  void hs;
}
async function courseBuilder(course) {
  const all = (await db.all('holes')).map(normalizeHole), holes = all.filter((x) => x.status === 'saved');
  const byId = new Map(all.map((x) => [x.id, x])); // drafts too: a hole moved back to drafts stays in its courses until it's taken out here
  const c = course ? { ...course, holes: course.holes.filter((id) => byId.has(id)) } : { id: uid(), name: 'My Course', holes: [], created: Date.now() };
  const nameIn = h('input', { class: 'field', value: c.name, maxlength: 40 });
  const sel = h('div', { class: 'cb-sel' }), avail = h('div', { class: 'cb-avail' }), totals = h('div', { class: 'cb-tot' });
  const render = () => {
    sel.innerHTML = ''; avail.innerHTML = '';
    c.holes.forEach((id, i) => {
      const x = byId.get(id);
      sel.append(h('div', { class: 'cb-row' }, h('span', { class: 'cb-n' }, i + 1), thumb(x, 40, 56), h('div', { class: 'cb-name' }, h('b', {}, x.name), h('span', {}, `Par ${holePar(x)} · ${yd(x)}${x.status === 'saved' ? '' : ' · Draft'}`)),
        h('button', { class: 'hbtn sm', onclick: () => { if (i > 0) { [c.holes[i - 1], c.holes[i]] = [c.holes[i], c.holes[i - 1]]; render(); } } }, '↑'),
        h('button', { class: 'hbtn sm', onclick: () => { if (i < c.holes.length - 1) { [c.holes[i + 1], c.holes[i]] = [c.holes[i], c.holes[i + 1]]; render(); } } }, '↓'),
        h('button', { class: 'hbtn sm', onclick: () => { c.holes.splice(i, 1); render(); } }, icon('x'))));
    });
    if (!c.holes.length) sel.append(h('p', { class: 'note' }, 'Tap holes below to add them in playing order.'));
    for (const x of holes) {
      const used = c.holes.filter((id) => id === x.id).length;
      avail.append(h('button', { class: `cb-pick ${used ? 'used' : ''}`, onclick: () => { if (c.holes.length >= 18) { toast('18 holes max'); return; } c.holes.push(x.id); sfx.tick(); render(); } }, thumb(x, 64, 90), h('b', {}, x.name), h('span', {}, `Par ${holePar(x)}`), used ? h('em', {}, `×${used}`) : null));
    }
    const hs = c.holes.map((id) => byId.get(id));
    const par = hs.reduce((a, x) => a + holePar(x), 0), len = hs.reduce((a, x) => a + holeYards(x, units()), 0);
    totals.textContent = `${hs.length} holes · Par ${par} · ${len.toLocaleString()}${units() === 'm' ? ' m' : ' yds'}${hs.length === 9 || hs.length === 18 ? ' · regulation' : ''}`;
  };
  render();
  const v = await modal({ title: course ? 'Edit Course' : 'New Course', cls: 'sheet tall', body: h('div', { class: 'cb' }, h('label', { class: 'row' }, h('span', {}, 'Name'), nameIn), totals, h('h4', {}, 'Course routing'), sel, h('h4', {}, 'Your collection'), avail), actions: [{ label: 'Cancel', value: null, cls: 'ghost' }, { label: 'Save Course', value: 'ok', cls: 'primary' }] });
  if (v !== 'ok') return;
  if (c.holes.length < 3) { toast('A course needs at least 3 holes'); return; }
  c.name = nameIn.value.trim() || 'My Course'; c.updated = Date.now();
  await db.put('courses', c);
  toast('Course saved');
  showCourses();
}
async function startRound(course, hs) {
  if (!hs.length) { toast(NO_HOLES, 3500); return; }
  const how = await startSheet(course.name, hs, 'Start Round');
  if (!how) return;
  if (how.practice) { app.play(hs, { practice: true }); return; }
  const round = { id: uid(), courseId: course.id, courseName: course.name, holeIds: hs.map((x) => x.id), scores: [], tee: how.tee, startedAt: Date.now(), updated: Date.now(), complete: false };
  if (course.id !== 'random') await db.put('rounds', round);
  app.play(hs, { round: course.id === 'random' ? { ...round, courseId: null } : round });
}
async function resumeRound(r) {
  const holes = new Map((await db.all('holes')).map((x) => [x.id, normalizeHole(x)]));
  const hs = r.holeIds.map((id) => holes.get(id));
  if (hs.some((x) => !x)) { toast('Some holes from this round were deleted'); r.complete = true; await db.put('rounds', r); showHome(); return; }
  const index = nextUp(r), saved = leftAt(r.now, hs[index], index);
  if (r.now?.index === index && !saved) toast('This hole was changed, so it starts from the tee', 3500);
  app.play(hs, { round: r, index, saved });
}

// Stats ---------------------------------------------------------------------------------
const tile = (v, k) => h('div', { class: 'stat-tile' }, h('b', {}, v), h('span', {}, k));
const pct = ([n, of]) => `${Math.round(n / of * 100)}%`;
// A named bar with its value at the end. share: the bar is part of a whole, so the rest of the whole shows behind it.
function barRow(name, k, text, { sub, share, onclick } = {}) {
  return h(onclick ? 'button' : 'div', { class: `cs-row ${share ? 'share' : ''}`, onclick: onclick && (() => { sfx.click(); onclick(); }) },
    h('span', { class: 'cs-name' }, name, sub ? h('small', {}, sub) : null),
    k == null ? h('span', { class: 'cs-none' }, text)
      : h('span', { class: 'cs-bar' }, h('span', { style: { width: share ? '' : `calc((100% - 76px) * ${k.toFixed(3)})` } }, h('i', { style: { width: share ? `${k * 100}%` : '100%' } })), h('b', {}, text)),
    onclick ? h('em', {}, '›') : null);
}
const sideText = (s) => (Math.round(Math.abs(s.side) * (units() === 'm' ? 1 : M2YD)) ? `${fmtDistLong(Math.abs(s.side), units())} ${s.side > 0 ? 'right' : 'left'}` : 'on line');
const shotEnd = (s) => (s.state === 'water' ? 'Water' : s.state === 'oob' ? 'Out of bounds' : s.state === 'holed' ? 'Holed' : SURF[s.to]?.name || '');

function clubsView(plays) {
  const all = clubStats(plays, getSettings().power || 1), used = all.filter((c) => c.count), idle = all.filter((c) => !c.count);
  const most = Math.max(1, ...used.map((c) => c.carry || 0));
  return h('div', { class: 'cs' },
    h('p', { class: 'note' }, 'How far you usually carry each club with a full swing. Tap one for more.'),
    h('div', { class: 'cs-list' }, used.map((c) => barRow(c.club.id, c.carry ? c.carry / most : null, c.carry ? fmtDistLong(c.carry, units()) : 'No full swings yet', { onclick: () => clubSheet(c) }))),
    idle.length ? h('p', { class: 'note' }, `Not used yet: ${idle.map((c) => c.club.id).join(', ')}`) : null,
    used.some((c) => c.otherPower) ? h('p', { class: 'note' }, 'Distances only count shots made with your current Player power setting.') : null);
}
function clubSheet(c) {
  const u = units(), D = (m) => (m == null ? '–' : fmtDistLong(m, u)), k = u === 'm' ? 1 : M2YD, seen = c.pattern.slice(0, 40);
  modal({
    title: c.club.name, cls: 'sheet', actions: [{ label: 'Done', value: null, cls: 'primary' }],
    body: h('div', { class: 'cs' },
      h('div', { class: 'stat-grid' }, tile(D(c.carry), 'Usual carry'), tile(D(c.total), 'With roll'), tile(D(c.longest || null), 'Longest, with roll'),
        c.range ? tile(`${Math.round(c.range[0] * k)}–${Math.round(c.range[1] * k)}`, 'Most carries') : null,
        c.fairways ? tile(pct(c.fairways), `Fairways, ${c.fairways[0]} of ${c.fairways[1]}`) : null,
        c.greens ? tile(pct(c.greens), `Greens, ${c.greens[0]} of ${c.greens[1]}`) : null,
        tile(c.count, 'Shots'), tile(c.lost, 'Lost balls')),
      h('h4', {}, 'Where your swings send it'),
      h('div', { class: 'cs-list' }, [['Left', c.left], ['Straight', c.straight], ['Right', c.right]].map(([n, v]) => barRow(n, v / 100, `${v}%`, { share: true }))),
      h('h4', {}, 'Shot pattern'),
      seen.length >= 3 ? shotPattern(seen, k) : h('p', { class: 'note' }, 'Shows where your full swings come down. It needs three or more, played since December 30, 2026.'),
      seen.length ? h('h4', {}, 'Latest full swings') : null,
      seen.length ? h('div', { class: 'recent' }, seen.slice(0, 8).map((s) => h('div', { class: 'rec-row' }, h('div', {}, h('b', {}, D(s.carry)), h('span', {}, `${sideText(s)} · ${shotEnd(s)}`)), h('em', {}, new Date(s.date).toLocaleDateString())))) : null),
  });
}
// Seen from above: up is the way it was aimed. Both directions are drawn to the same scale.
function shotPattern(shots, k) {
  const W = 340, H = 220, L = 34, B = 22, pw = W - L, ph = H - B, X = shots.map((s) => s.side * k), Y = shots.map((s) => s.carry * k);
  const y0 = Math.min(...Y), y1 = Math.max(...Y), scale = Math.min(pw / 2 / (Math.max(12, ...X.map(Math.abs)) + 5), ph / (Math.max(24, y1 - y0) + 12));
  const mid = (y0 + y1) / 2, px = (v) => L + pw / 2 + v * scale, py = (v) => ph / 2 - (v - mid) * scale;
  const every = (room, most) => [5, 10, 20, 25, 50, 100].find((s) => room / scale / s <= most) || 200, step = every(ph, 5.5), sx = every(pw, 6.5);
  let g = '';
  for (let v = Math.ceil((mid - ph / 2 / scale) / step) * step; py(v) > 6; v += step) if (py(v) < ph - 4) g += `<line class="gl" x1="${L}" x2="${W}" y1="${py(v)}" y2="${py(v)}"/><text x="${L - 6}" y="${py(v) + 4}" text-anchor="end">${v}</text>`;
  for (let v = sx; px(v) < W - 14; v += sx) for (const s of [-1, 1]) g += `<text x="${px(v * s)}" y="${H - 5}" text-anchor="middle">${v}</text>`;
  g += `<line class="aim" x1="${px(0)}" x2="${px(0)}" y1="0" y2="${ph}"/><text x="${px(0)}" y="${H - 5}" text-anchor="middle">Aim</text>`;
  g += shots.map((_, i) => `<circle cx="${px(X[i])}" cy="${py(Y[i])}" r="5"/>`).join('');
  const hint = `${units() === 'm' ? 'Meters' : 'Yards'} of carry, and left or right of your aim. Touch a dot for the shot.`;
  const out = h('p', { class: 'note' }, hint), box = h('div', { class: 'cs-plot', html: `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Where ${shots.length} full swings came down">${g}</svg>` });
  const dots = [...box.querySelectorAll('circle')];
  const pick = (e) => {
    const r = box.firstChild.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * W, y = (e.clientY - r.top) / r.height * H;
    const d = shots.map((_, i) => Math.hypot(px(X[i]) - x, py(Y[i]) - y)), i = d.indexOf(Math.min(...d)), on = d[i] < 26;
    dots.forEach((c, j) => c.classList.toggle('on', on && i === j));
    out.textContent = on ? `${fmtDistLong(shots[i].carry, units())}, ${sideText(shots[i])} · ${shotEnd(shots[i])}` : hint;
  };
  box.addEventListener('pointerdown', pick); box.addEventListener('pointermove', pick);
  return h('div', {}, box, out);
}
function puttsView(plays) {
  const metric = units() === 'm', p = puttStats(plays, metric), unit = metric ? 'm' : 'ft';
  return h('div', { class: 'cs' },
    h('div', { class: 'stat-grid' }, tile((plays.reduce((a, x) => a + x.putts, 0) / plays.length).toFixed(1), 'Putts per hole'), tile(p.longest ? fmtShort(p.longest, units()) : '–', 'Longest made'),
      tile(p.lag == null ? '–' : fmtShort(p.lag, units()), `Usually left from over ${p.lagFrom} ${unit}`)),
    h('h4', {}, 'Putts made'),
    p.count ? h('div', { class: 'cs-list wide' }, p.bands.map((b) => barRow(`${b.label} ${unit}`, b.of ? b.made / b.of : null, b.of ? pct([b.made, b.of]) : 'None yet', { sub: b.of ? `${b.made} of ${b.of}` : '', share: true })))
      : h('p', { class: 'note' }, 'Fills in as you play. Putt lengths have been recorded since December 30, 2026, so earlier putts can’t be counted.'));
}

export async function showStats(tab = 'overview') {
  const plays = (await db.all('plays')).sort((a, b) => b.date - a.date);
  const rounds = (await db.all('rounds')).filter(playedOut);
  const u = units();
  const n = plays.length;
  const cnt = (f) => plays.filter(f).length;
  const fwP = plays.filter((p) => p.fairway != null);
  const longest = Math.max(0, ...plays.map((p) => p.drive || 0));
  const avgToPar = n ? plays.reduce((a, p) => a + p.strokes - p.par, 0) / n : 0;
  const recent = h('div', { class: 'recent' });
  for (const p of plays.slice(0, 40)) {
    const d = p.strokes - p.par;
    recent.append(h('div', { class: 'rec-row' }, h('i', { class: `sc-s d${Math.max(-2, Math.min(2, d))}` }, p.strokes), h('div', {}, h('b', {}, p.holeName), h('span', {}, `Par ${p.par} · ${scoreName(p.strokes, p.par)} · ${p.putts} putt${p.putts === 1 ? '' : 's'}${took(p.mulligans)}`)), h('em', {}, new Date(p.date).toLocaleDateString())));
  }
  const overview = () => h('div', {},
      h('div', { class: 'stat-grid' },
        tile(n, 'Holes played'), tile(rounds.length, 'Rounds'), tile((avgToPar >= 0 ? '+' : '') + avgToPar.toFixed(2), 'Avg vs par'),
        tile(cnt((p) => p.strokes === 1 && !p.mulligans), 'Holes in one'), tile(cnt((p) => p.strokes - p.par <= -2 && p.strokes > 1), 'Eagles+'), tile(cnt((p) => p.strokes - p.par === -1), 'Birdies'),
        tile(cnt((p) => p.strokes === p.par), 'Pars'), tile(fwP.length ? `${Math.round(fwP.filter((p) => p.fairway).length / fwP.length * 100)}%` : '–', 'Fairways hit'),
        tile(`${Math.round(cnt((p) => p.gir) / n * 100)}%`, 'Greens in reg'), tile((plays.reduce((a, p) => a + p.putts, 0) / n).toFixed(1), 'Putts / hole'),
        tile(longest ? (u === 'm' ? `${Math.round(longest)}m` : `${Math.round(longest * M2YD)}y`) : '–', 'Longest drive'), tile(plays.reduce((a, p) => a + (p.penalties || 0), 0), 'Penalties')),
      h('h4', {}, 'Recent'), recent);
  const views = { overview, clubs: () => clubsView(plays), putting: () => puttsView(plays) }, view = h('div', { class: 'st-view' });
  const show = (v) => view.replaceChildren(views[v]());
  screen('lib stats', header('Stats', () => showHome()), h('div', { class: 'scr-body' },
    n ? [segmented([['overview', 'Overview'], ['clubs', 'Clubs'], ['putting', 'Putting']], tab, show), view] : h('div', { class: 'empty' }, 'Play a hole to start building your stats.')));
  if (n) show(tab);
}

// Settings -------------------------------------------------------------------------------
export async function showSettings() {
  const s = getSettings();
  const set = async (patch) => {
    const late = !settingsKnown(); // the stored settings come in with this save, so show them
    await saveSettings(patch); applyVolumes();
    if (late) showSettings();
  };
  const info = await storageInfo(), backup = await kvGet('backup');
  const swatches = (key, colors) => h('div', { class: 'swatches' }, colors.map((c) => h('button', { class: `sw ${getSettings().golfer[key] === c ? 'on' : ''}`, style: { background: c }, onclick: (e) => { const g = { ...getSettings().golfer, [key]: c }; set({ golfer: g }); e.currentTarget.parentElement.querySelectorAll('.sw').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on'); } })));
  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' }, onchange: async () => {
    const f = fileIn.files[0]; if (!f) return;
    fileIn.value = ''; // so the same file can be picked again
    try { await restoreBackup(await f.text()); } catch (e) { toast(e.message || 'Import failed'); }
  } });
  screen('lib settings', header('Settings', () => showHome()),
    h('div', { class: 'scr-body' },
      h('div', { class: 'sec' }, h('h4', {}, 'Gameplay'),
        h('div', { class: 'row' }, h('span', {}, 'Swing control'), segmented([['swipe', 'Swipe'], ['meter', '3-Tap Meter']], s.swing, (v) => set({ swing: v }))),
        h('p', { class: 'note' }, 'Swipe: pull down to load power, flick straight up. Meter: tap to start, tap to set power, tap in the sweet spot.'),
        h('div', { class: 'row' }, h('span', {}, 'Difficulty'), segmented([['beginner', 'Beginner'], ['amateur', 'Amateur'], ['pro', 'Pro']], s.difficulty, (v) => set({ difficulty: v }))),
        h('div', { class: 'row' }, h('span', {}, 'Player power'), segmented([[0.88, 'Short'], [1, 'Average'], [1.1, 'Long'], [1.2, 'Tour']], s.power, (v) => set({ power: v }))),
        h('div', { class: 'row' }, h('span', {}, 'Preferred tees'), segmented(Object.entries(TEE_SETS).map(([k, v]) => [k, v.label]), s.tee, (v) => set({ tee: v }))),
        h('div', { class: 'row' }, h('span', {}, 'Units'), segmented([['y', 'Yards / feet'], ['m', 'Meters']], s.units, (v) => set({ units: v }))),
        toggle('Shot tracer', s.showTracer, (v) => set({ showTracer: v })),
        toggle('Hole flyover intro', s.intro, (v) => set({ intro: v })),
        toggle('Camera shake on drives', s.camShake, (v) => set({ camShake: v }))),
      h('div', { class: 'sec' }, h('h4', {}, 'Your Golfer'),
        h('div', { class: 'row' }, h('span', {}, 'Shirt'), swatches('shirt', ['#1f6fd1', '#d23a2e', '#2e9a4a', '#f2f2f2', '#1c1c1c', '#f0a020', '#8a3ad0', '#ff6ab0'])),
        h('div', { class: 'row' }, h('span', {}, 'Pants'), swatches('pants', ['#2b2f38', '#e8e2d0', '#5a6a8a', '#f2f2f2', '#3a4a2a', '#8a6a4a'])),
        h('div', { class: 'row' }, h('span', {}, 'Cap'), swatches('cap', ['#ffffff', '#1c1c1c', '#1f6fd1', '#d23a2e', '#2e9a4a', '#f0c020'])),
        h('div', { class: 'row' }, h('span', {}, 'Skin'), swatches('skin', ['#f3d0b5', '#e0ac85', '#c68a5e', '#9a6440', '#6a4228']))),
      h('div', { class: 'sec' }, h('h4', {}, 'Graphics & Sound'),
        h('div', { class: 'row' }, h('span', {}, 'Graphics'), segmented([['auto', 'Auto'], ['low', 'Battery'], ['medium', 'Balanced'], ['high', 'Ultra']], s.quality, async (v) => { await set({ quality: v }); applyQuality(); })),
        slider({ label: 'Master volume', min: 0, max: 1, step: 0.05, value: s.volume, fmt: (v) => `${Math.round(v * 100)}%`, onInput: (v) => set({ volume: v }) }),
        slider({ label: 'Ambience', min: 0, max: 1, step: 0.05, value: s.ambience, fmt: (v) => `${Math.round(v * 100)}%`, onInput: (v) => set({ ambience: v }) }),
        slider({ label: 'Effects', min: 0, max: 1, step: 0.05, value: s.sfx, fmt: (v) => `${Math.round(v * 100)}%`, onInput: (v) => set({ sfx: v }) }),
        toggle('Haptics', s.haptics, (v) => set({ haptics: v }))),
      h('div', { class: 'sec' }, h('h4', {}, 'Your Data'),
        h('p', { class: 'note' }, `Everything is stored on this device inside the app${info.persisted ? ' with persistent storage enabled' : ''}. ${info.usage ? `Using ${(info.usage / 1048576).toFixed(1)} MB.` : ''} Export a backup now and then to keep it safe or move it to another device. ${backup?.at ? `Last backup: ${daysAgo(backup.at)}.` : 'No backup recorded yet.'}`),
        h('div', { class: 'sh-actions' },
          btn(`${icon('upload').outerHTML}<span>Export backup</span>`, () => doExport(), 'ghost'),
          btn(`${icon('download').outerHTML}<span>Restore backup</span>`, () => fileIn.click(), 'ghost'),
          btn(`${icon('download').outerHTML}<span>Import code</span>`, () => importCode(), 'ghost'),
          !info.persisted ? btn('Protect storage', async () => { const ok = await requestPersist(); toast(ok ? 'Storage protected' : 'Install to Home Screen to protect storage'); showSettings(); }, 'ghost') : null),
        fileIn,
        btn('Reset settings', async () => { await saveSettings({ ...DEFAULT_SETTINGS }); applyVolumes(); applyQuality(); toast('Settings reset'); showSettings(); }, 'ghost sm'),
        btn('Erase all data', async () => { if (await confirmDialog('Erase everything?', 'This permanently deletes every hole, course and score on this device. Export a backup first if you want to keep them.', 'Erase', true)) { for (const st of ['holes', 'courses', 'plays', 'rounds']) await db.clear(st); await kvDel('inplay'); disposeHomeBg(); toast('All data erased'); showHome(); } }, 'danger sm')),
      h('div', { class: 'sec' }, h('h4', {}, 'Help'),
        h('p', { class: 'note' }, `${errorCount() ? 'The game has recorded a problem.' : 'No problems recorded.'} The report lists what went wrong and your version, phone model and settings. It is only copied, never sent.`),
        h('div', { class: 'sh-actions' }, reportBtn())),
      h('p', { class: 'ver' }, `Linksmith · version ${VERSION} · ${new Date(`${RELEASED}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`)));
}
async function restoreBackup(text) {
  const data = readBackup(text);
  const newer = await newerThanBackup(data);
  let choice = 'keep';
  if (newer.length) {
    const names = newer.slice(0, 3).map((o) => `“${o.name}”`).join(', ') + (newer.length > 3 ? ` and ${newer.length - 3} more` : '');
    choice = await modal({
      title: 'You have newer versions',
      body: h('p', {}, `${names} changed on this device after this backup was made. Which should stay? Everything else in the backup is restored either way.`),
      actions: [{ label: 'Keep newer', value: 'keep', cls: 'primary' }, { label: 'Use backup', value: 'backup', cls: 'danger' }, { label: 'Cancel', value: null, cls: 'ghost' }],
    });
    if (!choice) return;
  }
  await importAll(data, choice === 'backup');
  applyVolumes(); applyQuality(); // the backup's settings are in force now
  toast(newer.length && choice === 'keep' ? 'Backup restored. Your newer versions were kept.' : 'Backup restored', 3500);
  showSettings();
}
// Returns whether a backup was made. ready: the data, if it was gathered beforehand.
async function doExport(ready) {
  const data = await (ready || exportAll());
  const done = () => { kvSet('backup', { at: data.date }).catch((e) => noteError(e, 'Noting the backup')); return true; };
  const json = JSON.stringify(data);
  const name = `linksmith-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Linksmith backup' }); return done(); } catch (e) { if (e.name === 'AbortError') return false; /* closed without saving; anything else: download it */ }
  }
  const a = h('a', { href: URL.createObjectURL(file), download: name });
  document.body.append(a); a.click(); a.remove();
  toast('Backup saved');
  return done();
}
void promptDialog; void mulberry32; void btn;
