/* Pistons Stats (Dec 22, 2026): "How good are we?" and "Why we win and lose".
   Ratings and records: ../data/league.js (scheduled task, twice a week).
   Team box scores: data/games.js is a saved starting point. The page asks ESPN which games have finished since,
   fetches only those, and keeps them in localStorage. If ESPN is unreachable the saved games still draw.
   To refresh the saved file, run copy(PistonsStats.exportGames()) in the browser console on this page. */
window.PistonsStats = (function(){
"use strict";
const LG = window.PISTONS_LEAGUE || {}, SAVED = (window.PISTONS_STATS_GAMES && window.PISTONS_STATS_GAMES.games) || [];
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/";
const SEASON = LG.season || "2026-27", ESPN_YEAR = Number(SEASON.slice(0, 4)) + 1;   // ESPN calls 2026-27 "2027"
const CACHE_KEY = "pistons-stats-games-" + SEASON, RECHECK = 10 * 60e3;
const STAR = "Cade Cunningham";
const ESPN_AB = { GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS" };
const DET = "var(--s-det)", OPP = "var(--s-opp)";
const WINDOW = 10;                                  // games in the trend line

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isNum = v => typeof v === "number" && isFinite(v);
const sum = a => a.reduce((x, y) => x + y, 0), mean = a => a.length ? sum(a) / a.length : null;
const signed = (v, d) => { const r = Number(v.toFixed(d)); return (r > 0 ? "+" : r < 0 ? "–" : "") + Math.abs(r).toFixed(d); };
const pct = v => (v * 100).toFixed(1) + "%";
const ordinal = n => n + (n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
const shortDate = d => { const [y, m, dd] = d.split("-").map(Number); return new Date(y, m - 1, dd).toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
const teamName = ab => (LG.teams && LG.teams[ab] && LG.teams[ab].name) || ab;
const vsAt = g => (g.site === "home" ? "vs " : g.site === "away" ? "@ " : "vs ") + g.opp;
const record = list => { const w = list.filter(g => g.margin > 0).length; return `${w}–${list.length - w}`; };

/* ---------- games: one compact row each ----------
   [espnId, date (ET), site, opponent, periods, star played, DET box, opponent box]
   box = [pts, fgm, fga, tpm, ftm, fta, orb, drb, total turnovers] */
const BOX = ["pts", "fgm", "fga", "tpm", "ftm", "fta", "orb", "drb", "tov"];
const okRow = r => Array.isArray(r) && r.length === 8 && [r[6], r[7]].every(b => Array.isArray(b) && b.length === BOX.length && b.every(isNum) && b[2] > 0);
const boxOf = a => Object.fromEntries(BOX.map((k, i) => [k, a[i]]));

const cache = {
  read(){ try { const v = JSON.parse(localStorage.getItem(CACHE_KEY)); return Array.isArray(v) ? v.filter(okRow) : []; } catch(e) { return []; } },
  write(rows){ try { localStorage.setItem(CACHE_KEY, JSON.stringify(rows)); } catch(e) {} }
};
const ROWS = new Map();
SAVED.concat(cache.read()).filter(okRow).forEach(r => ROWS.set(r[0], r));

async function getJson(url){
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const etDay = iso => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

function parseGame(id, j){
  const c = j.header.competitions[0], me = c.competitors.find(t => t.team.abbreviation === "DET"), them = c.competitors.find(t => t !== me);
  const box = t => {
    const st = {}; j.boxscore.teams.find(x => x.team.id === t.team.id).statistics.forEach(s => { st[s.name] = s.displayValue; });
    const pair = k => String(st[k]).split("-").map(Number);
    const fg = pair("fieldGoalsMade-fieldGoalsAttempted"), tp = pair("threePointFieldGoalsMade-threePointFieldGoalsAttempted"), ft = pair("freeThrowsMade-freeThrowsAttempted");
    return [Number(t.score), fg[0], fg[1], tp[0], ft[0], ft[1], Number(st.offensiveRebounds), Number(st.defensiveRebounds), Number(st.totalTurnovers)];
  };
  const mine = (j.boxscore.players || []).find(t => t.team.id === me.team.id);
  const played = mine ? mine.statistics[0].athletes.some(a => a.athlete.displayName === STAR && a.stats && a.stats.length && Number(a.stats[0]) > 0) : true;
  const ab = them.team.abbreviation, periods = Math.max(4, (me.linescores || []).length);
  return [id, etDay(c.date), c.neutralSite ? "neutral" : me.homeAway, ESPN_AB[ab] || ab, periods, played ? 1 : 0, box(me), box(them)];
}

/* ---------- the math ----------
   Four factors as points: each team's scoring rate is rebuilt from its shooting, turnovers, offensive rebounds and
   free throws, then one factor at a time is swapped between the teams and averaged over every order (Shapley values,
   Poropudas & Halme, arXiv 2305.13032). The four parts plus "other" add up to the real margin, overtime included. */
const factorPoints = (() => {
  const rates = (a, b) => ({ efg: (a.fgm + 0.5 * a.tpm) / a.fga, fg: a.fgm / a.fga, tov: a.tov / (a.fga + 0.44 * a.fta + a.tov),
    orb: a.orb / (a.orb + b.drb), ftr: a.ftm / a.fga, fta: a.fta / a.fga });
  const poss = (a, b) => a.fga + 0.4 * a.fta - 1.07 * (a.orb / (a.orb + b.drb)) * (a.fga - a.fgm) + a.tov;
  const ppp = r => (1 - r.tov) * (2 * r.efg + r.ftr) / (1 + 0.44 * r.fta - (1 - r.tov) * r.orb * (1 - r.fg));
  const GROUPS = [["efg", "fg"], ["tov"], ["orb"], ["ftr", "fta"]], W = [1/4, 1/12, 1/12, 1/4];
  return (det, opp) => {
    const D = rates(det, opp), O = rates(opp, det), n = (poss(det, opp) + poss(opp, det)) / 2;
    const val = mask => { const r = {}; GROUPS.forEach((g, i) => g.forEach(k => { r[k] = (mask >> i & 1 ? D : O)[k]; })); return ppp(r); };
    const pts = GROUPS.map((_, i) => { let s = 0;
      for (let m = 0; m < 16; m++) if (!(m >> i & 1)) s += W[[0, 1, 2, 3].filter(j => m >> j & 1).length] * (val(m | 1 << i) - val(m));
      return s * n; });
    return { pts, D, O };
  };
})();
/* won(D, O): did Detroit have the better plain rate? Records use this because readers can check it. */
const FACTORS = [
  { name: "Shooting", col: "Shoot", key: "efg", won: (d, o) => d - o, rule: "Shooting decides it", when: "out-shoots its opponent", unit: "effective FG%", fmt: pct },
  { name: "Turnovers", col: "Turn­overs", key: "tov", won: (d, o) => o - d, rule: "Turnovers decide it", when: "takes better care of the ball", unit: "turnover rate", fmt: pct },
  { name: "Offensive rebounds", col: "Off. reb.", key: "orb", won: (d, o) => d - o, rule: "Offensive rebounds decide it", when: "wins the offensive glass", unit: "of misses rebounded", fmt: pct },
  { name: "Free throws", col: "Free throws", key: "ftr", won: (d, o) => d - o, rule: "Free throws decide it", when: "wins the free-throw battle", unit: "free throws made per 100 shots", fmt: v => (v * 100).toFixed(1) }
];

function buildGames(){
  return [...ROWS.values()].map(r => {
    const det = boxOf(r[6]), opp = boxOf(r[7]), margin = det.pts - opp.pts, f = factorPoints(det, opp);
    const g = { id: r[0], date: r[1], site: r[2], opp: r[3], periods: r[4], star: !!r[5], det, box2: opp, margin, pts: f.pts, D: f.D, O: f.O };
    const rt = LG.ratings && LG.ratings[g.opp], hca = LG.method && isNum(LG.method.hca) ? LG.method.hca : 2;
    g.adj = rt && isNum(rt.r) ? margin + rt.r + (g.site === "home" ? -hca : g.site === "away" ? hca : 0) : null;
    return g;
  }).sort((a, b) => a.date.localeCompare(b.date));
}
function factorSummary(games){
  const W = games.filter(g => g.margin > 0), L = games.filter(g => g.margin < 0);
  return FACTORS.map((f, i) => {
    const w = W.map(g => g.pts[i]), l = L.map(g => g.pts[i]), mw = mean(w), ml = mean(l);
    const va = a => { const m = mean(a); return a.length > 1 ? sum(a.map(v => (v - m) ** 2)) / (a.length - 1) : 0; };
    const won = games.filter(g => f.won(g.D[f.key], g.O[f.key]) > 0), lost = games.filter(g => f.won(g.D[f.key], g.O[f.key]) < 0);
    const se = w.length && l.length ? Math.sqrt(va(w) / w.length + va(l) / l.length) : null;
    return { f, i, avg: mean(games.map(g => g.pts[i])), mw, ml, won, lost, gap: mw !== null && ml !== null ? mw - ml : null,
      half: se === null ? null : se * (1.96 + 2.5 / Math.max(1, games.length - 2)) };
  });
}
/* the one-line answer: only the factor with the biggest gap, only with enough games, only if the gap is clear of luck */
function headline(S, games){
  const w = games.filter(g => g.margin > 0).length, l = games.length - w;
  const top = S.filter(s => s.gap !== null).sort((a, b) => b.gap - a.gap)[0];
  if (!top || games.length < 15 || w < 5 || l < 5) return "Not enough games yet to say what decides them.";
  if (top.won.length < 5 || top.lost.length < 5 || top.gap - top.half <= 0) return "No single factor stands out yet.";
  const when = top.f.when.replace(/\S+-\S+/, `<span class="nw">$&</span>`);   // "out-shoots" stays on one line
  return `<b>${top.f.rule}.</b> Detroit is <b>${record(top.won)}</b> when it ${when} and <b>${record(top.lost)}</b> when it doesn’t.`;
}

/* ---------- drawing ---------- */
const r1 = v => Math.round(v * 10) / 10;
const scale = (d0, d1, a, b) => v => a + (v - d0) / ((d1 - d0) || 1) * (b - a);
const text = (x, y, s, cls, anchor) => `<text x="${r1(x)}" y="${r1(y)}"${cls ? ` class="${cls}"` : ""}${anchor ? ` text-anchor="${anchor}"` : ""}>${esc(s)}</text>`;
const line = (x1, y1, x2, y2, cls) => `<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" class="${cls}"/>`;
const svg = (w, h, label, inner) => `<svg viewBox="0 0 ${r1(w)} ${r1(h)}" width="${r1(w)}" height="${r1(h)}" role="img" aria-label="${esc(label)}">${inner}</svg>`;
const tipHtml = (title, rows) => `<b>${esc(title)}</b>${rows.map(r => `<div>${esc(r)}</div>`).join("")}`;
const tipAttr = h => ` data-tip="${esc(h)}"`;
function bar(x0, xe, y, h, style){                    // rounded at the data end, square at zero
  const w = Math.abs(xe - x0); if (w < 0.5) return "";
  const r = Math.min(4, h / 2, w), k = xe > x0 ? 1 : -1;
  return `<path d="M${r1(x0)},${r1(y)}H${r1(xe - k * r)}Q${r1(xe)},${r1(y)} ${r1(xe)},${r1(y + r)}V${r1(y + h - r)}Q${r1(xe)},${r1(y + h)} ${r1(xe - k * r)},${r1(y + h)}H${r1(x0)}Z" style="${style}"/>`;
}
const dot = (x, y, r, solid, color) => `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r}" style="fill:${solid ? color : "var(--card)"};stroke:${solid ? "var(--card)" : color};stroke-width:2"/>`;
const key = (solid, color, label) => `<span><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" style="fill:${solid ? color : "var(--card)"};stroke:${color};stroke-width:2"/></svg>${esc(label)}</span>`;
const tableView = (label, head, rows, mine) => `<details class="tv"><summary>${esc(label)}</summary><div class="tbl"><table><thead><tr>${head.map(h => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r, i) => `<tr${mine && mine(i) ? ' class="me"' : ""}>${r.map((c, k) => k ? `<td>${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`).join("")}</tr>`).join("")}</tbody></table></div></details>`;

/* East teams by rating */
function eastTeams(){
  const T = LG.teams || {}, R = LG.ratings || {}, S = LG.standings || {};
  return Object.keys(R).filter(ab => T[ab] && T[ab].conf === "E" && isNum(R[ab].r)).map(ab => ({ ab, r: R[ab].r, prior: R[ab].prior, s: S[ab] || null })).sort((a, b) => b.r - a.r);
}
function drawEast(el, E){
  const W = el.clientWidth, rh = 27, top = 22, H = top + E.length * rh + 4, nameW = Math.min(112, W * .3), recW = 48, lab = 36;
  const lo = Math.min(0, ...E.map(t => t.r)), hi = Math.max(0, ...E.map(t => t.r));
  const x = scale(lo, hi, nameW + (lo < 0 ? lab : 4), W - recW - lab), x0 = x(0);
  let s = text(x0, 12, "Average team", "", "middle") + text(W, 12, "W–L", "", "end") + line(x0, top - 4, x0, H, "base");
  E.forEach((t, i) => {
    const y = top + i * rh, me = t.ab === "DET", cls = me ? "strong" : "val", rec = t.s ? `${t.s.w}–${t.s.l}` : "–";
    s += text(0, y + 17.5, teamName(t.ab), me ? "strong" : "lbl") + bar(x0, x(t.r), y + 6, 14, me ? `fill:${DET}` : "fill:var(--c-muted);opacity:.5");
    s += text(x(t.r) + (t.r >= 0 ? 6 : -6), y + 17.5, signed(t.r, 1), cls, t.r >= 0 ? "start" : "end") + text(W, y + 17.5, rec, cls, "end");
    s += `<rect class="hit" x="-8" y="${y}" width="${r1(W + 16)}" height="${rh}" rx="6"${tipAttr(tipHtml(teamName(t.ab), [`Rating ${signed(t.r, 1)}`, isNum(t.prior) ? `Preseason ${signed(t.prior, 1)}` : "", t.s && isNum(t.s.margin) ? `Average margin ${signed(t.s.margin, 1)}` : ""].filter(Boolean)))}/>`;
  });
  el.innerHTML = svg(W, H, `East teams by rating. ${E.slice(0, 3).map(t => `${teamName(t.ab)} ${signed(t.r, 1)}`).join(", ")}`, s);
}

/* Detroit game by game, opponent-adjusted */
function rolling(games){ return games.map((g, i) => i < WINDOW - 1 ? null : mean(games.slice(i - WINDOW + 1, i + 1).map(x => x.adj))); }
function drawTrend(el, games){
  const W = el.clientWidth, H = 250, m = { l: 30, r: 48, t: 14, b: 26 }, roll = rolling(games), vals = games.map(g => g.adj);
  const step = 10, lo = Math.min(-step, Math.floor(Math.min(...vals) / step) * step), hi = Math.max(step, Math.ceil(Math.max(...vals) / step) * step);
  const x = scale(0, Math.max(1, games.length - 1), m.l + 8, W - m.r), y = scale(lo, hi, H - m.b, m.t);
  let s = "";
  for (let v = lo; v <= hi; v += step) s += line(m.l, y(v), W - m.r, y(v), v ? "grid" : "base") + text(m.l - 6, y(v) + 4, v ? signed(v, 0) : "0", "", "end");
  let lastX = -99;
  games.forEach((g, i) => { if (i && g.date.slice(0, 7) === games[i - 1].date.slice(0, 7)) return; if (x(i) - lastX < 30) return; lastX = x(i);
    s += text(x(i), H - 6, new Date(Number(g.date.slice(0, 4)), Number(g.date.slice(5, 7)) - 1, 1).toLocaleDateString("en-US", { month: "short" }), "", i ? "middle" : "start"); });
  const pts = roll.map((v, i) => v === null ? null : [x(i), v]).filter(Boolean);
  if (pts.length > 1) {                               // about 80% of 10-game averages land this close to a team's true level
    const sd = LG.method && isNum(LG.method.sd) ? LG.method.sd : 12.5, half = 1.28 * sd / Math.sqrt(WINDOW);
    s += `<path d="M${pts.map(p => `${r1(p[0])},${r1(y(p[1] + half))}`).join("L")}L${pts.slice().reverse().map(p => `${r1(p[0])},${r1(y(p[1] - half))}`).join("L")}Z" style="fill:${DET};opacity:.12"/>`;
  }
  games.forEach((g, i) => { s += `<circle cx="${r1(x(i))}" cy="${r1(y(g.adj))}" r="3.5" style="fill:${g.star ? "var(--c-muted)" : "var(--card)"};stroke:var(--c-muted);stroke-width:1.5"/>`; });
  if (pts.length > 1) {
    const e = pts[pts.length - 1];
    s += `<path d="M${pts.map(p => `${r1(p[0])},${r1(y(p[1]))}`).join("L")}" style="fill:none;stroke:${DET};stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round"/>` + dot(e[0], y(e[1]), 5, true, DET) + text(e[0] + 11, y(e[1]) + 4.5, signed(e[1], 1), "strong");
  }
  const slot = (W - m.r - m.l - 8) / Math.max(1, games.length - 1);
  games.forEach((g, i) => { s += `<rect class="hit" x="${r1(x(i) - slot / 2)}" y="${m.t}" width="${r1(slot)}" height="${H - m.t - m.b}"${tipAttr(tipHtml(`${shortDate(g.date)} ${vsAt(g)}`, [`${g.margin > 0 ? "Won" : "Lost"} ${g.det.pts}–${g.box2.pts}`, `Adjusted ${signed(g.adj, 1)}`, roll[i] === null ? "" : `Last ${WINDOW} average ${signed(roll[i], 1)}`, g.star ? "" : `${STAR} out`].filter(Boolean)))}/>`; });
  el.innerHTML = svg(W, H, `Detroit's opponent-adjusted result in ${games.length} games${pts.length ? `, with a ${WINDOW}-game average now at ${signed(pts[pts.length - 1][1], 1)}` : ""}`, s);
}

/* average edge per factor, wins against losses. The records sit beside the names, or drop below them where the two would crowd */
function drawFactors(el, S, stacked){
  const W = el.clientWidth, mid = stacked ? 58 : 42, rh = mid + 24, top = 20, H = top + S.length * rh, all = S.flatMap(s => [s.mw, s.ml]).concat([0]);
  const x = scale(Math.min(...all), Math.max(...all), 40, W - 44), x0 = x(0);
  let s = text(x0, 11, "Even", "", "middle");
  S.forEach((q, i) => {
    const y = top + i * rh, cy = y + mid, a = x(q.mw), b = x(q.ml), right = q.mw >= q.ml, rec = `${record(q.won)} when better, ${record(q.lost)} when worse`;
    s += line(x0, cy - 17, x0, cy + 17, "base") + text(0, y + 16, q.f.name, "lbl name") + (stacked ? text(0, y + 33, rec) : text(W, y + 16, rec, "", "end"));
    s += `<line x1="${r1(a)}" y1="${cy}" x2="${r1(b)}" y2="${cy}" style="stroke:var(--c-muted);opacity:.5;stroke-width:4;stroke-linecap:round"/>` + dot(b, cy, 6, false, OPP) + dot(a, cy, 7, true, DET);
    s += text(a + (right ? 12 : -12), cy + 4.5, signed(q.mw, 1), "strong halo", right ? "start" : "end") + text(b + (right ? -12 : 12), cy + 4.5, signed(q.ml, 1), "val halo", right ? "end" : "start");
    s += `<rect class="hit" x="-8" y="${y}" width="${r1(W + 16)}" height="${rh}" rx="6"${tipAttr(tipHtml(q.f.name, [`In wins ${signed(q.mw, 1)} points`, `In losses ${signed(q.ml, 1)} points`, `All games ${signed(q.avg, 1)} points`]))}/>`;
  });
  el.innerHTML = svg(W, H, `Points per game Detroit gains from each factor. ${S.map(q => `${q.f.name}: ${signed(q.mw, 1)} in wins, ${signed(q.ml, 1)} in losses`).join(". ")}`, s);
  if (!stacked && [...el.querySelectorAll("text.name")].some(t => t.nextElementSibling.getBoundingClientRect().left - t.getBoundingClientRect().right < 12)) drawFactors(el, S, true);
}

/* game by game: whole points, so every row adds up to the margin */
let showAll = false;
function gameGrid(games){
  const list = games.slice().reverse(), rows = showAll ? list : list.slice(0, 10);
  /* deeper color for more points; a zero gets the faintest box, in gray */
  const shade = v => `background:color-mix(in srgb,${!v ? "var(--c-muted)" : v > 0 ? DET : OPP} ${Math.round(6 + Math.min(1, Math.abs(v) / 16) * 42)}%,transparent)`;
  const body = rows.map(g => {
    const p = g.pts.map(v => Math.round(v)), other = g.margin - sum(p), win = g.margin > 0;
    const best = g.pts.indexOf(win ? Math.max(...g.pts) : Math.min(...g.pts)), ot = g.periods - 4;
    return `<tr><th scope="row"><span class="r">${esc(vsAt(g))} ${signed(g.margin, 0)}</span><small>${esc(shortDate(g.date))} · ${win ? "W" : "L"}${ot > 0 ? ` ${ot > 1 ? ot : ""}OT` : ""}</small></th>${p.map((v, i) => {
      const f = FACTORS[i];
      return `<td${i === best ? ' class="top"' : ""} style="${shade(v)}"${tipAttr(tipHtml(f.name, [`DET ${f.fmt(g.D[f.key])}, ${g.opp} ${f.fmt(g.O[f.key])}`, f.unit, `Worth ${signed(v, 0)} to Detroit`]))}>${signed(v, 0) || "0"}</td>`; }).join("")}<td class="muted">${signed(other, 0)}</td></tr>`;
  }).join("");
  return `<div class="gg-wrap"><table class="gg"><thead><tr><th scope="col">Game</th>${FACTORS.map(f => `<th scope="col">${f.col}</th>`).join("")}<th scope="col">Other</th></tr></thead><tbody>${body}</tbody></table></div>
    ${list.length > 10 ? `<button type="button" class="more" id="gg-more" aria-expanded="${showAll}">${showAll ? "Show the last 10" : `Show all ${list.length} games`}</button>` : ""}`;
}

/* ---------- page ---------- */
const card = (id, title, sub, extra, after) => `<div class="chart"><h3>${title}</h3>${sub ? `<p class="sub">${sub}</p>` : ""}${extra || ""}<div class="plot" id="${id}"></div>${after || ""}</div>`;
let DRAW = [];
function renderGood(games){
  const E = eastTeams(), me = E.find(t => t.ab === "DET"), adj = games.filter(g => g.adj !== null), parts = [];
  DRAW = DRAW.filter(d => d.sec !== "good");
  if (me) {
    const rank = E.indexOf(me) + 1, wp = t => t.s && t.s.gp ? t.s.w / t.s.gp : null, mine = wp(me);
    const better = E.filter(t => wp(t) !== null && wp(t) > mine).length + 1, tied = E.filter(t => t !== me && wp(t) === mine).length;
    const league = LG.ratingRank && LG.ratingRank.DET, prior = (LG.method && LG.method.priorGames) || 0;
    parts.push(`<p class="lead">Detroit rates <b>${rank === 1 ? "best" : ordinal(rank)} in the East</b>${league ? ` and ${ordinal(league)} in the NBA` : ""}, about <b>${Math.abs(me.r).toFixed(1)} points a game ${me.r >= 0 ? "better" : "worse"}</b> than an average team.${mine !== null ? ` By record they’re ${tied ? "tied for " : ""}${ordinal(better)}.` : ""}</p>`);
    parts.push(card("p-east", "East teams by strength", "Points better or worse than an average team, adjusted for schedule.", "",
      `<p class="foot-n">Gaps under about 2 points are too close to call.${prior && me.s ? ` Ratings blend results with preseason expectations, which still count for ${Math.round(prior / (prior + me.s.gp) * 100)}% of Detroit’s.` : ""}${LG.through ? ` Through ${esc(shortDate(LG.through))}.` : ""}</p>` +
      tableView("Show as table", ["Team", "Rating", "Preseason", "W–L", "Margin"], E.map(t => [teamName(t.ab), signed(t.r, 1), isNum(t.prior) ? signed(t.prior, 1) : "–", t.s ? `${t.s.w}–${t.s.l}` : "–", t.s && isNum(t.s.margin) ? signed(t.s.margin, 1) : "–"]), i => E[i].ab === "DET")));
    DRAW.push({ sec: "good", id: "p-east", fn: el => drawEast(el, E) });
  } else parts.push(`<p class="note">The team ratings didn’t load. Try again in a minute.</p>`);
  if (adj.length > 1) {
    const inn = adj.filter(g => g.star), out = adj.filter(g => !g.star), roll = rolling(adj), first = STAR.split(" ")[0];
    parts.push(card("p-trend", "Detroit, game by game", `Each result adjusted for the opponent and home court.${adj.length >= WINDOW ? ` The line is the last ${WINDOW} games.` : ""}`,
      `<div class="legend">${key(true, "var(--c-muted)", `${first} played`)}${key(false, "var(--c-muted)", `${first} out`)}</div>`,
      `<p class="foot-n">${inn.length && out.length ? `With ${first}: ${record(inn)}, ${signed(mean(inn.map(g => g.adj)), 1)} a game. Without: ${record(out)}, ${signed(mean(out.map(g => g.adj)), 1)}. ` : ""}The shaded band shows how far a ${WINDOW}-game stretch can drift on luck alone. Opponents are rated as of today.</p>` +
      tableView("Show as table", ["Game", "Margin", "Adjusted", `Last ${WINDOW}`, first], adj.map((g, i) => [`${shortDate(g.date)} ${vsAt(g)}`, signed(g.margin, 0), signed(g.adj, 1), roll[i] === null ? "–" : signed(roll[i], 1), g.star ? "Played" : "Out"]).reverse())));
    DRAW.push({ sec: "good", id: "p-trend", fn: el => drawTrend(el, adj) });
  }
  $("good-body").innerHTML = parts.join("");
}
function renderWhy(games){
  DRAW = DRAW.filter(d => d.sec !== "why");
  if (!games.length) { $("why-body").innerHTML = `<p class="note">The first charts appear after the season opener.</p>`; return; }
  const S = factorSummary(games), both = S[0].gap !== null, parts = [`<p class="lead">${headline(S, games)}</p>`];
  if (both) {
    parts.push(card("p-factors", "What changes between wins and losses", "Points a game Detroit gains or gives up in each area, against that night’s opponent. A longer bar means a bigger swing.",
      `<div class="legend">${key(true, DET, "In wins")}${key(false, OPP, "In losses")}</div>`,
      `<p class="foot-n">Shooting is effective field goal percentage, which counts a three as 1.5 twos. Some of it is luck, especially how well opponents hit threes.</p>` +
      tableView("Show as table", ["Factor", "In wins", "In losses", "All games", "Swing", "Likely range"], S.map(q => [q.f.name, signed(q.mw, 1), signed(q.ml, 1), signed(q.avg, 1), signed(q.gap, 1), `${signed(q.gap - q.half, 1)} to ${signed(q.gap + q.half, 1)}`]))));
    DRAW.push({ sec: "why", id: "p-factors", fn: el => drawFactors(el, S) });
  }
  parts.push(`<div class="chart"><h3>Game by game</h3><p class="sub">Points each area was worth to Detroit. The outlined box helped the winner most. Tap a box for the percentages.</p>
    <div id="gg">${gameGrid(games)}</div>
    <p class="foot-n">Each row adds up to the final margin. “Other” is what the four areas don’t explain. Late fouling and garbage time count too.</p>
    ${tableView("Show the percentages", ["Game", "Shooting", "Opp.", "Turnovers", "Opp.", "Off. reb.", "Opp.", "FT per 100", "Opp."], games.slice().reverse().map(g => [`${shortDate(g.date)} ${vsAt(g)}`].concat(FACTORS.flatMap(f => [f.fmt(g.D[f.key]), f.fmt(g.O[f.key])]))))}</div>`);
  $("why-body").innerHTML = parts.join("");
}
function draw(){ hideTip(); DRAW.forEach(d => { const el = $(d.id); if (el && el.clientWidth) d.fn(el); }); }
let GAMES = [], live = "wait";                        // wait | ok | down
function render(){
  const open = [...document.querySelectorAll("details.tv")].map(d => d.open);
  GAMES = buildGames();
  renderGood(GAMES); renderWhy(GAMES); draw();
  document.querySelectorAll("details.tv").forEach((d, i) => { if (open[i]) d.open = true; });
  renderStatus();
}
function renderStatus(){
  const last = GAMES[GAMES.length - 1];
  $("updated").textContent = last ? "Through " + shortDate(last.date) : "";
  $("status").textContent = live === "down" ? `ESPN didn’t respond, so these are the saved games${last ? ` through ${shortDate(last.date)}` : ""}.` : "";
}

/* one tooltip for every chart: hover with a mouse, tap on a phone */
const tip = document.createElement("div"); tip.className = "ctip"; tip.hidden = true; document.body.appendChild(tip);
let tipFor = null;
function mark(t){ if (tipFor) tipFor.classList.remove("on"); tipFor = t; if (t) t.classList.add("on"); }
function hideTip(){ tip.hidden = true; mark(null); }
function showTip(t, e){
  tip.innerHTML = t.dataset.tip; tip.hidden = false; mark(t);
  const r = t.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, cx = e.clientX || r.left + r.width / 2, top = r.height > 80 ? e.clientY : r.top;
  tip.style.left = Math.max(8, Math.min(document.documentElement.clientWidth - w - 8, cx - w / 2)) + "px";
  tip.style.top = (top - h - 10 < 8 ? Math.min(window.innerHeight - h - 8, (r.height > 80 ? e.clientY : r.bottom) + 10) : top - h - 10) + "px";
}
document.addEventListener("pointermove", e => { if (e.pointerType !== "mouse") return; const t = e.target.closest && e.target.closest("[data-tip]"); t ? showTip(t, e) : hideTip(); });
document.addEventListener("click", e => {
  const m = e.target.closest("#gg-more");
  if (m) { showAll = !showAll; $("gg").innerHTML = gameGrid(GAMES); $("gg-more").focus({ preventScroll: true }); hideTip(); if (!showAll) $("gg").closest(".chart").scrollIntoView({ block: "start" }); return; }
  const t = e.target.closest("[data-tip]"); t ? showTip(t, e) : hideTip();
});
/* iPhone Safari may not send a click for a tap on blank space, so close on touch as well */
document.addEventListener("pointerdown", e => { if (!e.target.closest("[data-tip]")) hideTip(); });
window.addEventListener("scroll", hideTip, { passive: true });
let lastW = 0;
new ResizeObserver(() => { const w = $("good").clientWidth; if (w !== lastW) { lastW = w; draw(); } }).observe($("good"));

/* ---------- new games from ESPN ---------- */
let checked = 0, busy = false;
async function refresh(){
  if (busy) return; busy = true; checked = Date.now();
  try {
    const sch = await getJson(`${ESPN}teams/det/schedule?season=${ESPN_YEAR}&seasontype=2`);
    /* "standard" leaves out the NBA Cup final, which doesn't count toward season stats */
    const todo = (sch.events || []).filter(e => { const c = e.competitions[0]; return c.status.type.completed && (!c.type || c.type.slug === "standard") && !ROWS.has(String(e.id)); }).map(e => String(e.id));
    let added = 0, failed = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let id; (id = todo.shift());) {
        try { const row = parseGame(id, await getJson(`${ESPN}summary?event=${id}`)); if (okRow(row)) { ROWS.set(id, row); added++; } else failed++; } catch(e) { failed++; }
      }
    }));
    live = failed ? "down" : "ok";
    if (added) { const saved = new Set(SAVED.map(r => r[0])); cache.write([...ROWS.values()].filter(r => !saved.has(r[0]))); render(); }
  } catch(e) { live = "down"; }
  busy = false; renderStatus();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - checked > RECHECK) refresh(); });

render();
if (document.fonts) document.fonts.ready.then(draw);   // chart labels are measured, so measure them in the real font
refresh();
return { exportGames: () => `{"updated":"${new Date().toISOString().slice(0, 10)}","games":[\n${[...ROWS.values()].sort((a, b) => a[1].localeCompare(b[1])).map(r => JSON.stringify(r)).join(",\n")}\n]}`,
  games: () => GAMES, summary: () => factorSummary(GAMES) };
})();
