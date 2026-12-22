// Who was on the court, rebuilt from the starters and every substitution in the
// play-by-play. Pure data work, no HTML — analysis.js draws it.

const FIVE = 5;

// d: ESPN game summary · ids: { away, home } team ids · tOf(period, clock): game
// seconds · tEnd: seconds played so far. Returns null when the feed can't support it.
export function buildRotation(d, ids, tOf, tEnd) {
  const sides = ['away', 'home'];
  const teams = {};
  const who = new Map(); // athlete id -> side
  for (const side of sides) {
    const t = (d.boxscore?.players || []).find((p) => String(p.team?.id) === ids[side]);
    const grp = t?.statistics?.[0];
    const names = grp?.names?.length ? grp.names : grp?.labels || [];
    const players = new Map();
    for (const a of grp?.athletes || []) {
      if (!a.athlete?.id || !a.stats?.length) continue;
      const id = String(a.athlete.id);
      const stat = (k) => { const v = parseFloat(a.stats[names.indexOf(k)]); return isNaN(v) ? null : v; };
      players.set(id, {
        id, name: a.athlete.shortName || a.athlete.displayName || '', starter: !!a.starter,
        boxMin: stat('MIN'), boxPM: stat('+/-'), secs: 0, pf: 0, pa: 0, stints: [],
      });
      who.set(id, side);
    }
    const on = new Set([...players.values()].filter((p) => p.starter).map((p) => p.id));
    if (on.size !== FIVE) return null;
    teams[side] = { players, on, lineups: new Map(), open: new Map(), pf: 0, pa: 0, badSecs: 0 };
  }

  const start = (T, id, t) => { if (T.players.has(id)) T.open.set(id, { t0: t, pf: 0, pa: 0 }); };
  const stop = (T, id, t) => {
    const s = T.open.get(id);
    if (!s) return;
    T.open.delete(id);
    const p = T.players.get(id);
    p.secs += t - s.t0;
    p.pf += s.pf; p.pa += s.pa;
    // a sub out and straight back in at the same moment is one stint
    const last = p.stints[p.stints.length - 1];
    if (last && last.t1 === s.t0) { last.t1 = t; last.pf += s.pf; last.pa += s.pa; }
    else if (t > s.t0 || s.pf || s.pa) p.stints.push({ t0: s.t0, t1: t, pf: s.pf, pa: s.pa });
  };
  const lineup = (T, set) => {
    const key = [...set].sort().join('|');
    if (!T.lineups.has(key)) T.lineups.set(key, { ids: [...set], secs: 0, pf: 0, pa: 0 });
    return T.lineups.get(key);
  };
  for (const side of sides) for (const id of teams[side].on) start(teams[side], id, 0);

  let now = 0, a = 0, h = 0, subs = 0;
  let foul = null; // the ten on court when the last foul was called
  const advance = (t) => {
    if (t <= now) return;
    for (const side of sides) {
      const T = teams[side];
      if (T.on.size === FIVE) lineup(T, T.on).secs += t - now; else T.badSecs += t - now;
    }
    now = t;
  };

  for (const p of d.plays || []) {
    const type = p.type?.text || '';
    const per = p.period?.number;
    if (!per) continue;
    advance(Math.min(tEnd, tOf(per, p.clock?.displayValue)));
    const who1 = (p.participants || []).map((x) => String(x.athlete?.id || '')).filter(Boolean);

    if (/substitution/i.test(type)) {
      const text = p.text || '';
      let ins = null, outs = null;
      if (/enters the game for/i.test(text)) [ins, outs] = who1;          // NBA: one play per swap
      else if (/subbing in/i.test(text)) ins = who1[0];                    // college: one play each way
      else if (/subbing out/i.test(text)) outs = who1[0];
      const side = who.get(ins || outs);
      if (!side) continue;
      const T = teams[side];
      subs++;
      if (outs && T.on.delete(outs)) stop(T, outs, now);
      if (ins && !T.on.has(ins)) { T.on.add(ins); start(T, ins, now); }
      continue;
    }

    const na = Number(p.awayScore), nh = Number(p.homeScore);
    if (p.awayScore != null && p.homeScore != null && !isNaN(na) && !isNaN(nh) && (na > a || nh > h)) {
      const da = Math.max(0, na - a), dh = Math.max(0, nh - h);
      a = Math.max(a, na); h = Math.max(h, nh);
      // free throws belong to whoever was on court for the foul, not to subs who came in between shots
      const ft = /free ?throw/i.test(type) && foul && foul.t === now;
      for (const side of sides) {
        const T = teams[side];
        const [f, g] = side === 'away' ? [da, dh] : [dh, da];
        T.pf += f; T.pa += g;
        const five = ft ? foul[side] : T.on;
        if (five.size === FIVE) { const L = lineup(T, five); L.pf += f; L.pa += g; }
        for (const id of five) {
          const s = T.open.get(id);
          if (s) { s.pf += f; s.pa += g; }
          else {
            // already subbed out: credit the stint that just ended
            const pl = T.players.get(id);
            if (!pl) continue;
            pl.pf += f; pl.pa += g;
            const last = pl.stints[pl.stints.length - 1];
            if (last) { last.pf += f; last.pa += g; }
          }
        }
      }
    }
    if (/foul/i.test(type)) foul = { t: now, away: new Set(teams.away.on), home: new Set(teams.home.on) };
  }
  advance(tEnd);

  // sanity check: rebuilt minutes have to agree with the box score, or we show nothing
  let miss = 0, n = 0, bad = 0;
  for (const side of sides) {
    const T = teams[side];
    for (const id of T.on) stop(T, id, tEnd);
    bad = Math.max(bad, T.badSecs / (tEnd || 1));
    for (const p of T.players.values()) if (p.boxMin != null) { miss += Math.abs(p.secs / 60 - p.boxMin); n++; }
  }
  const err = n ? miss / n : 99;
  const out = { err, bad, subs, ok: subs >= 4 && err <= 1.25 && bad <= 0.03 };
  for (const side of sides) {
    const T = teams[side];
    out[side] = { players: [...T.players.values()], lineups: [...T.lineups.values()].filter((l) => l.secs > 0), pf: T.pf, pa: T.pa };
  }
  return out;
}
