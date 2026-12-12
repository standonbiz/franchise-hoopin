/* ============================================================
   FRANCHISE HOOPIN — player ratings.
   Every player has 17 ratings from 1 to 10, in six groups:

     SHOOTING     three (3-point shot), mid (mid-range), ft (free throws)
     DEFENSE      block, steal, perim (perimeter defense)
     PLAYMAKING   pass (passing), handle (handles), iq (basketball IQ)
     INSIDE       dunk, layup (driving layups), inside (close shots: hooks, floaters, post finishes)
     REBOUNDING   reb (defensive boards, DRB), oreb (offensive boards, ORB)
     ATHLETICISM  speed, strength, stamina (how long his turbo lasts and how fast it comes back)

   Set them on a player in teams.js (or config.js), e.g.
     { name: 'W. Fontaine', num: 55, three: 8, mid: 7, ft: 8, block: 2, steal: 7, perim: 7,
       pass: 9, handle: 10, iq: 7, dunk: 4, layup: 8, inside: 5, reb: 3, oreb: 2, speed: 9, strength: 4, skin: '#4f3120' }
   Any rating left out is worked out from the others (and from the old speed / shot / three /
   dunk / def ratings, if a player still has those), so older team files keep working.
   OVR is a position-weighted average of the six groups.
   ============================================================ */
(() => {
  const KEYS = ['three', 'mid', 'ft', 'block', 'steal', 'perim', 'pass', 'handle', 'iq', 'dunk', 'layup', 'inside', 'reb', 'oreb', 'speed', 'strength', 'stamina'];
  const LABEL = { three: '3PT', mid: 'MID', ft: 'FT', block: 'BLK', steal: 'STL', perim: 'PER', pass: 'PAS', handle: 'HND',
    iq: 'IQ', dunk: 'DNK', layup: 'LAY', inside: 'INS', reb: 'DRB', oreb: 'ORB', speed: 'SPD', strength: 'STR', stamina: 'STA' };
  const GROUPS = [
    ['SHOOTING', ['three', 'mid', 'ft']],
    ['DEFENSE', ['block', 'steal', 'perim']],
    ['PLAYMAKING', ['pass', 'handle', 'iq']],
    ['INSIDE', ['dunk', 'layup', 'inside']],
    ['REBOUNDING', ['reb', 'oreb']],
    ['ATHLETICISM', ['speed', 'strength', 'stamina']],
  ];
  // how much each group counts toward OVR, by position (PG, SG, SF, PF, C)
  const WEIGHT = [
    [3, 2, 3.5, 1, 0.5, 2],
    [3.5, 2, 2, 1.5, 0.8, 2],
    [2.5, 2, 1.5, 2, 1.5, 2],
    [1.5, 2, 1, 2.8, 2.5, 2],
    [0.8, 2.5, 0.8, 3, 3.2, 2],
  ];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const hash = s => { let h = 11; for (const c of String(s)) h = (h * 131 + c.charCodeAt(0)) % 1000003; return h; };

  // Fill in whatever a player is missing. i = his slot (0 PG ... 4 C).
  function fill(pd, i) {
    const j = k => [-1, 0, 0, 1][hash(pd.name + k) % 4];            // a little variety, the same every time
    const lanky = pd.build === 'lanky' ? 1 : 0;
    const old = { speed: pd.speed ?? 6, shot: pd.shot ?? pd.mid ?? 6, three: pd.three ?? 5, dunk: pd.dunk ?? 6, def: pd.def ?? 6 };
    const base = {
      three: old.three,
      mid: old.shot,
      ft: 0.5 * old.shot + 0.4 * old.three + 1 + j('ft'),
      perim: old.def + [1, 1, 0, -1, -2][i] + j('perim'),
      steal: old.def + [1, 1, 0, -1, -1][i] + j('steal'),
      block: old.def + [-3, -2, 0, 1, 2][i] + lanky + j('block'),
      pass: [8, 6.5, 5, 4, 3][i] + (old.speed - 7) * 0.5 + j('pass'),
      handle: old.speed * 0.6 + old.shot * 0.4 + [1.5, 1, 0, -1.5, -2.5][i] + j('handle'),
      iq: (old.speed + old.shot + old.three + old.dunk + old.def) / 5 + j('iq'),
      dunk: old.dunk,
      inside: old.dunk * 0.6 + old.shot * 0.4 + [-1, -0.5, 0, 1, 1.5][i] + j('inside'),
      reb: [3, 4, 5, 7, 8][i] + (old.dunk - 6) * 0.3 + lanky + j('reb'),
      speed: old.speed,
      strength: [4, 4, 5, 7, 8][i] + (old.dunk - 6) * 0.4 - lanky + j('strength'),
      stamina: 6 + (old.speed - 6) * 0.35 + [0.6, 0.5, 0, -0.4, -0.7][i] + j('stamina'),  // guards run longer
    };
    for (const k of KEYS) if (pd[k] == null && base[k] != null) pd[k] = clamp(Math.round(base[k]), 1, 10);
    // layups: touch around the rim plus the speed and handle to get there (guards finish better than their INS says)
    if (pd.layup == null) pd.layup = clamp(Math.round(pd.inside * 0.45 + pd.dunk * 0.15 + pd.speed * 0.2 + pd.handle * 0.2 + [0.6, 0.5, 0.3, -0.3, -0.6][i] + j('layup')), 1, 10);
    // offensive boards: mostly his rebounding, plus strength to fight for position, bigs a bit more
    if (pd.oreb == null) pd.oreb = clamp(Math.round(pd.reb * 0.75 + pd.strength * 0.15 + [-0.5, -0.3, 0, 0.4, 0.4][i] + 0.3 + j('oreb')), 1, 10);
    delete pd.shot; delete pd.def; // replaced by mid / block, steal, perim
    pd._i = i;
    return pd;
  }
  const group = (pd, n) => { const ks = GROUPS[n][1]; return ks.reduce((s, k) => s + pd[k], 0) / ks.length; };
  function ovr(pd, i = pd._i ?? 2) {
    const w = WEIGHT[clamp(i, 0, 4)];
    let s = 0, t = 0; w.forEach((x, n) => { s += group(pd, n) * x; t += x; });
    return Math.round(s / t * 10) / 10;
  }
  function fillAll(teams) { for (const t of teams) t.players.forEach((pd, i) => fill(pd, i)); }

  const SHORT = ['SHOOT', 'DEF', 'PLAY', 'INSIDE', 'REB', 'ATHL']; // short group names for small spaces
  const R = { KEYS, LABEL, GROUPS, SHORT, fill, fillAll, group, ovr };
  if (typeof window !== 'undefined') window.RATINGS = R;
  if (typeof module !== 'undefined') module.exports = R;
  if (typeof CONFIG !== 'undefined') fillAll(CONFIG.teams);
})();
