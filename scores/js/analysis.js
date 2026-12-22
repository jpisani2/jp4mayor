// Analysis tab — charts and derived numbers built only from the game summary
// that game.js already loaded (no extra requests).
import { LEAGUES } from './config.js';
import { periodName, ordinal } from './espn.js';
import { esc, logo } from './util.js';
import { buildRotation } from './rotation.js';

let S = null; // { d, g, lg, sport, opt }
let uid = 0;

export function analysisTab(d, g, lg, opt) {
  S = { d, g, lg, sport: LEAGUES[lg].sport, opt };
  uid = 0;
  const builders = { basketball: hoops, hockey, football, baseball }[S.sport] || (() => []);
  const html = builders().map(safe).filter(Boolean).join('');
  return html
    ? `<div class="an" style="--ac:${g.ac};--hc:${g.hc}">${html}</div>`
    : '<div class="empty small"><p>There isn\'t enough data yet for analysis.</p></div>';
}

// one broken section shouldn't take the whole tab down
function safe(fn) {
  try { return fn() || ''; } catch (e) { console.warn('analysis section failed', e); return ''; }
}

// ---------------- tooltip ----------------
let tipEl = null, tipCur = null;
export function initAnalysis(root) {
  tipEl = document.createElement('div');
  tipEl.className = 'atip';
  tipEl.setAttribute('role', 'tooltip');
  document.body.appendChild(tipEl);
  const find = (e) => e.target.closest?.('.an [data-tip]');
  root.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const t = find(e);
    if (t) showTip(t, e.clientX, e.clientY);
  });
  root.addEventListener('pointermove', (e) => { if (tipCur && e.pointerType !== 'touch') placeTip(e.clientX, e.clientY); });
  root.addEventListener('pointerout', (e) => { if (tipCur && !tipCur.contains(e.relatedTarget)) hideTip(); });
  root.addEventListener('click', (e) => {
    const t = find(e);
    if (t && t !== tipCur) showTip(t, e.clientX, e.clientY); else hideTip();
  });
  root.addEventListener('scroll', hideTip, { passive: true });
}
function showTip(t, x, y) {
  if (tipCur) tipCur.classList.remove('hov');
  tipCur = t;
  t.classList.add('hov');
  tipEl.textContent = t.getAttribute('data-tip');
  tipEl.classList.add('show');
  placeTip(x, y);
}
function placeTip(x, y) {
  const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  const left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2));
  let top = y - h - 14;
  if (top < 8) top = y + 18;
  tipEl.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`;
}
export function hideTip() {
  if (tipCur) tipCur.classList.remove('hov');
  tipCur = null;
  tipEl?.classList.remove('show');
}

// ---------------- small helpers ----------------
const num = (v) => {
  if (v == null || v === '') return null;
  const f = parseFloat(String(v).replace(/[^\d.\-]/g, ''));
  return isNaN(f) ? null : f;
};
const pair = (v) => { const m = String(v ?? '').match(/(\d+)\s*[-/]\s*(\d+)/); return m ? [+m[1], +m[2]] : [null, null]; };
const pct = (a, b, dp = 0) => (b ? `${(a / b * 100).toFixed(dp)}%` : '–');
const ratio = (a, b) => (b ? a / b : null);
const f1 = (x) => (x == null ? '–' : (Math.round(x * 10) / 10).toFixed(1));
const sideOf = (id) => (String(id) === S.g.home.id ? 'home' : String(id) === S.g.away.id ? 'away' : null);
const other = (s) => (s === 'home' ? 'away' : 'home');
const colOf = (s) => (s === 'home' ? S.g.hc : S.g.ac);
const ab = (s) => S.g[s]?.abbr || '';
const badge = (s) => (s ? `<span class="tb sm" style="--c:${colOf(s)}">${esc(ab(s))}</span>` : '<span class="tb sm none"></span>');
const secs = (c) => {
  const m = String(c ?? '').match(/^(\d+):(\d+)/);
  if (m) return +m[1] * 60 + +m[2];
  const f = parseFloat(c);
  return isNaN(f) ? 0 : f;
};
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
function niceMax(v, min = 1) {
  v = Math.max(v, min);
  const steps = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200, 250, 300, 400, 500, 1000];
  return steps.find((s) => s >= v) || Math.ceil(v / 100) * 100;
}
function flat(arr, group = '') {
  const out = [];
  for (const s of arr || []) {
    if (Array.isArray(s.stats)) out.push(...flat(s.stats, s.name || group));
    else out.push({ ...s, group });
  }
  return out;
}
function teamStats(side) {
  const T = S.d.boxscore?.teams || [];
  const t = T.find((x) => x.homeAway === side) || T.find((x) => String(x.team?.id) === S.g[side].id);
  const out = {};
  for (const s of flat(t?.statistics)) {
    const k = s.group ? `${s.group}.${s.name}` : s.name;
    if (!(k in out)) out[k] = s.displayValue ?? s.value;
    if (!(s.name in out)) out[s.name] = s.displayValue ?? s.value;
  }
  return out;
}
function boxGroups(side) {
  const P = S.d.boxscore?.players || [];
  const t = P.find((p) => String(p.team?.id) === S.g[side].id) || P[side === 'home' ? 1 : 0];
  return t?.statistics || [];
}
function groupRows(grp) {
  const names = grp?.names?.length ? grp.names : grp?.labels || [];
  return (grp?.athletes || []).filter((a) => a.stats?.length).map((a) => {
    const s = {};
    names.forEach((n, i) => { s[n] = a.stats[i]; });
    return { id: String(a.athlete?.id || ''), name: a.athlete?.shortName || a.athlete?.displayName || '', starter: !!a.starter, s };
  });
}

// period label: short for axes, long for tooltips
function pShort(n) {
  if (S.lg === 'mlb') return String(n);
  if (S.lg === 'cbb') return n === 1 ? '1H' : n === 2 ? '2H' : periodName('cbb', n);
  if (S.lg === 'nhl') return periodName('nhl', n, S.g.seasonType);
  return periodName(S.lg, n);
}
function pLong(n) {
  if (S.lg === 'mlb') return `${ordinal(n)} inning`;
  if (S.lg === 'cbb') return n <= 2 ? `${ordinal(n)} half` : periodName('cbb', n);
  if (S.lg === 'nhl') return n <= 3 ? `${ordinal(n)} period` : periodName('nhl', n, S.g.seasonType);
  return periodName(S.lg, n);
}

// ---------------- game clock ----------------
const REG = { nba: 4, cbb: 2, nhl: 3, nfl: 4, cfb: 4 };
function perLen(p) {
  const st = S.g.seasonType;
  switch (S.lg) {
    case 'nba': return p <= 4 ? 720 : 300;
    case 'cbb': return p <= 2 ? 1200 : 300;
    case 'nhl': return p <= 3 ? 1200 : st === 3 ? 1200 : p === 4 ? 300 : 0; // reg-season shootout has no clock
    case 'nfl': return p <= 4 ? 900 : st === 3 ? 900 : 600;
    case 'cfb': return p <= 4 ? 900 : 300; // college OT is untimed; give each a nominal slot
    default: return 1;
  }
}
const sumLen = (n) => { let t = 0; for (let i = 1; i <= n; i++) t += perLen(i); return t; };
function tOf(p, clock) {
  const L = perLen(p);
  const c = Math.min(L, secs(clock));
  return sumLen(p - 1) + (S.lg === 'nhl' ? c : L - c); // NHL clocks count up
}
const regPeriods = () => REG[S.lg] || 4;

// ---------------- shared building blocks ----------------
const card = (title, body, note) => (body ? `<section class="card"><h3>${title}</h3>${body}${note ? `<p class="anote">${note}</p>` : ''}</section>` : '');
const sub = (t) => `<h4 class="asub">${t}</h4>`;
const shead = () => `<div class="shead"><span>${logo(S.g.away.logo, 18, 'mlo')}${esc(ab('away'))}</span><span>${esc(ab('home'))}${logo(S.g.home.logo, 18, 'mlo')}</span></div>`;
const legendTeams = (suffix = '') => `<div class="aleg"><span><i style="background:${S.g.ac}"></i>${esc(ab('away'))}${suffix}</span><span><i style="background:${S.g.hc}"></i>${esc(ab('home'))}${suffix}</span></div>`;

// comparison row in the same style as the Summary tab's team stats.
// o: { at, ht: display text; lowGood; nobar; tip; wide }
function cmp(label, a, h, o = {}) {
  if (a == null && h == null) return '';
  const fmt = o.fmt || ((x) => (Number.isInteger(x) ? String(x) : f1(x)));
  const at = o.at ?? (a == null ? '–' : fmt(a));
  const ht = o.ht ?? (h == null ? '–' : fmt(h));
  let bar = '', ac = '', hc = '';
  if (a != null && h != null && a >= 0 && h >= 0) {
    if (!o.nobar && a + h > 0) {
      const pa = (a / (a + h)) * 100;
      bar = `<div class="sbar"><i style="width:${pa.toFixed(1)}%;background:var(--ac)"></i><i style="width:${(100 - pa).toFixed(1)}%;background:var(--hc)"></i></div>`;
    }
    if (a !== h && !o.neutral) { const aBetter = o.lowGood ? a < h : a > h; aBetter ? (ac = ' b') : (hc = ' b'); }
  }
  const tip = o.tip ? ` data-tip="${esc(o.tip)}"` : '';
  return `<div class="srow${o.wide ? ' w' : ''}"${tip}><span class="sv${ac}">${esc(at)}</span><span class="sl">${esc(label)}</span><span class="sv r${hc}">${esc(ht)}</span>${bar}</div>`;
}

function tiles(list) {
  const t = list.filter(Boolean);
  if (!t.length) return '';
  return `<div class="tiles">${t.map(([v, l, s]) => `<div class="tile"><b>${v}</b><span>${esc(l)}</span>${s ? `<small>${s}</small>` : ''}</div>`).join('')}</div>`;
}

function teamSeg(key, def) {
  const v = S.opt[key] || def || 'away';
  const html = `<div class="seg teams">${['away', 'home'].map((s) => `<button data-act="aopt" data-k="${key}" data-v="${s}" class="${v === s ? 'on' : ''}">${logo(S.g[s].logo, 18, 'mlo')}${esc(S.g[s].short || ab(s))}</button>`).join('')}</div>`;
  return [v, html];
}

// scrolling row of filter chips: items = [[value, label]]
function filterChips(key, cur, items, label) {
  return `<div class="fchips" data-keep="${esc(key)}" role="group" aria-label="${esc(label)}">${items.map(([v, l]) => `<button data-act="aopt" data-k="${esc(key)}" data-v="${esc(v)}" class="${String(v) === cur ? 'on' : ''}" aria-pressed="${String(v) === cur}">${esc(l)}</button>`).join('')}</div>`;
}

// horizontal bars, one row per item: { side, name, val, label, tip, plain: no team badge }
function hbars(items, max, cls = '') {
  if (!items.length) return '';
  const m = max ?? Math.max(...items.map((i) => i.val), 0.0001);
  return `<div class="hbars ${cls}">${items.map((it) => {
    const w = Math.max(0, Math.min(100, (it.val / m) * 100));
    return `<div class="hb"${it.tip ? ` data-tip="${esc(it.tip)}"` : ''}><span class="hbn">${it.plain ? '' : badge(it.side)}<span>${esc(it.name)}</span></span><span class="hbt"><i style="width:${w.toFixed(1)}%;background:${colOf(it.side)}"></i></span><b>${esc(it.label)}</b></div>`;
  }).join('')}</div>`;
}

// rounded top, square base
function barPath(x, y, w, base) {
  const h = base - y;
  if (h <= 0.5) return '';
  const r = Math.min(3, w / 2, h);
  return `M${x.toFixed(1)},${base}V${(y + r).toFixed(1)}Q${x.toFixed(1)},${y.toFixed(1)} ${(x + r).toFixed(1)},${y.toFixed(1)}H${(x + w - r).toFixed(1)}Q${(x + w).toFixed(1)},${y.toFixed(1)} ${(x + w).toFixed(1)},${(y + r).toFixed(1)}V${base}Z`;
}

// grouped bars, away + home per category: cats = [{ label, a, h, tipA, tipH }]
function groupedBars(cats) {
  if (!cats.length) return '';
  const W = 340, H = 128, top = 14, bot = 18, base = H - bot;
  const n = cats.length, gw = W / n, bw = Math.min(18, gw * 0.34), gap = 2;
  const max = niceMax(Math.max(...cats.flatMap((c) => [c.a || 0, c.h || 0])), 1);
  const Y = (v) => base - (v / max) * (base - top);
  const showAll = n <= 8;
  let g = `<line class="grid" x1="0" x2="${W}" y1="${base}" y2="${base}"/>`;
  if (Number.isInteger(max / 2)) g += `<line class="grid faint" x1="0" x2="${W}" y1="${Y(max / 2)}" y2="${Y(max / 2)}"/><text x="0" y="${Y(max / 2) - 3}">${max / 2}</text>`;
  cats.forEach((c, i) => {
    const cx = gw * (i + 0.5);
    [['a', cx - gap / 2 - bw, S.g.ac, c.tipA], ['h', cx + gap / 2, S.g.hc, c.tipH]].forEach(([k, x, col, tip]) => {
      const v = c[k] || 0;
      const y = Y(v);
      const p = barPath(x, y, bw, base);
      if (p) g += `<path d="${p}" fill="${col}"/>`;
      if (showAll || v) g += `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 3).toFixed(1)}" text-anchor="middle" class="val">${v}</text>`;
      g += `<rect class="hit" x="${(x - 1).toFixed(1)}" y="${top - 12}" width="${(bw + 2).toFixed(1)}" height="${base - top + 12}" data-tip="${esc(tip || '')}"/>`;
    });
    g += `<text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(c.label)}</text>`;
  });
  return `<svg class="asvg" viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}

// ---------------- score margin flow ----------------
// series: [{ t, a, h, label, text }], tNow: data end, tAxis: axis end, marks: [{ t0, t1, label }]
function marginChart(series, tNow, tAxis, marks) {
  const W = 340, H = 150, top = 8, bot = 18, ph = H - top - bot, mid = top + ph / 2;
  const maxAbs = Math.max(...series.map((s) => Math.abs(s.h - s.a)), 0);
  const M = niceMax(maxAbs, 3);
  const X = (t) => (Math.min(t, tAxis) / tAxis) * W;
  const Y = (m) => mid - (m / M) * (ph / 2);
  let line = `M0,${Y(0).toFixed(1)}`;
  for (let i = 1; i < series.length; i++) line += `H${X(series[i].t).toFixed(1)}V${Y(series[i].h - series[i].a).toFixed(1)}`;
  line += `H${X(tNow).toFixed(1)}`;
  const area = `${line}V${mid}H0Z`;
  const id = `mc${++uid}`;
  // the line is drawn neutral, then re-drawn in team colors above/below the tie line
  let g = `<defs><clipPath id="${id}t"><rect x="0" y="0" width="${W}" height="${mid - 1.1}"/></clipPath><clipPath id="${id}b"><rect x="0" y="${mid + 1.1}" width="${W}" height="${H}"/></clipPath>`
    + `<clipPath id="${id}T"><rect x="0" y="0" width="${W}" height="${mid}"/></clipPath><clipPath id="${id}B"><rect x="0" y="${mid}" width="${W}" height="${H}"/></clipPath></defs>`;
  for (const m of marks) {
    if (m.t0 > 0) g += `<line class="grid" x1="${X(m.t0).toFixed(1)}" x2="${X(m.t0).toFixed(1)}" y1="${top}" y2="${top + ph}"/>`;
    g += `<text x="${((X(m.t0) + X(m.t1)) / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(m.label)}</text>`;
  }
  g += `<line class="mid" x1="0" x2="${W}" y1="${mid}" y2="${mid}"/>`;
  g += `<path d="${area}" fill="${S.g.hc}" opacity=".16" clip-path="url(#${id}T)"/><path d="${area}" fill="${S.g.ac}" opacity=".16" clip-path="url(#${id}B)"/>`;
  g += `<path d="${line}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linejoin="round"/>`;
  g += `<path d="${line}" fill="none" stroke="${S.g.hc}" stroke-width="2" stroke-linejoin="round" clip-path="url(#${id}t)"/>`;
  g += `<path d="${line}" fill="none" stroke="${S.g.ac}" stroke-width="2" stroke-linejoin="round" clip-path="url(#${id}b)"/>`;
  g += `<text x="2" y="${top + 9}">+${M}</text><text x="2" y="${top + ph - 3}">+${M}</text>`;
  // hover bands: one per stretch between score changes
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    const x0 = X(s.t), x1 = X(i + 1 < series.length ? series[i + 1].t : tNow);
    if (x1 - x0 < 0.2) continue;
    const m = s.h - s.a;
    const lead = m === 0 ? 'Tied' : `${ab(m > 0 ? 'home' : 'away')} by ${Math.abs(m)}`;
    const tip = `${s.label || 'Start'}\n${ab('away')} ${s.a} – ${s.h} ${ab('home')} · ${lead}${s.text ? `\n${s.text}` : ''}`;
    g += `<rect class="band" x="${x0.toFixed(1)}" y="${top}" width="${(x1 - x0).toFixed(1)}" height="${ph}" data-tip="${esc(tip)}"/>`;
  }
  return `<div class="aleg"><span><i style="background:${S.g.hc}"></i>${esc(ab('home'))} ahead (above)</span><span><i style="background:${S.g.ac}"></i>${esc(ab('away'))} ahead (below)</span></div><svg class="asvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Score margin over the game">${g}</svg>`;
}

function leadStats(series, tNow) {
  let changes = 0, ties = 0, last = null;
  const big = { away: 0, home: 0 }, time = { away: 0, home: 0, tie: 0 };
  for (let i = 0; i < series.length; i++) {
    const m = series[i].h - series[i].a;
    const k = m > 0 ? 'home' : m < 0 ? 'away' : 'tie';
    const dur = Math.max(0, (i + 1 < series.length ? series[i + 1].t : tNow) - series[i].t);
    time[k] += dur;
    if (m > 0) big.home = Math.max(big.home, m);
    if (m < 0) big.away = Math.max(big.away, -m);
    if (i > 0) {
      if (k !== 'tie' && last && k !== last) changes++;
      if (k === 'tie' && series[i - 1].h !== series[i - 1].a) ties++;
    }
    if (k !== 'tie') last = k;
  }
  return { changes, ties, big, time };
}

// time-based score series for basketball, hockey, football
function clockSeries() {
  const out = [{ t: 0, a: 0, h: 0 }];
  const src = S.sport === 'football' ? S.d.scoringPlays || [] : S.d.plays || [];
  for (const p of src) {
    const a = num(p.awayScore), h = num(p.homeScore);
    if (a == null || h == null) continue;
    const last = out[out.length - 1];
    if (a === last.a && h === last.h) continue;
    const per = p.period?.number || 1;
    if (!perLen(per)) continue; // shootout
    const t = Math.max(last.t, tOf(per, p.clock?.displayValue));
    out.push({ t, a, h, per, team: sideOf(p.team?.id), label: `${pLong(per)} ${p.clock?.displayValue || ''}`.trim(), text: p.text || '' });
  }
  return out;
}
function clockSpan(series) {
  const g = S.g;
  const maxP = Math.max(regPeriods(), g.period || 0, ...series.map((s) => s.per || 0));
  let tNow;
  if (g.state === 'post') tNow = sumLen(maxP);
  else tNow = g.period ? tOf(g.period, g.clock) : 0;
  tNow = Math.max(tNow, series[series.length - 1].t);
  const tAxis = Math.max(sumLen(maxP), tNow, 1);
  const marks = [];
  for (let p = 1; p <= maxP; p++) if (perLen(p)) marks.push({ t0: sumLen(p - 1), t1: sumLen(p), label: pShort(p) });
  return { tNow, tAxis, marks };
}

function flowCard(series, span, extraTiles = [], extra = '') {
  if (series.length < 2) return '';
  const L = leadStats(series, span.tNow);
  const leadTile = (s) => (L.big[s] ? [`${badge(s)}+${L.big[s]}`, 'Largest lead'] : null);
  const total = L.time.away + L.time.home + L.time.tie || 1;
  const timeLine = S.sport === 'baseball' ? '' : `${esc(ab('away'))} led ${pct(L.time.away, total)} of the game · ${esc(ab('home'))} ${pct(L.time.home, total)} · tied ${pct(L.time.tie, total)}`;
  const t = tiles([
    [L.changes, 'Lead changes'],
    [L.ties, 'Times tied'],
    leadTile('away'), leadTile('home'),
    ...extraTiles,
  ]);
  return card('Game flow', t + marginChart(series, span.tNow, span.tAxis, span.marks) + extra, timeLine);
}

// ---------------- pregame line vs. what happened ----------------
const moneyline = (v) => {
  if (/^\s*even\s*$/i.test(String(v ?? ''))) return 100;
  const f = num(v);
  return f != null && Math.abs(f) >= 100 ? f : null;
};
const impliedChance = (ml) => (ml < 0 ? -ml / (100 - ml) : 100 / (100 + ml));

// { exp: expected home margin, total, pHome: home win chance, openExp, openTotal, by }
function pregame() {
  const pc = (S.d.pickcenter || []).find((x) => x && (x.spread != null || x.overUnder != null || x.homeTeamOdds?.moneyLine != null));
  if (!pc) return null;
  // closing numbers first: the plain fields could move once a game is live
  const sp = pc.pointSpread?.home, tt = pc.total?.over, ml = pc.moneyline;
  const spread = num(sp?.close?.line) ?? num(pc.spread);
  const openSpread = num(sp?.open?.line);
  const mh = moneyline(ml?.home?.close?.odds) ?? moneyline(pc.homeTeamOdds?.moneyLine);
  const ma = moneyline(ml?.away?.close?.odds) ?? moneyline(pc.awayTeamOdds?.moneyLine);
  let pHome = null;
  if (mh != null && ma != null) { const h = impliedChance(mh), a = impliedChance(ma); pHome = h / (h + a); }
  return {
    exp: spread == null ? null : -spread || 0, openExp: openSpread == null ? null : -openSpread || 0,
    total: num(tt?.close?.line) ?? num(pc.overUnder), openTotal: num(tt?.open?.line),
    pHome, by: pc.provider?.name || '',
  };
}

function lineCard() {
  const P = pregame();
  if (!P) return '';
  const g = S.g, live = g.state === 'in';
  const a = num(g.away.score), h = num(g.home.score);
  if (a == null || h == null) return '';
  // hockey and baseball spreads are always 1.5, so there the win chance tells the story
  const usesSpread = (S.sport === 'basketball' || S.sport === 'football') && P.exp != null;
  const unit = { hockey: 'goals', baseball: 'runs' }[S.sport] || 'points';
  const n = (x) => `${x} ${x === 1 ? unit.slice(0, -1) : unit}`;
  const by = (m) => (m === 0 ? 'Even' : `${ab(m > 0 ? 'home' : 'away')} by ${Math.abs(m)}`);
  const minus = (m) => (m === 0 ? 'Even' : `−${Math.abs(m)}`);
  const won = live || a === h ? null : h > a ? 'home' : 'away';
  const chance = (s) => Math.round((s === 'home' ? P.pHome : 1 - P.pHome) * 100);

  let winTile = null;
  if (P.pHome != null) {
    const s = won || (P.pHome >= 0.5 ? 'home' : 'away');
    winTile = [`${badge(s)}${chance(s)}%`, !won ? 'Favorite\'s chance' : chance(s) < 50 ? 'Upset' : 'Winner\'s chance', 'before the game'];
  }
  const t = tiles([
    usesSpread ? [`${P.exp ? badge(P.exp > 0 ? 'home' : 'away') : ''}${minus(P.exp)}`, 'Spread', P.openExp != null && P.openExp !== P.exp ? `opened ${P.openExp ? `${esc(ab(P.openExp > 0 ? 'home' : 'away'))} ` : ''}${minus(P.openExp)}` : ''] : null,
    P.total != null ? [P.total, 'Total', P.openTotal != null && P.openTotal !== P.total ? `opened ${P.openTotal}` : ''] : null,
    winTile,
  ]);

  const strip = (label, value, track, result, tip) => `<div class="ln" data-tip="${esc(tip)}"><div class="lnh"><span>${esc(label)}</span><b>${esc(value)}</b></div><div class="lnt">${track}</div><p>${esc(result)}</p></div>`;
  let body = '';
  if (usesSpread) {
    const m = h - a, diff = m - P.exp;
    const M = Math.max(Math.abs(m), Math.abs(P.exp), 1) * 1.15;
    const X = (v) => 50 + (v / M) * 50;
    const track = `<em style="left:50%"></em><i style="left:${Math.min(50, X(m)).toFixed(1)}%;width:${Math.abs(X(m) - 50).toFixed(1)}%;background:${colOf(m >= 0 ? 'home' : 'away')}"></i><u style="left:${X(P.exp).toFixed(1)}%"></u>`;
    const res = diff === 0 ? `Exactly on the line${live ? ' so far' : ''}.` : `${ab(diff > 0 ? 'home' : 'away')} ${live ? 'is' : 'did'} ${n(Math.abs(diff))} better than the line${live ? ' so far' : ''}.`;
    body += strip(live ? 'Margin now' : 'Final margin', by(m), track, res, `Expected: ${by(P.exp)}\n${live ? 'Now' : 'Final'}: ${by(m)}\nLeft of center = ${ab('away')} ahead, right = ${ab('home')} ahead`);
  }
  if (P.total != null) {
    const tot = a + h;
    let proj = null;
    if (live && S.sport === 'basketball') { const { tNow } = clockSpan(clockSeries()); if (tNow >= 300) proj = Math.round((tot / tNow) * paceEnd(tNow)); }
    const M = Math.max(tot, P.total, proj || 0) * 1.08;
    const X = (v) => (v / M) * 100;
    const track = `${proj ? `<i class="ghost" style="left:0;width:${X(proj).toFixed(1)}%"></i>` : ''}<i style="left:0;width:${X(tot).toFixed(1)}%;background:var(--muted)"></i><u style="left:${X(P.total).toFixed(1)}%"></u>`;
    const off = (v) => { const d = v - P.total; return d === 0 ? 'right on the line' : `${n(Math.abs(d))} ${d > 0 ? 'over' : 'under'} the line`; };
    const res = !live ? `${off(tot).replace(/^r/, 'R')}.`
      : proj ? `On pace for ${proj}, ${off(proj)}.`
        : tot > P.total ? `Already ${off(tot)}.` : `${n(P.total - tot)} away from the line.`;
    body += strip(`Combined ${unit}${live ? ' so far' : ''}`, String(tot), track, res, `Pregame total: ${P.total}\n${live ? 'So far' : 'Final'}: ${tot}${proj ? `\nOn pace for: ${proj}` : ''}`);
  }
  if (P.pHome != null) {
    const pa = chance('away');
    body += `<div class="lnw">${shead()}${cmp('Win chance before the game', pa, 100 - pa, { at: `${pa}%`, ht: `${100 - pa}%`, neutral: true })}</div>`;
  }
  if (!body) return '';
  const leg = usesSpread || P.total != null ? `<div class="aleg"><span><i class="tick"></i>Pregame line</span>${body.includes('class="ghost"') ? '<span><i class="ghostk"></i>Current pace</span>' : ''}</div>` : '';
  const note = `Closing line${P.by ? ` from ${esc(P.by)}` : ''}, via ESPN.${P.pHome != null ? ' Win chance is worked out from the moneyline with the bookmaker\'s cut removed.' : ''}`;
  return card(live ? 'Pregame line vs. now' : 'Pregame line vs. result', t + leg + body, note);
}

// ---------------- scoring by period ----------------
function periodBars(title = 'Scoring by period') {
  const la = S.g.rawAway?.linescores || [], lh = S.g.rawHome?.linescores || [];
  const n = Math.max(la.length, lh.length);
  if (!n) return '';
  const v = (arr, i) => num(arr[i]?.value ?? arr[i]?.displayValue) ?? 0;
  const cats = Array.from({ length: n }, (_, i) => {
    const a = v(la, i), h = v(lh, i);
    const name = S.lg === 'mlb' ? `${ordinal(i + 1)} inning` : pLong(i + 1);
    return { label: S.lg === 'mlb' ? String(i + 1) : pShort(i + 1), a, h, tipA: `${ab('away')} · ${name}: ${a}`, tipH: `${ab('home')} · ${name}: ${h}` };
  });
  // which period each team won
  const won = { away: 0, home: 0 };
  cats.forEach((c) => { if (c.a > c.h) won.away++; else if (c.h > c.a) won.home++; });
  const unit = S.lg === 'mlb' ? 'innings' : S.lg === 'cbb' ? 'halves' : 'periods';
  const best = cats.reduce((b, c) => (Math.abs(c.a - c.h) > Math.abs(b.a - b.h) ? c : b), cats[0]);
  const bm = best.a - best.h;
  const bi = cats.indexOf(best) + 1;
  const where = S.lg === 'mlb' ? `the ${ordinal(bi)}` : /^\d/.test(pLong(bi)) ? `the ${pLong(bi)}` : pLong(bi);
  const units = (n) => (n === 1 ? unit.replace(/ves$/, 'f').replace(/s$/, '') : unit);
  const note = `${ab('away')} won ${won.away} ${units(won.away)}, ${ab('home')} won ${won.home}.` + (bm ? ` Biggest gap: ${bm > 0 ? ab('away') : ab('home')} by ${Math.abs(bm)} in ${where}.` : '');
  return card(title, legendTeams() + groupedBars(cats), note);
}

// ---------------- biggest win-probability swings ----------------
function wpSwings() {
  const wp = S.d.winprobability;
  if (!Array.isArray(wp) || wp.length < 3) return '';
  const byId = new Map();
  for (const p of S.d.plays || []) byId.set(String(p.id), { p });
  for (const dr of allDrives()) for (const p of dr.plays || []) byId.set(String(p.id), { p, team: dr.team?.id });
  const out = [];
  for (let i = 1; i < wp.length; i++) {
    const dl = (+wp[i].homeWinPercentage) - (+wp[i - 1].homeWinPercentage);
    if (!isFinite(dl)) continue;
    const m = byId.get(String(wp[i].playId));
    if (!m?.p?.text) continue;
    out.push({ dl, ...m, after: +wp[i].homeWinPercentage });
  }
  if (!out.length) return '';
  const top = out.sort((x, y) => Math.abs(y.dl) - Math.abs(x.dl)).slice(0, 5);
  const rows = top.map(({ dl, p, after }) => {
    const s = dl > 0 ? 'home' : 'away';
    const per = p.period?.number;
    let when = '';
    if (S.lg === 'mlb') when = `${p.period?.type || ''} ${ordinal(per)}`.trim();
    else when = `${pLong(per)} ${p.clock?.displayValue || ''}`.trim();
    const score = p.awayScore != null ? ` · ${ab('away')} ${p.awayScore}–${p.homeScore} ${ab('home')}` : '';
    const winAfter = Math.round((s === 'home' ? after : 1 - after) * 100);
    return `<div class="play" data-tip="${esc(`${ab(s)} win chance after this play: ${winAfter}%`)}"><span class="swv">+${Math.round(Math.abs(dl) * 100)}%</span>${badge(s)}<span class="ptx">${esc(p.text)}<small>${esc(when + score)}</small></span></div>`;
  }).join('');
  return card('Biggest momentum swings', `<div class="swings">${rows}</div>`, 'Plays that moved ESPN\'s win probability the most, and which team they helped.');
}

// =====================================================================
// BASKETBALL
// =====================================================================
function hoops() {
  return [
    () => { const se = clockSeries(); const sp = clockSpan(se); const runs = hoopsRuns(se); return flowCard(se, sp, runs.tile ? [runs.tile] : [], runs.html); },
    paceCard,
    lineCard,
    () => periodBars(),
    shotChart,
    assistCard,
    rotationCard,
    hoopsEfficiency,
    hoopsPoints,
    hoopsPlayers,
    wpSwings,
  ];
}

function hoopsTeam(side) {
  const t = teamStats(side);
  const [fgm, fga] = pair(t['fieldGoalsMade-fieldGoalsAttempted']);
  const [tpm, tpa] = pair(t['threePointFieldGoalsMade-threePointFieldGoalsAttempted']);
  const [ftm, fta] = pair(t['freeThrowsMade-freeThrowsAttempted']);
  if (fga == null) return null;
  const pts = num(S.g[side].score) ?? 2 * (fgm - tpm) + 3 * tpm + ftm;
  return {
    fgm, fga, tpm, tpa, ftm, fta, pts,
    oreb: num(t.offensiveRebounds) ?? 0, dreb: num(t.defensiveRebounds) ?? 0, ast: num(t.assists) ?? 0,
    tov: num(t.totalTurnovers ?? t.turnovers) ?? 0, stl: num(t.steals), blk: num(t.blocks),
    paint: num(t.pointsInPaint), fb: num(t.fastBreakPoints), potov: num(t.turnoverPoints),
  };
}

// length of the game "so far as we know" at time t: regulation, or through the current overtime
function paceEnd(t) {
  let p = 1;
  while (sumLen(p) < t && p < 30) p++;
  return Math.max(sumLen(regPeriods()), sumLen(p));
}

// Scoring pace: combined points so far, projected over a full game at the current rate
// (e.g. 50–50 at halftime = 100 points in half the game = on pace for 200).
function paceCard() {
  const se = clockSeries();
  if (se.length < 3) return '';
  const sp = clockSpan(se);
  const g = S.g;
  const live = g.state === 'in';
  const reg = sumLen(regPeriods());
  const regMin = Math.round(reg / 60);
  const tNow = sp.tNow;
  if (tNow < 60) return '';
  const line = pregame()?.total ?? null; // pregame over/under
  const at = (t) => { let s = se[0]; for (const x of se) { if (x.t <= t) s = x; else break; } return s; };
  const tot = (x) => x.a + x.h;
  const last = se[se.length - 1];
  const total = tot(last);
  const L = live ? paceEnd(tNow) : tNow;
  const projT = Math.round((total / tNow) * L);
  const halfT = S.lg === 'cbb' ? sumLen(1) : sumLen(2);
  const half = at(halfT);
  const halfPace = Math.round((tot(half) / halfT) * reg);

  // ---- tiles ----
  let t;
  if (live) {
    const back = Math.max(0, tNow - 300);
    const b = at(back);
    const recent = Math.round(((total - tot(b)) / (tNow - back)) * L);
    t = tiles([
      [total, 'Points so far', `${mmss(tNow)} of ${regMin}:00 played`],
      [projT, 'On pace for', 'combined, full game'],
      tNow > 360 ? [recent, 'Last 5 min pace', recent > projT ? 'speeding up' : recent < projT ? 'slowing down' : 'steady'] : null,
    ]);
  } else {
    const r = at(reg);
    const secondPace = Math.round(((tot(r) - tot(half)) / (reg - halfT)) * reg);
    t = tiles([
      [total, 'Final total', tNow > reg ? 'includes overtime' : ''],
      tNow >= halfT ? [halfPace, 'Pace at halftime', `${tot(half)} at the half`] : null,
      tNow >= reg ? [secondPace, '2nd-half pace', `${tot(r) - tot(half)} pts after the half`] : null,
    ]);
  }

  // ---- chart: combined points over time, with the pace projection dashed ----
  const W = 340, H = 150, top = 12, bot = 18, base = H - bot;
  const tAxis = Math.max(sp.tAxis, L);
  const yMax = Math.ceil(Math.max(projT, total, live ? 0 : halfPace, line || 0) / 50) * 50 || 50;
  const X = (x) => (Math.min(x, tAxis) / tAxis) * W;
  const Y = (v) => base - (v / yMax) * (base - top);
  let gfx = '';
  for (const m of sp.marks) {
    if (m.t0 > 0) gfx += `<line class="grid" x1="${X(m.t0).toFixed(1)}" x2="${X(m.t0).toFixed(1)}" y1="${top}" y2="${base}"/>`;
    gfx += `<text x="${((X(m.t0) + X(m.t1)) / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(m.label)}</text>`;
  }
  gfx += `<line class="grid" x1="0" x2="${W}" y1="${base}" y2="${base}"/>`;
  gfx += `<line class="grid faint" x1="0" x2="${W}" y1="${Y(yMax / 2).toFixed(1)}" y2="${Y(yMax / 2).toFixed(1)}"/><text x="2" y="${(Y(yMax / 2) - 3).toFixed(1)}">${yMax / 2}</text><text x="2" y="${top + 2}">${yMax}</text>`;
  let path = `M0,${Y(0)}`;
  for (let i = 1; i < se.length; i++) path += `H${X(se[i].t).toFixed(1)}V${Y(tot(se[i])).toFixed(1)}`;
  path += `H${X(tNow).toFixed(1)}`;
  const label = (x, y, txt, anchor = 'end') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" class="val halo">${esc(txt)}</text>`;
  let labels = ''; // drawn last so the lines never run through them
  if (line) {
    gfx += `<line x1="0" x2="${W}" y1="${Y(line).toFixed(1)}" y2="${Y(line).toFixed(1)}" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="1.5 4" stroke-linecap="round"/>`;
    labels += label(28, Y(line) - 4, `Pregame total ${line}`, 'start');
  }
  if (live) {
    gfx += `<line x1="${X(tNow).toFixed(1)}" y1="${Y(total).toFixed(1)}" x2="${X(L).toFixed(1)}" y2="${Y(projT).toFixed(1)}" stroke="var(--text)" stroke-width="2" stroke-dasharray="4 4" opacity=".55"/>`;
    gfx += `<circle cx="${X(L).toFixed(1)}" cy="${Y(projT).toFixed(1)}" r="4" fill="var(--row)" stroke="var(--text)" stroke-width="2"/>`;
    labels += label(X(L) - 7, Y(projT) - 7, `On pace: ${projT}`);
  } else if (tNow >= halfT) {
    gfx += `<line x1="0" y1="${Y(0)}" x2="${X(reg).toFixed(1)}" y2="${Y(halfPace).toFixed(1)}" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 4"/>`;
    labels += label(X(reg) - 4, Y(halfPace) + (halfPace > total ? -6 : 30), `Halftime pace ${halfPace}`);
  }
  gfx += `<path d="${path}" fill="none" stroke="var(--text)" stroke-width="2" stroke-linejoin="round"/>`;
  gfx += `<circle cx="${X(tNow).toFixed(1)}" cy="${Y(total).toFixed(1)}" r="3.5" fill="var(--text)"/>${labels}`;
  // hover: total + pace at each moment
  for (let i = 0; i < se.length; i++) {
    const s = se[i];
    const x0 = X(s.t), x1 = X(i + 1 < se.length ? se[i + 1].t : tNow);
    if (x1 - x0 < 0.2) continue;
    const pace = s.t >= 120 ? `\nOn pace for ${Math.round((tot(s) / s.t) * paceEnd(s.t))} at that point` : '';
    gfx += `<rect class="band" x="${x0.toFixed(1)}" y="${top}" width="${(x1 - x0).toFixed(1)}" height="${base - top}" data-tip="${esc(`${s.label || 'Start'}\n${tot(s)} total points (${ab('away')} ${s.a}, ${ab('home')} ${s.h})${pace}`)}"/>`;
  }
  const leg = `<div class="aleg"><span><i style="background:var(--text)"></i>Combined points</span><span><i class="dash"></i>${live ? 'Current pace' : 'Halftime pace'}</span>${line ? '<span><i class="dots"></i>Pregame total</span>' : ''}</div>`;
  const chart = leg + `<svg class="asvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Combined points and scoring pace">${gfx}</svg>`;

  // per-team projection while live
  const rows = live
    ? sub('Each team on pace for') + shead() + cmp('Projected points', (last.a / tNow) * L, (last.h / tNow) * L, { fmt: (x) => String(Math.round(x)), neutral: true, tip: `Current points ÷ minutes played × ${Math.round(L / 60)}` })
    : '';
  const note = `Pace = combined points ÷ minutes played × ${regMin} (the length of a ${S.lg === 'cbb' ? 'college' : 'regulation'} game${live && L > reg ? ', plus overtime so far' : ''}). Tap the chart to see the pace at any moment.`;
  return card('Scoring pace', t + chart + rows, note);
}

// unanswered runs from the scoring sequence
function hoopsRuns(series) {
  const runs = [];
  let cur = null;
  for (let i = 1; i < series.length; i++) {
    const da = series[i].a - series[i - 1].a, dh = series[i].h - series[i - 1].h;
    const s = da > 0 && dh <= 0 ? 'away' : dh > 0 && da <= 0 ? 'home' : null;
    if (!s) { if (cur) runs.push(cur); cur = null; continue; }
    const pts = s === 'away' ? da : dh;
    if (cur && cur.side === s) { cur.pts += pts; cur.end = series[i]; }
    else { if (cur) runs.push(cur); cur = { side: s, pts, start: series[i - 1], first: series[i], end: series[i] }; }
  }
  if (cur) runs.push(cur);
  const big = runs.filter((r) => r.pts >= 8).sort((x, y) => y.pts - x.pts).slice(0, 4);
  if (!big.length) return { html: '', tile: null };
  const best = big[0];
  const rows = big.map((r) => `<div class="play"><span class="swv">${r.pts}–0</span>${badge(r.side)}<span class="ptx">${esc(ab(r.side))} run<small>${esc(r.first.label)} → ${esc((r.end.label || '').replace(/^.*?(\d+:\d+|\d+\.\d+)$/, '$1'))} · ${esc(`${ab('away')} ${r.start.a}–${r.start.h} → ${r.end.a}–${r.end.h}`)}</small></span></div>`).join('');
  return { html: sub('Biggest runs') + `<div class="swings">${rows}</div>`, tile: [`${badge(best.side)}${best.pts}–0`, 'Biggest run'] };
}

const COURT = {
  nba: { lane: 8, arc: 23.75, corner: 22, cornerY: 8.95 },
  cbb: { lane: 6, arc: 22.15, corner: 21.65, cornerY: 4.68 },
};
function shotZone(x, y, pa) {
  const c = COURT[S.lg] || COURT.nba;
  if (pa === 3) return y <= c.cornerY + 1 ? 'c3' : 'ab3';
  const d = Math.hypot(x - 25, y);
  if (d <= 4) return 'rim';
  if (Math.abs(x - 25) <= c.lane && y <= 13.75) return 'paint';
  return 'mid';
}
const ZONES = [['rim', 'At the rim'], ['paint', 'Paint (non-rim)'], ['mid', 'Mid-range'], ['c3', 'Corner 3'], ['ab3', 'Above-the-break 3']];

function hoopsShots() {
  const out = [];
  for (const p of S.d.plays || []) {
    if (!p.shootingPlay) continue;
    const pa = num(p.pointsAttempted) ?? (/three point/i.test(p.text || '') ? 3 : 2);
    if (pa < 2 || /free throw/i.test(p.type?.text || '')) continue;
    const x = num(p.coordinate?.x), y = num(p.coordinate?.y);
    if (x == null || y == null || x < -1 || x > 51 || y < -6 || y > 60) continue;
    const s = sideOf(p.team?.id);
    if (!s) continue;
    const made = !!p.scoringPlay;
    const who = (p.participants || []).map((q) => String(q.athlete?.id || ''));
    out.push({
      s, x, y, pa, made, zone: shotZone(x, y, pa), text: p.text, per: p.period?.number, clock: p.clock?.displayValue,
      pid: who[0] || '', ast: made && /assist/i.test(p.text || '') ? who[1] || '' : '',
      heave: !made && /heave/i.test(p.type?.text || ''), // missed buzzer heaves don't count against the shooter
    });
  }
  return out;
}

// athlete id -> { name: "J. Murray", last: "Murray" }; teammates who share a last name keep the initial
function hoopsNames() {
  const out = new Map();
  for (const side of ['away', 'home']) {
    const rows = groupRows(boxGroups(side)[0]).map((r) => ({ id: r.id, name: r.name, last: r.name.replace(/^\S+\.\s+/, '') }));
    for (const r of rows) out.set(r.id, { name: r.name, last: rows.filter((q) => q.last === r.last).length > 1 ? r.name : r.last });
  }
  return out;
}

function courtSvg(dots) {
  const c = COURT[S.lg] || COURT.nba;
  const base = -5.25, ftY = 13.75;
  const lw = c.lane;
  // 3-pt line: straight corners then arc
  const cx1 = 25 - c.corner, cx2 = 25 + c.corner;
  const three = `M${cx1},${base}V${c.cornerY}A${c.arc},${c.arc} 0 0 0 ${cx2},${c.cornerY}V${base}`;
  const court = `<g class="court">
    <rect x="0" y="${base}" width="50" height="47"/>
    <rect x="${25 - lw}" y="${base}" width="${lw * 2}" height="${ftY - base}"/>
    <circle cx="25" cy="${ftY}" r="6"/>
    <path d="M21,0A4,4 0 0 0 29,0"/>
    <line x1="22" x2="28" y1="-1.25" y2="-1.25"/>
    <circle cx="25" cy="0" r=".75"/>
    <path d="${three}"/>
    <path d="M19,41.75A6,6 0 0 1 31,41.75"/>
  </g>`;
  return `<div class="court-wrap"><svg class="asvg shots" viewBox="-1 -6.25 52 49" role="img" aria-label="Shot chart">${court}${dots}</svg></div>`;
}

function shotChart() {
  const all = hoopsShots();
  if (all.length < 5) return '';
  const [s, seg] = teamSeg('shots', 'away');
  const col = colOf(s);
  const names = hoopsNames();
  // filters: period applies to everything below it; each team remembers its own player
  const pers = [...new Set(all.map((x) => x.per))].filter(Boolean).sort((a, b) => a - b);
  const per = pers.some((p) => String(p) === S.opt.shotQ) ? S.opt.shotQ : 'all';
  const count = new Map();
  for (const x of all) if (x.s === s && names.has(x.pid)) count.set(x.pid, (count.get(x.pid) || 0) + 1);
  const roster = [...count.keys()].sort((p, q) => count.get(q) - count.get(p));
  const pkey = `shotP_${s}`;
  const who = roster.includes(S.opt[pkey]) ? S.opt[pkey] : 'all';
  const filters = seg
    + (pers.length > 1 ? filterChips('shotQ', per, [['all', 'Full game'], ...pers.map((p) => [p, pShort(p)])], 'Filter shots by period') : '')
    + (roster.length ? filterChips(pkey, who, [['all', 'All players'], ...roster.map((id) => [id, names.get(id).name])], 'Filter shots by player') : '');
  const shots = per === 'all' ? all : all.filter((x) => String(x.per) === per);
  const mine = shots.filter((x) => x.s === s && (who === 'all' || x.pid === who));
  const dots = mine.map((x) => {
    const tip = `${x.text}\n${pLong(x.per)} ${x.clock || ''}`;
    const y = Math.min(x.y, 41); // full-court heaves sit on the half-court line
    return x.made
      ? `<circle class="dotm" cx="${x.x}" cy="${y}" r=".8" fill="${col}" stroke="var(--row)" stroke-width=".2" data-tip="${esc(tip)}"/>`
      : `<circle class="dotm" cx="${x.x}" cy="${y}" r=".65" fill="none" stroke="${col}" stroke-width=".28" data-tip="${esc(tip)}"/>`;
  }).join('');
  // a player's line leaves out missed heaves, the same way the box score does
  const cnt = who === 'all' ? mine : mine.filter((x) => !x.heave);
  const makes = cnt.filter((x) => x.made), threes = cnt.filter((x) => x.pa === 3);
  const line = cnt.length ? `${makes.length}/${cnt.length} FG · ${pct(makes.length, cnt.length)}${threes.length ? ` · ${threes.filter((x) => x.made).length}/${threes.length} 3PT` : ''}` : 'No shots';
  const leg = `<div class="aleg"><span><i class="mk" style="background:${col}"></i>Made</span><span><i class="mk ring" style="--c:${col}"></i>Missed</span><span class="ink">${line}</span></div>`;
  const when = per === 'all' ? '' : ` · ${esc(pLong(+per))}`;
  let note = 'Free throws are not shown. Zones are estimated from ESPN\'s shot locations.';
  if (who !== 'all') {
    if (makes.length) note = `${makes.filter((x) => x.ast).length} of ${makes.length} makes came off an assist. ${note}`;
    if (cnt.length < mine.length) note += ' Missed buzzer heaves are drawn but not counted, same as the box score.';
    const items = ZONES.map(([k, label]) => {
      const l = cnt.filter((x) => x.zone === k), m = l.filter((x) => x.made).length;
      return l.length ? { side: s, plain: true, name: label, val: l.length / cnt.length, label: `${m}/${l.length}`, tip: `${names.get(who).name} · ${label}\n${m} of ${l.length} (${pct(m, l.length)}), ${pct(l.length, cnt.length)} of their shots` } : null;
    }).filter(Boolean);
    const zones = items.length ? sub(`Shot mix · ${esc(names.get(who).name)}${when}`) + hbars(items, 1) : '';
    return card('Shot chart', filters + leg + courtSvg(dots) + zones, note);
  }
  // zone comparison, both teams
  const z = (side, k) => { const l = shots.filter((x) => x.s === side && x.zone === k); return [l.filter((x) => x.made).length, l.length]; };
  const rows = ZONES.map(([k, label]) => {
    const [am, aa] = z('away', k), [hm, ha] = z('home', k);
    if (!aa && !ha) return '';
    const ta = shots.filter((x) => x.s === 'away').length, th = shots.filter((x) => x.s === 'home').length;
    return cmp(label, aa ? am / aa : null, ha ? hm / ha : null, {
      wide: true, nobar: false,
      at: aa ? `${am}/${aa} · ${pct(am, aa)}` : '–', ht: ha ? `${hm}/${ha} · ${pct(hm, ha)}` : '–',
      tip: `Share of shots from here: ${ab('away')} ${pct(aa, ta)} · ${ab('home')} ${pct(ha, th)}`,
    });
  }).join('');
  return card('Shot chart', filters + leg + courtSvg(dots) + (rows ? sub(`Shooting by zone${when}`) + shead() + rows : ''), note);
}

// passer → scorer pairs
function assistCard() {
  const names = hoopsNames();
  const pairs = new Map();
  for (const x of hoopsShots()) {
    if (!x.ast || !names.has(x.ast) || !names.has(x.pid)) continue;
    const k = `${x.ast}>${x.pid}`;
    const p = pairs.get(k) || { side: x.s, from: names.get(x.ast), to: names.get(x.pid), n: 0, pts: 0, zones: {} };
    p.n++; p.pts += x.pa;
    p.zones[x.zone] = (p.zones[x.zone] || 0) + 1;
    pairs.set(k, p);
  }
  const top = [...pairs.values()].sort((p, q) => q.n - p.n || q.pts - p.pts).slice(0, 8);
  if (!top.length || top[0].n < 2) return '';
  const items = top.map((p) => ({
    side: p.side, name: `${p.from.last} → ${p.to.last}`, val: p.n, label: String(p.n),
    tip: `${p.from.name} to ${p.to.name}\n${p.n} assist${p.n === 1 ? '' : 's'}, ${p.pts} points\n${ZONES.filter(([k]) => p.zones[k]).map(([k, l]) => `${l}: ${p.zones[k]}`).join(' · ')}`,
  }));
  return card('Assist connections', hbars(items, undefined, 'pairs'), 'Passer → scorer, by number of assists. Tap a pair for points and shot locations.');
}

// ---------------- rotation ----------------
const signed = (v) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0');

// game seconds -> "Q2 8:32"; a stint that ends on a period break reads as 0:00 of the period before
function clockAt(t, isEnd) {
  let p = 1;
  while (p < 30 && (isEnd ? t > sumLen(p) : t >= sumLen(p))) p++;
  return `${pShort(p)} ${mmss(sumLen(p) - t)}`;
}

function rotationCard() {
  const span = clockSpan(clockSeries());
  if (span.tNow < 300) return '';
  const R = buildRotation(S.d, { away: S.g.away.id, home: S.g.home.id }, tOf, span.tNow);
  if (!R?.ok) return '';
  const [s, seg] = teamSeg('rot', 'away');
  const T = R[s], o = other(s), col = colOf(s), names = hoopsNames();
  const X = (t) => (t / span.tAxis) * 100;
  const margin = T.pf - T.pa;
  // the NBA box score has official plus/minus; college doesn't, so use ours
  const plus = (p) => p.boxPM ?? p.pf - p.pa;
  const ps = T.players.filter((p) => p.secs > 0).sort((p, q) => q.starter - p.starter || q.secs - p.secs);

  // ---- who was on court, when ----
  const grid = span.marks.filter((m) => m.t0 > 0).map((m) => `<em style="left:${X(m.t0).toFixed(2)}%"></em>`).join('');
  const head = `<div class="rt axis"><span></span><span class="rax">${span.marks.map((m) => `<span style="left:${X((m.t0 + m.t1) / 2).toFixed(2)}%">${esc(m.label)}</span>`).join('')}</span><span>Min</span><span>+/−</span></div>`;
  const rows = ps.map((p, i) => {
    const bars = p.stints.filter((x) => x.t1 > x.t0).map((x) => {
      const tip = `${p.name} · ${mmss(x.t1 - x.t0)}\n${clockAt(x.t0)} to ${clockAt(x.t1, true)}\n${ab(s)} ${x.pf}, ${ab(o)} ${x.pa} (${signed(x.pf - x.pa)})`;
      return `<i style="left:${X(x.t0).toFixed(2)}%;width:${X(x.t1 - x.t0).toFixed(2)}%;--c:${col}" data-tip="${esc(tip)}"></i>`;
    }).join('');
    const bench = !p.starter && i && ps[i - 1].starter ? ' sep' : '';
    return `<div class="rt${bench}"><span class="rn">${esc(p.name)}</span><span class="rtrack">${grid}${bars}</span><span>${Math.round(p.secs / 60)}</span><b>${signed(plus(p))}</b></div>`;
  }).join('');

  // ---- score with each player on and off ----
  const enough = Math.min(480, span.tNow * 0.15);
  const oo = ps.filter((p) => p.secs >= enough && span.tNow - p.secs >= enough)
    .map((p) => ({ p, on: plus(p), off: margin - plus(p) })).sort((x, y) => (y.on - y.off) - (x.on - x.off));
  const onoff = oo.length ? sub('Team score with each player on and off')
    + `<div class="oo axis"><span></span><span>On</span><span>Off</span><span>Swing</span></div>`
    + oo.map((x) => `<div class="oo" data-tip="${esc(`${x.p.name}\nOn court ${mmss(x.p.secs)}: ${ab(s)} ${signed(x.on)}\nOff court ${mmss(span.tNow - x.p.secs)}: ${ab(s)} ${signed(x.off)}`)}"><span class="rn">${esc(x.p.name)}</span><span>${signed(x.on)}</span><span>${signed(x.off)}</span><b>${signed(x.on - x.off)}</b></div>`).join('') : '';

  // ---- five-man lineups ----
  const order = new Map(ps.map((p, i) => [p.id, i]));
  let L = T.lineups.filter((l) => l.secs >= 180);
  if (L.length < 3) L = T.lineups.filter((l) => l.secs >= 120);
  const net = (l) => l.pf - l.pa;
  const most = L.reduce((b, l) => (!b || l.secs > b.secs ? l : b), null);
  const best = L.filter((l) => net(l) > 0).sort((x, y) => net(y) - net(x) || x.secs - y.secs).slice(0, 3);
  const worst = L.filter((l) => net(l) < 0).sort((x, y) => net(x) - net(y) || x.secs - y.secs).slice(0, 3);
  const lrow = (l) => `<div class="play"><span class="swv">${signed(net(l))}</span><span class="ptx">${esc(l.ids.slice().sort((x, y) => (order.get(x) ?? 99) - (order.get(y) ?? 99)).map((id) => names.get(id)?.last || '?').join(', '))}<small>${mmss(l.secs)} together · ${esc(ab(s))} ${l.pf}, ${esc(ab(o))} ${l.pa}${l === most ? ' · most used' : ''}</small></span></div>`;
  const group = (title, list) => (list.length ? sub(title) + `<div class="swings">${list.map(lrow).join('')}</div>` : '');
  const lineups = (most && !best.includes(most) && !worst.includes(most) ? group('Most-used lineup', [most]) : '') + group('Best lineups', best) + group('Worst lineups', worst);

  return card('Rotation', seg + `<div class="rchart">${head}${rows}</div>` + onoff + lineups,
    `Rebuilt from ESPN's substitution log. Starters are listed first; tap a bar for the score during that stretch. Lineups need ${L.some((l) => l.secs < 180) ? 2 : 3}+ minutes together, which is still a small sample.`);
}

function hoopsEfficiency() {
  const A = hoopsTeam('away'), H = hoopsTeam('home');
  if (!A || !H) return '';
  const poss = (X, Y) => X.fga - X.oreb + X.tov + 0.44 * X.fta;
  const P = (poss(A, H) + poss(H, A)) / 2;
  const efg = (X) => (X.fgm + 0.5 * X.tpm) / X.fga;
  const ts = (X) => X.pts / (2 * (X.fga + 0.44 * X.fta));
  const tovp = (X) => X.tov / (X.fga + 0.44 * X.fta + X.tov);
  const orb = (X, Y) => X.oreb / (X.oreb + Y.dreb || 1);
  const ftr = (X) => X.fta / X.fga;
  const p100 = (x) => `${(x * 100).toFixed(1)}%`;
  const ortg = (X) => (X.pts / P) * 100;
  const t = tiles([
    [Math.round(P), 'Possessions', 'each team, estimated'],
    [`${badge('away')}${f1(ortg(A))}`, 'Off. rating', 'points per 100 poss.'],
    [`${badge('home')}${f1(ortg(H))}`, 'Off. rating', 'points per 100 poss.'],
  ]);
  const rows = [
    cmp('Effective FG%', efg(A) * 100, efg(H) * 100, { at: p100(efg(A)), ht: p100(efg(H)), tip: 'FG% with threes worth 1.5 field goals' }),
    cmp('True shooting %', ts(A) * 100, ts(H) * 100, { at: p100(ts(A)), ht: p100(ts(H)), tip: 'Scoring efficiency including threes and free throws' }),
    cmp('Turnover rate', tovp(A) * 100, tovp(H) * 100, { at: p100(tovp(A)), ht: p100(tovp(H)), lowGood: true, tip: 'Turnovers per 100 plays' }),
    cmp('Off. rebound rate', orb(A, H) * 100, orb(H, A) * 100, { at: p100(orb(A, H)), ht: p100(orb(H, A)), tip: 'Share of their own misses they rebounded' }),
    cmp('Free throw rate', ftr(A) * 100, ftr(H) * 100, { at: f1(ftr(A) * 100), ht: f1(ftr(H) * 100), tip: 'Free throw attempts per 100 field goal attempts' }),
    cmp('3PA share', A.tpa / A.fga * 100, H.tpa / H.fga * 100, { at: pct(A.tpa, A.fga), ht: pct(H.tpa, H.fga), neutral: true, tip: 'Share of field goal attempts that were threes' }),
    cmp('Assisted FGs', A.ast / (A.fgm || 1) * 100, H.ast / (H.fgm || 1) * 100, { at: pct(A.ast, A.fgm), ht: pct(H.ast, H.fgm), tip: 'Share of made field goals that were assisted' }),
  ].join('');
  return card('Efficiency', t + shead() + rows, 'The "four factors" — shooting, turnovers, offensive rebounding and free throws — explain most of who wins.');
}

function hoopsBench(side) {
  const grp = boxGroups(side)[0];
  const rows = groupRows(grp);
  if (!rows.length) return null;
  const bench = rows.filter((r) => !r.starter).reduce((t, r) => t + (num(r.s.PTS) || 0), 0);
  return bench;
}

function hoopsPoints() {
  const A = hoopsTeam('away'), H = hoopsTeam('home');
  if (!A || !H) return '';
  const two = (X) => 2 * (X.fgm - X.tpm);
  const share = (v, X) => `${v} · ${pct(v, X.pts)}`;
  const rows = [
    cmp('From 2s', two(A), two(H), { wide: true, at: share(two(A), A), ht: share(two(H), H) }),
    cmp('From 3s', 3 * A.tpm, 3 * H.tpm, { wide: true, at: share(3 * A.tpm, A), ht: share(3 * H.tpm, H) }),
    cmp('Free throws', A.ftm, H.ftm, { wide: true, at: share(A.ftm, A), ht: share(H.ftm, H) }),
    cmp('In the paint', A.paint, H.paint, { wide: true }),
    cmp('Fast break', A.fb, H.fb, { wide: true }),
    cmp('Off turnovers', A.potov, H.potov, { wide: true }),
    cmp('Bench', hoopsBench('away'), hoopsBench('home'), { wide: true }),
  ].join('');
  return card('Where the points came from', shead() + rows);
}

function hoopsPlayers() {
  const items = [];
  for (const side of ['away', 'home']) {
    for (const r of groupRows(boxGroups(side)[0])) {
      const s = r.s;
      const [fgm, fga] = pair(s.FG), [ftm, fta] = pair(s.FT);
      const pts = num(s.PTS) || 0;
      if (fga == null || !num(s.MIN)) continue;
      const oreb = num(s.OREB) ?? 0, dreb = num(s.DREB) ?? Math.max(0, (num(s.REB) || 0) - oreb);
      const gs = pts + 0.4 * fgm - 0.7 * fga - 0.4 * (fta - ftm) + 0.7 * oreb + 0.3 * dreb + (num(s.STL) || 0) + 0.7 * (num(s.AST) || 0) + 0.7 * (num(s.BLK) || 0) - 0.4 * (num(s.PF) || 0) - (num(s.TO) || 0);
      const tsp = fga + fta ? pct(pts, 2 * (fga + 0.44 * fta)) : '–';
      const pm = s['+/-'] != null ? ` · ${s['+/-']} +/-` : '';
      items.push({ side, name: r.name, val: gs, label: f1(gs), tip: `${r.name}: ${pts} PTS, ${s.REB ?? 0} REB, ${s.AST ?? 0} AST in ${s.MIN} min\n${s.FG} FG · ${s['3PT'] ?? ''} 3PT · ${s.FT} FT · TS ${tsp}${pm}` });
    }
  }
  if (!items.length) return '';
  const top = items.sort((a, b) => b.val - a.val).slice(0, 8);
  return card('Top performers', hbars(top, Math.max(top[0].val, 1)), 'Ranked by Game Score, a one-number summary of a box score line (points, shooting, rebounds, assists, steals, blocks, fouls, turnovers). Tap a player for the line.');
}

// =====================================================================
// HOCKEY
// =====================================================================
function hockey() {
  return [
    () => { const se = clockSeries(); return flowCard(se, clockSpan(se)); },
    lineCard,
    shotFlow,
    rinkChart,
    nhlShotMetrics,
    nhlSpecial,
    nhlPlayers,
    () => periodBars('Goals by period'),
  ];
}

// athlete id -> 'away' | 'home', from the box score rosters
function athleteSides() {
  const m = new Map();
  for (const side of ['away', 'home']) for (const grp of boxGroups(side)) for (const a of grp.athletes || []) if (a.athlete?.id) m.set(String(a.athlete.id), side);
  return m;
}

function nhlShots() {
  const raw = [];
  const who2side = athleteSides();
  for (const p of S.d.plays || []) {
    const t = p.type?.abbreviation || '';
    const kind = t === 'goal' ? 'goal' : t === 'shot-on-goal' ? 'sog' : t === 'shot-missed' ? 'miss' : t === 'shot-blocked' ? 'block' : null;
    if (!kind) continue;
    const per = p.period?.number || 1;
    if (!perLen(per)) continue;
    const shooter = (p.participants || []).find((x) => /shooter|scorer/i.test(x.type || ''))?.athlete;
    // the shooter's team is the reliable signal (blocked shots are sometimes credited to the blocking team)
    let s = (shooter?.id && who2side.get(String(shooter.id))) || sideOf(p.team?.id);
    if (!shooter?.id && kind === 'block' && s) s = other(s);
    if (!s) continue;
    const who = shooter?.displayName || '';
    raw.push({ s, kind, per, t: tOf(per, p.clock?.displayValue), x: num(p.coordinate?.x), y: num(p.coordinate?.y), text: p.text || '', who, clock: p.clock?.displayValue || '', strength: p.strength?.text || '' });
  }
  // normalize so every team attacks to the right: majority side per team+period
  const dir = {};
  for (const r of raw) if (r.x != null) { const k = `${r.s}${r.per}`; dir[k] = (dir[k] || 0) + Math.sign(r.x); }
  for (const r of raw) if (r.x != null && (dir[`${r.s}${r.per}`] || 0) < 0) { r.x = -r.x; r.y = -r.y; }
  return raw;
}

function shotFlow() {
  const shots = nhlShots();
  if (shots.length < 6) return '';
  const se = clockSeries();
  const span = clockSpan(se);
  const W = 340, H = 150, top = 10, bot = 18, base = H - bot;
  const X = (t) => (Math.min(t, span.tAxis) / span.tAxis) * W;
  const cnt = { away: 0, home: 0 };
  const pts = { away: [[0, 0]], home: [[0, 0]] };
  const goals = [];
  for (const sh of shots.slice().sort((a, b) => a.t - b.t)) {
    cnt[sh.s]++;
    pts[sh.s].push([sh.t, cnt[sh.s]]);
    if (sh.kind === 'goal') goals.push({ ...sh, n: cnt[sh.s] });
  }
  const max = niceMax(Math.max(cnt.away, cnt.home), 5);
  const Y = (v) => base - (v / max) * (base - top);
  const path = (arr) => arr.map(([t, v], i) => (i ? `H${X(t).toFixed(1)}V${Y(v).toFixed(1)}` : `M0,${Y(0)}`)).join('') + `H${X(span.tNow).toFixed(1)}`;
  let g = '';
  for (const m of span.marks) {
    if (m.t0 > 0) g += `<line class="grid" x1="${X(m.t0).toFixed(1)}" x2="${X(m.t0).toFixed(1)}" y1="${top}" y2="${base}"/>`;
    g += `<text x="${((X(m.t0) + X(m.t1)) / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(m.label)}</text>`;
  }
  g += `<line class="grid" x1="0" x2="${W}" y1="${base}" y2="${base}"/><line class="grid faint" x1="0" x2="${W}" y1="${Y(max / 2)}" y2="${Y(max / 2)}"/><text x="2" y="${Y(max / 2) - 3}">${max / 2}</text><text x="2" y="${top + 2}">${max}</text>`;
  for (const s of ['away', 'home']) g += `<path d="${path(pts[s])}" fill="none" stroke="${colOf(s)}" stroke-width="2" stroke-linejoin="round"/>`;
  const ly = { away: Y(cnt.away) - 4, home: Y(cnt.home) - 4 };
  if (Math.abs(ly.away - ly.home) < 11) { const lo = cnt.away < cnt.home ? 'away' : 'home'; ly[lo] = Y(cnt[lo]) + 12; }
  for (const s of ['away', 'home']) g += `<text x="${(X(span.tNow) - 2).toFixed(1)}" y="${ly[s].toFixed(1)}" text-anchor="end" class="val">${esc(ab(s))} ${cnt[s]}</text>`;
  for (const gl of goals) {
    g += `<circle cx="${X(gl.t).toFixed(1)}" cy="${Y(gl.n).toFixed(1)}" r="4.5" fill="${colOf(gl.s)}" stroke="var(--row)" stroke-width="2" data-tip="${esc(`Goal · ${pLong(gl.per)} ${gl.clock}\n${gl.text}`)}"/>`;
  }
  const leg = `<div class="aleg"><span><i style="background:${S.g.ac}"></i>${esc(ab('away'))}</span><span><i style="background:${S.g.hc}"></i>${esc(ab('home'))}</span><span><i class="mk" style="background:var(--muted)"></i>Goal</span></div>`;
  return card('Shot attempts over time', leg + `<svg class="asvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative shot attempts">${g}</svg>`, 'Every shot attempt — on goal, missed or blocked. A steeper line means that team was controlling play.');
}

function rinkChart() {
  const shots = nhlShots().filter((x) => x.x != null && x.y != null);
  if (shots.length < 5) return '';
  const [s, seg] = teamSeg('rink', 'away');
  const mine = shots.filter((x) => x.s === s && x.x >= -5);
  const col = colOf(s);
  const rink = `<g class="court">
    <path d="M0,-42.5H72A28,28 0 0 1 100,-14.5V14.5A28,28 0 0 1 72,42.5H0Z"/>
    <line x1="0" x2="0" y1="-42.5" y2="42.5" class="red"/>
    <line x1="25" x2="25" y1="-42.5" y2="42.5" class="blue"/>
    <line x1="89" x2="89" y1="-39.5" y2="39.5" class="red"/>
    <circle cx="69" cy="-22" r="15"/><circle cx="69" cy="22" r="15"/>
    <circle cx="69" cy="-22" r=".9" class="fill"/><circle cx="69" cy="22" r=".9" class="fill"/>
    <circle cx="20" cy="-22" r=".9" class="fill"/><circle cx="20" cy="22" r=".9" class="fill"/>
    <path d="M89,-4A4.5,4.5 0 0 0 89,4" />
    <rect x="89" y="-3" width="3.3" height="6"/>
  </g>`;
  const order = { miss: 0, block: 0, sog: 1, goal: 2 };
  const dots = mine.sort((a, b) => order[a.kind] - order[b.kind]).map((x) => {
    const tip = `${x.text}\n${pLong(x.per)} ${x.clock}${x.kind === 'goal' && x.strength ? ` · ${x.strength}` : ''}`;
    if (x.kind === 'goal') return `<circle class="dotm" cx="${x.x}" cy="${x.y}" r="2.6" fill="${col}" stroke="var(--text)" stroke-width=".7" data-tip="${esc(tip)}"/>`;
    if (x.kind === 'sog') return `<circle class="dotm" cx="${x.x}" cy="${x.y}" r="1.5" fill="${col}" stroke="var(--row)" stroke-width=".4" data-tip="${esc(tip)}"/>`;
    return `<circle class="dotm" cx="${x.x}" cy="${x.y}" r="1.3" fill="none" stroke="${col}" stroke-width=".5" data-tip="${esc(tip)}"/>`;
  }).join('');
  const leg = `<div class="aleg"><span><i class="mk big" style="background:${col};box-shadow:0 0 0 1.5px var(--text)"></i>Goal</span><span><i class="mk" style="background:${col}"></i>On goal</span><span><i class="mk ring" style="--c:${col}"></i>Missed / blocked</span></div>`;
  return card('Shot map', seg + leg + `<div class="court-wrap"><svg class="asvg shots" viewBox="-2 -44.5 104 89" role="img" aria-label="Shot map">${rink}${dots}</svg></div>`, 'All shots are drawn attacking the net on the right.');
}

function nhlShotMetrics() {
  const shots = nhlShots();
  if (!shots.length) return '';
  const c = (s, kinds) => shots.filter((x) => x.s === s && kinds.includes(x.kind)).length;
  const att = (s) => c(s, ['goal', 'sog', 'miss', 'block']);
  const unb = (s) => c(s, ['goal', 'sog', 'miss']);
  const ong = (s) => c(s, ['goal', 'sog']);
  const gl = (s) => c(s, ['goal']);
  const slot = (s) => shots.filter((x) => x.s === s && x.x != null && x.x >= 59 && x.x <= 92 && Math.abs(x.y) <= 22).length;
  const cf = (s) => att(s) / ((att('away') + att('home')) || 1) * 100;
  const sh = (s) => (ong(s) ? gl(s) / ong(s) * 100 : null);
  const sv = (s) => (ong(other(s)) ? (1 - gl(other(s)) / ong(other(s))) * 100 : null);
  const t = tiles([
    [`${badge('away')}${cf('away').toFixed(0)}%`, 'Shot share', 'of all attempts'],
    [`${badge('home')}${cf('home').toFixed(0)}%`, 'Shot share', 'of all attempts'],
  ]);
  const rows = [
    cmp('Shot attempts', att('away'), att('home'), { tip: 'On goal + missed + blocked (Corsi)' }),
    cmp('Unblocked attempts', unb('away'), unb('home'), { tip: 'On goal + missed (Fenwick)' }),
    cmp('Shots on goal', ong('away'), ong('home')),
    cmp('Slot attempts', slot('away'), slot('home'), { tip: 'Attempts from the area between the faceoff dots, in front of the net' }),
    cmp('Missed the net', c('away', ['miss']), c('home', ['miss']), { lowGood: true }),
    cmp('Blocked by opponent', c('away', ['block']), c('home', ['block']), { lowGood: true }),
    cmp('Shooting %', sh('away'), sh('home'), { at: sh('away') == null ? '–' : `${f1(sh('away'))}%`, ht: sh('home') == null ? '–' : `${f1(sh('home'))}%` }),
    cmp('Save %', sv('away'), sv('home'), { nobar: true, at: sv('away') == null ? '–' : `${(sv('away') / 100).toFixed(3).replace(/^0/, '')}`, ht: sv('home') == null ? '–' : `${(sv('home') / 100).toFixed(3).replace(/^0/, '')}` }),
  ].join('');
  // by period
  const pers = [...new Set(shots.map((x) => x.per))].sort((a, b) => a - b);
  const per = pers.map((p) => {
    const f = (s) => shots.filter((x) => x.s === s && x.per === p).length;
    return cmp(pLong(p), f('away'), f('home'), { tip: 'Shot attempts in this period' });
  }).join('');
  return card('Shot quality & volume', t + shead() + rows + sub('Shot attempts by period') + per);
}

function nhlSpecial() {
  const plays = (S.d.plays || []).filter((p) => p.type?.abbreviation === 'goal' && perLen(p.period?.number || 1));
  const A = teamStats('away'), H = teamStats('home');
  const g = (s, re) => plays.filter((p) => sideOf(p.team?.id) === s && re.test(p.strength?.text || p.strength?.abbreviation || '')).length;
  const ppg = (T) => num(T.powerPlayGoals), ppo = (T) => num(T.powerPlayOpportunities);
  const rows = [
    cmp('Even-strength goals', g('away', /even/i), g('home', /even/i)),
    cmp('Power-play goals', g('away', /power/i), g('home', /power/i)),
    cmp('Shorthanded goals', g('away', /short/i), g('home', /short/i)),
    ppo(A) != null ? cmp('Power play', ppo(A) ? ppg(A) / ppo(A) * 100 : 0, ppo(H) ? ppg(H) / ppo(H) * 100 : 0, { at: `${ppg(A)}/${ppo(A)}`, ht: `${ppg(H)}/${ppo(H)}`, nobar: true }) : '',
    cmp('Penalty minutes', num(A.penaltyMinutes), num(H.penaltyMinutes), { lowGood: true }),
    cmp('Faceoffs won', num(A.faceoffsWon), num(H.faceoffsWon)),
    cmp('Takeaways', num(A.takeaways), num(H.takeaways)),
    cmp('Giveaways', num(A.giveaways), num(H.giveaways), { lowGood: true }),
  ].join('');
  return card('Special teams & puck battles', shead() + rows);
}

function nhlPlayers() {
  const items = [], goalies = [];
  for (const side of ['away', 'home']) {
    const groups = boxGroups(side);
    const seen = new Set();
    for (const grp of groups) {
      const nm = (grp.name || '').toLowerCase();
      for (const r of groupRows(grp)) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        const s = r.s;
        if (nm.includes('goal') || s.SV != null) {
          const sa = num(s.SA), sv = num(s.SV);
          if (sa) goalies.push({ side, name: r.name, sa, sv, ga: num(s.GA), toi: s.TOI });
          continue;
        }
        const G = num(s.G) || 0, A = num(s.A) || 0, SOG = num(s.SOG) || 0, BS = num(s.BS) || 0, FW = num(s.FW) || 0, FL = num(s.FL) || 0, PN = num(s.PN) || 0;
        const gs = 0.75 * G + 0.625 * A + 0.075 * SOG + 0.05 * BS + 0.01 * (FW - FL) - 0.15 * PN;
        items.push({ side, name: r.name, val: gs, label: G + A ? `${G}G ${A}A` : `${SOG} SOG`, tip: `${r.name}: ${G} G, ${A} A, ${SOG} SOG, ${num(s.HT) || 0} hits, ${BS} blocks\nTOI ${s.TOI || '–'}${s['+/-'] != null ? ` · ${s['+/-']} +/-` : ''}${FW + FL ? ` · FO ${FW}-${FL}` : ''}` });
      }
    }
  }
  if (!items.length) return '';
  const top = items.sort((a, b) => b.val - a.val).slice(0, 8);
  let gl = '';
  if (goalies.length) {
    gl = sub('Goaltending') + `<div class="hbars">${goalies.map((x) => `<div class="hb" data-tip="${esc(`${x.name}: ${x.sv} saves on ${x.sa} shots, ${x.ga ?? 0} GA, ${x.toi || ''} TOI`)}"><span class="hbn">${badge(x.side)}<span>${esc(x.name)}</span></span><span class="hbt"><i style="width:${(x.sv / x.sa * 100).toFixed(1)}%;background:${colOf(x.side)}"></i></span><b>${(x.sv / x.sa).toFixed(3).replace(/^0/, '')}</b></div>`).join('')}</div>`;
  }
  return card('Top performers', hbars(top, Math.max(top[0].val, 0.5)) + gl, 'Skaters ranked by a simplified Game Score (goals, assists, shots, blocks, faceoffs, penalties). Bar for goalies is save percentage.');
}

// =====================================================================
// FOOTBALL
// =====================================================================
function football() {
  return [
    () => { const se = clockSeries(); return flowCard(se, clockSpan(se)); },
    lineCard,
    () => periodBars(),
    driveSummary,
    driveChart,
    playEfficiency,
    yardsByQuarter,
    wpSwings,
  ];
}

function allDrives() {
  const dr = S.d.drives || {};
  const list = [...(dr.previous || [])];
  if (dr.current && !list.some((d) => d.id === dr.current.id)) list.push(dr.current);
  return list;
}

function driveInfo(d) {
  const s = sideOf(d.team?.id);
  if (!s) return null;
  const off = String(d.team.id);
  const plays = d.plays || [];
  const pos = (yte) => (yte == null ? null : 100 - yte);
  // special-teams plays report field position from a different perspective, so skip them
  const ST = /kickoff|punt|field goal|extra point|timeout|end (of )?(period|half|game|quarter)|two-minute/i;
  const mine = (x) => !x?.team?.id || String(x.team.id) === off;
  const usable = plays.filter((p) => !ST.test(p.type?.text || ''));
  const first = usable.find((p) => p.start?.yardsToEndzone != null && mine(p.start));
  let start = pos(first?.start?.yardsToEndzone);
  if (start == null) return null;
  let reach = start;
  for (const p of usable) {
    if (p.start?.yardsToEndzone != null && mine(p.start)) reach = Math.max(reach, pos(p.start.yardsToEndzone));
    if (p.end?.yardsToEndzone != null && mine(p.end) && !p.isTurnover) reach = Math.max(reach, pos(p.end.yardsToEndzone));
  }
  const res = `${d.displayResult || d.result || ''}`;
  let cat = 'Other';
  if (/touchdown|^td$/i.test(res)) cat = 'Touchdown';
  else if (/missed|blocked/i.test(res) && /fg|field goal/i.test(res)) cat = 'Missed FG';
  else if (/field goal|^fg$/i.test(res)) cat = 'Field goal';
  else if (/punt/i.test(res)) cat = 'Punt';
  else if (/fumble|interception|^int/i.test(res)) cat = 'Turnover';
  else if (/downs/i.test(res)) cat = 'Downs';
  else if (/half|game|end/i.test(res)) cat = 'End of half';
  else if (/safety/i.test(res)) cat = 'Safety';
  if (cat === 'Touchdown') reach = 100;
  return {
    d, side: s, start, reach, res, cat,
    plays: num(d.offensivePlays) ?? 0, yards: num(d.yards) ?? 0, time: secs(d.timeElapsed?.displayValue),
    per: d.start?.period?.number || plays[0]?.period?.number || 0, clock: d.start?.clock?.displayValue || '',
    score: !!d.isScore,
  };
}

const yardText = (y) => (y == null ? '–' : y === 50 ? '50' : y < 50 ? `Own ${Math.round(y)}` : `Opp ${Math.round(100 - y)}`);

function driveSummary() {
  const D = allDrives().map(driveInfo).filter(Boolean);
  if (D.length < 2) return '';
  const of = (s) => D.filter((x) => x.side === s);
  const avg = (arr, f) => (arr.length ? arr.reduce((t, x) => t + f(x), 0) / arr.length : null);
  const A = of('away'), H = of('home');
  const pts = (s) => num(S.g[s].score) || 0;
  const cnt = (arr, f) => arr.filter(f).length;
  const rz = (arr) => arr.filter((x) => x.reach >= 80);
  const rzTD = (arr) => rz(arr).filter((x) => x.cat === 'Touchdown').length;
  const rows = [
    cmp('Drives', A.length, H.length, { neutral: true }),
    cmp('Points per drive', A.length ? pts('away') / A.length : null, H.length ? pts('home') / H.length : null, { fmt: (x) => x.toFixed(2) }),
    cmp('Avg. starting spot', avg(A, (x) => x.start), avg(H, (x) => x.start), { at: yardText(avg(A, (x) => x.start)), ht: yardText(avg(H, (x) => x.start)), wide: true, tip: 'Average field position at the start of each drive' }),
    cmp('Yards per drive', avg(A, (x) => x.yards), avg(H, (x) => x.yards)),
    cmp('Plays per drive', avg(A, (x) => x.plays), avg(H, (x) => x.plays), { neutral: true }),
    cmp('Time per drive', avg(A, (x) => x.time), avg(H, (x) => x.time), { at: mmss(avg(A, (x) => x.time) || 0), ht: mmss(avg(H, (x) => x.time) || 0), neutral: true }),
    cmp('Scoring drives', cnt(A, (x) => x.score), cnt(H, (x) => x.score), { at: `${cnt(A, (x) => x.score)} · ${pct(cnt(A, (x) => x.score), A.length)}`, ht: `${cnt(H, (x) => x.score)} · ${pct(cnt(H, (x) => x.score), H.length)}`, wide: true }),
    cmp('Red zone TDs', rz(A).length ? rzTD(A) / rz(A).length : null, rz(H).length ? rzTD(H) / rz(H).length : null, { at: `${rzTD(A)}/${rz(A).length}`, ht: `${rzTD(H)}/${rz(H).length}`, nobar: true, tip: 'Touchdowns on drives that reached the opponent\'s 20' }),
    cmp('Three-and-outs', cnt(A, (x) => x.cat === 'Punt' && x.plays <= 3), cnt(H, (x) => x.cat === 'Punt' && x.plays <= 3), { lowGood: true }),
    cmp('Turnovers on drives', cnt(A, (x) => x.cat === 'Turnover' || x.cat === 'Downs'), cnt(H, (x) => x.cat === 'Turnover' || x.cat === 'Downs'), { lowGood: true, tip: 'Fumbles, interceptions and turnovers on downs' }),
  ].join('');
  // outcome mix
  const cats = ['Touchdown', 'Field goal', 'Punt', 'Turnover', 'Downs', 'Missed FG', 'End of half'];
  const mix = cats.map((c) => {
    const a = cnt(A, (x) => x.cat === c), h = cnt(H, (x) => x.cat === c);
    return a + h ? cmp(c, a, h, { neutral: true }) : '';
  }).join('');
  return card('Drive breakdown', shead() + rows + sub('How drives ended') + mix);
}

function driveChart() {
  const D = allDrives().map(driveInfo).filter(Boolean);
  if (D.length < 2) return '';
  const rows = D.map((x) => {
    const lo = Math.min(x.start, x.reach), hi = Math.max(x.start, x.reach);
    const col = colOf(x.side);
    const tip = `${ab(x.side)} · ${pLong(x.per)} ${x.clock}\n${x.res || '—'} · ${x.d.description || `${x.plays} plays, ${x.yards} yds`}\nStarted ${yardText(x.start)}, reached ${x.cat === 'Touchdown' ? 'the end zone' : yardText(x.reach)}`;
    return `<div class="dr${x.score ? ' score' : ''}" data-tip="${esc(tip)}">${badge(x.side)}<span class="dtrack"><i style="left:${lo}%;width:${Math.max(1.2, hi - lo)}%;background:${col}"></i><b style="left:${x.start}%;border-color:${col}"></b></span><span class="res">${esc(x.res || '—')}</span></div>`;
  }).join('');
  const axis = '<div class="dr axis"><span></span><span class="dax"><span>Own goal</span><span>50</span><span>Opp goal</span></span><span></span></div>';
  return card('Drive chart', `<div class="dchart">${axis}${rows}</div>`, 'Each bar runs from where the drive started (dot) to the farthest point it reached, always moving left to right. The faint mark is the opponent\'s 20.');
}

function scrimPlays() {
  const out = [];
  for (const d of allDrives()) {
    const s = sideOf(d.team?.id);
    if (!s) continue;
    for (const p of d.plays || []) {
      const tt = (p.type?.text || '').toLowerCase();
      if (!p.start?.down || /two-point|conversion|kneel|spike/.test(tt)) continue;
      let k = null;
      if (/sack|pass|interception/.test(tt)) k = 'pass';
      else if (/rush/.test(tt)) k = 'rush';
      if (!k) continue;
      if (p.isPenalty && /no play/i.test(p.text || '')) continue;
      const y = num(p.statYardage) ?? 0;
      const dist = num(p.start.distance) || 10;
      const down = num(p.start.down);
      const td = /touchdown/.test(tt);
      const to = !!p.isTurnover || /interception|fumble/.test(tt);
      const need = down === 1 ? 0.4 * dist : down === 2 ? 0.6 * dist : dist;
      const success = !to && (td || y >= need);
      out.push({ s, k, y, down, dist, success, td, to, per: p.period?.number || 0, sack: /sack/.test(tt), explosive: (k === 'pass' && y >= 20) || (k === 'rush' && y >= 10) });
    }
  }
  return out;
}

function playEfficiency() {
  const P = scrimPlays();
  if (P.length < 10) return '';
  const of = (s, f = () => true) => P.filter((x) => x.s === s && f(x));
  const rate = (arr) => (arr.length ? arr.filter((x) => x.success).length / arr.length * 100 : null);
  const ypp = (arr) => (arr.length ? arr.reduce((t, x) => t + x.y, 0) / arr.length : null);
  const pc = (v) => (v == null ? '–' : `${v.toFixed(0)}%`);
  const sr = (f) => { const a = rate(of('away', f)), h = rate(of('home', f)); return [a, h, { at: pc(a), ht: pc(h) }]; };
  const t = tiles([
    [`${badge('away')}${pc(rate(of('away')))}`, 'Success rate'],
    [`${badge('home')}${pc(rate(of('home')))}`, 'Success rate'],
  ]);
  const rush = (x) => x.k === 'rush', pass = (x) => x.k === 'pass';
  const rows = [
    cmp('Plays (run / pass)', of('away').length, of('home').length, { neutral: true, nobar: true, at: `${of('away', rush).length} / ${of('away', pass).length}`, ht: `${of('home', rush).length} / ${of('home', pass).length}`, wide: true }),
    cmp('Pass rate', of('away', pass).length / (of('away').length || 1) * 100, of('home', pass).length / (of('home').length || 1) * 100, { neutral: true, at: pct(of('away', pass).length, of('away').length), ht: pct(of('home', pass).length, of('home').length) }),
    cmp('Yards per rush', ypp(of('away', rush)), ypp(of('home', rush))),
    cmp('Yards per dropback', ypp(of('away', pass)), ypp(of('home', pass)), { tip: 'Pass plays including sacks' }),
    cmp('Rush success', ...sr(rush)),
    cmp('Pass success', ...sr(pass)),
    cmp('1st down success', ...sr((x) => x.down === 1)),
    cmp('2nd down success', ...sr((x) => x.down === 2)),
    cmp('3rd/4th down success', ...sr((x) => x.down >= 3), ),
    cmp('Explosive plays', of('away', (x) => x.explosive).length, of('home', (x) => x.explosive).length, { tip: 'Passes of 20+ yards and runs of 10+' }),
    cmp('Stuffed runs', of('away', (x) => rush(x) && x.y <= 0).length, of('home', (x) => rush(x) && x.y <= 0).length, { lowGood: true, tip: 'Runs for no gain or a loss' }),
    cmp('Sacks taken', of('away', (x) => x.sack).length, of('home', (x) => x.sack).length, { lowGood: true }),
  ].join('');
  return card('Play-by-play efficiency', t + shead() + rows, 'A play is a success if it gains 40% of the needed yards on 1st down, 60% on 2nd, or converts on 3rd/4th. Penalties and special teams are left out.');
}

function yardsByQuarter() {
  const P = scrimPlays();
  if (P.length < 10) return '';
  const pers = [...new Set(P.map((x) => x.per))].filter(Boolean).sort((a, b) => a - b);
  const cats = pers.map((p) => {
    const y = (s) => Math.round(P.filter((x) => x.s === s && x.per === p).reduce((t, x) => t + x.y, 0));
    const a = y('away'), h = y('home');
    return { label: pShort(p), a: Math.max(0, a), h: Math.max(0, h), tipA: `${ab('away')} · ${pLong(p)}: ${a} yds`, tipH: `${ab('home')} · ${pLong(p)}: ${h} yds` };
  });
  return card('Offensive yards by quarter', legendTeams() + groupedBars(cats), 'Yards from scrimmage plays (runs, passes, sacks).');
}

// =====================================================================
// BASEBALL
// =====================================================================
function baseball() {
  return [
    mlbFlow,
    lineCard,
    () => periodBars('Runs by inning'),
    sprayChart,
    mlbBatting,
    mlbPitching,
    wpSwings,
  ];
}

function mlbFlow() {
  const la = S.g.rawAway?.linescores || [], lh = S.g.rawHome?.linescores || [];
  const n = Math.max(la.length, lh.length);
  if (!n) return '';
  const v = (arr, i) => num(arr[i]?.value ?? arr[i]?.displayValue);
  const se = [{ t: 0, a: 0, h: 0 }];
  let a = 0, h = 0;
  let tNow = 0;
  for (let i = 0; i < n; i++) {
    const ra = v(la, i);
    if (ra != null) { a += ra; se.push({ t: 2 * i + 1, a, h, label: `Top ${ordinal(i + 1)}` }); tNow = 2 * i + 1; }
    const rh = v(lh, i);
    if (rh != null) { h += rh; se.push({ t: 2 * i + 2, a, h, label: `Bottom ${ordinal(i + 1)}` }); tNow = 2 * i + 2; }
  }
  // steps happen at the END of each half-inning; shift to the start so the band covers the half where runs scored
  const se2 = [se[0]];
  for (let i = 1; i < se.length; i++) if (se[i].a !== se2[se2.length - 1].a || se[i].h !== se2[se2.length - 1].h) se2.push({ ...se[i], t: se[i].t - 1 });
  if (S.g.state === 'post') tNow = Math.max(tNow, 2 * n);
  const tAxis = Math.max(18, 2 * n, tNow);
  const marks = Array.from({ length: tAxis / 2 }, (_, i) => ({ t0: 2 * i, t1: 2 * i + 2, label: String(i + 1) }));
  const L = leadStats(se2, tNow);
  // comeback size: biggest deficit the winner overcame
  let comeback = null;
  if (S.g.state === 'post') {
    const w = a > h ? 'away' : h > a ? 'home' : null;
    if (w) { const worst = Math.max(...se2.map((x) => (w === 'home' ? x.a - x.h : x.h - x.a))); if (worst > 0) comeback = [`${badge(w)}${worst}`, 'Comeback', 'run deficit overcome']; }
  }
  const t = tiles([
    [L.changes, 'Lead changes'], [L.ties, 'Times tied'],
    L.big.away ? [`${badge('away')}+${L.big.away}`, 'Largest lead'] : null,
    L.big.home ? [`${badge('home')}+${L.big.home}`, 'Largest lead'] : null,
    comeback,
  ]);
  return card('Game flow', t + marginChart(se2, tNow, tAxis, marks), `Score margin by half-inning. ${ab('away')} led for ${L.time.away / 2} innings, ${ab('home')} for ${L.time.home / 2}.`);
}

const HITS = { single: '1B', double: '2B', triple: '3B', 'home-run': 'HR' };
const batSide = (p) => (/bot/i.test(p.period?.type || '') ? 'home' : 'away');

// one entry per ball put in play: location comes from the in-play pitch,
// the outcome and description from that at-bat's play-result
function battedBalls() {
  const byAb = new Map();
  for (const p of S.d.plays || []) {
    if (!p.atBatId) continue;
    const e = byAb.get(p.atBatId) || {};
    const t = (p.type?.type || '').toLowerCase();
    if (p.hitCoordinate && /^Pitch \d+/i.test(p.text || '') && !/^(ball|strike|foul-ball|foul-tip|intent|pitchout|hit-by-pitch)/.test(t)) e.pitch = p;
    if (t === 'play-result') {
      const alt = p.alternativeType?.type || '';
      if (!/lineup|wild|passed|stolen|caught|pickoff|balk|indifference|^ball|^strike|walk|hit-by-pitch/.test(alt)) e.res = p;
    }
    byAb.set(p.atBatId, e);
  }
  const out = [];
  for (const { pitch, res } of byAb.values()) {
    if (!pitch) continue;
    const p = res || pitch;
    const t = res?.alternativeType?.type || pitch.type?.type || '';
    const x = num(pitch.hitCoordinate.x), y = num(pitch.hitCoordinate.y);
    if (x == null || y == null) continue;
    out.push({ s: batSide(p), x, y, traj: pitch.trajectory || res?.trajectory || '', hit: HITS[t] || null, text: res?.text || pitch.text || '', inn: p.period?.number, half: p.period?.type || '' });
  }
  return out;
}

function sprayChart() {
  const B = battedBalls();
  if (B.length < 5) return '';
  const [s, seg] = teamSeg('spray', 'away');
  const col = colOf(s);
  const mine = B.filter((b) => b.s === s);
  const hx = 125, hy = 205;
  const lf = [hx - 97, hy - 97], rf = [hx + 97, hy - 97]; // ~330 ft foul poles
  const field = `<g class="court">
    <path d="M${hx},${hy}L${lf[0]},${lf[1]}Q${hx},${hy - 237} ${rf[0]},${rf[1]}Z" class="grass"/>
    <path d="M${hx},${hy}L${hx - 26.5},${hy - 26.5}L${hx},${hy - 53}L${hx + 26.5},${hy - 26.5}Z"/>
    <path d="M${hx - 40},${hy - 40}Q${hx},${hy - 82} ${hx + 40},${hy - 40}"/>
  </g>`;
  const dots = mine.map((b) => {
    const tip = `${b.text}\n${b.half} ${ordinal(b.inn)}`;
    if (b.hit === 'HR') return `<circle class="dotm" cx="${b.x}" cy="${b.y}" r="4.2" fill="${col}" stroke="var(--text)" stroke-width="1" data-tip="${esc(tip)}"/>`;
    if (b.hit) return `<circle class="dotm" cx="${b.x}" cy="${b.y}" r="3.2" fill="${col}" stroke="var(--row)" stroke-width="1" data-tip="${esc(tip)}"/>`;
    return `<circle class="dotm" cx="${b.x}" cy="${b.y}" r="2.8" fill="none" stroke="${col}" stroke-width="1.2" data-tip="${esc(tip)}"/>`;
  }).join('');
  const hits = mine.filter((b) => b.hit).length;
  const leg = `<div class="aleg"><span><i class="mk big" style="background:${col};box-shadow:0 0 0 1.5px var(--text)"></i>Home run</span><span><i class="mk" style="background:${col}"></i>Hit</span><span><i class="mk ring" style="--c:${col}"></i>Out</span><span>${hits} hits on ${mine.length} balls in play</span></div>`;
  return card('Spray chart', seg + leg + `<div class="court-wrap"><svg class="asvg shots" viewBox="15 25 220 190" role="img" aria-label="Spray chart">${field}${dots}</svg></div>`, 'Where each ball in play landed or was fielded. Field outline is approximate.');
}

function pitchEvents() {
  const out = [];
  for (const p of S.d.plays || []) {
    if (!/^Pitch \d+\s*:/i.test(p.text || '') && !p.pitchType) continue;
    const t = (p.type?.type || '').toLowerCase();
    let c;
    if (/^(ball|intent|pitchout|hit-by-pitch|automatic-ball)/.test(t)) c = 'ball';
    else if (/^strike-looking|^called/.test(t)) c = 'called';
    else if (/^strike-swinging|^swinging/.test(t)) c = 'whiff';
    else if (/^foul/.test(t) && t !== 'foul-out') c = 'foul';
    else if (/^strike/.test(t)) c = 'called';
    else c = 'inplay';
    const pid = (p.participants || []).find((x) => x.type === 'pitcher')?.athlete?.id;
    const bat = batSide(p);
    out.push({ c, bat, pit: other(bat), pid: pid ? String(pid) : '', type: p.pitchType?.text || '', abbr: p.pitchType?.abbreviation || '', mph: num(p.pitchVelocity), first: num(p.atBatPitchNumber) === 1 || (num(p.pitchCount?.balls) === 0 && num(p.pitchCount?.strikes) === 0), ab: p.atBatId });
  }
  return out;
}

function mlbBatting() {
  const B = battedBalls();
  const P = pitchEvents();
  const A = teamStats('away'), H = teamStats('home');
  const of = (arr, s) => arr.filter((x) => x.s === s || x.bat === s);
  const hitsBy = (s, k) => B.filter((b) => b.s === s && b.hit === k).length;
  const traj = (s, re) => { const l = B.filter((b) => b.s === s); return l.length ? l.filter((b) => re.test(b.traj)).length / l.length * 100 : null; };
  const pc = (v) => (v == null ? '–' : `${v.toFixed(0)}%`);
  const tr = (label, re, tip) => { const a = traj('away', re), h = traj('home', re); return cmp(label, a, h, { at: pc(a), ht: pc(h), neutral: true, tip }); };
  const pa = (s) => new Set(of(P, s).map((x) => x.ab).filter(Boolean)).size;
  const ppa = (s) => (pa(s) ? of(P, s).length / pa(s) : null);
  const swings = (arr) => arr.filter((x) => x.c === 'whiff' || x.c === 'foul' || x.c === 'inplay');
  const whiff = (s) => { const sw = swings(of(P, s)); return sw.length ? sw.filter((x) => x.c === 'whiff').length / sw.length * 100 : null; };
  const babip = (s) => { const l = B.filter((b) => b.s === s && b.hit !== 'HR'); return l.length ? l.filter((b) => b.hit).length / l.length : null; };
  const rows = [
    cmp('Plate appearances', pa('away') || null, pa('home') || null, { neutral: true }),
    cmp('Pitches per PA', ppa('away'), ppa('home'), { tip: 'How deep hitters worked counts' }),
    cmp('Whiff rate', whiff('away'), whiff('home'), { at: pc(whiff('away')), ht: pc(whiff('home')), lowGood: true, tip: 'Swings that missed' }),
    cmp('Singles', hitsBy('away', '1B'), hitsBy('home', '1B')),
    cmp('Doubles', hitsBy('away', '2B'), hitsBy('home', '2B')),
    cmp('Triples', hitsBy('away', '3B'), hitsBy('home', '3B')),
    cmp('Home runs', hitsBy('away', 'HR'), hitsBy('home', 'HR')),
    cmp('Walks', num(A['batting.walks']), num(H['batting.walks'])),
    cmp('Strikeouts', num(A['batting.strikeouts']), num(H['batting.strikeouts']), { lowGood: true }),
    cmp('Left on base', num(A['batting.runnersLeftOnBase']), num(H['batting.runnersLeftOnBase']), { lowGood: true }),
    cmp('BABIP', babip('away'), babip('home'), { fmt: (x) => x.toFixed(3).replace(/^0/, ''), nobar: true, tip: 'Batting average on balls in play (not counting home runs)' }),
  ].join('');
  const bb = B.length ? sub('Batted-ball profile') + shead() + [
    tr('Ground balls', /^G/i), tr('Line drives', /^L/i, 'Line drives turn into hits most often'), tr('Fly balls', /^F/i), tr('Pop-ups', /^P/i),
  ].join('') : '';
  return card('At the plate', shead() + rows + bb);
}

function mlbPitching() {
  const P = pitchEvents();
  if (P.length < 20) return '';
  const [s, seg] = teamSeg('pitch', S.opt.spray || 'away');
  const names = new Map();
  for (const side of ['away', 'home']) for (const grp of boxGroups(side)) for (const r of groupRows(grp)) if (r.id) names.set(r.id, r.name);
  for (const r of S.d.rosters || []) for (const a of r.roster || []) { const id = String(a.athlete?.id || ''); if (id && !names.has(id)) names.set(id, a.athlete?.shortName || a.athlete?.displayName || ''); }
  const mine = P.filter((x) => x.pit === s);
  const order = [...new Set(mine.map((x) => x.pid))];
  const pc = (a, b) => (b ? `${Math.round(a / b * 100)}%` : '–');
  const rows = order.map((id) => {
    const L = mine.filter((x) => x.pid === id);
    if (!L.length) return '';
    const n = L.length;
    const strikes = L.filter((x) => x.c !== 'ball').length;
    const csw = L.filter((x) => x.c === 'called' || x.c === 'whiff').length;
    const sw = L.filter((x) => x.c === 'whiff' || x.c === 'foul' || x.c === 'inplay');
    const wh = sw.filter((x) => x.c === 'whiff').length;
    const firsts = L.filter((x) => x.first);
    const fps = firsts.filter((x) => x.c !== 'ball').length;
    // arsenal
    const types = new Map();
    for (const x of L) if (x.type) { const t = types.get(x.type) || { n: 0, v: [], wh: 0, sw: 0 }; t.n++; if (x.mph) t.v.push(x.mph); if (['whiff', 'foul', 'inplay'].includes(x.c)) t.sw++; if (x.c === 'whiff') t.wh++; types.set(x.type, t); }
    const ars = [...types.entries()].sort((a, b) => b[1].n - a[1].n).map(([name, t]) => {
      const v = t.v.length ? (t.v.reduce((q, z) => q + z, 0) / t.v.length).toFixed(1) : null;
      const mx = t.v.length ? Math.max(...t.v) : null;
      return `<span data-tip="${esc(`${name}: ${t.n} pitches${v ? `, avg ${v} mph, top ${mx}` : ''}\nWhiffs ${t.wh} on ${t.sw} swings`)}">${esc(name)} <b>${Math.round(t.n / n * 100)}%</b>${v ? ` <small>${v}</small>` : ''}</span>`;
    }).join('');
    const name = names.get(id) || 'Pitcher';
    return `<div class="pitcher"><div class="phd"><b>${esc(name)}</b><span>${n} pitches</span></div>
      <div class="pnums"><span data-tip="Pitches that were not balls"><b>${pc(strikes, n)}</b>Strike</span><span data-tip="Called strikes + whiffs, per pitch"><b>${pc(csw, n)}</b>CSW</span><span data-tip="Swings that missed"><b>${pc(wh, sw.length)}</b>Whiff</span><span data-tip="Share of batters who got a strike on the first pitch"><b>${pc(fps, firsts.length)}</b>1st-pitch str.</span></div>
      ${ars ? `<div class="ptchips">${ars}</div>` : ''}</div>`;
  }).join('');
  return card('Pitching', seg + rows, 'Pitch mix shows each pitch\'s share and average velocity (mph). Tap a pitch type for whiffs.');
}
