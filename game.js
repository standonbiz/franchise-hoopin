/* ============================================================
   FRANCHISE HOOPIN — game code
   Sections (search for the banner text to jump):
     1. SETUP & HELPERS      5. BALL
     2. INPUT & SOUND        6. RULES & FLOW
     3. GAME STATE           7. CAMERA & DRAWING
     4. PLAYERS & AI         8. MENU & MAIN LOOP
   Numbers you may want to tweak are in config.js.
   Court units are feet: x across (-25..25), y along (0..94), z up.
   ============================================================ */
(() => {
'use strict';

/* ================= 1. SETUP & HELPERS ================= */
const C = CONFIG, T = C.tuning;
if (window.HAIR) HAIR.assign(C.teams); // every player gets a hairstyle (hair.js)
const canvas = document.getElementById('game');
let ctx = canvas.getContext('2d'); // let: sprites are baked by pointing it at a little canvas for a moment
const W = canvas.width, H = canvas.height;

// Hair, faces and ink are cosmetic: if one of them ever throws while drawing, skip that piece for
// this frame (and put the canvas state back) instead of letting the error stop the game loop.
function guardDraw(lib, names) {
  if (!lib) return;
  for (const n of names) {
    const f = lib[n]; if (typeof f !== 'function') continue;
    lib[n] = function (c, ...a) {
      let depth = 0; const sv = c.save, rs = c.restore;
      c.save = function () { depth++; sv.call(this); }; c.restore = function () { depth--; rs.call(this); };
      try { return f.call(this, c, ...a); }
      catch (e) { while (depth-- > 0) rs.call(c); if (!guardDraw.told) { guardDraw.told = true; console.error('drawing skipped:', e); } }
      finally { delete c.save; delete c.restore; }
    };
  }
}
guardDraw(window.HAIR, ['draw']); guardDraw(window.FACE, ['draw']); guardDraw(window.INK, ['head', 'portrait']);

const GRAV = 60;        // player gravity (snappy on purpose)
const BALL_GRAV = 45;
const RIM_H = 10;
const HOOPS = [{ x: 0, y: 88.75 }, { x: 0, y: 5.25 }]; // HOOPS[t] = hoop team t attacks
const POS = ['PG', 'SG', 'SF', 'PF', 'C'];
const HEIGHT = [0.95, 0.98, 1.02, 1.06, 1.1];
// Half-court offense spots: [across, distance from the baseline being attacked]
const SPOTS = [[0, 30], [17, 22], [-17, 22], [11, 9], [-11, 13]];
// Where the offense lines up after a basket: [across, distance from own baseline]
const INBOUND = [[0, 7], [14, 24], [-14, 24], [9, 36], [-9, 40]];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const hdist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const sign = team => (team === 0 ? 1 : -1); // direction team attacks along y

const teamName = t => [t.city, t.name].filter(Boolean).join(' ');
function shade(hex, f) { // f<1 darker, f>1 lighter
  const n = parseInt(hex.slice(1), 16);
  const ch = s => clamp(Math.round(((n >> s) & 255) * f), 0, 255);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

/* ================= 2. INPUT & SOUND ================= */
const keys = {}, pressed = {};
addEventListener('keydown', e => {
  if (!keys[e.code]) pressed[e.code] = true;
  keys[e.code] = true;
  initAudio();
  if (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Tab') e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
const down = a => C.controls[a].some(k => keys[k]);
const hit = a => C.controls[a].some(k => pressed[k]);

let actx = null, muted = false;
function initAudio() {
  if (window.SND) SND.unlock(); // the recorded sounds (sound.js)
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
}
// a real tap or click is what lets a browser start audio (the touch buttons' key presses don't count)
addEventListener('pointerdown', initAudio);
function tone(freq, dur, type = 'square', vol = 0.06, slide = 0, delay = 0) {
  if (muted) return;
  if (window.SND && SND.tone && SND.tone(freq, dur, type, vol, slide, delay)) return; // same audio as the recordings
  if (!actx) return;
  if (actx.state === 'suspended') actx.resume();
  const o = actx.createOscillator(), gn = actx.createGain(), t = actx.currentTime + delay;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.linearRampToValueAtTime(freq + slide, t + dur);
  gn.gain.setValueAtTime(vol, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(gn).connect(actx.destination); o.start(t); o.stop(t + dur);
}
function noise(dur, vol = 0.08, filterFreq = 3000, type = 'highpass') {
  if (!actx || muted) return;
  const n = Math.floor(actx.sampleRate * dur), buf = actx.createBuffer(1, n, actx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = actx.createBufferSource(), f = actx.createBiquadFilter(), gn = actx.createGain();
  src.buffer = buf; f.type = type; f.frequency.value = filterFreq; gn.gain.value = vol;
  src.connect(f).connect(gn).connect(actx.destination); src.start();
}
// Recorded sounds from sounds/ when they're loaded; the old synth beeps otherwise
const snd = (name, o) => !!(window.SND && SND.play(name, o));
let squeakAt = 0;
const SFX = {
  bounce: (v = 1) => snd('dribble', { vol: v, rate: 0.95 + Math.random() * 0.1 }) || tone(95, 0.06, 'sine', 0.12),
  pass:   () => tone(420, 0.07, 'triangle', 0.05, 200),
  swish:  () => snd('ball_in_hoop') || noise(0.3, 0.12, 2500),
  dunk:   () => snd('dunk') || noise(0.3, 0.12, 2500),
  rim:    () => snd('ball_clank_missed_shot', { vol: 0.8, rate: 0.95 + Math.random() * 0.1 }) || tone(310, 0.1, 'triangle', 0.1, -60),
  cheer:  (v = 0.8) => snd('crowd_cheer', { vol: v }) || noise(1.3, 0.07, 900, 'lowpass'),
  three:  () => snd('three', { delay: 0.35 }),
  chant:  () => snd('chant', { vol: 0.75 }),
  buzzer: () => snd('basketball_game_buzzer', { vol: 1.6 }) || tone(120, 0.9, 'sawtooth', 0.1),
  alarm:  () => snd('shot_clock_alarm', { vol: 0.7 }),
  whistle:() => snd('whistle_ver_2', { vol: 1.3 }) || tone(2300, 0.28, 'square', 0.04, 80),
  steal:  () => snd('ball_steal') || tone(700, 0.08, 'square', 0.05, -300),
  block:  () => tone(160, 0.12, 'square', 0.1, -80),
  // shot-clock countdown: a beep each second from 5, higher and longer on the last one
  tick:   (s) => tone(s <= 1 ? 1320 : 990, s <= 1 ? 0.22 : 0.11, 'square', 0.16),
  // game-clock countdown (last 5 s of a quarter): a lower double beep, so it can't be mistaken
  // for the shot clock; loud enough to cut through the crowd; the buzzer takes over at 0
  clockTick: (s) => { tone(660, 0.12, 'square', 0.22); tone(s <= 1 ? 880 : 660, 0.12, 'square', 0.22, 0, 0.15); },
  bump:   () => tone(70, 0.09, 'sine', 0.16, -20),
  menu:   () => snd('menu_click', { vol: 0.6 }) || tone(520, 0.04, 'square', 0.04),
  squeak: (v = 1) => { // shoes on the hardwood: not more than a few a second
    const t = performance.now(); if (t - squeakAt < 170) return; squeakAt = t;
    snd('squeak', { vol: v * (0.7 + Math.random() * 0.4), rate: 0.92 + Math.random() * 0.16 });
  },
};

/* ================= 3. GAME STATE ================= */
let mode = 'title';  // 'title' | 'main' | 'select' | 'side' | 'setup' | 'bracket' | 'champ' | 'sdraft' | 'season' | 'sawards' | 'schamp' | 'load' | 'intro' | 'game' | 'stats' | 'over'
let paused = false;
let g = null;        // the current game
const menu = { row: 0, home: 0, away: 1, host: null, homeJ: 0, awayJ: 0, court: -1, mins: C.rules.defaultQuarterOption, diff: C.defaultDifficulty };
// A team's jersey designs (teams.js "jerseys"; older teams have one "jersey" or none)
const jerseysOf = t => t.jerseys || (t.jersey ? [{ image: t.jersey }] : []);
function kit(t, j) {
  const k = jerseysOf(t)[j];
  return { jersey: (k && k.primary) || t.primary, trim: (k && k.secondary) || t.secondary, src: k ? k.image : null };
}
// Court choices: -1 = the home team's own court, otherwise the index of a team that has one
const courtTeams = () => C.teams.map((t, i) => (t.court ? i : -1)).filter(i => i >= 0);
const courtSrc = () => (menu.court < 0 ? C.teams[menu.host ?? menu.home].court : C.teams[menu.court].court) || (C.court || {}).image || '';
const userCall = { off: 'auto', def: 'auto' }; // your play calls; kept between games

function newGame() {
  const quarterSecs = C.rules.quarterMinuteOptions[menu.mins] * 60;
  g = {
    time: 0, diff: menu.diff, quarterSecs,
    teams: [C.teams[menu.home], C.teams[menu.away]],
    colors: [], players: [],
    ball: { x: 0, y: 47, z: 4, vx: 0, vy: 0, vz: 0, state: 'toss', holder: null, noPick: 0, lastTouch: 0 },
    offense: -1, score: [0, 0], quarter: 1, clock: quarterSecs, shotClock: C.rules.shotClock,
    state: 'tip', stateT: 0, deadT: 0, next: null, banner: null, bannerT: 0,
    ctrl: null, passTarget: null, turbo: 1, fade: 0, hype: 0, chasers: new Set(),
    play: null, playHint: null, playsThisPoss: 0, defSet: [null, null], userCall,
    assign: [[0, 1, 2, 3, 4], [0, 1, 2, 3, 4]], switchT: 0, helpers: [], nextOff: -1, inbT: 0, inbPlan: null, fast: null, possT: 0, post: null,
    cam: { x: 0, y: 47, yaw: 0 },
    qs: [[], []], fg: [[0, 0], [0, 0]], // points by quarter, field goals [made, tried]
  };
  const sameTeam = menu.home === menu.away;
  g.colors[0] = kit(g.teams[0], menu.homeJ);
  g.colors[1] = sameTeam && menu.homeJ === menu.awayJ
    ? { jersey: '#f4f4f4', trim: g.teams[1].primary, src: null } // same team in the same jersey: away wears plain white
    : kit(g.teams[1], menu.awayJ);
  g.court = courtSrc();
  // whose building it is: you're always team 0, so when you're the visitor the host is team 1
  g.hostT = menu.host != null && menu.host === menu.away && menu.home !== menu.away ? 1 : 0; g.hypeT = -1;
  for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) {
    g.players.push({
      team: t, i, pos: POS[i], d: g.teams[t].players[i], hgt: HEIGHT[i] * (BUILDS[g.teams[t].players[i].build] || BUILDS.muscular).height,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ix: 0, iy: 0, turbo: false, tb: 1, tbOut: false,
      state: 'free',           // 'free' | 'air' | 'shoot' | 'drive'
      shotT: 0, tApex: 0, release: 0, isDunk: false,
      anim: rand(6), stun: 0, stealCd: 0, contested: false,
      aiT: rand(0.5), driveT: 0, jx: 0, jy: 0, jitterT: 0, cutT: 0, inbounding: false,
      seed: rand(100), gx: undefined, gy: undefined, readT: 0, lagOff: 0, switchT: 0,
      st: { pts: 0, reb: 0, oreb: 0, ast: 0, stl: 0, blk: 0, to: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, gs: 0 },
    });
  }
  // Tip-off positions
  const tip = [[0, 32], [12, 40], [-12, 40], [-6, 44], [0, 45.6]];
  for (const p of g.players) {
    const [x, y] = tip[p.i];
    p.x = p.team === 0 ? x : -x; p.y = p.team === 0 ? y : 94 - y;
  }
  g.ctrl = team(0)[4]; // your center, for the jump ball
  mode = 'game'; paused = false;
}
const team = t => g.players.filter(p => p.team === t);
const holder = () => (g.ball.state === 'held' ? g.ball.holder : null);
const spotOf = p => { const [dx, d] = SPOTS[p.i]; return p.team === 0 ? [dx, 94 - d] : [-dx, d]; };
function nearestOpp(p) {
  let best = 99;
  for (const q of g.players) if (q.team !== p.team) best = Math.min(best, hdist(p, q));
  return best;
}
function setBanner(text, secs = 1.6) { g.banner = text; g.bannerT = secs; }

/* ================= 4. PLAYERS & AI ================= */
function camYawTarget() { return g.offense === 1 ? Math.PI : 0; }

function userControl(p, dt) {
  const ix = (down('right') ? 1 : 0) - (down('left') ? 1 : 0);
  const iy = (down('up') ? 1 : 0) - (down('down') ? 1 : 0);
  const yaw = camYawTarget(), fx = Math.sin(yaw), fy = Math.cos(yaw);
  let wx = fy * ix + fx * iy, wy = -fx * ix + fy * iy;
  const m = Math.hypot(wx, wy); if (m > 0) { wx /= m; wy /= m; }
  p.ix = wx; p.iy = wy;
  p.turbo = down('turbo') && m > 0; // his own bar runs it (see movePlayer)

  const b = g.ball, has = holder() === p;
  g.oopCand = has && p.state === 'free' && !p.inbounding && !(g.post && g.post.p === p) ? oopTarget(p) : null;
  if (has) {
    g.passTarget = (!(wx || wy) && g.playHint && g.playHint.team === p.team) ? g.playHint : pickPassTarget(p, wx, wy);
    if (p.inbounding) {
      p.ix = p.iy = 0; p.turbo = false;
      // the PASS tag sits on the man coming back for it (usually the PG) unless you aim elsewhere
      if (!(wx || wy) && !g.playHint && g.inbTo && g.inbTo.team === p.team && g.inbTo !== p) g.passTarget = g.inbTo;
    }
    if (g.post && g.post.p === p && p.state === 'free') {
      // --- in the post: back down, go to a move, or kick it out
      const hoop = HOOPS[p.team], d = hdist(p, hoop) || 1, ux = (hoop.x - p.x) / d, uy = (hoop.y - p.y) / d;
      const away = (wx || wy) && wx * ux + wy * uy < -0.5, dir = { x: wx, y: wy };
      p.postAway = away ? (p.postAway || 0) + dt : 0;
      if (p.postAway > 0.6) endPost(); // dribble out of the post
      else if (!p.pm) {
        if (hit('shoot')) startMove(p, down('turbo') ? 'under' : away || d > 12 ? 'fade' : 'hook', dir);
        else if (hit('post')) startMove(p, 'drop', dir);
        else if (hit('steal')) startMove(p, 'spin', dir);
        else if (hit('pass') && g.passTarget) doPass(p, g.passTarget);
      }
      p.turbo = false;
    } else if (p.state === 'free') {
      if (!p.dm && hit('post') && POST.enabled !== false && startPost(p)) { /* posting up */ }
      else if (g.oopCand && C.controls.oop && hit('oop')) throwOop(p, g.oopCand);
      else if (hit('shoot') && !p.inbounding) startShot(p);
      else if (hit('pass') && g.passTarget) doPass(p, g.passTarget);
      else if (hit('move')) userDribbleMove(p, wx, wy);    // dribble move
      else if (C.controls.screen && hit('screen') && !callPick(p, wx, wy)) flashMove(p, 'NO PICK');
    } else if (p.state === 'drive' && p.layMeter) {
      if (!down('shoot')) releaseShot(p);
    } else if (p.state === 'shoot') {
      if (!down('shoot')) releaseShot(p);
      else if (hit('pass') && g.passTarget) { p.state = 'air'; doPass(p, g.passTarget); }
    }
  } else {
    g.passTarget = null;
    const ih = holder();
    if (ih && ih.inbounding && ih.team === p.team && hit('pass')) { doPass(ih, p); g.swT = g.time; } // call for the inbound
    else if (hit('pass') && g.swT !== g.time) { // (once per press: the man you switch to is updated later this same frame) switch: first onto the man guarding the ball, press again for the next closest, and so on
      const again = g.swList && g.time - g.swT < 1.5; // a quick next press keeps going down the same list
      if (!again) {
        const h = holder(), mine = team(0).filter(q => q !== p), at = h || b;
        const onBall = h && h.team !== 0 ? mine.find(q => manOf(q) === h) : null; // whoever's assigned to the ball, else the closest
        g.swList = mine.sort((a, c) => (a === onBall ? -1 : c === onBall ? 1 : hdist(a, at) - hdist(c, at)));
        g.swList.push(p); g.swI = 0; // last stop: back to the man you started on
      } else g.swI++;
      const to = g.swList[g.swI % g.swList.length];
      g.swT = g.time;
      if (to && to !== p) { g.ctrl = to; SFX.menu(); }
    }
    if (hit('shoot') && p.z === 0 && p.state === 'free') jump(p);
    if (hit('steal')) trySteal(p);
    // DEFEND held: he guards his man by himself, the way the CPU would, and stays with whoever
    // he's assigned after a switch. Steal and block are still yours to press.
    p.autoD = C.controls.defend && down('defend') && g.offense === 1 && g.state === 'live' && p.state === 'free';
    if (p.autoD) aiPlayer(p, dt);
  }
}

function pickPassTarget(p, wx, wy) {
  let best = null, bs = -1e9;
  for (const m of team(p.team)) {
    if (m === p) continue;
    const dx = m.x - p.x, dy = m.y - p.y, d = Math.hypot(dx, dy) || 1;
    // with a direction held: the teammate that way; otherwise: the most open one
    const sc = (wx || wy) ? (dx * wx + dy * wy) / d * 10 - d * 0.05 : openScore(p, m) - d * 0.02;
    if (sc > bs) { bs = sc; best = m; }
  }
  return best;
}

function jump(p) { p.vz = T.jumpVel; p.state = 'air'; }

function trySteal(p) {
  if (p.stealCd > 0 || p.z > 0) return;
  p.stealCd = T.stealCooldown;
  const h = holder();
  swipe(p, h);
  if (!h || h.team === p.team || hdist(p, h) > 3.4 || h.z > 0) return;
  const base = p === g.ctrl ? T.userStealChance : p.team === 1 ? T.cpuStealChance[g.diff] : 0.03;
  if (Math.random() < base * p.d.steal / 7 * clamp(1 + (6 - h.d.handle) * 0.08, 0.6, 1.4) * (1 + tiredK(h) * 0.5)) { stat(p, 'stl'); stat(h, 'to'); giveBall(p); SFX.steal(); setBanner('STEAL!', 0.9); }
  else p.stun = 0.25;
}

function aiPlayer(p, dt) {
  const running = g.state === 'dead' && g.nextOff >= 0; // dead ball: everyone heads the other way
  const b = g.ball, off = running ? g.nextOff : g.offense;
  p.turbo = false;
  if (holder() !== p) { p.clutchWait = 0; p.clutchHold = 0; }
  if (g.ft) { const [x, y] = ftSpot(p); p.turbo = Math.hypot(p.x - x, p.y - y) > 8; steerTo(p, x, y, dt); return; }
  if (g.state !== 'live' && !running) { p.ix = p.iy = 0; return; }
  if (running && g.inbPlan && g.inbPlan.p === p) { p.turbo = true; steerTo(p, g.inbPlan.x, g.inbPlan.y, dt); return; }
  let tx = p.x, ty = p.y;

  if (off >= 0) {
    if (p.team === off) {
      const pt = playTarget(p);
      const ih = holder();
      const scripted = g.play && g.play.pl.kind === 'inbound'; // an inbound play makes its own pass
      const PO = g.post && g.post.p.team === off && !running ? g.post : null;
      if (p.inbounding) { tx = p.x; ty = p.y; if (p.team === 0 && g.ctrl && g.ctrl.team === 0 && g.ctrl !== p) { if (g.inbT > 5) doPass(p, g.ctrl); } else if (p !== g.ctrl && !scripted) inboundRead(p); } // yours waits for your call (5 s: he hits you anyway)
      else if (p.oopRun && b.oop) { tx = b.oop.catch.x; ty = b.oop.catch.y; p.turbo = true; } // go get the lob
      else if (g.pnr && g.pnr.s === p && !running) { [tx, ty] = pnrScreener(p); }
      else if (p.screenSet > 0) { tx = p.x; ty = p.y; } // holding a screen from a play
      else if (PO && PO.p === p) {
        // --- posting up (CPU): back him down and go to work
        if (p !== g.ctrl) [tx, ty] = cpuPost(p, dt);
      } else if (PO && PO.spots.has(p)) {
        // --- 5-out: everyone else spaces to the arc so the post has the paint to himself
        const sp = PO.spots.get(p);
        tx = sp[0] + Math.sin(g.time * 0.6 + p.seed) * 1.2; ty = sp[1];
        p.turbo = hdist(p, { x: tx, y: ty }) > 8;
      }
      else if (ih && ih.inbounding && !scripted && p === (g.inbTo && g.inbTo.team === p.team && g.inbTo !== ih ? g.inbTo : nearestTo(p.team, ih, ih))) {
        // --- the point guard (usually) comes back to take the inbound pass, facing up court
        tx = clamp(ih.x * 0.6, -18, 18); ty = ih.y + sign(off) * 11; p.turbo = true;
      } else if (g.fast && g.fast.t === off && !running) {
        // --- fast break: the ball handler attacks the rim, two fill the wing lanes ahead of
        // him and cut to the basket, the rest trail at the top for a kick-out
        const hoop = HOOPS[off], s = sign(off), lane = g.fast.lanes.indexOf(p);
        if (holder() === p) { if (p !== g.ctrl) [tx, ty] = cpuBallHandler(p, dt, tx, ty); }
        else if (lane >= 0) {
          const side = lane ? 1 : -1, wy = hoop.y - s * 14, ih2 = holder();
          const cut = hdist(p, { x: side * 16, y: wy }) < 6 || (ih2 && hdist(ih2, hoop) < 22) || fromBaseline(off, p.y) < 14;
          tx = cut ? side * 5 : side * 16; ty = cut ? hoop.y - s * 4 : wy;
        } else { tx = (p.i % 2 ? 9 : -9); ty = hoop.y - s * 26; }
        p.turbo = true;
      } else if (pt) {
        // --- running a play: follow the script, but still read the defense
        [tx, ty] = pt;
        if (g.play.pl.kind === 'full' && holder() !== p && fromBaseline(off, p.y) > 44 &&
            fromBaseline(off, ty) > fromBaseline(off, p.y) - 3) {
          ty = p.y + sign(off) * 4; // full court, still in the back court: keep heading up the floor, never back
        }
        p.turbo = Math.hypot(tx - p.x, ty - p.y) > 7;
        if (holder() !== p) [tx, ty] = spaceOut(p, tx, ty, dt, true); // a play can send a man through, not park him there
        if (holder() === p && p !== g.ctrl && !cpuMaybePost(p, dt * 1.5) && !cpuRead(p, dt, true) && p.team === 1 && !g.pnr && fromBaseline(p.team, p.y) < 36 && Math.random() < dt * (PNR.cpuChance ?? 0.5) * 0.4) callPick(p);
      } else {
        // --- freelance: hold a spot, drift a little, cut now and then
        p.jitterT -= dt;
        if (p.jitterT <= 0) {
          p.jitterT = rand(2, 4.5); p.jx = rand(-4, 4); p.jy = rand(-4, 4);
          if (Math.random() < 0.18 && p.i > 0 && !team(off).some(m => m !== p && inPaint(off, m.x, m.y))) p.cutT = 1.4;
        }
        [tx, ty] = spotOf(p); tx += p.jx; ty += p.jy;
        if (hdist(p, { x: tx, y: ty }) > 10) p.turbo = true; // sprint up the floor, ease off near the spot
        if (p.cutT > 0) { p.cutT -= dt; tx = HOOPS[off].x + p.jx; ty = HOOPS[off].y - sign(off) * 5; }
        if (holder() === p) [tx, ty] = cpuBallHandler(p, dt, tx, ty);
        else [tx, ty] = spaceOut(p, tx, ty, dt);
      }
      if (g.pnr && g.pnr.h === p && p !== g.ctrl && holder() === p && !p.dm) { const t2 = pnrHandler(p); if (t2) [tx, ty] = t2; }
      if (b.state === 'pass' && b.target === p) { tx = p.x; ty = p.y; }
    } else {
      const man = manOf(p), hoop = HOOPS[off], h = holder();
      const zt = p.autoD ? null : defTarget(p), PO = g.post && g.post.p.team === off && !running ? g.post : null;
      if (p.screened && p.screened.by && man) {
        // --- caught on a screen: fight around it to get back to your man
        const sc = p.screened.by, dx = man.x - sc.x, dy = man.y - sc.y, d = Math.hypot(dx, dy) || 1;
        tx = sc.x + dx / d * 2.6; ty = sc.y + dy / d * 2.6; p.turbo = true;
      } else if (g.pnr && g.pnr.showT > 0 && p === g.pnr.sd && g.pnr.h === holder()) {
        // --- show on the ball handler coming off the screen, then get back to the screener
        const hh = g.pnr.h, hp = HOOPS[off], d = hdist(hh, hp) || 1;
        tx = hh.x + (hp.x - hh.x) / d * 3 + (g.pnr.s.x - hh.x) * 0.25; ty = hh.y + (hp.y - hh.y) / d * 3 + (g.pnr.s.y - hh.y) * 0.25; p.turbo = true;
      } else if (PO && p === PO.def && !PO.p.pm) {
        // --- post defense: body up, chest on his back, between him and the rim
        const pp = PO.p, dd = hdist(pp, hoop) || 1;
        const lean = 1.15 + (8 - postDef(p)) * 0.06; // leaning into him; good defenders give up less ground
        tx = pp.x + (hoop.x - pp.x) / dd * lean; ty = pp.y + (hoop.y - pp.y) / dd * lean; p.turbo = false;
      } else if (PO && p === PO.dbl) {
        // --- double team: come from the middle and trap the post
        const pp = PO.p, dd = hdist(pp, hoop) || 1, ux = (hoop.x - pp.x) / dd, uy = (hoop.y - pp.y) / dd;
        let lx = -uy, ly = ux; if (lx * -pp.x < 0) { lx = -lx; ly = -ly; } // the middle side
        tx = pp.x + ux * 0.6 + lx * 2.1; ty = pp.y + uy * 0.6 + ly * 2.1; p.turbo = true;
      } else if (zt) {
        // --- defensive set from the playbook (zone, press, help spots)
        [tx, ty] = zt;
        p.turbo = Math.hypot(tx - p.x, ty - p.y) > 8;
      } else if (!p.autoD && g.helpers.includes(p) && h) {
        // --- help: slide into the driver's path between him and the rim (the second helper sits deeper)
        let nx = hoop.x - h.x, ny = hoop.y - h.y; const d = Math.hypot(nx, ny) || 1;
        const k = g.helpers.indexOf(p), dist = Math.min(k ? 6 : 2.8, d * (k ? 0.75 : 0.45));
        const side = k ? (p.x > h.x ? 1.5 : -1.5) : 0;
        tx = h.x + nx / d * dist - ny / d * side; ty = h.y + ny / d * dist + nx / d * side; p.turbo = true;
      } else {
        // --- man-to-man: stay attached to your man, between him and the hoop.
        // Read where he is going, sit tight one pass away, sag off when far from the ball.
        const mx = man.x + man.vx * 0.22, my = man.y + man.vy * 0.22;
        let nx = hoop.x - mx, ny = hoop.y - my; const d = Math.hypot(nx, ny) || 1; nx /= d; ny /= d;
        const bD = hdist(b, hoop) || 1, myD = hdist(p, hoop);
        const transition = running || g.possT < 6 || fromBaseline(off, b.y) > 40;
        if (transition && !p.autoD && bD > 8 && myD > bD - 2) {
          // --- get back: the ball is between me and my basket. Sprint to a spot below the ball
          // (toward the rim, shaded to my man's side) before picking him up.
          const r = clamp(bD - 7, 3, 32), ux = (b.x - hoop.x) / bD, uy = (b.y - hoop.y) / bD;
          tx = clamp(hoop.x + ux * r + (man.x - b.x) * 0.35, -22, 22); ty = hoop.y + uy * r;
        } else if (d > 40 && !(h === man)){ tx = hoop.x - nx * 34; ty = hoop.y - ny * 34; p.turbo = d > 50; } // get back, don't chase into the backcourt
        else {
          const hot = (man.heat || 0) >= 2; // face-guard the hot shooter
          const gap = (h === man ? 2.8 : clamp(2.8 + hdist(man, b) * 0.1, 3.2, 6.5)) * (cbOn(p) ? 0.85 : 1) * (hot ? (h === man ? 0.85 : 0.55) : 1);
          const lean = h === man || hot ? 0 : 0.14;
          // DEFEND held: stay attached to him, a step off toward the rim, whether he has the ball or not
          const tg = p.autoD ? (h === man ? 2.8 : 3) : gap, ln = p.autoD ? 0.04 : lean;
          tx = mx + nx * tg + (b.x - mx) * ln; ty = my + ny * tg + (b.y - my) * ln;
        }
        p.turbo = hdist(p, { x: tx, y: ty }) > (p.autoD ? 4 : 5);
      }
      const CV = g.cover || {}, hoopD = HOOPS[off];
      if (CV.closer === p && b.target) {
        // --- closeout: sprint at the catch, chop the feet, land a step off him toward the rim
        const c = b.target, dc = hdist(c, hoopD) || 1; tx = c.x + (hoopD.x - c.x) / dc * 3; ty = c.y + (hoopD.y - c.y) / dc * 3; p.turbo = true;
      } else if (CV.contest === p && h) {
        // --- the shot's going up: run at him, hand up
        const dc = hdist(h, hoopD) || 1; tx = h.x + (hoopD.x - h.x) / dc * 1.4; ty = h.y + (hoopD.y - h.y) / dc * 1.4; p.turbo = true;
      } else if (CV.pickup === p && h) {
        // --- nobody's on the ball: pick him up, between him and the rim
        const dc = hdist(h, hoopD) || 1, gap = cbOn(p) ? 2.4 : 2.9; tx = h.x + (hoopD.x - h.x) / dc * gap; ty = h.y + (hoopD.y - h.y) / dc * gap; p.turbo = hdist(p, h) > 5;
      }
      const onBall = h && h.team === off && (zt ? hdist(p, h) < 5 : h === man || g.helpers.includes(p) || CV.pickup === p);
      if (onBall && !p.autoD && !h.inbounding && hdist(p, h) < 3.2 && p.stealCd <= 0 && Math.random() < dt * (PO && h === PO.p ? 0.2 : 0.6) * (cbOn(p) ? 1.6 : 1)) trySteal(p);
      if (h && !p.autoD && (onBall || CV.contest === p) && (h.state === 'shoot' || h.state === 'drive') && !p.contested && p.z === 0 && hdist(p, h) < (CV.contest === p ? 4.5 : 6)) {
        p.contested = true;
        const ch = (p.team === 1 ? T.cpuContest[g.diff] : 0.55) + (p.d.perim - 6) * 0.03 + (cbOn(p) ? (T.comebackContest ?? 0.2) : 0) + ((h.heat || 0) >= 2 ? 0.2 : 0);
        if (Math.random() < ch) jump(p);
      }
    }
  }
  // --- shot in the air: crash the boards
  if (b.state === 'shot') {
    const hoop = b.hoop;
    if (hdist(p, hoop) < 22 && !(p.team === b.shooter.team && p.i <= 1 && hdist(p, hoop) > 9)) {
      tx = hoop.x + (p.i - 2) * 2.2 + (p.team ? 0.8 : -0.8);
      ty = hoop.y - sign(b.shooter.team) * (4 + (p.i % 2) * 2);
    }
  }
  // --- loose ball: the two closest on each team go get it
  if (b.state === 'loose' && g.chasers.has(p)) {
    tx = b.x + b.vx * 0.25; ty = b.y + b.vy * 0.25;
    if (p.z === 0 && p.state === 'free' && hdist(p, b) < 3 && b.z > 8.5 && b.z < 13 && b.vz < 0) jump(p);
  }
  steerTo(p, tx, ty, dt);
}

// Smooth, human-looking movement toward a goal: the goal itself glides (no snapping),
// players ease in as they arrive, and nobody stands perfectly still while waiting.
/* Off-ball spacing: one man in the paint at a time (a cutter, or a big for a moment), nobody parks
   there, nobody stands where a driver is going, and no two teammates stand on top of each other. */
const SPACE_SLOTS = [[21.5, 4], [-21.5, 4], [17, 21], [-17, 21], [0, 27], [12, 17], [-12, 17], [21, 12], [-21, 12]];
function inPaint(t, x, y) { return Math.abs(x) < 8.5 && fromBaseline(t, y) < 19.5; }
function spaceOut(p, tx, ty, dt, scripted) {
  const t = p.team, h = holder(), mates = team(t).filter(m => m !== p);
  p.paintT = inPaint(t, p.x, p.y) ? (p.paintT || 0) + dt : 0;
  const crowd = mates.some(m => inPaint(t, m.x, m.y) || m.cutT > 0 || (m === h && m.driveT > 0));
  if (inPaint(t, tx, ty) && (scripted ? crowd && p.paintT > 1.5 : crowd || p.paintT > 2.2)) {
    p.cutT = 0;
    let best = null, bd = 1e9;
    for (const [sx, sd] of SPACE_SLOTS) {
      const x = t === 0 ? sx : -sx, y = t === 0 ? 94 - sd : sd;
      if (mates.some(m => Math.hypot(m.x - x, m.y - y) < 8)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = [x, y]; }
    }
    if (best) { [tx, ty] = best; p.turbo = bd > 8; }
  }
  if (!scripted) for (const m of mates) { // give each other room
    const dx = tx - m.x, dy = ty - m.y, d = Math.hypot(dx, dy);
    if (d < 8 && d > 0.01) { const k = (8 - d) / d * 0.6; tx += dx * k; ty += dy * k; }
  }
  return [tx, ty];
}

function steerTo(p, tx, ty, dt) {
  const idle = Math.hypot(tx - p.gx, ty - p.gy) < 1.5 && holder() !== p && !p.inbounding;
  if (idle && g.state === 'live') { // shift weight, take a step, stay alive
    const amp = p.team === g.offense ? 1.3 : 0.7;
    tx += Math.sin(g.time * 0.9 + p.seed) * amp; ty += Math.cos(g.time * 0.7 + p.seed * 1.7) * amp;
  }
  if (!p.inbounding) { tx = clamp(tx, -24.2, 24.2); ty = clamp(ty, 0.8, 93.2); }
  if (p.gx === undefined || Math.hypot(tx - p.gx, ty - p.gy) > 30) { p.gx = tx; p.gy = ty; }
  const sm = Math.min(1, dt * (PB.goalSmoothing || 7));
  p.gx += (tx - p.gx) * sm; p.gy += (ty - p.gy) * sm;
  const dx = p.gx - p.x, dy = p.gy - p.y, d = Math.hypot(dx, dy);
  if (d < 0.35) { p.ix = p.iy = 0; return; }
  const k = Math.min(1, Math.pow(d / 4, 0.75)) / d; // ease in over the last few feet
  p.ix = dx * k; p.iy = dy * k;
}

// Is the straight line from p to "to" free of defenders? tMin skips defenders right next to p.
function laneClear(p, to, radius = 3.5, tMin = 0) {
  const dx = to.x - p.x, dy = to.y - p.y, len2 = dx * dx + dy * dy || 1;
  for (const q of g.players) {
    if (q.team === p.team) continue;
    const t = clamp(((q.x - p.x) * dx + (q.y - p.y) * dy) / len2, tMin, 1);
    if (Math.hypot(p.x + dx * t - q.x, p.y + dy * t - q.y) < radius) return false;
  }
  return true;
}
function bestPass(p) {
  const hoop = HOOPS[p.team]; let best = null, bs = 2;
  for (const m of team(p.team)) {
    if (m === p) continue;
    let sc = nearestOpp(m) - hdist(m, hoop) * 0.08 + rand(2);
    if (!laneClear(p, m, 2.2, 0.25)) sc -= 5;
    if (sc > bs) { bs = sc; best = m; }
  }
  return best;
}
// How good a pass to m is right now: space around him, a clean lane, and a scoring spot.
function openScore(p, m) {
  if (m === p || m.z > 1 || !laneClear(p, m, 2.4, 0.2)) return -99;
  const dHoop = hdist(m, HOOPS[p.team]);
  let s = nearestOpp(m);
  if (dHoop < 8) s += 2.5;          // cutter at the rim
  else if (dHoop > 27) s -= 5;      // too far out to hurt anyone
  if (hdist(p, m) > 40) s -= 3;     // long passes get picked off
  return s;
}

// How hard a CPU team pushes to score: 0 (normal) to about 1.5 (way behind, or behind late)
// The CPU trailing by comebackDeficit or more plays better (shots, contests, steals, reading moves, effort)
/* Clutch time (the CPU only): the last period or overtime, under clutchSeconds left, the CPU behind
   or tied. The ball goes to its best shooter (3PT, then MID); down 3 or more he gets to the arc and
   lets threes fly. Returns null when it isn't clutch time. */
const shotRank = q => q.d.three + q.d.mid * 0.3 + (q.fat || 0) * -2;
function clutchCpu() {
  if (T.clutch === false || g.state === 'tip') return null;
  const down = g.score[0] - g.score[1];
  if (g.quarter < C.rules.quarters || g.clock > (T.clutchSeconds ?? 60) || down < 0) return null;
  const star = team(1).reduce((a, b) => shotRank(b) > shotRank(a) ? b : a);
  if (!g.clutchShown && g.state === 'live') { g.clutchShown = true; setBanner(`CLUTCH TIME  ·  THE BALL GOES TO ${lastName(star.d.name).toUpperCase()}`, 1.8); }
  // a three only when it takes one: short on time, or too far behind for twos to catch up
  return { down, star, need3: down >= (T.clutchThreeDown ?? 3) && (g.clock < 15 || down >= 7) };
}
function cpuComeback() { return (T.comebackDeficit ?? 10) > 0 && g.score[0] - g.score[1] >= (T.comebackDeficit ?? 10); }
const cbOn = p => p.team === 1 && !!g.comeback;
/* CPU scorer types, from ratings (0 = none, 1 = elite). tendencyStrength in config.js scales both.
   shooterK: 3PT 7+ — hunts threes, pulls up off picks, takes them a step deeper
   slashK:   DNK and INS 7+ — attacks the rim, drives off picks, posts up and gets fed inside */
const shooterK = p => p.team === 1 ? clamp((p.d.three - 5) / 4, 0, 1) * (T.tendencyStrength ?? 1) : 0;
// the CPU's elite shooters (3PT 8+; full effect at 10) get an easier three: cpuEliteShooterBoost in config.js
const eliteK = p => p.team === 1 && p !== g.ctrl ? clamp((p.d.three - 7) / 3, 0, 1) * (T.cpuEliteShooterBoost ?? 1) : 0;
/* CPU guards (PG, SG) score off the dribble, each habit only from a high rating (0 below 7, full at 9):
   h: HND -> more dribble moves, more ankle breakers · t: 3PT -> step-backs and pull-up threes off moves
   l: LAY and SPD -> drives to the rim and finishes. cpuGuardScoring in config.js scales all three. */
const NO_GK = { h: 0, t: 0, l: 0 };
const guardK = p => {
  if (p.team !== 1 || p.i > 1) return NO_GK;
  const s = T.cpuGuardScoring ?? 1, k = v => clamp((v - 6.5) / 2.5, 0, 1) * s;
  return { h: k(p.d.handle), t: k(p.d.three), l: k((p.d.layup + p.d.speed) / 2) };
};
const slashK = p => p.team === 1 ? clamp(((p.d.dunk + p.d.layup) / 2 - 6) / 4, 0, 1) * (T.tendencyStrength ?? 1) : 0;
/* Fatigue (p.fat, 0 fresh .. 1 gassed). Scoring, dunking, dribble moves and running on turbo
   (with the ball most of all) wear a player down; STA decides how fast. A tired player's turbo bar
   can't fill past 1 - fat (the dark part of the bar is locked), refills slower, and he shoots and
   handles worse. It wears off slowly: faster standing still or in a dead ball, a lot between quarters. */
const staK = p => 1.45 - (p.d.stamina ?? 6) * 0.09;              // STA 1: 1.36x the wear · STA 5: 1x · STA 10: 0.55x
function tire(p, amt) { if (p && T.fatigue !== false) p.fat = clamp((p.fat || 0) + amt * staK(p) * (T.fatigueRate ?? 1), 0, 1); }
const tiredK = p => clamp(((p.fat || 0) - 0.25) / 0.5, 0, 1);    // 0 until a quarter tired, 1 when fully gassed
const tbCap = p => 1 - (p.fat || 0) * 0.8;
function cpuAggro(t) {
  const def = g.score[1 - t] - g.score[t], late = g.quarter >= C.rules.quarters && g.clock < 120;
  return clamp((def - 4) / 10, 0, 1) + (late && def > 0 ? 0.5 : 0);
}
// Is a defender standing between him and the rim?
function walled(p) {
  const hoop = HOOPS[p.team], d = hdist(p, hoop) || 1, ux = (hoop.x - p.x) / d, uy = (hoop.y - p.y) / d;
  return team(1 - p.team).some(q => { const dx = q.x - p.x, dy = q.y - p.y, a = dx * ux + dy * uy; return a > 0 && a < 6 && Math.abs(dx * uy - dy * ux) < 2.6; });
}
// The CPU ball handler's reads, several times a second: open look -> shoot,
// open teammate -> pass. Returns true when it acted.
function cpuRead(p, dt, inPlay, rimOnly) {
  p.readT -= dt;
  if (p.readT > 0 || p.state !== 'free' || p.z > 0 || p.inbounding || g.ball.state !== 'held') return false;
  p.readT = rand(0.16, 0.3) * (p.team === 1 ? [1.5, 1, 0.75][g.diff] : 1) * (1.25 - p.d.iq * 0.04);
  const hoop = HOOPS[p.team], d = hdist(p, hoop), mine = nearestOpp(p);
  const isThree = d > 23.75 || Math.abs(p.x) > 22;
  if ((C.rules.shotClock && g.shotClock < 2.5) || g.clock < 1.5) { startShot(p); return true; }
  const ag = cpuAggro(p.team), rating = isThree ? p.d.three : p.d.mid;
  // coming off a pick to shoot: the defender's stuck on the screen, let it fly
  if (p.pullT > 0 && d > 15 && d < 28 && mine > 2.6 && Math.random() < 0.75) { p.pullT = 0; startShot(p); return true; }
  if (d < T.layupRange && mine > 2.5) { startShot(p); return true; }
  // at the rim with a man on him: go up strong more often than kicking it back out
  if (d < T.layupRange && Math.random() < 0.45 + (p.d.layup - 6) * 0.06 + (p.d.dunk - 6) * 0.03 + ag * 0.2) { startShot(p); return true; }
  // alley-oop: a finisher near the rim and a passer who can put it there
  if (OOP.enabled !== false) {
    const om = oopTarget(p);
    if (om && oopChance(p, om) > 0.5 && Math.random() < (OOP.cpuChance ?? 0.35) * [0.6, 1, 1.25][g.diff]) { throwOop(p, om); return true; }
  }
  // a guard with handles works his man first: a move into a step-back, a pull-up or a drive
  { const gk0 = guardK(p); if (!rimOnly && gk0.h > 0 && mine < 5.5 && d < 30 && Math.random() < gk0.h * 0.55 && cpuDribbleMove(p, d)) return true; }
  // the CPU hunts threes: a shooter behind the arc with a little room lets it fly
  const sk = shooterK(p);
  if (!rimOnly && p.team === 1 && isThree && d < 27 + sk * 1.5 && mine > 4 - (rating - 6) * 0.3 - ag - sk * 1.6 &&
      Math.random() < 0.2 * (T.cpuThreeBias ?? 1.5) * rating / 7 * (1 + sk * 2.2)) { startShot(p); return true; }
  // fast break / lane open: keep attacking the rim instead of giving it up
  if (rimOnly && !walled(p)) return false;
  const lk = Math.max(slashK(p), guardK(p).l);
  if (!rimOnly && d < 15 + lk * 9 && !walled(p) && p.driveT <= 0 && Math.random() < 0.55 + ag * 0.2 + lk * 0.3) { p.driveT = 1.4 + lk * 0.4; return false; }
  const openNeed = 5.5 - ag * 1.5 - (rating - 6) * 0.3;          // good shooters (and teams playing catch-up) need less room
  const tb3 = isThree && p.team === 1 ? (T.cpuThreeBias ?? 1.5) * (1 + shooterK(p) * 0.8) : 1; // the CPU likes the three
  if (!rimOnly && d < 25.5 + (isThree ? (tb3 > 1 ? 2 : 0) + (ag > 0.5 ? 3 : 0) : 0) && mine > openNeed - (tb3 > 1 ? 0.8 : 0) && Math.random() < (0.5 + (rating - 5) * 0.08 + (p.d.iq - 6) * 0.03 + ag * 0.2) * tb3) { startShot(p); return true; }
  if (!rimOnly && mine < 7 && Math.random() < 0.45 + guardK(p).h * 0.4 && cpuDribbleMove(p, d)) return true; // shake the man on him
  let best = null, bs = inPlay ? 7.5 : 6.5;
  for (const m of g.players) {
    if (m.team !== p.team) continue;
    const sc = openScore(p, m);
    if (sc > bs) { bs = sc; best = m; }
  }
  // only give it up when a teammate is clearly more open (scorers and teams that are behind hold it more)
  const gk = guardK(p);
  const margin = 2.5 + ag * 2 + Math.max(0, (p.d.mid + p.d.three + p.d.inside) / 3 - 6) * 0.6 - (inPlay ? 0.5 : 0) + Math.max(gk.h, gk.t, gk.l) * 2;
  if (best && bs > mine + margin) { doPass(p, best); return true; }
  if (!rimOnly && postFeed(p, 0.3)) return true;
  return false;
}
// Throw it into the post: a big near the block with a clean passing lane.
function postFeed(p, chance) {
  chance *= 1 + Math.max(0, ...team(p.team).filter(m => m !== p && isBig(m)).map(slashK)); // a big who scores inside gets fed more
  if (POST.enabled === false || g.post || isBig(p) || Math.random() > chance) return false;
  const hoop = HOOPS[p.team];
  const big = team(p.team).find(m => m !== p && isBig(m) && hdist(m, hoop) > 4 && hdist(m, hoop) < 15 && laneClear(p, m, 2.2, 0.25));
  if (!big) return false;
  doPass(p, big); big.wantPost = 1.5; // he'll post up on the catch
  return true;
}

function cpuBallHandler(p, dt, tx, ty) {
  const hoop = HOOPS[p.team], d = hdist(p, hoop);
  if (p.dm) return [p.x, p.y]; // mid-move: the move drives his feet
  const CL = p.team === 1 && !p.inbounding ? clutchCpu() : null;
  if (CL) {
    if (g.play && g.play.team === 1) { g.play = null; g.playHint = null; } // drop the set
    // one clock for the whole trip (passing it around doesn't reset it): by 3.5 s the ball's going up
    const st = CL.star, pt = g.fcT || 0, rush = pt > 3.5, late = rush || g.clock < 6 || (C.rules.shotClock && g.shotClock < 5);
    p.readT = Math.min(p.readT, 0.08); p.aiT = Math.min(p.aiT, 0.15); // clutch: read the floor right away
    const back = fromBaseline(p.team, p.y) > 40;
    if (back) { p.turbo = true; p.clutchHold = 0; } else p.clutchHold = (p.clutchHold || 0) + dt;
    if (p !== st && !late && pt < 3 && (p.clutchWait || 0) < 0.7) { // get it to him fast; if he's locked up, make a play instead
      p.clutchWait = (p.clutchWait || 0) + dt;
      const easy = !CL.need3 && d < T.layupRange && nearestOpp(p) > 4;
      if (!easy) {
        if (p.state === 'free' && p.z === 0 && st.z <= 1 && laneClear(p, st, 2.4, 0.2) && (nearestOpp(st) > 2.2 || p.clutchWait > 0.3)) { p.clutchWait = 0; doPass(p, st); return [tx, ty]; }
        if (back) { p.clutchWait = 0; return [clamp(p.x * 0.5, -14, 14), hoop.y - sign(p.team) * 26]; } // push it up the floor
        return [p.x + (st.x - p.x) * 0.25, p.y + (st.y - p.y) * 0.25]; // move toward him for a clean lane
      }
    } else if (p === st && !CL.need3 && !back && p.state === 'free' && p.z === 0 && !p.dm) {
      // the star with the ball, a two will do: size him up for a beat, then go — no dribbling out the clock
      const room = nearestOpp(p), hurry = p.clutchHold > 0.8 || late;
      if (d < T.layupRange) { startShot(p); return [p.x, p.y]; }
      if (d < 26 && room > 3 && Math.random() < dt * 6) { startShot(p); return [p.x, p.y]; }
      if (hurry) {
        if ((p.clutchHold > 2 || rush) && d < 28) { startShot(p); return [p.x, p.y]; }
        if (d >= 28) { p.driveT = Math.max(p.driveT, 0.6); } // too far out: get downhill first
        if (p.driveT <= 0 && laneClear(p, hoop) && Math.random() < dt * 3) p.driveT = 1.4;
        else if (p.driveT <= 0 && Math.random() < dt * 2.5 && cpuDribbleMove(p, d)) { if (p.dm) p.dm.after = 'shoot'; return [p.x, p.y]; }
      }
    } else if (CL.need3 && fromBaseline(p.team, p.y) <= 40 && p.state === 'free' && p.z === 0) {
      const isThree = d > 23.75 || Math.abs(p.x) > 22, room = nearestOpp(p);
      p.driveT = 0;
      if (!isThree) p.arcT = 0.6; // back out to the line: a two doesn't do it
      else if (d < 28 && (room > 2.5 || late || p.clutchHold > 1.6 || Math.random() < dt * 2)) { startShot(p); return [p.x, p.y]; }
      else if (room <= 2.5 && Math.random() < dt * 4 && cpuDribbleMove(p, d)) { if (p.dm) p.dm.after = 'shoot'; return [p.x, p.y]; } // make room, then fire
      if (p.arcT > 0) { p.arcT -= dt; p.turbo = true; const u = d || 1; return [clamp(hoop.x + (p.x - hoop.x) / u * 25.2, -22.5, 22.5), clamp(hoop.y + (p.y - hoop.y) / u * 25.2, 1, 93)]; }
      return [p.x + (Math.random() - 0.5) * 2, p.y]; // jab around at the line, waiting for a window
    } else if (rush && !back && p.state === 'free' && p.z === 0 && !p.dm) {
      // a long trip: whoever has it now goes — a two (or three when it takes one), never a reset
      const isThree = d > 23.75 || Math.abs(p.x) > 22;
      if (d < T.layupRange || (d < 28 && (!CL.need3 || isThree))) { startShot(p); return [p.x, p.y]; }
      if (CL.need3) { p.arcT = 0.4; const u = d || 1; return [clamp(hoop.x + (p.x - hoop.x) / u * 25.2, -22.5, 22.5), clamp(hoop.y + (p.y - hoop.y) / u * 25.2, 1, 93)]; }
      p.driveT = Math.max(p.driveT, 0.8);
    }
  }
  if (p.wantPost > 0 && cpuMaybePost(p, 1)) return [tx, ty];
  if (g.fast && g.fast.t === p.team) {
    // fast break: straight at the rim, finish it, or dump it to an open runner
    if (d < T.layupRange && p.state === 'free' && p.z === 0) { startShot(p); return [tx, ty]; }
    if (cpuRead(p, dt, true, true)) return [tx, ty];
    p.turbo = true;
    return [hoop.x + clamp(p.x * 0.15, -3, 3), hoop.y - sign(p.team) * 2];
  }
  if (cpuRead(p, dt, false)) return [tx, ty];
  { const sk = shooterK(p), lk = slashK(p), want = Math.max(sk, lk);
    if (!CL && !g.pnr && (!g.play || Math.random() < 0.4 + want * 0.4) && PNR.enabled !== false && fromBaseline(p.team, p.y) < 36 &&
        !(sk >= lk && sk > 0 && d < 21) && Math.random() < dt * (PNR.cpuChance ?? 0.5) * (1 + want * 1.8) && callPick(p))
      g.pnr.intent = sk > 0 && sk >= lk ? 'pull' : lk > 0 ? 'drive' : null; }
  if (fromBaseline(p.team, p.y) > 40 && p.driveT <= 0) {
    // back court: push the ball up the floor at speed, not a walk (and shake a man who picks him up)
    tx = clamp(p.x * 0.5, -14, 14); ty = hoop.y - sign(p.team) * 26; p.turbo = true;
    if (Math.random() < dt * 0.9 && cpuDribbleMove(p, d)) return [tx, ty];
    return [tx, ty];
  }
  if (p.driveT > 0) {
    p.driveT -= dt; tx = hoop.x; ty = hoop.y - sign(p.team) * 2; p.turbo = true;
    // a big walling off the rim from 8-14 ft: float it over him (more often for a good INS)
    if (d > 8 && d < 14 && p.state === 'free' && p.z === 0 && walled(p) && Math.random() < dt * clamp(3 + (p.d.inside - 6) * 0.8, 0.6, 7)) { startShot(p, 'float'); return [tx, ty]; }
    const q = ballDefender(p); // a defender sitting in the lane: try to shake him
    if (q && hdist(p, q) < 3.5 && d > 9 && Math.random() < dt * (1.5 + guardK(p).h * 2.5) && cpuDribbleMove(p, d)) return [tx, ty];
  }
  if (p.arcT > 0) { // stepping out to the three-point line
    p.arcT -= dt; const u = (hdist(p, hoop) || 1);
    return [clamp(hoop.x + (p.x - hoop.x) / u * 25.2, -22.5, 22.5), clamp(hoop.y + (p.y - hoop.y) / u * 25.2, 1, 93)];
  }
  p.aiT -= dt;
  if (p.team === 1 && p.state === 'free' && p.z === 0 && d > 16 && d < 23 && Math.abs(p.x) < 21 && p.d.three >= 5 && !p.dm && p.driveT <= 0 &&
      Math.random() < dt * 0.9 * (T.cpuThreeBias ?? 1.5) * (p.d.three - 3) / 5 * (1 + shooterK(p) * 2.5)) p.arcT = 0.7;
  if (p.state === 'free' && p.z === 0 && p.aiT <= 0) {
    p.aiT = rand(0.35, 0.65);
    const open = nearestOpp(p), isThree = d > 23.75 || Math.abs(p.x) > 22;
    if ((C.rules.shotClock && g.shotClock < 2.5) || g.clock < 1.5) startShot(p);
    else if (d < T.layupRange) startShot(p);
    else if (d < 27) {
      if (cpuMaybePost(p, (POST.cpuPostChance ?? 0.45) * (1 + slashK(p)))) return [tx, ty];
      if (postFeed(p, 0.5)) return [tx, ty];
      if (slashK(p) > 0 && laneClear(p, hoop) && Math.random() < slashK(p) * 0.6) { p.driveT = 1.6; return [tx, ty]; }
      if (Math.random() < 0.5 + guardK(p).h * 0.35 && cpuDribbleMove(p, d)) return [tx, ty];
      const rating = isThree ? p.d.three : p.d.mid;
      const ag = cpuAggro(p.team);
      const want = (open > 4.5 ? 0.62 : open > 3 ? 0.25 : 0.05 * (11 - p.d.iq) / 5) * (rating / 7) * (isThree ? (p.team === 1 ? (T.cpuThreeBias ?? 1.5) * (1 + shooterK(p)) : 0.8) + ag * 0.3 : 1) * (1 + ag * 0.5);
      if (Math.random() < want) startShot(p);
      else if (laneClear(p, hoop) && Math.random() < 0.6 + ag * 0.2) p.driveT = 1.6;
      else if (Math.random() < 0.25 - ag * 0.1) { const m = bestPass(p); if (m) doPass(p, m); }
    } else if (g.shotClock < 16 && Math.random() < 0.25) { const m = bestPass(p); if (m) doPass(p, m); }
  }
  return [clamp(tx, -24, 24), clamp(ty, 1, 93)];
}

function movePlayer(p, dt) {
  if (p.stun > 0) p.stun -= dt;
  if (p.stealCd > 0) p.stealCd -= dt;
  if (p.bump > 0) p.bump -= dt;
  if (p.flashT > 0) p.flashT -= dt;
  if (p.dmCd > 0) p.dmCd -= dt;
  if (p.burstT > 0) p.burstT -= dt;
  if (p.reachT > 0) p.reachT -= dt;
  if (p.pullT > 0) p.pullT -= dt;
  if (p.screenSet > 0) { p.screenSet -= dt; if (p.screenSet <= 0 && p.pose === 'screen') p.pose = null; }
  if (p.screened) { p.screened.t -= dt; if (p.screened.t <= 0) p.screened = null; }
  if (p.fallT > 0) { p.fallT -= dt; p.stun = Math.max(p.stun, 0.05); if (p.fallT <= 0) { p.flat = false; p.fallT0 = 0; } } // on the floor
  if (p.joltT > 0) p.joltT -= dt;
  if (p.dm) runDribbleMove(p, dt);
  if (p.heat > 0) p.heat = Math.max(0, p.heat - dt / (T.heatSeconds ?? 50)); // the hot hand cools
  // stamina: his own turbo bar. STA sets how long it lasts and how fast it comes back; run it
  // dry and he can't turbo again until it's back to a quarter.
  { const sta = p.d.stamina ?? 6;
    const last = (T.turboSeconds ?? 4) * (0.5 + sta * 0.1), back = (T.turboRecharge ?? 7) * (1.3 - sta * 0.06);
    if (p.tb === undefined) p.tb = 1;
    if (p.tb <= 0) { if (!p.tbOut) tire(p, 0.04); p.tbOut = true; } else if (p.tb >= Math.min(0.25, tbCap(p) - 0.02)) p.tbOut = false;
    if (p.tbOut) p.turbo = false;
    const using = p.turbo && Math.hypot(p.ix || 0, p.iy || 0) > 0.1, cap = tbCap(p);
    p.tb = clamp(p.tb + (using ? -dt / last : dt / (back * (1 + (p.fat || 0) * 1.5))), 0, Math.max(cap, using ? 0 : Math.min(p.tb, 1)));
    if (p.tb > cap) p.tb = Math.max(cap, p.tb - dt * 0.5); // the locked part closes in
    // wear: turbo (more with the ball), and just carrying it
    const hasB = holder() === p;
    if (g.state === 'live' && using) tire(p, dt * (hasB ? 0.035 : 0.018));
    else if (g.state === 'live' && hasB) tire(p, dt * 0.004);
    // and rest: slow on the move, quicker standing still, quickest in a dead ball
    if (!using && p.fat > 0) {
      const sp = Math.hypot(p.vx, p.vy), rest = (0.6 + sta * 0.08) * (T.fatigueRecovery ?? 0.012);
      p.fat = Math.max(0, p.fat - dt * rest * (g.state !== 'live' || g.ft ? 3 : sp < 1.5 ? 2.2 : 1));
    }
    const tk = tiredK(p);
    if (tk > 0.55 && !p.gassedT && p.team !== undefined) { p.gassedT = 1; flashMove(p, 'GASSED'); }
    if (tk < 0.2) p.gassedT = 0; }
  // turbo kicks in harder for faster players: SPD 5 gets turboBoost, each SPD point adds turboPerSpeed
  const turboMult = q => Math.max(1.05, T.turboBoost + (q.d.speed - 5) * (T.turboPerSpeed ?? 0.05));
  const has = holder() === p;
  const posting = g.post && g.post.p === p && !p.pm;
  const max = T.runSpeed * (0.82 + p.d.speed * 0.03) * (1 - tiredK(p) * 0.08) * (has ? T.dribbleSlow : 1) * (p.turbo ? turboMult(p) : 1) * (p.burstT > 0 ? 1.15 : 1)
            * (p.team === 1 ? T.cpuSpeed[g.diff] * (cbOn(p) ? (T.comebackSpeed ?? 1.04) : 1) : 1) * (p.screened ? p.screened.slow : 1) * (p.screenSet > 0 ? 0.1 : 1)
            * (posting ? (POST.backDownSpeed || 0.4) * clamp(1 + (strength(p) - (g.post.def ? postDef(g.post.def) : 5)) * 0.06, 0.7, 1.4) : 1);
  if (p.shove && p.shove.t > 0) { p.shove.t -= dt; p.x += p.shove.x * dt; p.y += p.shove.y * dt; } // post bump
  if (p.z <= 0 && p.state !== 'shoot' && p.state !== 'drive' && !p.pm && !p.dm) {
    const k = p.stun > 0 ? 0 : 1, a = Math.min(1, dt * (p === g.ctrl ? T.accel : (T.aiAccel || 6.5)));
    p.vx += (p.ix * max * k - p.vx) * a; p.vy += (p.iy * max * k - p.vy) * a;
  }
  p.x += p.vx * dt; p.y += p.vy * dt;
  p.cutT = (p.cutT || 0) + dt;
  if (p.cutT > 0.22) {
    const sp = Math.hypot(p.vx, p.vy), lv = p.lastV || [0, 0], lsp = Math.hypot(lv[0], lv[1]);
    if (g.state === 'live' && p.z <= 0 && sp > 7 && lsp > 7 && (p.vx * lv[0] + p.vy * lv[1]) / (sp * lsp) < 0.1)
      SFX.squeak(p === g.ctrl ? 1 : 0.6);
    p.lastV = [p.vx, p.vy]; p.cutT = 0;
  }

  if ((p.state === 'shoot' || (p.state === 'drive' && p.layMeter)) && holder() === p && p.gw != null) {
    const SG = shotGreen(p);
    p.gw = Math.min(p.gw, SG.gw); p.greenOdds = Math.min(p.greenOdds ?? 1, SG.odds); p.contest = Math.max(p.contest || 0, SG.contest);
    if (SG.contest > 0.3) p.openLook = false;
  }
  if (p.state === 'shoot' || p.state === 'drive') {
    p.shotT += dt;
    if (p.contact && !p.contactHit && p.state === 'drive' && p.shotT >= p.contactAt) contactHit(p);
    if (holder() === p) {
      if (p.state === 'drive' && !p.layMeter ? p.shotT >= p.release : p.shotT >= p.tApex * (p.state === 'drive' ? 1.5 : 2) - 0.06) releaseShot(p);
      else if (p !== g.ctrl && p.shotT >= p.release) releaseShot(p);
    }
  }
  if (p.lobT > 0) p.lobT -= dt;
  if (p.z > 0 || p.vz > 0) {
    if (p.hangT > 0) { p.hangT -= dt; p.vz = 0; p.vx = p.vy = 0; } else p.vz -= GRAV * dt; // after a slam: hang on the rim a moment
    p.z += p.vz * dt;
    if (p.z <= 0) { p.z = 0; p.vz = 0; if (holder() === p && (p.state === 'shoot' || p.state === 'drive')) releaseShot(p); p.state = 'free'; p.shotKind = null; p.layMeter = false; p.vx *= 0.3; p.vy *= 0.3; }
  }
  p.anim += Math.hypot(p.vx, p.vy) * dt * 0.75;
  // Everyone stays inside the lines; only your own ball handler can step out (and turn it over)
  const strict = 0.6;
  if (p.inbounding) { p.vx = p.vy = 0; }
  else if (!(has && p === g.ctrl) || p.z > 0 || p.rebT > 0) { // in the air (or just came down with a board) nobody drifts out
    if (p.rebT > 0) p.rebT -= dt;
    keepIn(p, strict);
  }
  else { p.x = clamp(p.x, -26.2, 28); p.y = clamp(p.y, -4, 98); }
}

// Hold a player inside the lines and kill any speed still carrying him out
function keepIn(p, m) {
  const X = 25 - m;
  if (p.x < -X) { p.x = -X; if (p.vx < 0) p.vx = 0; } else if (p.x > X) { p.x = X; if (p.vx > 0) p.vx = 0; }
  if (p.y < m) { p.y = m; if (p.vy < 0) p.vy = 0; } else if (p.y > 94 - m) { p.y = 94 - m; if (p.vy > 0) p.vy = 0; }
}
function collide() {
  const ps = g.players, R = 1.9;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], b = ps[j];
    if (a.hide || b.hide || a.z > 2 || b.z > 2) continue;
    const slip = (a.pm && a.pm.ok) || (b.pm && b.pm.ok) || (a.dm && a.dm.ok) || (b.dm && b.dm.ok); // a move that works gets past his man...
    const r = slip ? 1.2 : R; // ...but still doesn't run through him
    let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d < 0.001) { dx = 0.01; dy = 0; d = 0.01; }
    if (d < r) {
      const push = (r - d) / 2 / d, ia = a.inbounding ? 0 : 1, ib = b.inbounding ? 0 : 1, w = ia + ib || 1; // the inbounder stays put
      a.x -= dx * push * 2 * ia / w; a.y -= dy * push * 2 * ia / w; b.x += dx * push * 2 * ib / w; b.y += dy * push * 2 * ib / w;
    }
  }
  const h = holder();
  for (const p of ps) if (!p.inbounding && !p.hide && (p !== h || p !== g.ctrl || p.z > 0 || p.rebT > 0)) keepIn(p, 0.6);
}

/* ----- shooting ----- */
/* The green window for a jumper, set when he rises up. His rating for the shot (3PT behind the
   arc, MID inside it, INS on a hook) sets its size: a 6 gets greenWindow, each point more or less
   adds or takes greenPerPoint. Then the closest defender shrinks it by his perimeter D (PER): up
   to contestMax when he's right on him, nothing from contestRange feet away. Tune all four in
   config.js. The meter shows the real window, and OPEN or CONTESTED under it. */
function shotGreen(p) {
  const hoop = HOOPS[p.team], d = hdist(p, hoop), three = d > 23.75 || Math.abs(p.x) > 22;
  const lay = p.state === 'drive';
  const r = lay ? (p.layR ?? p.d.layup) : p.shotKind === 'hook' || p.shotKind === 'float' ? p.d.inside : three ? p.d.three : p.d.mid;
  const base = (T.greenWindow ?? 0.1) + (r - 6) * (T.greenPerPoint ?? 0.012);
  let near = 99, q = null;
  for (const o of g.players) if (o.team !== p.team) { const dd = hdist(p, o); if (dd < near) { near = dd; q = o; } }
  // closing out: running at him (or the defender sent to contest) bothers it from further away, and more
  const CV = g.cover || {};
  const closing = !!q && (CV.contest === q || CV.closer === q || ((q.vx * (p.x - q.x) + q.vy * (p.y - q.y)) / (near || 1)) > 6);
  const range = (T.contestRange ?? 6) + (closing ? 2 : 0), close = q ? clamp((range - near) / (range - 2.2), 0, 1) : 0; // full strength from about 2 ft in
  const qd = q ? (lay ? (q.d.block + q.d.strength) / 2 : q.d.perim) : 0; // at the rim it's size, not perimeter D
  const contest = q ? Math.min(T.contestMax ?? 0.7, close * (0.15 + 0.055 * qd) * (q.z > 0.5 ? 1.2 : 1) * (closing ? 1.15 : 1)) : 0;
  // ...and even a perfect release from a great shooter stops being a sure thing: PER 10 right on him
  // leaves about a coin-flip green, PER 5 about 2-in-3, PER 1 about 9-in-10 (contestGreenMax caps it)
  const oddsHit = (q ? Math.min(T.contestGreenMax ?? 0.55, close * (0.06 + 0.05 * qd) * (closing ? 1.15 : 1) * (q.z > 0.5 ? 1.2 : 1)) : 0) * (three ? 1 - eliteK(p) * 0.5 : 1);
  // a poor shooter's meter runs faster: meterSpeedPerPoint quicker for each point under 6
  const mk = 1 + Math.max(0, 6 - r) * (T.meterSpeedPerPoint ?? 0.08);
  // and a perfect release only turns green this often: sure at greenSureRating and up, less for each point under it
  const odds = clamp((1 - Math.max(0, (T.greenSureRating ?? 7) - r) * (T.greenChancePerPoint ?? 0.09)) * (1 - oddsHit), 0.05, 1);
  const tk = tiredK(p); // tired legs: smaller green, quicker meter
  return { gw: clamp(base * (1 - contest) * (1 - tk * 0.35), 0.02, 0.2), contest, open: near >= range, by: contest > 0 ? q : null, mk: mk * (1 + tk * 0.25), odds, closing };
}
// kind: 'hook' / 'fade' = post jumpers, 'post' = finish at the rim after a post move
function startShot(p, kind) {
  if (p.inbounding || Math.abs(p.x) > 25 || p.y < 0 || p.y > 94) return; // inbounding: pass it in, no shot
  const hoop = HOOPS[p.team], d = hdist(p, hoop);
  // the AI never heaves from way out unless the shot clock or the period is about to run out
  if (p !== g.ctrl && d > 29 && !((C.rules.shotClock && g.shotClock < 3) || g.clock < 3)) return;
  p.shotT = 0; p.mk = 1; p.greenOdds = 1; p.layMeter = false; p.contact = null; p.contactHit = false;
  // a floater: shooting on the move toward the rim, short of layup range
  if (!kind && d >= T.layupRange && d < (T.floaterRange ?? 15) && p.state === 'free' &&
      (p.vx * (hoop.x - p.x) + p.vy * (hoop.y - p.y)) / (d || 1) > (T.floaterSpeed ?? 7)) kind = 'float';
  p.shotKind = kind === 'hook' || kind === 'fade' || kind === 'float' ? kind : null;
  if (p.shotKind === 'float') flashMove(p, 'FLOATER');
  for (const q of g.players) q.contested = false;
  if ((d < T.layupRange || kind === 'post') && !p.shotKind) {
    p.state = 'drive';
    p.isDunk = p.d.dunk >= T.dunkRatingNeeded && d < T.dunkRange;
    p.vz = p.isDunk ? T.dunkJumpVel : T.jumpVel + 1;
    p.tApex = p.release = p.vz / GRAV;
    const tx = hoop.x, ty = hoop.y - sign(p.team) * (p.isDunk ? 1 : 2.2);
    p.vx = clamp((tx - p.x) / p.tApex * 0.9, -22, 22); p.vy = clamp((ty - p.y) / p.tApex * 0.9, -22, 22);
    p.layR = kind === 'post' ? p.d.inside : p.d.layup; // after a post move it's a close shot (INS); off the drive, LAY
    if (!p.isDunk) {
      const SG = shotGreen(p); p.gw = SG.gw; p.contest = SG.contest; p.openLook = SG.open; p.mk = SG.mk; p.greenOdds = SG.odds;
      // yours get a timing meter, unless he's all alone and a good finisher: then most of the time he just lays it in
      const auto = SG.open && Math.random() < clamp((p.layR - (T.layupAutoFrom ?? 6)) / 3, 0, 1) * (T.layupAutoMax ?? 0.9);
      p.layMeter = p === g.ctrl && T.layupMeter !== false && !auto;
    }
    // contact: a defender between him and the rim (or right on him) goes up with him and they meet in the air
    let cq = null, cd = 99;
    for (const q of g.players) {
      if (q.team === p.team || q.fallT > 0 || q.stun > 0.3 || q.z > 0.5) continue;
      const dp = hdist(q, p);
      if (dp < (T.contactRange ?? 5) && hdist(q, hoop) < d + 1.5 && dp < cd) { cd = dp; cq = q; }
    }
    if (cq && Math.random() < (T.contactChance ?? 0.75)) {
      p.contact = cq; p.contactAt = p.tApex * 0.5; p.layMeter = false; // the ratings decide this one, not the meter
      cq.vz = T.jumpVel * (0.8 + (cq.d.block ?? 5) * 0.03); cq.vx = (p.x - cq.x) * 1.2; cq.vy = (p.y - cq.y) * 1.2;
    }
  } else {
    p.state = 'shoot'; p.isDunk = false;
    p.vz = T.jumpVel; p.tApex = p.vz / GRAV;
    const keep = p.shotKind === 'float' ? 0.55 : 0.25; // a floater carries him on toward the rim
    p.vx *= keep; p.vy *= keep;
    const SG = shotGreen(p); p.gw = SG.gw; p.contest = SG.contest; p.openLook = SG.open; p.mk = SG.mk; p.greenOdds = SG.odds;
    { // used by CPU shooters: a chance to green it (bigger for a good shooter, smaller when you're on him), otherwise early or late
      const is3 = d > 23.75 || Math.abs(p.x) > 22, ek = is3 ? eliteK(p) : 0; // an elite CPU shooter times his three better
      const gw = p.gw, err = T.cpuShotTimingError[g.diff] / 2 * (1 - ek * 0.45);
      const off = Math.random() < (T.cpuGreenChance || [0, 0, 0])[g.diff] * gw / (T.greenWindow ?? 0.1) * (cbOn(p) ? 1.5 : 1) * (1 + ek * 2) * (is3 && p.team === 1 ? (T.cpuThreeGreen ?? 1.4) : 1) ? (Math.random() * 2 - 1) * gw * 0.8
        : (Math.random() < 0.5 ? -1 : 1) * (gw + Math.random() * Math.max(0.02, err - gw));
      p.release = p.tApex * (1 + off) / p.mk; // on his (faster) meter
    }
    if (p.shotKind === 'fade') { p.vx = -(hoop.x - p.x) / (d || 1) * 7; p.vy = -(hoop.y - p.y) / (d || 1) * 7; } // fall away from the defender
    if (p.shotKind === 'hook') { p.vx *= 0.3; p.vy *= 0.3; }
  }
}

function contactHit(p) { // the bodies meet: both jolt, the defender is knocked back a step
  const q = p.contact; p.contactHit = true;
  const dx = p.x - q.x, dy = p.y - q.y, sd = Math.sign(dx * cv.rx + dy * cv.ry) || 1; // which way on screen
  p.joltT = q.joltT = 0.4; p.joltDir = sd; q.joltDir = -sd;
  q.vx = -dx * 1.6; q.vy = -dy * 1.6;
  SFX.bump(); SFX.squeak(0.6); flashMove(p, p.isDunk ? 'THROUGH CONTACT!' : 'CONTACT!');
}
function releaseShot(p) {
  const b = g.ball, hoop = HOOPS[p.team], d = hdist(p, hoop);
  const drive = p.state === 'drive', metered = !drive || p.layMeter; // metered: a jumper, or your layup on the meter
  p.layMeter = false;
  const mu = p.shotT * (p.mk || 1) / p.tApex; // how far up his meter he let go (1 = the top)
  const quality = metered ? 1 - Math.min(1, Math.abs(mu - 1)) : 1;
  const toff = mu - 1, gw = p.gw ?? T.greenWindow ?? 0.07;
  const inWindow = metered && Math.abs(toff) <= gw;
  const green = inWindow && Math.random() < (p.greenOdds ?? 1); // perfect release: it's going in (a weak shooter doesn't always get it)
  if (metered && p === g.ctrl && p.footY !== undefined) showTiming(p, toff, green, inWindow && !green);
  p.state = 'air';
  b.x = p.x; b.y = p.y; b.z = p.z + 7.5; b.holder = null; b.lastTouch = p.team;

  g.fg[p.team][1]++; p.st.fga++; g.lastHolder = null; // a shot out of bounds isn't a turnover
  if (!drive && (d > 23.75 || Math.abs(p.x) > 22)) p.st.tpa = (p.st.tpa || 0) + 1; // a three tried (blocked ones too)
  const ct = drive && p.contactHit ? p.contact : null; // went up through a man: no block, the ratings decide it
  // Blocked? (a green release is already gone)
  for (const q of g.players) {
    if (green || ct) break;
    if (q.team === p.team || q.z < 1.2 || hdist(q, p) > 3.5) continue;
    if (Math.random() < T.blockChance * (q.d.block / 7) * (drive ? 0.6 : p.shotKind ? 0.55 : 1)) {
      b.state = 'loose'; b.noPick = 0.2; b.lastTouch = q.team;
      b.vx = rand(-9, 9); b.vy = -sign(p.team) * rand(4, 12); b.vz = 7;
      stat(q, 'blk'); grade(p, -1); SFX.block(); setBanner('BLOCKED!', 1); return;
    }
  }
  const isThree = !drive && (d > 23.75 || Math.abs(p.x) > 22);
  let pct;
  if (drive) {
    pct = p.isDunk ? T.dunkPct : T.layupPct + ((p.layR ?? p.d.layup) - 6) * (T.layupPerPoint ?? 0.035);
    if (metered) pct *= 0.7 + 0.3 * quality; // a mistimed layup rolls off, but it's still a layup
    if (ct) { // a strong finisher scores through it; anyone else it's about a coin flip, tilted by the ratings
      const r = ((p.isDunk ? p.d.dunk : (p.layR ?? p.d.layup)) * 2 + (p.d.strength ?? 6)) / 3;
      const edge = r - (((ct.d.block ?? 5) + (ct.d.strength ?? 6)) / 2 - 6) * 0.25;
      pct = edge >= (T.contactSureFrom ?? 8) ? 0.96 : clamp(0.5 + (edge - 6.5) * 0.1, 0.25, 0.75);
    }
  }
  else {
    pct = d < 10 ? T.shotClose : !isThree ? T.shotMid - (d - 10) * 0.005 : T.shotThree - Math.max(0, d - 25) * 0.025;
    pct += ((isThree ? p.d.three : p.d.mid) - 6) * 0.025;
    if (p.shotKind === 'hook') pct = T.shotClose + 0.03 + (p.d.inside - 6) * 0.03 - Math.max(0, d - 6) * 0.012;
    if (p.shotKind === 'float') pct = T.shotClose + 0.02 + (p.d.inside - 6) * 0.03 - Math.max(0, d - 9) * 0.015;
    if (p.shotKind === 'fade') pct *= 0.92;
    pct *= 0.6 + 0.5 * quality;
  }
  let near = 99, nearAir = false, nearQ = null;
  for (const q of g.players) if (q.team !== p.team) { const dd = hdist(p, q); if (dd < near) { near = dd; nearAir = q.z > 0.5; nearQ = q; } }
  // how much the closest man bothers it: perimeter D on jumpers, size and strength at the rim
  const dq = nearQ ? 0.55 + (drive ? (nearQ.d.block + nearQ.d.strength) / 2 : nearQ.d.perim) * 0.065 : 1;
  // a shooting foul (a smart defender keeps his hands to himself)
  const fch = ct ? (T.contactFoulChance ?? 0.45) * (11 - ct.d.iq) / 6 : (T.foulChance ?? 0.14) * (drive ? 1.5 : 1) * (11 - (nearQ ? nearQ.d.iq : 6)) / 6;
  b.foul = !green && !g.cd && nearQ && (ct || near < 3) && g.state === 'live' && Math.random() < fch ? (ct || nearQ) : null;
  if (b.foul) { SFX.whistle(); setBanner(`FOUL!  ·  ${b.foul.d.name}`, 1.2); }
  // hooks and fadeaways are built to get over or away from the man on your back
  if (near < 5 && !ct) pct *= 1 - (5 - near) / 5 * (drive ? 0.2 : p.shotKind ? 0.24 : 0.42) * (nearAir ? 1.3 : 1) * dq;
  if (b.foul && !ct) pct *= 0.8; // hit on the way up
  pct *= 1 - tiredK(p) * (drive ? 0.15 : 0.22); // running on empty
  if (p.team === 1 && !ct) pct *= (T.cpuShotBoost || [0.95, 1.06, 1.12])[g.diff] * (cbOn(p) ? (T.comebackShot ?? 1.1) : 1) * (isThree ? (1 + eliteK(p) * 0.12) * (T.cpuThreeMake ?? 1.12) : 1);
  const make = green || Math.random() < clamp(pct, 0.02, 0.97);
  if (green) flashMove(p, 'GREEN!');
  if (!make && !b.foul) { grade(p, isThree ? -0.8 : -1); if (nearQ && near < 4.5) grade(nearQ, 0.6); if (isThree && p.heat) p.heat = Math.max(0, p.heat - 0.6); }

  b.state = 'shot'; b.shooter = p; b.hoop = hoop; b.make = make; b.pts = isThree ? 3 : 2; b.dunk = drive && p.isDunk;
  b.t = 0; b.T = drive ? (p.isDunk ? 0.12 : 0.3) : (p.shotKind === 'float' ? 0.95 : 0.7) + d / 45; // a floater goes up high and soft
  b.sx = b.x; b.sy = b.y; b.sz = b.z;
  const off = make ? 0 : rand(0.6, 0.98), ang = rand(Math.PI * 2);   // a miss lands on the rim's edge
  b.tx = hoop.x + Math.cos(ang) * off; b.ty = hoop.y + Math.sin(ang) * off;
  b.vz0 = (RIM_H - b.sz + 0.5 * BALL_GRAV * b.T * b.T) / b.T;
}

/* ================= 4b. PLAYBOOK (data in plays.js) =================
   Offense: a play is a list of steps. Each step has starting spots and actions
   (screen / cut / dribble move a player along a path, pass / handoff move the
   ball, shot ends the play). CPU players follow the script; when you hold the
   ball the script waits for you and marks who to pass to.
   Defense: a set is a list of "ball here -> defenders there" snapshots; the
   defenders take the snapshot whose ball spot is nearest the real ball. */
const PB = C.plays || {};
const LIB = (PB.enabled !== false && typeof PLAYS !== 'undefined' ? PLAYS : [])
  .filter(p => !(PB.excludeCategories || []).includes(p.cat));
const CATNAME = typeof PLAY_CATEGORIES !== 'undefined' ? PLAY_CATEGORIES : {};
const HALF = LIB.filter(p => p.kind === 'half'), INB = LIB.filter(p => p.kind === 'inbound');
const FULL = LIB.filter(p => p.kind === 'full'), DEFS = LIB.filter(p => p.kind === 'defense');
const pick = a => a[Math.floor(Math.random() * a.length)];
const tagOf = p => p.i + 1;
const byTag = (team, tag) => g.players[team * 5 + tag - 1];
const fromBaseline = (team, y) => (team === 0 ? 94 - y : y); // distance from the baseline a team attacks
const stepLen = f => Math.max(0.5, f.dur || 0.5) * (PB.secondsPerStep || 1.3);

// Diagram point (0..1) -> court feet for the team running the play.
// Half-court diagrams are a high-school floor, so spots away from the rim are
// pushed out a little to sit behind this game's longer three-point line.
function toCourt(pl, team, mir, nx, ny) {
  let x, d;
  if (pl.full) {
    if (pl.hoopY === 0) { nx = 1 - nx; ny = 1 - ny; }
    x = (nx - 0.5) * 50; d = (1 - ny) * 94;
  } else {
    x = (nx - 0.5) * 50; d = (1 - ny) * 47;
    const ry = d - 5.25, r = Math.hypot(x, ry);
    if (r > 12) { const k = (12 + (r - 12) * 1.2) / r; x *= k; d = 5.25 + ry * k; }
  }
  x *= mir;
  return team === 0 ? [x, 94 - d] : [-x, d];
}
function polyAt(pts, u) { // point a fraction u of the way along a polyline
  if (pts.length < 2) return pts[0];
  const seg = []; let tot = 0;
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); tot += l; }
  let want = clamp(u, 0, 1) * tot;
  for (let i = 0; i < seg.length; i++) {
    if (want <= seg[i] || i === seg.length - 1) {
      const k = seg[i] ? clamp(want / seg[i], 0, 1) : 1;
      return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k];
    }
    want -= seg[i];
  }
  return pts[pts.length - 1];
}
const MOVES = ['screen', 'cut', 'dribble'];

function startPlay(team, pl, teleport, mir) {
  if (mir === undefined) mir = pl.kind === 'half' && PB.mirrorRandomly && Math.random() < 0.5 ? -1 : 1;
  let step = -1;
  if (pl.kind === 'full') {
    // Full-court plays (transition, press break) never pull anyone back: join the play at the
    // first step whose spots are level with or ahead of where the team already is.
    const A = g.players.filter(q => q.team === team).reduce((s, q) => s + fromBaseline(team, q.y), 0) / 5;
    step = pl.frames.findIndex(f => {
      const ks = Object.keys(f.o); if (!ks.length) return false;
      const D = ks.reduce((s, k) => s + fromBaseline(team, toCourt(pl, team, mir, f.o[k][0], f.o[k][1])[1]), 0) / ks.length;
      return D <= A + 3;
    });
    if (step < 0 || step >= pl.frames.length - 1) return false; // the whole play is behind us — just push it
  }
  g.play = { pl, team, mir, step, t: 0, done: new Set(), setupPass: false };
  g.playsThisPoss++;
  for (const q of g.players) if (q.team === team) q.lagOff = rand(-0.12, 0.08); // nobody moves in perfect lockstep
  return true;
}
function endPlay() { g.play = null; g.playHint = null; for (const p of g.players) p.inbounding = false; }

// Inbounds: only the inbounder is placed (just outside the line, after running there during
// the dead ball); the other nine run to their spots from wherever they are.
const nearestTo = (team, pt, except) =>
  g.players.filter(q => q.team === team && q !== except).sort((a, c) => hdist(a, pt) - hdist(c, pt))[0];
function setInbounder(team, p, x, y) {
  if (Math.abs(x) < 4 && (y < 0 || y > 94)) x = 4 * (x < 0 ? -1 : 1); // not behind the backboard
  p.x = x; p.y = y; p.vx = p.vy = p.vz = 0; p.z = 0; p.state = 'free'; p.gx = undefined; p.inbounding = true;
  giveBall(p);
  g.inbT = 0;
  // who comes back for it: the point guard most of the time, now and then the closest man
  const pg = g.players[team * 5];
  g.inbTo = pg !== p && Math.random() < (T.inboundToPG ?? 0.8) ? pg : nearestTo(team, p, p);
  const CL = team === 1 ? clutchCpu() : null;
  if (CL && CL.star !== p) g.inbTo = CL.star;
  // your ball: you run the man getting it (find your spot, then PASS to call for it); theirs: the closest man
  g.ctrl = team === 0 ? (g.inbTo && g.inbTo !== p ? g.inbTo : nearestTo(0, p, p)) : nearestTo(0, p);
  if (team === 0) flashMove(g.ctrl, 'PASS: CALL FOR IT');
}
// CPU inbounder (no play running): hit the man coming back for it (usually the PG) once he's
// open; if they deny him, find the open man
function inboundRead(p) {
  if (p.team === 1 && clutchCpu()) { const t0 = g.inbT; g.inbT *= 2; inboundRead0(p); g.inbT = t0; return; } // clutch: everything twice as fast
  inboundRead0(p);
}
function inboundRead0(p) {
  if (g.inbT < 0.45 || p.state !== 'free') return;
  const r = g.inbTo;
  if (r && r.team === p.team && r !== p && laneClear(p, r, 2.2, 0.2) && (nearestOpp(r) > 3 || g.inbT > 1.6) && g.inbT > 0.9) { doPass(p, r); return; }
  if (r && g.inbT < 2.2) return; // give him a moment to get open
  let best = null, bs = -1e9;
  for (const m of g.players) {
    if (m.team !== p.team || m === p) continue;
    const d = hdist(p, m);
    if (d > 40 || !laneClear(p, m, 2.2, 0.2)) continue;
    const sc = nearestOpp(m) + (m.i === 0 ? 2.5 : 0) - d * 0.05;
    if (sc > bs) { bs = sc; best = m; }
  }
  if (best && (bs > 3 || g.inbT > 3)) doPass(p, best);
  else if (g.inbT > 4.2) doPass(p, nearestTo(p.team, p, p)); // five seconds — just get it in
}

// Choose a half-court set, leaning on the situation
function smartPick(team) {
  let pool = HALF;
  const dset = g.defSet[1 - team], zone = dset && !dset.pl.full && dset.pl.cat !== 'youth-man';
  const zoneSets = pool.filter(p => p.cat === 'zone-offense');
  if (zone && zoneSets.length && Math.random() < 0.7) pool = zoneSets;
  else if (!zone) pool = pool.filter(p => p.cat !== 'zone-offense');
  return pool.length ? pick(pool) : null;
}

function maybeStartPlay() {
  if (!LIB.length || g.play || g.fast || g.post || g.state !== 'live' || g.offense < 0) return;
  const h = holder(), t = g.offense;
  if (!h || h.team !== t || h.z > 0 || h.state !== 'free') return;
  if (fromBaseline(t, h.y) > 64 || g.playsThisPoss >= 2) return; // call it during the bring-up
  if (C.rules.shotClock && g.shotClock < (g.playsThisPoss ? 14 : 9)) return;
  let pl = null;
  if (t === 0) {
    const c = g.userCall.off;
    if (c === 'none') { g.playsThisPoss = 9; return; }
    pl = c === 'auto' ? (PB.userAutoPlays ? smartPick(0) : null) : HALF.find(p => p.id === c) || null;
  } else if (PB.cpuUsesPlays && !clutchCpu() && Math.random() < PB.cpuPlayChance * (1 - Math.min(0.8, cpuAggro(1) * 0.6))) pl = smartPick(1);
  if (pl) startPlay(t, pl, false); else g.playsThisPoss = 9; // freelance this trip
}

function updatePlay(dt) {
  maybeStartPlay();
  const P = g.play; g.playHint = null;
  if (!P) return;
  const b = g.ball, team = P.team, pl = P.pl, h = holder();
  if (g.offense !== team || g.state !== 'live' || b.state === 'loose' || b.state === 'dead' || b.state === 'shot') { endPlay(); return; }
  P.t += dt;

  if (P.step < 0) { // walk into the starting spots, get the ball to the right player
    const f0 = pl.frames[0], want = byTag(team, f0.ball || 1);
    if (h && h !== want && b.state === 'held') {
      if (h === g.ctrl && team === 0) g.playHint = want;
      else if (P.t > 0.3 && h.state === 'free' && h.z === 0 && !P.setupPass && !h.inbounding && (pl.kind !== 'half' || fromBaseline(team, h.y) < 50) && laneClear(h, want, 2.2, 0.25)) { P.setupPass = true; doPass(h, want); }
    }
    let far = 0;
    for (let k = 1; k <= 5; k++) {
      const q = byTag(team, k), s = f0.o[k]; if (!s || q === h) continue;
      const [x, y] = toCourt(pl, team, P.mir, s[0], s[1]); far = Math.max(far, Math.hypot(q.x - x, q.y - y));
    }
    // go as soon as the ball is in the front court and the floor is roughly set
    if (h === want && (pl.kind !== 'half' || fromBaseline(team, h.y) < 52) && (far < 7 || P.t > (PB.setupTimeout || 2))) { P.step = 0; P.t = 0; P.done.clear(); }
    else if (P.t > 12) endPlay();
    return;
  }

  const f = pl.frames[P.step], len = stepLen(f), u = P.t / len;
  let pending = false;
  for (const a of f.a) if (a.t === 'screen' && a.by && u > 0.7 && u < 1.05) { const sp = byTag(team, a.by); if (sp && sp !== h && !(g.pnr && g.pnr.s === sp)) setScreen(sp, 0.12); }
  f.a.forEach((a, i) => {
    if (!a.by || P.done.has(i)) return;
    const from = byTag(team, a.by), isUser = team === 0 && from === g.ctrl;
    if ((a.t === 'pass' || a.t === 'handoff') && a.to) {
      if (h !== from) { if (b.state !== 'pass') P.done.add(i); return; }
      const to = byTag(team, a.to); pending = true;
      if (isUser) { g.playHint = to; return; }
      // pass on time if the lane is open; if not, hold it a beat, then make the pass anyway
      const open = laneClear(from, to, 2.2, 0.25);
      if ((u >= (a.t === 'handoff' ? 0.6 : 0.25) && open) || u >= 0.95) {
        if (from.state === 'free' && from.z === 0) { doPass(from, to); P.done.add(i); }
      }
    } else if (a.t === 'shot') {
      if (h !== from) { P.done.add(i); return; }
      pending = true;
      if (isUser) { g.playHint = 'shoot'; return; }
      if (u >= 0.15 && from.state === 'free' && from.z === 0) { startShot(from); P.done.add(i); }
    }
  });
  if (u >= 1 && b.state !== 'pass') {
    if (pending && P.t < len + (team === 0 ? 1.5 : 0.4)) return; // give the passer / shooter a moment
    P.step++; P.t = 0; P.done.clear();
    for (const p of g.players) if (p.inbounding && holder() !== p) p.inbounding = false;
    if (P.step >= pl.frames.length) endPlay();
  }
}

// Where a player in a running play should be right now (null = not in a play)
function playTarget(p) {
  const P = g.play;
  if (!P || P.team !== p.team) return null;
  const pl = P.pl, tag = tagOf(p);
  if (P.step < 0) { const s = pl.frames[0].o[tag]; return s ? toCourt(pl, P.team, P.mir, s[0], s[1]) : null; }
  // Aim a little ahead on the path (and into the next step) so players run through
  // their spots instead of chasing a dot and stopping at every step.
  let k = P.step, u = P.t / stepLen(pl.frames[k]) + (PB.lookAhead ?? 0.35) + p.lagOff;
  if (u > 1 && pl.frames[k + 1]) { u = Math.min(1, u - 1); k++; }
  const s = stepPos(pl, tag, k, clamp(u, 0, 1));
  return s ? toCourt(pl, P.team, P.mir, s[0], s[1]) : null;
}
function stepPos(pl, tag, k, u) { // diagram position of a player a fraction u through step k
  const f = pl.frames[k], nf = pl.frames[k + 1];
  const mv = f.a.find(a => a.by === tag && MOVES.includes(a.t) && a.p.length > 1);
  if (mv) return polyAt(mv.p, u);
  const a = f.o[tag]; if (!a) return null;
  const c = (nf && nf.o[tag]) || a;
  return [a[0] + (c[0] - a[0]) * u, a[1] + (c[1] - a[1]) * u];
}

/* ----- defensive sets ----- */
function prepDefense(pl, defTeam) {
  const att = 1 - defTeam, snaps = [];
  for (const mir of [1, -1]) for (const f of pl.frames) {
    if (!f.bpos || Object.keys(f.d).length < 5) continue;
    const [bx, by] = toCourt(pl, att, mir, f.bpos[0], f.bpos[1]), spots = {};
    for (const k in f.d) spots[k] = toCourt(pl, att, mir, f.d[k][0], f.d[k][1]);
    snaps.push({ bx, by, spots });
  }
  return snaps.length ? { pl, snaps } : null;
}
function chooseDefense(defTeam) {
  let pl = null;
  if (DEFS.length) {
    if (defTeam === 0) {
      const c = g.userCall.def;
      pl = c === 'man' ? null : c === 'auto' ? (Math.random() < PB.cpuManChance ? null : pick(DEFS)) : DEFS.find(p => p.id === c) || null;
    } else if (PB.cpuUsesPlays && Math.random() >= PB.cpuManChance) pl = pick(DEFS);
  }
  g.defSet[defTeam] = pl ? prepDefense(pl, defTeam) : null;
}
function defTarget(p) {
  const s = g.defSet[p.team], b = g.ball;
  if (!s || g.offense !== 1 - p.team) return null;
  if (s.pl.full && fromBaseline(1 - p.team, b.y) < 44) return null; // press is over once the ball crosses half
  let best = null, bd = 1e9;
  for (const sn of s.snaps) { const d = Math.hypot(sn.bx - b.x, sn.by - b.y); if (d < bd) { bd = d; best = sn; } }
  return best && best.spots[tagOf(p)] || null;
}

const pressing = defTeam => !!(g.defSet[defTeam] && g.defSet[defTeam].pl.full);

// Push the ball after a rebound or steal: run a transition play (everyone sprints to it)
function maybeTransition(p) {
  const t = p.team, pool = FULL.filter(pl => { const f0 = pl.frames[0], s = f0.o[f0.ball || 1]; return pl.cat !== 'press-break' && s && s[1] > 0.05 && s[1] < 0.6; });
  if (!PB.fullCourtPlays || !pool.length || fromBaseline(t, p.y) < 55) return;
  if (!(t === 0 ? g.userCall.off !== 'none' : PB.cpuUsesPlays) || Math.random() > PB.fullCourtChance) return;
  startPlay(t, pick(pool), false, Math.random() < 0.5 ? -1 : 1);
}

/* ----- post game: back-downs, post moves, 5-out spacing, the odd double team ----- */
const POST = C.post || {};
const isBig = p => p.i >= 3 || p.d.dunk >= 9;
const strength = p => p.d.strength * 0.7 + p.d.inside * 0.3 + (p.i >= 3 ? 0.5 : 0); // post strength vs the defender's postDef
const postDef = q => q.d.strength * 0.5 + q.d.perim * 0.3 + q.d.block * 0.2;
const MOVE_NAME = { drop: 'DROP STEP', spin: 'SPIN', under: 'UP & UNDER', hook: 'HOOK', fade: 'FADEAWAY' };
function flashMove(p, text) { p.flash = text; p.flashT = 0.9; }

/* ----- alley-oops -----
   The handler lobs it high toward the rim; the catcher sprints to the spot, times his jump to
   meet it at the top and throws it down (he hangs on the rim for a beat). Success = passer's
   PASSING + catcher's DUNK (and a little speed), minus a shot blocker at the rim; a miss is a
   bad lob, a block (the rim protector goes up with him) or off the rim. */
const OOP = C.oop || {};
function oopCatchSpot(m) { const hoop = HOOPS[m.team], d = hdist(m, hoop) || 1; return { x: hoop.x + (m.x - hoop.x) / d * 2.2, y: hoop.y + (m.y - hoop.y) / d * 2.2 }; }
function oopChance(p, m) {
  const spot = oopCatchSpot(m);
  let c = 0.22 + (p.d.pass - 5) * 0.07 + (m.d.dunk - 5) * 0.08 + (m.d.speed - 6) * 0.01;
  c -= Math.max(0, hdist(p, m) - 30) * 0.01; // long lobs are harder
  for (const q of team(1 - p.team)) { const d = hdist(q, spot); if (d < 5) c -= (q.d.block / 10) * 0.32 * (1 - d / 5); }
  return clamp(c, 0.04, 0.93);
}
function oopTarget(p) { // the teammate to throw it up to, or null
  if (OOP.enabled === false || holder() !== p || p.inbounding || p.state !== 'free' || p.z > 0 || g.state !== 'live' || g.offense !== p.team) return null;
  const hoop = HOOPS[p.team]; let best = null, bs = -1e9;
  for (const m of team(p.team)) {
    if (m === p || m.z > 0 || m.state !== 'free' || m.inbounding || m.stun > 0 || m.d.dunk < (OOP.minDunk ?? 5)) continue;
    const dh = hdist(m, hoop), dp = hdist(p, m);
    if (dh > (OOP.range ?? 13) || dp < 6 || dp > 50) continue;
    const sc = oopChance(p, m) * 10 - dh * 0.2;
    if (sc > bs) { bs = sc; best = m; }
  }
  return best;
}
function throwOop(p, m) {
  const b = g.ball, spot = oopCatchSpot(m);
  const make = Math.random() < oopChance(p, m);
  let fail = null;
  if (!make) { const r = Math.random(); fail = r < 0.35 + (6 - p.d.pass) * 0.08 ? 'lob' : r < 0.7 ? 'block' : 'rim'; }
  let aim = spot;
  if (fail === 'lob') { const a = rand(Math.PI * 2); aim = { x: spot.x + Math.cos(a) * 3.5, y: spot.y + Math.sin(a) * 3.5 }; } // off target
  b.state = 'oop'; b.holder = null; b.lastTouch = p.team; b.passer = p; b.target = m; b.foul = null;
  b.oop = { p, m, t: 0, T: clamp(0.7 + hdist(p, spot) / 55, 0.75, 1.4), sx: p.x, sy: p.y, sz: p.z + 7.5, spot: aim, catch: spot, make, fail, jumped: false, defJ: false };
  b.x = p.x; b.y = p.y; b.z = p.z + 7.5;
  p.lobT = 0.45; flashMove(p, 'LOB!');
  m.oopRun = true; m.driveT = 0; m.cutT = 0; m.dm = null;
  if (p.team === 0) g.ctrl = m;
  g.fg[p.team][1]++; m.st.fga++; g.lastHolder = null; // a shot attempt for the catcher
  if (g.play && g.play.team === p.team) endPlay();
  if (g.pnr) endPnr();
  SFX.pass();
}
function updateOop(dt) {
  const b = g.ball, O = b.oop, m = O.m, hoop = HOOPS[m.team];
  O.t += dt; const u = Math.min(1, O.t / O.T);
  const H = 6 + Math.hypot(O.spot.x - O.sx, O.spot.y - O.sy) * 0.12, cz = RIM_H + 1.4; // a high lob
  b.x = O.sx + (O.spot.x - O.sx) * u; b.y = O.sy + (O.spot.y - O.sy) * u; b.z = O.sz + (cz - O.sz) * u + Math.sin(u * Math.PI) * H;
  // the catcher times his jump to meet it at the top
  const jv = T.dunkJumpVel || 22, apex = jv / GRAV;
  if (!O.jumped && O.t >= O.T - apex && m.z === 0) {
    O.jumped = true; m.vz = jv; m.state = 'drive'; m.isDunk = true; m.shotT = 0; m.oopRun = false;
    m.vx = clamp((O.catch.x - m.x) / apex, -26, 26); m.vy = clamp((O.catch.y - m.y) / apex, -26, 26);
    flashMove(m, 'OOP!'); SFX.squeak(1);
  }
  // the nearest rim protector goes up with him
  if (!O.defJ && O.t >= O.T - 0.4) {
    O.defJ = true;
    const q = team(1 - m.team).filter(d => d.z === 0 && !(d.stun > 0)).sort((a, c) => hdist(a, O.catch) - hdist(c, O.catch))[0];
    if (q && q !== g.ctrl && hdist(q, O.catch) < 6) { jump(q); q.vx = (O.catch.x - q.x) * 1.5; q.vy = (O.catch.y - q.y) * 1.5; }
  }
  if (u < 1) return;
  b.oop = null; m.oopRun = false;
  if (O.make && m.z > 0.5) { // caught at the top: throw it down
    m.x = O.catch.x; m.y = O.catch.y; m.vx = m.vy = 0;
    b.state = 'shot'; b.shooter = m; b.hoop = hoop; b.make = true; b.pts = 2; b.dunk = true; b.oopDunk = true; b.foul = null;
    b.t = 0; b.T = 0.14; b.sx = b.x; b.sy = b.y; b.sz = b.z; b.tx = hoop.x; b.ty = hoop.y;
    b.vz0 = (RIM_H - b.sz + 0.5 * BALL_GRAV * b.T * b.T) / b.T;
    m.hangT = 0.5; flashMove(m, 'SLAM!');
    return;
  }
  // no good
  b.state = 'loose'; b.rimmed = true; b.noPick = 0.3; b.lastTouch = m.team;
  const q = team(1 - m.team).sort((a, c) => hdist(a, O.catch) - hdist(c, O.catch))[0];
  if (O.fail === 'block' && q && hdist(q, O.catch) < 7) {
    q.st.blk++; SFX.block(); setBanner(`${q.d.name}  ·  STUFFS THE OOP!`, 1.3); flashMove(q, 'REJECTED!');
    b.vx = rand(-9, 9); b.vy = -sign(m.team) * rand(5, 12); b.vz = 6;
  } else if (O.fail === 'lob') {
    SFX.rim(); setBanner('BAD LOB', 1.1); flashMove(m, 'OVERTHROWN');
    b.vx = rand(-6, 6); b.vy = -sign(m.team) * rand(2, 8); b.vz = rand(3, 8);
  } else {
    SFX.rim(); setBanner('OOP OFF THE RIM', 1.1); flashMove(m, 'CAN\'T HANG ON');
    b.vx = rand(-8, 8); b.vy = -sign(m.team) * rand(3, 10); b.vz = rand(7, 12);
  }
}

/* ----- steals: the swipe ----- */
// Every steal try shows: he lunges and reaches for the ball (hit or miss)
function swipe(p, h) {
  p.reachT = 0.38; p.reachTo = { x: g.ball.x, y: g.ball.y };
  if (h && h.team !== p.team && p.z === 0 && hdist(p, h) < 5) { const d = hdist(p, h) || 1; p.vx += (h.x - p.x) / d * 6; p.vy += (h.y - p.y) / d * 6; } // lunge in
  if (p === g.ctrl || (h && h === g.ctrl && h.team !== p.team)) flashMove(p, 'STEAL');
}

/* ----- pick-and-roll and screens -----
   callPick: a screener comes and sets a pick on the ball handler's defender. While a screen is
   set (p.screenSet > 0, also for screens in plays) any defender who runs into the screener is
   held up by it: how long depends on the screener's strength against the defender's strength
   and perimeter D. The screener's man may switch onto the ball (or show and recover), and after
   the pick the screener rolls, pops or stays. */
const PNR = C.pnr || {};
function setScreen(p, t) { p.screenSet = Math.max(p.screenSet || 0, t); p.pose = 'screen'; p.vx *= 0.2; p.vy *= 0.2; }
function ballDef(h) { // who's guarding the ball handler
  const ds = team(1 - h.team);
  return ds.find(q => manOf(q) === h && hdist(q, h) < 10) || ds.slice().sort((a, c) => hdist(a, h) - hdist(c, h))[0];
}
function callPick(h, wx = 0, wy = 0) {
  if (PNR.enabled === false || g.pnr || g.state !== 'live' || holder() !== h || h.inbounding || h.state !== 'free' || h.z > 0 || (g.post && g.post.p === h)) return false;
  const hoop = HOOPS[h.team], dh = hdist(h, hoop);
  if (dh > 34 || dh < 9) return false; // half court, not under the rim
  const d = ballDef(h); if (!d || hdist(d, h) > 9) return false;
  let s = null, best = -1e9;
  for (const m of team(h.team)) {
    if (m === h || m.inbounding) continue;
    const sc = m.d.strength * 1.2 + (m.i >= 3 ? 3 : 0) - hdist(m, h) * 0.3;
    if (sc > best) { best = sc; s = m; }
  }
  if (!s) return false;
  const ux = (hoop.x - h.x) / dh, uy = (hoop.y - h.y) / dh, lx = -uy, ly = ux;
  let side = (wx || wy) && Math.abs(wx * lx + wy * ly) > 0.3 ? Math.sign(wx * lx + wy * ly) : Math.sign(-h.x * lx - (h.y - hoop.y) * 0 ) || (Math.random() < 0.5 ? 1 : -1);
  if (Math.abs(h.x) < 3 && !(wx || wy)) side = s.x * lx > 0 ? 1 : -1; // from the top: toward the screener's side
  if (g.play && g.play.team === h.team) endPlay();
  if (h.team === 0) for (const q of team(0)) q.cutT = 0;
  g.pnr = { h, s, d, sd: team(1 - h.team).find(q => manOf(q) === s) || null, t: 0, phase: 'go', side, ux, uy, lx, ly,
    hit: new Set(), switched: false, showT: 0, read: null };
  flashMove(s, 'PICK!'); if (h === g.ctrl) flashMove(h, 'SCREEN COMING');
  return true;
}
// where the screener is headed
function pnrScreener(p) {
  const P = g.pnr, h = P.h, d = P.d, hoop = HOOPS[p.team];
  if (P.phase === 'go') {
    // the screen spot: at the defender's hip on the side the handler will go
    const bx = d ? d.x : h.x + P.ux * 3, by = d ? d.y : h.y + P.uy * 3;
    p.turbo = true;
    return [bx + P.lx * P.side * 1.7 - P.ux * 0.2, by + P.ly * P.side * 1.7 - P.uy * 0.2];
  }
  if (P.phase === 'set') return [p.x, p.y];
  // after the pick
  const out = -sign(p.team);
  if (P.read === 'roll') { p.turbo = true; return [hoop.x + clamp(p.x * 0.25, -4, 4), hoop.y + out * 5]; }
  if (P.read === 'pop') {
    let dx = p.x - hoop.x, dy = p.y - hoop.y; const d0 = Math.hypot(dx, dy) || 1; dx /= d0; dy /= d0;
    if (Math.abs(dy) < 0.35) dy = 0.35 * out; // not into the corner behind the backboard
    const n = Math.hypot(dx, dy); p.turbo = d0 < 20;
    return [clamp(hoop.x + dx / n * 24.5, -22, 22), hoop.y + dy / n * 24.5];
  }
  return [P.stay ? P.stay.x : p.x, P.stay ? P.stay.y : p.y]; // stay: hold the spot, be a target
}
// a CPU ball handler waits for the pick, then comes off it
function pnrHandler(p) {
  const P = g.pnr;
  if (P.phase === 'go') return [p.x - P.ux * 0.5, p.y - P.uy * 0.5]; // set him up: wait a step back
  if (P.phase === 'set') {
    p.turbo = true; const sc = P.s;
    if (P.intent === 'pull') { // around the screen and stay out at the line for the pull-up
      const hoop = HOOPS[p.team], tx = sc.x + P.lx * P.side * 4.5 + P.ux * 1.5, ty = sc.y + P.ly * P.side * 4.5 + P.uy * 1.5;
      const dd = Math.hypot(tx - hoop.x, ty - hoop.y) || 1, r = Math.max(dd, 24.5);
      return [clamp(hoop.x + (tx - hoop.x) / dd * r, -22, 22), hoop.y + (ty - hoop.y) / dd * r];
    }
    return [sc.x + P.lx * P.side * 3 + P.ux * 7, sc.y + P.ly * P.side * 3 + P.uy * 7];
  }
  return null;
}
function endPnr() {
  const P = g.pnr; if (!P) return;
  if (P.s.pose === 'screen') P.s.pose = null;
  P.s.screenSet = 0; g.pnr = null;
}
// A defender runs into a set screen: who wins depends on strength
function screenHit(sc, q) {
  if ((q.screenCd || 0) > g.time) return;
  q.screenCd = g.time + 1.4;
  const edge = sc.d.strength - (q.d.strength * 0.7 + q.d.perim * 0.3);       // + = the screener wins
  const hold = clamp((PNR.hold ?? 0.55) + edge * 0.13 + rand(-0.1, 0.1), 0.15, 1.4);
  q.screened = { by: sc, t: hold, slow: clamp(0.38 - edge * 0.05, 0.1, 0.7) };
  sc.bump = q.bump = 0.25; SFX.bump(); SFX.squeak(0.8);
  const dx = q.x - sc.x, dy = q.y - sc.y, d = Math.hypot(dx, dy) || 1, push = clamp(0.6 + edge * 0.25, 0.2, 1.8);
  q.shove = { x: dx / d * push / 0.15, y: dy / d * push / 0.15, t: 0.15 };
  if (edge >= 2 && Math.random() < 0.15 + edge * 0.06) { // flattened
    q.stun = Math.max(q.stun || 0, hold * 0.8); q.fallT = 0.9; q.fallDir = Math.sign(dx * cv.rx + dy * cv.ry) || 1;
    flashMove(q, 'FLATTENED!'); setBanner(`${sc.d.name}  ·  BIG SCREEN!`, 1.1); cheerFor(sc.team, 0.5); g.hype = Math.min(3, g.hype + 0.8);
  } else flashMove(q, hold < 0.45 ? 'FIGHTS OVER' : 'SCREENED');
  return hold;
}
function updatePnr(dt) {
  // any set screen catches defenders who run into it
  if (g.state === 'live' && g.offense >= 0) {
    for (const sc of team(g.offense)) {
      if (!(sc.screenSet > 0) || sc.z > 0) continue;
      for (const q of team(1 - g.offense)) {
        if (q.z > 0 || q.screened || hdist(q, sc) > 2.5 || (g.pnr && g.pnr.s === sc && q === g.pnr.sd)) continue; // (his own man guards him, he doesn't screen him)
        const pnrMan = g.pnr && g.pnr.s === sc && q === g.pnr.d;
        if (!pnrMan && Math.hypot(q.vx, q.vy) < 3) continue; // only someone moving through it
        const hold = screenHit(sc, q);
        if (pnrMan && hold != null) pnrDefense(hold);
      }
    }
  }
  const P = g.pnr; if (!P) return;
  P.t += dt; if (P.showT > 0) P.showT -= dt;
  const h = P.h, s = P.s, hasIt = holder() === h;
  if (g.state !== 'live' || g.offense !== h.team || s.inbounding || (g.post && g.post.p === s)) { endPnr(); return; }
  if (P.phase === 'go') {
    if (!hasIt || h.state !== 'free' && h.state !== 'shoot' || P.t > 3) { endPnr(); return; } // passed it away or it took too long
    const [x, y] = pnrScreener(s);
    if (Math.hypot(s.x - x, s.y - y) < 1.4 || (P.t > 2.2 && hdist(s, P.d || h) < 3.5)) { P.phase = 'set'; P.t = 0; setScreen(s, 0.2); flashMove(s, 'SCREEN'); }
  } else if (P.phase === 'set') {
    setScreen(s, 0.12);
    const gone = !hasIt || (P.t > 0.5 && hdist(h, s) > 5) || P.t > 2.4;
    if (gone) pnrRead();
  } else { // after: roll / pop / stay for a while
    if (P.t > 3) endPnr();
  }
}
// The screener's defender: switch onto the ball, or show and get back
function pnrDefense(hold) {
  const P = g.pnr, sd = P.sd, d = P.d;
  if (!sd || !d || P.switched) return;
  const dT = sd.team, A = g.assign[dT];
  const ch = clamp((PNR.switchChance ?? 0.3) + (sd.d.iq - 6) * 0.05 + (hold > 0.8 ? 0.25 : 0) + (d.fallT > 0 ? 0.3 : 0), 0.05, 0.9);
  if (!g.defSet[dT] && Math.random() < ch) {
    [A[d.i], A[sd.i]] = [A[sd.i], A[d.i]];
    d.switchT = sd.switchT = 1.2; P.switched = true;
  } else P.showT = 0.7; // hedge: jump out at the ball, then recover
}
function pnrRead() {
  const P = g.pnr, s = P.s;
  P.phase = 'after'; P.t = 0;
  const h = P.h; // the CPU handler cashes in: pull up or go downhill
  if (h.team === 1 && h !== g.ctrl && holder() === h) {
    if (P.intent === 'pull') { h.pullT = 1.2; h.readT = 0; flashMove(h, 'PULL-UP'); }
    else if (P.intent === 'drive') { h.driveT = 1.6; h.turbo = true; }
  }
  if (s.pose === 'screen') s.pose = null; s.screenSet = 0;
  const roll = (s.d.inside + s.d.layup) / 2 + s.d.dunk * 0.5 + (s.i >= 3 ? 2 : 0) + (P.switched ? 3 : 0); // a switch leaves a mismatch inside
  const pop = s.d.three * 1.6 - 3, stay = 3;
  let r = Math.random() * (roll + Math.max(0, pop) + stay);
  P.read = (r -= roll) < 0 ? 'roll' : (r -= Math.max(0, pop)) < 0 ? 'pop' : 'stay';
  if (P.read === 'stay') P.stay = { x: s.x, y: s.y };
  flashMove(s, { roll: 'ROLLS', pop: 'POPS', stay: 'STAYS' }[P.read]);
}

function startPost(p) {
  if (POST.enabled === false || g.post || holder() !== p || p.state !== 'free' || p.z > 0 || p.inbounding) return false;
  const hoop = HOOPS[p.team];
  if (hdist(p, hoop) > (POST.maxDistance || 18)) return false;
  endPlay(); g.fast = null;
  const defs = team(1 - p.team);
  let def = defs.find(q => manOf(q) === p);
  if (!def || hdist(def, p) > 7) def = defs.slice().sort((a, c) => hdist(a, p) - hdist(c, p))[0];
  g.post = { p, def, dbl: null, rolled: false, T: 0, gained: 0, bumpT: 0.3, spots: fiveOut(p) };
  p.postDecT = rand(1.4, 2.6); p.pm = null; p.pose = 'backdown'; p.postAway = 0;
  flashMove(p, 'POST UP');
  return true;
}
function endPost() {
  const P = g.post; if (!P) return;
  P.p.pm = null; P.p.pose = null; P.p.spinA = 0; g.post = null;
}
// The four other players take the five-out spots (corners, wings, top), leaving the
// spot nearest the post empty so nobody brings a defender into his space.
function fiveOut(poster) {
  const t = poster.team, hoop = HOOPS[t], s = sign(t);
  const all = [[-22, hoop.y + s * 1.2], [22, hoop.y + s * 1.2], [-17, hoop.y - s * 16], [17, hoop.y - s * 16], [0, hoop.y - s * 25]];
  const dist = sp => Math.hypot(sp[0] - poster.x, sp[1] - poster.y);
  const skip = all.reduce((k, sp, i) => (dist(sp) < dist(all[k]) ? i : k), 0);
  const map = new Map(), mates = team(t).filter(q => q !== poster);
  for (const sp of all.filter((_, i) => i !== skip)) {
    let best = null, bd = 1e9;
    for (const m of mates) if (!map.has(m)) { const d = Math.hypot(m.x - sp[0], m.y - sp[1]); if (d < bd) { bd = d; best = m; } }
    if (best) map.set(best, sp);
  }
  return map;
}

// Start a move. dir (optional) = the direction the user is holding, to pick the side.
function startMove(p, type, dir) {
  const P = g.post; if (!P || p.pm || p.state !== 'free' || p.z > 0) return;
  SFX.squeak();
  if (type === 'hook' || type === 'fade') { endPost(); startShot(p, type); flashMove(p, MOVE_NAME[type]); return; }
  const hoop = HOOPS[p.team], d = hdist(p, hoop) || 1, ux = (hoop.x - p.x) / d, uy = (hoop.y - p.y) / d;
  let lx = -uy, ly = ux; if (ly * sign(p.team) < 0) { lx = -lx; ly = -ly; } // lateral, pointing to the baseline side
  let side = type === 'spin' ? -1 : 1; // drop step to the baseline, spin to the middle
  if (dir && (dir.x || dir.y) && Math.abs(dir.x * lx + dir.y * ly) > 0.3) side = dir.x * lx + dir.y * ly > 0 ? 1 : -1;
  const def = P.def, dv = def ? postDef(def) : 5;
  const ok = Math.random() < clamp(0.5 + (strength(p) - dv) * 0.06 + (type === 'spin' ? 0.03 : 0) - (P.dbl ? 0.15 : 0), 0.2, 0.85);
  const dx = def ? def.x : p.x + ux * 2, dy = def ? def.y : p.y + uy * 2, reach = ok ? 2.4 : 0.6;
  p.pm = {
    type, t: 0, dur: type === 'spin' ? 0.55 : type === 'drop' ? 0.45 : 0.95, ok, side, faked: false,
    from: { x: p.x, y: p.y },
    ctl: { x: p.x + lx * side * 3.2, y: p.y + ly * side * 3.2 },               // swing out around his hip...
    end: { x: dx + lx * side * 2.2 + ux * reach, y: dy + ly * side * 2.2 + uy * reach }, // ...and finish past it
  };
  flashMove(p, MOVE_NAME[type]);
}
function runMove(p, dt) {
  const m = p.pm, def = g.post.def;
  m.t += dt;
  let e, tx, ty;
  if (m.type === 'under') {
    if (m.t < 0.45) { // pump fake: ball up, feet down. A defender who bites leaves his feet.
      p.pose = 'pump'; tx = m.from.x; ty = m.from.y;
      if (!m.faked && m.t > 0.1) { m.faked = true; if (def && def !== g.ctrl && m.ok && def.z === 0) jump(def); }
      e = 0;
    } else {
      if (def === g.ctrl && !m.read) { m.read = true; m.ok = def.z > 0.3 || Math.random() < 0.2; } // you bit, or you didn't
      p.pose = 'step'; const u = Math.min(1, (m.t - 0.45) / (m.dur - 0.45)); e = u * u * (3 - 2 * u);
      tx = m.from.x + (m.end.x - m.from.x) * e; ty = m.from.y + (m.end.y - m.from.y) * e;
    }
  } else {
    const u = Math.min(1, m.t / m.dur); e = u * u * (3 - 2 * u);
    p.pose = m.type;
    p.spinA = m.type === 'spin' ? e * Math.PI * 2 * m.side : 0;
    tx = (1 - e) * (1 - e) * m.from.x + 2 * e * (1 - e) * m.ctl.x + e * e * m.end.x;
    ty = (1 - e) * (1 - e) * m.from.y + 2 * e * (1 - e) * m.ctl.y + e * e * m.end.y;
    if (m.ok && def && def !== g.ctrl && u > 0.3 && !m.beat) { m.beat = true; def.stun = 0.45; } // caught leaning: he's left behind
  }
  p.vx = clamp((tx - p.x) / dt, -32, 32); p.vy = clamp((ty - p.y) / dt, -32, 32);
  if (m.t >= m.dur) {
    p.pm = null; p.spinA = 0; p.vx *= 0.3; p.vy *= 0.3;
    if (m.ok || m.type === 'under') { // free (or committed): go up with it
      endPost();
      if (hdist(p, HOOPS[p.team]) < T.layupRange + 2) startShot(p, 'post');
      else if (p !== g.ctrl) p.driveT = 1.2;
    } else { p.pose = 'backdown'; p.postDecT = rand(0.5, 1.1); g.post.gained = Math.max(0, g.post.gained - 1); }
  }
}

// Called every frame: back-down bumps, moves in progress, and the defense's reaction.
function updatePost(dt) {
  const P = g.post; if (!P) return;
  const p = P.p, hoop = HOOPS[p.team];
  if (g.state !== 'live' || holder() !== p || g.offense !== p.team || (!p.pm && p.state !== 'free') ||
      hdist(p, hoop) > (POST.maxDistance || 18) + 4) { endPost(); return; }
  P.T += dt;
  if (p.pm) { runMove(p, dt); return; }
  p.pose = 'backdown';
  const d = hdist(p, hoop) || 1, ux = (hoop.x - p.x) / d, uy = (hoop.y - p.y) / d, def = P.def;
  // back-down: every half second he drives a shoulder into the defender and takes ground
  P.bumpT -= dt;
  if (def && hdist(def, p) < 3.2 && p.vx * ux + p.vy * uy > 0.8 && P.bumpT <= 0) {
    P.bumpT = 0.5; p.bump = def.bump = 0.25;
    const push = clamp(0.55 + (strength(p) - postDef(def)) * 0.1 + rand(-0.25, 0.25), 0.1, 1.2);
    p.shove = { x: ux * push / 0.15, y: uy * push / 0.15, t: 0.15 }; def.shove = { ...p.shove };
    P.gained += push; SFX.bump();
  }
  // the defender is losing the battle: now and then a teammate comes to double
  const trouble = P.gained > 2.5 || (d < 7 && P.T > 0.6) || (def && def.stun > 0);
  if (trouble && !P.rolled) {
    P.rolled = true;
    if (Math.random() < (POST.doubleTeamChance ?? 0.25)) {
      const helper = team(1 - p.team).filter(q => q !== def && q !== g.ctrl).sort((a, c) => hdist(a, p) - hdist(c, p))[0];
      if (helper) { P.dbl = helper; flashMove(helper, 'DOUBLE'); setBanner('DOUBLE TEAM', 0.9); }
    }
  }
}

// CPU post player: back down, then pick a move; kick it out of a double team.
function cpuPost(p, dt) {
  const P = g.post, hoop = HOOPS[p.team], d = hdist(p, hoop);
  if (p.pm) return [p.x, p.y]; // the move drives his feet
  if ((P.dbl && hdist(P.dbl, p) < 7) || P.T > 2.2) { if (cpuRead(p, dt, false, true)) return [p.x, p.y]; }
  if ((C.rules.shotClock && g.shotClock < 3) || P.T > 5) { startMove(p, d < 11 ? 'hook' : 'fade'); return [p.x, p.y]; }
  p.postDecT -= dt;
  if (p.postDecT <= 0) {
    p.postDecT = rand(0.8, 1.6);
    const r = Math.random();
    if (d < 9) startMove(p, r < 0.32 ? 'hook' : r < 0.55 ? 'drop' : r < 0.78 ? 'spin' : 'under');
    else if (d < 14 && r < 0.7) startMove(p, r < 0.22 ? 'fade' : r < 0.45 ? 'spin' : r < 0.62 ? 'drop' : 'hook');
  }
  return [hoop.x + clamp(p.x - hoop.x, -8, 8) * 0.8, hoop.y - sign(p.team) * 4]; // keep backing him down
}
function cpuMaybePost(p, chance) {
  if (g.post || !isBig(p) || POST.enabled === false || p.state !== 'free' || p.z > 0) return false;
  const d = hdist(p, HOOPS[p.team]);
  if (p.wantPost > 0) { chance = 1; p.wantPost = 0; } // the pass was a post entry
  return d > 4 && d < 16 && Math.random() < chance && startPost(p);
}

// Every once in a while (more often when the defense hasn't got back) a rebound or steal
// turns into a fast break: no play, the ball handler drives straight at the rim.
/* ----- dribble moves -----
   With the ball (not in the post), C + a direction:
     sideways (toward your off hand) — crossover · with turbo — behind the back
     sideways (toward the ball hand) — in-and-out
     no direction — between the legs
     toward the rim — hesitation · with turbo — spin move
     away from the rim — step-back
   A move that beats the defender freezes him, sometimes drops him (ANKLES!).
   A loose move in a defender's face can get picked. */
const DRIB = C.dribble || {};
const DM = {
  cross:  { T: 0.42, name: 'CROSSOVER' },
  inout:  { T: 0.38, name: 'IN & OUT' },
  behind: { T: 0.48, name: 'BEHIND THE BACK' },
  legs:   { T: 0.44, name: 'BETWEEN THE LEGS' },
  hesi:   { T: 0.6,  name: 'HESI' },
  spin:   { T: 0.55, name: 'SPIN MOVE' },
  step:   { T: 0.5,  name: 'STEP-BACK' },
};
const handOf = p => p.bhand || 1; // which side of him (on screen) the ball is on

function ballDefender(p) { // his man if he is close, otherwise whoever is closest in front of him
  const hoop = HOOPS[p.team];
  let best = null, bd = 8;
  for (const q of g.players) {
    if (q.team === p.team) continue;
    const d = hdist(p, q), front = ((q.x - p.x) * (hoop.x - p.x) + (q.y - p.y) * (hoop.y - p.y)) / ((d || 1) * (hdist(p, hoop) || 1));
    const sc = d - (manOf(q) === p ? 1.5 : 0) - front * 1.2;
    if (d < 7.5 && sc < bd) { bd = sc; best = q; }
  }
  return best;
}

// type from the stick: wx, wy = world direction held (0, 0 = none)
function userDribbleMove(p, wx, wy) {
  const hoop = HOOPS[p.team], d = hdist(p, hoop) || 1, ux = (hoop.x - p.x) / d, uy = (hoop.y - p.y) / d;
  const turbo = down('turbo');
  if (!(wx || wy)) return startDribbleMove(p, 'legs');
  const fwd = wx * ux + wy * uy, lat = wx * cv.rx + wy * cv.ry; // toward the rim · sideways on screen
  if (fwd > 0.6) return startDribbleMove(p, turbo ? 'spin' : 'hesi', lat >= 0 ? 1 : -1);
  if (fwd < -0.6) return startDribbleMove(p, 'step');
  const s = lat >= 0 ? 1 : -1;
  return startDribbleMove(p, s === handOf(p) ? 'inout' : turbo ? 'behind' : 'cross', s);
}

function startDribbleMove(p, type, side) {
  if (DRIB.enabled === false || holder() !== p || p.state !== 'free' || p.z > 0 || p.dm || p.inbounding ||
      (p.dmCd || 0) > 0 || (g.post && g.post.p === p)) return false;
  const from = handOf(p);
  const s = type === 'cross' || type === 'behind' || type === 'legs' ? -from : side || from; // where he goes
  const def = ballDefender(p);
  const handle = p.d.handle * 0.75 + p.d.speed * 0.25;
  const bonus = { spin: 0.06, step: 0.04, behind: 0.05, legs: -0.04, inout: 0, cross: 0.02, hesi: 0 }[type];
  // the defender reads him: the same move again (and the same way) is easier to sit on; smart defenders read more
  const log = (p.moveLog = (p.moveLog || []).filter(e => g.time - e.t < (T.readMemory ?? 20)));
  const same = log.filter(e => e.type === type).length + 0.5 * log.filter(e => e.type === type && e.s === s).length;
  const read = def ? same * (T.readPerRepeat ?? 0.07) + (def.d.iq - 6) * 0.02 + (cbOn(def) ? (T.comebackRead ?? 0.06) : 0) : 0;
  log.push({ type, s, t: g.time }); if (log.length > 6) log.shift();
  const ok = !!def && Math.random() < clamp(0.42 + (handle - def.d.perim) * 0.07 + bonus - read - tiredK(p) * 0.18, 0.08, 0.8);
  tire(p, 0.03); // every move costs a little
  if (def && !ok && read > 0.1) flashMove(def, 'READ IT!');
  p.dm = { type, t: 0, T: DM[type].T, from, s, def, ok, hit: false };
  if (type === 'spin') { p.pose = 'spin'; p.spinA = 0; }
  flashMove(p, DM[type].name); SFX.squeak();
  return true;
}

function endDribbleMove(p) {
  const m = p.dm; if (!m) return;
  if (m.type === 'cross' || m.type === 'behind' || m.type === 'legs' || m.type === 'spin') p.bhand = -m.from;
  if (m.type === 'spin') { p.pose = null; p.spinA = 0; }
  p.dm = null; p.dmCd = 0.15;
  if (m.ok && m.type !== 'step') p.burstT = 0.6; // past him: explode to the rim
}

// Feet: plant, then burst. Sets his velocity; the defender reacts at the snap of the move.
function runDribbleMove(p, dt) {
  const m = p.dm;
  if (holder() !== p || p.state !== 'free' || p.z > 0) { endDribbleMove(p); return; }
  m.t += dt;
  const u = Math.min(1, m.t / m.T), hoop = HOOPS[p.team], d = hdist(p, hoop) || 1;
  const fx = (hoop.x - p.x) / d, fy = (hoop.y - p.y) / d, lx = cv.rx * m.s, ly = cv.ry * m.s;
  const spd = T.runSpeed * (0.82 + p.d.speed * 0.03);
  let vf = 0, vl = 0;
  switch (m.type) {
    case 'cross': case 'behind': vl = u < 0.35 ? 0.15 : 1.05; vf = u < 0.35 ? 0.1 : 0.45; break;
    case 'inout': vl = u < 0.5 ? -0.15 : 0.9; vf = 0.5; break;                         // sell the cross, keep going
    case 'legs': vl = 0.25 * Math.sin(u * Math.PI); vf = -0.15; break;                 // reset the defender
    case 'hesi': vf = u < 0.55 ? 0.05 : 1.25; break;                                  // stop, rise... go
    case 'spin': { const a = u * Math.PI * 2; p.spinA = a; vf = 0.75; vl = Math.sin(a) * 0.9; break; }
    case 'step': vf = u < 0.25 ? 0.35 : u < 0.75 ? -1.25 : -0.2; break;               // jab, then hop back
  }
  p.vx = (fx * vf + lx * vl) * spd; p.vy = (fy * vf + ly * vl) * spd;
  // the snap: did he bite?
  if (!m.hit && u >= 0.55) {
    m.hit = true;
    const q = m.def;
    if (q && hdist(p, q) < 7.5) {
      if (m.ok) {
        q.stun = Math.max(q.stun || 0, m.type === 'step' ? 0.45 : 0.6);
        q.vx = -lx * 7 + fx * (m.type === 'step' ? 6 : 0); q.vy = -ly * 7 + fy * (m.type === 'step' ? 6 : 0); // leaning the wrong way
        if (hdist(p, q) < 4.5 && m.type !== 'step' && Math.random() < (DRIB.ankleBreakChance ?? 0.2) * (1 + guardK(p).h * 1.5)) {
          q.fallT = 1.1; q.fallDir = -m.s; q.stun = 1.2;
          setBanner('ANKLES!', 1.2); cheerFor(p.team, 1); g.hype = Math.min(3, g.hype + 1.5);
        }
      } else if (!m.ok && !(q.stun > 0) && u > 0.2) { // read it: mirror the burst and stay in front
        q.vx = p.vx * 0.95; q.vy = p.vy * 0.95;
      }
      if (!m.ok && hdist(p, q) < 3 && ['cross', 'legs', 'behind', 'inout'].includes(m.type) && q.stealCd <= 0) {
        const base = q === g.ctrl ? T.userStealChance : q.team === 1 ? T.cpuStealChance[g.diff] : 0.03;
        q.stealCd = T.stealCooldown; swipe(q, p);
        if (Math.random() < base * 1.2 * q.d.steal / 7 * clamp(1 + (6 - p.d.handle) * 0.08, 0.6, 1.4) * (1 + tiredK(p) * 0.6)) { endDribbleMove(p); stat(q, 'stl'); stat(p, 'to'); giveBall(q); SFX.steal(); setBanner('PICKED!', 0.9); return; }
      }
    }
  }
  if (u >= 1) {
    const after = m.after; endDribbleMove(p);
    if (after === 'shoot' && p !== g.ctrl) startShot(p);
    if (after === 'drive' && p !== g.ctrl) { p.driveT = 1.3 + guardK(p).l * 0.8; p.turbo = true; }
  }
}

// Where the ball is during a move: [side (−1…1 of a dribble width), height, depth toward the rim]
function dribbleBall(p) {
  const m = p.dm, u = Math.min(1, m.t / m.T), sm = u * u * (3 - 2 * u), bounce = 0.45 + 2.4 * Math.pow(Math.abs(u - 0.5) * 2, 1.2);
  switch (m.type) {
    case 'cross': return [m.from + (-m.from - m.from) * sm, bounce, 0.25];
    case 'inout': return [m.from * (1 - 0.85 * Math.sin(u * Math.PI)), bounce, 0.25];
    case 'legs': return [m.from + (-m.from - m.from) * sm, 0.4 + 2.2 * Math.pow(Math.abs(u - 0.5) * 2, 1.4), 0.1];
    case 'behind': return [m.from + (-m.from - m.from) * sm, 1.1 + 1.6 * Math.abs(u - 0.5) * 2, -1.1 * Math.sin(u * Math.PI)];
    case 'hesi': { const k = u < 0.55 ? 2.6 : 2.6 * 2; return [m.from, 0.5 + Math.abs(Math.sin(u * Math.PI * k)) * 2.3, 0.2]; }
    case 'step': return [m.from * 0.8, u < 0.25 ? 1.2 : 2.9, 0.4];
  }
  return [m.from, 2, 0];
}

// CPU: shake the man in front of him now and then — to get to the rim or to get a shot off
function cpuDribbleMove(p, d) {
  const def = ballDefender(p);
  const gk = guardK(p);
  if (!def || hdist(p, def) > 7 || Math.random() > (DRIB.cpuMoveChance ?? 0.5) * (1 + gk.h * 0.8)) return false;
  const isThree = d > 23.75 || Math.abs(p.x) > 22, shooter = (isThree ? p.d.three : p.d.mid) >= 7;
  const r = Math.random(), s = Math.random() < 0.5 ? 1 : -1;
  let type, after = 'drive';
  const sk = shooterK(p); // a three-point shooter's moves set up his jumper: more step-backs, and pull-ups after the move
  if ((sk > 0 || gk.t > 0) && d > 20 && d < 26.5 && Math.random() < sk * 0.6 + gk.t * 0.45) after = 'shoot'; // only near the arc, never a heave
  if (shooter && d < 27 && r < 0.3 + sk * 0.35 + gk.t * 0.2) { type = 'step'; after = 'shoot'; }
  else if (gk.l > 0 && after !== 'shoot' && d < 30 && r < 0.3 + gk.l * 0.35) type = Math.random() < 0.6 ? 'hesi' : 'spin'; // attack moves for a driver
  else if (r < 0.5) type = s === handOf(p) ? 'inout' : 'cross';
  else if (r < 0.62) type = 'behind';
  else if (r < 0.74) type = 'legs';
  else if (r < 0.88) type = 'hesi';
  else type = 'spin';
  if (type === 'behind' || type === 'legs' || type === 'cross') { if (!startDribbleMove(p, type)) return false; }
  else if (!startDribbleMove(p, type, s)) return false;
  p.dm.after = type === 'legs' && after !== 'shoot' ? null : after;
  return true;
}

function maybeFastBreak(p) {
  const t = p.team, hoop = HOOPS[t], bd = hdist(p, hoop);
  if (bd < 45 || !(PB.fastBreakChance > 0)) return false;
  const back = team(1 - t).filter(q => hdist(q, hoop) < bd - 3).length; // defenders already below the ball
  const push = t === 1 ? 1.6 + cpuAggro(t) : 1;
  if (!(t === 1 && back <= 1) && Math.random() > PB.fastBreakChance * push * (back <= 2 ? 2 : back <= 3 ? 1.2 : 0.6)) return false;
  const runners = team(t).filter(q => q !== p).sort((a, c) => fromBaseline(t, a.y) - fromBaseline(t, c.y)).slice(0, 2)
    .sort((a, c) => a.x - c.x); // lane 0 runs the -x wing, lane 1 the +x wing
  g.fast = { t, T: 0, lanes: runners };
  setBanner('FAST BREAK', 1);
  return true;
}

function newPossession(t) {
  if (g.quarter < C.rules.quarters) g.clutchShown = false;
  endPlay(); endPost();
  g.fast = null; g.possT = 0; g.fcT = 0;
  g.playsThisPoss = 0;
  g.assign[1 - t] = [0, 1, 2, 3, 4]; // everyone picks up his own man
  chooseDefense(1 - t);
}

/* ----- man-to-man: assignments, switches, help ----- */
const manOf = p => g.players[(1 - p.team) * 5 + g.assign[p.team][p.i]];
/* Coverage, every frame, whatever the defense: nobody on offense is ever left alone with the ball.
   closer  — a pass is in the air: his man (or, in a zone or if his man is you and you're far
             away, the nearest teammate) sprints at the catch to close out
   contest — a shooter rising: the closest defender runs at him with a hand up
   pickup  — the ball handler has nobody within 6 ft: the closest defender steps up on him
   You're never moved for: the AI covers for you when you wander off. */
function updateCover() {
  const off = g.offense, b = g.ball, h = holder(), C0 = g.cover = { closer: null, contest: null, pickup: null };
  if (off < 0 || g.state !== 'live') return;
  const defs = team(1 - off).filter(q => q !== g.ctrl && q.z === 0 && !(q.fallT > 0));
  const nearest = (pt, max) => { let best = null, bd = max; for (const q of defs) { const d = hdist(q, pt); if (d < bd) { bd = d; best = q; } } return best; };
  const zone = g.defSet[1 - off] && team(1 - off).some(q => defTarget(q));
  if (b.state === 'pass' && b.target && b.target.team === off && !b.target.inbounding) {
    const c = b.target, own = !zone ? team(1 - off).find(q => manOf(q) === c) : null;
    C0.closer = own && own !== g.ctrl && hdist(own, c) < 26 ? own : nearest(c, 30);
  }
  if (h && h.team === off && !h.inbounding) {
    if (h.state === 'shoot') C0.contest = nearest(h, 12);
    else if (h.state === 'free' && fromBaseline(off, h.y) < 36 && !team(1 - off).some(q => hdist(q, h) < 6)) C0.pickup = nearest(h, 40);
  }
}
function updateDefense(dt) {
  g.helpers = [];
  const off = g.offense;
  updateCover();
  // the CPU down 10 or more locks in: better shots, tighter D, more effort (tuning: comeback*)
  const cb = cpuComeback();
  if (cb && !g.comeback) { setBanner(`${g.teams[1].name.toUpperCase()} LOCK IN`, 1.4); }
  g.comeback = cb;
  if (off < 0 || g.state !== 'live') return;
  const dT = 1 - off, defs = g.players.filter(q => q.team === dT), A = g.assign[dT], hoop = HOOPS[off];
  for (const q of defs) if (q.switchT > 0) q.switchT -= dt;
  if (g.post && g.post.p.team === off) { if (g.post.dbl) g.helpers = [g.post.dbl]; return; } // post: no help unless it's a double
  if (g.defSet[dT] && defs.some(q => defTarget(q))) return; // a zone / press is running instead

  // Switch when two defenders would clearly be better off trading men — what happens
  // when a screen catches one of them or a cutter runs past.
  g.switchT -= dt;
  if (g.switchT <= 0) {
    g.switchT = 0.15;
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
      const D1 = defs[i], D2 = defs[j], M1 = manOf(D1), M2 = manOf(D2);
      const a = hdist(D1, M1), b = hdist(D2, M2), cur = a + b, sw = hdist(D1, M2) + hdist(D2, M1);
      if (Math.max(a, b) > 5 && sw < cur - 4.5 && hdist(M1, M2) < 15 && D1.switchT <= 0 && D2.switchT <= 0) {
        [A[i], A[j]] = [A[j], A[i]];
        D1.switchT = D2.switchT = 0.9;
      }
    }
  }

  // Help: when the ball handler attacks the rim, defenders collapse into his path.
  // One helper if his man is still with him, two if he's been beaten or is at the rim.
  const h = holder();
  if (h && h.team === off && !h.inbounding && h.state === 'free') {
    const dh = hdist(h, hoop), own = defs.find(q => manOf(q) === h);
    const toward = ((hoop.x - h.x) * h.vx + (hoop.y - h.y) * h.vy) / (dh || 1); // speed toward the rim
    const beaten = !own || hdist(own, hoop) > dh + 1 || hdist(own, h) > 4.5;
    const attacking = dh < 24 && (toward > 5 || h.driveT > 0 || dh < 10);
    if (attacking && (beaten || dh < 16)) {
      const n = beaten || dh < 11 ? 2 : 1;
      const front = { x: h.x + (hoop.x - h.x) / (dh || 1) * 5, y: h.y + (hoop.y - h.y) / (dh || 1) * 5 };
      g.helpers = defs.filter(q => q !== own && q !== g.ctrl && hdist(q, front) < 20)
        .sort((a, c) => hdist(a, front) - hdist(c, front)).slice(0, n);
    }
  }
}

// A helper planted in front of the driver stops him: no more ground toward the rim,
// the CPU driver gives up the drive and looks to kick it out, and the helper may poke it loose.
function stopDrives() {
  const h = holder(); if (!h || !g.helpers.length || h.z > 0 || h.state !== 'free' || h.pm || g.post) return;
  const hoop = HOOPS[h.team], dh = hdist(h, hoop) || 1, nx = (hoop.x - h.x) / dh, ny = (hoop.y - h.y) / dh;
  for (const q of g.players) {
    if (q.team === h.team || q.z > 0) continue;
    const d = hdist(q, h);
    const inFront = ((q.x - h.x) * nx + (q.y - h.y) * ny) > 0.4;
    if (d < 2.6 && inFront) {
      const vin = h.vx * nx + h.vy * ny;
      if (vin > 0) { h.vx -= nx * vin * 0.9; h.vy -= ny * vin * 0.9; }
      if (h.driveT > 0) { h.driveT = 0; h.readT = 0; }
      if (g.fast && g.fast.t === h.team && g.fast.T > 0.5) { g.fast = null; h.readT = 0; } // walled off: pull it out
      if (g.helpers.includes(q) && q.stealCd <= 0 && Math.random() < 0.006) trySteal(q);
    }
  }
}

/* Walling up: a ball handler strolling into the paint (no turbo, no move) runs into the defender in
   front of him. A strong defender (STR, with some PER) stops him cold and bumps him back out, so you
   can't just walk the ball to the rim; a weak one only slows him. A strong, tight handler gives less ground. */
// While your inbound is waiting, the man you run can't get closer to the rim than the top of the
// three-point arc (no sneaking into the paint for a free layup off the pass)
const INB_LINE = 29.5; // feet from the baseline you attack (the arc tops out at 29)
function inboundLine(dt) {
  const ih = holder(), c = g.ctrl;
  if (g.cd || !ih || !ih.inbounding || ih.team !== 0 || !c || c === ih || c.team !== 0) return;
  const lim = 94 - INB_LINE;
  if (c.y <= lim) { c._inbY = c.y; return; }
  // over the line: no further in, and he backs out to it (a step at a time if he started inside)
  c.y = Math.max(lim, Math.min(c.y, c._inbY ?? c.y) - 14 * dt); c._inbY = c.y; if (c.vy > 0) c.vy = 0;
  if (!(c.flashT > 0)) flashMove(c, 'STAY OUT TOP');
}
function bodyUp(dt) {
  const h = holder();
  if (h && h.bodyCd > 0) h.bodyCd -= dt;
  if (!h || g.cd || g.state !== 'live' || h.z > 0 || h.state !== 'free' || h.inbounding || h.pm || h.dm || (g.post && g.post.p === h)) return;
  const hoop = HOOPS[h.team], dh = hdist(h, hoop) || 1;
  if (dh > 16) return; // the paint and just outside it
  const nx = (hoop.x - h.x) / dh, ny = (hoop.y - h.y) / dh, vin = h.vx * nx + h.vy * ny, sp = Math.hypot(h.vx, h.vy);
  if (vin <= 0.4 || (h.turbo && sp > T.runSpeed * 0.9)) return; // only a walk toward the rim; a real drive is the drive's business
  let best = null, bk = 0;
  for (const q of g.players) {
    if (q.team === h.team || q === g.ctrl || q.z > 0 || q.stun > 0 || q.fallT > 0) continue;
    const dx = q.x - h.x, dy = q.y - h.y, d = Math.hypot(dx, dy);
    if (d > 3.2 || (dx * nx + dy * ny) / (d || 1) < 0.45) continue; // close, and between him and the rim
    const dpow = q.d.strength * 0.6 + (q.d.perim ?? 5) * 0.4, hpow = h.d.strength * 0.7 + (h.d.handle ?? 5) * 0.3;
    const k = clamp((dpow - 5) / 3, 0, 1) * clamp(0.6 + (dpow - hpow) * 0.22, 0.15, 1.25);
    if (k > bk) { bk = k; best = q; }
  }
  if (!best) return;
  const stop = Math.min(1, bk * 1.1); // how much of his push toward the rim dies on the defender's chest
  h.x -= nx * vin * stop * dt; h.y -= ny * vin * stop * dt; h.vx -= nx * vin * stop; h.vy -= ny * vin * stop;
  if (bk > 0.5 && !(h.bodyCd > 0)) { // a big man walls him up and bumps him back
    const back = 6 + bk * 6;
    h.shove = { x: -nx * back, y: -ny * back, t: 0.16 }; h.bodyCd = 0.7;
    flashMove(h, 'BODIED'); flashMove(best, 'WALLED UP'); SFX.squeak(h === g.ctrl ? 1 : 0.6);
    if (h.driveT > 0) h.driveT = 0;
  }
}

/* ================= 5. BALL ================= */
function doPass(p, target) {
  const b = g.ball;
  b.state = 'pass'; b.holder = null; b.target = target; b.passer = p; b.t = 0; b.tip = false; b.rolled = new Set();
  b.x = p.x; b.y = p.y; b.z = p.z + 4.5; b.lastTouch = p.team;
  b.inb = !!p.inbounding; // an inbound pass always gets there (nobody can jump it)
  p.inbounding = false;
  if (p.team === 0) g.ctrl = target;
  SFX.pass();
}

function giveBall(p) {
  const b = g.ball;
  if (b.rimmed && b.state === 'loose' && p.st) { // off the rim: a rebound
    p.rebT = 0.6; keepIn(p, 0.6);
    if (b.lastTouch === p.team) { p.st.reb++; p.st.oreb = (p.st.oreb || 0) + 1; grade(p, GRADE_W.oreb); } else stat(p, 'reb');
  }
  // a teammate's pass (not the tip) sets up a possible assist
  if (b.state === 'pass' && !b.tip && b.passer && b.passer.team === p.team) { p.astFrom = b.passer; p.astT = g.time; } else p.astFrom = null;
  // the CPU swings it: you take over whoever's guarding the man who caught it (or the closest one)
  if (b.state === 'pass' && p.team === 1 && b.passer && b.passer.team === 1 && g.players.some(q => q.team === 0)) {
    const mine = team(0), on = mine.find(q => manOf(q) === p) || mine.slice().sort((a, c) => hdist(a, p) - hdist(c, p))[0];
    if (on && on !== g.ctrl) { g.ctrl = on; g.swList = null; }
  }
  g.lastHolder = p;
  b.state = 'held'; b.holder = p; b.lastTouch = p.team;
  if (p.team !== g.offense) {
    g.offense = p.team; g.shotClock = C.rules.shotClock;
    for (const q of g.players) { q.driveT = 0; q.cutT = 0; }
    newPossession(p.team);
    if (g.state === 'live' && !p.inbounding && !maybeFastBreak(p)) maybeTransition(p);
  } else if (b.rimmed) g.shotClock = C.rules.shotClock;
  b.rimmed = false;
  p.aiT = rand(0.4, 0.8);
  if (p.team === 0) g.ctrl = p;
  else if (holderChangedToCpu(p)) {
    let best = null, bd = 1e9;
    for (const q of team(0)) { const d = hdist(q, p); if (d < bd) { bd = d; best = q; } }
    g.ctrl = team(0).find(q => manOf(q) === p) || best;
  }
}
// When the CPU first gains the ball (a CPU pass after that is handled at the top of giveBall)
let lastCpuPossession = false;
function holderChangedToCpu() { const was = lastCpuPossession; lastCpuPossession = true; return !was; }

/* The ball: a hollow sphere 0.4 ft across the middle (BALL_R), with spin.
   Held, passed and shot balls follow their scripts; the spin just looks right (backspin on shots and
   passes, rolling with the dribbler). Loose balls are real physics: gravity, a little air drag, the
   rim (a ring 0.75 ft round) and backboard to bounce off, and a floor that grips: a ball with backspin
   checks up when it lands, a ball with no bounce left rolls and slows. */
const BALL_R = 0.4;
const rotMat = (x, y, z, a) => { const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c]; };
const mul3 = (a, b) => { const o = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]; return o; };
function tidy3(m) { // keep the turning ball's orientation a clean rotation
  let [ax, ay, az] = [m[0], m[3], m[6]], l = Math.hypot(ax, ay, az); ax /= l; ay /= l; az /= l;
  let [bx, by, bz] = [m[1], m[4], m[7]]; const d = ax * bx + ay * by + az * bz; bx -= ax * d; by -= ay * d; bz -= az * d; l = Math.hypot(bx, by, bz); bx /= l; by /= l; bz /= l;
  const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
  return [ax, bx, cx, ay, by, cy, az, bz, cz];
}
// spin (rad/s about x, y, z) of a ball rolling along the floor at (vx, vy); k < 0 for backspin
const rollSpin = (vx, vy, k = 1) => [-vy / BALL_R * k, vx / BALL_R * k];

function updateBall(dt) {
  const b = g.ball;
  if (!b.R) { b.R = rotMat(1, 0, 0, 0.5); b.wx = b.wy = b.wz = 0; b.sq = 0; }
  const px = b.x, py = b.y, was = b.state;
  updateBallCore(dt);
  // how it spins in the scripted states
  const ease = (wx, wy, k) => { const e = Math.min(1, dt * k); b.wx += (wx - b.wx) * e; b.wy += (wy - b.wy) * e; b.wz += (0 - b.wz) * e; };
  if (b.state === 'held' && dt > 0) { const [wx, wy] = rollSpin((b.x - px) / dt, (b.y - py) / dt, 0.6); ease(wx, wy, 8); }
  else if (b.state === 'pass' || b.state === 'oop' || b.state === 'shot') {
    const dx = b.state === 'shot' ? b.tx - b.sx : b.x - px, dy = b.state === 'shot' ? b.ty - b.sy : b.y - py, d = Math.hypot(dx, dy) || 1;
    const [wx, wy] = rollSpin(dx / d, dy / d, -(b.state === 'shot' ? 15 : 9) * BALL_R);   // backspin
    ease(wx, wy, 10);
  }
  // turn the ball by its spin
  const w = Math.hypot(b.wx, b.wy, b.wz);
  if (w * dt > 1e-5) { b.R = mul3(rotMat(b.wx / w, b.wy / w, b.wz / w, w * dt), b.R); if ((b.rn = (b.rn || 0) + 1) % 120 === 0) b.R = tidy3(b.R); }
  if (b.sq > 0) b.sq = Math.max(0, b.sq - dt);
  if (was !== b.state && b.state === 'dead') b.wz = 0;
}

// the rim and the backboard (only a live loose ball hits them)
function hitHoop(b, h) {
  const dx = b.x - h.x, dy = b.y - h.y, dh = Math.hypot(dx, dy);
  if (dh > 4.5 || b.z < RIM_H - 2 || b.z > RIM_H + 4) { /* nowhere near this rim */ }
  else {
    if (dh > 1e-4) {   // the iron: a ring 0.75 ft round
      const rx = h.x + dx / dh * 0.75, ry = h.y + dy / dh * 0.75, ex = b.x - rx, ey = b.y - ry, ez = b.z - RIM_H, d = Math.hypot(ex, ey, ez);
      if (d < BALL_R && d > 1e-4) {
        const nx = ex / d, ny = ey / d, nz = ez / d, vn = b.vx * nx + b.vy * ny + b.vz * nz;
        if (vn < 0) {
          b.vx -= 1.5 * vn * nx; b.vy -= 1.5 * vn * ny; b.vz -= 1.5 * vn * nz;   // bounce, 0.5 of it back
          b.vx *= 0.86; b.vy *= 0.86;                                            // the iron grabs a little
          b.wx *= 0.6; b.wy *= 0.6; b.wz += rand(-6, 6);                        // and knocks the spin about
          if (-vn > 3 && (g.time - (b.rimT || -9)) > 0.12) { SFX.rim(); b.rimT = g.time; }
          b.rimmed = true;
        }
        b.x = rx + nx * BALL_R; b.y = ry + ny * BALL_R; b.z = RIM_H + nz * BALL_R;
      }
    }
    // a missed shot doesn't drop through: inside the ring on the way down, it rolls off the iron
    if (dh < 0.75 && b.z < RIM_H + 0.3 && b.z > RIM_H - 0.6 && b.vz < 0) {
      const ux = dh > 1e-3 ? dx / dh : rand(-1, 1), uy = dh > 1e-3 ? dy / dh : rand(-1, 1), ul = Math.hypot(ux, uy) || 1;
      b.vz = Math.abs(b.vz) * 0.45; b.vx += ux / ul * 4; b.vy += uy / ul * 4; b.z = RIM_H + 0.3;
      if ((g.time - (b.rimT || -9)) > 0.12) { SFX.rim(); b.rimT = g.time; }
    }
  }
  // the backboard: 6 ft wide, from 9 to 12.5 ft up, 1.25 ft behind the rim
  const sgn = h.y < 47 ? 1 : -1, by = h.y - sgn * 1.25, side = (b.y - by) * sgn;
  if (Math.abs(b.x - h.x) < 3 + BALL_R && b.z > 9 - BALL_R && b.z < 12.5 + BALL_R && side < BALL_R && side > -0.8) {
    if (b.vy * sgn < 0) { b.vy = -b.vy * 0.6; b.vx *= 0.9; b.vz *= 0.9; if (Math.abs(b.vy) > 3) SFX.bounce(); }
    b.y = by + sgn * BALL_R;
  }
}

// a loose ball: gravity, drag, rim, board, and a floor with grip, in small steps
function ballFree(b, dt) {
  const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
  let landed = false;
  for (let i = 0; i < n; i++) {
    b.vz -= BALL_GRAV * h;
    const drag = 1 - 0.05 * h; b.vx *= drag; b.vy *= drag; b.vz *= drag;
    b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
    if (b.state === 'loose') for (const hp of HOOPS) hitHoop(b, hp);
    if (b.z < BALL_R) {
      b.z = BALL_R;
      const vin = -b.vz;
      // grip: the bottom of the ball rubs on the floor, trading speed for spin (a hollow ball, I = 2/3 m r^2)
      const slx = b.vx - b.wy * BALL_R, sly = b.vy + b.wx * BALL_R;
      if (vin > 1.6) {
        if (vin > 4) SFX.bounce();
        b.vz = vin * 0.74;                                   // a basketball keeps about three quarters
        b.sq = Math.min(0.09, vin * 0.006);                  // and squashes for a moment
        const k = 0.32;
        b.vx -= k * slx; b.vy -= k * sly;
        b.wx += 1.5 / BALL_R * (-k * sly); b.wy += 1.5 / BALL_R * (k * slx);
        landed = true;
      } else {                                               // no bounce left: it rolls
        b.vz = 0;
        b.vx -= 0.4 * slx * Math.min(1, h * 20); b.vy -= 0.4 * sly * Math.min(1, h * 20);
        const sp = Math.hypot(b.vx, b.vy), dec = 2.2 * h;
        if (sp > dec) { b.vx -= b.vx / sp * dec; b.vy -= b.vy / sp * dec; } else { b.vx = b.vy = 0; }
        [b.wx, b.wy] = rollSpin(b.vx, b.vy); b.wz *= 0.9;
        landed = true;
      }
    } else { const sd = 1 - 0.1 * h; b.wx *= sd; b.wy *= sd; b.wz *= sd; }
  }
  return landed;
}

function updateBallCore(dt) {
  const b = g.ball;
  if (b.noPick > 0) b.noPick -= dt;
  if (b.state === 'held') {
    const p = b.holder, hs = handOf(p) * 1.1;
    b.x = p.x + cv.rx * hs; b.y = p.y + cv.ry * hs;
    if (p.state === 'shoot' || p.state === 'drive' || p.pose === 'pump') { b.x = p.x; b.y = p.y; b.z = p.z + 7.4 * buildOf(p).reach; }
    else if (p.pose === 'spin') { // the ball swings round with him
      const a = p.spinA || 0; b.x = p.x + cv.rx * Math.cos(a) * 1.2; b.y = p.y + cv.ry * Math.cos(a) * 1.2; b.z = 3.6;
    }
    else if (p.z > 0) b.z = p.z + 5;
    else if (p.dm) {
      const [side, z, depth] = dribbleBall(p), hoop = HOOPS[p.team], dd = hdist(p, hoop) || 1, prev = b.z;
      b.x = p.x + cv.rx * side * 1.1 + (hoop.x - p.x) / dd * depth; b.y = p.y + cv.ry * side * 1.1 + (hoop.y - p.y) / dd * depth; b.z = z;
      if (prev > z && z < 0.8 && !b.bounced) { SFX.bounce(); b.bounced = true; b.sq = 0.06; } else if (z > 1.5) b.bounced = false;
    }
    else {
      const ph = (g.time * 2.6) % 1, prev = b.z;
      b.z = 0.5 + Math.abs(Math.sin(ph * Math.PI)) * 2.6;
      if (prev > b.z && b.z < 0.75 && !b.bounced) { SFX.bounce(); b.bounced = true; b.sq = 0.06; } else if (b.z > 1.5) b.bounced = false;
    }
    if (p.team === 0) lastCpuPossession = false;
    return;
  }
  if (b.state === 'oop') { updateOop(dt); return; }
  if (b.state === 'pass') {
    b.t += dt;
    const t = b.target, dx = t.x - b.x, dy = t.y - b.y, d = Math.hypot(dx, dy), step = T.passSpeed * (0.82 + (b.passer ? b.passer.d.pass : 6) * 0.03) * dt;
    if (d <= step + 1.3) { giveBall(t); return; }
    b.x += dx / d * step; b.y += dy / d * step; b.z += (t.z + 4.5 - b.z) * Math.min(1, dt * 6);
    if (!b.tip && !b.inb) for (const q of g.players) {
      if (q.team === b.passer.team || b.rolled.has(q)) continue;
      if (hdist(q, b) < (T.interceptRange ?? 1.7) && b.z < q.z + 8) {
        b.rolled.add(q); swipe(q, null);
        const ch = q === g.ctrl ? T.userInterceptChance : q.team === 1 ? T.cpuInterceptChance[g.diff] : 0.1;
        if (Math.random() < ch * q.d.steal / 7 * clamp(1 + (6 - b.passer.d.pass) * 0.07, 0.65, 1.35)) { stat(q, 'stl'); stat(b.passer, 'to'); giveBall(q); SFX.steal(); setBanner('INTERCEPTED!', 0.9); return; }
      }
    }
    if (b.t > 2.5) { b.state = 'loose'; b.vx = b.vy = 0; b.vz = 0; }
    return;
  }
  if (b.state === 'shot') {
    b.t += dt;
    const u = Math.min(1, b.t / b.T);
    b.x = b.sx + (b.tx - b.sx) * u; b.y = b.sy + (b.ty - b.sy) * u;
    b.z = b.sz + b.vz0 * b.t - 0.5 * BALL_GRAV * b.t * b.t;
    if (b.t >= b.T) {
      if (b.make) scoreBasket();
      else {
        SFX.rim();
        if (b.foul) { startFreeThrows(b.shooter, b.pts, false); return; }
        // off the rim for real: the ball keeps the speed it came in with and bounces off the iron
        b.state = 'loose'; b.rimmed = true; b.noPick = 0.25; b.z = RIM_H + 0.28;
        b.vx = (b.tx - b.sx) / b.T + rand(-1.2, 1.2); b.vy = (b.ty - b.sy) / b.T + rand(-1.2, 1.2); b.vz = b.vz0 - BALL_GRAV * b.T;
      }
    }
    return;
  }
  if (g.ft && b.state === 'dead') { b.vx = b.vy = b.vz = 0; return; } // free throws script the ball themselves: no gravity fighting them
  // toss / loose / dead: real physics (rim, backboard, a floor with grip)
  if (ballFree(b, dt)) {
    if (b.state === 'loose' && C.rules.outOfBounds && g.state === 'live' && !g.cd && (Math.abs(b.x) > 25 || b.y < 0 || b.y > 94)) {
      violation('OUT OF BOUNDS', 1 - b.lastTouch); return;
    }
  }
  if (Math.abs(b.x) > 31) { b.x = clamp(b.x, -31, 31); b.vx *= -0.5; }
  if (b.y < -6 || b.y > 100) { b.y = clamp(b.y, -6, 100); b.vy *= -0.5; }
  if (b.state === 'loose' && b.noPick <= 0 && g.state === 'live') {
    let best = null, bd = 2.4;
    for (const p of g.players) {
      if (p.stun > 0) continue;
      const rb = p.team === g.offense ? p.d.oreb ?? p.d.reb : p.d.reb; // offensive boards use ORB, defensive DRB
      const d = hdist(p, b) - (b.rimmed ? (rb - 5) * 0.12 : 0);
      if (d < bd && b.z <= p.z + 8.5 && b.z >= p.z - 0.5) { bd = d; best = p; }
    }
    if (best) giveBall(best);
  }
}

/* ================= 6. RULES & FLOW ================= */
/* ----- meters for the jump ball and the free-throw line -----
   Both work like the shot meter: hold SHOOT, the white fill climbs, let go in the green box. */
function meterGreenStart(gw) { return (1 - gw) / (1 + gw); }
function setTiming(off, green, gw) { // off < 0 early, > 0 late (fraction of the meter)
  const a = Math.abs(off);
  const word = green ? 'EXCELLENT' : (a < gw * 1.5 ? 'SLIGHTLY ' : a < gw * 3.5 ? '' : 'VERY ') + (off < 0 ? 'EARLY' : 'LATE');
  g.timing = { word, green, t: 0, grade: green ? 'A+' : a < gw * 1.5 ? 'B' : a < gw * 3.5 ? 'C' : 'D' };
}
function showMeterResult(p, fill, green, gw) {
  if (p.labelX !== undefined) g.meter = { spot: meterSpot(p), fill, green, t: 0, gw };
}

/* Jump ball: a tapping battle. After "TIP-OFF", tap SHOOT (or PASS: alternate them to go faster)
   as fast as you can. Every tap pumps your POWER bar and it leaks back down all the time, so you
   have to keep going. The CPU's center taps too: faster on harder levels and for a better
   rebounder, in bursts, so he can catch you late. When time's up the ref tosses it, both
   centers jump, and the fuller bar wins the tip (within a hair, the bigger, better rebounder
   gets there first). Tune it in config.js -> tipOff. */
const JB = { v: 20, G: 26 };
const TIP = () => Object.assign({ intro: 1.4, seconds: 3, tapPower: 0.05, drain: 0.55, cpuTaps: [5, 6.3, 7.6], yourTapBoost: 1.3 }, C.tipOff || {});
const jbIdeal = () => JB.v / JB.G - T.jumpVel / GRAV; // jump now and your hand peaks with the ball
function updateJumpBall(dt) {
  const b = g.ball, me = g.players[4], cpu = g.players[9], K = TIP();
  const J = g.jb || (g.jb = { t: 0, phase: 'intro', mine: 0, cpu: 0, taps: 0, cpuAcc: 0, burst: 1, burstT: 0, form: rand(0.88, 1.12), tossT: -1, doneT: -1, myFlash: 0, cpuFlash: 0 });
  if (g.ctrl !== me && J.t === 0) g.ctrl = me;
  J.t += dt;
  // the ball sits in the ref's hands until the toss
  b.x = 0; b.y = 47; b.vx = b.vy = 0;
  const keep = Math.exp(-K.drain * dt); // the bars leak back down
  if (J.phase === 'intro') {
    b.z = 4.5; b.vz = 0;
    if (J.t >= K.intro) { J.phase = 'mash'; J.mashT = 0; SFX.whistle(); }
    return;
  }
  if (J.phase === 'mash') {
    b.z = 4.5; b.vz = 0;
    J.mashT += dt;
    // you: every tap pumps the bar (a good rebounder gets a little more out of each one)
    const taps = (hit('shoot') ? 1 : 0) + (hit('pass') ? 1 : 0);
    const myGain = K.tapPower * (1 + (me.d.reb - 5) * 0.02) * (K.yourTapBoost ?? 1);
    J.mine = clamp(J.mine * keep + taps * myGain, 0, 1); J.taps += taps;
    if (taps) J.myFlash = 0.08;
    // them: taps at a rate set by difficulty and his rebounding (±12% good day / bad day), in bursts
    J.burstT -= dt;
    if (J.burstT <= 0) { J.burstT = rand(0.3, 0.7); J.burst = rand(0.65, 1.35); }
    const rate = (K.cpuTaps[g.diff] + (cpu.d.reb - 5) * 0.25) * J.form * J.burst * (J.mashT < 0.3 ? 0.5 : 1); // a slow first tap
    J.cpuAcc += rate * dt;
    const cpuGain = K.tapPower * (1 + (cpu.d.reb - 5) * 0.02);
    J.cpu *= keep;
    while (J.cpuAcc >= 1) { J.cpuAcc -= 1; J.cpu = Math.min(1, J.cpu + cpuGain); J.cpuFlash = 0.08; }
    J.myFlash = Math.max(0, J.myFlash - dt); J.cpuFlash = Math.max(0, J.cpuFlash - dt);
    if (J.mashT >= K.seconds) {
      J.phase = 'toss'; J.tossT = 0;
      const edge = (me.d.reb - cpu.d.reb) * 0.004 + (me.hgt - cpu.hgt) * 0.006 + 0.03; // ties go to you // size and boards break near-ties
      J.winner = J.mine + edge >= J.cpu ? 0 : 1;
      J.final = [J.mine, J.cpu];
      SFX.whistle();
    }
    return;
  }
  // the toss: up it goes, both jump, and the winner's hand gets there
  J.tossT += dt;
  const tt = J.tossT, apex = JB.v / JB.G;
  const z = 4.5 + JB.v * tt - 0.5 * JB.G * tt * tt; b.z = tt < apex ? z : Math.max(9.5, z); b.vz = b.z > 9.5 ? JB.v - JB.G * tt : 0;
  if (!J.jumped && tt >= jbIdeal() - 0.04) { J.jumped = true; jump(me); jump(cpu); }
  if (J.jumped && J.doneT < 0 && tt >= apex) J.doneT = J.t;
  if (J.doneT >= 0 && J.t - J.doneT > 0.12) {
    const winner = J.winner, pg = g.players[winner * 5];
    b.state = 'pass'; b.target = pg; b.passer = g.players[winner * 5 + 4]; b.t = 0; b.tip = true; b.rolled = new Set();
    g.state = 'live'; g.jb = null; SFX.pass();
    g.ctrl = winner === 0 ? pg : me;
    setBanner(winner === 0 ? 'YOU WIN THE TIP!' : 'THEY WIN THE TIP', 1.1);
  }
}

// the tip-off screen: TIP-OFF, the two POWER bars and the tap hint
function drawTipOff(J) {
  const K = TIP();
  const pop = J.phase === 'intro' ? clamp(J.t / 0.25, 0, 1) : 1;
  const ty = J.phase === 'intro' ? H * 0.42 : 70, ts = J.phase === 'intro' ? 64 * (0.6 + 0.4 * pop) : 34;
  if (J.phase !== 'toss') heavy('TIP-OFF', W / 2, ty, ts, ['#fff3c4', '#ff9d1a', '#c84a00'], { edgeW: 4 });
  if (J.phase === 'intro') {
    ctx.font = 'bold 18px Arial'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = '#111'; ctx.fillStyle = '#fff';
    ctx.strokeText('GET READY TO TAP!', W / 2, H * 0.42 + 52); ctx.fillText('GET READY TO TAP!', W / 2, H * 0.42 + 52);
    return;
  }
  // the bars: you on the left, them on the right
  const fin = J.phase === 'toss';
  const bars = [[0, 64, fin ? J.final[0] : J.mine, J.myFlash, 'YOU'], [1, W - 64, fin ? J.final[1] : J.cpu, J.cpuFlash, 'CPU']];
  for (const [side, x, v, flash, who] of bars) {
    const bw = 34, bh = 190, y = H * 0.48 - bh / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(20,24,34,.88)'; ctx.strokeStyle = '#c9d2de'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(x - bw / 2 - 8, y - 12, bw + 16, bh + 24, 14); ctx.fill(); ctx.stroke();
    // the POWER strip on the outside edge
    const sx = side ? x + bw / 2 + 12 : x - bw / 2 - 36;
    ctx.fillStyle = side ? '#c84a00' : '#2a5fd0';
    ctx.beginPath(); ctx.roundRect(sx, y + 10, 24, bh - 20, 6); ctx.fill();
    ctx.save(); ctx.translate(sx + 12, y + bh / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 14px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('POWER', 0, 1); ctx.restore();
    // the fill
    ctx.fillStyle = '#0b0d12'; ctx.fillRect(x - bw / 2, y, bw, bh);
    const fh = bh * clamp(v, 0, 1), grad = ctx.createLinearGradient(0, y + bh, 0, y);
    grad.addColorStop(0, '#b3121f'); grad.addColorStop(0.6, '#ff3b2f'); grad.addColorStop(1, '#ffd23a');
    ctx.fillStyle = grad; ctx.fillRect(x - bw / 2, y + bh - fh, bw, fh);
    if (flash > 0) { ctx.globalAlpha = flash / 0.08 * 0.6; ctx.fillStyle = '#fff'; ctx.fillRect(x - bw / 2, y + bh - fh, bw, Math.min(fh, 10)); ctx.globalAlpha = 1; }
    ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 1;
    for (let i = 1; i < 10; i++) { ctx.beginPath(); ctx.moveTo(x - bw / 2, y + bh * i / 10); ctx.lineTo(x + bw / 2, y + bh * i / 10); ctx.stroke(); }
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center'; ctx.fillText(who, x, y + bh + 30);
    if (fin && J.winner === side) { ctx.fillStyle = '#ffd866'; ctx.font = 'bold 15px Arial'; ctx.fillText('WINS!', x, y - 22); }
    ctx.restore();
  }
  if (J.phase === 'mash') {
    const left = Math.max(0, K.seconds - J.mashT), blink = Math.sin(J.t * 18) > -0.3;
    ctx.save(); ctx.textAlign = 'center'; ctx.lineWidth = 5; ctx.strokeStyle = '#111';
    ctx.font = 'italic 900 24px "Arial Black", Arial'; ctx.fillStyle = blink ? '#ffb02e' : '#ffd866';
    ctx.strokeText('TAP SHOOT RAPIDLY!', W / 2, 146); ctx.fillText('TAP SHOOT RAPIDLY!', W / 2, 146);
    ctx.font = 'bold 22px Arial'; ctx.fillStyle = '#fff';
    ctx.strokeText(left.toFixed(1), W / 2, 110); ctx.fillText(left.toFixed(1), W / 2, 110);
    ctx.restore();
  }
}

/* Free throws you shoot: the meter's speed and green box come from the shooter's FT rating.
   A great shooter gets a slow, steady fill and a wide green; a poor one gets a quick fill that
   speeds up near the top and a thin green. Green always goes in; near it is a coin flip
   weighted by the rating; way off is a brick. */
function ftMeter(p) {
  const ft = clamp(p.d.ft, 1, 10);
  return { T: 0.48 + ft * 0.047, gw: 0.04 + ft * 0.008, k: 1 + (10 - ft) * 0.11 };
}
const ftFill = (h, M) => clamp(Math.pow(clamp(h / M.T, 0, 1.2), M.k), 0, 1);
function userFreeThrow(F, p, dt) {
  const M = ftMeter(p);
  if (F.hold == null) {
    if (F.t > 0.4 && hit('shoot')) F.hold = 0;
    else if (F.t > 12) { F.hold = M.T * 1.6; } // walked away: it goes up anyway, badly
    else return false;
  }
  F.hold += dt;
  const u = F.hold / M.T, late = u > 1.25;
  if (down('shoot') && !late) return false;
  const fill = ftFill(F.hold, M), g0 = meterGreenStart(M.gw);
  const green = fill >= g0 && u <= 1.05, off = fill < g0 ? fill - g0 : u > 1.05 ? u - 1 : 0;
  const near = clamp(1 - Math.abs(off) / 0.22, 0, 1);
  F.make = green || Math.random() < near * (0.3 + 0.55 * ftPct(p));
  setTiming(off, green, M.gw); showMeterResult(p, fill, green, M.gw);
  F.hold = null;
  return true;
}

// Shooting fouls: the shooter goes to the line (1 shot after an and-one, otherwise 2 or 3).
// Make the last one and the other team inbounds; miss it and it's a live rebound.
function startFreeThrows(p, n, andOne) {
  const b = g.ball;
  endPost(); for (const q of g.players) { q.dm = null; q.driveT = 0; q.cutT = 0; }
  g.fast = null;
  b.state = 'dead'; b.holder = null; b.foul = null; b.vx = b.vy = b.vz = 0;
  g.state = 'dead'; g.next = null; g.nextOff = -2;
  g.ft = { p, n, i: 0, phase: 'walk', t: andOne ? -0.8 : 0, andOne };
  if (!andOne) setBanner(`FOUL!  ·  ${n} FREE THROWS`, 1.4);
}
function ftPct(p) { return clamp(0.32 + p.d.ft * 0.062, 0.3, 0.95) * (p.team === 1 ? [0.92, 1, 1.04][g.diff] : 1); }
// Where everyone stands: shooter at the line, two on each side of the lane, the rest behind the arc
function ftSpot(q) {
  const F = g.ft, s = F.p, hoop = HOOPS[s.team], out = -sign(s.team);
  if (q === s) return [hoop.x, hoop.y + out * 13.75];
  const defs = team(1 - s.team).sort((a, c) => c.d.reb - a.d.reb), offs = team(s.team).filter(o => o !== s).sort((a, c) => (c.d.oreb ?? c.d.reb) - (a.d.oreb ?? a.d.reb));
  const lane = [[-8, 3], [8, 3], [-8, 6.5], [8, 6.5]]; // defenders get the spots nearest the rim
  let k = defs.indexOf(q);
  if (k >= 0 && k < 2) return [lane[k][0], hoop.y + out * lane[k][1]];
  k = offs.indexOf(q);
  if (k >= 0 && k < 2) return [lane[k + 2][0], hoop.y + out * lane[k + 2][1]];
  const rest = [...defs.slice(2), ...offs.slice(2)], r = rest.indexOf(q);
  return [[-18, 18, -6, 6, 0][r] ?? 0, hoop.y + out * (r < 2 ? 24 : 28)];
}
function updateFreeThrows(dt) {
  const F = g.ft, p = F.p, b = g.ball, hoop = HOOPS[p.team];
  F.t += dt;
  const hx = p.x + 0.8, hy = p.y; // his shooting hand
  if (F.phase === 'walk' || F.phase === 'set') {
    b.x = hx; b.y = hy;
    const cpuUp = p.team !== 0 && F.phase === 'set' && F.t > 0.65; // the CPU gathers and rises before he lets it go
    let tz = 4.5 + p.z, drib = false;
    if (F.phase === 'set' && F.hold != null) tz = 4.5 + Math.min(1, F.hold / 0.6) * 2.6 + p.z; // up into his shot while you hold it
    else if (cpuUp) tz = 4.5 + Math.min(1, (F.t - 0.65) / 0.4) * 2.6;
    else if (F.phase === 'set' && F.t > 0) { b.z = 0.5 + Math.abs(Math.cos(F.t * 6)) * 4; drib = true; } // a couple of dribbles, starting from his hand
    if (!drib) b.z += (tz - b.z) * Math.min(1, dt * 16); // eased, so the gather never pops
  }
  if (F.phase === 'walk' && (F.t > 4.5 || (F.t > 1.2 && g.players.every(q => { const [x, y] = ftSpot(q); return Math.hypot(q.x - x, q.y - y) < 2.5; })))) {
    F.phase = 'set'; F.t = 0; F.hold = null; setBanner(`FREE THROW  ${F.i + 1} OF ${F.n}`, 1.2);
  } else if (F.phase === 'set' && (p.team === 0 ? F.t > 0 && userFreeThrow(F, p, dt) : F.t > 1.1)) {
    F.phase = 'fly'; F.t = 0; if (p.team !== 0) F.make = Math.random() < ftPct(p); F.sx = b.x; F.sy = b.y; F.sz = Math.max(b.z, 6.5); // from where the ball is: no jump
    if (p.z <= 0) p.vz = 5;
  } else if (F.phase === 'back') {
    if (F.t < 0.4) { const v = F.t / 0.4; b.x = hoop.x + (F.cx - hoop.x) * v; b.y = hoop.y + (F.cy - hoop.y) * v; b.z = Math.max(0.4, RIM_H * (1 - v * v) + (F.make ? 0 : 1.6 * Math.sin(v * Math.PI))); }
    else { const v = Math.min(1, (F.t - 0.4) / 0.6); b.x = F.cx + (hx - F.cx) * v; b.y = F.cy + (hy - F.cy) * v; b.z = 0.4 + 4.1 * v + 3.2 * Math.sin(v * Math.PI) * (1 - v * 0.5); }
    if (F.t >= 1) { F.phase = 'set'; F.t = -0.15; }
  } else if (F.phase === 'fly') {
    const u = Math.min(1, F.t / 0.85), e = u * (2 - u) * 0.35 + u * 0.65; // a touch quicker off the hand
    b.x = F.sx + (hoop.x - F.sx) * e; b.y = F.sy + (hoop.y - F.sy) * e; b.z = F.sz + (RIM_H + 0.4 - F.sz) * u + 4 * 4.5 * u * (1 - u); // a true arc
    if (u < 1) return;
    F.i++; p.st.fta++;
    if (F.make) {
      g.score[p.team]++; grade(p, 0.7); p.st.pts++; p.st.ftm++; g.qs[p.team][g.quarter - 1] = (g.qs[p.team][g.quarter - 1] || 0) + 1;
      sbScore(p.team, 1, false); SFX.swish(); cheerFor(p.team, 0.5);
    } else { SFX.rim(); grade(p, -0.6); }
    if (F.i < F.n) {
      // the ball comes back: through the net (or off the rim), then a bounce pass back to him
      F.phase = 'back'; F.t = 0; F.cx = hoop.x + (F.make ? 0 : rand(-3, 3)); F.cy = hoop.y - sign(p.team) * (F.make ? 0.5 : rand(2, 4));
      setBanner(`${F.make ? 'GOOD!' : 'NO GOOD'}  ·  FREE THROW  ${F.i + 1} OF ${F.n}`, 1.6);
      return;
    }
    setBanner(F.make ? 'GOOD!' : 'NO GOOD', 0.9);
    g.ft = null;
    if (F.make) {
      b.state = 'dead'; b.x = hoop.x; b.y = hoop.y; b.z = RIM_H - 0.5; b.vx = b.vy = 0; b.vz = -9;
      g.inbPlan = g.clock <= 0 ? null : planInbound(1 - p.team, null);
      deadBall(1.1, () => (g.clock <= 0 ? endQuarter() : inbound(1 - p.team)), g.clock <= 0 ? -1 : 1 - p.team);
    } else { // off the rim: everybody crashes
      g.state = 'live'; b.state = 'loose'; b.rimmed = true; b.noPick = 0.3; b.z = RIM_H + 0.3; b.lastTouch = p.team;
      b.vx = rand(-6, 6); b.vy = -sign(p.team) * rand(3, 8); b.vz = rand(6, 11);
      if (g.clock <= 0) endQuarter();
    }
  }
}

/* Game grades (A+ to F). Every player's grade score (st.gs) starts at a C and moves with what he does:
   up for points, assists, rebounds (offensive ones more), steals, blocks and forcing misses; down for
   missed shots and free throws, turnovers, and the man he's guarding scoring on him. The letter is
   that score measured against how much of the game has been played (GRADE_STEPS). */
const GRADE_W = { ast: 1.5, reb: 1, oreb: 1.4, stl: 2, blk: 1.5, to: -2 };
function stat(p, k) { if (!p || !p.st) return; p.st[k]++; grade(p, GRADE_W[k] || 0); }
function grade(p, v) { if (p && p.st) p.st.gs = (p.st.gs || 0) + v; }
// whoever was guarding him: his man if close, otherwise the nearest defender
function guardOf(p) {
  let best = null, bd = 9;
  for (const q of g.players) if (q.team !== p.team) { const d = hdist(p, q) - (manOf(q) === p ? 3 : 0); if (d < bd) { bd = d; best = q; } }
  return best;
}
const GRADE_STEPS = [[10, 'A+'], [8, 'A'], [6.5, 'A-'], [5, 'B+'], [3.5, 'B'], [2.2, 'B-'], [1, 'C+'], [-0.5, 'C'], [-1.5, 'C-'], [-2.5, 'D+'], [-3.5, 'D'], [-4.5, 'D-']];
function letterGrade(p) {
  const played = Math.min(g.quarter - 1, C.rules.quarters) * g.quarterSecs + Math.max(0, (g.quarter > C.rules.quarters ? C.rules.overtimeMinutes * 60 : g.quarterSecs) - Math.max(0, g.clock)), scale = clamp(played / 240, 1, 3); // everyone starts at C; past 4 minutes played it takes more to move a step
  const v = ((p.st && p.st.gs) || 0) / scale;
  for (const [min, l] of GRADE_STEPS) if (v >= min) return l;
  return 'F';
}
const GRADE_ORDER = ['F', 'D-', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A', 'A+'];
// your five: when a grade moves a step up or down, it pops over the player (everyone tips off at C)
function watchGrades() {
  if (!g || mode !== 'game') return;
  for (const p of team(0)) {
    const l = letterGrade(p), was = p.lastGrade || 'C';
    if (l !== was) {
      if (p.flashT > 0) continue; // let GREEN! / a move name finish first
      const up = GRADE_ORDER.indexOf(l) > GRADE_ORDER.indexOf(was);
      flashMove(p, `GRADE ${l} ${up ? '▲' : '▼'}`);
      p.gradeFlash = { up, t: 1.4 };
    }
    p.lastGrade = l;
  }
}
const gradeColor = l => l[0] === 'A' ? '#3df03a' : l[0] === 'B' ? '#9be84a' : l[0] === 'C' ? '#ffd866' : l[0] === 'D' ? '#ffa03a' : '#ff5a4a';
function scoreBasket() {
  if (g.cd) { cdScored(); return; } // a practice drill: just count it
  const b = g.ball, p = b.shooter;
  g.score[p.team] += b.pts;
  grade(p, b.pts + (b.dunk ? 0.3 : 0));
  { const gd = guardOf(p); if (gd) grade(gd, -(b.pts === 3 ? 2 : 1.5)); } // scored on
  sbScore(p.team, b.pts, b.dunk);
  p.st.pts += b.pts; if (b.pts === 3) p.st.tpm++; g.fg[p.team][0]++; p.st.fgm++;
  tire(p, b.dunk ? 0.09 : 0.05);
  if (b.pts === 3) {
    const was = p.heat || 0; p.heat = was + 1;
    if (was < 2 && p.heat >= 2) setTimeout(() => setBanner(`${lastName(p.d.name).toUpperCase()} IS HOT  ·  THEY'RE FACE-GUARDING HIM`, 1.8), 1900);
  }
  // the assist: the oop thrower, or whoever passed it to him in the last few seconds
  const ast = b.oopDunk ? b.passer : p.astFrom && g.time - p.astT < 6 ? p.astFrom : null;
  if (ast && ast !== p && ast.team === p.team) stat(ast, 'ast');
  p.astFrom = null;
  const andOne = !!b.foul;
  g.qs[p.team][g.quarter - 1] = (g.qs[p.team][g.quarter - 1] || 0) + b.pts;
  // dunked on: the man he went through (or anyone right under it) goes down flat
  let pz = b.dunk && p.contactHit && p.contact ? p.contact : null;
  if (b.dunk && !pz) for (const q of g.players) if (q.team !== p.team && !(q.fallT > 0) && hdist(q, p) < 3.2) { pz = q; break; }
  if (pz) {
    const dx = pz.x - p.x, dy = pz.y - p.y;
    pz.fallT = pz.fallT0 = 2; pz.flat = true; pz.fallDir = Math.sign(dx * cv.rx + dy * cv.ry) || 1; pz.stun = 2.1;
    pz.vx = dx * 2.5; pz.vy = dy * 2.5; flashMove(pz, 'POSTERIZED!'); SFX.bump();
    grade(pz, -1);
  }
  p.contact = null;
  setBanner(`${p.d.name}  ·  ${b.oopDunk ? 'ALLEY-OOP!' : pz ? 'POSTERIZED!' : b.dunk ? 'SLAM DUNK!' : b.pts === 3 ? 'THREE!' : '2 PTS'}${andOne ? '  ·  AND ONE!' : ''}`, 1.8);
  if (b.oopDunk) { g.hype = 3; b.oopDunk = false; cheerFor(p.team, 1); }
  if (b.dunk) SFX.dunk(); else SFX.swish();
  cheerFor(p.team, b.dunk || b.pts === 3 ? 1 : 0.7); if (b.pts === 3) SFX.three();
  g.hype = pz ? 3 : 1;
  if (b.foul) { startFreeThrows(p, 1, true); return; }
  b.state = 'dead'; b.x = b.hoop.x; b.y = b.hoop.y; b.z = RIM_H - 0.5; b.vx = b.vy = 0; b.vz = -9;
  g.inbPlan = g.clock <= 0 ? null : planInbound(1 - p.team, null);
  deadBall(1.1, () => (g.clock <= 0 ? endQuarter() : inbound(1 - p.team)), g.clock <= 0 ? -1 : 1 - p.team);
}
function deadBall(secs, next, nextOff = -1) { g.state = 'dead'; g.deadT = secs; g.next = next; g.nextOff = nextOff; }

function violation(text, toTeam) {
  const b = g.ball;
  setBanner(text, 1.4); SFX.whistle();
  const lh = g.lastHolder;
  if (lh && lh.team === 1 - toTeam && g.offense === lh.team && !b.rimmed && lh.st) stat(lh, 'to');
  if (b.state === 'held') { b.vx = b.vy = b.vz = 0; }
  const spot = { x: clamp(b.x, -25, 25), y: clamp(b.y, 0, 94) };
  b.state = 'dead'; b.holder = null;
  g.inbPlan = planInbound(toTeam, spot);
  deadBall(1.2, () => inbound(toTeam, spot), toTeam);
}

// Decide how the ball comes in: an inbound / press-break play if one fits, otherwise the
// nearest player takes it out. Decided when the whistle blows, so the inbounder can run there.
function planInbound(t, spot) {
  const wantPlays = LIB.length && (t === 0 ? g.userCall.off !== 'none' : PB.cpuUsesPlays);
  let pool = [];
  if (wantPlays && spot && PB.inboundPlays && INB.length && fromBaseline(t, spot.y) < 47) {
    const side = fromBaseline(t, spot.y) < 10 ? 'base' : 'side';
    pool = INB.filter(p => p.side === side); if (!pool.length) pool = INB;
  } // after a made basket: plain inbound — press breaks are only called if the defense presses (see inbound)
  for (let tries = 0; tries < 8 && pool.length; tries++) {
    const pl = pick(pool), f0 = pl.frames[0], tag = f0.ball || 1, s = f0.o[tag] || [0.5, 1];
    let mir = pl.kind === 'inbound' ? (Math.random() < 0.5 ? -1 : 1) : 1;
    if (pl.kind === 'inbound' && pl.side === 'side' && spot) { const ix = toCourt(pl, t, 1, s[0], s[1])[0]; mir = Math.sign(ix) === Math.sign(spot.x || 1) ? 1 : -1; }
    let [x, y] = toCourt(pl, t, mir, s[0], s[1]);
    if (pl.kind === 'inbound' && pl.side === 'side') x = Math.sign(x || 1) * 26.5;
    else y = fromBaseline(t, y) < 47 ? (t === 0 ? 95.5 : -1.5) : (t === 0 ? -1.5 : 95.5);
    const p = byTag(t, tag);
    if (hdist(p, { x, y }) < 22) return { t, pl, mir, p, x, y }; // that player can get there in time
  }
  let x, y;
  if (spot) { // just outside the nearest line
    if (25 - Math.abs(spot.x) < Math.min(spot.y, 94 - spot.y)) { x = (spot.x < 0 ? -1 : 1) * 26.5; y = clamp(spot.y, 2, 92); }
    else { x = clamp(spot.x, -20, 20); y = spot.y < 47 ? -1.5 : 95.5; }
  } else { x = rand(4, 9) * (Math.random() < 0.5 ? -1 : 1); y = t === 0 ? -1.5 : 95.5; } // under our own basket
  return { t, pl: null, p: nearestTo(t, { x, y }, byTag(t, 1)), x, y };
}

function inbound(t, spot, lineUp) {
  g.offense = t; g.shotClock = C.rules.shotClock;
  newPossession(t);
  g.ball.rimmed = false; lastCpuPossession = t === 1;
  for (const p of g.players) { p.vz = 0; p.z = 0; p.state = 'free'; p.stun = 0; p.driveT = 0; p.cutT = 0; p.inbounding = false; }
  if (!lineUp) {
    const plan = g.inbPlan && g.inbPlan.t === t ? g.inbPlan : planInbound(t, spot);
    g.inbPlan = null;
    if (plan.pl) startPlay(t, plan.pl, false, plan.mir);
    else if (!spot && pressing(1 - t) && PB.fullCourtPlays && (t === 0 ? g.userCall.off !== 'none' : PB.cpuUsesPlays)) {
      const breaks = FULL.filter(pl => pl.cat === 'press-break');
      if (breaks.length) startPlay(t, pick(breaks), false, 1); // they're pressing: run a press break
    }
    setInbounder(t, plan.p, plan.x, plan.y);
    return;
  }
  for (const p of g.players) {
    p.vx = p.vy = p.vz = 0; p.z = 0; p.state = 'free'; p.gx = undefined; p.stun = 0; p.driveT = 0; p.cutT = 0;
    if (p.team === t) { const [dx, d] = INBOUND[p.i]; p.x = t === 0 ? dx : -dx; p.y = t === 0 ? d : 94 - d; }
  }
  for (const p of g.players) if (p.team !== t) {
    const man = g.players[t * 5 + p.i]; p.x = man.x * 0.8; p.y = man.y + sign(t) * 10;
  }
  const pg = g.players[t * 5];
  g.ball.rimmed = false; lastCpuPossession = t === 1;
  giveBall(pg);
  g.ctrl = t === 0 ? pg : g.players[0];
  g.cam.x = pg.x * 0.55; g.cam.y = clamp(pg.y, 18, 76); g.cam.yaw = camYawTarget();
}

function endQuarter() {
  SFX.buzzer();
  for (const q of g.players) { q.fat = (q.fat || 0) * 0.35; q.tb = tbCap(q); q.tbOut = false; }
  const last = g.quarter >= (g.practice ? 2 : C.rules.quarters), tied = g.score[0] === g.score[1];
  g.ball.state = 'dead'; g.ball.holder = null;
  if (last && (!tied || g.practice)) {
    setBanner('FINAL', 2.2);
    deadBall(2.2, () => { mode = 'over'; g.fade = 0; });
    return;
  }
  setBanner(last ? 'OVERTIME!' : g.quarter === C.rules.quarters / 2 ? 'HALFTIME' : `END OF Q${g.quarter}`, 2.2);
  deadBall(2.2, () => {
    g.quarter++;
    g.clock = g.quarter > C.rules.quarters ? C.rules.overtimeMinutes * 60 : g.quarterSecs;
    inbound(g.quarter % 2, null, true);
    mode = 'stats'; // TONIGHT'S STATS until you press Enter
  });
}

function updateGame(dt) {
  g.time += dt;
  const b = g.ball;
  if (g.bannerT > 0) g.bannerT -= dt;
  sbUpdate(dt);
  if (g.meter) { g.meter.t += dt; if (g.meter.t > 0.8) g.meter = null; }
  if (g.timing) { g.timing.t += dt; if (g.timing.t > 1.6) g.timing = null; }
  g.hype = Math.max(0, g.hype - dt * 0.6);
  if (g.state === 'live' && g.offense === 1 && holder() && Math.abs(holder().y - HOOPS[1].y) < 47) {
    g.chantT = (g.chantT == null ? 6 : g.chantT) - dt;
    if (g.chantT <= 0) { SFX.chant(); g.chantT = 14 + Math.random() * 10; }
  }

  if (g.state === 'tip') {
    g.stateT += dt;
    updateJumpBall(dt);
  } else if (g.state === 'live') {
    const ih = holder(), inb = ih && ih.inbounding, inAir = !ih && b.state === 'pass' && b.inb; // clocks start on the catch
    if (inb) {
      g.inbT += dt;
      if (ih === g.ctrl && g.inbT > 4 && g.passTarget) doPass(ih, g.passTarget); // auto-inbound if you wait
    }
    if (inb || inAir) { /* clocks stopped */ } else g.clock = Math.max(0, g.clock - dt);
    // the last five seconds of a quarter count down out loud (lower than the shot-clock beep)
    const gsec = Math.ceil(g.clock);
    if (gsec >= 1 && gsec <= 5 && gsec < (g.clkSec ?? 99)) SFX.clockTick(gsec);
    g.clkSec = gsec;
    if (!inb && !inAir && g.offense >= 0 && b.state !== 'shot' && b.state !== 'oop' && C.rules.shotClock) {
      g.shotClock -= dt;
      // the last five seconds count down out loud (not when the game clock runs out first)
      const sec = Math.ceil(g.shotClock);
      if (sec >= 1 && sec <= 5 && sec < (g.scSec ?? 99) && g.shotClock < g.clock) SFX.tick(sec);
      g.scSec = sec;
      if (g.shotClock <= 0) { g.shotClock = 0; SFX.alarm(); violation('SHOT CLOCK VIOLATION', 1 - g.offense); }
    }
    if (g.clock <= 0 && b.state !== 'shot' && b.state !== 'oop' && g.state === 'live') endQuarter();
    if (b.state !== 'oop') for (const q of g.players) q.oopRun = false;
  } else if (g.state === 'dead' && g.ft) {
    updateFreeThrows(dt);
  } else if (g.state === 'dead') {
    g.deadT -= dt;
    if (g.nextOff < 0) g.fade = clamp(1 - g.deadT / 0.25, 0, 1); // fade out only for quarter breaks
    if (g.deadT <= 0) { const n = g.next; g.next = null; g.nextOff = -1; g.state = 'live'; n(); }
  }
  if (g.state === 'live') g.fade = Math.max(0, g.fade - dt * 4);
  if (mode !== 'game') return;

  // Who chases a loose ball
  g.chasers.clear();
  if (b.state === 'loose') for (let t = 0; t < 2; t++) {
    team(t).sort((a, c) => hdist(a, b) - hdist(c, b)).slice(0, 2).forEach(p => g.chasers.add(p));
  }
  g.possT += dt;
  if (g.offense >= 0 && fromBaseline(g.offense, g.ball.y) <= 47 && !(holder() && holder().inbounding) && !(g.ball.state === 'pass' && g.ball.inb)) g.fcT = (g.fcT || 0) + dt; // time in the frontcourt this trip
  if (g.fast) { // the break is over once it's shot, lost, stopped, or slows into a half-court set
    g.fast.T += dt;
    if (g.fast.T > 6 || g.offense !== g.fast.t || g.state !== 'live' || b.state === 'shot' || b.state === 'loose') g.fast = null;
  }
  updatePlay(dt);
  updatePost(dt);
  updateDefense(dt);
  updatePnr(dt);
  for (const p of g.players) {
    if (p.autoD && p !== g.ctrl) p.autoD = false;
    if (p === g.ctrl && g.state === 'live' && !p.oopRun) userControl(p, dt); else aiPlayer(p, dt);
  }
  stopDrives();
  for (const p of g.players) movePlayer(p, dt);
  collide();
  bodyUp(dt); // after the move: take back the ground he walked into the defender
  inboundLine(dt); // your inbound: the man you run stays out past the top of the arc till he has it
  updateBall(dt);

  const h = holder();
  if (h && !h.inbounding && C.rules.outOfBounds && g.state === 'live' && h.z === 0 && (Math.abs(h.x) > 25 || h.y < 0 || h.y > 94)) {
    violation('OUT OF BOUNDS', 1 - h.team);
  }
  updateCamera(dt);
}

/* ================= 7. CAMERA & DRAWING ================= */
const CAM = C.camera, PITCH = CAM.pitchDeg * Math.PI / 180, SP = Math.sin(PITCH), CP = Math.cos(PITCH);
const F = CAM.focal, CY = H * 0.58, NEAR = 2;
const cv = { px: 0, py: 0, rx: 1, ry: 0, fx: 0, fy: 1 };

function updateCamera(dt) {
  const c = g.cam, b = g.ball, target = camYawTarget();
  c.yaw += (target - c.yaw) * Math.min(1, dt * 5);
  const ahead = Math.cos(target) * 5;
  c.x += (b.x * 0.55 - c.x) * Math.min(1, dt * 4);
  c.y += (clamp(b.y + ahead, 18, 76) - c.y) * Math.min(1, dt * 4);
}
function setView() {
  const c = g.cam;
  cv.fx = Math.sin(c.yaw); cv.fy = Math.cos(c.yaw); cv.rx = cv.fy; cv.ry = -cv.fx;
  cv.px = c.x - cv.fx * CAM.distance; cv.py = c.y - cv.fy * CAM.distance;
}
function view(x, y, z) { // -> [right, up, depth]
  const dx = x - cv.px, dy = y - cv.py, f = dx * cv.fx + dy * cv.fy, u = z - CAM.height;
  return [dx * cv.rx + dy * cv.ry, f * SP + u * CP, f * CP - u * SP];
}
function proj(x, y, z) { // -> [screenX, screenY, pixelsPerFoot] or null if behind the camera
  const v = view(x, y, z); if (v[2] < NEAR) return null;
  const k = F / v[2]; return [W / 2 + v[0] * k, CY - v[1] * k, k];
}
function clipNear(vs) {
  const out = [];
  for (let i = 0; i < vs.length; i++) {
    const a = vs[i], b = vs[(i + 1) % vs.length], ain = a[2] >= NEAR, bin = b[2] >= NEAR;
    if (ain) out.push(a);
    if (ain !== bin) { const t = (NEAR - a[2]) / (b[2] - a[2]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]); }
  }
  return out;
}
function poly(pts, fill, stroke, lw = 1) {
  const vs = clipNear(pts.map(p => view(p[0], p[1], p[2])));
  if (vs.length < 3) return;
  ctx.beginPath();
  vs.forEach((v, i) => { const k = F / v[2], x = W / 2 + v[0] * k, y = CY - v[1] * k; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function line3(pts, color, lw = 2) { // open polyline on the floor or in space
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath();
  for (let i = 0; i < pts.length - 1; i++) {
    let a = view(...pts[i]), b = view(...pts[i + 1]);
    if (a[2] < NEAR && b[2] < NEAR) continue;
    if (a[2] < NEAR) { const t = (NEAR - a[2]) / (b[2] - a[2]); a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]; }
    if (b[2] < NEAR) { const t = (NEAR - b[2]) / (a[2] - b[2]); b = [b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t, NEAR]; }
    ctx.moveTo(W / 2 + a[0] * F / a[2], CY - a[1] * F / a[2]); ctx.lineTo(W / 2 + b[0] * F / b[2], CY - b[1] * F / b[2]);
  }
  ctx.stroke();
}
const arc = (cx, cy, r, a0, a1, n = 24, z = 0.02) =>
  Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + Math.sin(a) * r, cy + Math.cos(a) * r, z]; });

/* ----- the bowl: a steep lower bowl packed right down to the boards, cut into sections by aisles,
   a concourse with a ribbon board, then a darker upper deck. The four banks are mitred at the
   corners so they meet cleanly. Crowd generated once. ----- */
const BOWL = { front: 5.5, lowRows: 14, lowO: 7, lowZ: 2.9, rowD: 2.15, rowH: 1.55, upRows: 9, upO: 41.5, upZ: 29, upD: 2.3, upH: 1.75, aisle: 17 };
// a point on bank side (0 far baseline, 1 near baseline, 2 / 3 sidelines) at distance o from the court edge, s along it
function bankAt(side, o, s) { return side === 0 ? [s, 94 + o] : side === 1 ? [-s, -o] : side === 2 ? [25 + o, 47 - s] : [-25 - o, 47 + s]; }
const bankSpan = (side, o) => (side < 2 ? 25 : 47) + o;
const CROWD = [];
(function buildCrowd() {
  const cols = ['#c0392b', '#2980b9', '#f1c40f', '#ecf0f1', '#27ae60', '#8e44ad', '#e67e22', '#34495e', '#d35400', '#7f8c8d', '#ffffff', '#1d1d1d'];
  const skins = ['#e8be9e', '#c98f66', '#8d5a3b', '#5c3a26', '#f0cbb0', '#a86b45'];
  const B = BOWL;
  for (let side = 0; side < 4; side++) {
    const people = [];
    const rows = [];
    for (let r = 0; r < B.upRows; r++) rows.push([1, B.upO + r * B.upD, B.upZ + r * B.upH, 2.35]);
    for (let r = 0; r < B.lowRows; r++) rows.push([0, B.lowO + r * B.rowD, B.lowZ + r * B.rowH, 2.0]);
    rows.sort((a, b) => b[1] - a[1]); // back rows first, so the front ones overlap them
    for (const [tier, o, z, step] of rows) {
      const span = bankSpan(side, o) - 1.2;
      for (let q = -span + rand(0, step); q <= span; q += step) {
        const m = ((q % B.aisle) + B.aisle) % B.aisle; if (m < 1.4 || m > B.aisle - 1.4) continue; // the aisle stairs
        if (Math.random() < (tier ? 0.06 : 0.025)) continue;                                 // the odd empty seat
        const pos = bankAt(side, o, q + rand(-0.25, 0.25));
        people.push({ x: pos[0], y: pos[1], z, tier, c: cols[Math.floor(rand(cols.length))], s: skins[Math.floor(rand(skins.length))], ph: rand(6),
          f: rand(), arm: Math.random() < 0.3, sign: !tier && Math.random() < 0.03, v: Math.floor(rand(12)) });
      }
    }
    CROWD.push(people);
  }
})();
const shadeCache = new Map();
const dim = (c, k) => { const key = c + k; let v = shadeCache.get(key); if (!v) shadeCache.set(key, v = shade(c, k)); return v; };
// the crowd roars for its own team: loud when the host scores, the visitors' pocket when they do
function cheerFor(t, v) { g.hypeT = t; SFX.cheer(t === (g.hostT | 0) ? v : v * 0.45); }
function drawBank(side) { // the concrete: lower bowl, aisles, concourse and ribbon board, upper deck
  const B = BOWL, seat = dim((g.colors[g.hostT | 0] || {}).jersey || '#30364a', 0.32);
  const quad = (o0, z0, o1, z1, col, stroke) => poly([[...bankAt(side, o0, -bankSpan(side, o0)), z0], [...bankAt(side, o0, bankSpan(side, o0)), z0],
    [...bankAt(side, o1, bankSpan(side, o1)), z1], [...bankAt(side, o1, -bankSpan(side, o1)), z1]], col, stroke);
  const lowBack = B.lowO + (B.lowRows - 0.4) * B.rowD, lowTop = B.lowZ + (B.lowRows - 0.4) * B.rowH;
  quad(B.front, 3, lowBack, lowTop, seat);
  // aisle stairs, lighter, from the boards to the concourse
  const span = bankSpan(side, B.front);
  for (let a = Math.ceil(-span / B.aisle) * B.aisle; a <= span; a += B.aisle) {
    const p0 = bankAt(side, B.front, a - 0.9), p1 = bankAt(side, B.front, a + 0.9), p2 = bankAt(side, lowBack, a + 0.9), p3 = bankAt(side, lowBack, a - 0.9);
    poly([[...p0, 3.05], [...p1, 3.05], [...p2, lowTop + 0.05], [...p3, lowTop + 0.05]], '#3b4050');
  }
  // concourse walkway, then the riser wall with a ribbon board in the home colors
  const cw = B.upO - 1.6;
  quad(lowBack, lowTop, cw, lowTop, '#14161d');
  quad(cw, lowTop, cw, B.upZ - 0.6, '#0c0d12');
  const hc = g.colors[g.hostT | 0] || { jersey: '#ff9d1a', trim: '#fff' };
  quad(cw - 0.05, lowTop + 1.1, cw - 0.05, lowTop + 2.6, dim(hc.jersey, 0.95));
  quad(cw - 0.06, lowTop + 1.65, cw - 0.06, lowTop + 2.05, hexLum(hc.jersey) > 0.6 ? dim(hc.trim || '#222', 1) : '#ffffff');
  // upper deck, in shadow
  quad(cw, B.upZ - 0.6, B.upO + (B.upRows + 0.5) * B.upD, B.upZ + (B.upRows + 0.5) * B.upH, dim(seat, 0.6));
}
function drawStands() {
  const mid = [[0, 120], [0, -26], [51, 47], [-51, 47]];
  const order = [0, 1, 2, 3].sort((a, b) => view(mid[b][0], mid[b][1], 10)[2] - view(mid[a][0], mid[a][1], 10)[2]);
  for (const s of order) {
    if (view(...mid[s], 10)[2] < -40) continue; // a bank right behind the camera
    drawBank(s);
    // fans: one path per shirt color and one per skin tone (a few fills instead of two per fan).
    // Most wear the home team's colors, a pocket wears the visitors'. They sway, bounce when the
    // place gets loud, throw their arms up, wave signs, and a slow stadium wave rolls round.
    // The upper deck sits in the dark, so its fans are drawn dimmer.
    const shirts = new Map(), heads = new Map(), signs = new Path2D(), flashes = [], sprites = [];
    const every = PERF.lite ? 2 : 1, lite = PERF.lite, hy0 = g.hype, t = g.time; // lite graphics: half the fans, no arms or signs
    const ht = g.hostT | 0, hc = g.colors[ht] || {}, ac = g.colors[1 - ht] || {}, hyT = g.hypeT ?? -1;
    // home fans, the visitors' pocket, neutrals: a side only jumps for its own team's plays
    const hyOf = [hyT < 0 || hyT === ht ? hy0 : hy0 * 0.06, hyT < 0 || hyT !== ht ? hy0 : hy0 * 0.06, hy0 * 0.5];
    for (let i = 0; i < (g.practice ? 0 : CROWD[s].length); i += every) {
      const p = CROWD[s][i], fh = hyOf[p.f < 0.58 ? 0 : p.f < 0.76 ? 1 : 2];
      const wave = Math.sin(t * 1.3 - (p.x + p.y) * 0.09) > 0.93 ? 1 : 0;      // the wave going round
      const bob = Math.sin(t * 2.2 + p.ph) * 0.1 + (fh > 0 ? Math.abs(Math.sin(t * 9 + p.ph)) * fh * 0.7 : 0) + wave * 0.8;
      const sp = proj(p.x, p.y, p.z + bob); if (!sp) continue;
      const k = sp[2]; if (sp[0] < -20 || sp[0] > W + 20 || sp[1] < -20 || sp[1] > H + 30) continue;
      let c = p.f < 0.42 ? hc.jersey || p.c : p.f < 0.58 ? hc.trim || p.c : p.f < 0.7 ? ac.jersey || p.c : p.f < 0.76 ? ac.trim || p.c : p.c;
      const sk = p.tier ? dim(p.s, 0.55) : p.s; if (p.tier) c = dim(c, 0.55);
      let b = shirts.get(c); if (!b) shirts.set(c, b = new Path2D());
      b.rect(sp[0] - 0.8 * k, sp[1] - 1.5 * k, 1.6 * k, 1.9 * k);
      let hd = heads.get(sk); if (!hd) heads.set(sk, hd = new Path2D());
      const hx = sp[0], hy = sp[1] - 2.1 * k, hr = 0.6 * k;
      hd.moveTo(hx + hr, hy); hd.arc(hx, hy, hr, 0, 7);
      if (lite || k < 1.2) continue;
      const up = wave || (p.arm && (fh > 0.4 || Math.sin(t * 0.7 + p.ph * 3) > 0.8));
      if (up) { const lift = Math.sin(t * 8 + p.ph) * 0.25 * k; hd.rect(hx - 0.95 * k, hy - 1.5 * k + lift, 0.3 * k, 1.5 * k); hd.rect(hx + 0.65 * k, hy - 1.5 * k - lift, 0.3 * k, 1.5 * k); }
      if (p.sign) { const sx = hx - 1.1 * k, sy = hy - 2.6 * k + Math.sin(t * 3 + p.ph) * 0.3 * k; signs.rect(sx, sy, 2.2 * k, 1.3 * k); }
      if (hy0 > 0.6 && Math.random() < hy0 * 0.003) flashes.push([hx, hy, k]); // camera flashes on the big plays
    }
    for (const [c, b] of shirts) { ctx.fillStyle = c; ctx.fill(b); }
    for (const [c, hd] of heads) { ctx.fillStyle = c; ctx.fill(hd); }
    ctx.fillStyle = '#f4f1e8'; ctx.fill(signs); ctx.strokeStyle = hc.jersey || '#c8102e'; ctx.lineWidth = 1; ctx.stroke(signs);
    ctx.fillStyle = '#ffffff'; for (const [x, y, k] of flashes) { ctx.beginPath(); ctx.arc(x, y, 1.4 * k, 0, 7); ctx.fill(); }
  }
}

/* ----- courtside: LED ad boards round the floor, the two benches with coaches, and the
   announcers' table at half court. Ads are placeholders for now: config.ads = [{ text, bg, fg }]
   or [{ image: 'sprites/ads/x.png' }] replaces them. Each ad is drawn once to a little canvas and
   then laid on the boards with one drawImage, so the boards cost next to nothing. ----- */
const AD_SIGNS = (C.ads && C.ads.length) ? C.ads : [
  { text: 'FRANCHISE HOOPIN', bg: '#0d0d14', fg: '#ff9d1a' },
  { text: 'YOUR AD HERE', bg: '#ff9d1a', fg: '#1a0e02' },
  { text: '5-ON-5 ARCADE BASKETBALL', bg: '#101a36', fg: '#ffffff' },
  { text: 'AD SPACE AVAILABLE', bg: '#f4f1e8', fg: '#c8102e' },
  { text: 'GET LOUD!', bg: '#c8102e', fg: '#ffffff' },
];
const adCache = new Map();
function adImg(ad) {
  if (ad.image) { const im = courtImage(ad.image); if (im) return im; }
  let cvs = adCache.get(ad); if (cvs) return cvs;
  cvs = document.createElement('canvas'); cvs.width = 320; cvs.height = 40; const c = cvs.getContext('2d');
  c.fillStyle = ad.bg || '#111'; c.fillRect(0, 0, 320, 40);
  c.font = 'italic 900 24px "Arial Black", Arial'; c.textAlign = 'center'; c.textBaseline = 'middle';
  const w = c.measureText(ad.text || '').width; c.save(); c.translate(160, 21); if (w > 296) c.scale(296 / w, 1); c.fillStyle = ad.fg || '#fff'; c.fillText(ad.text || '', 0, 0); c.restore();
  c.fillStyle = 'rgba(0,0,0,.18)'; for (let y = 0; y < 40; y += 3) c.fillRect(0, y, 320, 1); // LED rows
  adCache.set(ad, cvs); return cvs;
}
function quadImage(img, A, B, D) { // img's corners onto screen points: A top-left, B top-right, D bottom-left
  const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
  ctx.save(); ctx.transform((B[0] - A[0]) / w, (B[1] - A[1]) / w, (D[0] - A[0]) / h, (D[1] - A[1]) / h, A[0], A[1]); ctx.drawImage(img, 0, 0); ctx.restore();
}
// one LED panel, world corners: top-left, top-right, bottom-left
function adPanel(ad, tl, tr, bl) {
  const A = proj(...tl), B = proj(...tr), D = proj(...bl); if (!A || !B || !D) return;
  if (Math.max(A[0], B[0], D[0]) < 0 || Math.min(A[0], B[0], D[0]) > W || Math.max(A[1], D[1]) < 0 || Math.min(A[1], D[1]) > H) return;
  quadImage(adImg(ad), A, B, D);
}
function drawBoards() { // the low LED boards in front of the stands, round all four sides
  const hgt = 3, t = g.time, n = AD_SIGNS.length, flip = Math.floor(t / 7), seg = PERF.lite ? 20 : 10;
  const sides = [ // [visible from the camera?, from, to (top-left to top-right as seen from the floor)]
    [cv.py < 99.5, [-30.5, 99.5], [30.5, 99.5]], [cv.py > -5.5, [30.5, -5.5], [-30.5, -5.5]],
    [cv.px < 30.5, [30.5, 99.5], [30.5, -5.5]], [cv.px > -30.5, [-30.5, -5.5], [-30.5, 99.5]],
  ].map((sd, si) => [...sd, si, Math.hypot((sd[1][0] + sd[2][0]) / 2 - cv.px, (sd[1][1] + sd[2][1]) / 2 - cv.py)])
   .sort((p, q) => q[4] - p[4]); // far boards first, so the near ones overlap them at the corners
  sides.forEach(([vis, a, b, si]) => {
    if (!vis) return;
    poly([[...a, 0], [...b, 0], [...b, hgt], [...a, hgt]], '#0b0d12');
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.round(len / seg);
    for (let i = 0; i < m; i++) {
      const u0 = i / m, u1 = (i + 1) / m, P = u => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      const p0 = P(u0 + 0.004), p1 = P(u1 - 0.004);
      adPanel(AD_SIGNS[(((i + si * 2 + flip) % n) + n) % n] || AD_SIGNS[0], [...p0, hgt - 0.25], [...p1, hgt - 0.25], [...p0, 0.35]);
    }
    line3([[...a, hgt], [...b, hgt]], 'rgba(255,255,255,.35)', 1);
  });
}
/* Sprites for the bench and the crowd: the real player drawing (and a simplified fan version of it),
   rendered once into a small canvas at about on-screen size, then drawn with one drawImage each per
   frame, so hundreds of them cost next to nothing. */
function bake(w, h, fn) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const real = ctx; ctx = c.getContext('2d');
  try { fn(); } finally { ctx = real; }
  return c;
}
const PIX = new Map();
let pixBudget = 0; // sprites baked this frame (a few per frame so the first frames don't hitch)
const PLAYER_POOL = (() => { const out = []; for (const t of C.teams) for (const pd of t.players || []) out.push(pd); return out; })();
const FAN_PD = Array.from({ length: 12 }, (_, i) => { const b = PLAYER_POOL[(i * 7 + 3) % Math.max(1, PLAYER_POOL.length)] || {}; return { ...b, name: 'fan' + i, num: '', build: i % 3 ? 'regular' : b.build }; });
// one player, posed, in kit col; S = sprite pixels per body unit. Returns {img, fx, fy, S} (feet at fx, fy)
function pixPlayer(pd, col, pose, S, key) {
  let sp = PIX.get(key); if (sp) return sp;
  if (pixBudget <= 0) return null; pixBudget--;
  if (PIX.size > 900) PIX.clear();
  const CP = CARD_POSE[pose], w = Math.ceil(7 * S), h = Math.ceil((CP.span + 0.8) * S), fx = w / 2, fy = h - Math.ceil(0.4 * S);
  const p = { team: 0, i: 0, pos: 'SF', d: pd, hgt: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, anim: 0, seed: 1, state: 'free', stun: 0, st: {} };
  const img = bake(w, h, () => {
    const real = g;
    g = { colors: [col], time: 0, offense: 0, players: [p], ball: { state: 'loose', holder: null, x: 0, y: 0, z: 0 } };
    try { drawPlayer(p, { x: fx, y: fy, shadowY: fy, s: S, ball: [fx, fy], pose }); } finally { g = real; }
  });
  PIX.set(key, sp = { img, fx, fy, S }); return sp;
}
// a fan, from the waist up: a simplified player (same heads, hair and faces) in a team-colored tee
function pixFan(pd, c, up, S, key) {
  let sp = PIX.get(key); if (sp) return sp;
  if (pixBudget <= 0) return null; pixBudget--;
  if (PIX.size > 900) PIX.clear();
  const w = Math.ceil(5.2 * S), h = Math.ceil((up ? 6.6 : 4.6) * S), fx = w / 2, fy = h;
  const skin = pd.skin || '#c98f66', edge = shade(skin, 0.5), dark = shade(c, 0.6);
  const img = bake(w, h, () => {
    ctx.translate(fx, fy); ctx.scale(S, S); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const hr = 0.62, hv = 3.05, P = (u, v) => [u, -v];
    if (window.HAIR) HAIR.draw(ctx, pd, 0, -hv, hr, 1, 0, 'back', hr * S);
    // arms: sleeves in the shirt color, skin below; raised or hanging
    for (const side of [-1, 1]) {
      const sh = [side * 0.95, 2.15], el = up ? [side * 1.35, 3.2] : [side * 1.25, 1.2], hd = up ? [side * 1.25, 4.3] : [side * 1.2, 0.3];
      ctx.strokeStyle = edge; ctx.lineWidth = 0.52; ctx.beginPath(); ctx.moveTo(...P(...el)); ctx.lineTo(...P(...hd)); ctx.stroke();
      ctx.strokeStyle = skin; ctx.lineWidth = 0.36; ctx.beginPath(); ctx.moveTo(...P(...el)); ctx.lineTo(...P(...hd)); ctx.stroke();
      ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(...P(...hd), 0.24, 0, 7); ctx.fill();
      ctx.strokeStyle = dark; ctx.lineWidth = 0.62; ctx.beginPath(); ctx.moveTo(...P(...sh)); ctx.lineTo(...P(...el)); ctx.stroke();
      ctx.strokeStyle = c; ctx.lineWidth = 0.46; ctx.beginPath(); ctx.moveTo(...P(...sh)); ctx.lineTo(...P((sh[0] + el[0]) / 2, (sh[1] + el[1]) / 2)); ctx.stroke();
    }
    // the tee
    ctx.fillStyle = c; ctx.strokeStyle = dark; ctx.lineWidth = 0.14;
    ctx.beginPath(); ctx.moveTo(-1.05, -2.45); ctx.lineTo(1.05, -2.45); ctx.lineTo(0.9, 0.2); ctx.lineTo(-0.9, 0.2); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = skin; ctx.fillRect(-0.24, -2.75, 0.48, 0.4);                          // neck
    ctx.fillStyle = hexLum(c) > 0.6 ? 'rgba(0,0,0,.25)' : 'rgba(255,255,255,.35)'; ctx.fillRect(-0.45, -1.7, 0.9, 0.18); // a stripe on the chest
    // head, hair, face (the players' own)
    ctx.fillStyle = skin; ctx.strokeStyle = edge; ctx.lineWidth = 0.12;
    ctx.beginPath(); ctx.arc(0, -hv, hr, 0, 7); ctx.fill(); ctx.stroke();
    if (window.HAIR) HAIR.draw(ctx, pd, 0, -hv, hr, 1, 0, 'after', hr * S);
    if (window.FACE) FACE.draw(ctx, pd, 0, -hv, hr, 1, 0, hr * S, { blink: false, headX: 0 });
    if (window.HAIR) HAIR.draw(ctx, pd, 0, -hv, hr, 1, 0, 'over', hr * S);
  });
  PIX.set(key, sp = { img, fx, fy, S }); return sp;
}
/* A sub on the bench, side view, sat in a chair facing the court (to the right), in the team's
   warm-up tracksuit: jacket and pants in the jersey color with trim stripes down the arms and legs.
   Same build, skin, hair and face as the player. Body units, feet on the floor at (0, 0). */
function benchSitter(pd, col, up, lean) {
  const B = BUILDS[pd.build] || BUILDS.muscular, skin = pd.skin || '#c98f66';
  const J = col.jersey, Tr = hexDist ? (hexDist(col.trim || '#fff', J) < 60 ? (hexLum(J) > 0.5 ? '#222222' : '#ffffff') : col.trim) : col.trim;
  const ed = shade(J, 0.45), far = shade(J, 0.72), skE = shade(skin, 0.5), ew = 0.06, P = (u, v) => [u, -v];
  const seat = 1.8, hip = [0, seat + 0.32], th = B.thigh * 0.95;
  const knee = [hip[0] + th, hip[1] + 0.1], ank = [knee[0] + 0.12, 0.3];
  const tv = 2.55 * B.tv, sho = [hip[0] + lean, hip[1] + tv];
  const hr = B.head * 1.4, head = [sho[0] + 0.28, sho[1] + 0.3 + hr * 0.9];
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const stroke = (pts, c, w) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...P(...p)) : ctx.moveTo(...P(...p)))); ctx.stroke(); };
  // the chair: a padded seat and back on a dark frame, cushion in the trim color
  ctx.fillStyle = '#23262e';
  ctx.fillRect(-0.95, -(seat + 2.3), 0.22, 2.3); ctx.fillRect(-0.85, -seat, 0.16, seat); ctx.fillRect(0.95, -seat, 0.16, seat); // back post, legs
  ctx.fillRect(-0.85, -0.55, 1.95, 0.12);                                                                                 // rung
  ctx.fillStyle = shade(J, 0.55); ctx.beginPath(); ctx.roundRect(-1.1, -(seat + 2.35), 0.34, 1.6, 0.12); ctx.fill();       // back pad
  // a leg: thigh and shin in track pants, stripe down the side, white shoe
  const leg = (dx, dv, c, stripe) => {
    const h0 = [hip[0] + dx, hip[1] + dv], k0 = [knee[0] + dx, knee[1] + dv], a0 = [ank[0] + dx, ank[1]], L = [];
    limb(L, P(...h0), P(...k0), 0.46, 0.44, 0.34, 0.4); limb(L, P(...k0), P(...a0), 0.33, 0.31, 0.24, 0.3);
    body(L, c, ed, ew);
    if (stripe) stroke([[h0[0] + 0.1, h0[1] + 0.02], k0, [a0[0], a0[1] + 0.25]], Tr, 0.1);
    ctx.fillStyle = '#f4f4f4'; ctx.strokeStyle = '#333'; ctx.lineWidth = 0.06;
    ctx.beginPath(); ctx.roundRect(a0[0] - 0.32, -(a0[1] + 0.05), 0.95, 0.4, 0.15); ctx.fill(); ctx.stroke();
    ctx.fillStyle = J; ctx.fillRect(a0[0] - 0.2, -(a0[1] - 0.12), 0.6, 0.08);
  };
  // an arm: sleeve to the wrist with a stripe, then the hand
  const arm = (dx, c, el, hd, stripe) => {
    const s0 = [sho[0] + dx, sho[1] - 0.25], L = [];
    limb(L, P(...s0), P(...el), 0.34, 0.33, 0.26, 0.4); limb(L, P(...el), P(...hd), 0.27, 0.26, 0.21, 0.4);
    body(L, c, ed, ew);
    if (stripe) stroke([s0, el, hd], Tr, 0.08);
    body([circle(P(hd[0] + (hd[0] - el[0]) * 0.18, hd[1] + (hd[1] - el[1]) * 0.18), 0.22)], skin, skE, ew);
  };
  const elS = [hip[0] + 1.0, hip[1] + 0.55], hdS = [knee[0] + 0.3, knee[1] + 0.55];               // forearms on the knees
  const elU = [sho[0] + 0.55, sho[1] + 0.85], hdU = [sho[0] + 0.75, sho[1] + 1.95];                // fist in the air
  leg(-0.18, 0.06, far, false);                                    // far leg
  arm(-0.15, far, up ? [elS[0] - 0.15, elS[1] + 0.05] : [elS[0] - 0.12, elS[1] + 0.05], up ? [hdS[0] - 0.1, hdS[1]] : [hdS[0] - 0.05, hdS[1] + 0.05], false);
  // seat
  ctx.fillStyle = shade(J, 0.55); ctx.beginPath(); ctx.roundRect(-1.0, -(seat + 0.1), 2.25, 0.32, 0.1); ctx.fill();
  // jacket: back straight, chest out front, a collar and the zip in the trim color
  const tor = new Path2D(), pt = (u, v) => [u, -v];
  tor.moveTo(...pt(hip[0] - 0.55, hip[1] - 0.15));
  tor.lineTo(...pt(hip[0] + 0.6, hip[1] - 0.15));
  tor.quadraticCurveTo(...pt(sho[0] + 0.75, sho[1] - 1.3), ...pt(sho[0] + 0.6, sho[1] - 0.25));
  tor.quadraticCurveTo(...pt(sho[0] + 0.45, sho[1] + 0.25), ...pt(sho[0] + 0.05, sho[1] + 0.25));
  tor.quadraticCurveTo(...pt(sho[0] - 0.55, sho[1] + 0.15), ...pt(sho[0] - 0.6, sho[1] - 0.4));
  tor.quadraticCurveTo(...pt(hip[0] - 0.7, hip[1] + 1.1), ...pt(hip[0] - 0.55, hip[1] - 0.15));
  tor.closePath();
  const neck = []; limb(neck, P(sho[0] + 0.1, sho[1]), P(head[0] - 0.05, head[1] - hr * 0.6), B.neck, B.neck, B.neck * 0.9, 0.5);
  body(neck, skin, skE, ew);
  body([tor], J, ed, ew);
  stroke([[sho[0] + 0.55, sho[1] - 0.3], [sho[0] + 0.62, sho[1] - 1.2], [hip[0] + 0.6, hip[1] - 0.1]], Tr, 0.07); // zip
  stroke([[sho[0] - 0.2, sho[1] + 0.2], [sho[0] + 0.45, sho[1] + 0.12]], Tr, 0.16);                              // collar
  ctx.fillStyle = Tr; ctx.fillRect(hip[0] - 0.55, -(hip[1] + 0.05), 1.15, 0.14);                                // waistband
  leg(0, 0, J, true);                                              // near leg
  arm(0.05, J, up ? elU : elS, up ? hdU : hdS, true);              // near arm
  // head: the player's own, turned to profile
  const yaw = 1.45;
  if (window.HAIR) HAIR.draw(ctx, pd, head[0], -head[1], hr, 1, yaw, 'back', hr * 11);
  body([circle(P(...head), hr), circle(P(head[0] - hr * 0.35, head[1] - 0.05), 0.12)], skin, skE, ew);
  if (window.HAIR) HAIR.draw(ctx, pd, head[0], -head[1], hr, 1, yaw, 'after', hr * 11);
  if (window.FACE) FACE.draw(ctx, pd, head[0], -head[1], hr, 1, yaw, hr * 11, { blink: false, headX: 0 });
  if (window.HAIR) HAIR.draw(ctx, pd, head[0], -head[1], hr, 1, yaw, 'over', hr * 11);
}
function benchSprite(pd, col, up, lean, key) {
  let sp = PIX.get(key); if (sp) return sp;
  if (pixBudget <= 0) return null; pixBudget--;
  const S = 12, w = Math.ceil(5.4 * S), h = Math.ceil(8.4 * S), fx = Math.ceil(1.6 * S), fy = h - 2;
  const img = bake(w, h, () => { ctx.translate(fx, fy); ctx.scale(S, S); benchSitter(pd, col, up, lean); });
  PIX.set(key, sp = { img, fx, fy, S }); return sp;
}
// draw a sprite with its feet at screen (x, y), u screen pixels per body unit; cut: keep only the top part
function drawPix(sp, x, y, u, cut = 1, flip = false) {
  const k = u / sp.S, sh = sp.fy * cut;
  if (flip) { ctx.save(); ctx.translate(x, 0); ctx.scale(-1, 1); ctx.drawImage(sp.img, 0, 0, sp.img.width, sh, -sp.fx * k, y - sp.fy * k, sp.img.width * k, sh * k); ctx.restore(); return; }
  ctx.drawImage(sp.img, 0, 0, sp.img.width, sh, x - sp.fx * k, y - sp.fy * k, sp.img.width * k, sh * k);
}
const BENCH_SKINS = ['#e8be9e', '#c98f66', '#8d5a3b', '#5c3a26', '#f0cbb0', '#a86b45'];
// a person on the sideline, built from a few flat shapes; x, y on the floor
function sidelinePerson(x, y, o) {
  const sit = o.sit, sp = proj(x, y, sit ? 1.6 : 0); if (!sp) return;
  if (sp[0] < -40 || sp[0] > W + 40 || sp[1] < -60 || sp[1] > H + 40) return;
  personShape(sp[0], sp[1], sp[2], o);
}
function personShape(px, py, k, o) {
  const sit = o.sit;
  const legs = o.pants || '#1c2233';
  if (sit) { ctx.fillStyle = legs; ctx.fillRect(px - 0.75 * k, py - 0.2 * k, 0.6 * k, 1.8 * k); ctx.fillRect(px + 0.15 * k, py - 0.2 * k, 0.6 * k, 1.8 * k); }
  else { const st = o.step || 0; ctx.fillStyle = legs; ctx.fillRect(px - 0.7 * k + st * k, py - 3.1 * k, 0.6 * k, 3.1 * k); ctx.fillRect(px + 0.1 * k - st * k, py - 3.1 * k, 0.6 * k, 3.1 * k); }
  const top = sit ? py - 2.6 * k : py - 5.6 * k, th = sit ? 2.5 * k : 2.6 * k;
  ctx.fillStyle = o.shirt; ctx.fillRect(px - 0.85 * k, top, 1.7 * k, th);
  if (o.trim) { ctx.fillStyle = o.trim; ctx.fillRect(px - 0.85 * k, top, 1.7 * k, 0.22 * k); ctx.fillRect(px - 0.2 * k, top + 0.5 * k, 0.4 * k, th * 0.5); }
  // arms
  ctx.fillStyle = o.sleeve || o.skin;
  const arms = o.arms || 'down';
  if (arms === 'up') { ctx.fillRect(px - 1.15 * k, top - 1.5 * k, 0.32 * k, 1.8 * k); ctx.fillRect(px + 0.83 * k, top - 1.5 * k, 0.32 * k, 1.8 * k); }
  else if (arms === 'point') { ctx.fillRect(px - 1.15 * k, top + 0.1 * k, 0.32 * k, 1.9 * k); ctx.fillRect(px + 0.85 * k, top + 0.15 * k, 1.9 * k, 0.32 * k); }
  else { ctx.fillRect(px - 1.15 * k, top + 0.1 * k, 0.32 * k, 1.9 * k); ctx.fillRect(px + 0.83 * k, top + 0.1 * k, 0.32 * k, 1.9 * k); }
  // head
  ctx.fillStyle = o.skin; ctx.beginPath(); ctx.arc(px, top - 0.55 * k, 0.55 * k, 0, 7); ctx.fill();
  if (o.headset) { ctx.strokeStyle = '#111'; ctx.lineWidth = Math.max(1, 0.15 * k); ctx.beginPath(); ctx.arc(px, top - 0.6 * k, 0.6 * k, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); }
}
// the cast, made up once: six subs and two coaches a side, three at the table
const BENCH = (() => {
  const pick = a => a[Math.floor(rand(a.length))], out = { subs: [[], []], table: [] };
  for (let t = 0; t < 2; t++) for (let i = 0; i < 6; i++) {
    const n = Math.floor(rand(PLAYER_POOL.length)), base = PLAYER_POOL[n] || { skin: pick(BENCH_SKINS) };
    out.subs[t].push({ y: (t ? 56 : 16) + i * 4.4, n, pd: { ...base, num: 2 + Math.floor(rand(50)) }, ph: rand(6), stand: Math.random() < 0.5, lean: 0.15 + rand(0.5) });
  }
  for (let i = 0; i < 3; i++) out.table.push({ y: 43.5 + i * 3.5, skin: pick(BENCH_SKINS), ph: rand(6) });
  out.coach = [0, 1].map(() => ({ skin: pick(BENCH_SKINS), ph: rand(6) }));
  return out;
})();
const BENCH_X = -28.7;
function drawBench(t) { // team t: 0 home (the half nearer y = 0), 1 away
  for (const p of benchPeople(t)) p.f();
}
function benchPeople(t) { // the subs and the coach, each with his own depth
  const col = g.colors[t] || { jersey: '#888', trim: '#fff' }, y0 = t ? 54 : 13, y1 = t ? 82 : 41, tm = g.time, loud = g.hype > 0.5;
  const kitKey = (col.src || '') + col.jersey + (jerseyImg(col.src) ? 1 : 0);
  const people = BENCH.subs[t].map(p => ({ y: p.y, d: view(BENCH_X, p.y, 0)[2], f: () => {
    const up = loud && p.stand && Math.sin(tm * 6 + p.ph) > -0.3;
    const sp = benchSprite(p.pd, col, up, p.lean, 'bs' + kitKey + p.n + (up ? 1 : 0)); if (!sp) return;
    const q = proj(BENCH_X, p.y, 0); if (!q || q[0] < -120 || q[0] > W + 120 || q[1] < -40 || q[1] > H + 200) return;
    const q2 = proj(BENCH_X + 1, p.y, 0), flip = q2 && q2[0] < q[0];  // he faces the court: which way is that on screen?
    const hop = up ? Math.abs(Math.sin(tm * 6 + p.ph)) * 0.12 * q[2] : 0;
    drawPix(sp, q[0], q[1] - hop, q[2] * 0.92 * (p.pd.build === 'lanky' ? 1.06 : 1), 1, flip);
  } }));
  // the head coach, pacing his stretch of the sideline and barking orders
  const c = BENCH.coach[t], cy = (t ? 52 : 42) + (t ? 1 : -1) * (2 + Math.sin(tm * 0.6 + c.ph) * 2.5), cx = -26.6;
  people.push({ d: view(cx, cy, 0)[2], f: () => sidelinePerson(cx, cy, { shirt: '#1c2233', trim: col.jersey, pants: '#14182a', skin: c.skin, sleeve: '#1c2233',
    step: Math.sin(tm * 3 + c.ph) * 0.12, arms: loud ? 'up' : Math.sin(tm * 0.9 + c.ph) > 0.6 ? 'point' : 'down' }) });
  return people;
}
function drawTable() { // the announcers' table at half court: three on the call, an LED front
  const tm = g.time;
  for (const a of BENCH.table) sidelinePerson(-29.6, a.y, { sit: true, shirt: '#2a2f3e', trim: '#e6e9ee', pants: '#14182a', skin: a.skin, headset: true, sleeve: '#2a2f3e',
    arms: Math.sin(tm * 1.7 + a.ph) > 0.85 ? 'point' : 'down' });
  box3(-28.8, -26.7, 41.5, 52.5, 0, 2.7, '#1a1d26');
  poly([[-28.6, 42.2, 2.71], [-28.6, 45.2, 2.71], [-28.0, 45.2, 3.6], [-28.0, 42.2, 3.6]], '#0a0c10'); // monitors
  poly([[-28.6, 46.8, 2.71], [-28.6, 49.8, 2.71], [-28.0, 49.8, 3.6], [-28.0, 46.8, 3.6]], '#0a0c10');
  if (cv.px > -26.7) adPanel(AD_SIGNS[(Math.floor(tm / 7) + 1) % AD_SIGNS.length], [-26.68, 41.7, 2.5], [-26.68, 52.3, 2.5], [-26.68, 41.7, 0.25]);
}
function drawBarrier() { // a low padded barrier along the far sideline, home-color pad with a light rail on top
  const X = 28.6, hc = g.colors[g.hostT | 0] || { jersey: '#30364a', trim: '#ffffff' };
  box3(X - 0.3, X + 0.3, 2, 92, 0, 2.2, dim(hc.jersey, 0.55));
  const top = hexLum(hc.jersey) > 0.6 ? (hc.trim || '#222') : '#e8e8ee';
  line3([[X - 0.3, 2, 2.2], [X - 0.3, 92, 2.2]], top, 2);
}
function sidelineItems(items) { // depth-sorted with the players
  items.push({ d: view(28.6, 47, 0)[2], f: drawBarrier });
  if (!g.practice) for (const t of [0, 1]) for (const p of benchPeople(t)) items.push({ d: p.d, f: p.f });
  items.push({ d: view(-27.7, 47, 0)[2], f: drawTable });
}

/* ----- court picture (config.court.image): a top-down image laid on the floor in perspective.
   It covers x -30..30 ft and y -6..100 ft, home basket (y = 94) at the top — the same
   framing as sprites/court.svg. Drawn as small triangles, each mapped with an affine
   transform; small enough that the perspective error doesn't show. ----- */
const COURT = C.court || {};
const courtCache = {};
function courtImage(src) { // loads on first use; null until it has loaded
  if (!src) return null;
  const im = courtCache[src] || (courtCache[src] = Object.assign(new Image(), { src }));
  return im.complete && im.naturalWidth ? im : null;
}
const CI = { x0: -30, x1: 30, y0: -6, y1: 100, nx: 12, ny: 53 }; // picture extent (ft) and grid size
function texTri(img, a, b, c, gr = 0.6) { // each point: [screenX, screenY, imageU, imageV]
  const [x0, y0, u0, v0] = a, [x1, y1, u1, v1] = b, [x2, y2, u2, v2] = c;
  const du1 = u1 - u0, dv1 = v1 - v0, du2 = u2 - u0, dv2 = v2 - v0, det = du1 * dv2 - du2 * dv1;
  if (!det) return;
  const ma = ((x1 - x0) * dv2 - (x2 - x0) * dv1) / det, mc = ((x2 - x0) * du1 - (x1 - x0) * du2) / det;
  const mb = ((y1 - y0) * dv2 - (y2 - y0) * dv1) / det, md = ((y2 - y0) * du1 - (y1 - y0) * du2) / det;
  // grow the clip triangle by half a pixel so neighbours overlap (no hairline seams)
  const cx = (x0 + x1 + x2) / 3, cy = (y0 + y1 + y2) / 3, grow = (x, y) => {
    const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1; return [x + dx / d * gr, y + dy / d * gr]; };
  ctx.save();
  ctx.beginPath(); ctx.moveTo(...grow(x0, y0)); ctx.lineTo(...grow(x1, y1)); ctx.lineTo(...grow(x2, y2)); ctx.closePath(); ctx.clip();
  ctx.transform(ma, mb, mc, md, x0 - ma * u0 - mc * v0, y0 - mb * u0 - md * v0);
  const umin = Math.max(0, Math.floor(Math.min(u0, u1, u2)) - 1), vmin = Math.max(0, Math.floor(Math.min(v0, v1, v2)) - 1);
  const umax = Math.min(img.naturalWidth, Math.ceil(Math.max(u0, u1, u2)) + 1), vmax = Math.min(img.naturalHeight, Math.ceil(Math.max(v0, v1, v2)) + 1);
  if (umax > umin && vmax > vmin) ctx.drawImage(img, umin, vmin, umax - umin, vmax - vmin, umin, vmin, umax - umin, vmax - vmin);
  ctx.restore();
}
/* Fast floor picture: the camera never rolls, so each screen row looks at one straight line across
   the floor at a single depth, and along that line the picture is an exact affine map. We draw the
   floor as thin horizontal strips, each one drawImage under a rectangle clip: about 135 cheap draws
   a frame instead of ~1,270 triangle clips (which phones choke on). */
const STRIP = 4; // strip height, px (8 in lite graphics)
function drawCourtStrips(img) {
  const { x0, x1, y0, y1 } = CI, iw = img.naturalWidth, ih = img.naturalHeight, hc = CAM.height;
  const floorAt = (sx, sy) => { // the floor point under screen pixel (sx, sy), or null above the horizon
    const m = (CY - sy) / F, den = SP - m * CP; if (den <= 1e-4) return null;
    const f = hc * (CP + m * SP) / den, depth = f * CP + hc * SP; if (depth < NEAR) return null;
    const r = (sx - W / 2) * depth / F;
    return [(cv.px + f * cv.fx + r * cv.rx - x0) / (x1 - x0) * iw, (y1 - (cv.py + f * cv.fy + r * cv.ry)) / (y1 - y0) * ih];
  };
  // only the rows the picture can reach
  let top = H;
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) { const p = proj(x, y, 0); top = Math.min(top, p ? p[1] : 0); }
  top = Math.max(0, Math.floor(top));
  const step = PERF.lite ? STRIP * 2 : STRIP;
  for (let ya = top; ya < H; ya += step) {
    const yb = Math.min(H, ya + step), ym = (ya + yb) / 2;
    const A = floorAt(0, ym), B = floorAt(W, ym), C2 = floorAt(0, ym + 1);
    if (!A || !B || !C2) continue;
    const du1 = B[0] - A[0], dv1 = B[1] - A[1], du2 = C2[0] - A[0], dv2 = C2[1] - A[1], det = du1 * dv2 - du2 * dv1;
    if (!det) continue;
    // screen = M · (u, v) + e, from A→(0, ym), B→(W, ym), C2→(0, ym + 1)
    const ma = (W * dv2) / det, mc = (-W * du2) / det, mb = (-dv1) / det, md = (du1) / det;
    ctx.save(); ctx.beginPath(); ctx.rect(0, ya, W, yb - ya + 0.6); ctx.clip();
    ctx.transform(ma, mb, mc, md, -ma * A[0] - mc * A[1], ym - mb * A[0] - md * A[1]);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }
}
function drawCourtImage(img) {
  if (T.courtTriangles !== true) return drawCourtStrips(img);
  const { x0, x1, y0, y1, nx, ny } = CI, iw = img.naturalWidth, ih = img.naturalHeight, pts = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + (x1 - x0) * i / nx, y = y0 + (y1 - y0) * j / ny, v = view(x, y, 0);
    pts.push(v[2] < NEAR ? null : [W / 2 + v[0] * F / v[2], CY - v[1] * F / v[2], (x - x0) / (x1 - x0) * iw, (y1 - y) / (y1 - y0) * ih]);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = pts[j * (nx + 1) + i], b = pts[j * (nx + 1) + i + 1], c = pts[(j + 1) * (nx + 1) + i + 1], d = pts[(j + 1) * (nx + 1) + i];
    if (!a || !b || !c || !d) continue;
    const xs = [a[0], b[0], c[0], d[0]], ys = [a[1], b[1], c[1], d[1]];
    if (Math.max(...xs) < 0 || Math.min(...xs) > W || Math.max(...ys) < 0 || Math.min(...ys) > H) continue; // off screen
    texTri(img, a, b, c); texTri(img, a, c, d);
  }
}

function drawCourt() {
  const courtImg = courtImage(g.court);
  if (courtImg) {
    poly([[-30.5, -5.5, 0], [30.5, -5.5, 0], [30.5, 99.5, 0], [-30.5, 99.5, 0]], COURT.apronColor || '#2a3b57'); // floor out to the boards
    drawCourtImage(courtImg);
    return;
  }
  const home = g.teams[0];
  poly([[-30.5, -5.5, 0], [30.5, -5.5, 0], [30.5, 99.5, 0], [-30.5, 99.5, 0]], '#2a3b57');   // apron
  poly([[-25, 0, 0], [25, 0, 0], [25, 94, 0], [-25, 94, 0]], '#d9a15c');                   // hardwood
  for (let i = 0; i < 20; i += 2) { const x = -25 + i * 2.5; poly([[x, 0, 0], [x + 2.5, 0, 0], [x + 2.5, 94, 0], [x, 94, 0]], 'rgba(120,70,20,.10)'); }
  const paint = shade(home.primary, 0.95), line = 'rgba(255,255,255,.92)';
  poly([[-8, 0, 0], [8, 0, 0], [8, 19, 0], [-8, 19, 0]], paint);
  poly([[-8, 94, 0], [8, 94, 0], [8, 75, 0], [-8, 75, 0]], paint);
  poly(arc(0, 47, 6, 0, Math.PI * 2, 28), home.secondary);
  poly(arc(0, 47, 2.2, 0, Math.PI * 2, 16), paint);
  const lw = 2.2;
  line3([[-25, 0, 0], [25, 0, 0], [25, 94, 0], [-25, 94, 0], [-25, 0, 0]], line, lw);
  line3([[-25, 47, 0], [25, 47, 0]], line, lw);
  line3(arc(0, 47, 6, 0, Math.PI * 2, 28), line, lw);
  const a0 = Math.asin(22 / 23.75);
  for (const [by, s] of [[0, 1], [94, -1]]) {
    const hy = by + s * 5.25;
    line3([[-8, by, 0], [-8, by + s * 19, 0], [8, by + s * 19, 0], [8, by, 0]], line, lw);
    line3(arc(0, by + s * 19, 6, 0, Math.PI * 2, 24), line, lw);
    const three = arc(0, hy, 23.75, -a0, a0, 30).map(p => [p[0], hy + s * (p[1] - hy), 0]);
    line3([[-22, by, 0], ...three, [22, by, 0]], line, lw);
  }
}

/* The basket: an arena stanchion. A padded base box sits behind the baseline with the team's
   badge on it, a padded upright rises from it, and a silver boom arm (with a brace and a padded
   sleeve by the board) reaches out to the glass backboard. The board has a padded bottom edge
   and a shot clock on top. Each basket is padded in the colors of the team that defends it. */
function box3(x0, x1, y0, y1, z0, z1, col) { // a solid box, faces drawn far to near
  const [xa, xb] = x0 < x1 ? [x0, x1] : [x1, x0], [ya, yb] = y0 < y1 ? [y0, y1] : [y1, y0];
  const faces = [
    [[[xa, ya, z1], [xb, ya, z1], [xb, yb, z1], [xa, yb, z1]], 1.18],          // top
    [[[xa, ya, z0], [xb, ya, z0], [xb, ya, z1], [xa, ya, z1]], 0.95],          // -y
    [[[xa, yb, z0], [xb, yb, z0], [xb, yb, z1], [xa, yb, z1]], 0.95],          // +y
    [[[xa, ya, z0], [xa, yb, z0], [xa, yb, z1], [xa, ya, z1]], 0.78],          // -x
    [[[xb, ya, z0], [xb, yb, z0], [xb, yb, z1], [xb, ya, z1]], 0.78],          // +x
  ];
  const depth = f => f[0].reduce((a, p) => a + view(...p)[2], 0) / 4;
  faces.sort((a, b) => depth(b) - depth(a));
  for (const [pts, k] of faces) poly(pts, shade(col, k), 'rgba(0,0,0,.35)', 1);
}
function beam3(pts, wFt, col, edge) { // a thick bar through 3-D points, as wide as wFt feet
  const sp = pts.map(p => proj(...p)); if (sp.some(q => !q)) return;
  const k = sp.reduce((a, q) => a + q[2], 0) / sp.length;
  ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
  const path = () => { ctx.beginPath(); sp.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); };
  if (edge) { path(); ctx.strokeStyle = edge; ctx.lineWidth = wFt * k + 2; ctx.stroke(); }
  path(); ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, wFt * k); ctx.stroke();
  ctx.lineCap = 'round';
}
function drawHoop(h, s) { // s = +1 if the court lies toward +y from this hoop
  // both baskets belong to the arena: the team whose court this is (the home team's, unless another court was picked)
  const team = (menu.court >= 0 && C.teams[menu.court]) || C.teams[menu.host ?? menu.home] || g.teams[0];
  const pad = team.primary || '#c8102e', acc = team.secondary || '#ffffff';
  const bx = h.x, by = h.y - s * 1.25;            // the backboard's plane
  const Y = d => by - s * d;                      // d feet behind the board (the baseline is 4 back)
  const courtSide = (cv.py - by) * s > 0;         // is the camera out on the floor, in front of the board?
  const steel = '#e6e9ee', steelEdge = '#7b828c';

  const structure = () => {
    // base box behind the baseline, a sloped pad up to the upright, the upright itself
    box3(bx - 2.3, bx + 2.3, Y(5.1), Y(9.0), 0, 2.4, pad);
    const sl = [[bx - 1.6, Y(5.6), 2.4], [bx + 1.6, Y(5.6), 2.4], [bx + 0.85, Y(7.0), 5.4], [bx - 0.85, Y(7.0), 5.4]];
    poly(sl, shade(pad, 1.08), 'rgba(0,0,0,.35)', 1);
    poly([[bx - 1.6, Y(5.6), 2.4], [bx - 0.85, Y(7.0), 2.4], [bx - 0.85, Y(7.0), 5.4]], shade(pad, 0.8), 'rgba(0,0,0,.35)', 1);
    poly([[bx + 1.6, Y(5.6), 2.4], [bx + 0.85, Y(7.0), 2.4], [bx + 0.85, Y(7.0), 5.4]], shade(pad, 0.8), 'rgba(0,0,0,.35)', 1);
    box3(bx - 0.85, bx + 0.85, Y(7.0), Y(8.4), 2.4, 7.4, pad);
    box3(bx - 0.88, bx + 0.88, Y(6.97), Y(8.43), 6.5, 6.95, acc);             // a band in the team's second color
    if (courtSide) poly([[bx - 2.3, Y(5.08), 1.95], [bx + 2.3, Y(5.08), 1.95], [bx + 2.3, Y(5.08), 2.3], [bx - 2.3, Y(5.08), 2.3]], acc); // a stripe across the base's front
    // the team's badge on the base, facing the floor
    if (courtSide) { const q = proj(bx, Y(5.1), 1.25); if (q && q[2] > 2) { ctx.save(); ctx.globalAlpha = 0.92; badge(team, q[0], q[1], 2.1 * q[2], false); ctx.restore(); } }
    // brace, boom arm, the padded sleeve by the board, the bracket behind the glass
    beam3([[bx, Y(8.6), 3.0], [bx, Y(6.0), 8.3]], 0.2, steel, steelEdge);
    beam3([[bx, Y(7.7), 7.3], [bx, Y(4.4), 9.5], [bx, Y(0.3), 9.9]], 0.55, steel, steelEdge);
    beam3([[bx, Y(3.4), 9.65], [bx, Y(0.3), 9.9]], 0.95, pad, 'rgba(0,0,0,.45)');
    beam3([[bx, Y(0.3), 9.9], [bx, Y(0.3), 12.2]], 0.3, steel, steelEdge);
  };
  const board = () => {
    // glass, frame, the target square, the padded bottom edge
    poly([[bx - 3, by, 9], [bx + 3, by, 9], [bx + 3, by, 12.5], [bx - 3, by, 12.5]], 'rgba(220,235,245,.3)', '#e9edf2', 2.5);
    poly([[bx - 1, by, 10], [bx + 1, by, 10], [bx + 1, by, 11.5], [bx - 1, by, 11.5]], null, '#ffffff', 2);
    box3(bx - 3.08, bx + 3.08, by - s * 0.2, by + s * 0.14, 8.55, 9.02, pad);
    box3(bx - 3.08, bx - 2.7, by - s * 0.2, by + s * 0.14, 9.02, 9.9, pad);   // pads up the bottom corners
    box3(bx + 2.7, bx + 3.08, by - s * 0.2, by + s * 0.14, 9.02, 9.9, pad);
    // the shot clock on top: red numbers facing the floor
    box3(bx - 1.15, bx + 1.15, by - s * 0.15, by - s * 1.0, 12.55, 14.25, '#16181d');
    if (courtSide && g.state !== undefined) {
      const q = proj(bx, by - s * 0.14, 13.4);
      if (q && q[2] > 1.5) {
        const sc = g.cd ? (g.cd.T != null ? Math.ceil(g.cd.left ?? g.cd.T) : '') : Math.max(0, Math.ceil(g.shotClock ?? 24));
        ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#2a0c0c'; ctx.fillRect(q[0] - 0.95 * q[2], q[1] - 0.7 * q[2], 1.9 * q[2], 1.4 * q[2]);
        ctx.fillStyle = sc <= 5 ? '#ffd23a' : '#ff3b2f'; ctx.font = `bold ${Math.max(6, 1.25 * q[2])}px Consolas, monospace`;
        ctx.fillText(String(sc), q[0], q[1] + 0.05 * q[2]);
        ctx.restore();
      }
    }
  };
  if (courtSide) { structure(); board(); } else { board(); structure(); }
  // rim and net
  const rim = Array.from({ length: 17 }, (_, i) => { const a = i / 16 * Math.PI * 2; return [h.x + Math.cos(a) * 0.75, h.y + Math.sin(a) * 0.75, RIM_H]; });
  line3([[h.x, by, RIM_H], [h.x, h.y - s * 0.75, RIM_H]], '#ff5a1f', 3); // the rim's bracket to the board
  for (let i = 0; i < 16; i += 2) line3([rim[i], [h.x + (rim[i][0] - h.x) * 0.55, h.y + (rim[i][1] - h.y) * 0.55, RIM_H - 1.5]], 'rgba(255,255,255,.8)', 1);
  line3(rim, '#ff5a1f', 3);
}

/* ----- players: a muscular build (broad shoulders, V-taper, big arms and legs) made of
   tapered limb shapes, with the team's jersey picture wrapped on the torso and shorts.
   Everything below is drawn in "body units": 0 at the feet, about 7.4 at the top of the
   head, scaled to the player's size on screen. ----- */
const jerseyCache = {};
function jerseyImg(src) {
  if (!src) return null;
  const im = jerseyCache[src] || (jerseyCache[src] = Object.assign(new Image(), { src }));
  return im.complete && im.naturalWidth ? im : null;
}
for (const t of C.teams) for (const k of jerseysOf(t)) jerseyImg(k.image); // start loading them all
// Where things are in a jersey picture (sprites/jerseys/*.png, 124 x 238 px)
const JR = { top: [0, 0, 124, 155], shortL: [0, 171, 56, 67], shortR: [70, 171, 54, 67] };

// Map a picture rectangle r = [u, v, w, h] onto the corners a b c d (TL TR BR BL), in rows
function texQuad(img, r, a, b, c, d, rows, grow) {
  const [u, v, w, h] = r, lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  for (let i = 0; i < rows; i++) {
    const t0 = i / rows, t1 = (i + 1) / rows;
    const l0 = lerp(a, d, t0), r0 = lerp(b, c, t0), l1 = lerp(a, d, t1), r1 = lerp(b, c, t1);
    const v0 = v + h * t0, v1 = v + h * t1;
    texTri(img, [...l0, u, v0], [...r0, u + w, v0], [...r1, u + w, v1], grow);
    texTri(img, [...l0, u, v0], [...r1, u + w, v1], [...l1, u, v1], grow);
  }
}

// Two-bone reach: joint between a and target b with bone lengths l1, l2; bend picks the side
function reach(ax, ay, bx, by, l1, l2, bend) {
  const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1e-6, ux = dx / d, uy = dy / d;
  const dm = clamp(d, Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.01);
  const a = (l1 * l1 - l2 * l2 + dm * dm) / (2 * dm), hh = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  return { j: [ax + ux * a - uy * hh * bend, ay + uy * a + ux * hh * bend], e: [ax + ux * dm, ay + uy * dm] };
}

// A muscle-shaped limb from a to b: radius ra at a, swelling to rm at fraction tm, rb at b
function limb(list, a, b, ra, rm, rb, tm) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-6, nx = -dy / L, ny = dx / L, N = 10;
  const p = new Path2D(), back = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const r = t < tm ? ra + (rm - ra) * Math.sin(t / tm * Math.PI / 2)
                     : rm + (rb - rm) * (1 - Math.cos((t - tm) / (1 - tm) * Math.PI / 2));
    const cx = a[0] + dx * t, cy = a[1] + dy * t;
    if (i) p.lineTo(cx + nx * r, cy + ny * r); else p.moveTo(cx + nx * r, cy + ny * r);
    back.push([cx - nx * r, cy - ny * r]);
  }
  for (let i = N; i >= 0; i--) p.lineTo(...back[i]);
  p.closePath();
  list.push(p, circle(a, ra), circle(b, rb));
}
function joinPaths(...ps) { const q = new Path2D(); for (const x of ps) q.addPath(x); return q; } // one clip shape from several
function circle(c, r) { const p = new Path2D(); p.arc(c[0], c[1], r, 0, Math.PI * 2); return p; }
// Draw shapes as one silhouette: all outlines first, then all fills, so only the outer edge shows
function body(list, fill, edge, w) {
  ctx.strokeStyle = edge; ctx.lineWidth = w * 2;
  for (const p of list) ctx.stroke(p);
  ctx.fillStyle = fill;
  for (const p of list) ctx.fill(p);
}

/* Body types. Every number is in body units (see above). "build" on a player in teams.js or
   config.js picks one; players without it are muscular.
   hip: hip height · hipW: hips apart · thigh/shin: bone lengths · q/c: thigh and calf radii
   (top, bulge, bottom, where the bulge is) · w: shoulder/chest width · tv: torso length ·
   arm: upper arm and forearm lengths · ua/fa: upper arm and forearm radii · height: extra size */
const BUILDS = {
  muscular: { hip: 3.35, hipW: 0.45, thigh: 1.57, shin: 1.52, q: [0.42, 0.46, 0.25, 0.3], c: [0.23, 0.31, 0.14, 0.32],
    w: 1, tv: 1, arm: [1.22, 1.12], ua: [0.3, 0.36, 0.2, 0.5], fa: [0.21, 0.26, 0.14, 0.3], fist: 0.19, delt: 0.43,
    neck: 0.34, neckLen: 0, head: 0.44, shortsW: 0.92, shortsR: 0.54, muscle: true, height: 1 },
  // regular: an ordinary athletic body, normal shoulders and limbs, no bulk (the original proportions)
  regular: { hip: 3.3, hipW: 0.38, thigh: 1.55, shin: 1.5, q: [0.3, 0.32, 0.2, 0.35], c: [0.18, 0.22, 0.12, 0.32],
    w: 0.82, tv: 1, arm: [1.25, 1.15], ua: [0.19, 0.21, 0.15, 0.5], fa: [0.15, 0.17, 0.11, 0.3], fist: 0.17, delt: 0.28,
    neck: 0.27, neckLen: 0.05, head: 0.45, shortsW: 0.86, shortsR: 0.44, muscle: false, height: 1 },
  // very tall and thin: long legs and arms, narrow chest and hips, slim limbs, long neck
  lanky: { hip: 4.25, hipW: 0.3, thigh: 2.02, shin: 1.98, q: [0.25, 0.26, 0.16, 0.4], c: [0.14, 0.17, 0.1, 0.3],
    w: 0.72, tv: 0.95, arm: [1.58, 1.5], ua: [0.16, 0.17, 0.12, 0.5], fa: [0.13, 0.14, 0.1, 0.3], fist: 0.15, delt: 0.23,
    neck: 0.2, neckLen: 0.15, head: 0.4, shortsW: 0.78, shortsR: 0.4, muscle: false, height: 1.06 },
};
const buildOf = p => BUILDS[p.d.build] || BUILDS.muscular;
// Big arcade heads: the head is drawn T.headScale times its build size and lifted so it still
// sits on the neck. Face, hair and headband all scale with it.
function headOf(B, T0) {
  const k = T.headScale ?? 1.4, hr = B.head * k;
  return { k, hr, hv: T0 + 3.078 * B.tv + B.neckLen + B.head * (k - 1) * 0.8 };
}
// How high the hands are with the arms straight up, relative to the muscular build (ball goes there)
const handsUp = B => (B.hip + 1.962 * B.tv + 0.96 * (B.arm[0] + B.arm[1])) * B.height;
for (const k in BUILDS) BUILDS[k].reach = handsUp(BUILDS[k]) / handsUp(BUILDS.muscular);

// Which way a player is looking: defenders watch the ball, the man with the ball and his
// teammates look at the rim they attack, anyone running hard looks where he's going.
// We see his face when that points back toward the camera (with a little give, so it doesn't flicker).
function facesCamera(p) {
  const b = g.ball, h = holder(), hoop = HOOPS[p.team], sp = Math.hypot(p.vx, p.vy);
  const defending = g.offense >= 0 && p.team !== g.offense && g.state === 'live';
  let dx, dy;
  if (defending) { const t = h || b; dx = t.x - p.x; dy = t.y - p.y; if (Math.hypot(dx, dy) < 0.6) { dx = hoop.x - p.x; dy = hoop.y - p.y; } }
  else if (sp > 6 && h !== p && p.state === 'free') { dx = p.vx; dy = p.vy; }
  else if (h === p || p.state !== 'free' || p.team === g.offense) { dx = hoop.x - p.x; dy = hoop.y - p.y; }
  else { dx = b.x - p.x; dy = b.y - p.y; }
  const d = (dx * cv.fx + dy * cv.fy) / (Math.hypot(dx, dy) || 1);
  p.yawT = Math.atan2((dx * cv.rx + dy * cv.ry) / (Math.hypot(dx, dy) || 1), -d); // which way his head turns (0 = at us)
  p.front = p.front ? d < 0.25 : d < -0.25;
  return p.front;
}
// the ring on the floor round the player you control (it stays on the floor when he jumps)
function drawCtrlRing(p) {
  const R = 2.1 + Math.sin(g.time * 6) * 0.08, pts = [];
  for (let i = 0; i <= 28; i++) { const a = i / 28 * Math.PI * 2, q = proj(p.x + Math.cos(a) * R, p.y + Math.sin(a) * R, 0.02); if (!q) return; pts.push(q); }
  const path = () => { ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); };
  const w = Math.max(2, pts[0][2] * 0.32);
  ctx.lineJoin = 'round';
  path(); ctx.strokeStyle = 'rgba(0,0,20,.75)'; ctx.lineWidth = w + 3; ctx.stroke();
  path(); ctx.strokeStyle = '#2f6dff'; ctx.lineWidth = w; ctx.stroke();
  path(); ctx.strokeStyle = 'rgba(190,215,255,.85)'; ctx.lineWidth = Math.max(1, w * 0.3); ctx.stroke();
}
/* Card poses: full-body action poses for the player cards (drawPlayer with scr.pose).
   Everything is in body units (v up from the floor). A = { sw0, shoulderV, L, k, w, T, B }:
   shoulder x, shoulder height, arm length, arm scale, chest width, hip height, build.
   feet(B, side) -> [x, height] foot targets · hand(side, A) -> [x, height, elbow bend]
   ball(A) -> [x, height] of the ball's center (drawn behind the hands) · lift: off the floor
   span: how tall the pose is, head to toe (sets the size on the card) */
const CARD_POSES = ['drive', 'hip', 'cross', 'roar', 'dunk', 'twirl', 'leap', 'shoulder', 'arms']; // 'shot' is left out of the rotation (cardPose: 'shot' still works)
const CARD_POSE = {
  // driving to the rim: low, in stride, dribbling at his side, off arm up to protect it
  drive: { crouch: 0.16, spread: 0.1, tilt: 0.05, span: 7.6,
    feet: (B, side) => side < 0 ? [-(B.hipW + 0.32), -0.08] : [B.hipW + 0.28, 0.95],
    hand: (side, A) => side > 0 ? [A.sw0 + 0.55 * A.k, A.shoulderV - 0.9 * A.L, 1] : [-(A.sw0 + 0.62 * A.k), A.shoulderV - 0.42 * A.L, -1],
    ball: A => [A.sw0 + 0.6 * A.k, A.shoulderV - 0.9 * A.L - 0.6] },
  // crossover: wide and low, ball snapped down to his left, right arm out for balance
  cross: { crouch: 0.26, spread: 1.35, tilt: -0.1, span: 7.0,
    hand: (side, A) => side < 0 ? [-(A.sw0 + 0.95 * A.k), A.shoulderV - 0.86 * A.L, -1] : [A.sw0 + 0.95 * A.k, A.shoulderV - 0.48 * A.L, 1],
    ball: A => [-(A.sw0 + 1.0 * A.k), A.shoulderV - 0.86 * A.L - 0.6] },
  // throwing it down: up in the air, knees tucked, ball high in the right hand, left arm out
  dunk: { lift: 1.3, tilt: -0.1, span: 10.2,
    feet: (B, side) => [side * (B.hipW + 0.12), 0.2 + (side > 0 ? 1.15 : 0.6) * B.hip / 3.35],
    hand: (side, A) => side > 0 ? [A.sw0 * 0.55, A.shoulderV + 0.97 * A.L, 1] : [-(A.sw0 + 1.02 * A.k), A.shoulderV + 0.2 * A.L, -1],
    ball: A => [A.sw0 * 0.55 + 0.12, A.shoulderV + 0.97 * A.L + 0.5] },
  // flying in for a one-hand slam: ball cocked high in one hand, the other arm flung out for balance,
  // lead knee driven up, trail leg hanging, leaning into it
  leap: { lift: 1.55, tilt: 0.12, span: 10.6,
    feet: (B, side) => side > 0 ? [B.hipW + 0.55, 0.25 + 1.45 * B.hip / 3.35] : [-(B.hipW + 0.05), -0.05],
    hand: (side, A) => side < 0 ? [-(A.sw0 * 0.35), A.shoulderV + 0.98 * A.L, -1] : [A.sw0 + 1.05 * A.k, A.shoulderV - 0.28 * A.L, 1],
    ball: A => [-(A.sw0 * 0.35) - 0.12, A.shoulderV + 0.98 * A.L + 0.55] },
  // photo day, ball on the hip: tucked against his side under the right arm, left arm hanging loose
  hip: { spread: 0.3, tilt: 0.03, span: 7.9,
    hand: (side, A) => side > 0 ? [A.sw0 + 0.78 * A.k, A.shoulderV - 1.02 * A.L, 1] : [-(A.sw0 + 0.22), A.shoulderV - 0.93 * A.L, -1],
    ball: A => [A.sw0 + 0.42 * A.k, A.shoulderV - 0.78 * A.L] },
  // fired up: hunched over, ball squeezed in both hands at the belly, elbows flared out
  roar: { crouch: 0.1, spread: 0.75, tilt: 0, span: 7.4,
    hand: (side, A) => [side * 0.62, A.shoulderV - 0.72 * A.L, side],
    ball: A => [0, A.shoulderV - 0.7 * A.L] },
  // spinning it on one finger up by his head, the other arm loose at his side
  twirl: { spread: 0.25, span: 9.0, spinRate: 14,
    hand: (side, A) => side > 0 ? [A.sw0 * 0.85, A.shoulderV + 0.72 * A.L, 1] : [-(A.sw0 + 0.2), A.shoulderV - 0.93 * A.L, -1],
    ball: A => [A.sw0 * 0.85, A.shoulderV + 0.72 * A.L + 0.78] },
  // ball up on his shoulder, hand cupped over the top of it, elbow out
  shoulder: { spread: 0.3, tilt: -0.04, span: 8.0,
    hand: (side, A) => side > 0 ? [A.sw0 + 0.5, A.shoulderV + 1.25, 1] : [-(A.sw0 + 0.22), A.shoulderV - 0.93 * A.L, -1],
    ball: A => [A.sw0 + 0.05, A.shoulderV + 0.72] },
  // on the bench, seen from the front: thighs come at us (short), shins straight down, hands on the knees
  sit: { sit: true, thighK: 0.3, spread: 0.3, span: 6.4,
    feet: (B, side) => [side * (B.hipW + 0.22), 0.2],
    hand: (side, A) => [side * (A.B.hipW + 0.32), A.T - 0.12 - A.B.thigh * 0.3 + 0.32, side] },
  // still sat, both fists in the air
  sitUp: { sit: true, thighK: 0.3, spread: 0.3, span: 7.6,
    feet: (B, side) => [side * (B.hipW + 0.22), 0.2],
    hand: (side, A) => [side * (A.sw0 + 0.35), A.shoulderV + 0.92 * A.L, side] },
  // a fan just standing there watching
  stand: { spread: 0.2, span: 8.2, hand: (side, A) => [side * (A.sw0 + 0.25), A.shoulderV - 0.93 * A.L, side] },
  // a fan on his feet, both arms up
  cheer: { spread: 0.25, span: 9.2,
    hand: (side, A) => [side * (A.sw0 + 0.4), A.shoulderV + 0.93 * A.L, side] },
  // arms folded across the chest, standing tall
  arms: { spread: 0.35, span: 7.9,
    hand: (side, A) => [-side * 0.42 * A.w, A.T + 1.3 * A.B.tv, side] },
  // hoisting the cup over his head with both hands
  hoist: { spread: 0.3, span: 10.6,
    hand: (side, A) => [side * 0.3, A.shoulderV + 0.98 * A.L, side],
    props: A => [[0, A.shoulderV + 0.98 * A.L + 0.62, 2.9, 'cup']] },
  // Finals MVP: the cup held high in one hand, his MVP award cradled in the other
  fmvp: { spread: 0.35, span: 10.6,
    hand: (side, A) => side > 0 ? [A.sw0 * 0.5, A.shoulderV + 0.98 * A.L, 1] : [-(A.sw0 + 0.3 * A.k), A.shoulderV - 0.48 * A.L, -1],
    props: A => [[A.sw0 * 0.5, A.shoulderV + 0.98 * A.L + 0.62, 2.9, 'cup'], [-(A.sw0 + 0.3 * A.k), A.shoulderV - 0.48 * A.L + 0.1, 2.3, 'mvp']] },
  // jump shot: up on his toes, ball set over his head, guide hand on the side
  shot: { lift: 0.7, span: 9.0,
    feet: (B, side) => [side * (B.hipW + 0.04), 0.2 + (side > 0 ? 0.32 : 0.12) * B.hip / 3.35],
    hand: (side, A) => side > 0 ? [0.5, A.shoulderV + 0.6 * A.L, 1] : [0.5 - 0.66, A.shoulderV + 0.6 * A.L + 0.6, -1],
    ball: A => [0.5, A.shoulderV + 0.6 * A.L + 0.6] },
};
function drawPlayer(p, scr) { // scr: {x, y, s, ball:[x, y]} draws him there instead of on the court
  const base = scr ? [scr.x, scr.y, scr.s] : proj(p.x, p.y, p.z), sh = scr ? [scr.x, scr.shadowY ?? scr.y, scr.s] : proj(p.x, p.y, 0);
  if (!base || !sh) return;
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,.28)';
  ctx.beginPath(); ctx.ellipse(sh[0], sh[1], 1.5 * sh[2], 0.5 * sh[2], 0, 0, 7); ctx.fill();
  if (!scr && p === g.ctrl) drawCtrlRing(p);
  if (!scr && p.screenSet > 0) { ctx.strokeStyle = 'rgba(255,216,102,.85)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(sh[0], sh[1], 2.2 * sh[2], 0.75 * sh[2], 0, 0, 7); ctx.stroke(); }

  const s = base[2] * p.hgt, x = base[0], y = base[1], col = g.colors[p.team], skin = p.d.skin;
  const speed = Math.hypot(p.vx, p.vy), moving = speed > 1.5 && p.z === 0, air = p.z > 0;
  const ph = p.anim, run = moving ? clamp(speed / 12, 0.4, 1) : 0;
  const lat = clamp((p.vx * cv.rx + p.vy * cv.ry) / 12, -1, 1);
  // Post poses: back-down crouch, drop-step lunge, spin, pump fake, step-through, hook, fadeaway
  const pose = p.pose || (p.shotKind && (p.state === 'shoot' || p.state === 'air') ? p.shotKind : null);
  let tilt = 0, crouch = 0, spread = 0, wsc = 1, facing = false;
  const bumpK = p.bump > 0 ? Math.sin((1 - p.bump / 0.25) * Math.PI) : 0;
  if (pose === 'backdown') { crouch = 0.13 + bumpK * 0.06; spread = 0.5; facing = true; tilt = bumpK * 0.1 * (p.seed % 2 < 1 ? 1 : -1); }
  else if (pose === 'pump') { crouch = 0.05; facing = true; }
  else if (pose === 'drop') { crouch = 0.16; spread = 1.1; tilt = (lat || 0.5) * 0.28; facing = true; }
  else if (pose === 'step') { crouch = 0.18; spread = 0.9; tilt = lat * 0.25; }
  else if (pose === 'spin') { const a = p.spinA || 0; wsc = 0.35 + 0.65 * Math.abs(Math.cos(a)); facing = Math.cos(a) > 0; crouch = 0.1; spread = 0.35; tilt = Math.sin(a) * 0.12; }
  else if (pose === 'hook') tilt = -0.2 * (lat >= 0 ? 1 : -1);
  else if (pose === 'float') tilt = 0.08 * (lat >= 0 ? 1 : -1);
  else if (pose === 'fade') tilt = (lat >= 0 ? -1 : 1) * 0.3;
  else if (pose === 'screen') { crouch = 0.1 + bumpK * 0.05; spread = 0.95; facing = true; tilt = bumpK * 0.08; } // setting a pick: wide and low, braced
  else if (p.bump > 0) { tilt = bumpK * 0.12; crouch = 0.05; } // the defender taking the bump
  const dm = p.dm;
  if (dm && dm.type !== 'spin') { // dribble moves: sit low and lean into the burst
    const u = Math.min(1, dm.t / dm.T);
    if (dm.type === 'hesi') { crouch = u < 0.55 ? 0.0 : 0.17; facing = false; }             // rise up as if to shoot, then go
    else if (dm.type === 'step') { crouch = u < 0.25 ? 0.14 : 0.08; spread = 0.75; }
    else {
      crouch = 0.15; spread = dm.type === 'legs' ? 1.05 : 0.7;
      tilt = dm.s * (dm.type === 'legs' ? 0.05 : 0.19) * Math.sin(Math.min(1, u * 1.4) * Math.PI / 2);
    }
  }
  if (p.fallT > 0) { // ankles broken, or dunked on (flat): he goes down, then gets up
    const f0 = p.fallT0 || 1.1, fl = p.flat;
    const k = Math.min(1, (f0 - p.fallT) * (fl ? 8 : 6)) * Math.min(1, p.fallT * (fl ? 2 : 3));
    tilt = p.fallDir * (fl ? 1.55 : 1.25) * k; crouch = (fl ? 0.08 : 0.3) * k; spread = fl ? 0.9 : 0.6;
  }
  if (!scr && p.joltT > 0) { // bodies meeting in the air: knocked sideways a moment, legs kick out
    const jk = Math.sin(clamp(1 - p.joltT / 0.4, 0, 1) * Math.PI);
    tilt += p.joltDir * 0.38 * jk; spread = Math.max(spread, 0.7 * jk);
  }
  const CP = scr && scr.pose ? CARD_POSE[scr.pose] : null; // a player card's action pose
  if (CP) { crouch = CP.crouch || 0; spread = CP.spread || 0; tilt = CP.tilt || 0; }
  // reaching for a steal: lunge to the ball's side and swipe with that hand
  const reachK = !scr && p.reachT > 0 ? Math.sin(clamp(1 - p.reachT / 0.38, 0, 1) * Math.PI) : 0;
  let rSide = 1;
  if (reachK > 0) { const rp = proj(p.reachTo.x, p.reachTo.y, 0); rSide = rp && rp[0] < x ? -1 : 1; tilt += rSide * 0.26 * reachK; crouch = Math.max(crouch, 0.13 * reachK); spread = Math.max(spread, 0.7 * reachK); }
  if (!pose && !scr) facing = facesCamera(p); // which way he's looking decides if we see his face
  if (scr) facing = true; // the uniform preview faces us
  // head turn for the 360° hair: a spin goes all the way round; otherwise he turns toward where he's looking
  const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
  let yaw = facing ? 0 : Math.PI;
  if (pose === 'spin') yaw = p.spinA || 0;
  else if (!scr) {
    const tgt = yaw + (!pose && p.yawT !== undefined ? Math.max(-0.95, Math.min(0.95, wrapA(p.yawT - yaw))) : 0);
    p.yaw = p.yaw === undefined ? tgt : p.yaw + wrapA(tgt - p.yaw) * 0.3;
    yaw = p.yaw;
  }
  const eyeX = facing ? Math.max(-0.2, Math.min(0.2, Math.sin(yaw) * 0.3)) : 0;
  const has = holder() === p, tk = scr ? 0 : tiredK(p); // tk: how tired he looks
  const armsUp = p.state === 'shoot' || p.state === 'drive' || (air && has) || pose === 'pump' || p.lobT > 0 || p.hangT > 0;
  const guarding = !has && p.team !== g.offense && g.offense >= 0 && !air && !pose && !(p.fallT > 0);
  if (guarding) { crouch = Math.max(crouch, moving ? 0.07 : 0.1); spread = Math.max(spread, 0.55); } // defensive stance
  if (moving && !pose && !dm && !(p.fallT > 0)) tilt += lat * 0.08;                    // lean into the run
  const bob = air ? 0 : moving ? Math.abs(Math.cos(ph)) * 0.14 * run : Math.sin(g.time * (2.2 + tk * 4) + p.seed) * (0.03 + tk * 0.07);
  // gassed and standing around (not with the ball, not guarding the ball): hands on his knees
  const knees = tk > 0.45 && !moving && !air && !has && !pose && !dm && !(p.fallT > 0) && !(reachK > 0) && (!guarding || g.state !== 'live' || hdist(p, g.ball) > 12);
  let B = buildOf(p);
  if (knees) { B = { ...B, tv: B.tv * 0.8, neckLen: B.neckLen * 0.4 }; crouch = Math.max(crouch, 0.2); spread = Math.max(spread, 0.45); }
  const L = B.arm[0] + B.arm[1], k = L / 2.34, w = B.w;
  const T = CP && CP.sit ? 0.32 + B.shin + B.thigh * CP.thighK : B.hip - crouch * 3.6 * B.hip / 3.35 + bob; // hip height (on the bench: knee height plus a bit)

  ctx.save();
  ctx.translate(x, y); if (tilt) ctx.rotate(tilt); ctx.scale(s * wsc, s);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const P = (u, v) => [u, -v];                                 // body units: u right, v up
  const edge = shade(skin, 0.5), ew = Math.max(0.05, 0.9 / s), detail = s > 7;
  const img = jerseyImg(col.src), grow = 0.7 / s;

  // ---- legs: thigh and calf with a knee joint; feet lift in a run cycle, tuck in the air
  const legs = [], feet = [], thighs = [], legGeo = [];
  for (const side of [-1, 1]) {
    const lp = ph + (side > 0 ? 0 : Math.PI), lift = moving ? Math.max(0, Math.sin(lp)) * run : 0;
    let fx = side * (B.hipW + 0.07 + 0.42 * spread) + (moving ? Math.cos(lp) * lat * 0.75 : 0), fv = 0.2 + lift * 0.85;
    if (air) { fx = side * (B.hipW + 0.05); fv = 0.2 + (side > 0 ? 1.15 : 0.7) * B.hip / 3.35; }
    if (CP && CP.feet) [fx, fv] = CP.feet(B, side);
    const hip = [side * B.hipW, T - 0.12];
    const r = reach(hip[0], hip[1], fx, fv, B.thigh * (CP && CP.thighK || 1), B.shin, side * (moving && !guarding ? 0.6 : 1));
    const knee = r.j, ank = r.e;
    limb(legs, P(...hip), P(...knee), ...B.q);  // thighs
    limb(legs, P(...knee), P(...ank), ...B.c);  // calves
    feet.push([ank, side]); thighs.push([hip, knee, side]);
    { const n = legs.length; legGeo.push([side, joinPaths(legs[n - 6], legs[n - 5], legs[n - 4]), joinPaths(legs[n - 3], legs[n - 2], legs[n - 1]), P(...hip), P(...knee), P(...ank)]); }
  }
  body(legs, skin, edge, ew);
  if (window.INK) for (const [side, th, ca, hp, kn, an] of legGeo) INK.leg(ctx, p.d, facing ? side : -side, th, ca, hp, kn, an, B.q[1], B.c[1], skin, col, s);
  if (detail && B.muscle) { // knee caps and calf lines
    ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 0.05;
    for (const [hip, knee, side] of thighs) {
      ctx.beginPath(); ctx.arc(knee[0], -knee[1] - 0.05, 0.16, 0.3, Math.PI - 0.3); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(knee[0] - side * 0.12, -knee[1] - 0.35); ctx.quadraticCurveTo(knee[0] - side * 0.3, -knee[1] - 0.7, knee[0] - side * 0.18, -knee[1] - 1.0); ctx.stroke();
    }
  }
  for (const [a, side] of feet) { // socks and shoes
    ctx.fillStyle = '#f4f4f4'; ctx.strokeStyle = '#222'; ctx.lineWidth = Math.max(0.05, 0.8 / s);
    ctx.beginPath(); ctx.roundRect(a[0] - 0.17, -a[1] - 0.42, 0.34, 0.36, 0.06); ctx.fill();
    ctx.beginPath(); ctx.ellipse(a[0] + side * 0.05, -a[1] + 0.02, 0.33, 0.21, 0, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = col.jersey; ctx.fillRect(a[0] - 0.2, -a[1] - 0.02, 0.4, 0.06);
  }

  // ---- shorts: each leg of the picture wraps the top half of a thigh
  for (const [hip, knee, side] of thighs) {
    const dx = knee[0] - hip[0], dy = knee[1] - hip[1], L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L * side, ny = dx / L * side;             // points to the outside of the leg
    const m = [hip[0] + dx * 0.55, hip[1] + dy * 0.55], R = B.shortsR;
    const tOut = P(side * B.shortsW, T + 0.252), tIn = P(side * -0.02, T + 0.252);
    const bOut = P(m[0] + nx * R, m[1] + ny * R), bIn = P(m[0] - nx * R, m[1] - ny * R);
    const quad = side < 0 ? [tOut, tIn, bIn, bOut] : [tIn, tOut, bOut, bIn];
    if (img) texQuad(img, side < 0 ? JR.shortL : JR.shortR, ...quad, 2, grow);
    else { ctx.fillStyle = shade(col.jersey, 0.8); ctx.beginPath(); quad.forEach((q, i) => i ? ctx.lineTo(...q) : ctx.moveTo(...q)); ctx.fill(); }
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = Math.max(0.04, 0.7 / s);
    ctx.beginPath(); quad.forEach((q, i) => i ? ctx.lineTo(...q) : ctx.moveTo(...q)); ctx.closePath(); ctx.stroke();
  }

  // hair that hangs down his back goes behind his body
  { const H0 = headOf(B, T); if (window.HAIR) HAIR.draw(ctx, p.d, 0, -H0.hv, H0.hr, 1, yaw, 'back', H0.hr * s); }
  // ---- torso: traps, lats, V-taper to the waist
  const torso = new Path2D();
  torso.moveTo(-0.32 * w, -(T + 2.682 * B.tv));
  torso.quadraticCurveTo(-0.7 * w, -(T + 2.448 * B.tv), -1.0 * w, -(T + 2.178 * B.tv));   // trap slope
  torso.quadraticCurveTo(-1.2 * w, -(T + 1.755 * B.tv), -1.06 * w, -(T + 1.395 * B.tv));  // lat
  torso.quadraticCurveTo(-0.8 * w, -(T + 0.72 * B.tv), -0.7 * w, -(T + 0.135 * B.tv));    // taper to the waist
  torso.lineTo(0.7 * w, -(T + 0.135 * B.tv));
  torso.quadraticCurveTo(0.8 * w, -(T + 0.72 * B.tv), 1.06 * w, -(T + 1.395 * B.tv));
  torso.quadraticCurveTo(1.2 * w, -(T + 1.755 * B.tv), 1.0 * w, -(T + 2.178 * B.tv));
  torso.quadraticCurveTo(0.7 * w, -(T + 2.448 * B.tv), 0.32 * w, -(T + 2.682 * B.tv));
  torso.closePath();
  const neck = []; limb(neck, P(0, T + 2.25 * B.tv), P(0, T + 2.745 * B.tv + B.neckLen), B.neck, B.neck * 0.97, B.neck * 0.88, 0.5);
  body([torso, ...neck], skin, edge, ew);
  if (window.INK) INK.torso(ctx, p.d, torso, neck[0], T, B, w, skin, s);

  // ---- jersey: the picture laid on the chest, cut to a tank top (bare shoulders and arms)
  ctx.save();
  const tank = new Path2D();
  tank.moveTo(-0.64 * w, -(T + 2.412 * B.tv)); tank.lineTo(0.64 * w, -(T + 2.412 * B.tv));
  tank.quadraticCurveTo(0.6 * w, -(T + 1.638 * B.tv), 1.04 * w, -(T + 1.44 * B.tv));       // right armhole
  tank.quadraticCurveTo(0.86 * w, -(T + 0.81 * B.tv), 0.74 * w, -(T + 0.315 * B.tv));
  tank.lineTo(0.78 * w, -(T - 0.02)); tank.lineTo(-0.78 * w, -(T - 0.02));
  tank.lineTo(-0.74 * w, -(T + 0.315 * B.tv));
  tank.quadraticCurveTo(-0.86 * w, -(T + 0.81 * B.tv), -1.04 * w, -(T + 1.44 * B.tv));
  tank.quadraticCurveTo(-0.6 * w, -(T + 1.638 * B.tv), -0.64 * w, -(T + 2.412 * B.tv));    // left armhole
  tank.closePath();
  ctx.clip(tank);
  if (img) texQuad(img, JR.top, P(-1.06 * w, T + 2.448 * B.tv), P(1.06 * w, T + 2.448 * B.tv), P(0.8 * w, T - 0.04), P(-0.8 * w, T - 0.04), 3, grow);
  else {
    ctx.fillStyle = col.jersey; ctx.fill(tank);
    ctx.fillStyle = skin; ctx.beginPath(); ctx.ellipse(0, -(T + 2.412 * B.tv), 0.36 * w, 0.42, 0, 0, 7); ctx.fill(); // neckline
    if (s > 7) {
      ctx.fillStyle = col.trim; ctx.font = 'bold 1.1px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(p.d.num, 0, -(T + 1.125 * B.tv));
    }
  }
  ctx.restore();
  ctx.strokeStyle = img ? 'rgba(0,0,0,.5)' : col.trim; ctx.lineWidth = Math.max(0.05, 0.8 / s); ctx.stroke(tank);

  // ---- arms: shoulder → elbow → fist, posed by where the hands should be
  const shoulderV = T + 1.962 * B.tv, sw0 = 1.02 * w;
  const A = CP ? { sw0, shoulderV, L, k, w, T, B } : null;
  if (CP && CP.ball) { // the card pose's ball, behind his hands
    A.ball = CP.ball(A);
    const M = ctx.getTransform(), q = M.transformPoint(new DOMPoint(A.ball[0], -A.ball[1])), sc = Math.hypot(M.a, M.b);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ballArt(q.x, q.y, 0.62 * sc, g.time * (CP.spinRate || 1.5)); ctx.restore();
  }
  if (CP && CP.props) for (const pr of CP.props(A)) { // trophies, behind his hands so he grips them
    const M = ctx.getTransform(), q = M.transformPoint(new DOMPoint(pr[0], -pr[1])), sc = Math.hypot(M.a, M.b);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); if (pr[3] === 'mvp') drawMvpTrophy(q.x, q.y, pr[2] * sc); else drawTrophy(q.x, q.y, pr[2] * sc); ctx.restore();
  }
  // where the ball is, in body units, so the dribble hand finds it whichever side it is on
  const bp = has ? (scr ? scr.ball : proj(g.ball.x, g.ball.y, g.ball.z)) : null;
  const bu = bp ? (bp[0] - x) / (s * wsc) : 1, bv = bp ? (y - bp[1]) / s + 0.42 / p.hgt : 0, bSide = bu < 0 ? -1 : 1;
  for (const side of [-1, 1]) {
    const sx = side * sw0;
    let hx, hv, bend = side;
    if (CP) { const q = CP.hand(side, A); hx = q[0]; hv = q[1]; bend = q[2]; }
    else if (knees) { const kn = thighs.find(t => t[2] === side)[1]; hx = kn[0] + side * 0.05; hv = kn[1] + 0.25 + Math.sin(g.time * 6 + p.seed) * 0.04; bend = side; }
    else if (reachK > 0 && side === rSide && !has) { hx = side * (sw0 + (0.5 + 0.9 * reachK) * k); hv = shoulderV - (0.15 + 0.35 * reachK) * L; bend = side; } // the swipe
    else if (reachK > 0 && !has) { hx = side * (sw0 + 0.6 * k); hv = shoulderV - 0.5 * L; }
    else if (pose === 'screen') { hx = side * 0.28 * w; hv = shoulderV - 0.62 * L; bend = -side; }   // hands in front, braced for contact
    else if (pose === 'hook' || pose === 'float') {
      const up = lat >= 0 ? 1 : -1;
      if (side === up) { hx = side * 0.45 * w; hv = shoulderV + 0.88 * L; } else { hx = side * (sw0 + 1.13 * k); hv = shoulderV - 0.07 * L; }
    }
    else if (pose === 'spin') { hx = side * (sw0 + 1.28 * k); hv = shoulderV - 0.26 * L; }
    else if (pose === 'backdown' && side < 0) { hx = -(sw0 + 0.98 * k); hv = shoulderV - 0.28 * L; bend = 1; }     // arm bar
    else if (armsUp) { hx = side * 0.32 * w; hv = shoulderV + 0.96 * L; }                                   // ball overhead
    else if (air) { hx = side * 0.5 * w; hv = shoulderV + 0.98 * L; }                                       // jump to block
    else if (has && side === bSide) { hx = bu; hv = bv; } // dribble hand follows the ball
    else if (has) { hx = side * (sw0 + 0.53 * k); hv = shoulderV - 0.36 * L + Math.sin(g.time * 5) * 0.05; }            // off arm guards the ball
    else if (guarding) { hx = side * (sw0 + 0.98 * k); hv = shoulderV + (side > 0 ? 0.23 : -0.22) * L + Math.sin(g.time * 4 + p.seed) * 0.12; }
    else if (moving) { // pump the arms, opposite to the legs, elbows bent
      const ap = ph + (side > 0 ? Math.PI : 0);
      hx = side * (sw0 + 0.18); hv = shoulderV - (B.muscle ? 0.43 : 0.55) * L + Math.sin(ap) * (B.muscle ? 0.6 : 0.4) * k * run;
    }
    else { hx = side * (sw0 + 0.4 * (B.muscle ? 1 : 0.4)); hv = shoulderV - 0.93 * L + Math.sin(g.time * 2.2 + p.seed) * 0.03; }  // hanging
    const r = reach(sx, shoulderV, hx, hv, B.arm[0], B.arm[1], bend);
    const arm = [];
    limb(arm, P(sx, shoulderV), P(...r.j), ...B.ua);  // upper arm
    limb(arm, P(...r.j), P(...r.e), ...B.fa);         // forearm
    arm.push(circle(P(...r.e), B.fist));              // fist
    arm.push(circle(P(side * w, T + 2.016 * B.tv), B.delt)); // shoulder
    body(arm, skin, edge, ew);
    if (window.INK) INK.arm(ctx, p.d, facing ? side : -side, joinPaths(arm[0], arm[1], arm[2]), joinPaths(arm[3], arm[4]), arm[7], P(sx, shoulderV), P(...r.j), P(...r.e), B.ua[1], B.fa[1], skin, col, s);
    if (detail && B.muscle) {
      ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 0.05;   // deltoid edge
      ctx.beginPath(); ctx.arc(side * 1.0, -(T + 2.016), 0.36, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 0.07; // shine on the shoulder
      ctx.beginPath(); ctx.arc(side * 1.0, -(T + 2.016), 0.28, Math.PI * 1.2, Math.PI * 1.6); ctx.stroke();
    }
  }

  // ---- head
  const { hv, hr, k: hk } = headOf(B, T);
  body([circle(P(0, hv), hr), circle(P(-hr * 0.98, hv - 0.03 * hk), 0.1 * hk), circle(P(hr * 0.98, hv - 0.03 * hk), 0.1 * hk)], skin, edge, ew);
  if (window.HAIR) HAIR.draw(ctx, p.d, 0, -hv, hr, 1, yaw, 'after', hr * s);
  // facing us: eyes and brows (face.js), over the hair so a fringe never hides them
  if (facing && window.FACE) FACE.draw(ctx, p.d, eyeX * hk * 0.8, -hv, hr, 1, yaw, hr * s, { blink: true, headX: 0 });
  if (facing && window.HAIR) HAIR.draw(ctx, p.d, 0, -hv, hr, 1, yaw, 'over', hr * s); // strands over the face
  if (window.INK) INK.head(ctx, p.d, hv, hr, col, facing);
  else if (!facing) { ctx.beginPath(); ctx.arc(0, -hv + 0.02, hr + 0.01, Math.PI * 0.98, Math.PI * 2.02); ctx.fill(); }
  if (tk > 0.15) drawSweat(p, hv, hr, tk, facing);
  ctx.restore();

  if (pose === 'spin' && s > 3) { // motion swoosh round his waist
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = Math.max(1.5, 0.18 * s);
    const a = p.spinA || 0;
    ctx.beginPath(); ctx.ellipse(x, y - T * s, 1.9 * s, 0.6 * s, 0, a - 1.6, a + 0.2, false); ctx.stroke();
  }
  p.labelX = x; p.labelY = y - (hv + hr + 0.18) * s; p.footY = y;
}

// Tired: sweat drops fly off his head, and (gassed) a puff of breath in front of his mouth
function drawSweat(p, hv, hr, tk, facing) {
  const n = 1 + Math.round(tk * 3);
  for (let i = 0; i < n; i++) {
    const t = (g.time * (0.9 + tk * 0.6) + i / n + p.seed) % 1, side = (i + Math.floor(p.seed)) % 2 ? 1 : -1;
    const x = side * (hr * 0.9 + t * 0.9), y = -(hv + hr * 0.35) - Math.sin(t * Math.PI) * 0.7 + t * t * 1.2;
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.fillStyle = '#bfe9ff'; ctx.strokeStyle = 'rgba(40,90,140,.8)'; ctx.lineWidth = 0.04;
    ctx.beginPath(); ctx.moveTo(x, y - 0.34); ctx.quadraticCurveTo(x + 0.2, y, x, y + 0.12); ctx.quadraticCurveTo(x - 0.2, y, x, y - 0.34); ctx.fill(); ctx.stroke();
  }
  if (tk > 0.45 && facing) { // panting
    const b = (((g.time * (1.6 + tk) + p.seed) % 1) + 1) % 1; // never negative (seed can be)
    ctx.globalAlpha = (1 - b) * 0.45; ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.ellipse(0.1, -(hv - hr * 0.75) + b * 0.4, 0.12 + b * 0.35, 0.08 + b * 0.2, 0, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBall() {
  const b = g.ball, sp = proj(b.x, b.y, b.z), sh = proj(b.x, b.y, 0);
  if (!sp || !sh) return;
  // the shadow tightens and darkens as the ball comes down to the floor
  const hgt = Math.max(0, b.z - BALL_R), sk = 1 / (1 + hgt * 0.08);
  ctx.fillStyle = `rgba(0,0,0,${(0.3 * sk).toFixed(3)})`; ctx.beginPath(); ctx.ellipse(sh[0], sh[1], 0.5 * sh[2] * (0.7 + 0.3 * sk), 0.2 * sh[2] * (0.7 + 0.3 * sk), 0, 0, 7); ctx.fill();
  const r = Math.max(2.5, 0.42 * sp[2]), q = (b.sq || 0) / 0.09;   // squash on a bounce, from the floor up
  ctx.save(); ctx.translate(sp[0], sp[1] + r); ctx.scale(1 + 0.14 * q, 1 - 0.22 * q);
  ballSprite(0, -r, r, b.R || BALL_REST);
  ctx.restore();
}

// the ball's seams on a sphere of radius 1: two great circles crossing on the z axis, and the two
// curved "ear" seams around the x axis. The ears are not flat circles: they come in closest to the
// crossing (x = 0.31) and swing out to x = 0.71 halfway round, which is what bows them like ( ).
const BALL_SEAMS = (() => {
  const N = 56, circ = fn => Array.from({ length: N + 1 }, (_, i) => fn(i / N * Math.PI * 2)), out = [];
  out.push(circ(a => [0, Math.cos(a), Math.sin(a)]), circ(a => [Math.cos(a), 0, Math.sin(a)]));
  for (const sx of [1, -1]) out.push(circ(a => { const c = 0.51 - 0.2 * Math.cos(2 * a), q = Math.sqrt(1 - c * c); return [sx * c, q * Math.sin(a), q * Math.cos(a)]; }));
  return out;
})();
const BALL_REST = mul3(rotMat(1, 0, 0, 0.55), rotMat(0, 0, 1, 0.5));
// the leather: lit from the top right, darker round the bottom left, pebbled all over (drawn once, then scaled)
const BALL_SKIN = (() => {
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d'), h = S / 2;
  c.beginPath(); c.arc(h, h, h, 0, 7); c.clip();
  const g0 = c.createRadialGradient(h * 1.35, h * 0.62, 6, h, h, h * 1.05);
  g0.addColorStop(0, '#ffab55'); g0.addColorStop(0.35, '#ff7a1c'); g0.addColorStop(0.75, '#e85a0c'); g0.addColorStop(1, '#a83806');
  c.fillStyle = g0; c.fillRect(0, 0, S, S);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2600; i++) { // pebbles: little dark and light flecks
    const x = rnd() * S, y = rnd() * S, rr = 0.8 + rnd() * 1.6;
    c.fillStyle = rnd() < 0.6 ? 'rgba(150,40,0,.28)' : 'rgba(255,190,120,.22)';
    c.beginPath(); c.arc(x, y, rr, 0, 7); c.fill();
  }
  const g1 = c.createRadialGradient(h * 1.25, h * 0.75, h * 0.55, h, h, h); // the shadow side
  g1.addColorStop(0, 'rgba(90,20,0,0)'); g1.addColorStop(0.8, 'rgba(90,20,0,.18)'); g1.addColorStop(1, 'rgba(70,14,0,.5)');
  c.fillStyle = g1; c.fillRect(0, 0, S, S);
  return cv;
})();
// a cartoon basketball like a real one: pebbled orange leather, black seams turned by R
// (court x right, z up, y away), a black outline and a glossy highlight up top
function ballSprite(x, y, r, R) {
  ctx.save(); ctx.translate(x, y);
  if (r < 3.5) { ctx.fillStyle = '#f26a1f'; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill(); }
  else ctx.drawImage(BALL_SKIN, -r, -r, r * 2, r * 2);
  ctx.strokeStyle = '#120806'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(0.6, r * 0.085);
  ctx.beginPath();
  const seamPath = () => {
  for (const seam of BALL_SEAMS) {
    let pen = false;
    for (const p of seam) {
      const wx = R[0] * p[0] + R[1] * p[1] + R[2] * p[2], wy = R[3] * p[0] + R[4] * p[1] + R[5] * p[2], wz = R[6] * p[0] + R[7] * p[1] + R[8] * p[2];
      if (wy < 0.02) { pen ? ctx.lineTo(wx * r, -wz * r) : ctx.moveTo(wx * r, -wz * r); pen = true; } else pen = false;   // only the side facing us
    }
  }
  };
  seamPath();
  if (r >= 6) { ctx.save(); ctx.clip(new Path2D(`M ${r} 0 A ${r} ${r} 0 1 0 ${-r} 0 A ${r} ${r} 0 1 0 ${r} 0 Z`)); ctx.strokeStyle = 'rgba(255,175,95,.55)'; ctx.lineWidth = r * 0.17; ctx.stroke(); ctx.restore(); }
  ctx.stroke();
  if (r >= 6) { ctx.strokeStyle = 'rgba(255,150,70,.5)'; ctx.lineWidth = r * 0.06; ctx.beginPath(); ctx.arc(0, 0, r * 0.9, 1.7, 3.6); ctx.stroke(); ctx.strokeStyle = '#120806'; } // rim light, lower left
  ctx.lineWidth = Math.max(0.9, r * 0.095); ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.stroke();
  if (r >= 5) { // the shine: two white streaks on the upper right
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = r * 0.1;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.74, -1.22, -0.5); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = r * 0.055;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.56, -1.0, -0.72); ctx.stroke();
  }
  ctx.restore();
}

function label(p, text, bg, fg) {
  if (p.labelX === undefined) return;
  ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 10, x = p.labelX, y = p.labelY - 12;
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 9, w, 17, 4); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x - 5, y + 8); ctx.lineTo(x + 5, y + 8); ctx.lineTo(x, y + 14); ctx.fill();
  ctx.fillStyle = fg; ctx.fillText(text, x, y);
}

// Your players who are off the screen get an arrow on the edge pointing at them
// (the one you control is bigger and pulses; the PASS target is yellow).
function drawOffscreen() {
  const m = 30, top = m, bot = H - 104, left = m, right = W - m, cx = W / 2, cy = H / 2 - 20, col = g.colors[0];
  for (const p of team(0)) {
    if (p.hide) continue;
    const v = view(p.x, p.y, 3);
    let dx, dy;
    if (v[2] >= NEAR) {
      const k = F / v[2], sx = W / 2 + v[0] * k, sy = CY - v[1] * k;
      if (sx > -12 && sx < W + 12 && sy > -12 && sy < bot + 40) continue; // on screen
      dx = sx - cx; dy = sy - cy;
    } else { dx = v[0]; dy = Math.max(Math.abs(v[1]), 1) + Math.abs(v[0]) * 0.2; } // behind the camera: at the bottom
    const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    let t = 1e9; // where the ray from the center leaves the box
    if (dx > 0) t = Math.min(t, (right - cx) / dx); if (dx < 0) t = Math.min(t, (left - cx) / dx);
    if (dy > 0) t = Math.min(t, (bot - cy) / dy); if (dy < 0) t = Math.min(t, (top - cy) / dy);
    const x = cx + dx * t, y = cy + dy * t, me = p === g.ctrl, pass = p === g.passTarget;
    const r = me ? 15 + Math.sin(g.time * 8) * 1.5 : 12, a = Math.atan2(dy, dx);
    ctx.save(); ctx.translate(x, y);
    ctx.save(); ctx.rotate(a); // the arrow head
    ctx.beginPath(); ctx.moveTo(r + 12, 0); ctx.lineTo(r - 2, -r * 0.75); ctx.lineTo(r - 2, r * 0.75); ctx.closePath();
    ctx.fillStyle = pass ? '#ffd866' : me ? '#ffffff' : col.jersey; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); // the disc: position (or PASS)
    ctx.fillStyle = col.jersey; ctx.fill();
    ctx.lineWidth = me ? 3 : 2; ctx.strokeStyle = pass ? '#ffd866' : me ? '#ffffff' : col.trim || '#fff'; ctx.stroke();
    { const n = parseInt((col.jersey || '#888888').slice(1, 7), 16); ctx.fillStyle = ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255 > 0.6 ? '#111' : '#fff'; } ctx.font = `bold ${me ? 12 : 10}px Arial`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.pos, 0, 1);
    if (pass || me) {
      ctx.font = 'bold 10px Arial'; const tx = pass ? 'PASS' : 'YOU', ty = dy > 0.5 ? -r - 10 : r + 11;
      const w = ctx.measureText(tx).width + 8;
      ctx.fillStyle = pass ? '#ffd866' : 'rgba(8,10,16,.85)'; ctx.fillRect(-w / 2, ty - 7, w, 14);
      ctx.fillStyle = pass ? '#111' : '#fff'; ctx.fillText(tx, 0, ty);
    }
    ctx.restore();
  }
  ctx.textBaseline = 'alphabetic';
}

/* ----- the shot-clock warning: a big timer at the top once 10 seconds are left -----
   amber from 10, red and pulsing (with tenths) from 5, when the beeps start */
function drawShotClockWarn() {
  const s = g.shotClock, h = holder();
  if (!C.rules.shotClock || g.state !== 'live' || g.offense < 0 || s > 10 || s >= g.clock || (h && h.inbounding)) return;
  const red = s <= 5, pulse = red ? 1 + Math.max(0, 1 - (Math.ceil(s) - s) * 4) * 0.12 : 1;
  const txt = red ? s.toFixed(1) : String(Math.ceil(s));
  const cx = W / 2, cy = 30, w = 96, hh = 50;
  ctx.save(); ctx.translate(cx, cy); ctx.scale(pulse, pulse);
  ctx.fillStyle = 'rgba(8,10,16,.88)'; ctx.beginPath(); ctx.roundRect(-w / 2, -hh / 2, w, hh, 10); ctx.fill();
  ctx.strokeStyle = red ? '#ff3a22' : '#ffb13d'; ctx.lineWidth = 3; ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#cfd6e0'; ctx.font = 'bold 9px Arial'; ctx.fillText('SHOT CLOCK', 0, -15);
  ctx.fillStyle = red ? '#ff3a22' : '#ffb13d'; ctx.font = 'bold 30px Consolas, monospace'; ctx.fillText(txt, 0, 7);
  ctx.restore();
}

// a small letter-grade chip: GRADE C (green going up, red going down for a moment after it moves)
function gradeChip(p, x, y) {
  const l = letterGrade(p), f = p.gradeFlash, live = f && f.t > 0;
  if (f && f.t > 0) f.t -= 1 / 60;
  ctx.save(); ctx.font = 'bold 10px Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const w = ctx.measureText('GRADE ' + l).width + 10;
  ctx.fillStyle = live ? (f.up ? 'rgba(61,240,58,.35)' : 'rgba(255,90,74,.35)') : 'rgba(8,10,16,.7)';
  ctx.beginPath(); ctx.roundRect(x, y - 7, w, 14, 7); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText('GRADE', x + 5, y);
  ctx.fillStyle = gradeColor(l); ctx.fillText(l, x + 5 + ctx.measureText('GRADE ').width, y);
  ctx.restore();
}
function drawHUD() {
  ctx.textBaseline = 'middle';
  // turbo bar
  ctx.fillStyle = 'rgba(8,10,16,.7)'; ctx.beginPath(); ctx.roundRect(16, H - 28, 150, 14, 7); ctx.fill();
  { const c = g.ctrl, tb = c ? c.tb ?? 1 : 1, out = c && c.tbOut, cap = c ? tbCap(c) : 1, tk = c ? tiredK(c) : 0;
    if (cap < 0.995) { // fatigue: the end of the bar is locked
      ctx.save(); ctx.beginPath(); ctx.roundRect(18 + 146 * cap, H - 26, 146 * (1 - cap), 10, 5); ctx.clip();
      ctx.fillStyle = '#3a1c22'; ctx.fillRect(18 + 146 * cap, H - 26, 146 * (1 - cap), 10);
      ctx.strokeStyle = 'rgba(255,90,74,.55)'; ctx.lineWidth = 2;
      for (let x = 18 + 146 * cap - 10; x < 166; x += 6) { ctx.beginPath(); ctx.moveTo(x, H - 16); ctx.lineTo(x + 10, H - 26); ctx.stroke(); }
      ctx.restore();
    }
    ctx.fillStyle = out ? '#ff5a4a' : tb < 0.3 ? '#ffb02e' : '#38d6ff'; ctx.beginPath(); ctx.roundRect(18, H - 26, Math.max(0, 146 * tb), 10, 5); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'left'; ctx.fillText('TURBO', 174, H - 21);
    if (c) { // whose bar it is: every player has his own, and his stamina sets how long it lasts
      ctx.font = 'bold 10px Arial'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.75)';
      const s = `${lastName(c.d.name).toUpperCase()}  ·  STA ${c.d.stamina ?? '-'}  ·  ENERGY ${Math.round(tbCap(c) * 100)}%${tk > 0.55 ? '  ·  GASSED' : tk > 0.15 ? '  ·  TIRED' : ''}`;
      gradeChip(c, 16, H - 54);
      ctx.strokeText(s, 18, H - 37); ctx.fillStyle = out || tk > 0.55 ? '#ff5a4a' : tk > 0.15 ? '#ffb02e' : '#cfe9ff'; ctx.fillText(s, 18, H - 37);
    } }

  watchGrades();
  drawPlayStrip();
  drawScoreboard();
  drawShotClockWarn();
  drawTiming();
  if (g.bannerT > 0 && g.banner) {
    ctx.font = 'bold 30px Arial'; ctx.textAlign = 'center';
    const w = ctx.measureText(g.banner).width + 50;
    ctx.fillStyle = 'rgba(8,10,16,.85)'; ctx.beginPath(); ctx.roundRect(W / 2 - w / 2, 70, w, 48, 10); ctx.fill();
    ctx.fillStyle = '#ffd866'; ctx.fillText(g.banner, W / 2, 95);
  }
}

function drawGame() {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#05070c'); sky.addColorStop(1, '#141a28');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  setView();
  pixBudget = 24;
  drawStands();
  drawCourt();
  drawBoards();
  drawPlayLines();
  if (g.cd) cdFloor();

  const items = [];
  sidelineItems(items);
  if (g.cd) cdItems(items);
  for (const p of g.players) { p.labelX = undefined; if (p.hide) continue; items.push({ d: view(p.x, p.y, 0)[2], f: () => drawPlayer(p) }); }
  const b = g.ball, h = holder();
  if (!b.gone) items.push({ d: h ? view(h.x, h.y, 0)[2] - 0.05 : view(b.x, b.y, 0)[2], f: drawBall });
  items.push({ d: view(0, 88.75, 0)[2], f: () => drawHoop(HOOPS[0], -1) });
  items.push({ d: view(0, 5.25, 0)[2], f: () => drawHoop(HOOPS[1], 1) });
  items.sort((a, c) => c.d - a.d);
  for (const it of items) if (it.d > NEAR) it.f();

  // markers
  if (g.ctrl) label(g.ctrl, g.ctrl.pos, g.colors[0].jersey, g.colors[0].trim);
  for (const p of g.players) if (p.switchT > 0.3 && p !== g.ctrl) label(p, 'SWITCH', 'rgba(255,85,72,.9)', '#fff');
  for (const p of g.players) if (p.flashT > 0 && p !== g.passTarget) label(p, p.flash, p.flash === 'DOUBLE' ? 'rgba(255,85,72,.95)' : 'rgba(255,170,40,.95)', '#111');
  if (g.passTarget && !g.ft && g.state !== 'tip') label(g.passTarget, 'PASS', g.passTarget === g.playHint ? '#ffd866' : 'rgba(255,255,255,.9)', '#111');
  if (g.oopCand && holder() === g.ctrl && g.oopCand.labelX !== undefined) { // the alley-oop prompt, above any other tag
    const q = g.oopCand, ly = q.labelY; q.labelY -= q === g.passTarget ? 22 : 0;
    const key = ((C.controls.oop || ['KeyO'])[0] || 'KeyO').replace('Key', '');
    label(q, `ALLEY-OOP  [${key}]`, Math.sin(g.time * 9) > 0 ? '#ff9d1a' : '#ffc04d', '#111'); q.labelY = ly;
  }
  else if (g.playHint === 'shoot' && g.ctrl && holder() === g.ctrl) label(g.ctrl, 'SHOOT', '#ffd866', '#111');
  const c = g.ctrl;
  if (c && (c.state === 'shoot' || (c.state === 'drive' && c.layMeter)) && holder() === c && c.labelX !== undefined) { // shot timing meter, filling
    const gw = c.gw ?? T.greenWindow ?? 0.07, ms = meterSpot(c);
    drawMeter(ms, clamp(c.shotT * (c.mk || 1) / (c.tApex * (1 + gw)), 0, 1), null, 0, gw);
    const tag = c.contest > 0.45 ? ['SMOTHERED', '#ff3a2a'] : c.contest > 0.3 ? ['CONTESTED', '#ff5a4a'] : c.openLook ? ['OPEN', '#52f23a'] : null;
    if (tag) {
      ctx.save(); ctx.font = 'bold 11px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.fillStyle = tag[1];
      ctx.strokeText(tag[0], ms.x, ms.y + 12); ctx.fillText(tag[0], ms.x, ms.y + 12); ctx.restore();
    }
  }
  // jump ball: the tap battle's POWER bars
  if (g.state === 'tip' && g.jb) drawTipOff(g.jb);
  // your free throw: the hint, then the meter (its speed and green box come from his FT rating)
  const F = g.ft;
  if (F && F.p.team === 0 && F.phase === 'set' && F.t > 0.4 && F.p.labelX !== undefined) {
    const M = ftMeter(F.p);
    if (F.hold != null) drawMeter(meterSpot(F.p), ftFill(F.hold, M), null, 0, M.gw);
    else label(F.p, `HOLD SHOOT  ·  FT ${F.p.d.ft}`, '#ffd866', '#111');
  }
  if (g.meter) drawMeter(g.meter.spot, g.meter.fill, g.meter.green, g.meter.t, g.meter.gw);
  if (g.cd) drawCourtDrillHud(); else drawHUD();
  drawOffscreen(); // on top of the scoreboard
  if (g.fade > 0) { ctx.fillStyle = `rgba(0,0,0,${g.fade})`; ctx.fillRect(0, 0, W, H); }
}

/* ----- the scoreboard: a broadcast-style bar along the bottom -----
   [ABR|badge  score] [ clock / period · shot clock ] [score  badge|ABR], a strip under it with
   field goals and scoring runs. Scores roll over when they change; a three throws up a
   three-finger hand and +3 bubbles, a dunk stamps SLAM! on it and shakes the board,
   and the clock goes red in the last ten seconds. */
const SB = { x: W / 2 - 260, y: H - 84, w: 520, h: 52 };
function sbState() {
  if (!g.sb) g.sb = { t: 0, shown: [g.score[0], g.score[1]], old: [0, 0], roll: [1, 1], flash: [0, 0], fx: [], shake: 0, run: { team: -1, pts: 0 } };
  return g.sb;
}
function sbScore(team, pts, dunk) { // called by scoreBasket
  const sb = sbState();
  sb.old[team] = sb.shown[team]; sb.shown[team] = g.score[team]; sb.roll[team] = 0; sb.flash[team] = 1;
  if (sb.run.team === team) sb.run.pts += pts; else sb.run = { team, pts };
  if (dunk) { sb.fx.push({ type: 'slam', team, t: 0 }); sb.shake = 0.35; }
  else if (pts === 3) sb.fx.push({ type: 'three', team, t: 0 });
  else sb.fx.push({ type: 'two', team, t: 0, pts });
}
function sbUpdate(dt) {
  const sb = sbState();
  sb.t += dt; sb.shake = Math.max(0, sb.shake - dt);
  for (let i = 0; i < 2; i++) { sb.roll[i] = Math.min(1, sb.roll[i] + dt / 0.4); sb.flash[i] = Math.max(0, sb.flash[i] - dt * 1.8); }
  for (const f of sb.fx) f.t += dt;
  sb.fx = sb.fx.filter(f => f.t < 1.8);
  if (sb.shown[0] !== g.score[0] || sb.shown[1] !== g.score[1]) { sb.shown = [g.score[0], g.score[1]]; } // set from outside (tests, etc.)
}
const ease = u => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const backOut = u => { u = clamp(u, 0, 1); const c = 1.9; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };

function sbTeam(team, x, y, w, h, sb) {
  const tm = g.teams[team], col = g.colors[team], right = team === 1;
  // the team panel in the team's color
  const lumOf = c => { const n = parseInt((c || '#888888').slice(1, 7), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255; };
  const base = lumOf(tm.primary) < 0.62 ? tm.primary : lumOf(tm.secondary) < 0.62 ? tm.secondary : hexMix(tm.primary, '#000000', 0.55); // dark enough for a white score
  const gr = ctx.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, hexMix(base, '#ffffff', 0.16)); gr.addColorStop(0.55, base); gr.addColorStop(1, hexMix(base, '#000000', 0.32));
  ctx.fillStyle = gr; ctx.fillRect(x, y, w, h);
  // the logo block at the outside end, a shade darker, with a light edge between it and the score
  const lw = 84, lx = right ? x + w - lw : x;
  const lg = ctx.createLinearGradient(0, y, 0, y + h);
  lg.addColorStop(0, hexMix(base, '#000000', 0.18)); lg.addColorStop(1, hexMix(base, '#000000', 0.5));
  ctx.fillStyle = lg; ctx.fillRect(lx, y, lw, h);
  ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(right ? lx : lx + lw - 2, y, 2, h);
  if (!drawLogo(tm, lx + lw / 2, y + h / 2, lw - 8, h - 6)) badge(tm, lx + lw / 2, y + h / 2, h - 4, false);
  const sx = right ? x + (w - lw) / 2 : x + lw + (w - lw) / 2;
  ctx.save(); ctx.beginPath(); ctx.rect(sx - 46, y + 2, 92, h - 4); ctx.clip();
  const u = ease(sb.roll[team]), bump = 1 + Math.sin(clamp(sb.roll[team], 0, 1) * Math.PI) * 0.18;
  const num = (v, dy, a) => { ctx.save(); ctx.globalAlpha = a; ctx.translate(sx, y + h / 2 + 2 + dy); ctx.scale(bump, bump);
    ctx.font = '900 38px "Arial Black", Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.strokeText(v, 0, 0); ctx.fillStyle = '#fff'; ctx.fillText(v, 0, 0); ctx.restore(); };
  if (u < 1) num(sb.old[team], -u * h, 1 - u);
  num(sb.shown[team], (1 - u) * h, 1);
  ctx.restore();
  if (sb.flash[team] > 0) { ctx.fillStyle = `rgba(255,255,255,${sb.flash[team] * 0.55})`; ctx.fillRect(x, y, w, h); }
  // possession: a little ball under the team with it
  if (g.offense === team && g.state === 'live') ballArt(sx + (right ? 40 : -40), y + h - 10, 5, 0);
}

function drawScoreboard() {
  const sb = sbState();
  const intro = backOut(sb.t / 0.7), sh = sb.shake > 0 ? (Math.random() - 0.5) * sb.shake * 22 : 0;
  ctx.save(); ctx.translate(sh, (1 - intro) * 120 + (sb.shake > 0 ? (Math.random() - 0.5) * sb.shake * 10 : 0));
  const { x, y, w, h } = SB, cw = 112, tw = (w - cw) / 2;
  ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fillRect(x + 4, y + 5, w, h + 18); // drop shadow
  sbTeam(0, x, y, tw, h, sb); sbTeam(1, x + tw + cw, y, tw, h, sb);
  // the middle: clock, period, shot clock
  const mx = x + tw, gr = ctx.createLinearGradient(0, y - 6, 0, y + h);
  gr.addColorStop(0, '#3d8dff'); gr.addColorStop(0.5, '#1866e0'); gr.addColorStop(1, '#0b3f9c');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(mx, y - 6, cw, h + 6, [6, 6, 0, 0]); ctx.fill();
  ballArt(mx + cw / 2, y + 2, 6, sb.t * 2);
  const cl = Math.max(0, g.clock), late = cl <= 10 && g.state === 'live';
  const final = cl <= 0 && g.quarter >= C.rules.quarters && g.score[0] !== g.score[1] && g.state !== 'live';
  if (final) {
    heavy('FINAL', mx + cw / 2, y + h / 2 + 1, 26, ['#ffffff', '#dfe8ff'], { maxW: cw - 14, edgeW: 3, shadow: false });
  } else {
  const clock = cl >= 60 ? `${Math.floor(cl / 60)}:${String(Math.floor(cl % 60)).padStart(2, '0')}` : cl.toFixed(1);
  ctx.save(); ctx.translate(mx + cw / 2, y + 20);
  if (late) { const k = 1 + Math.max(0, Math.sin(sb.t * 12)) * 0.08; ctx.scale(k, k); }
  ctx.font = 'bold 25px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = late ? '#ff4a3d' : '#fff'; ctx.fillText(clock, 0, 0); ctx.restore();
  const q = g.quarter, per = q > C.rules.quarters ? (q - C.rules.quarters > 1 ? (q - C.rules.quarters) + 'OT' : 'OT') : (ORD[q] || q + 'TH');
  ctx.font = 'bold 14px Arial'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
  ctx.fillText(per, mx + 14, y + 40);
  if (C.rules.shotClock) {
    const sc = Math.ceil(g.shotClock), hot = g.shotClock < 5 && g.state === 'live';
    ctx.save(); ctx.translate(mx + cw - 26, y + 40);
    if (hot) { const k = 1 + Math.abs(Math.sin(sb.t * 10)) * 0.25; ctx.scale(k, k); }
    ctx.fillStyle = hot ? '#ff4a3d' : '#ffd23c'; ctx.font = 'bold 15px Arial'; ctx.textAlign = 'center'; ctx.fillText(String(sc).padStart(2, '0'), 0, 0); ctx.restore();
  }
  }
  // the strip under it
  ctx.fillStyle = 'rgba(14,16,22,.9)'; ctx.fillRect(x, y + h, w, 18);
  ctx.font = 'bold 11px Arial'; ctx.fillStyle = '#c9d1d9'; ctx.textBaseline = 'middle';
  const fg = s => (g.fg ? `FG ${g.fg[s][0]}/${g.fg[s][1]}` : '');
  const runTxt = s => (sb.run.team === s && sb.run.pts >= 6 ? `${sb.run.pts}-0 RUN` : '');
  for (let s = 0; s < 2; s++) {
    const tx = s ? x + w - 14 : x + 14; ctx.textAlign = s ? 'right' : 'left';
    const run = runTxt(s);
    if (run) { ctx.fillStyle = Math.floor(sb.t * 4) % 2 ? '#ff8a2a' : '#ffd23c'; ctx.fillText('🔥 ' + run, tx, y + h + 9); }
    else { ctx.fillStyle = '#c9d1d9'; ctx.fillText(fg(s), tx, y + h + 9); }
  }
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'italic 900 11px Arial'; ctx.fillText('FRANCHISE HOOPIN', x + w / 2, y + h + 9);
  // the pop-ups
  for (const f of sb.fx) {
    const right = f.team === 1, sx = right ? x + tw + cw + 50 : x + tw - 50, sy = y + h / 2;
    if (f.type === 'slam') drawSlam(sx, sy, f.t, g.colors[f.team]);
    else if (f.type === 'three') drawThree(sx, sy, f.t, g.colors[f.team], right);
    else drawPlus(sx, sy, f.t, '+' + f.pts, g.colors[f.team]);
  }
  ctx.restore();
}

function drawPlus(x, y, t, txt, col, dx = 0) { // a +N bubble that pops and floats up
  const k = backOut(t / 0.3), a = clamp(1.6 - t, 0, 1);
  if (a <= 0) return;
  ctx.save(); ctx.globalAlpha = a; ctx.translate(x + dx * t, y - 40 - t * 34); ctx.scale(k, k);
  ctx.font = '900 26px "Arial Black", Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = 7; ctx.strokeStyle = '#111'; ctx.strokeText(txt, 0, 0);
  ctx.lineWidth = 3; ctx.strokeStyle = col.jersey; ctx.strokeText(txt, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillText(txt, 0, 0); ctx.restore();
}
function drawThree(x, y, t, col, right) { // three fingers up, and +3s bursting off it
  const a = clamp((1.8 - t) * 2.5, 0, 1), k = backOut(t / 0.35);
  ctx.save(); ctx.globalAlpha = a; ctx.translate(x, y - 46); ctx.rotate(Math.sin(t * 9) * 0.12 * Math.max(0, 1 - t) + (right ? 0.18 : -0.18)); ctx.scale(k, k);
  const lum = c => { const n = parseInt((c || '#888888').slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255; };
  const fill = lum(col.jersey) >= 0.38 ? col.jersey : lum(col.trim) >= 0.38 ? col.trim : hexMix(col.jersey, '#ffffff', 0.5), edge = '#111'; // a bright foam hand
  const shape = () => {
    ctx.beginPath();
    ctx.roundRect(-20, -6, 40, 34, 10);                                 // palm
    ctx.roundRect(-19, -44, 11, 44, 6); ctx.roundRect(-6, -52, 11, 52, 6); ctx.roundRect(7, -46, 11, 46, 6); // three fingers
    ctx.roundRect(14, -4, 16, 11, 5);                                   // thumb tucked over the pinky
  };
  ctx.lineJoin = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = edge; shape(); ctx.stroke();
  ctx.fillStyle = fill; shape(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(-16, -40, 3, 30); ctx.fillRect(-3, -48, 3, 36); ctx.fillRect(10, -42, 3, 30);
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-14, 10); ctx.lineTo(10, 10); ctx.stroke();
  ctx.restore();
  for (let i = 0; i < 3; i++) if (t > 0.12 + i * 0.12) drawPlus(x + (i - 1) * 46, y - 40 - (i === 1 ? 26 : 0), t - 0.12 - i * 0.12, '+3', col, (i - 1) * 50);
}
function drawSlam(x, y, t, col) { // SLAM! stamped onto the score
  const a = clamp((1.8 - t) * 2.5, 0, 1), k = t < 0.18 ? 2.4 - t / 0.18 * 1.4 : 1 + Math.sin(t * 20) * 0.03 * Math.max(0, 1 - t);
  ctx.save(); ctx.globalAlpha = a; ctx.translate(x - 8, y - 34); ctx.rotate(-0.22); ctx.scale(k, k);
  ctx.fillStyle = '#111'; ctx.beginPath(); ctx.moveTo(-50, -20); ctx.lineTo(54, -26); ctx.lineTo(50, 20); ctx.lineTo(-54, 24); ctx.closePath(); ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.font = 'italic 900 28px "Arial Black", Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 6; ctx.strokeStyle = col.jersey; ctx.strokeText('SLAM!', 0, 1); ctx.fillStyle = '#fff'; ctx.fillText('SLAM!', 0, 1);
  ctx.restore();
  if (t < 0.4) { // dust burst
    ctx.save(); ctx.globalAlpha = 1 - t / 0.4; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    for (let i = 0; i < 8; i++) { const an = i / 8 * Math.PI * 2, r0 = 30 + t * 120, r1 = r0 + 14;
      ctx.beginPath(); ctx.moveTo(x + Math.cos(an) * r0, y - 30 + Math.sin(an) * r0 * 0.6); ctx.lineTo(x + Math.cos(an) * r1, y - 30 + Math.sin(an) * r1 * 0.6); ctx.stroke(); }
    ctx.restore();
  }
}

/* ----- shot meter -----
   A tall, slightly bowed bar beside the shooter with the green window at the top.
   The white fill climbs while you hold shoot; let go with it in the green box.
   After the release it flashes green on a perfect one, and drifts up and fades. */
// beside his body, from the hips up to the head, sized to how big he is on screen
function meterSpot(p) {
  const hp = Math.max(40, p.footY - p.labelY), H = clamp(hp * 0.62, 56, 150);
  return { x: p.labelX + hp * 0.3 + 10, y: p.footY - hp * 0.28, H, w: clamp(H * 0.13, 8, 17) };
}
function meterPath(m, f0, f1, pad) { // the bar between fill fractions f0..f1 (0 = bottom)
  const { x, y, H: METER_H, w: METER_W } = m, b = METER_H * 0.08;
  const pts = [], n = 14, cx = t => x + Math.sin(t * Math.PI) * b - t * b * 0.4; // bows out, leans in at the top
  for (let i = 0; i <= n; i++) { const t = f0 + (f1 - f0) * i / n; pts.push([cx(t) + METER_W / 2 + pad, y - t * METER_H]); }
  for (let i = n; i >= 0; i--) { const t = f0 + (f1 - f0) * i / n; pts.push([cx(t) - METER_W / 2 - pad, y - t * METER_H]); }
  ctx.beginPath(); pts.forEach(([a, b], i) => i ? ctx.lineTo(a, b) : ctx.moveTo(a, b)); ctx.closePath();
}
function drawMeter(spot, fill, green, t, gwIn) {
  const gw = gwIn ?? T.greenWindow ?? 0.07, g0 = (1 - gw) / (1 + gw); // where the green box starts
  const done = green !== null && green !== undefined, k = done ? clamp(1 - (t - 0.35) / 0.45, 0, 1) : 1;
  ctx.save(); ctx.globalAlpha = k; const m = { ...spot, y: spot.y - (done ? t * 26 : 0) };
  ctx.lineJoin = 'round';
  meterPath(m, 0, 1, 1.5); ctx.fillStyle = '#050608'; ctx.fill();         // black rim
  meterPath(m, 0, 1, 0); ctx.fillStyle = '#3a3d42'; ctx.fill();           // empty bar
  if (green) { meterPath(m, 0, 1, 0); ctx.fillStyle = '#52f23a'; ctx.fill(); }
  else if (fill > 0) { meterPath(m, 0, fill, 0); ctx.fillStyle = '#f4f6f8'; ctx.fill(); }
  // the green window
  meterPath(m, g0, 1, -0.5); ctx.strokeStyle = '#2fe05a'; ctx.lineWidth = 2.2; ctx.stroke();
  if (!green) { meterPath(m, g0, 1, -1.6); ctx.fillStyle = fill >= g0 ? 'rgba(80,240,90,.85)' : 'rgba(47,224,90,.35)'; ctx.fill(); }
  ctx.restore();
}
function showTiming(p, off, green, noGreen) {
  const gw = T.greenWindow ?? 0.07, a = Math.abs(off); // the grade words stay on the standard scale
  const word = green ? 'EXCELLENT' : noGreen ? 'GOOD RELEASE' : (a < gw * 2.2 ? 'SLIGHTLY ' : a < gw * 4.5 ? '' : 'VERY ') + (off < 0 ? 'EARLY' : 'LATE');
  const gw2 = p.gw ?? T.greenWindow ?? 0.07;
  g.meter = { spot: meterSpot(p), fill: clamp(p.shotT * (p.mk || 1) / (p.tApex * (1 + gw2)), 0, 1), green, t: 0, gw: gw2 };
  g.timing = { word, green, t: 0, grade: green ? 'A+' : noGreen ? 'A' : a < gw * 2.2 ? 'B' : a < gw * 4.5 ? 'C' : 'D' };
}
function drawTiming() {
  const tm = g.timing; if (!tm) return;
  const k = clamp(Math.min(tm.t * 6, (1.6 - tm.t) * 4), 0, 1);
  ctx.save(); ctx.globalAlpha = k;
  ctx.font = 'bold 15px Arial'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  const a = 'TIMING: ', b = tm.word, c = '   QUALITY: ', d = tm.grade;
  const wa = ctx.measureText(a).width, wb = ctx.measureText(b).width, wc = ctx.measureText(c).width, wd = ctx.measureText(d).width;
  const w = wa + wb + wc + wd + 40, x = W / 2 - w / 2, y = 58;
  ctx.fillStyle = 'rgba(8,10,16,.88)'; ctx.beginPath();
  ctx.moveTo(x + 10, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - 10, y + 30); ctx.lineTo(x, y + 30); ctx.closePath(); ctx.fill();
  const col = tm.green ? '#52f23a' : /VERY/.test(b) ? '#ff4a3d' : '#ffb13d';
  let tx = x + 20;
  ctx.fillStyle = '#fff'; ctx.fillText(a, tx, y + 15); tx += wa;
  ctx.fillStyle = col; ctx.fillText(b, tx, y + 15); tx += wb;
  ctx.fillStyle = '#fff'; ctx.fillText(c, tx, y + 15); tx += wc;
  ctx.fillStyle = col; ctx.fillText(d, tx, y + 15);
  ctx.restore();
}

/* ----- play drawing ----- */
const LINE_COL = { screen: '#ffd866', cut: '#ffffff', dribble: '#ff9d3c', pass: '#7fd3ff', handoff: '#7fd3ff', shot: '#3ddc84' };
function drawPlayLines() {
  const P = g.play;
  if (!PB.showPlayLines || !P || P.team !== 0) return;
  const f = P.pl.frames[Math.max(0, P.step)];
  if (P.step < 0) { // starting spots
    for (let k = 1; k <= 5; k++) {
      const s = f.o[k]; if (!s) continue;
      const [x, y] = toCourt(P.pl, 0, P.mir, s[0], s[1]);
      poly(arc(x, y, 1.2, 0, Math.PI * 2, 14, 0.03), 'rgba(255,216,102,.35)', '#ffd866', 1.5);
    }
    return;
  }
  for (const a of f.a) {
    if (!a.p || a.p.length < 2 || !a.by) continue;
    const pts = a.p.map(q => { const [x, y] = toCourt(P.pl, 0, P.mir, q[0], q[1]); return [x, y, 0.05]; });
    ctx.setLineDash(a.t === 'pass' || a.t === 'handoff' ? [8, 7] : a.t === 'dribble' ? [3, 4] : []);
    line3(pts, LINE_COL[a.t] || '#fff', 3);
    ctx.setLineDash([]);
    const e = proj(...pts[pts.length - 1]);
    if (e) { ctx.fillStyle = LINE_COL[a.t] || '#fff'; ctx.beginPath(); ctx.arc(e[0], e[1], a.t === 'screen' ? 5 : 3.5, 0, 7); ctx.fill(); }
  }
}
function drawPlayStrip() {
  if (!LIB.length) return;
  const P = g.play;
  let left = '', right = '';
  if (P && P.team === 0) left = 'PLAY: ' + P.pl.name + (P.step < 0 ? '  ·  setting up' : '  ·  step ' + (P.step + 1) + '/' + P.pl.frames.length);
  else if (P) left = 'THEY\'RE RUNNING: ' + P.pl.name;
  if (g.offense === 1) right = 'YOUR D: ' + (g.defSet[0] ? g.defSet[0].pl.name : 'Man-to-man');
  else if (g.offense === 0) right = 'THEIR D: ' + (g.defSet[1] ? g.defSet[1].pl.name : 'Man-to-man');
  ctx.font = 'bold 12px Arial'; ctx.textBaseline = 'middle';
  const chip = (txt, x, align, col) => {
    if (!txt) return;
    if (txt.length > 58) txt = txt.slice(0, 56) + '…';
    const w = ctx.measureText(txt).width + 18, x0 = align === 'right' ? x - w : x;
    ctx.fillStyle = 'rgba(8,10,16,.78)'; ctx.beginPath(); ctx.roundRect(x0, H - 122, w, 22, 6); ctx.fill();
    ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.fillText(txt, x0 + 9, H - 111);
  };
  chip(left, 16, 'left', '#ffd866');
  chip(right, W - 16, 'right', '#c9d1d9');
  ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.font = 'bold 11px Arial';
  ctx.fillText('V: PLAYBOOK', W - 16, H - 21);
}

/* ----- playbook screen (V) ----- */
const book = { open: false, side: 'off', cat: 0, row: 0 };
function bookTabs() {
  const src = book.side === 'off' ? HALF : DEFS;
  const cats = [...new Set(src.map(p => p.cat))];
  return cats.map(c => ({ cat: c, name: CATNAME[c] || c, items: src.filter(p => p.cat === c) }));
}
function bookRows(tab) {
  const first = book.side === 'off'
    ? [{ id: 'auto', name: 'Auto — a different set each trip' }, { id: 'none', name: 'Freelance — no set plays' }]
    : [{ id: 'auto', name: 'Auto — mix man-to-man and sets' }, { id: 'man', name: 'Man-to-man' }];
  return first.concat(tab ? tab.items : []);
}
function openBook() {
  book.open = true; book.side = g.offense === 1 ? 'def' : 'off';
  const tabs = bookTabs(), cur = g.userCall[book.side];
  book.cat = 0; book.row = 0;
  tabs.forEach((t, i) => { const r = t.items.findIndex(p => p.id === cur); if (r >= 0) { book.cat = i; book.row = r + 2; } });
  if (cur === 'none' || cur === 'man') book.row = 1;
}
function updateBook() {
  const tabs = bookTabs(), tab = tabs[book.cat], rows = bookRows(tab);
  if (hit('playbook') || pressed.Escape) { book.open = false; return; }
  if (hit('pass')) { book.side = book.side === 'off' ? 'def' : 'off'; book.cat = 0; book.row = 0; SFX.menu(); return; }
  if (hit('up')) { book.row = (book.row - 1 + rows.length) % rows.length; SFX.menu(); }
  if (hit('down')) { book.row = (book.row + 1) % rows.length; SFX.menu(); }
  const d = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  if (d && tabs.length) { book.cat = (book.cat + d + tabs.length) % tabs.length; book.row = Math.min(book.row, 1); SFX.menu(); }
  if (pressed.Enter || pressed.Space || pressed.KeyX) {
    const r = rows[book.row]; if (!r) return;
    g.userCall[book.side] = r.id;
    if (book.side === 'off') {
      setBanner(r.id === 'auto' ? 'AUTO PLAYS' : r.id === 'none' ? 'FREELANCE' : r.name.toUpperCase(), 1.4);
      if (g.offense === 0) { if (g.play && g.play.team === 0) endPlay(); g.playsThisPoss = 0; } // run it now
    } else {
      setBanner(r.id === 'auto' ? 'AUTO DEFENSE' : r.id === 'man' ? 'MAN-TO-MAN' : r.name.toUpperCase(), 1.4);
      if (g.offense === 1) chooseDefense(0); // switch now
    }
    SFX.whistle(); book.open = false;
  }
}
function drawBook() {
  const tabs = bookTabs(), tab = tabs[book.cat], rows = bookRows(tab);
  ctx.fillStyle = 'rgba(5,7,12,.86)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ff8a2a'; ctx.font = 'italic 900 34px Arial';
  ctx.fillText(book.side === 'off' ? 'OFFENSE PLAYBOOK' : 'DEFENSE PLAYBOOK', W / 2, 44);
  ctx.fillStyle = '#9aa4b2'; ctx.font = '13px Arial';
  ctx.fillText((book.side === 'off' ? HALF.length + ' half-court sets' : DEFS.length + ' defensive sets') +
    '  ·  K: switch to ' + (book.side === 'off' ? 'defense' : 'offense'), W / 2, 74);
  ctx.font = 'bold 18px Arial'; ctx.fillStyle = '#fff';
  ctx.fillText(tab ? '◀  ' + tab.name + '  (' + (book.cat + 1) + '/' + tabs.length + ')  ▶' : 'No plays loaded', W / 2, 108);
  const per = 13, start = clamp(book.row - 6, 0, Math.max(0, rows.length - per));
  const cur = g.userCall[book.side];
  for (let i = 0; i < per && start + i < rows.length; i++) {
    const r = rows[start + i], y = 142 + i * 25, sel = start + i === book.row;
    if (sel) { ctx.fillStyle = 'rgba(255,138,42,.25)'; ctx.beginPath(); ctx.roundRect(W / 2 - 300, y - 11, 600, 22, 6); ctx.fill(); }
    ctx.textAlign = 'left'; ctx.font = (sel ? 'bold ' : '') + '15px Arial';
    ctx.fillStyle = r.id === cur ? '#ffd866' : sel ? '#fff' : '#c9d1d9';
    ctx.fillText((r.id === cur ? '✓ ' : '   ') + r.name, W / 2 - 284, y);
    if (r.frames) { ctx.textAlign = 'right'; ctx.fillStyle = '#7d8794'; ctx.font = '12px Arial'; ctx.fillText(r.frames.length + ' steps', W / 2 + 290, y); }
  }
  ctx.textAlign = 'center'; ctx.fillStyle = '#aab3bf'; ctx.font = '13px Arial';
  ctx.fillText('↑↓ choose   ←→ category   Enter call it   Tab close', W / 2, H - 22);
}

/* ================= 7c. PRESENTATION =================
   The arcade front end and the cut scenes, all drawn in code:
     title loop (attract: superstar, logo, PRESS START) → TEAM SELECT (2 conferences,
     roster strip, countdown) → GAME SETUP (jerseys, court, length, difficulty) →
     NOW LOADING → TONIGHT'S MATCH-UP → STARTING LINEUPS → tip-off;
     TONIGHT'S STATS board between quarters and at the final buzzer. */
const PR = { t: 0, star: null, side: 0, cur: [0, 1], kitStep: false, jer: [0, 0], limit: 20, loadT: 0, introT: 0 };
const confirmKey = () => pressed.Enter || pressed.Space || pressed.KeyX;
const backKey = () => pressed.Escape || pressed.Backspace;
const SELECT_SECS = 20;
const ORD = ['', '1ST', '2ND', '3RD', '4TH'];
const periodName = q => (q > C.rules.quarters ? (q - C.rules.quarters > 1 ? `${q - C.rules.quarters}OT` : 'OVERTIME') : `${ORD[q] || q + 'TH'} QUARTER`);
const pad2 = n => String(n).padStart(2, '0');

function hexMix(a, b, k) { // blend two #rrggbb colors
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const A = p(a.length === 4 ? '#' + [...a.slice(1)].map(c => c + c).join('') : a), B = p(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, '0')).join('');
}
const fireOf = c => [hexMix(c, '#ffffff', 0.55), hexMix(c, '#ffffff', 0.15), hexMix(c, '#000000', 0.35)];
const FIRE = ['#fff4a0', '#ffc21a', '#ff7a00', '#d63a00'];

// big heavy italic lettering with a black edge and a drop shadow
function heavy(text, x, y, size, cols, opt = {}) {
  ctx.save();
  ctx.font = `italic 900 ${size}px "Arial Black", Arial`; ctx.textAlign = opt.align || 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width;
  if (opt.maxW && w > opt.maxW) { ctx.translate(x, y); ctx.scale(opt.maxW / w, 1); ctx.translate(-x, -y); }
  ctx.lineJoin = 'round';
  if (opt.shadow !== false) { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillText(text, x + size * 0.06, y + size * 0.08); }
  ctx.lineWidth = opt.edgeW || size * 0.16; ctx.strokeStyle = opt.edge || '#000'; ctx.strokeText(text, x, y);
  const gr = ctx.createLinearGradient(0, y - size / 2, 0, y + size / 2);
  cols.forEach((c, i) => gr.addColorStop(cols.length > 1 ? i / (cols.length - 1) : 0, c));
  ctx.fillStyle = gr; ctx.fillText(text, x, y);
  ctx.restore();
}

// Team logos from "Team logos.psd": sprites/logos/<abbr>.png
const LOGOS = {};
function logoImg(t) {
  const k = (t.abbr || '').toLowerCase();
  if (!(k in LOGOS)) { const im = new Image(); im.onerror = () => { im.bad = true; }; im.src = 'sprites/logos/' + k + '.png'; LOGOS[k] = im; }
  const im = LOGOS[k]; return im.complete && !im.bad && im.naturalWidth ? im : null;
}
// draw a team's logo to fit a w × h box centered on x, y; false if it isn't loaded
function drawLogo(t, x, y, w, h) {
  const im = logoImg(t); if (!im) return false;
  const k = Math.min(w / im.naturalWidth, h / im.naturalHeight), dw = im.naturalWidth * k, dh = im.naturalHeight * k;
  ctx.drawImage(im, x - dw / 2, y - dh / 2, dw, dh); return true;
}
for (const t of C.teams) logoImg(t); // start loading them all

// team badge: the team's logo (on a dark plate), or a ball in team colors with the short name until it loads
function badge(t, x, y, s, plate = true) {
  if (logoImg(t)) {
    ctx.save();
    if (plate) {
      const pg = ctx.createLinearGradient(0, y - s / 2, 0, y + s / 2); pg.addColorStop(0, '#2c3442'); pg.addColorStop(1, '#141820');
      ctx.fillStyle = pg; ctx.beginPath(); ctx.roundRect(x - s / 2, y - s / 2, s, s, s * 0.08); ctx.fill();
      ctx.strokeStyle = t.primary; ctx.lineWidth = Math.max(1.5, s * 0.04); ctx.stroke();
    }
    drawLogo(t, x, y, s * (plate ? 0.9 : 1), s * (plate ? 0.9 : 1));
    ctx.restore(); return;
  }
  ctx.save();
  if (plate) { ctx.fillStyle = '#efece3'; ctx.beginPath(); ctx.roundRect(x - s / 2, y - s / 2, s, s, s * 0.08); ctx.fill(); }
  ctx.fillStyle = t.secondary; ctx.beginPath(); ctx.arc(x, y, s * 0.4, 0, 7); ctx.fill();
  ctx.fillStyle = t.primary; ctx.beginPath(); ctx.arc(x, y, s * 0.345, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = Math.max(1, s * 0.022);
  ctx.beginPath(); ctx.moveTo(x - s * 0.345, y); ctx.lineTo(x + s * 0.345, y); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(x, y, s * 0.15, s * 0.345, 0, 0, 7); ctx.stroke();
  const g2 = ctx.createRadialGradient(x - s * 0.12, y - s * 0.14, 1, x, y, s * 0.4);
  g2.addColorStop(0, 'rgba(255,255,255,.35)'); g2.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(x, y, s * 0.345, 0, 7); ctx.fill();
  heavy(t.abbr, x, y + s * 0.02, s * 0.27, ['#ffffff', '#e6e6e6'], { maxW: s * 0.8, edge: hexMix(t.primary, '#000000', 0.6), edgeW: s * 0.05, shadow: false });
  ctx.restore();
}

// a head-and-shoulders card for a player, in his team's jersey
function portrait(pd, col, x, y, w, h, an) {
  ctx.save();
  if (!(an && an.bare)) {
    const CC = cardColors(col), bg = ctx.createLinearGradient(x, y, x + w * 0.6, y + h); bg.addColorStop(0, CC.lite); bg.addColorStop(0.6, CC.base); bg.addColorStop(1, CC.dark);
    ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
    ctx.save(); ctx.globalAlpha = 0.2; ctx.fillStyle = dotPattern(); ctx.fillRect(x, y, w, h); ctx.restore();
  }
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  const cx = x + w / 2, skin = pd.skin || '#8d5a3b', dark = shade(skin, 0.72), lanky = pd.build === 'lanky';
  let hs = 0; for (const ch of pd.name || '') hs = (hs * 31 + ch.charCodeAt(0)) % 997;
  const hw = Math.min(w * (lanky ? 0.17 : 0.2), h * (lanky ? 0.15 : 0.175)), hh = hw * 1.25;
  let hy = y + h * 0.45, yaw = 0, tilt = 0, chest = 0;
  if (an) { // idle: every player on his own rhythm
    const t = an.t, ph = hs * 0.37, br = Math.sin(t * 2.3 + ph);
    chest = br * h * 0.012;
    hy += Math.sin(t * 2.3 + ph - 0.7) * h * 0.016;
    const look = Math.sin(t * 0.47 + ph * 1.3) + 0.35 * Math.sin(t * 1.13 + ph);
    yaw = 0.42 * Math.max(-1, Math.min(1, look * 1.7)); // turn, hold, turn back
    tilt = Math.sin(t * 0.8 + ph * 0.5) * 0.055 - yaw * 0.05;
  }
  ctx.save(); ctx.translate(0, -chest);
  // shoulders, neck
  ctx.fillStyle = skin; ctx.beginPath(); ctx.ellipse(cx, y + h * 1.04, w * (lanky ? 0.5 : 0.62), h * 0.38, 0, 0, 7); ctx.fill();
  ctx.fillStyle = dark; ctx.fillRect(cx - hw * 0.62, hy + hh * 0.5, hw * 1.24, h * 0.2);
  ctx.fillStyle = skin; ctx.fillRect(cx - hw * 0.55, hy + hh * 0.5, hw * 1.1, h * 0.2);
  if (window.INK) INK.portrait(ctx, pd, cx, hy, hw, hh, col, hy + hh * 0.72, hw * 1.1, h * 0.2, 'neck');
  // tank top
  const jc = col.jersey || '#c33', tc = col.trim || '#fff';
  ctx.fillStyle = jc; ctx.beginPath();
  ctx.moveTo(cx - w * 0.3, y + h); ctx.lineTo(cx - w * 0.22, y + h * 0.72); ctx.lineTo(cx - hw * 0.5, y + h * 0.74);
  ctx.quadraticCurveTo(cx, y + h * 0.9, cx + hw * 0.5, y + h * 0.74); ctx.lineTo(cx + w * 0.22, y + h * 0.72); ctx.lineTo(cx + w * 0.3, y + h); ctx.fill();
  ctx.strokeStyle = tc; ctx.lineWidth = Math.max(1.5, w * 0.03);
  ctx.beginPath(); ctx.moveTo(cx - hw * 0.5, y + h * 0.745); ctx.quadraticCurveTo(cx, y + h * 0.9, cx + hw * 0.5, y + h * 0.745); ctx.stroke();
  ctx.fillStyle = tc; ctx.font = `bold ${Math.round(h * 0.13)}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(pd.num ?? '', cx, y + h * 0.95);
  ctx.restore();
  if (tilt) { ctx.translate(cx, hy + hh); ctx.rotate(tilt); ctx.translate(-cx, -(hy + hh)); }
  // head (and any hair hanging behind it); when he looks around, the ears slide the other way
  const ex = -yaw * hw * 0.3;
  if (window.HAIR) HAIR.draw(ctx, pd, cx, hy, hw, hh / hw, yaw, 'back', hw);
  ctx.fillStyle = dark; ctx.beginPath(); ctx.ellipse(cx - hw * 0.98 + ex, hy + hh * 0.05, hw * 0.16, hh * 0.22, 0, 0, 7); ctx.ellipse(cx + hw * 0.98 + ex, hy + hh * 0.05, hw * 0.16, hh * 0.22, 0, 0, 7); ctx.fill();
  ctx.fillStyle = skin; ctx.beginPath(); ctx.ellipse(cx, hy, hw, hh, 0, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.beginPath(); ctx.ellipse(cx + hw * 0.35 - yaw * hw * 0.4, hy + hh * 0.1, hw * 0.55, hh * 0.85, 0, 0, 7); ctx.fill();
  // hair (hair.js)
  if (window.HAIR) HAIR.draw(ctx, pd, cx, hy, hw, hh / hw, yaw, 'after', hw);
  if (window.INK) INK.portrait(ctx, pd, cx, hy, hw, hh, { jersey: jc, trim: tc }, 0, 0, 0, 'head');
  // face: eyes, brows, nose and mouth (face.js)
  if (window.FACE) FACE.draw(ctx, pd, cx, hy - hh * 0.04, hw, hh / hw, yaw, hw, { headX: cx, headY: hy, blink: !!an });
  if (window.HAIR) HAIR.draw(ctx, pd, cx, hy, hw, hh / hw, yaw, 'over', hw);
  ctx.restore();
}

/* Player cards: a position tab, a little info line, his head in a ring (alive: breathing, looking around,
   blinking), his name and a star rating. Cards slide in one after another when the five changes. */
const POS_NAME = ['POINT GUARD', 'SHOOTING GUARD', 'SMALL FORWARD', 'POWER FORWARD', 'CENTER'];
const starsOf = ovr => clamp(Math.round((ovr - 4.6) / 0.8 * 2) / 2, 0.5, 5);
function starShape(x, y, r) {
  ctx.beginPath();
  for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath();
}
function drawStars(n, cx, y, r) {
  const gap = r * 2.15, x0 = cx - gap * 2;
  for (let k = 0; k < 5; k++) {
    const x = x0 + k * gap, fill = clamp(n - k, 0, 1);
    starShape(x, y, r); ctx.fillStyle = '#3a4656'; ctx.fill();
    if (fill > 0) { ctx.save(); starShape(x, y, r); ctx.clip(); ctx.fillStyle = '#ffd23a'; ctx.fillRect(x - r, y - r, r * 2 * fill, r * 2); ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x - r, y - r, r * 2 * fill, r * 0.8); ctx.restore(); }
    starShape(x, y, r); ctx.strokeStyle = '#1a2230'; ctx.lineWidth = Math.max(0.8, r * 0.16); ctx.stroke();
  }
}
function fitText(text, x, y, maxW) {
  const tw = ctx.measureText(text).width;
  if (tw <= maxW) { ctx.fillText(text, x, y); return; }
  ctx.save(); ctx.translate(x, y); ctx.scale(maxW / tw, 1); ctx.fillText(text, 0, 0); ctx.restore();
}
function cardIntro(key) { // seconds since this set of cards first showed
  const now = performance.now() / 1000;
  if (PR.cardKey !== key) { PR.cardKey = key; PR.cardAt = now; }
  return now - PR.cardAt;
}
function playerCard(pd, col, i, x, y, w, h, since = 9) {
  const u = clamp((since - i * 0.07) / 0.38, 0, 1); if (u <= 0) return;
  const e = 1 - Math.pow(1 - u, 3), t = performance.now() / 1000, CC = cardColors(col), ovr = RATINGS.ovr(pd, i);
  ctx.save(); ctx.globalAlpha = u; ctx.translate((1 - e) * 70, 0);
  const cut = Math.max(6, w * 0.1);
  const body = () => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x + cut, y + h); ctx.lineTo(x, y + h - cut); ctx.closePath(); };
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(x + 3, y + 3, w, h);
  const bg = ctx.createLinearGradient(x, y, x, y + h); bg.addColorStop(0, '#e4eef8'); bg.addColorStop(1, '#b9cfe4');
  body(); ctx.fillStyle = bg; ctx.fill();
  // the clipped corner gets hazard stripes
  ctx.save(); body(); ctx.clip(); ctx.strokeStyle = '#1a2230'; ctx.lineWidth = 1.6;
  for (let k = 0; k < 3; k++) { const o = cut + 4 + k * 4; ctx.beginPath(); ctx.moveTo(x, y + h - o); ctx.lineTo(x + o, y + h); ctx.stroke(); }
  ctx.restore();
  body(); ctx.strokeStyle = '#13243a'; ctx.lineWidth = 2; ctx.stroke();
  // position tab
  const th = clamp(Math.round(h * 0.15), 11, 18), tg = ctx.createLinearGradient(x, y, x, y + th);
  tg.addColorStop(0, hexMix(CC.base, '#ffffff', 0.25)); tg.addColorStop(1, CC.base);
  ctx.fillStyle = tg; ctx.fillRect(x + 1, y + 1, w - 2, th);
  ctx.fillStyle = CC.accent; ctx.fillRect(x + 1, y + th, w - 2, 1.5);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = hexLum(CC.base) > 0.6 ? '#10202c' : '#fff';
  ctx.font = `italic 900 ${Math.round(th * 0.62)}px "Arial Black", Arial`; fitText(POS_NAME[i] || POS[i], x + w / 2, y + th / 2 + 1, w - 8);
  // his head in a ring
  const iy = y + th + h * 0.08, fs = Math.max(8, Math.round(h * 0.085));
  const nameH = Math.max(9, h * 0.11), starR = Math.max(3.2, h * 0.045), bottom = y + h - starR * 2 - nameH - 5;
  const top = y + th + 3, r = Math.min(w * 0.34, (bottom - top) / 2), cx = x + w / 2, cy = top + (bottom - top) / 2;
  ctx.fillStyle = '#13243a'; ctx.beginPath(); ctx.arc(cx, cy, r + 2.5, 0, 7); ctx.fill();
  const rg = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.4, r * 0.1, cx, cy, r);
  rg.addColorStop(0, '#5fb0ff'); rg.addColorStop(0.7, '#1f6fd6'); rg.addColorStop(1, '#0d3f8a');
  ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.clip();
  portrait(pd, col, cx - r * 1.5, cy - r * 1.42, r * 3, r * 2.9, { t, bare: true });
  const gl = ctx.createLinearGradient(cx, cy - r, cx, cy); gl.addColorStop(0, 'rgba(255,255,255,.22)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gl; ctx.fillRect(cx - r, cy - r, r * 2, r);
  ctx.restore();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.5, r * 0.07); ctx.beginPath(); ctx.arc(cx, cy, r + 0.5, 0, 7); ctx.stroke();
  // number and OVR in the top corners
  ctx.font = `bold ${fs}px Arial`; ctx.fillStyle = '#5a6b80'; ctx.textAlign = 'left'; ctx.fillText('#' + (pd.num ?? ''), x + 4, iy);
  const ot = ovr.toFixed(1); ctx.font = `900 ${fs}px Arial`; const ow = ctx.measureText(ot).width + 7;
  ctx.fillStyle = '#13243a'; ctx.beginPath(); ctx.roundRect(x + w - 4 - ow - 1, iy - fs * 0.62 - 1, ow + 2, fs * 1.24 + 2, fs * 0.6); ctx.fill();
  ctx.fillStyle = rateCol(ovr); ctx.beginPath(); ctx.roundRect(x + w - 4 - ow, iy - fs * 0.62, ow, fs * 1.24, fs * 0.6); ctx.fill();
  ctx.fillStyle = '#10202c'; ctx.textAlign = 'center'; ctx.fillText(ot, x + w - 4 - ow / 2, iy + 0.5);
  // name, stars
  const ny = bottom + nameH * 0.62;
  ctx.fillStyle = '#10202c'; ctx.textAlign = 'center'; ctx.font = `italic 900 ${Math.round(nameH)}px "Arial Black", Arial`;
  fitText(lastName(pd.name).toUpperCase(), cx, ny, w - 10);
  drawStars(starsOf(ovr), cx, y + h - starR - 4, starR);
  ctx.restore();
}
function nameBar(text, x, y, w, h) {
  ctx.fillStyle = '#0c0c10'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.round(h * 0.72)}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const s = String(text).toUpperCase(), tw = ctx.measureText(s).width;
  ctx.save(); ctx.translate(x + w / 2, y + h / 2 + 1); if (tw > w - 4) ctx.scale((w - 4) / tw, 1); ctx.fillText(s, 0, 0); ctx.restore();
}
const lastName = n => String(n).split(' ').slice(-1)[0];
// ----- first names. A player's name is kept as "K. Rourke" (that's how the league knows him); his first name is
// worked out from it, always the same one: it starts with his initial, and leans toward where his surname is from
const FIRST_NAMES = {
  us: 'Andre Amari Aaron Avery Alonzo Brandon Bryce Bradley Brock Bennett Byron Cam Caleb Corey Cedric Cade Deandre Darius Damon Devin Dante Desmond Dwayne Demarcus Elijah Eli Evan Ellis Eddie Emmitt Frankie Fletcher Floyd Freddie Forrest Grant Gavin Garrett Gerald Grayson Harrison Hunter Hayden Harold Isaiah Ike Isaac Jalen Jaylen Jamal Jerome Justin Jordan Javon Jaxon Kendrick Keon Kyle Kenny Khalil Keyshawn Lamar Lonnie Landon Logan Lance Malik Marcus Myles Mason Marquise Micah Nate Nolan Noah Nehemiah Omar Otis Orlando Owen Patrick Preston Payton Pierce Quentin Quincy Quinn Rashad Reggie Ricky Ronnie Russell Shawn Stephon Sterling Scottie Simeon Tyrese Trey Terrance Travis Tobias Tre Ulysses Vince Vernon Von Wesley Walker Willie Wade Warren Wendell Xavier Yusuf Yancy Zach Zeke Zane Zaire',
  af: 'Ayo Adewale Akin Babajide Bolaji Bongani Chidi Chinedu Chuka Dayo Dumisani Emeka Ebuka Femi Folarin Gbenga Godwin Ikenna Jide Jabari Kwame Kofi Kwabena Lamine Mamadou Moussa Musa Nnamdi Obinna Olu Ousmane Pape Precious Rotimi Seun Sekou Tunde Tobi Uche Udoka Victor Wale Yaw Yaya Zola',
  la: 'Alejandro Andres Bruno Carlos Cristian Diego Dario Emilio Esteban Facundo Felipe Gabriel Gustavo Hector Hugo Ignacio Javier Joaquin Julio Luis Lorenzo Mateo Manuel Nicolas Nestor Omar Oscar Pablo Rafael Rodrigo Santiago Sergio Tomas Victor Vicente Wilmer Xavi Yago Zacarias',
  eu: 'Aleksander Anze Bojan Boris Dragan Dario Emil Erik Filip Franz Goran Gerrit Henrik Ivo Jonas Jakob Lars Lukas Marko Mikkel Nikola Niels Ole Pieter Rasmus Stefan Sven Tomas Theo Vasilije Willem Zoran',
  fr: 'Antoine Bastien Cedric Damien Etienne Florent Guillaume Gaston Henri Jules Killian Luc Mathis Nicolas Olivier Pierre Remi Sebastien Theo Victor Yannick Zacharie',
  jp: 'Akira Daiki Hiro Haruto Kenji Kai Ren Sota Takumi Yuki Gen',
  ar: 'Amir Bilal Fares Ghassan Hadi Jad Karim Nabil Omar Rami Samir Tarek Wael Yazan Ziad',
};
const SURNAME_FROM = {
  af: 'Osei Umeh Boateng Yeboah Oyelowo Okoro Mbeki Iwu Nwankwo Bankole Ekwueme Sowande Ndiaye Oduya Iheme Abara Kamara Mensah Achebe Eze Mwangi Asante Fofana Idowu Nwosu',
  la: 'Ortega Ibarra Calderon Valdez Cisneros Sandoval Delgado Jaramillo Quintero Zamora Castellano Navarro Ramos Salazar Villanueva Cuevas',
  eu: 'Kowalczyk Zeller Achterberg Rasmussen Varga Lindqvist Strand Jovic Kessler Voss Osterman',
  fr: 'Duchene Moreau Thibodeaux Thibault Delacroix Fontaine',
  jp: 'Nakamura Ueda Tran', ar: 'Haddad',
};
const FIRST_BY = {}; for (const k in FIRST_NAMES) FIRST_BY[k] = FIRST_NAMES[k].split(' ');
const ORIGIN_OF = {}; for (const k in SURNAME_FROM) for (const n of SURNAME_FROM[k].split(' ')) ORIGIN_OF[n] = k;
const FIRST_CACHE = {};
function firstName(pd) {
  if (!pd) return '';
  if (pd.first) return pd.first;
  const n = String(pd.name), hit = FIRST_CACHE[n]; if (hit != null) return hit;
  const m = /^([A-Z])\. (.+)$/.exec(n); if (!m) return (FIRST_CACHE[n] = '');
  let h = 7; for (const c of n) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const real = f => window.NAMES && NAMES.isReal(f, m[2]);
  const from = ORIGIN_OF[m[2]], pick = L => { const ok = L.filter(f => f[0] === m[1]); for (let k = 0; k < ok.length; k++) { const f = ok[((h >>> 3) + k) % ok.length]; if (!real(f)) return f; } return null; };
  // most players named like that are given a name from there too; some grew up with an American one
  const big = window.NAMES ? NAMES.first : FIRST_BY.us;
  const out = (from && h % 4 !== 0 && pick(FIRST_BY[from])) || pick(h % 3 ? big : FIRST_BY.us) || pick(big) || m[1] + '.';
  return (FIRST_CACHE[n] = out);
}
const fullName = pd => (pd ? (firstName(pd) && !firstName(pd).endsWith('.') ? firstName(pd) + ' ' + lastName(pd.name) : String(pd.name)) : '');

function ballArt(x, y, r, spin = 0) { // the flat game ball, turning about a tilted axis as spin grows
  ballSprite(x, y, r, mul3(rotMat(0.42, 0.0, 0.91, spin), BALL_REST));
}
/* Chunky red block letters with a deep purple extrusion, set on rising arcs, and a ball on fire. */
function blockWord(word, x0, x1, base, arc, s0, s1, tilt) {
  // lay the letters out along [x0, x1]; base(u) is the baseline, sizes run s0 -> s1
  const n = word.length, sizes = [...word].map((_, i) => s0 + (s1 - s0) * (n > 1 ? i / (n - 1) : 0));
  ctx.font = '900 100px "Arial Black", Impact, Arial';
  const ws = [...word].map((ch, i) => ctx.measureText(ch).width * sizes[i] / 100 * 0.7);
  const tot = ws.reduce((a, b) => a + b, 0), gap = (x1 - x0 - tot) / Math.max(1, n - 1);
  const L = []; let cx = x0;
  for (let i = 0; i < n; i++) {
    const u = (cx + ws[i] / 2 - x0) / (x1 - x0), px = cx + ws[i] / 2, py = base + arc * Math.sin(Math.PI * u) * -1;
    const du = 0.01, slope = (arc * -Math.sin(Math.PI * (u + du)) + arc * Math.sin(Math.PI * u)) / (du * (x1 - x0));
    L.push({ ch: word[i], px, py, sz: sizes[i], rot: Math.atan(slope) * 0.8 + tilt });
    cx += ws[i] + gap;
  }
  return L;
}
function drawBlockLetters(L, depth) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
  const put = (l, ox, oy) => { ctx.save(); ctx.translate(l.px + ox, l.py + oy); ctx.rotate(l.rot); ctx.scale(0.7, 1); ctx.font = '900 ' + l.sz + 'px "Arial Black", Impact, Arial'; };
  // the extrusion, back to front, down and to the right
  for (let d = depth; d >= 1; d--) {
    const k = d / depth, c = 'rgb(' + Math.round(70 - 40 * k) + ',' + Math.round(16 - 10 * k) + ',' + Math.round(120 - 60 * k) + ')';
    for (const l of L) { put(l, d * 0.4, d * 0.95); ctx.fillStyle = c; ctx.fillText(l.ch, 0, 0); if (d === depth) { ctx.strokeStyle = '#12021e'; ctx.lineWidth = 6; ctx.strokeText(l.ch, 0, 0); ctx.fillText(l.ch, 0, 0); } ctx.restore(); }
  }
  for (const l of L) { // the red face
    put(l, 0, 0);
    const g = ctx.createLinearGradient(0, -l.sz * 0.75, 0, 0); g.addColorStop(0, '#ff5a3a'); g.addColorStop(0.45, '#e8141c'); g.addColorStop(1, '#a8060e');
    ctx.strokeStyle = '#3a0010'; ctx.lineWidth = 3; ctx.strokeText(l.ch, 0, 0);
    ctx.fillStyle = g; ctx.fillText(l.ch, 0, 0);
    ctx.save(); ctx.beginPath(); ctx.rect(-l.sz, -l.sz, l.sz * 2, l.sz * 0.42); ctx.clip(); ctx.fillStyle = 'rgba(255,190,150,.35)'; ctx.fillText(l.ch, 0, 0); ctx.restore();
    ctx.restore();
  }
}
function fireBall(x, y, r, t) { // flames licking up and back off the ball
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 9; i++) {
    const a = -1.0 - 0.5 + i * 0.14 + Math.sin(t * 7 + i * 1.7) * 0.08, len = r * (1.3 + 0.5 * Math.sin(t * 9 + i * 2.3) + (i % 3) * 0.25);
    const bx = x + Math.cos(a - 1.4) * r * 0.6, by = y + Math.sin(a - 1.4) * r * 0.6;
    const tx = x + Math.cos(a) * len * 1.3, ty = y + Math.sin(a) * len * 1.3;
    const g = ctx.createRadialGradient(x, y, r * 0.4, x, y, len * 1.3); g.addColorStop(0, 'rgba(255,255,200,.95)'); g.addColorStop(0.45, 'rgba(255,190,40,.8)'); g.addColorStop(1, 'rgba(255,60,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(x + Math.cos(a - 0.5) * len, y + Math.sin(a - 0.5) * len, tx, ty);
    ctx.quadraticCurveTo(x + Math.cos(a + 0.5) * len, y + Math.sin(a + 0.5) * len, x + Math.cos(a + 1.4) * r * 0.6, y + Math.sin(a + 1.4) * r * 0.6); ctx.fill();
  }
  ctx.restore();
  ballArt(x, y, r, t / 2.4);
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; const gl = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 1.25); gl.addColorStop(0, 'rgba(255,140,0,0)'); gl.addColorStop(1, 'rgba(255,120,0,.45)'); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, y, r * 1.25, 0, 7); ctx.fill(); ctx.restore();
}
function logo(x, y, k) { // FRANCHISE HOOPIN
  ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
  const t = performance.now() / 1000;
  fireBall(236, -62, 58, t);
  drawBlockLetters(blockWord('FRANCHISE', -262, 168, 0, 42, 136, 84, -0.12), 22);
  drawBlockLetters(blockWord('HOOPIN', -196, 236, 100, 20, 146, 126, -0.07), 24);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 15px Arial'; ctx.textAlign = 'center'; ctx.fillText('5 - O N - 5   A R C A D E   B A S K E T B A L L', 20, 146);
  ctx.restore();
}

/* ----- title loop ----- */
function pickStar() {
  const t = C.teams[Math.floor(Math.random() * C.teams.length)];
  const pd = t.players.reduce((a, b) => (RATINGS.ovr(b) > RATINGS.ovr(a) ? b : a));
  PR.star = { t, pd };
}
function goTitle() { mode = 'title'; PR.t = 0; pickStar(); }
function updateTitle(dt) {
  PR.t += dt;
  if (PR.t > 26) { PR.t = 0; pickStar(); }
  if (confirmKey() || PR.titleTap) { PR.titleTap = false; SFX.menu(); goMain(); }
}
function drawTitle() {
  const t = PR.t, now = performance.now() / 1000, GOLD = ['#fff3c4', '#ff9d1a', '#c84a00'];
  tapZone(0, 0, W, H, () => { PR.titleTap = true; });
  ctx.textBaseline = 'middle';
  if (t < 2.8) { // NOW YOU WILL SEE: gold scanlines sweep in over the dark orange
    const bg = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, W * 0.7); bg.addColorStop(0, '#5a1a02'); bg.addColorStop(1, '#1a0600');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const k = clamp(t / 1.2, 0, 1);
    for (let i = 0; i < 6; i++) {
      const yy = H / 2 - 40 + i * 16 - (i > 2 ? -10 : 0), w = W * k * (0.5 + 0.1 * i);
      ctx.fillStyle = i === 2 || i === 3 ? '#ff9d1a' : '#8a3a06'; ctx.fillRect(W / 2 - w / 2, yy, w, i === 2 || i === 3 ? 4 : 2);
    }
    ctx.globalAlpha = clamp((t - 0.6) * 2, 0, 1);
    heavy('NOW YOU WILL SEE', W / 2, H / 2 + 2, 46, GOLD, { edgeW: 5 });
    ctx.globalAlpha = 1;
  } else if (t < 7) { // the superstar, on his player card
    const u = t - 2.8, s = PR.star, i = Math.max(0, s.t.players.indexOf(s.pd));
    menuBackdrop(now);
    for (let r = 0; r < 30; r += 2) { ctx.fillStyle = 'rgba(60,16,0,.16)'; ctx.fillRect(0, r * 18, W, 18); }
    const sc = 1.42, cw = 136, ch = 236, cx = W / 2 + Math.pow(1 - clamp(u * 1.4, 0, 1), 3) * 520, cy = 268;
    ctx.save(); ctx.globalAlpha = clamp(u * 1.6, 0, 1); ctx.translate(cx, cy); ctx.rotate(-0.04 + Math.sin(u * 2) * 0.015); ctx.scale(sc, sc);
    stripCard(s.pd, i, s.t, kit(s.t, 0), -cw / 2, -ch / 2, cw, ch, true, now, false, { pose: CARD_POSES[1] });
    ctx.restore();
    heavy('NOW YOU WILL SEE', W / 2, 52, 50, ['#ffffff', '#fff3c4', '#ffd23a'], { edgeW: 6 });
    heavy('THE HARDWOOD SUPERSTARS', W / 2, H - 46, 46, GOLD, { maxW: W - 60, edgeW: 6 });
  } else if (t < 10.5) { // the logo slams down
    const u = t - 7, k = u < 0.5 ? 0.2 + u * 1.6 : 1 + Math.sin(u * 5) * 0.01 / (u + 0.2);
    const fl = clamp(1 - u * 3, 0, 1); // white flash as it lands
    menuBackdrop(now); ctx.fillStyle = 'rgba(30,8,0,.25)'; ctx.fillRect(0, 0, W, H);
    logo(W / 2 - 20, H / 2, Math.min(1, k));
    if (fl > 0) { ctx.fillStyle = `rgba(255,255,255,${fl * 0.8})`; ctx.fillRect(0, 0, W, H); }
  } else { // PRESS START: the menus' orange, a faint court, the logo and a big tile
    menuBackdrop(now); ctx.fillStyle = 'rgba(30,8,0,.22)'; ctx.fillRect(0, 0, W, H);
    const off = (t * 60) % 440;
    ctx.font = 'italic 900 34px "Arial Black", Arial'; ctx.textAlign = 'left';
    for (let r = 0; r < 6; r++) { ctx.fillStyle = 'rgba(255,240,220,.06)'; for (let i = -1; i < 4; i++) ctx.fillText('FRANCHISE HOOPIN', i * 440 + (r % 2 ? off : -off), 300 + r * 40); }
    ctx.strokeStyle = 'rgba(255,235,200,.32)'; ctx.lineWidth = 3; // half court, seen from above
    ctx.strokeRect(110, 60, 740, 470); ctx.beginPath(); ctx.arc(480, 60, 70, 0, Math.PI); ctx.stroke();
    ctx.strokeRect(410, 330, 140, 200); ctx.beginPath(); ctx.arc(480, 330, 70, Math.PI, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(150, 530); ctx.lineTo(150, 440); ctx.arc(480, 470, 330, Math.PI + 0.18, -0.18); ctx.lineTo(810, 530); ctx.stroke();
    // top bar, like the main menu's
    const tb = ctx.createLinearGradient(0, 0, 0, 48); tb.addColorStop(0, 'rgba(40,10,0,.85)'); tb.addColorStop(1, 'rgba(40,10,0,0)');
    ctx.fillStyle = tb; ctx.fillRect(0, 0, W, 48);
    ctx.font = 'bold 13px Arial'; const pl = 'CREDIT(S): FREE PLAY', pw = ctx.measureText(pl).width + 30;
    ctx.fillStyle = 'rgba(50,14,0,.85)'; ctx.strokeStyle = '#ffb04a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(W / 2 - pw / 2, 10, pw, 26, 13); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(pl, W / 2, 23.5);
    logo(W / 2 - 10, 168, 0.62);
    const pulse = 1 + Math.sin(now * 5) * 0.03;
    ctx.save(); ctx.translate(W / 2, 302); ctx.scale(pulse, pulse); ctx.translate(-W / 2, -302);
    hubTile('TAP TO START  ▶', W / 2 - 170, 278, 340, 48, Math.floor(now * 2) % 2 === 0, null, 20);
    ctx.restore();
    ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.fillText('or press ENTER', W / 2, 342);
    panel(120, 376, 720, 106, 'CONTROLS');
    ctx.fillStyle = '#fff0dc'; ctx.font = '12px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    HELP.forEach((l, i) => fitText(l, W / 2, 410 + i * 18, 680));
  }
  ctx.textBaseline = 'alphabetic';
}

/* ----- team select ----- */
function selectCells() { // the grid: two blocks of teams either side of the middle, 4 big badges wide
  if (PR.cells && PR.cells.n === C.teams.length && PR.cells.v === 2) return PR.cells;
  const n = C.teams.length, half = Math.ceil(n / 2), cells = [], divs = [];
  const confs = [[0, half], [half, n]], names = [['SUNSET DIV.', 'CANYON DIV.'], ['LAKESHORE DIV.', 'HARBOR DIV.']];
  confs.forEach(([a, b], c) => {
    const cnt = b - a, d1 = Math.ceil(cnt / 2), x0 = c ? 654 : 14;
    [[a, a + d1], [a + d1, b]].forEach(([s, e], d) => {
      const dx = x0 + d * 146;
      divs.push({ x: dx, name: names[c][d], conf: c });
      for (let i = s; i < e; i++) { const k = i - s; cells.push({ i, x: dx + (k % 2) * 70 + 36, y: 92 + Math.floor(k / 2) * 70 }); }
    });
  });
  return (PR.cells = { n, cells, divs, v: 2 });
}
function goSelect() { mode = 'select'; menu.host = null; PR.side = 0; PR.kitStep = false; PR.limit = SELECT_SECS; PR.cur = [menu.home, menu.away]; PR.jer = [0, 0]; }
function moveCursor(dx, dy) {
  const { cells } = selectCells(), cur = cells.find(c => c.i === PR.cur[PR.side]);
  let best = null, bd = 1e9;
  for (const c of cells) {
    const vx = c.x - cur.x, vy = c.y - cur.y;
    if (dx && Math.sign(vx) !== dx) continue; if (dy && Math.sign(vy) !== dy) continue;
    const along = dx ? Math.abs(vx) : Math.abs(vy), across = dx ? Math.abs(vy) : Math.abs(vx);
    if (along < 1) continue;
    const sc = along + across * 3; if (sc < bd) { bd = sc; best = c; }
  }
  if (best) { PR.cur[PR.side] = best.i; SFX.menu(); }
}
function updateSelect(dt) {
  if (PR.roster) { // the ratings screen: ←→ players, ↑↓ teams, R / Esc / Enter closes it
    if (pressed.KeyR || backKey() || confirmKey()) { PR.roster = false; SFX.menu(); return; }
    const dx = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0), dy = (hit('down') ? 1 : 0) - (hit('up') ? 1 : 0);
    if (dx) { PR.rp = ((PR.rp || 0) + dx + 5) % 5; PR.rpAt = performance.now(); SFX.menu(); }
    if (dy && !PR.kitStep) {
      const sd = PR.side, n = C.teams.length; let c = PR.cur[sd];
      do c = (c + dy + n) % n; while (sd === 1 && c === menu.home);
      PR.cur[sd] = c; PR.jer[sd] = 0; PR.rp = 0; PR.rpAt = performance.now(); SFX.menu();
    }
    return;
  }
  if (pressed.KeyR) { PR.roster = true; PR.rp = 0; PR.rpAt = performance.now(); SFX.menu(); return; }
  const sd = PR.side, nj = Math.max(1, jerseysOf(C.teams[PR.cur[sd]]).length);
  if (PR.kitStep) { // ←→ try on the designs
    const d = (hit('right') || hit('down') ? 1 : 0) - (hit('left') || hit('up') ? 1 : 0);
    if (d) { PR.jer[sd] = (PR.jer[sd] + d + nj) % nj; SFX.menu(); }
  } else {
    const before = PR.cur[sd];
    if (hit('left')) moveCursor(-1, 0); if (hit('right')) moveCursor(1, 0);
    if (hit('up')) moveCursor(0, -1); if (hit('down')) moveCursor(0, 1);
    if (PR.cur[sd] !== before) PR.jer[sd] = sd && PR.cur[1] === menu.home && nj > 1 ? (menu.homeJ + 1) % nj : 0;
  }
  if (backKey()) { selBack(); return; }
  if (confirmKey()) selConfirm();
}
function selBack() {
  const sd = PR.side;
  if (PR.kitStep) PR.kitStep = false; else if (sd) { PR.side = 0; PR.kitStep = true; } else goMain();
}
function selPickTeam(i) { // a tap on a badge: move there; a second tap on the same one picks it
  const sd = PR.side; if (sd === 1 && i === menu.home) return;
  if (PR.cur[sd] === i && !PR.kitStep) { selConfirm(); return; }
  PR.kitStep = false;
  if (PR.cur[sd] !== i) { const nj = Math.max(1, jerseysOf(C.teams[i]).length); PR.cur[sd] = i; PR.jer[sd] = sd && i === menu.home && nj > 1 ? (menu.homeJ + 1) % nj : 0; }
  SFX.menu();
}
function selConfirm() {
  const sd = PR.side;
  {
    SFX.swish();
    if (!PR.kitStep) { PR.kitStep = true; return; }   // team picked: now the uniform
    PR.kitStep = false;
    if (sd === 0) {
      menu.home = PR.cur[0]; menu.homeJ = PR.jer[0];
      if (PR.tour) { mode = 'setup'; menu.row = 0; return; } // tournament: your team is all you pick
      PR.side = 1;
      if (PR.cur[1] === PR.cur[0]) PR.cur[1] = (PR.cur[0] + 1) % C.teams.length;
      const n1 = jerseysOf(C.teams[PR.cur[1]]).length;
      PR.jer[1] = PR.cur[1] === menu.home && n1 > 1 ? (menu.homeJ + 1) % n1 : 0;
    } else {
      menu.away = PR.cur[1]; menu.awayJ = PR.jer[1]; menu.court = -1; // home court
      goSide(); // now: which of the two do you play as?
    }
  }
}

// the uniform preview: one of the team's players standing in the chosen jersey, ball on his hip
const KIT_PLAYER = 2; // the small forward models the jerseys
function drawKitModel(t, j, cx, feetY, tall) {
  const pd = t.players[KIT_PLAYER] || t.players[0], build = BUILDS[pd.build] || BUILDS.muscular;
  const p = { team: 0, i: KIT_PLAYER, pos: POS[KIT_PLAYER], d: pd, hgt: HEIGHT[KIT_PLAYER] * build.height, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    anim: 0, seed: 1.3, state: 'free', stun: 0, st: {} };
  const s = tall / 7.6 / build.height, real = g;
  const ballAt = [cx + s * 1.55 * p.hgt, feetY - s * 3.55 * p.hgt];
  g = { colors: [kit(t, j)], time: performance.now() / 1000, offense: 0, players: [p], ball: { state: 'held', holder: p, x: 0, y: 0, z: 0 } };
  try {
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(cx, feetY, s * 2.2, s * 0.6, 0, 0, 7); ctx.fill();
    drawPlayer(p, { x: cx, y: feetY, s, ball: ballAt });
    ballArt(ballAt[0], ballAt[1], s * 0.62 * p.hgt, 0.4);
  } finally { g = real; }
}
function drawKitPanel(t, j, x, y, w, active) {
  const ks = jerseysOf(t), k = ks[j];
  ctx.fillStyle = 'rgba(20,32,48,.92)'; ctx.beginPath(); ctx.roundRect(x, y, w, 196, 6); ctx.fill();
  ctx.strokeStyle = active ? '#ffd866' : 'rgba(255,255,255,.25)'; ctx.lineWidth = active ? 2 : 1; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(x, y, w, 26);
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial';
  ctx.fillText(ks.length ? `UNIFORM  ${j + 1} / ${ks.length}` : 'TEAM COLORS', x + 10, y + 13);
  if (active && ks.length > 1) { ctx.textAlign = 'right'; ctx.fillStyle = '#ffd866'; ctx.fillText('◀ ▶', x + w - 10, y + 13); }
  ctx.textAlign = 'left'; ctx.fillStyle = '#9fb0c4'; ctx.font = 'bold 11px Arial'; ctx.fillText('Designs', x + 10, y + 42);
  ks.forEach((kk, n) => { // every design, the one he's wearing boxed
    const jim = jerseyImg(kk.image), sx = x + 10 + n * 42, sy = y + 52;
    ctx.fillStyle = '#0b121c'; ctx.fillRect(sx, sy, 36, 44);
    if (jim) { ctx.globalAlpha = n === j ? 1 : 0.5; ctx.drawImage(jim, 0, 0, 124, 155, sx + 2, sy + 2, 32, 40); ctx.globalAlpha = 1; }
    if (n === j) { ctx.strokeStyle = '#ffd866'; ctx.lineWidth = 2; ctx.strokeRect(sx - 1, sy - 1, 38, 46); }
  });
  const col = kit(t, j);
  ctx.fillStyle = '#9fb0c4'; ctx.fillText('Colors', x + 10, y + 116);
  [col.jersey, col.trim].forEach((c, n) => { ctx.fillStyle = c; ctx.fillRect(x + 10 + n * 30, y + 126, 24, 24); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.strokeRect(x + 10 + n * 30, y + 126, 24, 24); });
  ctx.fillStyle = '#9fb0c4'; ctx.fillText('Court', x + 82, y + 116);
  const ci = t.court && courtImage(t.court); if (ci) ctx.drawImage(ci, x + 82, y + 124, 16, 28);
  ctx.fillStyle = '#fff'; ctx.font = '11px Arial'; ctx.fillText(t.court ? 'Home floor' : 'Default', x + 104, y + 138);
  ctx.fillStyle = active ? '#ffd866' : '#9aa4b2'; ctx.font = 'bold 11px Arial';
  ctx.fillText(active ? 'Enter — wear this one' : 'Enter — pick this team', x + 10, y + 178);
}
function goldBar(y, h) {
  const gr = ctx.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, '#f6e4b4'); gr.addColorStop(0.5, '#c8a660'); gr.addColorStop(1, '#8a6a2c');
  ctx.fillStyle = gr; ctx.fillRect(0, y, W, h);
}
function pill(text, x, y, w, c1, c2) {
  const gr = ctx.createLinearGradient(0, y - 13, 0, y + 13); gr.addColorStop(0, c1); gr.addColorStop(1, c2);
  ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 13, w, 26, 13); ctx.fill();
  ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.stroke();
  heavy(text, x, y + 1, 17, ['#fff', '#e8e8e8'], { shadow: false, edgeW: 3 });
}
function drawSelect() {
  const { cells } = selectCells(), tNow = performance.now() / 1000, sd = PR.side;
  menuBackdrop(tNow);
  tapZone(0, 0, W, H, () => {}); // taps that miss everything do nothing
  const tb = ctx.createLinearGradient(0, 0, 0, 46); tb.addColorStop(0, 'rgba(40,10,0,.9)'); tb.addColorStop(1, 'rgba(40,10,0,0)');
  ctx.fillStyle = tb; ctx.fillRect(0, 0, W, 46);
  ballArt(28, 22, 13, tNow * 0.6);
  heavy('TEAM SELECT', 50, 23, 22, ['#ffffff', '#ffe27a', '#ff9d1a'], { align: 'left', edgeW: 4 });
  { const pills = [PR.season ? 'SEASON' : PR.tour ? 'TOURNAMENT' : 'EXHIBITION', C.teams.length + ' TEAMS'];
    let px = W - 16; ctx.font = 'bold 12px Arial'; ctx.textBaseline = 'middle';
    for (let k = pills.length - 1; k >= 0; k--) {
      const tw = ctx.measureText(pills[k]).width + 26; px -= tw;
      ctx.fillStyle = 'rgba(50,14,0,.85)'; ctx.strokeStyle = '#ffb04a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(px, 10, tw, 24, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(pills[k], px + tw / 2, 22.5); px -= 8;
    }
    // what to do now, in the top bar
    ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center';
    const who = PR.tour ? 'your team' : sd ? 'the AWAY team' : 'the HOME team';
    ctx.fillText(PR.kitStep ? 'Tap a uniform, then WEAR IT' : `Tap ${who}  ·  tap it again (or SELECT) to pick`, 420, 23); }
  // the two blocks of teams and the middle, each on a dark slanted tile
  panel(8, 50, 296, 294, null); panel(648, 50, 304, 294, null); panel(310, 50, 332, 294, null);
  const BS = 64;
  for (const c of cells) {
    const t = C.teams[c.i], taken = sd === 1 && c.i === menu.home;
    badge(t, c.x, c.y, BS);
    if (taken) { ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(c.x - 33, c.y - 33, 66, 66); }
    tapZone(c.x - 35, c.y - 35, 70, 70, () => selPickTeam(c.i));
  }
  const tags = PR.tour ? [['1UP', '#ff3b30', 0]] : [['HOME', '#ff3b30', 0], ['AWAY', '#25c2c2', 1]];
  for (const [tag, col, s2] of tags) {
    if (s2 > sd) continue;
    const c = cells.find(q => q.i === (s2 === 0 && sd === 1 ? menu.home : PR.cur[s2])); if (!c) continue;
    const live = s2 === sd, pulse = live ? 2 + Math.sin(tNow * 10) * 1.5 : 2;
    if (live) { ctx.save(); ctx.shadowColor = 'rgba(255,240,160,.95)'; ctx.shadowBlur = 16 + pulse * 3; ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 4; ctx.strokeRect(c.x - 34, c.y - 34, 68, 68); ctx.restore(); }
    ctx.strokeStyle = '#2a0c00'; ctx.lineWidth = 6; ctx.strokeRect(c.x - 35, c.y - 35, 70, 70);
    ctx.strokeStyle = live ? '#ffffff' : col; ctx.lineWidth = 3; ctx.strokeRect(c.x - 35, c.y - 35, 70, 70);
    heavy(tag, c.x - 32, c.y - 28, 12, live ? ['#ffffff', '#fff3c4'] : [col, col], { align: 'left', edgeW: 3, shadow: false });
  }
  // middle: a player in the uniform, the team, its uniforms (tap to try on) and its ratings
  const ht = C.teams[PR.cur[sd]], hj = PR.jer[sd], ks = jerseysOf(ht);
  const spot = ctx.createRadialGradient(384, 210, 10, 384, 210, 140);
  spot.addColorStop(0, 'rgba(255,240,200,.16)'); spot.addColorStop(1, 'rgba(255,240,200,0)'); ctx.fillStyle = spot; ctx.fillRect(312, 56, 150, 286);
  drawKitModel(ht, hj, 384, 330, 262);
  badge(ht, 498, 80, 46, false);
  ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('OVR', 600, 64);
  const R = RATINGS, five = ht.players.slice(0, 5), tOvr = five.reduce((a, pd) => a + R.ovr(pd), 0) / five.length;
  heavy(tOvr.toFixed(1), 600, 86, 22, ['#ffffff', '#ffd866'], { edgeW: 3, shadow: false });
  heavy(ht.name.toUpperCase(), 548, 120, 17, ['#fff', '#ddd'], { maxW: 180, edgeW: 3, shadow: false });
  ctx.fillStyle = PR.kitStep ? '#ffd866' : '#9fb0c4'; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'left';
  ctx.fillText(ks.length > 1 ? `UNIFORMS  ${hj + 1} / ${ks.length}` : 'UNIFORM', 464, 142);
  ks.slice(0, 4).forEach((kk, n) => { // big swatches, 2 x 2
    const jim = jerseyImg(kk.image), sx = 464 + (n % 2) * 86, sy = 152 + Math.floor(n / 2) * 64, on = n === hj;
    ctx.fillStyle = on ? 'rgba(255,210,58,.25)' : 'rgba(11,18,28,.85)'; ctx.beginPath(); ctx.roundRect(sx, sy, 80, 58, 6); ctx.fill();
    if (jim) { ctx.globalAlpha = on ? 1 : 0.6; ctx.drawImage(jim, 0, 0, 124, 155, sx + 22, sy + 4, 40, 50); ctx.globalAlpha = 1; }
    else { const cc = kit(ht, n); ctx.fillStyle = cc.jersey; ctx.fillRect(sx + 26, sy + 8, 30, 42); ctx.strokeStyle = cc.trim; ctx.lineWidth = 3; ctx.strokeRect(sx + 26, sy + 8, 30, 42); }
    ctx.strokeStyle = on ? '#ffd866' : 'rgba(255,255,255,.25)'; ctx.lineWidth = on ? 3 : 1; ctx.beginPath(); ctx.roundRect(sx, sy, 80, 58, 6); ctx.stroke();
    tapZone(sx - 2, sy - 2, 84, 62, () => { PR.jer[sd] = n; PR.kitStep = true; SFX.menu(); });
  });
  R.GROUPS.forEach(([l], n) => {
    const v = five.reduce((a, pd) => a + R.group(pd, n), 0) / five.length, x = 464 + (n % 2) * 86, y = 290 + Math.floor(n / 2) * 18;
    ctx.fillStyle = '#ccc'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'left'; ctx.fillText(R.SHORT[n], x, y - 6);
    ctx.fillStyle = '#2a2a2a'; ctx.fillRect(x, y - 1, 78, 7);
    ctx.fillStyle = rateCol(v); ctx.fillRect(x, y - 1, 78 * v / 10, 7);
  });
  // who's picking: two slanted tiles (the one picking now is gold); tap HOME to go back and change it
  const you = C.teams[sd ? menu.home : PR.cur[0]];
  const sides = [[PR.tour ? '1UP' : 'HOME', you.name, sd === 0], [PR.season ? 'SEASON' : PR.tour ? 'TOURNAMENT' : 'AWAY',
    sd ? C.teams[PR.cur[1]].name : PR.tour ? (PR.season ? '32 teams' : '16 teams') : Math.floor(tNow * 2) % 2 ? 'WAITING' : '', sd === 1 && !PR.tour]];
  sides.forEach(([lab, nm, on], k) => {
    const x = k ? 486 : 14; menuButton(x, 352, 460, 44, on, tNow);
    heavy(lab, x + 22, 364, 11, on ? ['#ff8a00', '#d84a00'] : ['#fff3a0', '#ffd23a'], { align: 'left', edgeW: 3, shadow: false, edge: on ? '#ffffff' : '#2a0c00' });
    if (nm) heavy(String(nm).toUpperCase(), x + 230, 377, 20, ['#ffffff', '#fff3c4'], { edgeW: 4, shadow: false, maxW: 380 });
    if (k === 0 && sd === 1) tapZone(x, 352, 460, 44, () => { PR.side = 0; PR.kitStep = false; SFX.menu(); });
  });
  // bottom: BACK, the starting five, and the big buttons
  panel(8, 404, W - 16, 130, null);
  backTile(selBack, 20, 416, 150, 52);
  hubTile('RATINGS', 20, 476, 150, 46, false, () => { PR.roster = true; PR.rp = 0; PR.rpAt = performance.now(); SFX.menu(); }, 15);
  const col = kit(ht, hj), since = cardIntro('sel' + ht.name + hj);
  five.forEach((pd, i) => playerCard(pd, col, i, 186 + i * 96, 414, 90, 110, since));
  const go = PR.kitStep ? 'WEAR IT ▶' : sd ? 'PICK AWAY ▶' : PR.tour ? 'PICK TEAM ▶' : 'PICK HOME ▶';
  hubTile(go, 676, 420, 266, 98, true, selConfirm, 22);
  if (PR.roster) drawRatingsTable(ht, hj);
}
const rateCol = v => (v >= 8.5 ? '#3ddc84' : v >= 7 ? '#a6e05a' : v >= 5.5 ? '#ffd866' : v >= 4 ? '#ff9a3a' : '#ff5a4a');
function ovrTag(v, x, y) { // a small OVR box
  ctx.fillStyle = 'rgba(0,0,0,.8)'; ctx.fillRect(x - 15, y - 10, 30, 20);
  ctx.strokeStyle = rateCol(v); ctx.lineWidth = 1.5; ctx.strokeRect(x - 15, y - 10, 30, 20);
  ctx.fillStyle = rateCol(v); ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(v.toFixed(1), x, y + 1);
  ctx.textBaseline = 'alphabetic';
}
// R on team select: one player at a time, his card on the left, his ratings on the right.
// ←→ goes through the starting five, ↑↓ through the teams.
const SPECIALTY = { three: 'SNIPER', mid: 'MID-RANGE', ft: 'AT THE LINE', block: 'ERASER', steal: 'PICKPOCKET', perim: 'LOCKDOWN',
  pass: 'DIMER', handle: 'HANDLES', iq: 'FLOOR GENERAL', dunk: 'POSTERIZER', layup: 'FINISHER', inside: 'SOFT TOUCH', reb: 'GLASS CLEANER',
  speed: 'JETS', strength: 'BRUISER', oreb: 'PUTBACK KING', stamina: 'MOTOR' };
const groupOfKey = key => RATINGS.GROUPS.findIndex(([, ks]) => ks.includes(key));
// a small black symbol for each rating group, inside a circle of radius r
function statGlyph(n, x, y, r, col = '#111') {
  ctx.save(); ctx.translate(x, y); ctx.scale(r / 20, r / 20);
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const ball = (bx, by, br) => { ctx.beginPath(); ctx.arc(bx, by, br, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(bx - br, by); ctx.lineTo(bx + br, by); ctx.moveTo(bx, by - br); ctx.lineTo(bx, by + br); ctx.stroke(); };
  if (n === 0) { // shooting: a hoop and net
    ctx.beginPath(); ctx.ellipse(0, -5, 10, 3.5, 0, 0, 7); ctx.stroke();
    ctx.beginPath(); for (const u of [-9, -4.5, 0, 4.5, 9]) { ctx.moveTo(u, -4); ctx.lineTo(u * 0.55, 9); } ctx.moveTo(-7, 3); ctx.lineTo(7, 3); ctx.stroke();
  } else if (n === 1) { // defense: a shield
    ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(10, -7); ctx.quadraticCurveTo(10, 7, 0, 13); ctx.quadraticCurveTo(-10, 7, -10, -7); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(0, 8); ctx.stroke();
  } else if (n === 2) { // playmaking: a pass arcing to a teammate
    ball(-8, 6, 5); ctx.beginPath(); ctx.moveTo(-4, -2); ctx.quadraticCurveTo(2, -14, 10, -4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(10, -4); ctx.lineTo(4, -5); ctx.moveTo(10, -4); ctx.lineTo(9, -10); ctx.stroke();
  } else if (n === 3) { // inside: a ball slammed down through the rim
    ball(0, -6, 6); ctx.beginPath(); ctx.moveTo(-10, 5); ctx.lineTo(10, 5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(0, 12); ctx.moveTo(-4, 8); ctx.lineTo(0, 12); ctx.lineTo(4, 8); ctx.stroke();
  } else if (n === 4) { // rebounding: a ball with hands up under it
    ball(0, -6, 6); ctx.beginPath(); ctx.moveTo(-10, 12); ctx.lineTo(-7, 2); ctx.moveTo(10, 12); ctx.lineTo(7, 2); ctx.stroke();
  } else { // athleticism: a lightning bolt
    ctx.beginPath(); ctx.moveTo(3, -13); ctx.lineTo(-7, 2); ctx.lineTo(0, 2); ctx.lineTo(-3, 13); ctx.lineTo(8, -3); ctx.lineTo(1, -3); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
function iconDisc(x, y, r, n, fill, ring) {
  const gr = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, 1, x, y, r);
  gr.addColorStop(0, hexMix(fill, '#ffffff', 0.55)); gr.addColorStop(1, fill);
  ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.arc(x + 1.5, y + 2.5, r, 0, 7); ctx.fill();
  ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.strokeStyle = ring; ctx.lineWidth = 3; ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, r + 1.5, 0, 7); ctx.stroke();
  statGlyph(n, x, y, r * 0.72);
}
function drawRatingsTable(t, j = 0) {
  const R = RATINGS, five = t.players.slice(0, 5), i = clamp(PR.rp || 0, 0, five.length - 1), pd = five[i];
  const col = kit(t, j), C2 = cardColors(col), age = (performance.now() - (PR.rpAt || 0)) / 1000;
  const grow = u => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
  // backdrop: dark, with the team's color glowing behind the card
  ctx.fillStyle = '#06080c'; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(200, 270, 20, 200, 270, 360); glow.addColorStop(0, C2.base + '88'); glow.addColorStop(1, C2.base + '00');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.globalAlpha = 0.06; ctx.fillStyle = dotPattern(); ctx.fillRect(0, 34, W, H - 34); ctx.restore();
  goldBar(0, 34); heavy('PLAYER RATINGS', W / 2, 17, 26, ['#fff3c4', '#ff9d1a', '#c84a00'], { edgeW: 4 });
  badge(t, 36, 60, 34, false);
  heavy(teamName(t).toUpperCase(), 60, 60, 20, fireOf(t.primary), { align: 'left', maxW: 330, edgeW: 3, shadow: false });

  // the card, sliding in when you change player
  const slide = (1 - grow(age / 0.28)) * -40;
  ctx.save(); ctx.globalAlpha = grow(age / 0.2);
  drawPlayerCard(pd, i, col, t, 64 + slide, 92, 214, 360, { t: age });
  ctx.restore();

  // specialties: gold badges for every rating of 9 or 10 (best first, up to four)
  const best = R.KEYS.filter(k => pd[k] >= 9).sort((a, b) => pd[b] - pd[a]).slice(0, 4);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  if (!best.length) { iconDisc(316, 124, 24, 2, '#8a929e', '#c9d0da'); ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 8px Arial'; ctx.fillText('ROLE PLAYER', 316, 162); }
  best.forEach((k, n) => {
    const y = 124 + n * 82, pop = grow((age - 0.15 - n * 0.07) / 0.2);
    if (pop <= 0) return;
    ctx.save(); ctx.translate(316, y); ctx.scale(pop, pop); ctx.translate(-316, -y);
    iconDisc(316, y, 25, groupOfKey(k), pd[k] >= 10 ? '#ffb11a' : '#e3a21a', '#ffe58a');
    ctx.restore();
    ctx.fillStyle = '#ffd866'; ctx.font = 'bold 8px Arial'; ctx.fillText(SPECIALTY[k], 316, y + 40);
    ctx.fillStyle = '#9aa4b2'; ctx.fillText(`${R.LABEL[k]} ${pd[k]}`, 316, y + 50);
  });

  // ratings: one big bar per group, its own ratings listed under it
  const bx = 400, bw = 470, top = 98, rh = 58;
  R.GROUPS.forEach(([name, ks], n) => {
    const y = top + n * rh, v = R.group(pd, n), fill = grow((age - n * 0.05) / 0.45) * v / 10;
    iconDisc(bx - 20, y + 16, 21, n, '#ffffff', '#1a1d26');
    // the bar: dark trough, colored fill, number at its start
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.roundRect(bx + 8, y + 4, bw, 24, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = 1; ctx.stroke();
    const fg = ctx.createLinearGradient(0, y + 6, 0, y + 26); fg.addColorStop(0, hexMix(rateCol(v), '#ffffff', 0.35)); fg.addColorStop(1, rateCol(v));
    ctx.fillStyle = fg; ctx.beginPath(); ctx.roundRect(bx + 10, y + 6, Math.max(4, (bw - 4) * fill), 20, 3); ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 15px Consolas, monospace'; ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
    ctx.strokeText(v.toFixed(1), bx + 22, y + 17); ctx.fillText(v.toFixed(1), bx + 22, y + 17);
    // the group's name and its ratings under the bar
    ctx.textBaseline = 'alphabetic'; ctx.font = 'italic 900 12px "Arial Black", Arial'; ctx.fillStyle = '#fff'; ctx.fillText(name, bx + 10, y + 44);
    let cx = bx + 12 + ctx.measureText(name).width + 14;
    for (const k of ks) {
      const s = `${R.LABEL[k]} `; ctx.font = 'bold 11px Arial'; ctx.fillStyle = '#9aa4b2'; ctx.fillText(s, cx, y + 44); cx += ctx.measureText(s).width;
      ctx.font = 'bold 12px Consolas, monospace'; ctx.fillStyle = rateCol(pd[k]); ctx.fillText(String(pd[k]), cx, y + 44); cx += ctx.measureText(String(pd[k])).width + 14;
    }
  });

  // the starting five along the bottom
  const tw = 150, tx0 = W / 2 - (tw * 5 + 32) / 2;
  five.forEach((q, n) => {
    const x = tx0 + n * (tw + 8), y = 468, on = n === i;
    ctx.fillStyle = on ? C2.base : 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(x, y, tw, 30, 6); ctx.fill();
    ctx.strokeStyle = on ? '#ffd866' : 'rgba(255,255,255,.18)'; ctx.lineWidth = on ? 2 : 1; ctx.stroke();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = on ? '#ffd866' : '#ff6ad5'; ctx.font = 'italic 900 13px "Arial Black", Arial'; ctx.fillText(POS[n], x + 8, y + 16);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial'; ctx.fillText(lastName(q.name).toUpperCase().slice(0, 12), x + 40, y + 16);
    ctx.fillStyle = rateCol(R.ovr(q, n)); ctx.textAlign = 'right'; ctx.font = 'bold 12px Arial'; ctx.fillText(R.ovr(q, n).toFixed(1), x + tw - 8, y + 16);
  });
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd866'; ctx.font = 'bold 13px Arial';
  ctx.fillText('←→ — players      ↑↓ — other teams      R / Esc — close', W / 2, 520);
  tapZone(0, 0, W, H, () => {});
  hubTile('◀ PLAYER', 14, H - 50, 150, 42, false, () => { PR.rp = ((PR.rp || 0) + 4) % 5; PR.rpAt = performance.now(); SFX.menu(); }, 14);
  hubTile('PLAYER ▶', W - 164, H - 50, 150, 42, false, () => { PR.rp = ((PR.rp || 0) + 1) % 5; PR.rpAt = performance.now(); SFX.menu(); }, 14);
  hubTile('✕ CLOSE', W - 150, 40, 136, 38, false, () => { PR.roster = false; SFX.menu(); }, 14);
}

/* ----- game setup (the jersey / court / length / difficulty screen) ----- */
function updateSetup() {
  if (backKey()) {
    PR.limit = SELECT_SECS;
    if (PR.tour) { mode = 'select'; PR.side = 0; PR.kitStep = true; return; }
    Object.assign(menu, { home: PR.pre.home, away: PR.pre.away, homeJ: PR.pre.homeJ, awayJ: PR.pre.awayJ, host: null }); mode = 'side'; return;
  }
  updateMenu();
}
function startMatch() { newGame(); mode = 'load'; PR.loadT = 0; PR.introT = 0; showAd(); }
/* ----- ads (GameMonetize): a video ad before a game now and then; the game freezes and goes quiet while it plays ----- */
const ADS = { on: false, last: -1e9, gap: 180 }; // at most one ad every 3 minutes
function showAd() {
  const now = performance.now() / 1000;
  if (ADS.on || now - ADS.last < ADS.gap || typeof sdk === 'undefined' || !sdk || typeof sdk.showBanner !== 'function') return;
  ADS.last = now;
  try { sdk.showBanner(); } catch (e) { console.warn('Franchise Hoopin: ad failed', e); }
}
window.HR_AD = on => { // called by the SDK: true when an ad starts, false when it's done
  ADS.on = !!on;
  if (window.SND) SND.setMuted(ADS.on || muted);
  try { if (actx) { if (ADS.on) actx.suspend(); else if (!muted) actx.resume(); } } catch (e) { /* ignore */ }
  for (const k in pressed) delete pressed[k];
};

/* ----- now loading ----- */
function updateLoad(dt) {
  PR.loadT += dt;
  const imgs = [courtImage(g.court), ...[0, 1].map(t => g.colors[t].src && jerseyImg(g.colors[t].src))];
  const ready = (!g.court || imgs[0]) && (!g.colors[0].src || imgs[1]) && (!g.colors[1].src || imgs[2]);
  if ((ready && PR.loadT > 1.6) || PR.loadT > 6) { mode = 'intro'; PR.introT = 0; SFX.cheer(); }
}
function drawLoad() {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  const k = clamp(PR.loadT / 1.6, 0, 1);
  ballArt(W / 2, H / 2 - 50, 46, PR.loadT * 6);
  heavy('NOW LOADING', W / 2, H / 2 + 34, 30, ['#ffffff', '#bdbdbd'], { edgeW: 4 });
  ctx.strokeStyle = '#555'; ctx.lineWidth = 2; ctx.strokeRect(W / 2 - 160, H / 2 + 64, 320, 12);
  ctx.fillStyle = '#ff8a2a'; ctx.fillRect(W / 2 - 158, H / 2 + 66, 316 * k, 8);
  const tips = ['TIP: let go of shoot when the white fill reaches the green box — a green always goes in.',
    'TIP: L with the ball is a dribble move. The direction you hold picks the move.',
    'TIP: press Tab to call a play or change your defense.', 'TIP: I near the rim posts up your man.'];
  ctx.fillStyle = '#9aa4b2'; ctx.font = '14px Arial'; ctx.textAlign = 'center';
  ctx.fillText(tips[Math.floor(g.time * 0 + (menu.home + menu.away)) % tips.length], W / 2, H - 50);
}

/* ----- tonight's match-up, then the starting lineups ----- */
const INTRO = { match: 5.2, lineup: 3.6 };
function updateIntro(dt) {
  PR.introT += dt;
  const a = INTRO.match, b = a + INTRO.lineup, c = b + INTRO.lineup;
  if (confirmKey()) { SFX.menu(); PR.introT = PR.introT < a ? a : PR.introT < b ? b : c; }
  if (PR.introT >= a && PR.introT - dt < a) SFX.cheer();
  if (PR.introT >= b && PR.introT - dt < b) SFX.cheer();
  if (PR.introT >= c) { mode = 'game'; setBanner('JUMP BALL', 1.2); }
}
function crowdBand(y0, y1) {
  const hue = ['#2b3a66', '#5a2b2b', '#2b5a3a', '#55552b', '#4b2b5a', '#7a7a7a', '#ddd'];
  ctx.fillStyle = '#15161c'; ctx.fillRect(0, y0, W, y1 - y0);
  let n = 0;
  for (let y = y0 + 6; y < y1; y += 9) for (let x = (y / 9 % 2) * 5; x < W; x += 10) {
    n = (n * 1103515245 + 12345) & 0x7fffffff;
    const bob = Math.sin(performance.now() / 180 + n) * 0.8;
    ctx.fillStyle = hue[n % hue.length]; ctx.fillRect(x, y + bob, 7, 6);
    ctx.fillStyle = ['#e8be9e', '#8d5a3b', '#c98f66', '#5c3a26'][n % 4]; ctx.fillRect(x + 2, y - 3 + bob, 3, 3);
  }
  for (let i = 0; i < 6; i++) { const fx = (performance.now() * 0.37 * (i + 1)) % W; if ((performance.now() / 90 + i * 7) % 11 < 1) { ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(fx, y0 + 10 + i * 12, 3, 3); } } // camera flashes
}
function courtBackdrop(dim) {
  const img = courtImage(g.court);
  if (img) { ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(-Math.PI / 2); ctx.drawImage(img, -H / 2 - 30, -W / 2, H + 60, W); ctx.restore(); }
  else { ctx.fillStyle = '#d8a467'; ctx.fillRect(0, 0, W, H); }
  ctx.fillStyle = `rgba(0,0,0,${dim})`; ctx.fillRect(0, 0, W, H);
}
/* ----- player cards: the player in an action pose on a card in his team's colors -----
   OVR shield top left, position under it, the team's badge and his number in the background,
   a sunburst and halftone dots behind him, and a name plate along the bottom. */
const hexLum = c => { const n = parseInt(String(c).slice(1, 7), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255; };
let dotTile = null;
function dotPattern() { // a small halftone tile, made once
  if (!dotTile) {
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const x = c.getContext('2d'); x.fillStyle = '#fff';
    x.beginPath(); x.arc(2, 2, 1.3, 0, 7); x.arc(6, 6, 1.3, 0, 7); x.fill();
    dotTile = ctx.createPattern(c, 'repeat');
  }
  return dotTile;
}
// card colors from the uniform he's wearing (a white jersey uses its trim for the card)
function cardColors(col) {
  const light = hexLum(col.jersey) > 0.72, base = light ? col.trim : col.jersey, accent = light ? col.jersey : col.trim;
  const same = Math.abs(hexLum(base) - hexLum(accent)) < 0.18; // trim too close to the jersey: use gold
  return { base, accent: same ? '#ffd23a' : accent, dark: hexMix(base, '#000000', 0.5), lite: hexMix(base, '#ffffff', 0.28) };
}
const cardPoseOf = (pd, i, team) => {
  let h = 0; for (const ch of String(team && team.name) + 'card') h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return pd.cardPose && CARD_POSE[pd.cardPose] ? pd.cardPose : CARD_POSES[(i + h) % CARD_POSES.length];
};
function heightText(pd, i) {
  const bh = (BUILDS[pd.build] || BUILDS.muscular).height, inch = Math.round(78 + (HEIGHT[i] * (1 + (bh - 1) * 0.5) - 1) * 70);
  return `${Math.floor(inch / 12)}'${inch % 12}"`;
}
// the player himself, posed, feet at feetY, sized to fit areaH
function drawCardPlayer(pd, i, col, cx, feetY, areaH, pose) {
  const build = BUILDS[pd.build] || BUILDS.muscular, CP = CARD_POSE[pose] || CARD_POSE.leap;
  const p = { team: 0, i, pos: POS[i], d: pd, hgt: HEIGHT[i] * build.height, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    anim: 0, seed: 1.3 + i, state: 'free', stun: 0, st: {} };
  const span = CP.span * (build === BUILDS.lanky ? 1.12 : 1), s = areaH / span / p.hgt, real = g;
  g = { colors: [col], time: performance.now() / 1000, offense: 0, players: [p],
    ball: CP.ball ? { state: 'held', holder: p, x: 0, y: 0, z: 0 } : { state: 'loose', holder: null, x: 0, y: 0, z: 0 } };
  try { drawPlayer(p, { x: cx, y: feetY - (CP.lift || 0) * s * p.hgt, shadowY: feetY, s, ball: [cx, feetY], pose }); }
  finally { g = real; }
}
function drawPlayerCard(pd, i, col, team, x, y, w, h, o = {}) {
  const C2 = cardColors(col), pose = o.pose || cardPoseOf(pd, i, team), r = 10, inset = 5;
  const ix = x + inset, iy = y + inset, iw = w - inset * 2, ih = h - inset * 2, plateH = 52;
  ctx.save();
  // drop shadow and white border
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.roundRect(x + 4, y + 6, w, h, r); ctx.fill();
  const rim = ctx.createLinearGradient(x, y, x + w, y + h); rim.addColorStop(0, '#ffffff'); rim.addColorStop(1, '#d9dde4');
  ctx.fillStyle = rim; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
  ctx.strokeStyle = C2.dark; ctx.lineWidth = 1.5; ctx.stroke();
  // the art panel
  ctx.save(); ctx.beginPath(); ctx.roundRect(ix, iy, iw, ih, r - 4); ctx.clip();
  const bg = ctx.createLinearGradient(ix, iy, ix + iw * 0.6, iy + ih); bg.addColorStop(0, C2.lite); bg.addColorStop(0.55, C2.base); bg.addColorStop(1, C2.dark);
  ctx.fillStyle = bg; ctx.fillRect(ix, iy, iw, ih);
  // sunburst from behind his chest
  const ox = ix + iw / 2, oy = iy + ih * 0.42, spin = (o.t || 0) * 0.05;
  ctx.fillStyle = hexMix(C2.accent, '#ffffff', 0.3); ctx.globalAlpha = 0.16;
  for (let n = 0; n < 18; n++) { const a = spin + n * Math.PI / 9; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.arc(ox, oy, ih * 1.2, a, a + Math.PI / 18); ctx.closePath(); ctx.fill(); }
  ctx.globalAlpha = 1;
  // halftone dots, strong top-right fading away
  ctx.save(); ctx.globalAlpha = 0.22; ctx.fillStyle = dotPattern(); ctx.fillRect(ix, iy, iw, ih); ctx.restore();
  const fade = ctx.createLinearGradient(ix + iw, iy, ix, iy + ih); fade.addColorStop(0, hexMix(C2.base, '#000000', 0) + '00'); fade.addColorStop(0.75, C2.base + 'cc');
  ctx.fillStyle = fade; ctx.fillRect(ix, iy, iw, ih);
  // the team badge and his number, big and faded
  ctx.globalAlpha = 0.3; badge(team, ix + iw * 0.7, iy + ih * 0.22, iw * 0.62, false); ctx.globalAlpha = 1;
  ctx.font = `italic 900 ${Math.round(ih * 0.42)}px "Arial Black", Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = C2.accent; ctx.globalAlpha = 0.22; ctx.fillText(String(pd.num ?? ''), ix + iw * 0.5, iy + ih * 0.5); ctx.globalAlpha = 1;
  // floor glow and the player
  const feetY = iy + ih - plateH - 8, glow = ctx.createRadialGradient(ox, feetY, 2, ox, feetY, iw * 0.55);
  glow.addColorStop(0, 'rgba(255,255,255,.35)'); glow.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = glow; ctx.fillRect(ix, feetY - iw * 0.3, iw, iw * 0.6);
  drawCardPlayer(pd, i, col, ox, feetY, ih - plateH - 34, pose);
  ctx.restore();
  // the name plate: slanted, white, with an accent stripe
  const py = y + h - plateH - 2, sk = 10;
  ctx.fillStyle = C2.accent; ctx.beginPath(); ctx.moveTo(x + 2, py - 4); ctx.lineTo(x + w - 2, py - 4 - sk); ctx.lineTo(x + w - 2, py + 2 - sk); ctx.lineTo(x + 2, py + 2); ctx.fill();
  const pl = ctx.createLinearGradient(0, py, 0, y + h); pl.addColorStop(0, '#ffffff'); pl.addColorStop(1, '#e8ebf0');
  ctx.fillStyle = pl; ctx.beginPath(); ctx.moveTo(x + 2, py + 2); ctx.lineTo(x + w - 2, py + 2 - sk); ctx.lineTo(x + w - 2, y + h - 2); ctx.lineTo(x + 2, y + h - 2); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = C2.dark; ctx.lineWidth = 1; ctx.stroke();
  const last = lastName(pd.name), first = firstName(pd);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#5a6272'; ctx.font = 'bold 10px Arial'; ctx.fillText(first.toUpperCase(), x + 10, py + 14);
  ctx.save(); ctx.font = 'italic 900 18px "Arial Black", Arial'; const lw = ctx.measureText(last.toUpperCase()).width, maxW = w - 20;
  ctx.translate(x + 10, py + 32); if (lw > maxW) ctx.scale(maxW / lw, 1);
  ctx.fillStyle = hexLum(C2.base) > 0.6 ? C2.dark : C2.base; ctx.fillText(last.toUpperCase(), 0, 0); ctx.restore();
  ctx.fillStyle = '#5a6272'; ctx.font = 'bold 10px Arial';
  ctx.fillText(`#${pd.num ?? ''}  ·  ${POS[i]}  ·  ${heightText(pd, i)}`, x + 10, py + 46);
  // OVR shield, top left
  const ov = RATINGS.ovr(pd, i), sx = x - 4, sy = y - 6, sw = 46, shh = 54;
  const shield = new Path2D();
  shield.moveTo(sx, sy + 6); shield.quadraticCurveTo(sx, sy, sx + 6, sy); shield.lineTo(sx + sw - 6, sy); shield.quadraticCurveTo(sx + sw, sy, sx + sw, sy + 6);
  shield.lineTo(sx + sw, sy + shh * 0.68); shield.quadraticCurveTo(sx + sw / 2, sy + shh * 1.02, sx + sw / 2, sy + shh); shield.quadraticCurveTo(sx + sw / 2, sy + shh * 1.02, sx, sy + shh * 0.68); shield.closePath();
  ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.save(); ctx.translate(2, 3); ctx.fill(shield); ctx.restore();
  const sg = ctx.createLinearGradient(0, sy, 0, sy + shh); sg.addColorStop(0, '#2a3346'); sg.addColorStop(1, '#0c1018');
  ctx.fillStyle = sg; ctx.fill(shield);
  ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2.5; ctx.stroke(shield);
  ctx.strokeStyle = rateCol(ov); ctx.lineWidth = 1; ctx.save(); ctx.translate(sx + sw / 2, sy + shh / 2); ctx.scale(0.84, 0.84); ctx.translate(-(sx + sw / 2), -(sy + shh / 2)); ctx.stroke(shield); ctx.restore();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd23a'; ctx.font = 'bold 8px Arial'; ctx.fillText('OVR', sx + sw / 2, sy + 10);
  heavy(ov.toFixed(1), sx + sw / 2, sy + 26, 19, ['#ffffff', rateCol(ov)], { edgeW: 3, shadow: false });
  ctx.fillStyle = '#fff'; ctx.font = 'bold 9px Arial'; ctx.fillText(POS[i], sx + sw / 2, sy + 41);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}
/* ----- the match-up scoreboard: a cube hanging over the court, one face per team ----- */
// league ranks (1 = best) for every team, from its starting five
let RANKS = null;
function leagueRanks() {
  if (RANKS && RANKS.n === C.teams.length) return RANKS;
  const avg = (t, f) => { const ps = t.players.slice(0, 5); return ps.reduce((s, pd, i) => s + f(pd, i), 0) / ps.length; };
  const G = RATINGS.group, stat = {
    ovr: t => avg(t, (pd, i) => RATINGS.ovr(pd, i)),
    off: t => avg(t, pd => G(pd, 0) * 0.45 + G(pd, 3) * 0.35 + G(pd, 2) * 0.2),
    def: t => avg(t, pd => G(pd, 1)),
    reb: t => avg(t, pd => G(pd, 4)),
  };
  RANKS = { n: C.teams.length };
  for (const k in stat) {
    const v = C.teams.map(stat[k]);
    RANKS[k] = v.map(x => 1 + v.filter(y => y > x + 1e-9).length);
  }
  return RANKS;
}
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'TH' : ['TH', 'ST', 'ND', 'RD'][n % 10] || 'TH');
let ledTile = null;
function ledPattern(x) { // dark grid lines that turn plain text into LED dots
  if (!ledTile) {
    const c = document.createElement('canvas'); c.width = c.height = 4;
    const k = c.getContext('2d'); k.fillStyle = 'rgba(0,0,0,.6)'; k.fillRect(3, 0, 1, 4); k.fillRect(0, 3, 4, 1);
    ledTile = c;
  }
  return x.createPattern(ledTile, 'repeat');
}
const FACE_W = 460, FACE_H = 440, faceCanvas = [];
// one scoreboard face, drawn flat on its own canvas (it gets bent into perspective after)
function drawFace(k, tm, idx, t) {
  const c = faceCanvas[k] || (faceCanvas[k] = Object.assign(document.createElement('canvas'), { width: FACE_W, height: FACE_H }));
  const x = c.getContext('2d'), w = FACE_W, h = FACE_H, rk = leagueRanks();
  const pri = tm.primary, glow = hexLum(pri) < 0.35 ? hexMix(pri, '#ffffff', 0.7) : hexLum(pri) > 0.8 ? '#ffd23a' : pri;
  x.clearRect(0, 0, w, h);
  // the steel housing
  const hs = x.createLinearGradient(0, 0, w, 0); hs.addColorStop(0, '#2a2e36'); hs.addColorStop(0.5, '#454b56'); hs.addColorStop(1, '#22252c');
  x.fillStyle = hs; x.fillRect(0, 0, w, h);
  x.fillStyle = '#07080b'; x.fillRect(10, 10, w - 20, h - 20);
  // the LED ad strips, top and bottom: team color with scrolling dot lettering
  const strip = (y, sh, msg, bg, fg, dir) => {
    x.save(); x.beginPath(); x.rect(18, y, w - 36, sh); x.clip();
    const sg = x.createLinearGradient(0, y, 0, y + sh); sg.addColorStop(0, hexMix(bg, '#ffffff', 0.15)); sg.addColorStop(1, hexMix(bg, '#000000', 0.25));
    x.fillStyle = sg; x.fillRect(18, y, w - 36, sh);
    x.font = 'italic 900 30px "Arial Black", Arial'; x.textBaseline = 'middle'; x.textAlign = 'left';
    const tw = x.measureText(msg + '   ★   ').width, off = ((t * 70 * dir) % tw + tw) % tw;
    x.fillStyle = 'rgba(0,0,0,.5)'; x.lineWidth = 5; x.strokeStyle = '#000';
    for (let px = -off; px < w; px += tw) { x.strokeText(msg + '   ★   ', px + 20, y + sh / 2 + 2); }
    x.fillStyle = fg; for (let px = -off; px < w; px += tw) x.fillText(msg + '   ★   ', px + 20, y + sh / 2 + 2);
    x.fillStyle = ledPattern(x); x.fillRect(18, y, w - 36, sh);
    x.restore();
    x.strokeStyle = '#000'; x.lineWidth = 3; x.strokeRect(18, y, w - 36, sh);
  };
  strip(16, 50, 'FRANCHISE HOOPIN', pri, hexLum(pri) > 0.6 ? '#111' : '#fff', 1);
  strip(h - 66, 50, "TONIGHT'S MATCH-UP", tm.secondary, hexLum(tm.secondary) > 0.6 ? hexMix(pri, '#000000', 0.2) : '#fff', -1);
  // the logo box and the LED name plate
  const y0 = 78;
  x.fillStyle = '#000'; x.fillRect(26, y0, 104, 96); x.strokeStyle = '#5a606c'; x.lineWidth = 2; x.strokeRect(26, y0, 104, 96);
  const im = logoImg(tm);
  if (im) { const s = Math.min(92 / im.naturalWidth, 86 / im.naturalHeight); x.drawImage(im, 78 - im.naturalWidth * s / 2, y0 + 48 - im.naturalHeight * s / 2, im.naturalWidth * s, im.naturalHeight * s); }
  else { x.fillStyle = tm.secondary; x.beginPath(); x.arc(78, y0 + 48, 38, 0, 7); x.fill(); x.fillStyle = pri; x.beginPath(); x.arc(78, y0 + 48, 33, 0, 7); x.fill();
    x.fillStyle = '#fff'; x.font = 'italic 900 22px "Arial Black", Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(tm.abbr || '', 78, y0 + 49); }
  x.fillStyle = '#101216'; x.fillRect(144, y0 + 18, w - 170, 60); x.strokeStyle = '#8a909c'; x.lineWidth = 2; x.strokeRect(144, y0 + 18, w - 170, 60);
  const nm = teamName(tm).toUpperCase();
  x.save(); x.font = 'bold 36px Consolas, "Courier New", monospace'; x.textAlign = 'left'; x.textBaseline = 'middle';
  const nw = x.measureText(nm).width, maxW = w - 194; x.translate(156, y0 + 49); if (nw > maxW) x.scale(maxW / nw, 1);
  x.shadowColor = glow; x.shadowBlur = 10; x.fillStyle = glow; x.fillText(nm, 0, 0); x.restore();
  x.fillStyle = ledPattern(x); x.fillRect(144, y0 + 18, w - 170, 60);
  // the ranks panel
  const py = 188, ph = h - 66 - 12 - py;
  x.fillStyle = '#0b0c10'; x.fillRect(26, py, w - 52, ph); x.strokeStyle = '#9aa0aa'; x.lineWidth = 2.5; x.strokeRect(26, py, w - 52, ph);
  const rows = [['OVERALL', rk.ovr[idx]], ['SCORING', rk.off[idx]], ['DEFENSE', rk.def[idx]], ['REBOUNDS', rk.reb[idx]]];
  const lab = k ? '#ffffff' : '#ffe14a';
  rows.forEach(([l, r], j) => {
    const ry = py + ph * (j + 0.5) / rows.length, on = clamp((t - 0.9 - k * 0.35 - j * 0.3) * 4, 0, 1); // the rows light up one by one
    x.globalAlpha = on;
    x.font = 'italic 900 26px "Arial Black", Arial'; x.textBaseline = 'middle';
    x.textAlign = 'left'; x.fillStyle = lab; x.fillText(l, 46, ry);
    x.textAlign = 'right'; x.fillStyle = r === 1 ? '#7dff6a' : r <= 3 ? '#ffe14a' : lab; x.fillText(ordinal(r), w - 46, ry);
    x.globalAlpha = 1;
  });
  return c;
}
// the cube: corners turn about its center; each visible face is drawn in thin vertical slices
function drawJumbotron(t) {
  const A = g.teams[0], B = g.teams[1], idx = [C.teams.indexOf(A), C.teams.indexOf(B)];
  const faces = [drawFace(0, A, idx[0], t), drawFace(1, B, idx[1], t)];
  const zoom = 0.9 + 0.1 * (1 - Math.pow(1 - clamp(t / 2.5, 0, 1), 3)); // drifts in toward it
  const yaw = Math.sin(t * 0.55) * 0.1 + (1 - clamp(t / 1.2, 0, 1)) * 0.5; // swings in, then sways
  const cx = W / 2, cy = 240, half = 1, D = 7, f = 1240 * zoom, hh = FACE_H / FACE_W;
  const corner = n => { const a = yaw + n * Math.PI / 2; return [Math.sin(a) * half * Math.SQRT2, -Math.cos(a) * half * Math.SQRT2]; };
  const proj = ([X, Z]) => { const k = f / (D - Z); return [cx + X * k, k]; };
  // cables up to the roof
  ctx.strokeStyle = 'rgba(160,170,185,.5)'; ctx.lineWidth = 2;
  for (const n of [0, 1, 2, 3]) { const [sx, k] = proj(corner(n)); ctx.beginPath(); ctx.moveTo(sx, cy - hh * k); ctx.lineTo(cx + (sx - cx) * 0.2, 0); ctx.stroke(); }
  // faces 0..3 go A, B, A, B around the cube (face 2 is front left: the home team); draw the ones turned toward us, far ones first
  const list = [];
  for (let n = 0; n < 4; n++) {
    const p0 = corner((n + 1) % 4), p1 = corner(n), a = proj(p0), b = proj(p1);
    if (b[0] - a[0] < 1) continue; // facing away
    list.push({ n, p0, p1, z: (p0[1] + p1[1]) / 2 });
  }
  list.sort((a, b) => a.z - b.z);
  for (const F of list) {
    const tex = faces[F.n % 2], N = 90, nz = (F.p1[0] - F.p0[0]), shade = clamp(0.55 + 0.45 * Math.abs(F.p1[0] - F.p0[0]) / (2 * half), 0, 1);
    for (let i = 0; i < N; i++) {
      const u0 = i / N, u1 = (i + 1) / N, lerp = u => [F.p0[0] + (F.p1[0] - F.p0[0]) * u, F.p0[1] + (F.p1[1] - F.p0[1]) * u];
      const [x0, k0] = proj(lerp(u0)), [x1] = proj(lerp(u1)), km = proj(lerp((u0 + u1) / 2))[1];
      ctx.drawImage(tex, u0 * FACE_W, 0, Math.max(1, (u1 - u0) * FACE_W), FACE_H, x0, cy - hh * km, x1 - x0 + 0.6, 2 * hh * km);
    }
    void nz;
    if (shade < 1) { // the face turned further away catches less light
      const [ax, ak] = proj(F.p0), [bx, bk] = proj(F.p1);
      ctx.fillStyle = `rgba(0,0,0,${(1 - shade) * 0.9})`; ctx.beginPath();
      ctx.moveTo(ax, cy - hh * ak); ctx.lineTo(bx, cy - hh * bk); ctx.lineTo(bx, cy + hh * bk); ctx.lineTo(ax, cy + hh * ak); ctx.fill();
    }
  }
  // the corner edges, catching the light
  ctx.strokeStyle = 'rgba(200,210,225,.55)'; ctx.lineWidth = 2;
  for (const F of list) { const [ax, ak] = proj(F.p0); ctx.beginPath(); ctx.moveTo(ax, cy - hh * ak); ctx.lineTo(ax, cy + hh * ak); ctx.stroke(); }
}
// the arena around it: dark roof, sweeping spotlights, the crowd down low
function arenaBackdrop(t) {
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#05060a'); bg.addColorStop(0.6, '#11141c'); bg.addColorStop(1, '#1a1d26');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // roof trusses and lights
  ctx.strokeStyle = 'rgba(90,100,120,.25)'; ctx.lineWidth = 2;
  for (let i = -2; i < 14; i++) { ctx.beginPath(); ctx.moveTo(i * 80, 0); ctx.lineTo(i * 80 + 60, 40); ctx.lineTo(i * 80 + 120, 0); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(0, 40); ctx.lineTo(W, 40); ctx.stroke();
  for (let i = 0; i < 12; i++) { const lx = 40 + i * 80; ctx.fillStyle = 'rgba(255,240,200,.85)'; ctx.beginPath(); ctx.arc(lx, 44, 3, 0, 7); ctx.fill(); }
  crowdBand(H - 120, H);
  ctx.fillStyle = 'rgba(5,6,10,.45)'; ctx.fillRect(0, H - 120, W, 120);
  // two spotlights sweeping the crowd
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let s = 0; s < 2; s++) {
    const a = Math.sin(t * 0.8 + s * 2.4) * 0.5, ox = s ? W - 60 : 60, tx = W / 2 + Math.sin(a + s) * 380;
    const sg = ctx.createLinearGradient(ox, 0, tx, H); sg.addColorStop(0, 'rgba(255,250,220,.22)'); sg.addColorStop(1, 'rgba(255,250,220,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.moveTo(ox - 6, 0); ctx.lineTo(ox + 6, 0); ctx.lineTo(tx + 70, H); ctx.lineTo(tx - 70, H); ctx.fill();
  }
  ctx.restore();
}
function drawIntro() {
  const t = PR.introT, A = g.teams[0], B = g.teams[1];
  if (t < INTRO.match) {
    arenaBackdrop(t);
    drawJumbotron(t);
    // the loading bar style caption along the bottom
    ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(0, H - 34, W, 34);
    heavy("TONIGHT'S MATCH-UP", W / 2, H - 48, 22, ['#fff6a0', '#ffd21a', '#e8a000'], { edgeW: 4 });
    const pb = clamp(t / INTRO.match, 0, 1); ctx.fillStyle = '#2a0c0c'; ctx.fillRect(W / 2 - 180, H - 30, 360, 6);
    ctx.fillStyle = '#e03030'; ctx.fillRect(W / 2 - 180, H - 30, 360 * pb, 6);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`${teamName(A).toUpperCase()}  VS  ${teamName(B).toUpperCase()}   ·   ${C.rules.quarterMinuteOptions[menu.mins]}-MINUTE QUARTERS  ·  ${C.difficultyNames[g.diff].toUpperCase()}  ·  ENTER TO SKIP`, W / 2, H - 10);
    return;
  }
  // STARTING LINEUPS
  const side = t < INTRO.match + INTRO.lineup ? 0 : 1, u = t - INTRO.match - side * INTRO.lineup, tm = g.teams[side], col = g.colors[side];
  courtBackdrop(0.62);
  const sweep = (u * 260) % (W + 400) - 200, sp = ctx.createRadialGradient(sweep, 260, 10, sweep, 260, 260);
  sp.addColorStop(0, 'rgba(255,255,230,.22)'); sp.addColorStop(1, 'rgba(255,255,230,0)'); ctx.fillStyle = sp; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = col.jersey; ctx.fillRect(0, 22, W, 70); ctx.fillStyle = col.trim; ctx.fillRect(0, 92, W, 5);
  heavy('STARTING LINEUP', 250, 58, 34, ['#ffffff', '#dcdcdc'], { edgeW: 5 });
  heavy(teamName(tm).toUpperCase(), 690, 58, 40, fireOf(tm.secondary === '#ffffff' ? tm.primary : tm.secondary), { maxW: 470, edgeW: 6 });
  badge(tm, W - 58, 58, 64);
  ctx.fillStyle = '#fff'; ctx.font = 'bold italic 13px Arial'; ctx.textAlign = 'left'; ctx.fillText(side ? 'CPU' : '1UP', 18, 108);
  tm.players.slice(0, 5).forEach((pd, i) => {
    const k = clamp((u - 0.15 - i * 0.28) * 3, 0, 1); if (k <= 0) return;
    const x = 34 + i * 182 + (1 - k) * 60, y = 122;
    ctx.globalAlpha = k;
    drawPlayerCard(pd, i, col, tm, x, y, 166, 292, { t: u });
    const C2 = cardColors(col), by = y + 300;
    ctx.fillStyle = 'rgba(10,12,18,.9)'; ctx.beginPath(); ctx.roundRect(x, by, 166, 76, 6); ctx.fill();
    ctx.strokeStyle = C2.accent; ctx.lineWidth = 1.5; ctx.stroke();
    RATINGS.SHORT.forEach((l, j) => {
      const v = RATINGS.group(pd, j), yy = by + 11 + j * 11.2; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(l, x + 6, yy + 1);
      ctx.fillStyle = '#2a2d36'; ctx.fillRect(x + 44, yy - 4, 98, 7); ctx.fillStyle = rateCol(v); ctx.fillRect(x + 44, yy - 4, 9.8 * v, 7);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'right'; ctx.fillText(String(Math.round(v)), x + 160, yy + 2);
    });
    ctx.globalAlpha = 1;
  });
  ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.fillText('ENTER TO SKIP', W / 2, H - 16);
}

/* ----- TONIGHT'S STATS ----- */
function updateStats() {
  if (!confirmKey()) return;
  SFX.whistle();
  mode = 'game';
  setBanner(periodName(g.quarter), 1.6);
}
function drawStats(final) {
  const A = g.teams[0], B = g.teams[1];
  const t = performance.now() / 1000;
  menuBackdrop(t);
  ctx.fillStyle = 'rgba(30,8,0,.28)'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,235,200,.16)'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(W / 2, 300, 150, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
  // title: a slanted orange tile like the menus'
  menuButton(214, 6, 532, 46, true, t);
  heavy("TONIGHT'S STATS", W / 2, 30, 34, ['#ffffff', '#fff3c4'], { edge: '#2a0c00', edgeW: 5, shadow: false });
  // quarter scoreboard
  const nq = Math.max(C.rules.quarters, g.quarter - (final ? 0 : 1));
  panel(208, 58, 544, 104, null);
  const ended = final ? 'FINAL' : `END OF ${periodName(g.quarter - 1)}`;
  heavy(final ? `FINAL  ·  ${g.score[0] > g.score[1] ? 'YOU WIN!' : 'YOU LOSE'}` : ended, 228, 76, 14, ['#fff3a0', '#ffd23a'], { align: 'left', edgeW: 3, shadow: false, maxW: 170 });
  ctx.fillStyle = '#ffd23a'; ctx.textBaseline = 'middle'; ctx.font = 'bold 16px Arial'; ctx.textAlign = 'center';
  const qx = i => 420 + i * Math.min(60, 240 / nq);
  for (let q = 0; q < nq; q++) ctx.fillText(q < C.rules.quarters ? String(q + 1) : 'OT' + (q - C.rules.quarters > 0 ? q - C.rules.quarters + 1 : ''), qx(q), 76);
  ctx.fillText('TOTAL', 700, 76); ctx.fillStyle = '#fff';
  [A, B].forEach((tm, s) => {
    const y = 106 + s * 34;
    ctx.textAlign = 'left'; ctx.font = 'bold 21px Arial'; ctx.fillStyle = '#fff';
    const nm = (tm.city || tm.name).toUpperCase(); ctx.save(); ctx.translate(226, y); const nw = ctx.measureText(nm).width; if (nw > 170) ctx.scale(170 / nw, 1); ctx.fillText(nm, 0, 0); ctx.restore();
    ctx.textAlign = 'center'; ctx.font = 'bold 21px Consolas, monospace';
    for (let q = 0; q < nq; q++) if (q < g.quarter - (final ? 0 : 1) || (final && q < g.quarter)) ctx.fillText(pad2(g.qs[s][q] || 0), qx(q), y);
    heavy(pad2(g.score[s]), 700, y + 2, 32, g.score[s] >= g.score[1 - s] ? FIRE : ['#ffffff', '#c9d1d9'], { edgeW: 4, shadow: false }); ctx.textBaseline = 'middle';
  });
  // portraits down each side
  for (let s = 0; s < 2; s++) team(s).forEach((p, i) => {
    const x = s ? 846 : 16, y = 8 + i * 106;
    ctx.fillStyle = '#2a0c00'; ctx.fillRect(x - 3, y - 3, 104, 102);
    portrait(p.d, g.colors[s], x, y, 98, 76, { t: t + i * 0.7 + s * 0.3 });
    const nb = ctx.createLinearGradient(0, y + 76, 0, y + 96); nb.addColorStop(0, '#ffb04a'); nb.addColorStop(1, '#d4560a'); ctx.fillStyle = nb; ctx.fillRect(x, y + 76, 98, 20);
    heavy(lastName(p.d.name).toUpperCase(), x + 49, y + 87, 13, ['#ffffff', '#fff3c4'], { edge: '#2a0c00', edgeW: 3, shadow: false, maxW: 92 });
    ctx.strokeStyle = 'rgba(255,235,200,.85)'; ctx.lineWidth = 1.6; ctx.strokeRect(x - 1.5, y - 1.5, 101, 99);
    ctx.strokeStyle = 'rgba(255,220,160,.4)'; ctx.lineWidth = 3; ctx.beginPath();
    ctx.moveTo(s ? x : x + 98, y + 48); ctx.lineTo(s ? 790 : 170, 206 + i * 22); ctx.stroke();
  });
  // box score: FG made/tried, then points, boards, assists, steals, blocks, turnovers, threes, game grade
  const heads = ['FG', 'Pts', 'Reb', 'Ast', 'Stl', 'Blk', 'TO', '3P', 'GRD'], keys = [null, 'pts', 'reb', 'ast', 'stl', 'blk', 'to', 'tpm', 'grd'];
  const colW = [52, 27, 27, 27, 27, 27, 27, 27, 28];
  const colX = x0 => { let x = x0; return colW.map(w => { const c = x + w / 2; x += w; return c; }); };
  const stv = (p, k) => (p.st && p.st[k]) || 0;
  panel(196, 170, 290, 136, null); panel(474, 170, 296, 136, null);
  for (let s = 0; s < 2; s++) {
    const cx = colX(s ? 490 : 206);
    ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffd23a';
    heads.forEach((h, j) => ctx.fillText(h, cx[j], 184));
    team(s).forEach((p, i) => {
      const y = 206 + i * 22;
      if (i % 2 === 0) { ctx.fillStyle = 'rgba(255,190,110,.09)'; ctx.fillRect(s ? 490 : 206, y - 10, 269, 20); }
      ctx.font = 'bold 15px Consolas, monospace'; ctx.fillStyle = '#fff';
      keys.forEach((k, j) => {
        if (!k) { ctx.fillStyle = '#ffe27a'; ctx.fillText(`${stv(p, 'fgm')}/${stv(p, 'fga')}`, cx[j], y); ctx.fillStyle = '#fff'; }
        else if (k === 'grd') { const l = letterGrade(p); ctx.save(); ctx.font = 'bold 15px Arial'; ctx.fillStyle = gradeColor(l); ctx.fillText(l, cx[j], y); ctx.restore(); }
        else ctx.fillText(pad2(stv(p, k)), cx[j], y);
      });
      heavy(POS[i].slice(-1), s ? 774 : 190, y, 20, ['#ff6ad5', '#e0209a'], { edgeW: 3, shadow: false });
    });
  }

  // team totals
  const tot = s => { const ps = team(s), sum = k => ps.reduce((a, p) => a + (p.st ? p.st[k] : 0), 0), [m, a] = g.fg[s];
    return [`${pad2(m)}/${pad2(a)}`, `${a ? Math.round(m / a * 100) : 0} %`, `${pad2(sum('ftm'))}/${pad2(sum('fta'))}`, pad2(sum('reb')), pad2(sum('ast')), pad2(sum('stl')), pad2(sum('blk')), pad2(sum('to')), pad2(sum('tpm'))]; };
  const labels = ['FIELD GOALS', 'FIELD-GOAL %', 'FREE THROWS', 'REBOUNDS', 'ASSISTS', 'STEALS', 'BLOCKED SHOTS', 'TURNOVERS', '3 PTS.'];
  panel(122, 310, 290, 160, null); panel(548, 310, 290, 160, null);
  for (let s = 0; s < 2; s++) {
    const v = tot(s);
    labels.forEach((l, j) => {
      const y = 322 + j * 16.5, lx = s ? 650 : 140;
      if (j % 2 === 0) { ctx.fillStyle = 'rgba(255,190,110,.08)'; ctx.fillRect(s ? 556 : 132, y - 8, 272, 16); }
      ctx.font = 'italic 900 12.5px "Arial Black", Arial'; ctx.fillStyle = '#ffb04a'; ctx.textAlign = 'left';
      ctx.fillText(l, lx, y);
      ctx.font = 'bold 14px Consolas, monospace'; ctx.fillStyle = '#fff'; ctx.textAlign = 'right';
      ctx.fillText(v[j], s ? 640 : 396, y);
    });
  }
  badge(A, 444, 344, 66); badge(B, 516, 344, 66);
  heavy(pad2(g.score[0]), 428, 424, 56, FIRE, { edgeW: 6 }); heavy('x', 480, 432, 28, ['#fff', '#ccc'], { edgeW: 4 }); heavy(pad2(g.score[1]), 534, 424, 56, FIRE, { edgeW: 6 });
  // bottom: the two teams
  ctx.fillStyle = '#e23128'; ctx.fillRect(126, 480, 220, 7); ctx.fillStyle = '#25c2c2'; ctx.fillRect(614, 480, 220, 7);
  ctx.fillStyle = '#fff'; ctx.font = 'bold italic 11px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('1UP', 236, 473); ctx.fillText('CPU', 724, 473);
  heavy(teamName(A).toUpperCase(), 236, 512, 34, fireOf(A.primary), { maxW: 220, edgeW: 5 });
  heavy(teamName(B).toUpperCase(), 724, 512, 34, fireOf(B.primary), { maxW: 220, edgeW: 5 });
  // what happens next
  const go = final ? (g.practice ? 'BACK TO PRACTICE' : tour && tour.playing ? 'BACK TO THE BRACKET' : season && season.playing ? 'BACK TO THE SEASON' : 'NEW GAME') : `START THE ${periodName(g.quarter)}`;
  const pulse = 1 + Math.sin(t * 6) * 0.025;
  ctx.save(); ctx.translate(W / 2, 506); ctx.scale(pulse, pulse); ctx.translate(-W / 2, -506);
  hubTile(go + '  ▶', W / 2 - 126, 484, 252, 44, Math.floor(t * 2.2) % 2 === 0, null, 15);
  ctx.restore();
  tapZone(W / 2 - 132, 478, 264, 56, () => { pressed.Enter = true; });
  ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('TAP OR PRESS ENTER', W / 2, 472);
  ctx.textBaseline = 'alphabetic';
}

/* ================= 7b. MAIN MENU, CHOOSE YOUR TEAM, TOURNAMENT ================= */
// whichever menu screen is up now (after an update may have moved to another one)
function drawScreen() {
  if (mode === 'title') drawTitle(); else if (mode === 'main') drawMain(); else if (mode === 'select') drawSelect();
  else if (mode === 'side') drawSide(); else if (mode === 'setup') { if (PR.tour) drawTourSetup(); else drawMenu(); }
  else if (mode === 'bracket') drawBracket(); else if (mode === 'champ') drawChamp(); else if (mode === 'load') drawLoad();
  else if (mode === 'sdraft') drawDraft(); else if (mode === 'season') drawHub(); else if (mode === 'sawards') drawAwards(); else if (mode === 'schamp') drawSeasonChamp();
}
const courtFloor = () => { // the dark dotted floor and orange court lines behind the menus
  ctx.fillStyle = '#07090d'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,.035)';
  for (let x = 0; x < W; x += 6) for (let y = (x / 6) % 2 * 3; y < H; y += 6) ctx.fillRect(x, y, 2, 2);
};

/* ----- the main menu ----- */
const MAIN_ITEMS = [
  ['EXHIBITION', 'One game. Pick a home team and an away team, then slide over to the one you play as.'],
  ['TOURNAMENT', '16 teams, single elimination. Win four straight to take the title.'],
  ['SEASON', 'Draft a team, play all 31 others, then the playoffs. Stats, awards, training. Saves as you go.'],
  ['CONTROLS', 'How to play.'],
  ['SHOP', 'Player cards, shoes, jerseys and gear for your players. Coming soon.'],
];
function goMain() { leaveSeason(); mode = 'main'; PR.mainT = 0; PR.mainAt = 0; PR.help = false; PR.shop = false; PR.tour = false; PR.season = false; PR.ask = false; tour = null; PR.mainRow = PR.mainRow || 0; }
function updateMain(dt) {
  PR.mainT += dt;
  if (PR.help) { if (confirmKey() || backKey()) { PR.help = false; SFX.menu(); } return; }
  if (PR.shop) { if (confirmKey() || backKey()) { PR.shop = false; SFX.menu(); } return; }
  if (PR.ask) { updateSeasonAsk(); return; }
  const cur = PR.mainRow, nav = MAIN_NAV[cur];
  let to = -1;
  if (hit('left')) to = nav.l; else if (hit('right')) to = nav.r; else if (hit('down')) to = nav.d; else if (hit('up')) to = nav.u === 'top' ? (PR.mainTop ?? 2) : nav.u;
  if (to === 'top') to = PR.mainTop ?? 2;
  if (to != null && to >= 0 && to !== cur) { if (cur < 3) PR.mainTop = cur; PR.mainRow = to; PR.mainAt = PR.mainT; SFX.menu(); }
  if (backKey()) { goTitle(); return; }
  if (confirmKey()) mainGo();
}
function mainGo() {
  SFX.swish();
  if (PR.mainRow === 0) { PR.tour = false; goSelect(); }
  else if (PR.mainRow === 1) { PR.tour = true; goSelect(); }
  else if (PR.mainRow === 2) openSlots();
  else if (PR.mainRow === 4) { PR.shop = true; PR.shopAt = PR.mainT; }
  else PR.help = true;
}
// the game's BACK button: a slanted tile with an arrow, bottom left
function backTile(fn, x = 12, y = H - 46, w = 160, h = 40, label = '◀ BACK') { hubTile(label, x, y, w, h, false, () => { SFX.menu(); fn(); }, 16); }
function drawMain() { drawTileMenu(); }
function drawMainOld() {
  const t = PR.mainT || 0;
  courtFloor();
  ctx.strokeStyle = 'rgba(196,98,26,.6)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(W / 2, H + 40, 330, Math.PI, 0); ctx.stroke();
  ctx.beginPath(); ctx.arc(W / 2, H + 40, 150, Math.PI, 0); ctx.stroke();
  ctx.strokeRect(-10, -10, W + 20, H + 50);
  logo(W / 2 - 10, 112, 0.56);
  MAIN_ITEMS.forEach(([name], i) => {
    const y = 236 + i * 60, sel = i === PR.mainRow, pop = sel ? 1 - Math.pow(1 - clamp((t - PR.mainAt) * 5, 0, 1), 3) : 0;
    const w = 380 + pop * 40, sk = 14;
    ctx.save(); ctx.translate(W / 2, y);
    ctx.beginPath(); ctx.moveTo(-w / 2 + sk, -25); ctx.lineTo(w / 2 + sk, -25); ctx.lineTo(w / 2 - sk, 25); ctx.lineTo(-w / 2 - sk, 25); ctx.closePath();
    if (sel) {
      ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.save(); ctx.translate(4, 5); ctx.fill(); ctx.restore();
      const gr = ctx.createLinearGradient(0, -25, 0, 25); gr.addColorStop(0, '#ffe27a'); gr.addColorStop(0.5, '#ff9d1a'); gr.addColorStop(1, '#c84a00');
      ctx.fillStyle = gr; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.stroke();
    } else { ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1.5; ctx.stroke(); }
    heavy(name, 0, 1, sel ? 30 : 26, sel ? ['#ffffff', '#fff3c4'] : ['#cfd6df', '#7d8796'], { edgeW: sel ? 5 : 3, shadow: sel });
    if (sel) { ballArt(-w / 2 - 34 + Math.sin(t * 6) * 4, 0, 17, t * 2); ballArt(w / 2 + 34 - Math.sin(t * 6) * 4, 0, 17, -t * 2); }
    ctx.restore();
  });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#d8dee6'; ctx.font = 'bold 14px Arial';
  ctx.fillText(MAIN_ITEMS[PR.mainRow][1], W / 2, 478);
  ctx.fillStyle = '#8b95a5'; ctx.font = '12px Arial'; ctx.fillText('↑↓ choose      Enter — go      Esc — title', W / 2, H - 18);
  ctx.textBaseline = 'alphabetic';
  if (PR.help) { ctx.fillStyle = 'rgba(5,8,14,.82)'; ctx.fillRect(0, 0, W, H); controlsCard(20, 30, 920, 470); ctx.textAlign = 'center'; ctx.fillStyle = '#8b95a5'; ctx.font = '12px Arial'; ctx.fillText('Enter / Esc — back', W / 2, H - 16); }
  if (PR.ask) drawSeasonAsk();
}

/* ----- the main menu as a wall of slanted tiles ----- */
const MAIN_NAV = [ // 0 exhibition, 1 tournament, 2 season (top row), 3 controls (bottom row)
  { r: 1, d: 4 }, { l: 0, r: 2, d: 4 }, { l: 1, d: 3 }, { u: 'top', l: 4 }, { u: 'top', r: 3 },
]; // 4 shop (bottom row, left of controls)
const MAIN_TILES = [ // x, y, w, h, top label, bottom label
  [18, 64, 282, 206, 'EXHIBITION', 'GAME'],
  [312, 64, 282, 206, 'TOURNAMENT', 'CUP RUN'],
  [606, 64, 336, 206, 'SEASON', 'FRANCHISE'],
  [606, 282, 336, 206, 'CONTROLS', 'HOW TO PLAY'],
  [412, 282, 182, 206, 'SHOP', 'SOON'],
];
const NEWS_TILE = [18, 282, 382, 206];
const MAIN_NEWS = [
  'Welcome to Franchise Hoopin! Ready to run some 5-on-5?',
  'Season: draft your five, play all 31 teams, then chase the title.',
  'Tournament: 16 teams, single elimination. Win four straight for the cup.',
  'Train your players between games and watch the award races.',
];
const TILE_SK = 22;
function tilePath(x, y, w, h) {
  ctx.beginPath(); ctx.moveTo(x + TILE_SK, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - TILE_SK, y + h); ctx.lineTo(x, y + h); ctx.closePath();
}
function rays(cx, cy, n, len, spin, col) { // the starburst behind the art
  ctx.fillStyle = col;
  for (let i = 0; i < n; i++) {
    const a = spin + i * Math.PI * 2 / n, b = a + Math.PI / n;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len); ctx.lineTo(cx + Math.cos(b) * len, cy + Math.sin(b) * len); ctx.fill();
  }
}
function dots(x, y, w, h, col) {
  ctx.fillStyle = col;
  for (let yy = y; yy < y + h; yy += 7) for (let xx = x + ((yy / 7) % 2) * 3.5; xx < x + w; xx += 7) { const r = 1.6 * (1 - (yy - y) / h); if (r > 0.2) { ctx.beginPath(); ctx.arc(xx, yy, r, 0, 7); ctx.fill(); } }
}
function menuBackdrop(t) {
  const bg = ctx.createRadialGradient(W * 0.45, H * 0.45, 40, W / 2, H / 2, W * 0.75);
  bg.addColorStop(0, '#ffa63a'); bg.addColorStop(0.55, '#e0560a'); bg.addColorStop(1, '#5a1a02');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  rays(W * 0.45, H * 0.5, 18, 900, t * 0.05, 'rgba(255,255,255,.05)');
  dots(0, H * 0.55, W, H * 0.45, 'rgba(255,220,150,.18)');
}
const starOf = tm => tm.players.reduce((a, b) => (RATINGS.ovr(b) > RATINGS.ovr(a) ? b : a));
function shopBag(cx, cy, s) { // a shopping bag with a basketball on it
  ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(0, 58, 56, 9, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#2a0c00'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(0, -30, 24, Math.PI, 0); ctx.stroke();
  ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 3; ctx.stroke();
  const bg = ctx.createLinearGradient(0, -34, 0, 56); bg.addColorStop(0, '#1d2638'); bg.addColorStop(1, '#0b0f18');
  ctx.fillStyle = bg; ctx.strokeStyle = '#05080d'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(-46, -32); ctx.lineTo(46, -32); ctx.lineTo(52, 54); ctx.lineTo(-52, 54); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ff9d1a'; ctx.fillRect(-48, -32, 96, 10);
  ctx.restore();
  ballArt(cx, cy + 14 * s, 22 * s, 0.4);
}
// three player cards fanned out (stars from around the league), the middle one gold
const SHOP_TEAMS = [3, 0, 7];
function shopCards(cx, cy, s, t) {
  const cw = 136, ch = 236;
  [[-1, -0.26], [1, 0.26], [0, 0]].forEach(([n, rot]) => {
    const tm = C.teams[SHOP_TEAMS[n + 1] % C.teams.length], pd = starOf(tm), i = tm.players.indexOf(pd);
    ctx.save(); ctx.translate(cx + n * 46 * s, cy + Math.abs(n) * 10 * s); ctx.rotate(rot); ctx.scale(s, s);
    stripCard(pd, i, tm, kit(tm, 0), -cw / 2, -ch / 2, cw, ch, n === 0, t, false, { pose: CARD_POSES[(n + 1) * 3 % CARD_POSES.length] });
    ctx.restore();
  });
}
function soonSign(x, y, w, h, t, at = 0.44, rot = -0.32) { // a slanted COMING SOON tape across a tile (call it clipped to the tile)
  ctx.save(); ctx.translate(x + w / 2, y + h * at); ctx.rotate(rot);
  const L = w + 160, th = 34;
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(-L / 2 + 4, -th / 2 + 6, L, th);
  ctx.fillStyle = '#ffd23a'; ctx.fillRect(-L / 2, -th / 2, L, th);
  ctx.save(); ctx.beginPath(); ctx.rect(-L / 2, -th / 2, L, th); ctx.clip(); ctx.fillStyle = '#1a0e02';
  const off = (t * 22) % 28;
  for (let sx = -L / 2 - 28 + off; sx < L / 2; sx += 28) { ctx.beginPath(); ctx.moveTo(sx, -th / 2); ctx.lineTo(sx + 12, -th / 2); ctx.lineTo(sx + 12 - th, th / 2); ctx.lineTo(sx - th, th / 2); ctx.fill(); }
  ctx.fillStyle = '#ffd23a'; ctx.fillRect(-82, -th / 2 + 3, 164, th - 6);
  ctx.restore();
  ctx.fillStyle = '#1a0e02'; ctx.font = 'italic 900 19px "Arial Black", Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('COMING SOON', 0, 1);
  ctx.restore();
}
function tileArt(i, x, y, w, h, t, sel) {
  const cx = x + w / 2, bob = sel ? Math.sin(t * 3) * 3 : 0;
  if (i === 4) { shopCards(cx, y + 72 + bob, 0.5, t); soonSign(x, y, w, h, t, 0.68); return; }
  if (i === 0) { // two stars squaring up
    const A = C.teams[menu.home] || C.teams[0], B = C.teams[menu.away] || C.teams[1];
    portrait(starOf(A), kit(A, 0), x + 20, y + 22 + bob, 140, 150, { t: t + 1.3, bare: true });
    portrait(starOf(B), kit(B, 1), x + w - 172, y + 18 - bob, 140, 150, { t, bare: true });
    ballArt(cx - 4, y + 120 + Math.abs(Math.sin(t * 4)) * -22, 18, t * 2);
  } else if (i === 1) { // the cup on a bracket
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 3;
    for (let k = 0; k < 4; k++) { const yy = y + 34 + k * 34; ctx.beginPath(); ctx.moveTo(x + 34, yy); ctx.lineTo(x + 70, yy); ctx.lineTo(x + 70, yy + (k % 2 ? -17 : 17)); ctx.stroke(); }
    for (let k = 0; k < 4; k++) { const yy = y + 34 + k * 34; ctx.beginPath(); ctx.moveTo(x + w - 34, yy); ctx.lineTo(x + w - 70, yy); ctx.lineTo(x + w - 70, yy + (k % 2 ? -17 : 17)); ctx.stroke(); }
    drawTrophy(cx, y + 92 + bob, 118);
  } else if (i === 2) { // a calendar, the cup, and your saved team
    const sv = mainSave();
    ctx.save(); ctx.translate(x + 92, y + 98 + bob); ctx.rotate(-0.12);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#0b1a33'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(-52, -52, 104, 108, 10); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e0322a'; ctx.beginPath(); ctx.roundRect(-52, -52, 104, 30, [10, 10, 0, 0]); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('GAME DAY', 0, -37);
    ctx.fillStyle = '#16233a'; ctx.font = 'italic 900 50px "Arial Black", Arial'; ctx.fillText('31', 0, 20);
    ctx.restore();
    if (sv) { badge(sv, x + w - 96, y + 84 - bob, 92); }
    else drawTrophy(x + w - 96, y + 84 - bob, 96);
  } else if (i === 3) { // a gamepad
    ctx.save(); ctx.translate(cx - 6, y + 90 + bob); ctx.rotate(-0.08);
    ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(6, 66, 110, 12, 0, 0, 7); ctx.fill();
    const gp = ctx.createLinearGradient(0, -50, 0, 50); gp.addColorStop(0, '#3a4456'); gp.addColorStop(1, '#141a24');
    ctx.fillStyle = gp; ctx.strokeStyle = '#05080d'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(-70, -36); ctx.lineTo(70, -36); ctx.quadraticCurveTo(118, -36, 118, 20); ctx.quadraticCurveTo(118, 58, 88, 58); ctx.quadraticCurveTo(66, 58, 52, 26);
    ctx.lineTo(-52, 26); ctx.quadraticCurveTo(-66, 58, -88, 58); ctx.quadraticCurveTo(-118, 58, -118, 20); ctx.quadraticCurveTo(-118, -36, -70, -36); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#cfd6df'; ctx.fillRect(-82, -6, 42, 12); ctx.fillRect(-67, -21, 12, 42);
    [['#2fd86a', 66, 10], ['#ff4a3a', 82, -6], ['#3aa0ff', 50, -6], ['#ffd23a', 66, -22]].forEach(([c, bx, by]) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(bx, by, 7.5, 0, 7); ctx.fill(); ctx.strokeStyle = '#05080d'; ctx.lineWidth = 2; ctx.stroke(); });
    ctx.restore();
  }
}
let MAIN_SAVE = undefined, MAIN_SAVE_N = 0;
function mainSave() { // the saved season's team, read once each time the menu opens
  if (MAIN_SAVE !== undefined) return MAIN_SAVE;
  MAIN_SAVE = null;
  let n = 0, last = null;
  for (let i = 0; i < SEASON_SLOTS; i++) { const inf = slotInfo(i); if (inf) { n++; if (i === SEASON_SLOT || !last) last = C.teams[inf.t]; } }
  if (last) { MAIN_SAVE = last; MAIN_SAVE_N = n; }
  return MAIN_SAVE;
}
function drawTile(i, t) {
  const [x0, y0, w, h, l1, l2] = MAIN_TILES[i], sel = i === PR.mainRow;
  const intro = clamp((t - 0.06 * i) / 0.42, 0, 1), slide = (1 - Math.pow(1 - intro, 3)) ;
  const pop = sel ? 1 - Math.pow(1 - clamp((t - PR.mainAt) * 6, 0, 1), 3) : 0;
  const x = x0 + (1 - slide) * 420, y = y0;
  if (intro <= 0) return;
  ctx.save(); ctx.globalAlpha = slide;
  const cx = x + w / 2, cy = y + h / 2, k = 1 + pop * 0.05;
  ctx.translate(cx, cy); ctx.scale(k, k); ctx.translate(-cx, -cy);
  // shadow, then the face
  ctx.save(); ctx.translate(5, 7); tilePath(x, y, w, h); ctx.fillStyle = 'rgba(40,10,0,.5)'; ctx.fill(); ctx.restore();
  if (sel) { ctx.save(); ctx.shadowColor = 'rgba(255,240,160,.9)'; ctx.shadowBlur = 24 + Math.sin(t * 5) * 6; tilePath(x, y, w, h); ctx.fillStyle = '#ffd23a'; ctx.fill(); ctx.restore(); }
  tilePath(x, y, w, h);
  const g = ctx.createLinearGradient(x, y, x + w * 0.4, y + h);
  if (sel) { g.addColorStop(0, '#fff6b0'); g.addColorStop(0.45, '#ffd23a'); g.addColorStop(1, '#ff9a12'); }
  else { g.addColorStop(0, '#ffb04a'); g.addColorStop(0.55, '#f2700f'); g.addColorStop(1, '#b23e02'); }
  ctx.fillStyle = g; ctx.fill();
  ctx.save(); tilePath(x, y, w, h); ctx.clip();
  rays(cx, y + h * 0.45, 14, w, t * (sel ? 0.4 : 0.08), sel ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.08)');
  dots(x, y + h * 0.62, w, h * 0.38, sel ? 'rgba(255,255,255,.35)' : 'rgba(255,220,150,.25)');
  tileArt(i, x, y, w, h, t, sel);
  // shine sweeping across the chosen tile
  if (sel) { const sx = x - 120 + ((t - PR.mainAt) * 520) % (w + 600); const sh = ctx.createLinearGradient(sx, 0, sx + 90, 0); sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(0.5, 'rgba(255,255,255,.28)'); sh.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = sh; ctx.fillRect(x, y, w, h); }
  ctx.restore();
  tilePath(x, y, w, h); ctx.lineJoin = 'round';
  ctx.strokeStyle = '#2a0c00'; ctx.lineWidth = sel ? 9 : 6; ctx.stroke();
  ctx.strokeStyle = sel ? '#ffffff' : 'rgba(255,235,200,.9)'; ctx.lineWidth = sel ? 4.5 : 2.5; ctx.stroke();
  // the label, bottom right: white word over a colored one
  heavy(l1, x + w - TILE_SK - 14, y + h - 44, 22, ['#ffffff', '#e6f2ff'], { align: 'right', edgeW: 5, maxW: w - 60 });
  heavy(l2, x + w - TILE_SK - 20, y + h - 20, 18, sel ? ['#ff8a00', '#d84a00'] : ['#fff3a0', '#ffd23a'], { align: 'right', edgeW: 4.5, maxW: w - 70 });
  if (i === 2 && mainSave()) { // saved season ribbon
    ctx.fillStyle = '#e0322a'; ctx.beginPath(); ctx.moveTo(x + TILE_SK + 6, y + 10); ctx.lineTo(x + TILE_SK + 128, y + 10); ctx.lineTo(x + TILE_SK + 116, y + 32); ctx.lineTo(x + TILE_SK - 6, y + 32); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'italic 900 12px "Arial Black", Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(MAIN_SAVE_N > 1 ? MAIN_SAVE_N + ' SAVES' : 'IN PROGRESS', x + TILE_SK + 8, y + 21);
  }
  ctx.restore();
}
function drawNewsTile(t) {
  const [x0, y, w, h] = NEWS_TILE, intro = clamp((t - 0.2) / 0.42, 0, 1), slide = 1 - Math.pow(1 - intro, 3), x = x0 - (1 - slide) * 420;
  if (intro <= 0) return;
  ctx.save(); ctx.globalAlpha = slide;
  ctx.save(); ctx.translate(5, 7); tilePath(x, y, w, h); ctx.fillStyle = 'rgba(40,10,0,.5)'; ctx.fill(); ctx.restore();
  tilePath(x, y, w, h); const g = ctx.createLinearGradient(x, y, x, y + h); g.addColorStop(0, '#e8680c'); g.addColorStop(1, '#7a2602'); ctx.fillStyle = g; ctx.fill();
  ctx.save(); tilePath(x, y, w, h); ctx.clip();
  rays(x + w * 0.72, y + 60, 14, w, t * 0.06, 'rgba(255,255,255,.06)'); dots(x, y + h * 0.5, w, h * 0.5, 'rgba(255,220,150,.18)');
  logo(x + w * 0.7, y + 60, 0.3);
  // rotating news line, with carousel dots and a red timer bar
  const per = 5, idx = Math.floor(t / per) % MAIN_NEWS.length, ph = (t % per) / per, fade = clamp(Math.min(ph, 1 - ph) * 12, 0, 1);
  ctx.globalAlpha = slide * fade; ctx.fillStyle = '#fff'; ctx.font = 'bold 17px Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  const words = MAIN_NEWS[idx].split(' '); let line = '', ly = y + 116;
  for (const wd of words) { const tl = line ? line + ' ' + wd : wd; if (ctx.measureText(tl).width > w - 90) { ctx.fillText(line, x + 34, ly); line = wd; ly += 22; } else line = tl; }
  ctx.fillText(line, x + 34, ly);
  ctx.globalAlpha = slide;
  for (let k = 0; k < MAIN_NEWS.length; k++) { ctx.fillStyle = k === idx ? '#ffffff' : 'rgba(255,255,255,.35)'; ctx.beginPath(); ctx.arc(x + w / 2 - 24 + k * 16, y + h - 46, 4, 0, 7); ctx.fill(); }
  ctx.fillStyle = '#b01818'; ctx.fillRect(x + 16, y + h - 32, w - 60, 14); ctx.fillStyle = '#ff3a2a'; ctx.fillRect(x + 16, y + h - 32, (w - 60) * ph, 14);
  ctx.restore();
  tilePath(x, y, w, h); ctx.lineJoin = 'round'; ctx.strokeStyle = '#2a0c00'; ctx.lineWidth = 6; ctx.stroke(); ctx.strokeStyle = 'rgba(255,235,200,.9)'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.restore();
}
function keyCap(txt, x, y, col) { // a round button glyph
  ctx.fillStyle = '#e8eef6'; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill();
  ctx.fillStyle = col; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, x, y + 0.5);
}
function drawTileMenu() {
  const t = PR.mainT || 0;
  if (t < 0.05) MAIN_SAVE = undefined;
  menuBackdrop(t);
  drawNewsTile(t);
  for (let i = 0; i < MAIN_TILES.length; i++) if (i !== PR.mainRow) drawTile(i, t);
  drawTile(PR.mainRow, t); // the chosen tile on top
  MAIN_TILES.forEach(([x, y, w, h], i) => tapZone(x, y, w, h, () => { if (PR.mainRow !== i) { if (PR.mainRow < 3) PR.mainTop = PR.mainRow; PR.mainRow = i; PR.mainAt = PR.mainT; } mainGo(); }));
  // top bar
  const tb = ctx.createLinearGradient(0, 0, 0, 52); tb.addColorStop(0, 'rgba(40,10,0,.85)'); tb.addColorStop(1, 'rgba(40,10,0,0)');
  ctx.fillStyle = tb; ctx.fillRect(0, 0, W, 52);
  ballArt(30, 27, 13, t * 0.6);
  heavy('FRANCHISE HOOPIN', 52, 28, 20, ['#ffffff', '#ffe27a', '#ff9d1a'], { align: 'left', edgeW: 4 });
  const sv = mainSave(), pills = [sv ? (MAIN_SAVE_N > 1 ? MAIN_SAVE_N + ' SEASONS SAVED' : 'SEASON · ' + (sv.abbr || sv.name)) : 'NO SEASON YET', C.teams.length + ' TEAMS'];
  let px = W - 18; ctx.font = 'bold 13px Arial'; ctx.textBaseline = 'middle';
  for (let k = pills.length - 1; k >= 0; k--) {
    const tw = ctx.measureText(pills[k]).width + 28; px -= tw;
    ctx.fillStyle = 'rgba(50,14,0,.85)'; ctx.strokeStyle = '#ffb04a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(px, 14, tw, 26, 13); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(pills[k], px + tw / 2, 27.5); px -= 10;
  }
  // bottom bar: what the chosen tile does, and the buttons
  const bb = ctx.createLinearGradient(0, H - 46, 0, H); bb.addColorStop(0, 'rgba(40,10,0,0)'); bb.addColorStop(1, 'rgba(40,10,0,.9)');
  ctx.fillStyle = bb; ctx.fillRect(0, H - 46, W, 46);
  backTile(goTitle);
  ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  fitText(MAIN_ITEMS[PR.mainRow][1] + '   ·   tap a tile to go', 188, H - 25, W - 206);
  ctx.textBaseline = 'alphabetic';
  if (PR.help) { ctx.fillStyle = 'rgba(5,8,14,.82)'; ctx.fillRect(0, 0, W, H); controlsCard(20, 30, 920, 470); ctx.textAlign = 'center'; ctx.fillStyle = '#8b95a5'; ctx.font = '12px Arial'; ctx.fillText('Tap anywhere, or Enter / Esc — back', W / 2, H - 16); tapZone(0, 0, W, H, () => { PR.help = false; SFX.menu(); }); }
  if (PR.shop) drawShopSoon(t);
  if (PR.ask) drawSeasonAsk();
}
function drawShopSoon(t) { // SHOP: not open yet
  const k = 1 - Math.pow(1 - clamp((t - (PR.shopAt || 0)) / 0.3, 0, 1), 3);
  ctx.fillStyle = `rgba(5,8,14,${0.82 * k})`; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.globalAlpha = k; ctx.translate(W / 2, H / 2); ctx.scale(0.85 + 0.15 * k, 0.85 + 0.15 * k); ctx.translate(-W / 2, -H / 2);
  const x = W / 2 - 230, y = 90, w = 460, h = 330;
  ctx.fillStyle = '#2a1a0e'; ctx.strokeStyle = '#ffb04a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x, y, w, h, 18); ctx.fill(); ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, h, 18); ctx.clip(); rays(W / 2, y + 120, 14, w, t * 0.1, 'rgba(255,200,120,.07)'); ctx.restore();
  heavy('SHOP', W / 2, y + 40, 40, FIRE, { edgeW: 5 });
  shopCards(W / 2 - 30, y + 128 + Math.sin(t * 3) * 3, 0.6, t);
  shopBag(W / 2 + 140, y + 150 - Math.sin(t * 3) * 3, 0.7);
  ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, h, 18); ctx.clip(); soonSign(x, y, w, h, t, 0.645, -0.1); ctx.restore();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 15px Arial';
  ctx.fillText('Player cards, shoes, jerseys and gear for your players.', W / 2, y + 262);
  ctx.fillStyle = '#9aa4b2'; ctx.font = '13px Arial'; ctx.fillText("The doors aren't open yet. Check back soon!", W / 2, y + 284);
  ctx.restore();
  hubTile('OK', W / 2 - 70, y + h - 30, 140, 40, true, () => { PR.shop = false; SFX.menu(); }, 16);
  ctx.textAlign = 'center'; ctx.fillStyle = '#8b95a5'; ctx.font = '12px Arial'; ctx.fillText('Tap anywhere, or Enter / Esc — back', W / 2, H - 16);
  tapZone(0, 0, W, H, () => { PR.shop = false; SFX.menu(); });
  tapZone(W / 2 - 74, y + h - 34, 148, 48, () => { PR.shop = false; SFX.menu(); });
}

/* ----- exhibition: CHOOSE YOUR TEAM (slide the controller left or right) ----- */
function goSide() {
  mode = 'side'; PR.sidePick = 0; PR.sideX = 0; PR.sideT = 0; PR.sideNag = -9;
  PR.pre = { home: menu.home, away: menu.away, homeJ: menu.homeJ, awayJ: menu.awayJ };
}
function updateSide(dt) {
  PR.sideT += dt; PR.sideX += (PR.sidePick - PR.sideX) * Math.min(1, dt * 12);
  if (hit('left') && PR.sidePick > -1) { PR.sidePick--; SFX.menu(); }
  if (hit('right') && PR.sidePick < 1) { PR.sidePick++; SFX.menu(); }
  if (backKey() || PR.sideBack) { PR.sideBack = false; mode = 'select'; PR.side = 1; PR.kitStep = true; return; }
  if (confirmKey() || PR.sideGo) {
    PR.sideGo = false;
    if (!PR.sidePick) { PR.sideNag = PR.sideT; SFX.menu(); return; } // still in the middle
    SFX.swish();
    const P = PR.pre; menu.host = P.home; // the home team's floor either way
    if (PR.sidePick > 0) Object.assign(menu, { home: P.away, homeJ: P.awayJ, away: P.home, awayJ: P.homeJ }); // you're team 0, so swap
    mode = 'setup'; menu.row = 0;
  }
}
function drawPad(x, y, k) { // a little game controller
  ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.ellipse(0, 26, 44, 6, 0, 0, 7); ctx.fill();
  const gr = ctx.createLinearGradient(0, -18, 0, 24); gr.addColorStop(0, '#f2f4f7'); gr.addColorStop(1, '#8e97a4');
  ctx.fillStyle = gr; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(-27, 9, 15, 0, 7); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(27, 9, 15, 0, 7); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.roundRect(-40, -17, 80, 32, 14); ctx.fill(); ctx.stroke();
  ctx.fillStyle = gr; ctx.fillRect(-36, -2, 72, 14);
  ctx.fillStyle = '#20242c'; ctx.fillRect(-33, -4, 16, 6); ctx.fillRect(-28, -9, 6, 16);
  for (const [bx, by, c] of [[25, -8, '#ffd23a'], [33, -1, '#3ad06a'], [17, -1, '#3a8aff'], [25, 6, '#ff4a3a']]) {
    ctx.fillStyle = c; ctx.beginPath(); ctx.arc(bx, by, 4, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1; ctx.stroke();
  }
  ctx.fillStyle = '#20242c'; ctx.fillRect(-7, -9, 6, 3); ctx.fillRect(2, -9, 6, 3);
  ctx.restore();
}
function drawSide() {
  const P = PR.pre, t = PR.sideT || 0, teams = [[C.teams[P.home], P.homeJ, 200, 'HOME', -1], [C.teams[P.away], P.awayJ, W - 200, 'AWAY', 1]];
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#101726'); bg.addColorStop(1, '#3a2412');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  goldBar(0, 34); heavy('CHOOSE YOUR TEAM', W / 2, 17, 28, ['#fff3c4', '#ff9d1a', '#c84a00'], { edgeW: 4 });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#c9d1d9'; ctx.font = '14px Arial';
  ctx.fillText('Slide the controller over to the team you want to play as', W / 2, 54);
  heavy('VS', W / 2, 250, 64, FIRE, { edgeW: 7 });
  for (const [tm, j, x, lab, s] of teams) {
    const on = PR.sidePick === s, cpu = PR.sidePick && !on;
    if (on) { const sp = ctx.createRadialGradient(x, 270, 10, x, 270, 190); sp.addColorStop(0, hexMix(tm.primary, '#ffffff', 0.3) + '66'); sp.addColorStop(1, tm.primary + '00'); ctx.fillStyle = sp; ctx.fillRect(x - 200, 60, 400, 380); }
    ctx.globalAlpha = cpu ? 0.55 : 1;
    badge(tm, x, 96, 58, false);
    heavy(teamName(tm).toUpperCase(), x, 142, 26, on ? fireOf(tm.primary === '#ffffff' ? tm.secondary : tm.primary) : ['#e6e9ee', '#9aa4b2'], { maxW: 330, edgeW: 4 });
    pill(lab, x, 174, 110, s < 0 ? '#ff5a4a' : '#5aa0ff', s < 0 ? '#a8140c' : '#0c3aa8');
    drawKitModel(tm, j, x, 412, on ? 230 : 210);
    ctx.globalAlpha = 1;
    if (on) heavy('1UP', x, 434, 24, ['#ff8a7a', '#d02a20'], { edgeW: 4 });
    else if (cpu) heavy('CPU', x, 434, 24, ['#5ee0e0', '#1a9a9a'], { edgeW: 4 });
  }
  // the rail and the controller on it
  ctx.fillStyle = '#0c0f16'; ctx.beginPath(); ctx.roundRect(190, 486, W - 380, 10, 5); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1; ctx.stroke();
  for (const k of [-1, 0, 1]) { ctx.fillStyle = k === PR.sidePick ? '#ffd866' : '#4a5262'; ctx.beginPath(); ctx.arc(W / 2 + k * 280, 491, 6, 0, 7); ctx.fill(); }
  const px = W / 2 + PR.sideX * 280, bob = Math.sin(t * 5) * 2;
  drawPad(px, 472 + bob, 0.9);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const nag = t - PR.sideNag < 1.2;
  ctx.fillStyle = nag ? '#ff6a5a' : '#ffd866'; ctx.font = 'bold 15px Arial';
  const you = PR.sidePick ? teams[PR.sidePick < 0 ? 0 : 1][0] : null;
  ctx.fillText(you ? `You play as the ${teamName(you)}  ·  Enter to go on` : nag ? '← or → — slide over to a team first' : 'Nobody picked yet  ·  ← → to slide', W / 2, 516);
  ctx.fillStyle = '#9aa4b2'; ctx.font = '12px Arial'; ctx.fillText('Tap a team to play as it  ·  ←→ slide, Enter — confirm', W / 2, 534);
  tapZone(0, 0, W, H, () => {});
  for (const [, , x, , s] of teams) tapZone(x - 190, 60, 380, 410, () => { if (PR.sidePick === s) PR.sideGo = true; else { PR.sidePick = s; SFX.menu(); } });
  backTile(() => { PR.sideBack = true; }, 12, H - 48, 150, 42);
  if (PR.sidePick) hubTile('START ▶', W - 172, H - 48, 160, 42, true, () => { PR.sideGo = true; }, 16);
  ctx.textBaseline = 'alphabetic';
}

/* ----- tournament: 16 teams (the 8 best of each conference, your team always in), one game a round ----- */
let tour = null;
const ROUND_NAMES = ['FIRST ROUND', 'QUARTERFINALS', 'SEMIFINALS', 'THE FINALS'];
const SEED_ORDER = [0, 7, 3, 4, 2, 5, 1, 6]; // top to bottom: 1 v 8, 4 v 5, 3 v 6, 2 v 7
const teamOvr = t => { const f = t.players.slice(0, 5); return f.reduce((s, pd, i) => s + RATINGS.ovr(pd, i), 0) / f.length; };
function startTournament() {
  const me = menu.home, byOvr = (a, b) => teamOvr(C.teams[b]) - teamOvr(C.teams[a]);
  // the 16 best teams (yours always gets in), seeded 1-16 by OVR, then drawn into the bracket at random
  let top = C.teams.map((t, i) => i).sort(byOvr).slice(0, 16);
  if (!top.includes(me)) top[top.length < 16 ? top.length : 15] = me;
  top = top.sort(byOvr); const seed = {}; top.forEach((i, s) => { seed[i] = s + 1; });
  const field = top.slice();
  for (let i = field.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [field[i], field[j]] = [field[j], field[i]]; }
  tour = { me, myJ: menu.homeJ, seed, rounds: [field, Array(8).fill(null), Array(4).fill(null), Array(2).fill(null), [null]],
    scores: [[], [], [], []], round: 0, out: false, done: false, playing: false, reveal: {}, games: [] };
  mode = 'bracket'; PR.bt = 0; PR.quitAsk = false;
  for (let k = 0; k < 16; k++) tour.reveal['0-' + k] = 0.15 + k * 0.05; // the field drops in
}
function simGame(a, b) { // a CPU-vs-CPU game: the better team usually wins
  const mins = C.rules.quarterMinuteOptions[menu.mins] * C.rules.quarters, d = teamOvr(C.teams[a]) - teamOvr(C.teams[b]);
  const aWins = Math.random() < 1 / (1 + Math.exp(-d * 1.4)), hi = Math.round(18 + mins * 2 + (Math.random() - 0.5) * 10), lo = hi - 2 - Math.floor(Math.random() * 12);
  return aWins ? [hi, lo] : [lo, hi];
}
function simRound(r, t0) { // play every game of round r still to be played; winners show one by one from t0
  const R = tour.rounds[r]; let d = t0;
  for (let p = 0; p < R.length / 2; p++) {
    if (tour.rounds[r + 1][p] != null) continue;
    const a = R[2 * p], b = R[2 * p + 1], s = simGame(a, b);
    tour.scores[r][p] = s; tour.rounds[r + 1][p] = s[0] > s[1] ? a : b; tour.reveal[`${r + 1}-${p}`] = d; d += 0.3;
  }
  return d;
}
function playTourGame() {
  const R = tour.rounds[tour.round], k = R.indexOf(tour.me), opp = R[k ^ 1];
  Object.assign(menu, { home: tour.me, homeJ: tour.myJ, away: opp, awayJ: 0, court: -1,
    host: tour.seed[tour.me] <= tour.seed[opp] ? tour.me : opp }); // the better seed hosts
  tour.playing = true; startMatch();
}
function tourAfterGame() {
  const r = tour.round, R = tour.rounds[r], k = R.indexOf(tour.me), p = k >> 1, opp = R[k ^ 1], [mine, theirs] = g.score, won = mine > theirs;
  tour.playing = false;
  tour.scores[r][p] = k % 2 ? [theirs, mine] : [mine, theirs];
  tour.rounds[r + 1][p] = won ? tour.me : opp;
  tour.games.push({ r, opp, mine, theirs, won });
  mode = 'bracket'; PR.bt = 0; PR.quitAsk = false; tour.reveal = {};
  tour.reveal[`${r + 1}-${p}`] = 0.4;
  simRound(r, 0.9);
  tour.out = !won; tour.round++;
  if (tour.round === 4) tour.done = true;
}
const revealEnd = () => Math.max(0, ...Object.values(tour.reveal));
function updateBracket(dt) {
  PR.bt += dt;
  if (backKey()) { if (PR.quitAsk) { goMain(); return; } PR.quitAsk = true; SFX.menu(); return; }
  if (!confirmKey()) return;
  if (PR.quitAsk) { PR.quitAsk = false; return; }
  if (PR.bt < revealEnd() + 0.25) { PR.bt = revealEnd() + 0.25; return; } // skip the animation
  SFX.swish();
  if (tour.done) { mode = 'champ'; PR.ct = 0; SFX.cheer(); return; }
  if (tour.out) { // you're out: the rest of the bracket plays itself
    tour.reveal = {}; PR.bt = 0; let d = 0.3;
    for (let r = tour.round; r < 4; r++) d = simRound(r, d);
    tour.round = 4; tour.done = true; return;
  }
  playTourGame();
}
// where slot k of round r sits: rounds 0-3 run in from the edges (west left, east right), round 4 is the champion
function slotPos(r, k) {
  if (r === 4) return [W / 2, 262, 96];
  const per = [8, 4, 2, 1][r], side = Math.floor(k / per), j = k % per, span = 8 / per;
  const y = 64 + (j * span + (span - 1) / 2) * 59, x = [42, 132, 222, 312][r];
  return [side ? W - x : x, y, [48, 50, 54, 62][r]];
}
const shown = (r, k) => PR.bt >= (tour.reveal[`${r}-${k}`] ?? -1);
function emptySlot(x, y, s) { // a brushed-metal plate waiting for a team
  const gr = ctx.createLinearGradient(x, y - s / 2, x, y + s / 2); gr.addColorStop(0, '#d9dde3'); gr.addColorStop(0.5, '#8d939c'); gr.addColorStop(1, '#5a6068');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(x - s / 2, y - s / 2, s, s, 5); ctx.fill();
  ctx.strokeStyle = '#1a1c20'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.beginPath(); ctx.roundRect(x - s / 2 + 6, y - s / 2 + 6, s - 12, s - 12, 3); ctx.fill();
}
function drawTrophy(x, y, s) { // an original gold cup on a two-step base
  ctx.save(); ctx.translate(x, y); ctx.scale(s / 100, s / 100);
  const gold = ctx.createLinearGradient(-40, 0, 40, 0); gold.addColorStop(0, '#8a5a10'); gold.addColorStop(0.35, '#ffe9a0'); gold.addColorStop(0.6, '#f0b62a'); gold.addColorStop(1, '#9a6410');
  ctx.strokeStyle = '#3a2404'; ctx.lineWidth = 3; ctx.fillStyle = gold;
  ctx.lineWidth = 8; ctx.strokeStyle = '#c88a18'; ctx.beginPath(); ctx.arc(-34, -22, 16, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke(); ctx.beginPath(); ctx.arc(34, -22, 16, -Math.PI * 0.5, Math.PI * 0.5); ctx.stroke();
  ctx.lineWidth = 3; ctx.strokeStyle = '#3a2404';
  ctx.beginPath(); ctx.moveTo(-36, -42); ctx.lineTo(36, -42); ctx.quadraticCurveTo(34, 6, 6, 14); ctx.lineTo(-6, 14); ctx.quadraticCurveTo(-34, 6, -36, -42); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillRect(-6, 14, 12, 18); ctx.strokeRect(-6, 14, 12, 18);
  ctx.beginPath(); ctx.roundRect(-24, 32, 48, 10, 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#2a1c10'; ctx.beginPath(); ctx.roundRect(-32, 42, 64, 16, 2); ctx.fill(); ctx.stroke();
  ballArt(0, -54, 13, 0.6);
  ctx.restore();
}
function drawMvpTrophy(x, y, s) { // the Finals MVP award: a gold ball on a glass column; (x, y) is where it's held
  ctx.save(); ctx.translate(x, y); ctx.scale(s / 100, s / 100);
  const gold = ctx.createLinearGradient(-24, 0, 24, 0); gold.addColorStop(0, '#8a5a10'); gold.addColorStop(0.35, '#ffe9a0'); gold.addColorStop(0.6, '#f0b62a'); gold.addColorStop(1, '#9a6410');
  const glass = ctx.createLinearGradient(-16, 0, 16, 0); glass.addColorStop(0, '#8fb4d8'); glass.addColorStop(0.45, '#f4fbff'); glass.addColorStop(1, '#6f96bc');
  ctx.lineJoin = 'round'; ctx.strokeStyle = '#1c2a3a'; ctx.lineWidth = 3;
  ctx.fillStyle = glass; ctx.beginPath(); ctx.moveTo(-9, -34); ctx.lineTo(9, -34); ctx.lineTo(16, 34); ctx.lineTo(-16, 34); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.moveTo(-4, -30); ctx.lineTo(-1, -30); ctx.lineTo(-4, 30); ctx.lineTo(-8, 30); ctx.fill();
  ctx.fillStyle = '#2a1c10'; ctx.beginPath(); ctx.roundRect(-26, 34, 52, 20, 3); ctx.fill(); ctx.stroke();
  ctx.fillStyle = gold; ctx.fillRect(-18, 38, 36, 12); ctx.fillStyle = '#3a2404'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('MVP', 0, 44.5);
  ctx.fillStyle = gold; ctx.strokeStyle = '#3a2404'; ctx.beginPath(); ctx.arc(0, -54, 21, 0, 7); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#8a5a10'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-21, -54); ctx.lineTo(21, -54); ctx.stroke(); ctx.beginPath(); ctx.ellipse(0, -54, 9, 21, 0, 0, 7); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.ellipse(-8, -62, 6, 4, -0.6, 0, 7); ctx.fill();
  ctx.restore();
}
function drawBracket() {
  const T2 = tour, bt = PR.bt, pulse = 0.5 + Math.sin(performance.now() / 160) * 0.5;
  courtFloor();
  const glowL = ctx.createRadialGradient(170, 270, 20, 170, 270, 380); glowL.addColorStop(0, 'rgba(200,30,20,.18)'); glowL.addColorStop(1, 'rgba(200,30,20,0)');
  const glowR = ctx.createRadialGradient(W - 170, 270, 20, W - 170, 270, 380); glowR.addColorStop(0, 'rgba(30,80,220,.18)'); glowR.addColorStop(1, 'rgba(30,80,220,0)');
  ctx.fillStyle = glowL; ctx.fillRect(0, 0, W, H); ctx.fillStyle = glowR; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(W / 2, 262, 120, 0, 7); ctx.stroke();
  // the lines: a light rail with the conference color along both edges; the winner's way in gold
  for (let r = 0; r < 4; r++) for (let k = 0; k < T2.rounds[r].length; k++) {
    const [x, y, s] = slotPos(r, k), pk = r === 3 ? 0 : k >> 1, [px, py, ps] = slotPos(r + 1, pk), dir = px > x ? 1 : -1;
    const x0 = x + dir * s / 2, x1 = px - dir * ps / 2, mx = r === 3 ? x1 : (x0 + x1) / 2;
    const team0 = T2.rounds[r][k], adv = team0 != null && T2.rounds[r + 1][pk] === team0 && shown(r + 1, pk);
    const conf = x < W / 2 ? '#d8231b' : '#2a62e0';
    ctx.lineJoin = 'miter'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(mx, y); ctx.lineTo(mx, py); ctx.lineTo(x1, py);
    ctx.strokeStyle = conf; ctx.lineWidth = 9; ctx.stroke();
    ctx.strokeStyle = adv ? '#ffd23a' : '#b9bec7'; ctx.lineWidth = 4; ctx.stroke();
  }
  // the scores of the games played, on the joins
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold 10px Consolas, monospace';
  for (let r = 0; r < 4; r++) T2.scores[r].forEach((sc, p) => {
    if (!sc || !shown(r + 1, p)) return;
    const [ax, ay, as] = slotPos(r, 2 * p), [bx2, by] = slotPos(r, 2 * p + 1), [px2] = slotPos(r + 1, p);
    let tx, ty;
    if (r === 3) { tx = W / 2; ty = 262 + 76; } else { const dir = px2 > ax ? 1 : -1; tx = ((ax + dir * as / 2) + (px2 - dir * slotPos(r + 1, p)[2] / 2)) / 2; ty = (ay + by) / 2; }
    const txt = `${sc[0]}-${sc[1]}`, tw = ctx.measureText(txt).width + 8;
    ctx.fillStyle = 'rgba(0,0,0,.85)'; ctx.fillRect(tx - tw / 2, ty - 7, tw, 14); ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 1; ctx.strokeRect(tx - tw / 2, ty - 7, tw, 14);
    ctx.fillStyle = '#fff'; ctx.fillText(txt, tx, ty + 1);
  });
  // the teams
  for (let r = 0; r <= 4; r++) for (let k = 0; k < T2.rounds[r].length; k++) {
    const [x, y, s] = slotPos(r, k), ti = T2.rounds[r][k];
    if (r === 4 && (ti == null || !shown(r, k))) { drawTrophy(x, y + 4, 92); continue; }
    if (ti == null || !shown(r, k)) { emptySlot(x, y, s); continue; }
    const age = bt - (T2.reveal[`${r}-${k}`] ?? -9), pop = age < 0.3 ? 1 + Math.sin(clamp(age / 0.3, 0, 1) * Math.PI) * 0.25 : 1;
    ctx.save(); ctx.translate(x, y); ctx.scale(pop, pop);
    badge(C.teams[ti], 0, 0, s);
    const lost = r < 4 && T2.rounds[r + 1][r === 3 ? 0 : k >> 1] != null && T2.rounds[r + 1][r === 3 ? 0 : k >> 1] !== ti && shown(r + 1, r === 3 ? 0 : k >> 1);
    if (lost) { ctx.fillStyle = 'rgba(0,0,0,.62)'; ctx.beginPath(); ctx.roundRect(-s / 2, -s / 2, s, s, s * 0.08); ctx.fill(); }
    if (r === 0) { ctx.fillStyle = '#fff'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect(-s / 2, s / 2 - 10, 14, 10); ctx.fillStyle = '#ffd866'; ctx.fillText(String(T2.seed[ti]), -s / 2 + 7, s / 2 - 4.5); }
    ctx.restore();
    if (ti === T2.me && !lost && (r === 4 || T2.rounds[r + 1][r === 3 ? 0 : k >> 1] !== ti || !shown(r + 1, r === 3 ? 0 : k >> 1))) { // you: the furthest you've got
      ctx.strokeStyle = `rgba(255,230,110,${0.55 + pulse * 0.45})`; ctx.lineWidth = 3; ctx.strokeRect(x - s / 2 - 4, y - s / 2 - 4, s + 8, s + 8);
      ctx.fillStyle = '#ff3b30'; ctx.font = 'bold italic 12px Arial'; ctx.textAlign = 'center'; ctx.fillText('1UP', x, y - s / 2 - 10);
    }
  }
  // the title
  heavy('FRANCHISE HOOPIN', W / 2, 34, 30, ['#ffffff', '#ffe27a', '#ff9d1a', '#c84a00'], { edgeW: 5 });
  pill('TOURNAMENT', W / 2, 70, 170, '#3a3f48', '#15181d');
  // the status panel
  const me = C.teams[T2.me], px = W / 2 - 132, py = 372, pw = 264, ph = 150;
  ctx.fillStyle = 'rgba(6,8,12,.92)'; ctx.beginPath(); ctx.roundRect(px, py, pw, ph, 8); ctx.fill();
  ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2; ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const line = (s, y, f, c) => { ctx.font = f; ctx.fillStyle = c; ctx.fillText(s, W / 2, y); };
  const last = T2.games[T2.games.length - 1], lastTxt = last ? `${last.won ? 'WON' : 'LOST'} ${last.mine}-${last.theirs} vs ${C.teams[last.opp].name.toUpperCase()}` : '';
  const blink = Math.floor(performance.now() / 450) % 2 ? '#ffd866' : '#ffffff';
  if (T2.done) {
    const ch = C.teams[T2.rounds[4][0]];
    line('CHAMPIONS', py + 24, 'italic 900 22px "Arial Black", Arial', '#ffd23a');
    line(teamName(ch).toUpperCase(), py + 54, 'bold 16px Arial', '#fff');
    if (last) line(lastTxt, py + 84, 'bold 12px Arial', last.won ? '#3ddc84' : '#ff6a5a');
    line('ENTER — THE TROPHY', py + 122, 'bold 14px Arial', blink);
  } else if (T2.out) {
    line('ELIMINATED', py + 24, 'italic 900 24px "Arial Black", Arial', '#ff5a4a');
    line(lastTxt, py + 56, 'bold 12px Arial', '#e6e9ee');
    line(`Out in the ${ROUND_NAMES[T2.round - 1].toLowerCase()}`, py + 78, '12px Arial', '#9aa4b2');
    line('ENTER — PLAY OUT THE REST', py + 116, 'bold 14px Arial', blink);
  } else {
    const R = T2.rounds[T2.round], k = R.indexOf(T2.me), opp = C.teams[R[k ^ 1]];
    line(ROUND_NAMES[T2.round], py + 20, 'italic 900 15px "Arial Black", Arial', '#ffd23a');
    line(`(${T2.seed[T2.me]}) ${me.abbr}  VS  ${opp.abbr} (${T2.seed[R[k ^ 1]]})`, py + 48, 'bold 20px Arial', '#fff');
    line(teamName(opp), py + 70, '12px Arial', '#9aa4b2');
    if (last) line(lastTxt, py + 92, 'bold 12px Arial', '#3ddc84');
    line(T2.round === 3 ? 'ENTER — PLAY FOR THE TITLE' : 'ENTER — PLAY', py + 122, 'bold 15px Arial', blink);
  }
  ctx.font = '11px Arial'; ctx.fillStyle = PR.quitAsk ? '#ff6a5a' : '#8b95a5';
  ctx.fillText(PR.quitAsk ? 'Esc again — quit the tournament     Enter — stay' : 'Esc — quit the tournament', W / 2, H - 10);
  ctx.textBaseline = 'alphabetic';
}
function drawTourSetup() { // TOURNAMENT SETUP: your team, quarter length, difficulty
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#101726'); bg.addColorStop(1, '#3a2412');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  goldBar(0, 34); heavy(PR.season ? 'SEASON SETUP' : 'TOURNAMENT SETUP', W / 2, 17, 28, ['#fff3c4', '#ff9d1a', '#c84a00'], { edgeW: 4 });
  const A = C.teams[menu.home];
  drawKitModel(A, menu.homeJ, 150, 420, 300); badge(A, 150, 70, 50, false);
  heavy('1UP', 150, 452, 18, ['#ff6a5a', '#d02a20'], { edgeW: 3, shadow: false });
  drawTrophy(W - 150, 300, 170);
  heavy(PR.season ? 'NEW SEASON' : '16-TEAM TOURNAMENT', W / 2, 90, 36, FIRE, { edgeW: 5, maxW: 520 });
  ctx.fillStyle = '#c9d1d9'; ctx.font = '14px Arial';
  ctx.fillText(PR.season ? `${teamName(A)}  ·  draft a new five  ·  31 games  ·  top 16 make the playoffs` : `${teamName(A)}  ·  single elimination  ·  four rounds`, W / 2, 128);
  const rows = [['QUARTER LENGTH', `${C.rules.quarterMinuteOptions[menu.mins]} min`], ['DIFFICULTY', C.difficultyNames[menu.diff]]];
  rows.forEach((r, i) => {
    const y = 200 + i * 64, sel = i === menu.row;
    ctx.fillStyle = sel ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.06)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 180, y - 24, 360, 48, 10); ctx.fill();
    if (sel) { ctx.strokeStyle = '#ffd866'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 12px Arial'; ctx.fillText(r[0], W / 2, y - 10);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 22px Arial'; ctx.fillText(r[1], W / 2, y + 10);
    ctx.fillStyle = sel ? '#ff8a2a' : 'rgba(255,138,42,.45)'; ctx.fillText('◀', W / 2 - 150, y + 2); ctx.fillText('▶', W / 2 + 150, y + 2);
    setupRowTaps(i, y);
  });
  ctx.fillStyle = '#ffd866'; ctx.font = 'bold 19px Arial';
  setupGo(PR.season ? 'ON TO THE DRAFT ▶' : 'ON TO THE BRACKET ▶');
  ctx.fillStyle = '#aab3bf'; ctx.font = '13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('Tap ◀ ▶ to change    ↑↓ ←→ Enter also work    Esc — back to team select', W / 2, 410);
  ctx.textBaseline = 'alphabetic';
}
// the trophy screen: whoever won it all
function updateChamp(dt) { PR.ct += dt; if (PR.ct > 1 && confirmKey()) { SFX.menu(); goMain(); } }
function drawChamp() {
  const ci = tour.rounds[4][0], ch = C.teams[ci], mine = ci === tour.me, t = PR.ct || 0;
  arenaBackdrop(t);
  const cols = [ch.primary, ch.secondary, '#ffd23a', '#ffffff'];
  for (let i = 0; i < 140; i++) { // confetti
    const x = ((i * 97.3 + Math.sin(t * 1.3 + i) * 30 + t * 18 * (i % 3 - 1)) % W + W) % W, y = ((i * 53.7 + t * (70 + (i % 5) * 22)) % (H + 20)) - 10;
    ctx.save(); ctx.translate(x, y); ctx.rotate(t * 3 + i); ctx.fillStyle = cols[i % 4]; ctx.fillRect(-4, -2, 8, 4); ctx.restore();
  }
  const k = 1 - Math.pow(1 - clamp(t / 0.6, 0, 1), 3);
  heavy(mine ? 'CHAMPIONS!' : 'TOURNAMENT CHAMPIONS', W / 2, 54, mine ? 60 : 46, FIRE, { edgeW: 7, maxW: W - 80 });
  drawTrophy(132, 300, 170 * k); drawTrophy(W - 132, 300, 170 * k);
  ctx.save(); ctx.translate(W / 2, 200); ctx.scale(k, k); badge(ch, 0, 0, 150); ctx.restore();
  heavy(teamName(ch).toUpperCase(), W / 2, 312, 44, fireOf(ch.primary === '#ffffff' ? ch.secondary : ch.primary), { edgeW: 6, maxW: 560 });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.beginPath(); ctx.roundRect(W / 2 - 270, 336, 540, mine ? 122 : 46, 8); ctx.fill();
  if (mine) {
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px Arial'; ctx.fillText('4 - 0  ·  YOU WON THE TOURNAMENT', W / 2, 350);
    tour.games.forEach((gm, i) => { ctx.fillStyle = '#c9d1d9'; ctx.font = '13px Arial';
      ctx.fillText(`${ROUND_NAMES[gm.r]}:  ${gm.mine}-${gm.theirs} vs ${teamName(C.teams[gm.opp])}`, W / 2, 378 + i * 20); });
  } else {
    const gm = tour.games[tour.games.length - 1];
    ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 14px Arial';
    if (gm) ctx.fillText(`Your ${teamName(C.teams[tour.me])} went out in the ${ROUND_NAMES[gm.r].toLowerCase()}, ${gm.mine}-${gm.theirs} to the ${teamName(C.teams[gm.opp])}.`, W / 2, 360);
  }
  if (t > 1 && Math.floor(performance.now() / 450) % 2) { ctx.fillStyle = '#ffd866'; ctx.font = 'bold 15px Arial'; ctx.fillText('ENTER — MAIN MENU', W / 2, H - 22); }
  ctx.textBaseline = 'alphabetic';
}

/* ================= 7c. SEASON ================= */
/* Pick a team, draft a new starting five under a salary cap from a pool of made-up prospects, then
   play (or sim) all 31 other teams once. One table, no conferences: the top 16 make the playoffs,
   best-of-3 series, four rounds. League leaders, team stats, standings, awards, and training points
   to spend on your players' ratings. The season saves itself in the browser after every change. */
let season = null;
const SEASON_BASE = 'franchise-hoopin-season-v1', SEASON_SLOTS = 3, LAST_SLOT_KEY = 'franchise-hoopin-last-slot';
const slotKey = i => (i ? SEASON_BASE + '-s' + (i + 1) : SEASON_BASE);
let SEASON_SLOT = (() => { try { return clamp(Number(localStorage.getItem(LAST_SLOT_KEY)) || 0, 0, SEASON_SLOTS - 1); } catch (e) { return 0; } })();
const curSeasonKey = () => slotKey(SEASON_SLOT);
function useSlot(i) { SEASON_SLOT = i; try { localStorage.setItem(LAST_SLOT_KEY, String(i)); } catch (e) { /* ignore */ } }
function slotInfo(i) { // a short summary of what's saved in a slot (null: empty)
  let sv = null; try { sv = JSON.parse(localStorage.getItem(slotKey(i))); } catch (e) { sv = null; }
  if (!sv || !sv.roster || !C.teams[sv.me]) return null;
  const R = sv.rec && sv.rec[sv.me] || { w: 0, l: 0 }, n = (sv.sched || []).length;
  const where = sv.phase === 'regular' ? `GAME ${Math.min((sv.day || 0) + 1, n)} OF ${n}` : sv.phase === 'playoffs' ? (PO_ROUNDS[sv.po && sv.po.round] || 'PLAYOFFS') : 'SEASON OVER';
  return { t: sv.me, rec: `${R.w}-${R.l}`, where, tp: sv.tp || 0, id: sv.id };
}
const SEASON_STATS = ['pts', 'reb', 'oreb', 'ast', 'stl', 'blk', 'to', 'fgm', 'fga', 'tpm', 'ftm', 'fta', 'tpa'];
const SEASON_CAP = 120;
const pkey = (t, i) => t + ':' + i;
const PO_ROUNDS = ['FIRST ROUND', 'SECOND ROUND', 'SEMIFINALS', 'THE FINALS'];
const SEASON_TABS = ['HOME', 'STANDINGS', 'LEADERS', 'TEAM STATS', 'TRAINING', 'AWARDS', 'PLAYOFFS', 'TRADES', 'FREE AGENTS'];
const SURNAMES = ['Abara', 'Bellamy', 'Castellano', 'Dorsey', 'Ekwueme', 'Farrow', 'Galloway', 'Hollis', 'Ibarra', 'Jessup',
  'Kamara', 'Lindqvist', 'Mensah', 'Navarro', 'Okoro', 'Pruitt', 'Quarles', 'Rasheed', 'Sutton', 'Thibault', 'Ueda', 'Vance',
  'Whitlock', 'Yarrow', 'Achebe', 'Brightwater', 'Cuevas', 'Delacroix', 'Eze', 'Fairchild', 'Grimsby', 'Haddad', 'Iwu',
  'Jovic', 'Kessler', 'Lockhart', 'Mwangi', 'Nakamura', 'Oduya', 'Pemberton', 'Ramos', 'Strand', 'Tolliver', 'Underhill',
  'Varga', 'Wardell', 'Yeager', 'Asante', 'Bramble', 'Coleman', 'Duvall', 'Everly', 'Fofana', 'Gaines', 'Holloway', 'Idowu',
  'Kingsley', 'Larkin', 'Moreau', 'Nwosu', 'Osterman', 'Pryce', 'Redd', 'Salazar', 'Tran', 'Villanueva', 'Winslow', 'Zamora'];
const SKINS = ['#f0cbb0', '#e8be9e', '#c98f66', '#b9805a', '#a8734d', '#8d5a3b', '#70452d', '#5c3a26', '#4f3120', '#3f2618'];
// how each position leans, rating by rating (RATINGS.KEYS order), around the prospect's quality
const POS_LEAN = [
  [0.5, 0, 0.5, -3, 0.5, 0.3, 1.5, 1.5, 0.5, -2, 0.5, -1.5, -3, -3.5, 1.2, -2.5, 0.8],
  [1, 0.5, 0.5, -2, 0.3, 0.3, 0, 0.8, 0, -1, 0.5, -1, -2.5, -3, 1, -2, 0.5],
  [0, 0.3, 0, -0.5, 0, 0.5, -0.5, 0, 0, 0.5, 0.5, 0, -0.5, -1, 0.3, 0, 0],
  [-1.5, 0, -0.5, 1, -0.5, -0.5, -1.5, -1.5, 0, 1, 0, 1, 1.5, 1, -0.5, 1.5, -0.3],
  [-3, -1, -1.5, 2, -1, -1, -2.5, -3, 0, 1.5, -0.5, 1.5, 2.5, 2, -1.5, 2.5, -0.7],
];
const avgOf = (s, k) => (s && s.gp ? s[k] / s.gp : 0);
const pdOf = key => { const [t, i] = key.split(':').map(Number); return C.teams[t].players[i]; };
const teamOfKey = key => Number(key.split(':')[0]);
const money = v => (v < 0 ? '-$' : '$') + Math.abs(v) + 'M'; // salaries and the cap are in millions
const priceOf = (pd, i) => Math.max(4, Math.round(4 + (RATINGS.ovr(pd, i) - 5) * 9));
const trainCost = v => (v < 6 ? 1 : v < 8 ? 2 : v < 9 ? 3 : 4);
const hasSeasonSave = () => { try { for (let i = 0; i < SEASON_SLOTS; i++) if (localStorage.getItem(slotKey(i))) return true; } catch (e) { /* ignore */ } return false; };

function makeProspect(i, q, used) {
  const pd = {};
  let name, sur, first, tries = 0;
  do {
    const big = window.NAMES && Math.random() < 0.65; // most from the big lists; the rest from the game's own (the foreign names too)
    sur = big ? NAMES.last[Math.floor(rand(NAMES.last.length))] : SURNAMES[Math.floor(rand(SURNAMES.length))];
    const from = ORIGIN_OF[sur], pool = from && Math.random() < 0.75 ? FIRST_BY[from] : window.NAMES ? NAMES.first : FIRST_BY.us;
    first = pool[Math.floor(rand(pool.length))]; name = first[0] + '. ' + sur;
  } while ((used.has(name) || used.has(sur) || (window.NAMES && NAMES.isReal(first, sur))) && ++tries < 400);
  used.add(name); used.add(sur); pd.name = name; pd.first = first;
  const KEYS = RATINGS.KEYS, spikes = new Set(), weak = new Set();
  const lean = POS_LEAN[i], good = KEYS.filter((k, n) => lean[n] >= 0.5);
  while (spikes.size < 2) spikes.add(good[Math.floor(rand(good.length))]);
  while (weak.size < 2) { const k = KEYS[Math.floor(rand(KEYS.length))]; if (!spikes.has(k)) weak.add(k); }
  KEYS.forEach((k, n) => { pd[k] = clamp(Math.round(q + lean[n] + rand(-1, 1) + (spikes.has(k) ? rand(1.2, 2.4) : 0) - (weak.has(k) ? rand(1, 2) : 0)), 1, 10); });
  pd.skin = SKINS[Math.floor(rand(SKINS.length))];
  if (i >= 3 && Math.random() < 0.35) pd.build = 'lanky'; else if (Math.random() < 0.4) pd.build = 'regular';
  pd.num = Math.floor(rand(56));
  RATINGS.fill(pd, i);
  return pd;
}
function makeDraftPool() {
  const used = new Set(C.teams.flatMap(t => t.players.map(p => p.name))), pool = [];
  for (let i = 0; i < 5; i++) {
    const qs = [rand(7.6, 8.3), rand(7.1, 7.7), rand(6.7, 7.3), rand(6.3, 6.9), rand(5.9, 6.5), rand(5.4, 6.1)];
    pool.push(qs.map(q => makeProspect(i, q, used)).sort((a, b) => RATINGS.ovr(b, i) - RATINGS.ovr(a, i)));
  }
  return pool;
}
function makeSchedule(n) { // round robin (circle method): n-1 days, everybody plays once a day
  const ids = [...Array(n).keys()], days = [];
  for (let r = 0; r < n - 1; r++) {
    const day = [];
    for (let k = 0; k < n / 2; k++) { const a = ids[k], b = ids[n - 1 - k]; day.push((r + k) % 2 ? [a, b] : [b, a]); }
    days.push(day); ids.splice(1, 0, ids.pop());
  }
  for (let i = days.length - 1; i > 0; i--) { const j = Math.floor(rand(i + 1)); [days[i], days[j]] = [days[j], days[i]]; }
  return days;
}

/* ----- starting, saving, loading ----- */
function startSeason() { // from the season setup screen: on to the draft
  const n = C.teams.length;
  season = { v: 1, me: menu.home, myJ: menu.homeJ, mins: menu.mins, diff: menu.diff, phase: 'draft',
    pool: makeDraftPool(), picks: [null, null, null, null, null], roster: null, boost: {}, ovr0: {},
    sched: makeSchedule(n % 2 ? n - 1 : n), day: 0, rec: C.teams.map(() => ({ w: 0, l: 0, pf: 0, pa: 0, strk: 0 })),
    ps: {}, tp: 6, log: [], po: null, awards: null, news: [], id: Date.now() };
  mode = 'sdraft'; PR.dc = 0; PR.dr = 0; PR.dt = 0; PR.dmsg = null; PR.quitAsk = false;
}
function seasonSave() {
  if (!season || season.phase === 'draft') return;
  const strip = (k, v) => ((k[0] === '_' && k !== '_i' && k !== '_hair') || k === 'applied' || k === 'orig' || k === 'origL' || k === 'playing' ? undefined : v);
  try { localStorage.setItem(curSeasonKey(), JSON.stringify(season, strip)); } catch (e) { console.warn('Franchise Hoopin: could not save the season', e); }
}
function applyBoosts(sign) { // CPU players' training gains live in season.boost
  for (const key in season.boost) { const pd = pdOf(key); for (const k in season.boost[key]) pd[k] = clamp(pd[k] + sign * season.boost[key][k], 1, 10); }
}
function enterSeason() { // put your drafted five and the league's gains into the teams
  if (season.applied) return;
  season.orig = C.teams[season.me].players;
  if (season.league) {
    season.league[season.me] = season.roster; season.origL = C.teams.map(t => t.players);
    C.teams.forEach((t, ti) => { t.players = season.league[ti]; t.players.forEach((pd, i) => RATINGS.fill(pd, i)); });
  } else C.teams[season.me].players = season.roster;
  if (window.HAIR) HAIR.assign([{ players: season.roster }]);
  if (!season.league) applyBoosts(1);
  season.applied = true; RANKS = null;
  Object.assign(menu, { mins: season.mins, diff: season.diff });
}
function leaveSeason() { // back to the league as it ships (the save stays)
  if (!season) return;
  if (season.applied) {
    if (season.league) C.teams.forEach((t, ti) => { t.players = season.origL[ti]; }); else applyBoosts(-1);
    C.teams[season.me].players = season.orig; season.applied = false; RANKS = null;
  }
  season = null;
}
function loadSeason() {
  try { season = JSON.parse(localStorage.getItem(curSeasonKey())); } catch (e) { season = null; }
  if (!season || !season.roster) { season = null; return false; }
  delete season.applied; delete season.orig; season.playing = false; if (season.xpNews && season.xpNews.rows.some(r => !r.parts)) season.xpNews = null; // from the old level-up version if (!season.id) season.id = Date.now();
  season.roster.forEach((pd, i) => RATINGS.fill(pd, i));
  enterSeason(); goHub(); return true;
}
function goHub(tab) { mode = 'season'; PR.st = tab ?? PR.st ?? 0; PR.sa = 0; PR.sl = PR.sl || 0; PR.ss = 0; PR.tpk = PR.tpk || 0; PR.trk = PR.trk || 0; PR.sT = 0; PR.quitAsk = false; PR.tUp = null; PR.tmsg = null; PR.kit = null; PR.sch = null; PR.prof = null; PR.prev = null; PR.team = null; PR.pc = null; PR.simAsk = null; }

/* ----- the draft ----- */
function draftRoom() { return SEASON_CAP - season.picks.reduce((s, pd, i) => s + (pd ? priceOf(pd, i) : 0), 0); }
function draftTapPos(i) { PR.quitAsk = false; if (PR.dc !== i || PR.dr === 6) { PR.dc = i; if (PR.dr === 6) PR.dr = PR.dLast || 0; PR.dAt = PR.dt; SFX.menu(); } }
function draftTapCard(r) { // first tap: look at him; tap him again: draft him (or let him go)
  PR.quitAsk = false;
  if (PR.dr === r) { pressed.Enter = true; return; }
  PR.dr = r; PR.dAt = PR.dt; SFX.menu();
}
function updateDraft(dt) {
  PR.dt += dt;
  const S = season;
  if (PR.dr < 6 && (hit('left') || hit('right'))) { PR.dr = (PR.dr + (hit('right') ? 1 : 5)) % 6; PR.dAt = PR.dt; SFX.menu(); }
  if (hit('up')) { if (PR.dr === 6) PR.dr = PR.dLast || 0; else if (PR.dc > 0) PR.dc--; SFX.menu(); }
  if (hit('down')) { if (PR.dc < 4) PR.dc++; else if (PR.dr < 6) { PR.dLast = PR.dr; PR.dr = 6; } SFX.menu(); }
  if (backKey()) { if (PR.quitAsk) { season = null; goMain(); return; } PR.quitAsk = true; SFX.menu(); return; }
  if (PR.quitAsk && (pressed.Enter || pressed.Space || hit('left') || hit('right') || hit('up') || hit('down'))) { PR.quitAsk = false; return; }
  if (!confirmKey()) return;
  if (PR.dr === 6) { // START THE SEASON
    if (S.picks.some(p => !p)) { PR.dmsg = ['Pick a player at every position first', PR.dt]; SFX.menu(); return; }
    if (draftRoom() < 0) { PR.dmsg = ['Your five is over the cap', PR.dt]; SFX.menu(); return; }
    SFX.swish();
    S.roster = S.picks; delete S.pool; delete S.picks; S.phase = 'regular';
    const nums = new Set(); S.roster.forEach(pd => { while (nums.has(pd.num)) pd.num = (pd.num + 7) % 56; nums.add(pd.num); }); // no two the same
    enterSeason();
    C.teams.forEach((t, ti) => t.players.forEach((pd, i) => { S.ovr0[pkey(ti, i)] = RATINGS.ovr(pd, i); }));
    seasonSave(); goHub(0); return;
  }
  const pd = S.pool[PR.dc][PR.dr], i = PR.dc;
  if (S.picks[i] === pd) { S.picks[i] = null; SFX.menu(); return; } // take him back
  const room = draftRoom() + (S.picks[i] ? priceOf(S.picks[i], i) : 0);
  if (priceOf(pd, i) > room) { PR.dmsg = [`Over the cap: ${money(priceOf(pd, i))} and you have ${money(room)} for a ${POS[i]}`, PR.dt]; SFX.menu(); return; }
  S.picks[i] = pd; SFX.swish();
  if (S.picks.every(Boolean)) { PR.dLast = PR.dr; PR.dr = 6; } else { PR.dc = S.picks.findIndex(p => !p); }
}
function drawRatingGrid(pd, x, y, cols, cw, rh) { // all 17 ratings, colored
  RATINGS.KEYS.forEach((k, n) => {
    const cx = x + (n % cols) * cw, cy = y + Math.floor(n / cols) * rh;
    ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText(RATINGS.LABEL[k], cx, cy);
    ctx.textAlign = 'right'; ctx.fillStyle = rateCol(pd[k]); ctx.font = 'bold 13px Consolas, monospace'; ctx.fillText(String(pd[k]), cx + cw - 12, cy);
  });
}
const topSkill = pd => RATINGS.KEYS.reduce((a, k) => (pd[k] > pd[a] ? k : a), 'three');
function drawDraft() {
  const S = season, me = C.teams[S.me], col = kit(me, S.myJ), room = draftRoom(), t = performance.now() / 1000;
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0e1420'); bg.addColorStop(1, '#2a1a0e'); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  goldBar(0, 34); heavy('THE DRAFT', W / 2, 17, 28, ['#fff3c4', '#ff9d1a', '#c84a00'], { edgeW: 4 });
  badge(me, 30, 17, 26, false);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold 14px Arial';
  ctx.fillStyle = '#c9d1d9'; ctx.fillText(`Build the ${teamName(me)}: one player at every position, all under the ${money(SEASON_CAP)} cap.`, W / 2 - 60, 50);
  ctx.fillStyle = room < 0 ? '#ff5a4a' : '#3ddc84'; ctx.font = 'bold 15px Arial'; ctx.fillText(`CAP LEFT  ${money(room)}`, W - 84, 50);
  // left: the five positions (your pick in each) and START THE SEASON
  const ready = S.picks.every(Boolean);
  for (let i = 0; i < 5; i++) {
    const y = 66 + i * 46, sel = PR.dc === i && PR.dr < 6, q = S.picks[i];
    ctx.fillStyle = sel ? '#ff9a12' : q ? 'rgba(61,220,132,.18)' : 'rgba(255,255,255,.06)';
    ctx.beginPath(); ctx.moveTo(26, y); ctx.lineTo(176, y); ctx.lineTo(170, y + 40); ctx.lineTo(20, y + 40); ctx.closePath(); ctx.fill();
    if (sel) { ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.textAlign = 'left'; ctx.fillStyle = sel ? '#1a0e02' : '#ff6ad5'; ctx.font = 'italic 900 16px "Arial Black", Arial'; ctx.fillText(POS[i], 32, y + 20);
    ctx.fillStyle = sel ? '#1a0e02' : q ? '#fff' : '#6a7482'; ctx.font = 'bold 11px Arial'; ctx.fillText(q ? lastName(q.name).toUpperCase().slice(0, 11) : '— empty —', 72, y + 14);
    if (q) { ctx.fillStyle = sel ? '#1a0e02' : rateCol(RATINGS.ovr(q, i)); ctx.fillText(`${RATINGS.ovr(q, i).toFixed(1)}   ${money(priceOf(q, i))}`, 72, y + 29); }
    tapZone(16, y - 2, 164, 44, () => draftTapPos(i));
  }
  const by = 66 + 5 * 46 + 4, bsel = PR.dr === 6;
  ctx.fillStyle = bsel ? (ready ? '#ff9d1a' : '#5a4a3a') : 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.roundRect(20, by, 156, 40, 12); ctx.fill();
  if (bsel) { ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 2; ctx.stroke(); }
  heavy('START', 98, by + 13, 15, ready ? ['#fff', '#fff3c4'] : ['#9aa4b2', '#6a7482'], { edgeW: 3, shadow: false });
  tapZone(16, by - 2, 164, 44, () => { PR.quitAsk = false; if (PR.dr < 6) PR.dLast = PR.dr; PR.dr = 6; pressed.Enter = true; });
  heavy('THE SEASON', 98, by + 29, 12, ready ? ['#fff', '#fff3c4'] : ['#9aa4b2', '#6a7482'], { edgeW: 3, shadow: false });
  // right: this position's prospects as a strip of cards
  const i = PR.dc, since = cardIntro('draft' + i), cw = 136, ch = 236, step = 126, x0 = 190, y0 = 66;
  const order = [0, 1, 2, 3, 4, 5].filter(r => r !== PR.dr).concat(PR.dr < 6 ? [PR.dr] : []);
  for (const r of order) {
    const pd = S.pool[i][r], sel = r === PR.dr, mine = S.picks[i] === pd, price = priceOf(pd, i);
    const afford = mine || price <= room + (S.picks[i] ? priceOf(S.picks[i], i) : 0);
    const intro = clamp((since - 0.06 * r) / 0.36, 0, 1), e = 1 - Math.pow(1 - intro, 3); if (e <= 0) continue;
    const pop = sel ? 1 - Math.pow(1 - clamp((PR.dt - (PR.dAt || 0)) * 6, 0, 1), 3) : 0, kk = 1 + pop * 0.08;
    ctx.save(); ctx.globalAlpha = e; ctx.translate(x0 + r * step + cw / 2 + (1 - e) * 80, y0 + ch / 2 - pop * 8); ctx.scale(kk, kk); ctx.translate(-cw / 2, -ch / 2);
    stripCard(pd, i, me, col, 0, 0, cw, ch, sel, t, false, { price, afford, mine, dim: !afford && !sel, pose: CARD_POSES[(r * 2 + i) % CARD_POSES.length] });
    ctx.restore();
    tapZone(x0 + r * step, y0, sel ? cw : step, ch, () => draftTapCard(r));
  }
  // bottom: the prospect under the cursor
  const py = 318, pd = PR.dr < 6 ? S.pool[i][PR.dr] : null;
  panel(190, py, 750, 196, null);
  if (pd) {
    const price = priceOf(pd, i), afford = S.picks[i] === pd || price <= room + (S.picks[i] ? priceOf(S.picks[i], i) : 0);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.font = 'italic 900 18px "Arial Black", Arial'; ctx.fillText(fullName(pd).toUpperCase(), 206, py + 22);
    ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 13px Arial';
    ctx.fillText(`${POS[i]}  ·  OVR ${RATINGS.ovr(pd, i).toFixed(1)}  ·  ${SPECIALTY[topSkill(pd)]}  ·  H: ${heightText(pd, i)}`, 206, py + 46);
    ctx.textAlign = 'right'; ctx.fillStyle = afford ? '#3ddc84' : '#ff5a4a'; ctx.font = 'italic 900 24px "Arial Black", Arial'; ctx.fillText(money(price), 924, py + 24);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText(S.picks[i] === pd ? 'ON YOUR TEAM' : afford ? 'SALARY' : 'SALARY — over your cap', 924, py + 48);
    ctx.textBaseline = 'alphabetic';
    drawRatingGrid(pd, 206, py + 82, 6, 120, 22);
    if (afford || S.picks[i] === pd) hubTile(S.picks[i] === pd ? 'LET HIM GO' : 'DRAFT HIM', 776, py + 146, 150, 38, S.picks[i] !== pd, () => { PR.quitAsk = false; pressed.Enter = true; }, 13);
  } else {
    ctx.textAlign = 'left'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 15px Arial';
    ctx.fillText(ready ? (room < 0 ? 'Your five is over the cap. Let someone go.' : 'Your five is set. Tap START or press Enter.') : 'Fill every position to start.', 206, py + 34);
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const m = PR.dmsg && PR.dt - PR.dmsg[1] < 2 ? PR.dmsg[0] : null;
  ctx.fillStyle = m ? '#ff6a5a' : '#8b95a5'; ctx.font = m ? 'bold 13px Arial' : '12px Arial';
  if (PR.quitAsk) { ctx.fillStyle = '#ff6a5a'; ctx.font = 'bold 13px Arial'; }
  ctx.fillText(PR.quitAsk ? 'Esc again — quit the draft (it is not saved)     any other key — stay' : m || 'Tap a position, then tap a player (tap again to draft)    ↑↓ ←→ Enter also work    Esc — quit', W / 2, H - 12);
  ctx.textBaseline = 'alphabetic';
}

/* ----- simulated games and their box scores ----- */
function allocInt(tot, ws) {
  const s = ws.reduce((a, b) => a + b, 0) || 1, out = ws.map(x => Math.floor(tot * x / s));
  let r = tot - out.reduce((a, b) => a + b, 0);
  while (r-- > 0) { let u = rand(s), k = 0; while (k < ws.length - 1 && (u -= ws[k]) > 0) k++; out[k]++; }
  return out;
}
function simBox(t, pts, opp) { // a believable stat line for each of team t's five
  const ps = C.teams[t].players, J = () => rand(0.65, 1.35);
  const P = allocInt(pts, ps.map(pd => Math.pow(pd.three * 0.3 + pd.mid * 0.3 + pd.inside * 0.2 + pd.layup * 0.15 + pd.dunk * 0.1 + pd.handle * 0.1, 2.2) * J()));
  const reb = allocInt(Math.round(pts * 0.46 * rand(0.85, 1.15)), ps.map(pd => Math.pow(pd.reb + pd.oreb * 0.4, 1.6) * J()));
  const ast = allocInt(Math.round(pts * 0.21 * rand(0.8, 1.2)), ps.map(pd => Math.pow(pd.pass * 0.75 + pd.iq * 0.25, 2) * J()));
  const stl = allocInt(Math.round(opp * 0.07 * rand(0.6, 1.4)), ps.map(pd => Math.pow(pd.steal, 2) * J()));
  const blk = allocInt(Math.round(opp * 0.055 * rand(0.6, 1.4)), ps.map(pd => Math.pow(pd.block, 2.3) * J()));
  const to = allocInt(Math.round(pts * 0.09 * rand(0.6, 1.4)), ps.map(pd => (12 - pd.handle + pd.pass * 0.3) * J()));
  return ps.map((pd, i) => {
    const p = P[i], tpm = Math.round(p * clamp((pd.three - 3) * 0.075, 0.03, 0.55) / 3 * rand(0.7, 1.3));
    let ftm = Math.round(p * 0.13), rest = p - tpm * 3 - ftm;
    if (rest < 0) { ftm += rest; rest = 0; } if (rest % 2) { ftm++; rest--; }
    const tpa = Math.max(tpm, Math.round(tpm / clamp(0.26 + (pd.three - 5) * 0.025 + rand(-0.05, 0.05), 0.18, 0.5)) + (pd.three >= 6 && !tpm && Math.random() < 0.5 ? 1 : 0));
    const fgm = rest / 2 + tpm, fga = Math.max(fgm, tpa + rest / 2, Math.round(fgm / clamp(0.4 + (pd.mid + pd.inside - 10) * 0.012 + rand(-0.06, 0.06), 0.3, 0.7)));
    return { pts: p, reb: reb[i], oreb: Math.round(reb[i] * clamp(pd.oreb / 25, 0.1, 0.4)), ast: ast[i], stl: stl[i], blk: blk[i], to: to[i],
      fgm, fga, tpm, tpa, ftm, fta: Math.max(ftm, Math.round(ftm / (0.5 + pd.ft * 0.04))) };
  });
}
function addBox(t, box, into) {
  box.forEach((b, i) => {
    const k = pkey(t, i), s = into[k] || (into[k] = { gp: 0 });
    s.gp++; for (const st of SEASON_STATS) s[st] = (s[st] || 0) + (b[st] || 0);
  });
}
// one game between a (home) and b. mine: [a's score, b's score, a's box, b's box] from a game you played
function seasonGame(a, b, mine) {
  let sa, sb, ba, bb;
  if (mine) [sa, sb, ba, bb] = mine;
  else { [sa, sb] = simGame(a, b); if (Math.random() < 0.55 && sa < sb && sb - sa < 4) { const x = sa; sa = sb; sb = x; } /* home court */ ba = simBox(a, sa, sb); bb = simBox(b, sb, sa); }
  return { a, b, sa, sb, ba, bb };
}
function recordRegular(r) {
  const S = season;
  for (const [t, s1, s2, box] of [[r.a, r.sa, r.sb, r.ba], [r.b, r.sb, r.sa, r.bb]]) {
    const R = S.rec[t], won = s1 > s2;
    if (won) R.w++; else R.l++; R.pf += s1; R.pa += s2;
    R.strk = won ? Math.max(1, R.strk + 1) : Math.min(-1, R.strk - 1);
    addBox(t, box, S.ps);
  }
}
/* ----- XP from games: after every game of yours each player's XP goes into a few of the ratings he
   actually used that night (hit threes -> 3PT, crashed the boards -> REB/ORB, dimes -> PAS/HND/IQ ...),
   the same per-rating XP practice fills (addXP): fill a bar and that rating goes up ----- */
function xpOfGame(o, won) {
  const v = 10 + (won ? 15 : 0) + o.pts * 0.8 + o.reb * 1.2 + (o.oreb || 0) * 0.5 + o.ast * 1.6 + o.stl * 2.5 + o.blk * 2.5 + (o.tpm || 0) * 0.5 - o.to;
  return Math.round(clamp(v * 1.5 * (season.po ? 1.25 : 1), 6, 140)); // x1.5: a stat goes up every few games, not once a season
}
function xpTargets(pd, o) { // what he did -> which ratings it can feed, and how much each leans
  const two = Math.max(0, (o.fgm || 0) - (o.tpm || 0)), w = {};
  const add = (k, v) => { if (v > 0 && pd[k] < 10) w[k] = (w[k] || 0) + v; };
  add('three', (o.tpm || 0) * 3); add('mid', two * 0.9); add('layup', two * 0.7); add('inside', two * 0.6); add('dunk', two * 0.4); add('ft', (o.ftm || 0) * 0.8);
  add('reb', o.reb); add('oreb', (o.oreb || 0) * 1.5); add('pass', o.ast * 1.5); add('handle', o.ast * 0.7); add('iq', o.ast * 0.5);
  add('steal', o.stl * 3); add('perim', o.stl * 1.5); add('block', o.blk * 3);
  if (!Object.keys(w).length) { add('stamina', 1); add('iq', 1); add('speed', 1); } // a quiet night still counts for something
  return w;
}
function pickXP(pd, o) { // a few of the ratings he used, picked at random, weighted by how much he did it
  const w = xpTargets(pd, o), picks = [];
  let keys = Object.keys(w); const n = Math.min(keys.length, 2 + (Math.random() < 0.5 ? 1 : 0));
  while (picks.length < n) {
    let x = rand(keys.reduce((a, k) => a + w[k], 0)), k = keys[keys.length - 1];
    for (const q of keys) { x -= w[q]; if (x <= 0) { k = q; break; } }
    picks.push(k); keys = keys.filter(q => q !== k);
  }
  return [w, picks];
}
/* The CPU teams grow the same way: after every game their players' XP goes into the ratings they used,
   plus a bit from their own practice (a rating he's working on: mid-range ones the most, maxed ones never). */
const CPU_TRAIN_XP = 6; // per game; with game XP that is ~6-7 rating points a player a season
function cpuGameXP(r) {
  const S = season; ensureLeague();
  [[r.a, r.ba, r.sa > r.sb], [r.b, r.bb, r.sb > r.sa]].forEach(([t, box, won]) => {
    if (t === S.me || !box) return;
    C.teams[t].players.forEach((pd, i) => {
      const o = box[i]; let ups = 0;
      if (o) {
        const total = xpOfGame(o, won), [w, picks] = pickXP(pd, o), sw = picks.reduce((a, k) => a + w[k], 0) || 1;
        for (const k of picks) ups += addXP(pd, k, Math.max(1, Math.round(total * w[k] / sw)));
      }
      const open = RATINGS.KEYS.filter(k => pd[k] < 10);
      if (open.length) { // practice
        const wt = k => (pd[k] >= 4 && pd[k] <= 8 ? 2 : 1), tot = open.reduce((a, k) => a + wt(k), 0);
        let x = rand(tot), k = open[open.length - 1]; for (const q of open) { x -= wt(q); if (x <= 0) { k = q; break; } }
        ups += addXP(pd, k, CPU_TRAIN_XP);
      }
      if (ups) RANKS = null;
    });
  });
}
function gainXP(r) { // after any game of yours
  const S = season, home = r.a === S.me, box = home ? r.ba : r.bb, won = home ? r.sa > r.sb : r.sb > r.sa;
  const N = S.xpNews = S.xpNews || { games: 0, rows: [] }; N.games++;
  C.teams[S.me].players.forEach((pd, i) => {
    const o = box[i]; if (!o) return;
    const total = xpOfGame(o, won), [w, picks] = pickXP(pd, o);
    const sw = picks.reduce((a, k) => a + w[k], 0) || 1;
    let row = N.rows.find(x => x.name === pd.name); if (!row) N.rows.push(row = { i, name: pd.name, gain: 0, parts: {}, ups: [] });
    row.i = i; row.gain += total;
    for (const k of picks) {
      const amt = Math.max(1, Math.round(total * w[k] / sw)), from = pd[k], up = addXP(pd, k, amt);
      row.parts[k] = (row.parts[k] || 0) + amt;
      if (up) { row.ups.push([k, from, pd[k]]); RANKS = null; }
    }
  });
}
function updateXpPop() {
  if (confirmKey() || backKey() || PR.xpTap) { PR.xpTap = false; season.xpNews = null; seasonSave(); SFX.menu(); }
}
function drawXpPop() {
  const S = season, N = S.xpNews, me = C.teams[S.me], col = kit(me, S.myJ), t = PR.sT || 0;
  ctx.fillStyle = 'rgba(10,4,0,.82)'; ctx.fillRect(0, 0, W, H);
  tapZone(0, 0, W, H, () => { PR.xpTap = true; });
  panel(110, 64, 740, 420, null);
  heavy('PLAYER PROGRESS', W / 2, 96, 28, FIRE, { edgeW: 4, shadow: false });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 13px Arial';
  ctx.fillText(N.games > 1 ? `XP from your last ${N.games} games` : 'XP from the game', W / 2, 124);
  N.rows.forEach((row, n) => {
    const pd = me.players[row.i]; if (!pd || pd.name !== row.name) return;
    const y = 142 + n * 62;
    ctx.fillStyle = row.ups.length ? 'rgba(82,242,58,.1)' : 'rgba(255,255,255,.04)'; ctx.beginPath(); ctx.roundRect(130, y, 700, 56, 8); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.roundRect(136, y + 4, 48, 48, 6); ctx.clip(); portrait(pd, col, 136, y + 4, 48, 48); ctx.restore();
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = 'bold 16px Arial'; fitText(fullName(pd).toUpperCase(), 196, y + 18, 190);
    ctx.fillStyle = '#ffd23a'; ctx.font = 'italic 900 15px "Arial Black", Arial'; ctx.fillText(`+${row.gain} XP`, 196, y + 40);
    if (row.ups.length) { ctx.fillStyle = '#52f23a'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillText('UP!', 300, y + 40); }
    // where it went: a little bar per rating, filling toward his next point
    Object.keys(row.parts || {}).sort((p, q) => (row.ups.some(u => u[0] === q) - row.ups.some(u => u[0] === p)) || row.parts[q] - row.parts[p]).slice(0, 4).forEach((k, m) => {
      const x = 400 + m * 108, v = pd[k], need = xpNeed(v), fx = v >= 10 ? 1 : clamp(xpOf(pd, k) / need, 0, 1), e = clamp((t - n * 0.08 - m * 0.05) / 0.5, 0, 1);
      const upd = row.ups.filter(u => u[0] === k), hi = upd.length > 0;
      ctx.fillStyle = hi ? 'rgba(82,242,58,.18)' : 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.roundRect(x, y + 6, 100, 44, 6); ctx.fill();
      ctx.fillStyle = hi ? '#52f23a' : '#e6e9ee'; ctx.font = 'bold 12px Arial'; ctx.fillText(`${RATINGS.LABEL[k]} ${hi ? upd[0][1] + '→' + v : v}`, x + 8, y + 18);
      ctx.textAlign = 'right'; ctx.fillStyle = '#ffd23a'; ctx.font = 'bold 11px Arial'; ctx.fillText(`+${row.parts[k]}`, x + 94, y + 18); ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.roundRect(x + 8, y + 30, 84, 8, 4); ctx.fill();
      ctx.fillStyle = hi ? '#52f23a' : '#38d6ff'; ctx.beginPath(); ctx.roundRect(x + 8, y + 30, Math.max(3, 84 * fx * e), 8, 4); ctx.fill();
      ctx.fillStyle = '#8b95a5'; ctx.font = '9px Arial'; ctx.fillText(v >= 10 ? 'MAXED' : `${xpOf(pd, k)}/${need}`, x + 8, y + 45);
    });
  });
  hubTile('CONTINUE', W / 2 - 100, 452, 200, 44, true, () => { PR.xpTap = true; }, 17);
  ctx.textBaseline = 'alphabetic';
}
function myResult(r) { // your view of a game: [you, them, opponent, home?]
  const home = r.a === season.me; return { day: season.day, opp: home ? r.b : r.a, mine: home ? r.sa : r.sb, theirs: home ? r.sb : r.sa, home, po: !!season.po };
}
// a day of the regular season; mine = the game you played, if you did
const packBox = box => box.map(o => SEASON_STATS.map(k => o[k] || 0));
function regularDay(mine) {
  const S = season, day = S.sched[S.day];
  (S.res = S.res || [])[S.day] = [];
  for (const [a, b] of day) {
    const r = seasonGame(a, b, (a === S.me || b === S.me) && mine ? mine : null);
    recordRegular(r); notePerfs(r);
    S.res[S.day].push([r.a, r.b, r.sa, r.sb, packBox(r.ba), packBox(r.bb)]);
    if (a === S.me || b === S.me) { const m = myResult(r); S.log.push(m); S.tp += 2 + (m.mine > m.theirs ? 1 : 0); gainXP(r); }
    cpuGameXP(r);
  }
  flushPerfs(false);
  S.day++;
  if (S.day >= S.sched.length) endRegular(); else aiMarket();
}
const winPct = R => (R.w + R.l ? R.w / (R.w + R.l) : 0);
function standings() {
  return C.teams.map((t, i) => i).sort((x, y) => {
    const a = season.rec[x], b = season.rec[y];
    return winPct(b) - winPct(a) || (b.w - a.w) || ((b.pf - b.pa) - (a.pf - a.pa));
  });
}

/* ----- awards ----- */
function awardPool() {
  const S = season, minGp = Math.max(1, Math.floor(S.day * 0.5)), out = [];
  for (const k in S.ps) { const s = S.ps[k]; if (s.gp >= minGp) out.push(k); }
  return out;
}
const lineOf = s => `${avgOf(s, 'pts').toFixed(1)} PTS  ·  ${avgOf(s, 'reb').toFixed(1)} REB  ·  ${avgOf(s, 'ast').toFixed(1)} AST`;
const mvpS = k => { const s = season.ps[k]; return avgOf(s, 'pts') + avgOf(s, 'reb') * 0.8 + avgOf(s, 'ast') + avgOf(s, 'stl') * 1.5 + avgOf(s, 'blk') * 1.5 + winPct(season.rec[teamOfKey(k)]) * 15; };
const dpoyS = k => { const s = season.ps[k], pd = pdOf(k); return avgOf(s, 'stl') * 3 + avgOf(s, 'blk') * 3 + avgOf(s, 'reb') * 0.5 + (pd.perim + pd.steal + pd.block) / 3 * 0.6 + winPct(season.rec[teamOfKey(k)]) * 4; };
const mipGain = k => RATINGS.ovr(pdOf(k), Number(k.split(':')[1])) - (season.ovr0[k] ?? 0);
// the race for each award: who leads, and the four behind him
const AWARD_RACES = [
  ['MVP', 'MVP RACE', mvpS, k => `${fmt1(avgOf(season.ps[k], 'pts'))} / ${fmt1(avgOf(season.ps[k], 'reb'))} / ${fmt1(avgOf(season.ps[k], 'ast'))}`, 'PTS / REB / AST'],
  ['DPOY', 'DEFENSIVE PLAYER', dpoyS, k => `${fmt1(avgOf(season.ps[k], 'stl'))} STL  ${fmt1(avgOf(season.ps[k], 'blk'))} BLK`, 'steals + blocks'],
  ['MIP', 'MOST IMPROVED', k => mipGain(k) + avgOf(season.ps[k], 'pts') * 0.01, k => `OVR ${mipGain(k) >= 0 ? '+' : ''}${mipGain(k).toFixed(1)}`, 'OVR gained this season'],
  ['PTS', 'SCORING TITLE', k => avgOf(season.ps[k], 'pts'), k => `${fmt1(avgOf(season.ps[k], 'pts'))} PPG`, 'points a game'],
  ['REB', 'REBOUNDING TITLE', k => avgOf(season.ps[k], 'reb'), k => `${fmt1(avgOf(season.ps[k], 'reb'))} RPG`, 'rebounds a game'],
  ['AST', 'ASSISTS TITLE', k => avgOf(season.ps[k], 'ast'), k => `${fmt1(avgOf(season.ps[k], 'ast'))} APG`, 'assists a game'],
];
function awardRace(score) { return awardPool().sort((a, b) => score(b) - score(a)).slice(0, 5); }
const keyTI = k => [teamOfKey(k), Number(k.split(':')[1])];
function drawRaceBox(R, x, y, w, h) { // tap anyone in it for his profile (←→ walks the race)
  const [, title, score, val, note] = R, S = season, top = awardRace(score), t = performance.now() / 1000;
  panel(x, y, w, h, title);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right'; ctx.fillStyle = '#8b95a5'; ctx.font = '11px Arial'; ctx.fillText(note, x + w - 10, y + 13);
  if (!top.length) { ctx.textAlign = 'center'; ctx.fillStyle = '#8b95a5'; ctx.font = '15px Arial'; ctx.fillText('No games played yet.', x + w / 2, y + h / 2); return; }
  const list = top.map(keyTI), what = 'the ' + title.toLowerCase(), go = n => () => openProfile(list[n][0], list[n][1], list, what);
  // the leader, on a live card
  const k0 = top[0], [t0, i0] = list[0], mine0 = t0 === S.me, ph = 76;
  ctx.fillStyle = mine0 ? 'rgba(255,157,26,.24)' : 'rgba(255,210,58,.1)'; ctx.beginPath(); ctx.roundRect(x + 8, y + 26, w - 16, ph + 8, 8); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.roundRect(x + 12, y + 30, ph, ph, 6); ctx.clip();
  portrait(pdOf(k0), kit(C.teams[t0], mine0 ? S.myJ : 0), x + 12, y + 30, ph, ph, { t });
  ctx.restore();
  ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x + 12, y + 30, ph, ph, 6); ctx.stroke();
  const tx = x + ph + 22;
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd23a'; ctx.font = 'italic 900 12px "Arial Black", Arial'; ctx.fillText('1  LEADER', tx, y + 41);
  ctx.fillStyle = mine0 ? '#ffd866' : '#fff'; ctx.font = 'bold 17px Arial'; fitText(fullName(pdOf(k0)).toUpperCase(), tx, y + 62, w - (tx - x) - 12);
  ctx.fillStyle = '#b4bdc9'; ctx.font = '12px Arial'; ctx.fillText(`${POS[i0]}  ·  ${C.teams[t0].abbr}  ·  ${recStr(t0)}`, tx, y + 80);
  ctx.fillStyle = '#3ddc84'; ctx.font = 'bold 15px Consolas, monospace'; ctx.fillText(val(k0), tx, y + 98);
  tapZone(x + 8, y + 26, w - 16, ph + 8, go(0));
  // the chasers
  const y0 = y + ph + 40, rh = (y + h - 4 - y0) / 4;
  top.slice(1).forEach((k, n) => {
    const [tt] = list[n + 1], ry = y0 + n * rh + rh / 2, mine = tt === S.me;
    if (mine) { ctx.fillStyle = 'rgba(255,157,26,.2)'; ctx.fillRect(x + 8, ry - rh / 2 + 1, w - 16, rh - 2); }
    ctx.textAlign = 'left'; ctx.fillStyle = '#8b95a5'; ctx.font = 'bold 14px Arial'; ctx.fillText(String(n + 2), x + 14, ry);
    badge(C.teams[tt], x + 40, ry, 20, false);
    ctx.fillStyle = mine ? '#ffd866' : '#f0f2f5'; ctx.font = 'bold 14px Arial'; fitText(pdOf(k).name.toUpperCase(), x + 56, ry, w - 160);
    ctx.textAlign = 'right'; ctx.fillStyle = '#d6dce4'; ctx.font = 'bold 13px Consolas, monospace'; ctx.fillText(val(k), x + w - 14, ry);
    tapZone(x + 8, ry - rh / 2, w - 16, rh, go(n + 1));
  });
}
function drawAwardRaces(final) {
  const bw = 300, bh = 206;
  AWARD_RACES.forEach((R, n) => drawRaceBox(R, 20 + (n % 3) * (bw + 10), 74 + Math.floor(n / 3) * (bh + 6), bw, bh));
  hubFooter(final ? 'Tap a player for his profile  ·  Enter — show the winners' : `Tap a player for his profile  ·  winners named when the regular season ends  ·  half the games to qualify`);
}
function computeAwards() {
  const S = season, pool = awardPool();
  const best = f => pool.reduce((a, k) => (a == null || f(k) > f(a) ? k : a), null), gain = mipGain;
  const A = [];
  const add = (id, title, k, line) => { if (k) A.push({ id, title, key: k, line }); };
  const mvp = best(mvpS); add('MVP', 'MOST VALUABLE PLAYER', mvp, lineOf(S.ps[mvp]));
  const dp = best(dpoyS); add('DPOY', 'DEFENSIVE PLAYER OF THE YEAR', dp, `${avgOf(S.ps[dp], 'stl').toFixed(1)} STL  ·  ${avgOf(S.ps[dp], 'blk').toFixed(1)} BLK  ·  ${avgOf(S.ps[dp], 'reb').toFixed(1)} REB`);
  const mip = best(k => gain(k) + avgOf(S.ps[k], 'pts') * 0.01); add('MIP', 'MOST IMPROVED PLAYER', mip, `OVR +${Math.max(0, gain(mip)).toFixed(1)}  ·  ${lineOf(S.ps[mip])}`);
  const sc = best(k => avgOf(S.ps[k], 'pts')); add('PTS', 'SCORING CHAMPION', sc, `${avgOf(S.ps[sc], 'pts').toFixed(1)} POINTS A GAME`);
  const rb = best(k => avgOf(S.ps[k], 'reb')); add('REB', 'REBOUNDING CHAMPION', rb, `${avgOf(S.ps[rb], 'reb').toFixed(1)} REBOUNDS A GAME`);
  const as = best(k => avgOf(S.ps[k], 'ast')); add('AST', 'ASSISTS CHAMPION', as, `${avgOf(S.ps[as], 'ast').toFixed(1)} ASSISTS A GAME`);
  const first = pool.slice().sort((a, b) => mvpS(b) - mvpS(a)).slice(0, 5);
  A.push({ id: 'ALL', title: 'ALL-LEAGUE FIRST TEAM', keys: first });
  return A;
}

/* ----- the playoffs: top 16, best of 3, the better seed hosts games 1 and 3 ----- */
const PO_PAIRS = [[0, 15], [7, 8], [4, 11], [3, 12], [5, 10], [2, 13], [6, 9], [1, 14]];
function endRegular() {
  const S = season, st = standings();
  S.awards = computeAwards();
  S.seeds = st.slice(0, 16);
  S.po = { round: 0, rounds: [PO_PAIRS.map(([x, y]) => ({ a: S.seeds[x], b: S.seeds[y], wa: 0, wb: 0, g: [] }))], champ: null, fm: {} };
  S.phase = 'playoffs';
  S.news.push('awards');
}
const seedOf = t => season.seeds.indexOf(t) + 1;
function mySeries() { const P = season.po; return P && P.rounds[P.round].find(s => (s.a === season.me || s.b === season.me) && s.wa < 2 && s.wb < 2) || null; }
function playoffDay(mine) {
  const S = season, P = S.po, R = P.rounds[P.round];
  for (const s of R) {
    if (s.wa >= 2 || s.wb >= 2) continue;
    const n = s.g.length, host = n === 1 ? s.b : s.a, away = host === s.a ? s.b : s.a;
    const r = seasonGame(host, away, (s.a === S.me || s.b === S.me) && mine ? mine : null);
    const aScore = host === s.a ? r.sa : r.sb, bScore = host === s.a ? r.sb : r.sa;
    s.g.push([aScore, bScore]); if (aScore > bScore) s.wa++; else s.wb++; notePerfs(r);
    if (P.round === 3) { // the Finals: who's carrying it
      for (const [t, box] of [[r.a, r.ba], [r.b, r.bb]]) box.forEach((b, i) => { const k = pkey(t, i); P.fm[k] = (P.fm[k] || 0) + b.pts + b.reb * 1.2 + b.ast * 1.5 + b.stl * 2 + b.blk * 2; });
    }
    if (r.a === S.me || r.b === S.me) { const m = myResult(r); S.log.push(m); S.tp += 2 + (m.mine > m.theirs ? 1 : 0); gainXP(r); }
    cpuGameXP(r);
  }
  flushPerfs(true);
  S.day++;
  if (R.every(s => s.wa >= 2 || s.wb >= 2)) {
    const win = s => (s.wa >= 2 ? s.a : s.b);
    if (P.round === 3) {
      P.champ = win(R[0]); S.phase = 'done';
      const keys = Object.keys(P.fm).filter(k => teamOfKey(k) === P.champ);
      P.fmvp = keys.reduce((a, k) => (a == null || P.fm[k] > P.fm[a] ? k : a), null);
      recordLegacy();
      S.news.push('champ');
    } else {
      const next = [];
      for (let k = 0; k < R.length; k += 2) {
        const x = win(R[k]), y = win(R[k + 1]), [a, b] = seedOf(x) <= seedOf(y) ? [x, y] : [y, x];
        next.push({ a, b, wa: 0, wb: 0, g: [] });
      }
      P.rounds.push(next); P.round++;
    }
  }
}
// one step of the season with no game of yours to play (or you chose to sim it)
function simStep() { if (season.phase === 'regular') regularDay(null); else if (season.phase === 'playoffs') playoffDay(null); }
function myGameToday() { // [home, away] of your next game, or null
  const S = season;
  if (S.phase === 'regular') return S.sched[S.day].find(p => p.includes(S.me));
  if (S.phase === 'playoffs') { const s = mySeries(); if (!s) return null; const host = s.g.length === 1 ? s.b : s.a; return [host, host === s.a ? s.b : s.a]; }
  return null;
}
const hexDist = (a, b) => { const p = c => { const n = parseInt(String(c).slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }, x = p(a), y = p(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
// CPU teams switch uniforms from game to game (the same one for a given day, so it's stable)
function cpuJ(t, day) { const n = jerseysOf(C.teams[t]).length; return n > 1 ? (day * 5 + t * 3 + Math.floor(day / n)) % n : 0; }
function oppKitFor(opp, myJ) { // today's uniform unless it looks like yours; then the one that stands out most
  const mine = kit(C.teams[season.me], myJ).jersey, ks = jerseysOf(C.teams[opp]), pref = cpuJ(opp, season.day);
  if (ks.length < 2 || hexDist(kit(C.teams[opp], pref).jersey, mine) > 120) return pref;
  return ks.map((_, j) => j).reduce((a, j) => (hexDist(kit(C.teams[opp], j).jersey, mine) > hexDist(kit(C.teams[opp], a).jersey, mine) ? j : a), 0);
}
function playSeasonGame() {
  const S = season, gm = myGameToday(); if (!gm) return;
  const opp = gm[0] === S.me ? gm[1] : gm[0];
  Object.assign(menu, { home: S.me, homeJ: S.myJ, away: opp, awayJ: oppKitFor(opp, S.myJ), court: -1, host: gm[0], mins: S.mins, diff: S.diff });
  S.playing = true; startMatch();
}
/* Before each game you play: pick the uniform (your choice sticks as the default for the next one). */
const KIT_NAMES = ['PRIMARY', 'ALTERNATE', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH'];
function openKitPick() { const n = jerseysOf(C.teams[season.me]).length; if (n < 2) { playSeasonGame(); return; } PR.kit = { j: Math.min(season.myJ || 0, n - 1), at: PR.sT, mv: PR.sT }; }
function updateKitPick() {
  const S = season, n = jerseysOf(C.teams[S.me]).length, K = PR.kit;
  if (hit('left')) { K.j = (K.j + n - 1) % n; K.mv = PR.sT; SFX.menu(); }
  if (hit('right')) { K.j = (K.j + 1) % n; K.mv = PR.sT; SFX.menu(); }
  if (backKey()) { PR.kit = null; SFX.menu(); return; }
  if (confirmKey()) { S.myJ = K.j; PR.kit = null; seasonSave(); SFX.swish(); playSeasonGame(); }
}
function drawKitPick() {
  const S = season, me = C.teams[S.me], gm = myGameToday(), K = PR.kit, n = jerseysOf(me).length, t = performance.now() / 1000;
  const opp = gm[0] === S.me ? gm[1] : gm[0], o = C.teams[opp];
  tapZone(0, 0, W, H, () => {}); // on top of the hub
  ctx.fillStyle = 'rgba(30,8,0,.82)'; ctx.fillRect(0, 36, W, H - 36);
  heavy('CHOOSE YOUR UNIFORM', W / 2, 74, 30, ['#fff3c4', '#ff9d1a', '#c84a00'], { edgeW: 4 });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 14px Arial';
  ctx.fillText(`${gm[0] === S.me ? 'vs' : '@'} the ${teamName(o)}  (${recStr(opp)})`, W / 2, 104);
  const star = S.roster.reduce((a, pd, i) => (RATINGS.ovr(pd, i) > RATINGS.ovr(S.roster[a], a) ? i : a), 0);
  const cw = 168, ch = 268, gap = 18, x0 = W / 2 - (n * cw + (n - 1) * gap) / 2, since = PR.sT - K.at;
  for (const j of [...Array(n).keys()].filter(j => j !== K.j).concat(K.j)) {
    const sel = j === K.j, e = 1 - Math.pow(1 - clamp((since - 0.06 * j) / 0.35, 0, 1), 3); if (e <= 0) continue;
    const pop = sel ? 1 - Math.pow(1 - clamp((PR.sT - K.mv) * 6, 0, 1), 3) : 0, kk = 1 + pop * 0.08;
    ctx.save(); ctx.globalAlpha = e; ctx.translate(x0 + j * (cw + gap) + cw / 2, 124 + ch / 2 - pop * 8 + (1 - e) * 40); ctx.scale(kk, kk); ctx.translate(-cw / 2, -ch / 2);
    stripCard(S.roster[star], star, me, kit(me, j), 0, 0, cw, ch, sel, t, false, { pose: 'arms' });
    ctx.restore();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = sel ? '#ffd23a' : '#9aa4b2'; ctx.font = sel ? 'italic 900 15px "Arial Black", Arial' : 'bold 13px Arial';
    ctx.fillText(KIT_NAMES[j] || 'UNIFORM ' + (j + 1), x0 + j * (cw + gap) + cw / 2, 124 + ch + 24);
  }
  // what they'll wear against it
  const oj = oppKitFor(opp, K.j), ok = kit(o, oj);
  ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center';
  ctx.fillText(`The ${o.name} will wear their ${(KIT_NAMES[oj] || 'uniform ' + (oj + 1)).toLowerCase()} uniform`, W / 2, 452);
  ctx.fillStyle = ok.jersey; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(W / 2 - 40, 466, 36, 18, 4); ctx.fill(); ctx.stroke();
  ctx.fillStyle = ok.trim; ctx.beginPath(); ctx.roundRect(W / 2 + 4, 466, 36, 18, 4); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#8b95a5'; ctx.font = '12px Arial'; ctx.fillText('←→ uniform    Enter — tip off    Esc — back', W / 2, H - 12);
  for (let j = 0; j < n; j++) tapZone(x0 + j * (cw + gap), 124, cw, ch, () => { if (K.j !== j) { K.j = j; K.mv = PR.sT; SFX.menu(); } });
  hubTile('BACK', 24, H - 40, 130, 28, false, tapKey('Escape'), 12); hubTile('TIP OFF', W - 214, H - 40, 190, 28, true, tapKey('Enter'), 14);
  ctx.textBaseline = 'alphabetic';
}
function seasonAfterGame() {
  const S = season, gm = myGameToday(); S.playing = false;
  const boxOf = t => team(t).map(p => { const o = {}; for (const k of SEASON_STATS) o[k] = (p.st && p.st[k]) || 0; return o; });
  const meHome = gm[0] === S.me, mine = meHome ? [g.score[0], g.score[1], boxOf(0), boxOf(1)] : [g.score[1], g.score[0], boxOf(1), boxOf(0)];
  if (mine[0] === mine[1]) mine[meHome ? 0 : 1]++; // no ties in the books
  if (S.phase === 'regular') regularDay(mine); else playoffDay(mine);
  seasonSave(); goHub(0); seasonNews();
}
function seasonNews() { // awards night / the champion get their own screen
  const S = season, n = S.news.shift();
  if (n === 'awards') { mode = 'sawards'; PR.aw = 0; PR.awT = 0; }
  else if (n === 'champ') { mode = 'schamp'; PR.ct = 0; SFX.cheer(); }
}
function homeActions() {
  const S = season, gm = myGameToday(), A = [];
  if (S.phase === 'regular') {
    A.push(['PLAY NEXT GAME', 'play'], ['SIM NEXT GAME', 'sim'], ['SIM 7 DAYS', 'sim7'], ['SIM TO THE PLAYOFFS', 'simReg']);
  } else if (S.phase === 'playoffs') {
    if (gm) A.push([`PLAY GAME ${mySeries().g.length + 1}`, 'play'], ['SIM THIS GAME', 'sim']);
    else A.push(['SIM NEXT DAY', 'sim']);
    A.push(['SIM TO THE END', 'simAll']);
  } else A.push(['THE CHAMPIONS', 'champ'], ['START A NEW SEASON', 'new']);
  A.push(['SCHEDULE & SCORES', 'sched'], ['SAVE & QUIT', 'quit']);
  return A;
}
const SIM_ASK = { sim: 'SIM THE NEXT GAME', sim7: 'SIM THE NEXT 7 DAYS', simReg: 'SIM TO THE PLAYOFFS', simAll: 'SIM TO THE END OF THE PLAYOFFS' };
function simAskText(id) { const S = season; return id === 'sim' && S.phase === 'playoffs' && !myGameToday() ? 'SIM THE NEXT DAY' : SIM_ASK[id]; }
function updateSimAsk() {
  const A = PR.simAsk, lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  if (lr) { A.yes = !A.yes; SFX.menu(); }
  if (backKey()) { PR.simAsk = null; SFX.menu(); return; }
  if (confirmKey()) { PR.simAsk = null; if (A.yes) doAction(A.id, true); else SFX.menu(); }
}
function drawSimAsk() {
  const A = PR.simAsk;
  tapZone(0, 0, W, H, () => { PR.simAsk = null; SFX.menu(); });
  ctx.fillStyle = 'rgba(20,6,0,.74)'; ctx.fillRect(0, 0, W, H);
  panel(250, 170, 460, 200, null);
  tapZone(250, 170, 460, 200, () => {});
  heavy('ARE YOU SURE?', 480, 212, 26, ['#ffffff', '#ffe27a', '#ff9d1a'], { edgeW: 4, shadow: false });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 14px Arial';
  ctx.fillText(`Do you want to ${simAskText(A.id).toLowerCase()}?`, 480, 252);
  ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; ctx.fillText('Simmed games are played for you and can\u2019t be replayed', 480, 274);
  hubTile('YES, SIM', 290, 302, 180, 44, A.yes, () => { PR.simAsk = null; doAction(A.id, true); }, 15);
  hubTile('NO', 490, 302, 180, 44, !A.yes, () => { PR.simAsk = null; SFX.menu(); }, 15);
  ctx.textBaseline = 'alphabetic';
}
function doAction(id, sure) {
  const S = season;
  if (SIM_ASK[id] && !sure) { PR.simAsk = { id, yes: true }; SFX.menu(); return; }
  if (id === 'play') { openPreview(); return; }
  if (id === 'sched') { SFX.menu(); openSchedule(); return; }
  if (id === 'quit') { seasonSave(); SFX.menu(); goMain(); return; }
  if (id === 'champ') { mode = 'schamp'; PR.ct = 0; return; }
  if (id === 'new') { try { localStorage.removeItem(curSeasonKey()); } catch (e) { /* ignore */ } const me = S.me; goMain(); PR.tour = true; PR.season = true; menu.home = me; goSelect(); return; }
  SFX.swish();
  if (id === 'sim') simStep();
  else if (id === 'sim7') for (let n = 0; n < 7 && S.phase === 'regular'; n++) simStep();
  else if (id === 'simReg') while (S.phase === 'regular') simStep();
  else if (id === 'simAll') while (S.phase === 'playoffs') simStep();
  PR.sa = Math.min(PR.sa, homeActions().length - 1);
  seasonSave(); seasonNews();
}

/* ----- the market: free agents, trades, and the league wire ----- */
/* Once any roster changes, every team's five lives in the save (season.league) so the moves stick.
   A player's season stats, salary and MIP baseline go with him. CPU teams only deal when it helps
   them: contenders chase talent, rebuilding teams shed salary, and everyone likes a player who fits
   the slot better than the one he replaces. Trades close at the deadline; nobody moves in the playoffs. */
const privStrip = (k, v) => (k[0] === '_' && k !== '_i' && k !== '_hair' ? undefined : v);
const snapPd = pd => JSON.parse(JSON.stringify(pd, privStrip));
const natPos = pd => pd.pos ?? pd._i ?? 2;
const salOf = (pd, i) => pd.sal ?? priceOf(pd, i);
const payroll = t => C.teams[t].players.reduce((s, pd, i) => s + salOf(pd, i), 0);
const tradeDeadline = () => Math.floor(season.sched.length * 0.7);
const tradesOpen = () => season.phase === 'regular' && season.day < tradeDeadline();
const faOpen = () => season.phase === 'regular';
const MOODS = [{ o: 0.4, s: 0.07, name: 'REBUILDING', col: '#ff8a5a' }, { o: 0.8, s: 0.03, name: 'IN THE HUNT', col: '#ffd23a' }, { o: 1, s: 0.015, name: 'CONTENDING', col: '#3ddc84' }];
function moodOf(t) { const R = season.rec[t], gp = R.w + R.l; if (gp < 6) return MOODS[1]; const p = R.w / gp; return MOODS[p >= 0.6 ? 2 : p < 0.4 ? 0 : 1]; }
function ensureLeague() { // copy every CPU five (with its training gains) into the season
  const S = season; if (S.league) return;
  const copies = C.teams.map((t, ti) => (ti === S.me ? S.roster : t.players.map((pd, i) => RATINGS.fill(snapPd(pd), i))));
  applyBoosts(-1); S.boost = {};
  S.origL = C.teams.map((t, ti) => (ti === S.me ? S.orig : t.players));
  S.league = copies; C.teams.forEach((t, ti) => { t.players = copies[ti]; });
  RANKS = null;
}
// players released by a team go on top, the latest first; then the unsigned ones, best first
const faOvr = f => RATINGS.ovr(f.pd, natPos(f.pd)), faCut = f => f.from != null;
const sortFA = () => season.fa.sort((a, b) => (faCut(b) - faCut(a)) || (faCut(a) ? (b.day ?? -1) - (a.day ?? -1) : 0) || faOvr(b) - faOvr(a));
function trimFA() { // too many: the weakest unsigned ones go first, a released player only if there's no one else
  const S = season;
  while (S.fa.length > 24) { const pool = S.fa.some(f => !faCut(f)) ? S.fa.filter(f => !faCut(f)) : S.fa; const w = pool.reduce((m, f) => (faOvr(f) < faOvr(m) ? f : m)); S.fa.splice(S.fa.indexOf(w), 1); }
}
function ensureFA() { // the players nobody drafted, waiting for a call
  const S = season; if (S.fa) { sortFA(); return; } // older saves: put their released players on top too
  const used = new Set(C.teams.flatMap(t => t.players.map(p => p.name))); S.fa = [];
  for (let n = 0; n < 14; n++) { const i = n % 5, pd = makeProspect(i, rand(5.0, 7.1), used); pd.pos = i; if (window.HAIR) HAIR.assign([{ players: [pd] }]); S.fa.push({ pd }); }
  sortFA();
}
const faAsk = pd => Math.max(3, Math.round(priceOf(pd, natPos(pd)) * (1 - 0.35 * season.day / season.sched.length)));
function fixNum(t, i) { const ps = C.teams[t].players, pd = ps[i], taken = new Set(ps.filter((q, k) => k !== i).map(q => q.num)); while (taken.has(pd.num)) pd.num = (pd.num + 7) % 56; }
const outOf = (t, i) => { const pd = C.teams[t].players[i], key = pkey(t, i); if (pd.sal == null) pd.sal = priceOf(pd, i); if (pd.pos == null) pd.pos = i; return { pd, ps: season.ps[key], o0: season.ovr0[key], from: i, t }; };
function place(t, i, o) { // put a player in slot i of team t; his stats come along
  const S = season, pd = o.pd, key = pkey(t, i), was = RATINGS.ovr(pd, o.from);
  if (o.t != null && o.t !== t) pd.past = [...(pd.past || formerTeams(pd, o.t)), o.t].filter((x, k, a) => a.indexOf(x) === k);
  C.teams[t].players[i] = pd; pd._i = i;
  if (o.ps) S.ps[key] = o.ps; else delete S.ps[key];
  S.ovr0[key] = (o.o0 ?? was) + RATINGS.ovr(pd, i) - was;
  fixNum(t, i); pd.moved = S.day;
}
const PERMS = { 1: [[0]], 2: [[0, 1], [1, 0]], 3: [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] };
function dealFor(t, give, get) { // how team t sees giving the players in slots give for the players get
  const ps = C.teams[t].players, M = moodOf(t); let best = null;
  for (const perm of PERMS[give.length]) { // each one goes where he fits best
    let d = 0; give.forEach((i, k) => { d += RATINGS.ovr(get[perm[k]], i) - RATINGS.ovr(ps[i], i); });
    if (!best || d > best.d) best = { d, perm };
  }
  const salIn = get.reduce((a, pd) => a + salOf(pd, pd._i), 0), salOut = give.reduce((a, i) => a + salOf(ps[i], i), 0);
  best.ds = salIn - salOut; best.u = best.d * M.o - best.ds * M.s;
  best.cap = best.ds <= 0 || payroll(t) + best.ds <= SEASON_CAP || salIn <= salOut * 1.25 + 2;
  return best;
}
function feedPush(e) {
  const S = season, F = (S.feed = S.feed || []); F.push(e);
  if (F.length > 400) F.splice(0, F.length - 400);
  for (let k = 0; k < F.length - 40; k++) { const o = F[k]; if (o.pd && Object.keys(o.pd).length > 1) o.pd = { name: o.pd.name }; }
}
function doTrade(a, ga, b, gb) {
  ensureLeague();
  const S = season, A = C.teams[a].players, B = C.teams[b].players;
  const fa = dealFor(a, ga, gb.map(i => B[i])), fb = dealFor(b, gb, ga.map(i => A[i]));
  const oa = ga.map(i => outOf(a, i)), ob = gb.map(i => outOf(b, i));
  ga.forEach((i, k) => place(a, i, ob[fa.perm[k]]));
  gb.forEach((i, k) => place(b, i, oa[fb.perm[k]]));
  RANKS = null;
  feedPush({ k: 'trade', day: S.day, a, b, ga: oa.map(o => o.pd.name), gb: ob.map(o => o.pd.name) });
}
function signFA(t, i, fi, ask) { // the free agent takes slot i; the player there becomes a free agent
  ensureLeague();
  const S = season, f = S.fa[fi], out = outOf(t, i);
  S.fa.splice(fi, 1); f.pd.sal = ask;
  place(t, i, { pd: f.pd, ps: f.ps, o0: f.o0, from: natPos(f.pd), t: f.from });
  delete out.pd.sal; out.pd.moved = S.day;
  S.fa.push({ pd: out.pd, ps: out.ps, o0: out.o0, from: t, day: S.day });
  trimFA(); sortFA();
  RANKS = null;
  feedPush({ k: 'sign', day: S.day, t, inn: f.pd.name, out: out.pd.name, sal: ask });
}
const fresh = pd => !(pd.moved != null && season.day - pd.moved < 6); // no flipping a player he just got
function cpuTrade() { // look at a few pairs of teams for a deal that helps both
  const S = season, n = C.teams.length; let best = null;
  const pairs = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]];
  for (let k = 0; k < 10; k++) {
    const a = Math.floor(rand(n)), b = Math.floor(rand(n)); if (a === b || a === S.me || b === S.me) continue;
    const A = C.teams[a].players, B = C.teams[b].players;
    const look = (ga, gb) => {
      if (!ga.every(i => fresh(A[i])) || !gb.every(i => fresh(B[i]))) return;
      const da = dealFor(a, ga, gb.map(i => B[i])); if (da.u < 0.3 || !da.cap) return;
      const db = dealFor(b, gb, ga.map(i => A[i])); if (db.u < 0.3 || !db.cap) return;
      const sc = Math.min(da.u, db.u); if (!best || sc > best.sc) best = { a, b, ga, gb, sc };
    };
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) look([i], [j]);
    for (const p of pairs) for (const q of pairs) look(p, q);
  }
  if (best) doTrade(best.a, best.ga, best.b, best.gb);
  return best;
}
function cpuSign() { // a team with a hole looks at the free agents
  const S = season; ensureFA(); let best = null;
  for (let k = 0; k < 6; k++) {
    const t = Math.floor(rand(C.teams.length)); if (t === S.me) continue;
    const ps = C.teams[t].players, M = moodOf(t), pay = payroll(t);
    S.fa.forEach((f, fi) => {
      const ask = faAsk(f.pd);
      { const i = natPos(f.pd); // he only replaces the man at his own position
        if (!fresh(ps[i])) return;
        const d = RATINGS.ovr(f.pd, i) - RATINGS.ovr(ps[i], i), ds = ask - salOf(ps[i], i), u = d * M.o - ds * M.s;
        if (d >= 0.3 && u > 0.25 && (ds <= 0 || pay + ds <= SEASON_CAP || ds <= 4) && (!best || u > best.u)) best = { t, i, fi, u, ask };
      }
    });
  }
  if (best) signFA(best.t, best.i, best.fi, best.ask);
  return best;
}
function aiMarket() { if (Math.random() < 0.3) cpuSign(); if (tradesOpen() && Math.random() < 0.3) cpuTrade(); }

/* the night's best lines, for the news on the main menu */
const gameScore = b => b.pts + b.reb * 1.2 + b.ast * 1.5 + b.stl * 2 + b.blk * 2;
function notePerfs(r) {
  const S = season, c = S._perf || (S._perf = []);
  for (const [t, box, own, opp, o] of [[r.a, r.ba, r.sa, r.sb, r.b], [r.b, r.bb, r.sb, r.sa, r.a]]) box.forEach((b, i) => c.push({ t, i, b, gs: gameScore(b), sc: [own, opp], opp: o }));
}
const PERF_POSES = [['roar', 'dunk', 'leap', 'hip'], ['arms', 'shoulder', 'cross', 'twirl']];
function flushPerfs(po) {
  const S = season, c = S._perf || []; S._perf = null; if (!c.length) return;
  c.sort((x, y) => y.gs - x.gs);
  const pick = c.slice(0, 3), mine = c.find(x => x.t === S.me); if (mine && !pick.includes(mine) && mine.gs >= c[0].gs * 0.6) pick.push(mine);
  for (const x of pick) {
    const pd = C.teams[x.t].players[x.i], st = [x.b.pts, x.b.reb, x.b.ast, x.b.stl, x.b.blk], tri = st.slice(1).sort((p, q) => q - p)[1] >= Math.max(5, st[0] * 0.35);
    feedPush({ k: 'perf', day: S.day + 1, po: !!po, t: x.t, i: x.i, j: x.t === S.me ? S.myJ : x.opp === S.me ? oppKitFor(x.t, S.myJ) : cpuJ(x.t, S.day), opp: x.opp, sc: x.sc, s: st, gs: Math.round(x.gs),
      pose: PERF_POSES[tri ? 1 : 0][(S.day + x.i) % 4], pd: snapPd(pd) });
  }
}

/* ----- league news on the hub's HOME: the best recent games and the latest moves ----- */
function newsTag(txt, x, y, col) {
  ctx.font = 'italic 900 10px "Arial Black", Arial'; const tw = ctx.measureText(txt).width + 22;
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x + 7, y); ctx.lineTo(x + tw + 7, y); ctx.lineTo(x + tw, y + 18); ctx.lineTo(x, y + 18); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(txt, x + 11, y + 9.5);
}
function hubNewsItems() { // only what happened on the latest day: its best games, then its moves
  const S = season, feed = (S.feed || []).filter(e => C.teams[e.t ?? e.a] && e.day === S.day);
  const perfs = feed.filter(e => e.k === 'perf' && e.pd).sort((a, b) => b.gs - a.gs).slice(0, 4);
  return [...perfs, ...feed.filter(e => e.k !== 'perf').reverse()];
}
function drawPerfNews(e, x, y, w, h) { // big numbers on the left, the player striking a pose on the right
  const tm = C.teams[e.t], op = C.teams[e.opp] || tm, col = kit(tm, e.j || 0), s = e.s;
  const bg = ctx.createLinearGradient(x, y, x + w, y + h); bg.addColorStop(0, '#0a0c11'); bg.addColorStop(0.5, '#141821'); bg.addColorStop(1, hexMix(tm.primary, '#000000', 0.45));
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  ctx.save(); ctx.globalAlpha *= 0.85; ctx.fillStyle = tm.primary; ctx.beginPath(); ctx.moveTo(x + w * 0.46, y + h); ctx.lineTo(x + w * 0.64, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.moveTo(x + w * 0.46, y + h); ctx.lineTo(x + w * 0.64, y); ctx.lineTo(x + w * 0.68, y); ctx.lineTo(x + w * 0.5, y + h); ctx.fill();
  ctx.globalAlpha *= 0.3; badge(tm, x + w * 0.76, y + h * 0.4, h * 0.8, false); ctx.restore();
  drawCardPlayer(e.pd, e.i, col, x + w * 0.76, y + h * 1.26, h * 1.2, e.pose || 'roar');
  const L = [['REB', s[1]], ['AST', s[2]], ['STL', s[3]], ['BLK', s[4]]].sort((p, q) => q[1] - p[1]);
  const tri = L[1][1] >= Math.max(5, s[0] * 0.35), WHITE = ['#ffffff', '#ece6da'], GOLD = ['#ffd23a', '#ff9a12'];
  if (!tri) { // one big number: whatever stood out most
    const ALL = [['POINTS', 'PTS', s[0], 1], ['REBOUNDS', 'REB', s[1], 1.25], ['ASSISTS', 'AST', s[2], 1.4], ['STEALS', 'STL', s[3], 2.5], ['BLOCKS', 'BLK', s[4], 2.5]];
    const top = ALL.reduce((a, b) => (b[2] * b[3] > a[2] * a[3] ? b : a)), rest = ALL.filter(q => q !== top).sort((p, q) => q[2] * q[3] - p[2] * p[3]);
    heavy(String(top[2]), x + 84, y + 72, 70, WHITE, { edgeW: 5 });
    heavy(top[0], x + 84, y + 110, 20, GOLD, { edgeW: 4 });
    ctx.fillStyle = '#e6e9ee'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(rest[0][2] + ' ' + rest[0][1] + '  ·  ' + rest[1][2] + ' ' + rest[1][1], x + 84, y + 130);
  } else { // a line in three numbers, like 31 / 21 / 22
    heavy(String(s[0]), x + 50, y + 70, 48, WHITE, { edgeW: 4 }); heavy('PTS', x + 50, y + 98, 13, GOLD, { edgeW: 3 });
    heavy(String(L[0][1]), x + 112, y + 74, 38, WHITE, { edgeW: 4 }); heavy(L[0][0], x + 112, y + 98, 13, GOLD, { edgeW: 3 });
    heavy(String(L[1][1]), x + 168, y + 74, 38, WHITE, { edgeW: 4 }); heavy(L[1][0], x + 168, y + 98, 13, GOLD, { edgeW: 3 });
    heavy(L.filter(q => q[1] >= 10).length >= 2 && s[0] >= 10 ? 'TRIPLE-DOUBLE' : 'STAT SHEET STUFFER', x + 108, y + 124, 12, ['#ffffff', '#ffd23a'], { edgeW: 3, shadow: false });
  }
  newsTag(e.po ? 'PLAYOFF PERFORMANCE' : "TONIGHT'S TOP PERFORMANCES", x + 10, y + 10, '#d62a1e');
  const won = e.sc[0] > e.sc[1], mine = e.t === season.me;
  heavy(fullName(e.pd).toUpperCase(), x + 14, y + h - 36, 15, mine ? ['#ffe27a', '#ff9d1a'] : ['#ffffff', '#e6e9ee'], { align: 'left', edgeW: 3.5, maxW: w * 0.6, shadow: false });
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 11px Arial';
  fitText(tm.abbr + ' ' + (won ? 'beat ' : 'fell to ') + op.abbr + ' ' + e.sc[0] + '-' + e.sc[1] + '  ·  ' + (e.po ? 'PLAYOFFS' : 'GAME ' + e.day), x + 12, y + h - 16, w * 0.62);
}
function drawMoveNews(e, x, y, w, h) { // a trade or a signing
  const bg = ctx.createLinearGradient(x, y, x + w, y + h); bg.addColorStop(0, '#0a0c11'); bg.addColorStop(1, '#2a1406'); ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  ctx.textBaseline = 'middle';
  if (e.k === 'trade') {
    const A = C.teams[e.a], B = C.teams[e.b];
    newsTag('TRADE ALERT', x + 10, y + 10, '#d62a1e');
    badge(A, x + 70, y + 76, 62, false); badge(B, x + w - 70, y + 76, 62, false);
    heavy('⇄', x + w / 2, y + 74, 34, FIRE, { edgeW: 4 });
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center';
    fitText(A.abbr + ' GET ' + e.gb.join(', ').toUpperCase(), x + w / 2, y + 128, w - 24);
    fitText(B.abbr + ' GET ' + e.ga.join(', ').toUpperCase(), x + w / 2, y + 148, w - 24);
  } else {
    const T = C.teams[e.t];
    newsTag('FREE AGENT SIGNING', x + 10, y + 10, '#1a8a4a');
    badge(T, x + 56, y + 82, 70, false);
    heavy(String(e.inn).toUpperCase(), x + 100, y + 66, 18, ['#ffffff', '#ffd23a'], { align: 'left', edgeW: 3.5, maxW: w - 112 });
    ctx.textAlign = 'left'; ctx.fillStyle = '#e6e9ee'; ctx.font = 'bold 12px Arial'; fitText('signs with the ' + T.name, x + 100, y + 90, w - 112);
    ctx.fillStyle = '#3ddc84'; fitText(money(e.sal), x + 100, y + 108, w - 112);
    ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; fitText(e.out + ' was released', x + 100, y + 126, w - 112);
  }
  ctx.textAlign = 'left'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 11px Arial'; ctx.fillText('LEAGUE WIRE  ·  ' + (e.day ? 'AFTER GAME ' + e.day : 'BEFORE THE SEASON'), x + 12, y + h - 16);
}
function drawHubNews(x, y, w, h) { // one story at a time, five seconds each
  const items = hubNewsItems().filter(Boolean), t = Math.max(0, Number(PR.sT) || 0);
  ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.clip();
  if (!items.length) {
    ctx.fillStyle = 'rgba(6,8,12,.78)'; ctx.fillRect(x, y, w, h);
    newsTag("TODAY'S NEWS", x + 10, y + 10, '#d62a1e');
    ctx.textAlign = 'center'; ctx.fillStyle = '#c9d1d9'; ctx.font = '13px Arial'; ctx.fillText('Nothing yet today.', x + w / 2, y + h / 2 - 8); ctx.fillText('Play or sim a game to see the big games and moves.', x + w / 2, y + h / 2 + 12);
  } else {
    const per = 5, n = items.length, idx = Math.floor(t / per) % n, ph = (t % per) / per, fade = clamp(Math.min(ph, 1 - ph) * 12, 0, 1), e = items[idx];
    ctx.fillStyle = '#0a0c11'; ctx.fillRect(x, y, w, h);
    ctx.save(); ctx.globalAlpha = fade; ctx.translate((1 - fade) * 14, 0);
    const k = Math.min(1, h / 180); ctx.translate(x, y); ctx.scale(k, k); // laid out for 180 tall: a shorter card is the same story, scaled
    if (e.k === 'perf') drawPerfNews(e, 0, 0, w / k, h / k); else drawMoveNews(e, 0, 0, w / k, h / k);
    ctx.restore();
    for (let k = 0; k < n; k++) { ctx.fillStyle = k === idx ? '#ffffff' : 'rgba(255,255,255,.35)'; ctx.beginPath(); ctx.arc(x + w - 14 - (n - 1 - k) * 11, y + 19, 3.2, 0, 7); ctx.fill(); }
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(x, y + h - 4, w, 4); ctx.fillStyle = '#ff3a2a'; ctx.fillRect(x, y + h - 4, w * ph, 4);
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,210,58,.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.stroke();
}

/* ----- the season's news: every big night, trade and signing so far ----- */
const NEWS_F = ['ALL', 'PERFORMANCES', 'TRADES', 'SIGNINGS'], NEWS_ROWS = 8;
function openNewsList() { PR.news = { f: 0, top: 0 }; SFX.menu(); }
function newsList(fi) {
  const S = season, want = [null, 'perf', 'trade', 'sign'][fi];
  return (S.feed || []).filter(e => C.teams[e.t ?? e.a] && (!want || e.k === want))
    .sort((a, b) => b.day - a.day || (b.k === 'perf') - (a.k === 'perf') || (b.gs || 0) - (a.gs || 0));
}
function updateNewsList() {
  const N = PR.news, n = newsList(N.f).length;
  if (backKey() || confirmKey()) { PR.news = null; SFX.menu(); return; }
  const ud = (hit('down') ? 1 : 0) - (hit('up') ? 1 : 0), lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  if (ud) { N.top = clamp(N.top + ud, 0, Math.max(0, n - NEWS_ROWS)); SFX.menu(); }
  if (lr) { N.f = (N.f + lr + NEWS_F.length) % NEWS_F.length; N.top = 0; SFX.menu(); }
}
function drawNewsList() {
  const S = season, N = PR.news, L = newsList(N.f), all = S.feed || [], n = L.length;
  N.top = clamp(N.top, 0, Math.max(0, n - NEWS_ROWS));
  tapZone(0, 0, W, H, () => {});
  ctx.fillStyle = 'rgba(20,6,0,.8)'; ctx.fillRect(0, 0, W, H);
  panel(20, 48, 920, 454, null);
  heavy('SEASON NEWS', 40, 72, 24, ['#ffffff', '#ffe27a', '#ff9d1a'], { align: 'left', edgeW: 4, shadow: false });
  const cnt = k => all.filter(e => e.k === k && C.teams[e.t ?? e.a]).length;
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 12px Arial';
  ctx.fillText(`${cnt('perf')} PERFORMANCES  ·  ${cnt('trade')} TRADES  ·  ${cnt('sign')} SIGNINGS`, 860, 70);
  hubTile('✕', 884, 54, 42, 34, false, () => { PR.news = null; SFX.menu(); }, 16);
  NEWS_F.forEach((l, k) => hubTile(l, 40 + k * 160, 92, 152, 30, N.f === k, () => { N.f = k; N.top = 0; SFX.menu(); }, 11));
  const x0 = 36, w = 836, y0 = 132, rh = 44;
  ctx.save(); ctx.beginPath(); ctx.rect(x0 - 4, y0 - 4, w + 8, NEWS_ROWS * rh + 4); ctx.clip();
  if (!n) { ctx.textAlign = 'center'; ctx.fillStyle = '#9aa4b2'; ctx.font = '14px Arial'; ctx.fillText(N.f === 0 ? 'Nothing yet this season. Play or sim a game.' : 'None of these yet this season.', x0 + w / 2, y0 + 80); }
  L.slice(N.top, N.top + NEWS_ROWS).forEach((e, r) => {
    const y = y0 + r * rh, cy = y + rh / 2 - 2, mine = e.k === 'trade' ? e.a === S.me || e.b === S.me : e.t === S.me;
    ctx.fillStyle = mine ? 'rgba(255,157,26,.2)' : r % 2 ? 'rgba(255,255,255,.04)' : 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.roundRect(x0, y, w, rh - 4, 7); ctx.fill();
    const [tag, tc] = e.k === 'perf' ? [e.po ? 'PLAYOFFS' : 'BIG NIGHT', '#d62a1e'] : e.k === 'trade' ? ['TRADE', '#e06a10'] : ['SIGNING', '#1a8a4a'];
    ctx.fillStyle = tc; ctx.beginPath(); ctx.roundRect(x0 + 8, cy - 10, 86, 20, 5); ctx.fill();
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'italic 900 10px "Arial Black", Arial'; ctx.fillText(tag, x0 + 51, cy + 1);
    ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial';
    fitText(e.k === 'perf' ? (e.po ? 'PLAYOFFS' : 'GAME ' + e.day) : e.day ? 'AFTER GAME ' + e.day : 'PRESEASON', x0 + 104, cy, 82);
    const tx = x0 + 230, gold = mine ? '#ffe27a' : '#ffffff';
    if (e.k === 'perf') {
      const tm = C.teams[e.t], op = C.teams[e.opp] || tm, st = e.s, won = e.sc[0] > e.sc[1];
      badge(tm, x0 + 210, cy, 28, false);
      ctx.fillStyle = gold; ctx.font = 'bold 14px Arial'; fitText(fullName(e.pd).toUpperCase() + '  ·  ' + tm.abbr, tx, cy - 8, 380);
      ctx.fillStyle = '#e6e9ee'; ctx.font = 'bold 12px Arial';
      ctx.fillText(`${st[0]} PTS   ${st[1]} REB   ${st[2]} AST` + (st[3] ? `   ${st[3]} STL` : '') + (st[4] ? `   ${st[4]} BLK` : ''), tx, cy + 10);
      ctx.textAlign = 'right'; ctx.fillStyle = won ? '#3ddc84' : '#ff6a5a'; ctx.font = 'bold 12px Arial';
      ctx.fillText((won ? 'beat ' : 'fell to ') + op.abbr + '  ' + e.sc[0] + '-' + e.sc[1], x0 + w - 12, cy);
    } else if (e.k === 'trade') {
      const A = C.teams[e.a], B = C.teams[e.b];
      badge(A, x0 + 206, cy, 24, false); badge(B, x0 + 232, cy, 24, false);
      ctx.fillStyle = gold; ctx.font = 'bold 13px Arial'; fitText(A.abbr + ' GET ' + e.gb.join(', ').toUpperCase(), tx + 24, cy - 8, 560);
      ctx.fillStyle = '#e6e9ee'; ctx.font = 'bold 12px Arial'; fitText(B.abbr + ' GET ' + e.ga.join(', ').toUpperCase(), tx + 24, cy + 10, 560);
    } else {
      const T = C.teams[e.t];
      badge(T, x0 + 210, cy, 28, false);
      ctx.fillStyle = gold; ctx.font = 'bold 14px Arial'; fitText(String(e.inn).toUpperCase() + '  signs with the ' + T.name, tx, cy - 8, 560);
      ctx.fillStyle = '#e6e9ee'; ctx.font = 'bold 12px Arial'; fitText(money(e.sal) + '   ·   ' + e.out + ' released', tx, cy + 10, 560);
    }
  });
  ctx.restore();
  // scrolling: arrows, and where you are
  const pg = NEWS_ROWS - 1, mx = Math.max(0, n - NEWS_ROWS);
  hubTile('▲', 884, 132, 42, 60, false, N.top > 0 ? () => { N.top = clamp(N.top - pg, 0, mx); SFX.menu(); } : null, 16);
  hubTile('▼', 884, 408, 42, 60, false, N.top < mx ? () => { N.top = clamp(N.top + pg, 0, mx); SFX.menu(); } : null, 16);
  if (n > NEWS_ROWS) { const th = 190 * NEWS_ROWS / n, ty = 202 + (190 - th) * (N.top / mx); ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(902, 202, 6, 190); ctx.fillStyle = '#ffd23a'; ctx.fillRect(902, ty, 6, th); }
  ctx.textAlign = 'left'; ctx.fillStyle = '#8b95a5'; ctx.font = '11px Arial';
  ctx.fillText(n ? `${N.top + 1}–${Math.min(n, N.top + NEWS_ROWS)} of ${n}   ·   ↑↓ scroll   ←→ filter   Enter / Esc — close` : '←→ filter   Enter / Esc — close', 40, 488);
  ctx.textBaseline = 'alphabetic';
}

/* ----- the TRADES tab ----- */
function trState() { const S = season; if (!PR.tr || PR.tr.me !== S.me) PR.tr = { me: S.me, t: (S.me + 1) % C.teams.length, row: 0, side: 0, mine: [], theirs: [], msg: null, at: 0 }; return PR.tr; }
function trTeam(d) { const S = season, T = trState(), n = C.teams.length; do T.t = (T.t + d + n) % n; while (T.t === S.me); T.theirs = []; T.msg = null; T.at = PR.sT; SFX.menu(); }
function trToggle(side, i) { // put a player in the deal, or take him out
  const T = trState(), L = side ? T.theirs : T.mine, k = L.indexOf(i);
  T.side = side; T.row = i + 1;
  if (k >= 0) L.splice(k, 1); else if (L.length < 3) L.push(i); else T.msg = ['Three players a side at most', PR.sT, false];
  SFX.menu();
}
function updateTrades(ud, lr) {
  const S = season, T = trState();
  if (ud) { T.row = (T.row + ud + 7) % 7; SFX.menu(); }
  if (T.row === 0 && lr) { trTeam(lr); return; }
  if (T.row >= 1 && T.row <= 5 && lr) { T.side = lr > 0 ? 1 : 0; SFX.menu(); }
  if (!confirmKey()) return;
  if (T.row === 0) { T.row = 1; SFX.menu(); return; }
  if (T.row === 6) { proposeTrade(); return; }
  trToggle(T.side, T.row - 1);
}
function proposeTrade() {
  const S = season, T = PR.tr, o = C.teams[T.t], nm = 'The ' + o.name;
  const say = (m, ok) => { T.msg = [m, PR.sT, !!ok]; if (ok) SFX.swish(); else SFX.menu(); };
  if (!tradesOpen()) return say(S.phase === 'regular' ? 'The trade deadline has passed. Free agents can still be signed' : 'No trades after the regular season');
  if (!T.mine.length || T.mine.length !== T.theirs.length) return say('Pick the same number of players on each side (1 to 3)');
  const mine = T.mine.slice().sort(), theirs = T.theirs.slice().sort();
  const us = dealFor(S.me, mine, theirs.map(i => o.players[i])), them = dealFor(T.t, theirs, mine.map(i => S.roster[i]));
  const just = theirs.map(i => o.players[i]).find(pd => !fresh(pd));
  if (just) return say(nm + ' just got ' + just.name + '. Ask again in a few games');
  if (!us.cap) return say('That takes you over the ' + money(SEASON_CAP) + ' cap');
  if (!them.cap) return say(nm + " can't fit that much salary");
  if (them.u <= 0.15) return say(them.u > -0.25 ? nm + " say it's close. Add a little more" : them.d < 0 ? nm + ' want more talent back' : nm + " won't take on that much salary");
  const got = theirs.map(i => lastName(o.players[i].name).toUpperCase()).join(', ');
  doTrade(S.me, mine, T.t, theirs);
  T.mine = []; T.theirs = []; PR.cardKey = null;
  say('TRADE DONE! Welcome to the team, ' + got, true); seasonSave();
}
function moveText(e) {
  if (e.k === 'trade') return C.teams[e.a].abbr + ' trade ' + e.ga.join(', ') + ' to ' + C.teams[e.b].abbr + ' for ' + e.gb.join(', ');
  return C.teams[e.t].abbr + ' sign ' + e.inn + ' (' + money(e.sal) + ') and release ' + e.out;
}
function tradeRow(pd, i, t, x, y, w, inDeal, cur, J, tt) {
  const S = season, s = S.ps[pkey(t, i)], ovr = RATINGS.ovr(pd, i);
  ctx.fillStyle = inDeal ? 'rgba(255,157,26,.3)' : 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.roundRect(x, y, w, 48, 8); ctx.fill();
  if (cur) { ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 2; ctx.stroke(); }
  ctx.save(); ctx.beginPath(); ctx.roundRect(x + 5, y + 4, 40, 40, 6); ctx.clip(); portrait(pd, kit(C.teams[t], J), x + 5, y + 4, 40, 40, { t: tt + i }); ctx.restore();
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ff6ad5'; ctx.font = 'italic 900 12px "Arial Black", Arial'; ctx.fillText(POS[i], x + 54, y + 15);
  ctx.fillStyle = inDeal ? '#ffd866' : '#fff'; ctx.font = 'bold 13px Arial'; fitText(pd.name.toUpperCase(), x + 86, y + 15, w - 230);
  ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial';
  ctx.fillText(s && s.gp ? fmt1(avgOf(s, 'pts')) + ' PTS  ' + fmt1(avgOf(s, 'reb')) + ' REB  ' + fmt1(avgOf(s, 'ast')) + ' AST' : 'No games yet', x + 54, y + 34);
  ctx.textAlign = 'right'; ctx.fillStyle = rateCol(ovr); ctx.font = 'bold 15px Consolas, monospace'; ctx.fillText(ovr.toFixed(1), x + w - 84, y + 17);
  ctx.fillStyle = '#3ddc84'; ctx.font = 'bold 14px Arial'; ctx.fillText(money(salOf(pd, i)), x + w - 34, y + 17);
  ctx.fillStyle = '#6a7482'; ctx.font = '10px Arial'; ctx.fillText('OVR', x + w - 84, y + 35); ctx.fillText('SALARY', x + w - 34, y + 35);
  ctx.fillStyle = inDeal ? '#ff9d1a' : 'rgba(255,255,255,.12)'; ctx.beginPath(); ctx.arc(x + w - 15, y + 24, 9, 0, 7); ctx.fill();
  if (inDeal) { ctx.fillStyle = '#1a1206'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.fillText('✔', x + w - 15, y + 25); }
}
function drawTrades() {
  const S = season, T = trState(), o = C.teams[T.t], me = C.teams[S.me], tt = performance.now() / 1000, open = tradesOpen();
  // who you're talking to
  panel(20, 74, 920, 46, null);
  if (T.row === 0) { ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(20, 74, 920, 46, 8); ctx.stroke(); }
  hubTile('◀', 24, 80, 36, 34, false, () => { T.row = 0; trTeam(-1); }, 16); badge(o, 82, 97, 36, false);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.font = 'italic 900 17px "Arial Black", Arial'; fitText(teamName(o).toUpperCase(), 106, 90, 290);
  const M = moodOf(T.t), rank = standings().indexOf(T.t) + 1;
  ctx.font = 'bold 12px Arial'; ctx.fillStyle = '#9aa4b2'; ctx.fillText(recStr(T.t) + '  ·  #' + rank + '  ·  ', 106, 109);
  const mx = 106 + ctx.measureText(recStr(T.t) + '  ·  #' + rank + '  ·  ').width; ctx.fillStyle = M.col; ctx.fillText(M.name, mx, 109);
  hubTile('▶', 404, 80, 36, 34, false, () => { T.row = 0; trTeam(1); }, 16);
  tapZone(64, 76, 330, 42, () => openTeam(T.t)); // their name: the team page
  ctx.textAlign = 'right'; ctx.font = 'bold 12px Arial'; ctx.fillStyle = '#c9d1d9';
  ctx.fillText('PAYROLL  YOU ' + money(payroll(S.me)) + ' / ' + money(SEASON_CAP) + '     THEM ' + money(payroll(T.t)), 924, 90);
  ctx.fillStyle = open ? '#ffd866' : '#ff6a5a'; ctx.fillText(open ? 'TRADE DEADLINE: AFTER GAME ' + tradeDeadline() : S.phase === 'regular' ? 'THE TRADE DEADLINE HAS PASSED' : 'TRADES CLOSED UNTIL NEXT SEASON', 924, 109);
  // the two fives
  panel(20, 126, 450, 292, 'YOU GIVE'); panel(490, 126, 450, 292, 'YOU GET');
  ctx.textAlign = 'right'; ctx.fillStyle = '#6a7482'; ctx.font = '10px Arial'; ctx.fillText(me.abbr, 456, 142); ctx.fillText(o.abbr, 926, 142);
  for (let i = 0; i < 5; i++) {
    const y = 152 + i * 52, cur = T.row === i + 1;
    tradeRow(S.roster[i], i, S.me, 28, y, 434, T.mine.includes(i), cur && T.side === 0, S.myJ, tt);
    tradeRow(o.players[i], i, T.t, 498, y, 434, T.theirs.includes(i), cur && T.side === 1, 0, tt);
    tapZone(28, y, 434, 48, () => trToggle(0, i)); tapZone(498, y, 434, 48, () => trToggle(1, i));
    tapZone(30, y + 2, 44, 44, () => openProfile(S.me, i)); tapZone(500, y + 2, 44, 44, () => openProfile(T.t, i));
  }
  // the deal
  panel(20, 424, 920, 78, null);
  const n1 = T.mine.length, n2 = T.theirs.length;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = 'bold 13px Arial';
  if (n1 && n1 === n2) {
    const us = dealFor(S.me, T.mine.slice().sort(), T.theirs.slice().sort().map(i => o.players[i])), before = teamOvr(me), after = before + us.d / 5;
    ctx.fillStyle = '#c9d1d9'; ctx.fillText('YOUR TEAM OVR  ' + before.toFixed(2) + '  →  ', 36, 444);
    const w1 = ctx.measureText('YOUR TEAM OVR  ' + before.toFixed(2) + '  →  ').width; ctx.fillStyle = after >= before ? '#3ddc84' : '#ff6a5a'; ctx.fillText(after.toFixed(2), 36 + w1, 444);
    ctx.fillStyle = '#c9d1d9'; ctx.fillText('     PAYROLL  ' + money(payroll(S.me)) + '  →  ' + money(payroll(S.me) + us.ds), 36 + w1 + 40, 444);
  } else { ctx.fillStyle = '#9aa4b2'; ctx.fillText(n1 + n2 ? 'Same number of players on each side: you give ' + n1 + ', you get ' + n2 : 'Pick players on both sides, then PROPOSE. They only say yes if it helps them too.', 36, 444); }
  const m = T.msg && PR.sT - T.msg[1] < 4 ? T.msg : null;
  if (m) { ctx.fillStyle = m[2] ? '#3ddc84' : '#ff6a5a'; ctx.font = 'bold 14px Arial'; fitText(m[0], 36, 466, 680); }
  const moves = (S.feed || []).filter(e => e.k !== 'perf').slice(-5).reverse();
  ctx.font = '12px Arial'; ctx.fillStyle = '#8b95a5';
  if (moves.length) { const e = moves[Math.floor(PR.sT / 4) % moves.length]; ctx.fillStyle = '#ffd23a'; ctx.font = 'bold 11px Arial'; ctx.fillText('LEAGUE WIRE', 36, 488); ctx.fillStyle = '#c9d1d9'; ctx.font = '12px Arial'; fitText(moveText(e), 120, 488, 600); }
  else ctx.fillText('LEAGUE WIRE  ·  No moves around the league yet', 36, 488);
  const bsel = T.row === 6;
  ctx.fillStyle = bsel ? '#ff9d1a' : 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.roundRect(752, 436, 172, 54, 12); ctx.fill();
  if (bsel) { ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 2; ctx.stroke(); }
  heavy('PROPOSE', 838, 456, 17, bsel ? ['#fff', '#fff3c4'] : ['#cfd6df', '#7d8796'], { edgeW: 3, shadow: false });
  heavy('TRADE', 838, 476, 13, bsel ? ['#fff', '#fff3c4'] : ['#cfd6df', '#7d8796'], { edgeW: 3, shadow: false });
  tapZone(748, 432, 180, 62, () => { T.row = 6; proposeTrade(); });
  hubFooter('Tap players to add them  ·  tap a face for his profile  ·  ◀ ▶ other teams');
}

/* ----- the FREE AGENTS tab ----- */
function faState() { if (!PR.fa) PR.fa = { r: 0, slot: null, ask: false, msg: null }; return PR.fa; }
const faSlot = F => natPos(season.fa[F.r].pd); // a free agent only ever plays his own position
function updateFA(ud, lr) {
  const S = season, F = faState(); ensureFA(); const n = S.fa.length;
  const say = (m, ok) => { F.msg = [m, PR.sT, !!ok]; if (ok) SFX.swish(); else SFX.menu(); };
  if (!n) return;
  F.r = Math.min(F.r, n - 1);
  if (ud) { F.r = (F.r + ud + n) % n; F.slot = null; F.ask = false; SFX.menu(); }
  if (confirmKey()) faSign();
}
function faSign() {
  const S = season, F = faState(); if (!S.fa.length) return;
  const say = (m, ok) => { F.msg = [m, PR.sT, !!ok]; if (ok) SFX.swish(); else SFX.menu(); };
  if (!faOpen()) return say('Free agency is closed until next season');
  const f = S.fa[F.r], i = faSlot(F), ask = faAsk(f.pd), cur = S.roster[i], ds = ask - salOf(cur, i);
  if (ds > 0 && payroll(S.me) + ds > SEASON_CAP) return say('Over the cap: that adds ' + money(ds) + ' and you have ' + money(Math.max(0, SEASON_CAP - payroll(S.me))) + ' of room');
  if (!F.ask) { F.ask = true; SFX.menu(); return; }
  const inn = f.pd.name, out = cur.name;
  signFA(S.me, i, F.r, ask); F.ask = false; F.slot = null; PR.cardKey = null;
  say('Signed ' + inn + '! ' + out + ' is a free agent now', true); seasonSave();
}
function drawFreeAgents() {
  const S = season, F = faState(); ensureFA();
  const me = C.teams[S.me], col = kit(me, S.myJ), t = performance.now() / 1000, n = S.fa.length;
  panel(20, 74, 440, 428, 'FREE AGENTS  (' + n + ')');
  ctx.textBaseline = 'middle'; ctx.font = 'bold 10px Arial'; ctx.fillStyle = '#6a7482';
  ctx.textAlign = 'left'; ctx.fillText('POS', 34, 106); ctx.fillText('PLAYER', 74, 106); ctx.textAlign = 'right'; ctx.fillText('OVR', 370, 106); ctx.fillText('ASKING', 440, 106);
  const vis = 15, top = clamp(F.r - 7, 0, Math.max(0, n - vis));
  for (let k = top; k < Math.min(n, top + vis); k++) {
    const f = S.fa[k], y = 124 + (k - top) * 25, sel = k === F.r, p = natPos(f.pd), ovr = RATINGS.ovr(f.pd, p);
    ctx.fillStyle = sel ? '#ff9d1a' : k % 2 ? 'rgba(255,255,255,.03)' : 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(28, y - 11, 424, 22, 6); ctx.fill();
    ctx.textAlign = 'left'; ctx.fillStyle = sel ? '#1a1206' : '#ff6ad5'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillText(POS[p], 34, y + 1);
    ctx.fillStyle = sel ? '#1a1206' : '#fff'; ctx.font = 'bold 12px Arial'; fitText(f.pd.name.toUpperCase(), 74, y + 1, 170);
    if (f.from != null && C.teams[f.from]) {
      ctx.fillStyle = sel ? '#3a2406' : '#8b95a5'; ctx.font = '10px Arial'; ctx.fillText('ex-' + C.teams[f.from].abbr, 252, y + 1);
      if (f.day != null && S.day - f.day <= 3) { ctx.fillStyle = sel ? '#1a1206' : '#3ddc84'; ctx.font = 'italic 900 9px "Arial Black", Arial'; ctx.fillText('NEW', 300, y + 1); }
    }
    ctx.textAlign = 'right'; ctx.fillStyle = sel ? '#1a1206' : rateCol(ovr); ctx.font = 'bold 13px Consolas, monospace'; ctx.fillText(ovr.toFixed(1), 370, y + 1);
    ctx.fillStyle = sel ? '#1a1206' : '#3ddc84'; ctx.font = 'bold 12px Arial'; ctx.fillText(money(faAsk(f.pd)), 440, y + 1);
    tapZone(28, y - 12, 424, 25, () => { if (F.r !== k) { F.r = k; F.ask = false; F.slot = null; SFX.menu(); } });
  }
  if (n > vis) {
    ctx.fillStyle = '#6a7482'; ctx.font = '10px Arial'; ctx.textAlign = 'center'; ctx.fillText((top + 1) + '-' + Math.min(n, top + vis) + ' of ' + n, 240, 494);
    const pg = d => { F.r = clamp(F.r + d, 0, n - 1); F.ask = false; F.slot = null; SFX.menu(); };
    hubTile('▲', 30, 480, 60, 20, false, () => pg(-vis), 11); hubTile('▼', 390, 480, 60, 20, false, () => pg(vis), 11);
  }
  panel(470, 74, 470, 428, null);
  if (!n) { hubFooter('No free agents right now'); return; }
  const f = S.fa[F.r], i = faSlot(F), cur = S.roster[i], ask = faAsk(f.pd), ds = ask - salOf(cur, i), pay = payroll(S.me);
  const since = cardIntro('fa' + F.r + ':' + i);
  ctx.textAlign = 'center'; ctx.fillStyle = '#3ddc84'; ctx.font = 'italic 900 13px "Arial Black", Arial'; ctx.fillText('SIGN', 556, 92);
  ctx.fillStyle = '#ff6a5a'; ctx.fillText('RELEASE', 854, 92);
  const e = 1 - Math.pow(1 - clamp(since / 0.3, 0, 1), 3);
  ctx.save(); ctx.globalAlpha = e; stripCard(f.pd, i, me, col, 486 - (1 - e) * 30, 102, 140, 214, true, t, false, { pose: CARD_POSES[(F.r * 3 + i) % CARD_POSES.length] }); ctx.restore();
  stripCard(cur, i, me, col, 784, 102, 140, 214, false, t, false, { pose: 'arms', dim: true });
  tapZone(784, 102, 140, 214, () => openProfile(S.me, i)); // the man he'd replace
  // the swap, in the middle
  heavy(POS[i], 705, 150, 20, ['#fff', '#ffd23a'], { edgeW: 4 });
  const dO = RATINGS.ovr(f.pd, i) - RATINGS.ovr(cur, i);
  ctx.textAlign = 'center'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText('OVR CHANGE', 705, 190);
  ctx.fillStyle = dO >= 0 ? '#3ddc84' : '#ff6a5a'; ctx.font = 'italic 900 22px "Arial Black", Arial'; ctx.fillText((dO >= 0 ? '+' : '') + dO.toFixed(1), 705, 212);
  ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText('SALARY CHANGE', 705, 246);
  ctx.fillStyle = ds <= 0 ? '#3ddc84' : '#ffd866'; ctx.font = 'italic 900 18px "Arial Black", Arial'; ctx.fillText((ds > 0 ? '+' : ds < 0 ? '-' : '') + money(Math.abs(ds)), 705, 266);
  ctx.textBaseline = 'alphabetic'; drawRatingGrid(f.pd, 488, 344, 6, 74, 20); ctx.textBaseline = 'middle';
  ctx.textAlign = 'left'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 12px Arial';
  ctx.fillText(fullName(f.pd).toUpperCase() + '  ·  ' + POS[natPos(f.pd)] + '  ·  ' + SPECIALTY[topSkill(f.pd)], 488, 326);
  const over = ds > 0 && pay + ds > SEASON_CAP;
  ctx.fillStyle = over ? '#ff6a5a' : '#c9d1d9'; ctx.fillText('PAYROLL  ' + money(pay) + '  →  ' + money(pay + ds) + '   ·   CAP ' + money(SEASON_CAP), 488, 418);
  const bx = 488, by = 432, ok = faOpen() && !over;
  ctx.fillStyle = F.ask ? '#3ddc84' : ok ? '#ff9d1a' : 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.roundRect(bx, by, 436, 34, 10); ctx.fill();
  heavy(!faOpen() ? 'FREE AGENCY IS CLOSED' : over ? 'NOT ENOUGH CAP ROOM' : F.ask ? 'TAP AGAIN — SIGN HIM, RELEASE ' + lastName(cur.name).toUpperCase() : 'SIGN FOR ' + money(ask), bx + 218, by + 17, 15, ok ? ['#fff', '#fff3c4'] : ['#9aa4b2', '#6a7482'], { edgeW: 3, shadow: false, maxW: 410 });
  tapZone(bx, by - 2, 436, 38, faSign);
  if (F.ask) { hubTile('CANCEL', 834, 470, 90, 26, false, () => { F.ask = false; SFX.menu(); }, 11); }
  const m = F.msg && PR.sT - F.msg[1] < 4 ? F.msg : null;
  if (m) { ctx.textAlign = 'left'; ctx.fillStyle = m[2] ? '#3ddc84' : '#ff6a5a'; ctx.font = 'bold 13px Arial'; fitText(m[0], 488, 484, F.ask ? 336 : 436); }
  hubFooter('Tap a free agent, then SIGN (he replaces your ' + POS[i] + ')  ·  tap ' + lastName(cur.name).toUpperCase() + ' for his profile');
}

/* ----- the season hub ----- */
const LEADER_CATS = [['POINTS', 'pts'], ['REBOUNDS', 'reb'], ['ASSISTS', 'ast'], ['STEALS', 'stl'], ['BLOCKS', 'blk'], ['3-POINTERS MADE', 'tpm'], ['FIELD GOAL %', 'fg'], ['FREE THROW %', 'ftp']];
function leaderVal(s, k) {
  if (k === 'fg') return s.fga >= s.gp * 3 ? s.fgm / s.fga * 100 : -1;
  if (k === 'ftp') return s.fta >= s.gp ? s.ftm / s.fta * 100 : -1;
  return avgOf(s, k);
}
function leaders(k, n = 10) {
  const S = season, minGp = Math.max(1, Math.floor(S.day * 0.4));
  return Object.keys(S.ps).filter(key => S.ps[key].gp >= minGp && leaderVal(S.ps[key], k) >= 0)
    .sort((a, b) => leaderVal(S.ps[b], k) - leaderVal(S.ps[a], k)).slice(0, n);
}
function teamTotals(t) {
  const S = season, R = S.rec[t], gp = R.w + R.l, sum = k => [0, 1, 2, 3, 4].reduce((a, i) => a + ((S.ps[pkey(t, i)] || {})[k] || 0), 0);
  const per = v => (gp ? v / gp : 0);
  return { gp, ppg: per(R.pf), opp: per(R.pa), diff: per(R.pf - R.pa), rpg: per(sum('reb')), apg: per(sum('ast')), spg: per(sum('stl')), bpg: per(sum('blk')),
    fg: sum('fga') ? sum('fgm') / sum('fga') * 100 : 0, tp: per(sum('tpm')) };
}
// a team's league rank on offense and defense: by points scored / allowed once games are played, before that by the roster's ratings
function teamOffDefRanks(t) {
  const n = C.teams.length, ids = [...Array(n).keys()], tt = ids.map(teamTotals);
  const rank = (v, i, hi) => 1 + v.filter(y => (hi ? y > v[i] + 1e-9 : y < v[i] - 1e-9)).length;
  if (tt[t].gp > 0) {
    const off = tt.map(x => (x.gp ? x.ppg : -1)), def = tt.map(x => (x.gp ? x.opp : 999));
    return { off: rank(off, t, true), def: rank(def, t, false), n, by: 'POINTS SCORED / ALLOWED' };
  }
  const G = RATINGS.group, avg = (tm, f) => { const ps = tm.players.slice(0, 5); return ps.reduce((a, pd, i) => a + f(pd, i), 0) / ps.length; };
  const off = C.teams.map(tm => avg(tm, pd => G(pd, 0) * 0.45 + G(pd, 3) * 0.35 + G(pd, 2) * 0.2)), def = C.teams.map(tm => avg(tm, pd => G(pd, 1)));
  return { off: rank(off, t, true), def: rank(def, t, true), n, by: 'PLAYER RATINGS' };
}
const TEAM_COLS = [['PPG', 'ppg'], ['OPP', 'opp'], ['DIFF', 'diff'], ['RPG', 'rpg'], ['APG', 'apg'], ['SPG', 'spg'], ['BPG', 'bpg'], ['FG%', 'fg'], ['3PM', 'tp']];
function updateHub(dt) {
  const S = season; PR.sT += dt;
  if (PR.simAsk) { updateSimAsk(); return; }
  if (S.xpNews && S.xpNews.rows.length) { updateXpPop(); return; }
  if (PR.prof) { updateProfile(); return; }
  if (PR.news) { updateNewsList(); return; }
  if (PR.team) { updateTeamView(); return; }
  if (PR.prev) { updatePreview(); return; }
  if (PR.pc && PR.st === 4) { updatePractice(); return; }
  if (PR.st === 0 && PR.kit) { updateKitPick(); return; }
  if (PR.st === 0 && PR.sch) { updateSchedule(); return; }
  const nTabs = SEASON_TABS.length, tab = PR.st, ud = (hit('down') ? 1 : 0) - (hit('up') ? 1 : 0), lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  const tabKey = (pressed.KeyE || pressed.BracketRight ? 1 : 0) - (pressed.KeyQ || pressed.BracketLeft ? 1 : 0);
  if (backKey()) {
    if (tab !== 0) { PR.st = 0; PR.quitAsk = false; SFX.menu(); return; } // back to HOME
    if (PR.quitAsk) { seasonSave(); goMain(); return; } PR.quitAsk = true; SFX.menu(); return;
  }
  if (PR.quitAsk && (ud || lr || tabKey || confirmKey())) { PR.quitAsk = false; return; }
  if (tabKey || (lr && tab !== 4 && tab < 7)) { PR.st = (tab + (tabKey || lr) + nTabs) % nTabs; PR.quitAsk = false; SFX.menu(); return; }
  if (tab === 0) {
    const A = homeActions();
    if (ud) { PR.sa = (PR.sa + ud + A.length) % A.length; SFX.menu(); }
    if (confirmKey()) { PR.quitAsk = false; doAction(A[PR.sa][1]); }
  } else if (tab === 7) updateTrades(ud, lr);
  else if (tab === 8) updateFA(ud, lr);
  else if (tab === 5) { if (confirmKey() && S.awards) { PR.awRace = !PR.awRace; SFX.menu(); } }
  else if (tab === 2) { if (ud) { PR.sl = (PR.sl + ud + LEADER_CATS.length) % LEADER_CATS.length; SFX.menu(); } if (confirmKey()) { PR.lt = !PR.lt; SFX.menu(); } }
  else if (tab === 1) { if (ud) { PR.sr = ((PR.sr || 0) + ud + C.teams.length) % C.teams.length; SFX.menu(); } if (confirmKey()) openTeam(standings()[PR.sr || 0]); }
  else if (tab === 3) {
    if (ud) { PR.ss = clamp(PR.ss + ud, 0, C.teams.length - 16); }
    if (confirmKey()) { PR.sc = ((PR.sc ?? 0) + 1) % TEAM_COLS.length; SFX.menu(); }
  } else if (tab === 4) {
    if (pressed.KeyP) { openPractice(); return; }
    if (lr) { PR.tpk = (PR.tpk + lr + 5) % 5; PR.tpkAt = PR.sT; SFX.menu(); }
    if (ud) { PR.trk = (PR.trk + ud + RATINGS.KEYS.length) % RATINGS.KEYS.length; SFX.menu(); }
    if (confirmKey()) trainUp();
  }
}
function recStr(t) { const R = season.rec[t]; return `${R.w}-${R.l}`; }
function skewPath(x, y, w, h, sk) { ctx.beginPath(); ctx.moveTo(x + sk, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - sk, y + h); ctx.lineTo(x, y + h); ctx.closePath(); }
// a slanted button in the main menu's colors: gold when chosen, orange otherwise
function menuButton(x, y, w, h, sel, t) {
  const sk = Math.min(10, h * 0.4);
  ctx.save();
  ctx.save(); ctx.translate(3, 4); skewPath(x, y, w, h, sk); ctx.fillStyle = 'rgba(40,10,0,.5)'; ctx.fill(); ctx.restore();
  if (sel) { ctx.save(); ctx.shadowColor = 'rgba(255,240,160,.9)'; ctx.shadowBlur = 14 + Math.sin(t * 5) * 4; skewPath(x, y, w, h, sk); ctx.fillStyle = '#ffd23a'; ctx.fill(); ctx.restore(); }
  skewPath(x, y, w, h, sk); const g = ctx.createLinearGradient(x, y, x + w * 0.3, y + h);
  if (sel) { g.addColorStop(0, '#fff6b0'); g.addColorStop(0.45, '#ffd23a'); g.addColorStop(1, '#ff9a12'); } else { g.addColorStop(0, '#ffb04a'); g.addColorStop(0.55, '#f2700f'); g.addColorStop(1, '#b23e02'); }
  ctx.fillStyle = g; ctx.fill();
  ctx.lineJoin = 'round'; ctx.strokeStyle = '#2a0c00'; ctx.lineWidth = sel ? 4 : 3; ctx.stroke();
  ctx.strokeStyle = sel ? '#ffffff' : 'rgba(255,235,200,.85)'; ctx.lineWidth = sel ? 2 : 1.2; ctx.stroke();
  ctx.restore();
}
function hubFrame(title) {
  const S = season, me = C.teams[S.me], t = PR.sT || 0;
  menuBackdrop(t);
  // top bar, like the main menu's: your badge and the screen's name on the left, pills on the right
  const tb = ctx.createLinearGradient(0, 0, 0, 44); tb.addColorStop(0, 'rgba(40,10,0,.9)'); tb.addColorStop(1, 'rgba(40,10,0,0)');
  ctx.fillStyle = tb; ctx.fillRect(0, 0, W, 44);
  badge(me, 26, 19, 30, false);
  heavy(title, 48, 20, 20, ['#ffffff', '#ffe27a', '#ff9d1a'], { align: 'left', edgeW: 4, maxW: 440 });
  const ph = S.phase === 'regular' ? `GAME ${Math.min(S.day + 1, S.sched.length)} OF ${S.sched.length}` : S.phase === 'playoffs' ? PO_ROUNDS[S.po.round] : 'SEASON OVER';
  const pills = ['SLOT ' + (SEASON_SLOT + 1), me.abbr + '  ' + recStr(S.me), ph];
  let px = W - 14; ctx.font = 'bold 12px Arial'; ctx.textBaseline = 'middle';
  for (let k = pills.length - 1; k >= 0; k--) {
    const tw = ctx.measureText(pills[k]).width + 26; px -= tw;
    ctx.fillStyle = 'rgba(50,14,0,.85)'; ctx.strokeStyle = '#ffb04a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(px, 7, tw, 24, 12); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(pills[k], px + tw / 2, 19.5); px -= 8;
  }
  // the tabs, as a row of little slanted tiles
  const tw = (W - 36) / SEASON_TABS.length;
  SEASON_TABS.forEach((n, i) => {
    const x = 18 + i * tw, on = i === PR.st;
    menuButton(x + 2, 40, tw - 4, 26, on, t);
    tapZone(x + 2, 40, tw - 4, 26, () => { if (PR.st !== i) { PR.st = i; PR.quitAsk = false; PR.kit = null; PR.sch = null; SFX.menu(); } });
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'italic 900 11px "Arial Black", Arial';
    ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = on ? 'rgba(255,255,255,.5)' : '#2a0c00';
    ctx.save(); const mw = tw - 16, ww = ctx.measureText(n).width; ctx.translate(x + tw / 2, 54); if (ww > mw) ctx.scale(mw / ww, 1);
    ctx.strokeText(n, 0, 0); ctx.fillStyle = on ? '#2a0c00' : '#ffffff'; ctx.fillText(n, 0, 0); ctx.restore();
  });
}
/* ===== season hub, round two: a simple tappable bottom bar, a player profile, a game preview,
   team leaders and a fuller standings table ===== */
// a tap that acts like a key press this frame (the hub's own key handling does the rest)
const tapKey = code => () => { pressed[code] = true; };
// a slanted tile with a label, tappable (the main menu's look)
function hubTile(label, x, y, w, h, on, fn, size = 12) {
  const t = PR.sT || 0;
  menuButton(x, y, w, h, on, t);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `italic 900 ${size}px "Arial Black", Arial`;
  ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = on ? 'rgba(255,255,255,.5)' : '#2a0c00';
  ctx.save(); const mw = w - 18, ww = ctx.measureText(label).width; ctx.translate(x + w / 2, y + h / 2 + 1); if (ww > mw) ctx.scale(mw / ww, 1);
  ctx.strokeText(label, 0, 0); ctx.fillStyle = on ? '#2a0c00' : '#ffffff'; ctx.fillText(label, 0, 0); ctx.restore();
  if (fn) tapZone(x - 4, y - 4, w + 8, h + 8, fn);
}
// ◀ LABEL ▶ in the middle of the bottom bar: flips between the views of a tab
function hubPager(label, prev, next) {
  const x = W / 2 - 140, y = H - 40, w = 280, h = 36;
  ctx.fillStyle = 'rgba(50,14,0,.9)'; ctx.strokeStyle = '#ffb04a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(x, y, w, h, 13); ctx.fill(); ctx.stroke();
  for (const [ax, dir] of [[x + 22, -1], [x + w - 22, 1]]) { ctx.fillStyle = '#ffd23a'; ctx.beginPath(); ctx.moveTo(ax + dir * 8, y + h / 2); ctx.lineTo(ax - dir * 7, y + h / 2 - 10); ctx.lineTo(ax - dir * 7, y + h / 2 + 10); ctx.fill(); }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.font = 'italic 900 15px "Arial Black", Arial'; ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  tapZone(x - 6, y - 6, w / 2 + 6, h + 12, () => { prev(); SFX.menu(); });
  tapZone(x + w / 2, y - 6, w / 2 + 6, h + 12, () => { next(); SFX.menu(); });
}
// the next thing to do (play / sim), from anywhere in the hub
function continueLabel() { const A = homeActions(); return A[0][0]; }

/* ----- a player's career: the teams he's played for, his accolades, his season grade ----- */
const LEGACY_KEY = 'franchise-hoopin-legacy'; // finished seasons' accolades, by player name: { seasonId: { name: [labels] } }
function legacyAll() { try { return JSON.parse(localStorage.getItem(LEGACY_KEY)) || {}; } catch (e) { return {}; } }
// the teams he played for before this one, oldest first (from his own record, or the league news for older saves)
function formerTeams(pd, t) {
  let past = pd.past;
  if (!past) {
    past = [];
    const ev = (season.feed || []).filter(e => e.k === 'trade' || e.k === 'sign').sort((a, b) => a.day - b.day);
    for (const e of ev) {
      if (e.k === 'trade') { if ((e.ga || []).includes(pd.name)) past.push(e.a); else if ((e.gb || []).includes(pd.name)) past.push(e.b); }
      else if (e.out === pd.name) past.push(e.t);
    }
  }
  return past.filter((x, k, a) => x !== t && C.teams[x] && a.indexOf(x) === k);
}
// this season's accolades, live: awards (once they're handed out), the title, Finals MVP, nights as the top performer, league-leading spots
function seasonAccolades(pd, t, i) {
  const S = season, out = [], P = S.po, key = pkey(t, i);
  if (S.awards) for (const a of S.awards) {
    if (a.key && pdOf(a.key) === pd) out.push([{ MVP: 'MVP', DPOY: 'Defensive POY', MIP: 'Most Improved', PTS: 'Scoring Champ', REB: 'Rebounding Champ', AST: 'Assists Champ' }[a.id] || a.title, 1]);
    if (a.keys && a.keys.some(k => pdOf(k) === pd)) out.push(['All-League 1st Team', 1]);
  }
  if (P && P.champ != null && P.champ === t) out.push(['Champion', 1]);
  if (P && P.fmvp && pdOf(P.fmvp) === pd) out.push(['Finals MVP', 1]);
  const nights = (S.feed || []).filter(e => e.k === 'perf' && e.pd && e.pd.name === pd.name).length;
  if (nights) out.push(['Top Performance', nights, true]);
  if (S.phase === 'regular' && S.ps[key] && S.ps[key].gp) for (const [cat, k] of LEADER_CATS) { const L = leaders(k, 1); if (L[0] === key) out.push([cat.replace('3-POINTERS MADE', '3PM').replace(' %', '%') + ' Leader', 1, true]); }
  return out;
}
// everything: past seasons from the legacy book, plus this one live; "2x MVP" style
function accolades(pd, t, i) {
  const tally = new Map(), add = (l, n, minor) => { const o = tally.get(l) || { n: 0, minor }; o.n += n; tally.set(l, o); };
  const L = legacyAll();
  for (const sid in L) if (sid !== String(season.id) && L[sid][pd.name]) for (const [l, n, m] of L[sid][pd.name]) if (!/Leader$/.test(l)) add(l, n, m);
  for (const [l, n, m] of seasonAccolades(pd, t, i)) add(l, n, m);
  const ORDER = ['Champion', 'Finals MVP', 'MVP', 'Defensive POY', 'All-League 1st Team', 'Scoring Champ', 'Rebounding Champ', 'Assists Champ', 'Most Improved'];
  return [...tally].map(([l, o]) => [l, o.n, o.minor]).sort((a, b) => (a[2] ? 1 : 0) - (b[2] ? 1 : 0) || ((ORDER.indexOf(a[0]) + 1 || 99) - (ORDER.indexOf(b[0]) + 1 || 99)) || b[1] - a[1]);
}
// write this season's accolades into the legacy book (when the title is decided)
function recordLegacy() {
  const S = season; if (!S.id) S.id = Date.now();
  const book = legacyAll(), mine = {};
  C.teams.forEach((tm, t) => tm.players.forEach((pd, i) => { const a = seasonAccolades(pd, t, i).filter(([l]) => !/Leader$/.test(l)); if (a.length) mine[pd.name] = a; }));
  book[S.id] = mine;
  try { localStorage.setItem(LEGACY_KEY, JSON.stringify(book)); } catch (e) { /* full: skip */ }
}
// his season grade: each game's grade score rebuilt from the box (as the in-game grade adds it up), averaged, as a letter
function seasonGrade(t, i) {
  const S = season, opt = C.rules.quarterMinuteOptions[S.mins] ?? 3, scale = clamp(C.rules.quarters * opt * 60 / 240, 1, 3);
  const G = lastGames(t, i, 999); if (!G.length) return null;
  let sum = 0;
  for (const [, , , , , them, b] of G) {
    if (!b) continue;
    const [pts, reb, oreb, ast, stl, blk, to, fgm, fga, , ftm, fta] = b;
    sum += (pts - ftm) + ftm * 0.7 + ast * 1.5 + (reb - oreb) + oreb * 1.4 + stl * 2 + blk * 1.5 - to * 2 - (fga - fgm) * 0.9 - (fta - ftm) * 0.6 - them / 5 * 0.6;
  }
  const v = sum / G.length / scale;
  for (const [min, l] of GRADE_STEPS) if (v >= min) return l;
  return 'F';
}
// his 3-point shooting, from the games where attempts were kept
function threePct(t, i) { // games from before attempts were kept: estimated from how well he shoots it
  const pd = C.teams[t].players[i], est = clamp(0.26 + (((pd && pd.three) || 5) - 5) * 0.025, 0.18, 0.5);
  let m = 0, a = 0;
  for (const G of lastGames(t, i, 999)) { const b = G[6]; if (!b) continue; m += b[9] || 0; a += b[12] != null ? b[12] : Math.round((b[9] || 0) / est); }
  return a ? Math.round(m / a * 100) + '%' : '—';
}
// a little jersey in the team's colors with its logo on it
function miniJersey(tm, x, y, w = 30, h = 36) {
  const k = kit(tm, 0), sw = w * 0.26;
  ctx.save(); ctx.beginPath();
  ctx.moveTo(x, y + h * 0.12); ctx.lineTo(x + sw, y); ctx.quadraticCurveTo(x + w / 2, y + h * 0.32, x + w - sw, y); ctx.lineTo(x + w, y + h * 0.12);
  ctx.lineTo(x + w - 3, y + h * 0.36); ctx.lineTo(x + w - 3, y + h); ctx.lineTo(x + 3, y + h); ctx.lineTo(x + 3, y + h * 0.36); ctx.closePath();
  ctx.fillStyle = k.jersey; ctx.fill(); ctx.strokeStyle = k.trim; ctx.lineWidth = 2; ctx.stroke();
  ctx.clip(); badge(tm, x + w / 2, y + h * 0.62, w * 0.58, false);
  ctx.restore();
}
// accolade pills: gold for awards, grey for the smaller ones
function accoladePills(list, x, y, maxW) {
  let px = x; ctx.font = 'bold 11px Arial'; ctx.textBaseline = 'middle';
  for (let k = 0; k < list.length; k++) {
    const [l, n, minor] = list[k], txt = (n > 1 ? n + 'x ' : '') + l, w = ctx.measureText(txt).width + 18;
    if (px + w > x + maxW) { const more = '+' + (list.length - k); ctx.fillStyle = '#9aa4b2'; ctx.textAlign = 'left'; ctx.fillText(more, px + 2, y + 11); break; }
    ctx.fillStyle = minor ? 'rgba(200,200,210,.85)' : '#c8780f'; ctx.beginPath(); ctx.roundRect(px, y, w, 22, 6); ctx.fill();
    if (!minor) { ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 1.2; ctx.stroke(); }
    ctx.fillStyle = minor ? '#2a1a0a' : '#fff'; ctx.textAlign = 'center'; ctx.fillText(txt, px + w / 2, y + 11.5);
    px += w + 6;
  }
}

// ----- the league's player ranking: every player, free agents too. Mostly how he's played (his game grades),
// then his rating; the fewer games he's played, the more the rating counts
let RANK_CACHE = null;
function perfOf(s) { // a game grade's score, per game, from his season totals
  if (!s || !s.gp) return null;
  const opt = C.rules.quarterMinuteOptions[season.mins] ?? 3, scale = clamp(C.rules.quarters * opt * 60 / 240, 1, 3), v = k => s[k] || 0;
  return ((v('pts') - v('ftm')) + v('ftm') * 0.7 + v('ast') * 1.5 + (v('reb') - v('oreb')) + v('oreb') * 1.4 + v('stl') * 2 + v('blk') * 1.5
    - v('to') * 2 - (v('fga') - v('fgm')) * 0.9 - (v('fta') - v('ftm')) * 0.6) / s.gp / scale;
}
function playerRanks() {
  const S = season, stamp = S.day + ':' + Object.keys(S.res || {}).length + ':' + (S.fa || []).length + ':' + (S.feed || []).length;
  if (RANK_CACHE && RANK_CACHE.stamp === stamp && RANK_CACHE.S === S) return RANK_CACHE.map;
  const pool = [];
  C.teams.forEach((tm, t) => tm.players.forEach((pd, i) => pool.push({ pd, s: S.ps[pkey(t, i)], ovr: RATINGS.ovr(pd, i) })));
  for (const f of S.fa || []) pool.push({ pd: f.pd, s: f.ps, ovr: RATINGS.ovr(f.pd, natPos(f.pd)) });
  for (const o of pool) o.perf = perfOf(o.s);
  const z = vals => { const n = vals.length || 1, m = vals.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / n) || 1; return x => (x - m) / sd; };
  const zo = z(pool.map(o => o.ovr)), played = pool.filter(o => o.perf != null), zp = z(played.map(o => o.perf));
  for (const o of pool) { const w = o.perf == null ? 0 : 0.75 * Math.min(1, o.s.gp / 5); o.score = w * (o.perf == null ? 0 : zp(o.perf)) + (1 - w) * zo(o.ovr); }
  pool.sort((a, b) => b.score - a.score || b.ovr - a.ovr);
  const map = new Map(); pool.forEach((o, k) => map.set(o.pd, k + 1));
  RANK_CACHE = { stamp, S, map, n: pool.length };
  return map;
}
/* ----- the player profile: card, what he's good at, his season, his ratings, his last games ----- */
// list: the players ←→ steps through ([team, slot] pairs), e.g. the leaders list he was picked from; his team if none
function openProfile(t, i, list, what) {
  list = list || C.teams[t].players.map((_, k) => [t, k]);
  const k = Math.max(0, list.findIndex(([a, b]) => a === t && b === i));
  PR.prof = { t, i, list, k, what: what || 'his teammates', at: PR.sT || 0 }; SFX.menu();
}
function profStep(d) { const P = PR.prof, n = P.list.length; if (n < 2) return; P.k = (P.k + d + n) % n; [P.t, P.i] = P.list[P.k]; P.at = PR.sT; SFX.menu(); }
function updateProfile() {
  const P = PR.prof, lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  if (backKey() || confirmKey()) { PR.prof = null; SFX.menu(); return; }
  if (lr) profStep(lr);
}
function lastGames(t, i, n = 5) { // his last n games: [day, opponent, home?, won, us, them, box row]
  const S = season, out = [], pd = C.teams[t].players[i], since = pd.moved ?? -1;
  for (let d = (S.res || []).length - 1; d >= 0 && out.length < n; d--) {
    if (d < since) break;
    for (const r of S.res[d] || []) {
      if (r[0] !== t && r[1] !== t) continue;
      const home = r[0] === t, us = home ? r[2] : r[3], them = home ? r[3] : r[2], box = (home ? r[4] : r[5])[i];
      out.push([d, home ? r[1] : r[0], home, us > them, us, them, box]);
    }
  }
  return out;
}
function drawProfile() {
  const S = season, P = PR.prof, tm = C.teams[P.t], i = P.i, pd = tm.players[i], R = RATINGS, s = S.ps[pkey(P.t, i)];
  const age = (PR.sT || 0) - P.at, grow = u => 1 - Math.pow(1 - clamp(u, 0, 1), 3), col = kit(tm, P.t === S.me ? S.myJ : 0);
  tapZone(0, 0, W, H, () => {}); // the profile is on top: taps don't reach the hub under it
  ctx.fillStyle = 'rgba(20,6,0,.7)'; ctx.fillRect(0, 0, W, H);
  panel(30, 56, 900, 446, null);
  // the card, and under it his team and contract
  ctx.save(); ctx.globalAlpha = grow(age / 0.2);
  drawPlayerCard(pd, i, col, tm, 48 - (1 - grow(age / 0.28)) * 24, 70, 190, 300, { t: age });
  ctx.restore();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  badge(tm, 72, 392, 28, false);
  ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial'; fitText(teamName(tm).toUpperCase(), 94, 386, 150);
  ctx.fillStyle = '#c9b8a8'; ctx.font = 'bold 11px Arial'; ctx.fillText(recStr(P.t) + '  ·  #' + (standings().indexOf(P.t) + 1) + ' in the league', 94, 401);
  { const best = R.KEYS.filter(k => pd[k] >= 9).sort((a, b) => pd[b] - pd[a]).slice(0, 4);
    ctx.textAlign = 'left'; ctx.fillStyle = '#ffe27a'; ctx.font = 'bold 9px Arial'; fitText(best.length ? best.map(k => SPECIALTY[k]).join('  ·  ') : 'ROLE PLAYER', 50, 417, 196); }
  ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.fillText('SALARY', 50, 429); ctx.fillText('LEAGUE RANK', 150, 429);
  ctx.fillStyle = '#3ddc84'; ctx.font = 'bold 15px Consolas, monospace'; ctx.fillText(money(salOf(pd, i)), 50, 443);
  { const rk = playerRanks().get(pd), top = rk && rk <= 10;
    if (rk) heavy('#' + rk, 150, 444, 17, top ? ['#fff3a0', '#ffb000'] : ['#ffffff', '#e8e8e8'], { align: 'left', edgeW: 3, shadow: false, edge: top ? '#4a2400' : '#1a1a1a' });
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; if (rk) { ctx.font = 'italic 900 17px "Arial Black", Arial'; const w = ctx.measureText('#' + rk).width; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.fillText('of ' + RANK_CACHE.n, 150 + w + 8, 445); } }
  // the teams he's played for: the ones before, then this one
  { const past = formerTeams(pd, P.t), all = [...past, P.t].slice(-5);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'left'; ctx.fillText(past.length ? 'TEAMS' : 'TEAMS  (no others yet)', 50, 458);
    all.forEach((x, k) => { miniJersey(C.teams[x], 48 + k * 40, 463, 36, 34); if (x === P.t) { ctx.fillStyle = '#ffd23a'; ctx.fillRect(52 + k * 40, 499, 28, 2); } }); }
  // name, position, what he's good at
  const o = R.ovr(pd, i), order = [0, 1, 2, 3, 4, 5].sort((a, b) => R.group(pd, b) - R.group(pd, a));
  heavy(fullName(pd).toUpperCase(), 262, 82, 22, ['#ffffff', '#fff3c4'], { align: 'left', edgeW: 4, shadow: false, maxW: 470 });
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 12px Arial';
  ctx.fillText(`${['POINT GUARD', 'SHOOTING GUARD', 'SMALL FORWARD', 'POWER FORWARD', 'CENTER'][i]}  ·  ${tierOf(o)[1]}` + (P.list.length > 1 ? `   ·   ${P.k + 1} of ${P.list.length}: ${P.what}` : ''), 262, 106);
  ctx.fillStyle = '#3ddc84'; ctx.font = 'bold 11px Arial'; fitText('STRENGTHS  ' + R.GROUPS[order[0]][0] + ', ' + R.GROUPS[order[1]][0], 262, 124, 300);
  ctx.fillStyle = '#ff8a6a'; fitText('WEAKNESS  ' + R.GROUPS[order[5]][0], 572, 124, 200);
  heavy(o.toFixed(1), 846, 96, 34, o >= 8 ? FIRE : [rateCol(o), rateCol(o)], { edgeW: 4, shadow: false });
  ctx.textAlign = 'center'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.fillText('OVERALL', 846, 120);
  hubTile('✕', 884, 62, 42, 34, false, () => { PR.prof = null; SFX.menu(); }, 16); // the box's corner
  // his season, in tiles
  const gp = s ? s.gp : 0, pct = (m, a) => (a ? Math.round(m / a * 100) + '%' : '—');
  const tiles = [['GP', String(gp)], ['PTS', fmt1(avgOf(s, 'pts'))], ['REB', fmt1(avgOf(s, 'reb'))], ['AST', fmt1(avgOf(s, 'ast'))], ['STL', fmt1(avgOf(s, 'stl'))],
    ['BLK', fmt1(avgOf(s, 'blk'))], ['TO', fmt1(avgOf(s, 'to'))], ['FG%', pct(s && s.fgm, s && s.fga)], ['3PM', fmt1(avgOf(s, 'tpm'))], ['3P%', threePct(P.t, i)], ['FT%', pct(s && s.ftm, s && s.fta)]];
  const grd = seasonGrade(P.t, i);
  tiles.forEach(([l, v], k) => {
    const x = 262 + k * 54.5;
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.roundRect(x, 140, 50, 42, 7); ctx.fill();
    ctx.textAlign = 'center'; ctx.fillStyle = k === 1 ? '#ffe27a' : '#fff'; ctx.font = 'bold 14px Consolas, monospace'; ctx.fillText(v, x + 25, 156);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.fillText(l, x + 25, 173);
  });
  { const x = 262 + 11 * 54.5; ctx.fillStyle = 'rgba(255,210,58,.16)'; ctx.beginPath(); ctx.roundRect(x, 140, 50, 42, 7); ctx.fill(); ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 1.2; ctx.stroke();
    heavy(grd || '—', x + 25, 156, 17, grd ? [gradeColor(grd), gradeColor(grd)] : ['#9aa4b2', '#9aa4b2'], { edgeW: 3, shadow: false });
    ctx.textAlign = 'center'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.fillText('GRADE', x + 25, 173); }
  ctx.textAlign = 'left'; ctx.fillStyle = '#c9b8a8'; ctx.font = 'bold 9px Arial'; ctx.fillText('SEASON AVERAGES  ·  GRADE: HIS GAME GRADES THIS SEASON', 262, 194);
  // his ratings: six groups, two columns
  R.GROUPS.forEach(([name, ks], n) => {
    const x = 262 + (n % 2) * 334, y = 206 + Math.floor(n / 2) * 50, gv = R.group(pd, n), w = 290, star = n === order[0] || n === order[1];
    iconDisc(x + 14, y + 12, 13, n, star ? '#ffd23a' : '#ffffff', '#1a1d26');
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.roundRect(x + 32, y + 2, w - 32, 18, 4); ctx.fill();
    const fill = grow((age - n * 0.04) / 0.4) * gv / 10, fg2 = ctx.createLinearGradient(0, y + 3, 0, y + 19); fg2.addColorStop(0, hexMix(rateCol(gv), '#ffffff', 0.35)); fg2.addColorStop(1, rateCol(gv));
    ctx.fillStyle = fg2; ctx.beginPath(); ctx.roundRect(x + 34, y + 4, Math.max(4, (w - 36) * fill), 14, 3); ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = 'bold 12px Consolas, monospace'; ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
    ctx.strokeText(gv.toFixed(1), x + 40, y + 12); ctx.fillText(gv.toFixed(1), x + 40, y + 12);
    ctx.font = 'italic 900 10px "Arial Black", Arial'; ctx.fillStyle = star ? '#ffe27a' : '#fff'; ctx.fillText(name, x + 32, y + 32);
    let cx = x + 36 + ctx.measureText(name).width + 10;
    for (const k of ks) { const l = R.LABEL[k] + ' '; ctx.font = 'bold 10px Arial'; ctx.fillStyle = '#c9b8a8'; ctx.fillText(l, cx, y + 32); cx += ctx.measureText(l).width; ctx.font = 'bold 11px Consolas, monospace'; ctx.fillStyle = rateCol(pd[k]); ctx.fillText(String(pd[k]), cx, y + 32); cx += ctx.measureText(String(pd[k])).width + 10; }
  });
  // his last five games
  const L = lastGames(P.t, i);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd23a'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillText('LAST GAMES', 262, 352);
  const LC = [['PTS', 0], ['REB', 1], ['AST', 3], ['STL', 4], ['BLK', 5], ['FG', -1], ['3PM', 9]];
  ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'center'; LC.forEach(([h], c) => ctx.fillText(h, 560 + c * 52, 352));
  if (!L.length) { ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = '12px Arial'; ctx.fillText('No games with this team yet.', 262, 376); }
  L.forEach(([d, opp, home, won, us, them, b], r) => {
    const y = 370 + r * 20;
    ctx.fillStyle = r % 2 ? 'rgba(255,255,255,.03)' : 'rgba(255,255,255,.07)'; ctx.fillRect(258, y - 9, 654, 18);
    ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.fillText('DAY ' + (d + 1), 266, y);
    badge(C.teams[opp], 330, y, 16, false);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Arial'; ctx.fillText((home ? 'vs ' : '@ ') + C.teams[opp].abbr, 342, y);
    ctx.fillStyle = won ? '#3ddc84' : '#ff5a4a'; ctx.fillText((won ? 'W ' : 'L ') + us + '-' + them, 410, y);
    ctx.textAlign = 'center'; ctx.font = 'bold 12px Consolas, monospace';
    LC.forEach(([, si], c) => { ctx.fillStyle = c === 0 ? '#ffe27a' : '#fff'; ctx.fillText(b ? (si === -1 ? `${b[7]}-${b[8]}` : String(b[si])) : '—', 560 + c * 52, y + 1); });
  });
  // other players on his team
  if (P.list.length > 1) {
    hubTile('◀', 258, 474, 56, 30, false, () => profStep(-1), 14);
    hubTile('▶', 862, 474, 56, 30, false, () => profStep(1), 14);
  }
  { const acc = accolades(pd, P.t, i);
    if (acc.length) accoladePills(acc, 326, 478, 528);
    else { ctx.textAlign = 'center'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText('No accolades yet', 588, 490); } }
  ctx.textBaseline = 'alphabetic';
}

/* ----- a team's roster: tap a team in the standings (or the team leaders) ----- */
function openTeam(t, list) { PR.team = { t, r: 0, at: PR.sT || 0, list: list && list.length > 1 ? list : null }; SFX.menu(); }
const teamNav = T => T.list || standings();
function updateTeamView() {
  const T = PR.team, n = C.teams[T.t].players.length, ud = (hit('down') ? 1 : 0) - (hit('up') ? 1 : 0), lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  if (backKey()) { PR.team = null; SFX.menu(); return; }
  if (ud) { T.r = (T.r + ud + n) % n; SFX.menu(); }
  if (lr) { const st = teamNav(T), k = (Math.max(0, st.indexOf(T.t)) + lr + st.length) % st.length; T.t = st[k]; T.r = 0; T.at = PR.sT; SFX.menu(); }
  if (confirmKey()) openProfile(T.t, T.r, null, 'his teammates');
}
function drawTeamView() {
  const S = season, T = PR.team, t = T.t, tm = C.teams[t], st = standings(), tt = teamTotals(t), col = kit(tm, t === S.me ? S.myJ : 0);
  tapZone(0, 0, W, H, () => {});
  ctx.fillStyle = 'rgba(20,6,0,.7)'; ctx.fillRect(0, 0, W, H);
  panel(30, 56, 900, 446, null);
  hubTile('✕', 884, 62, 42, 34, false, () => { PR.team = null; SFX.menu(); }, 16);
  badge(tm, 90, 106, 70, false);
  heavy(teamName(tm).toUpperCase(), 140, 92, 24, fireOf(tm.primary), { align: 'left', edgeW: 4, shadow: false, maxW: 500 });
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial';
  const R = S.rec[t], strk = R.strk ? (R.strk > 0 ? 'W' : 'L') + Math.abs(R.strk) : '—';
  ctx.fillText(`${recStr(t)}  ·  #${st.indexOf(t) + 1} in the league  ·  streak ${strk}  ·  payroll ${money(payroll(t))}`, 140, 120);
  formOf(t).forEach((r, k) => { const fx = 152 + k * 22; ctx.fillStyle = r === 'W' ? '#3ddc84' : '#ff5a4a'; ctx.beginPath(); ctx.arc(fx, 142, 8, 0, 7); ctx.fill(); ctx.fillStyle = '#0d0400'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'center'; ctx.fillText(r, fx, 142.5); ctx.textAlign = 'left'; });
  // where the team ranks in the league on offense and defense
  const rk = teamOffDefRanks(t);
  [['OFFENSE', rk.off], ['DEFENSE', rk.def]].forEach(([l, r], k) => {
    const x = 560 + k * 160, c = r === 1 ? '#3ddc84' : r <= 3 ? '#ffd23a' : r <= rk.n / 2 ? '#ffffff' : '#ff9a7a';
    ctx.fillStyle = 'rgba(255,255,255,.09)'; ctx.beginPath(); ctx.roundRect(x, 66, 150, 34, 8); ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.fillText(l, x + 10, 83);
    heavy(ordinal(r), x + 140, 83, 17, r <= 3 ? ['#fff3a0', c] : [c, c], { align: 'right', edgeW: 3, shadow: false });
  });
  ctx.textAlign = 'left'; ctx.fillStyle = '#7d8794'; ctx.font = 'bold 8px Arial'; ctx.fillText('LEAGUE RANK BY ' + rk.by, 560, 106);
  // the team's numbers, in tiles
  [['PPG', tt.ppg], ['OPP', tt.opp], ['RPG', tt.rpg], ['APG', tt.apg], ['SPG', tt.spg], ['BPG', tt.bpg], ['FG%', tt.fg]].forEach(([l, v], k) => {
    const x = 560 + k * 52;
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.roundRect(x, 112, 48, 40, 7); ctx.fill();
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Consolas, monospace'; ctx.fillText(tt.gp ? v.toFixed(1) : '—', x + 24, 126);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.fillText(l, x + 24, 143);
  });
  // the roster: tap a player for his profile
  const heads = [['OVR', 420], ['GP', 480], ['PTS', 540], ['REB', 600], ['AST', 660], ['STL', 720], ['BLK', 780], ['FG%', 846], ['SALARY', 912]];
  ctx.fillStyle = '#ffd23a'; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'left'; ctx.fillText('ROSTER', 50, 174);
  ctx.textAlign = 'right'; heads.forEach(([h, x]) => ctx.fillText(h, x, 174));
  const roster = tm.players.map((pd, i) => [t, i]);
  tm.players.forEach((pd, i) => {
    const y = 184 + i * 56, sel = i === T.r, sp = S.ps[pkey(t, i)], o = RATINGS.ovr(pd, i);
    ctx.fillStyle = sel ? 'rgba(255,210,58,.2)' : i % 2 ? 'rgba(255,255,255,.04)' : 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.roundRect(42, y, 876, 50, 8); ctx.fill();
    if (sel) { ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2; ctx.stroke(); }
    heavy(POS[i], 66, y + 25, 15, ['#ff6ad5', '#e0209a'], { edgeW: 3, shadow: false });
    ctx.save(); ctx.beginPath(); ctx.roundRect(88, y + 3, 44, 44, 6); ctx.clip(); portrait(pd, col, 88, y + 3, 44, 44); ctx.restore();
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = 'bold 14px Arial'; fitText(fullName(pd).toUpperCase(), 142, y + 18, 220);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; fitText('#' + (pd.num ?? '') + '  ·  ' + (bestAt(pd) || 'ROLE PLAYER'), 142, y + 35, 220);
    const pct = sp && sp.fga ? Math.round(sp.fgm / sp.fga * 100) + '%' : '—';
    const vals = [[o.toFixed(1), rateCol(o)], [String(sp ? sp.gp : 0)], [fmt1(avgOf(sp, 'pts')), '#ffe27a'], [fmt1(avgOf(sp, 'reb'))], [fmt1(avgOf(sp, 'ast'))], [fmt1(avgOf(sp, 'stl'))], [fmt1(avgOf(sp, 'blk'))], [pct], [money(salOf(pd, i)), '#3ddc84']];
    ctx.textAlign = 'right'; ctx.font = 'bold 14px Consolas, monospace';
    vals.forEach(([v, c], k) => { ctx.fillStyle = c || '#fff'; ctx.fillText(v, heads[k][1], y + 26); });
    tapZone(42, y, 876, 50, () => { T.r = i; openProfile(t, i, roster, 'his teammates'); });
  });
  // other teams
  const nav = teamNav(T), k = Math.max(0, nav.indexOf(t));
  hubTile('◀', 42, 494 - 26, 56, 30, false, () => { T.t = nav[(k + nav.length - 1) % nav.length]; T.r = 0; T.at = PR.sT; SFX.menu(); }, 14);
  hubTile('▶', 862, 494 - 26, 56, 30, false, () => { T.t = nav[(k + 1) % nav.length]; T.r = 0; T.at = PR.sT; SFX.menu(); }, 14);
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 11px Arial'; ctx.fillText(`←→ the next team ${T.list ? `on the list (${k + 1} of ${nav.length})` : 'in the standings'}     ↑↓ Enter — a player     Esc — close`, W / 2, 484);
  ctx.textBaseline = 'alphabetic';
}

/* ----- the game preview, before you tip off: the two teams side by side ----- */
function openPreview() { const gm = myGameToday(); if (!gm) return; PR.prev = { at: PR.sT || 0 }; SFX.menu(); }
function updatePreview() {
  if (backKey()) { PR.prev = null; SFX.menu(); return; }
  if (confirmKey()) { PR.prev = null; PR.st = 0; openKitPick(); }
}
function formOf(t, n = 5) { // the team's last n results, newest first
  const S = season, out = [];
  for (let d = (S.res || []).length - 1; d >= 0 && out.length < n; d--) for (const r of S.res[d] || []) if (r[0] === t || r[1] === t) out.push((r[0] === t ? r[2] > r[3] : r[3] > r[2]) ? 'W' : 'L');
  return out;
}
function headToHead(a, b) { const S = season; let w = 0, l = 0; for (const day of S.res || []) for (const r of day || []) if ((r[0] === a && r[1] === b) || (r[0] === b && r[1] === a)) { const as = r[0] === a ? r[2] : r[3], bs = r[0] === a ? r[3] : r[2]; if (as > bs) w++; else l++; } return [w, l]; }
function drawPreview() {
  const S = season, gm = myGameToday(); if (!gm) { PR.prev = null; return; }
  const me = S.me, opp = gm[0] === me ? gm[1] : gm[0], home = gm[0] === me, A = C.teams[me], B = C.teams[opp], st = standings();
  tapZone(0, 0, W, H, () => {});
  ctx.fillStyle = 'rgba(20,6,0,.72)'; ctx.fillRect(0, 0, W, H);
  panel(30, 56, 900, 446, null);
  heavy('GAME PREVIEW', W / 2, 76, 18, ['#ffffff', '#ffe27a', '#ff9d1a'], { edgeW: 4, shadow: false });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 12px Arial';
  const po = S.phase === 'playoffs' && mySeries();
  ctx.fillText(po ? `PLAYOFFS  ·  GAME ${po.g.length + 1}  ·  SERIES ${po.a === me ? po.wa : po.wb}-${po.a === me ? po.wb : po.wa}` : `GAME ${S.day + 1} OF ${S.sched.length}  ·  ${home ? 'AT HOME' : 'ON THE ROAD'}`, W / 2, 98);
  // the two teams up top
  [[A, me, 200], [B, opp, 760]].forEach(([tm, t, x]) => {
    badge(tm, x, 130, 54, false);
    heavy(teamName(tm).toUpperCase(), x, 172, 15, fireOf(tm.primary), { edgeW: 3, shadow: false, maxW: 300 });
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.fillText(`${recStr(t)}  ·  #${st.indexOf(t) + 1}`, x, 192);
    formOf(t).forEach((r, k, a) => { const fx = x - (a.length - 1) * 11 + k * 22; ctx.fillStyle = r === 'W' ? '#3ddc84' : '#ff5a4a'; ctx.beginPath(); ctx.arc(fx, 210, 8, 0, 7); ctx.fill(); ctx.fillStyle = '#0d0400'; ctx.font = 'bold 9px Arial'; ctx.fillText(r, fx, 210.5); });
  });
  heavy(home ? 'VS' : '@', W / 2, 140, 34, FIRE, { edgeW: 4 });
  { const [w, l] = headToHead(me, opp); ctx.textAlign = 'center'; ctx.fillStyle = '#c9b8a8'; ctx.font = 'bold 11px Arial'; ctx.fillText(w + l ? `THIS SEASON  ${w}-${l}` : 'FIRST MEETING', W / 2, 176); ctx.fillText('LAST 5', W / 2, 210); }
  // the starters, down each side (tap one for his profile)
  [[A, me, 46], [B, opp, 694]].forEach(([tm, t, x]) => {
    ctx.textAlign = 'left'; ctx.fillStyle = '#ffd23a'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillText('STARTERS', x, 234);
    tm.players.slice(0, 5).forEach((pd, i) => {
      const y = 254 + i * 44, o = RATINGS.ovr(pd, i), sp = S.ps[pkey(t, i)];
      ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.roundRect(x, y - 18, 220, 38, 7); ctx.fill();
      ctx.textAlign = 'left'; ctx.fillStyle = '#ff6ad5'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillText(POS[i], x + 8, y);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial'; fitText(lastName(pd.name).toUpperCase(), x + 40, y - 6, 120);
      ctx.fillStyle = '#9aa4b2'; ctx.font = '10px Arial'; ctx.fillText(sp && sp.gp ? `${fmt1(avgOf(sp, 'pts'))} PTS  ${fmt1(avgOf(sp, 'reb'))} REB  ${fmt1(avgOf(sp, 'ast'))} AST` : 'no games yet', x + 40, y + 9);
      ctx.textAlign = 'right'; ctx.fillStyle = rateCol(o); ctx.font = 'bold 14px Consolas, monospace'; ctx.fillText(o.toFixed(1), x + 212, y);
      tapZone(x, y - 18, 220, 38, () => openProfile(t, i));
    });
  });
  // the season numbers, side by side
  const ta = teamTotals(me), tb = teamTotals(opp);
  const rows = [['POINTS', 'ppg', 1], ['ALLOWED', 'opp', -1], ['REBOUNDS', 'rpg', 1], ['ASSISTS', 'apg', 1], ['STEALS', 'spg', 1], ['BLOCKS', 'bpg', 1], ['FIELD GOAL %', 'fg', 1], ['3-POINTERS', 'tp', 1]];
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd23a'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillText('SEASON STATS (PER GAME)', W / 2, 234);
  rows.forEach(([l, k, better], j) => {
    const y = 254 + j * 26, a = ta[k], b = tb[k], aw = (a - b) * better > 0, bw2 = (b - a) * better > 0, tot = Math.abs(a) + Math.abs(b) || 1;
    ctx.fillStyle = j % 2 ? 'rgba(255,255,255,.03)' : 'rgba(255,255,255,.07)'; ctx.fillRect(282, y - 11, 396, 22);
    const wa = 70 * Math.abs(a) / tot, wb = 70 * Math.abs(b) / tot;
    ctx.fillStyle = aw ? '#ffd23a' : 'rgba(255,255,255,.25)'; ctx.fillRect(400 - wa, y - 4, wa, 8);
    ctx.fillStyle = bw2 ? '#ffd23a' : 'rgba(255,255,255,.25)'; ctx.fillRect(560, y - 4, wb, 8);
    ctx.fillStyle = '#fff'; ctx.font = 'italic 900 10px "Arial Black", Arial'; ctx.textAlign = 'center'; ctx.fillText(l, W / 2, y + 1);
    ctx.font = 'bold 13px Consolas, monospace'; ctx.textAlign = 'left'; ctx.fillStyle = aw ? '#ffe27a' : '#fff'; ctx.fillText(ta.gp ? a.toFixed(1) : '—', 290, y + 1);
    ctx.textAlign = 'right'; ctx.fillStyle = bw2 ? '#ffe27a' : '#fff'; ctx.fillText(tb.gp ? b.toFixed(1) : '—', 670, y + 1);
  });
  hubTile('BACK', 300, 466, 150, 28, false, () => { PR.prev = null; SFX.menu(); }, 13);
  hubTile('TIP OFF', 470, 466, 190, 28, true, () => { PR.prev = null; PR.st = 0; openKitPick(); }, 15);
  ctx.textBaseline = 'alphabetic';
}

/* ----- standings, the full table: home and away, scoring, last ten ----- */
function teamSplits(t) {
  const S = season, o = { hw: 0, hl: 0, aw: 0, al: 0, l10: [] };
  for (const day of S.res || []) for (const r of day || []) {
    if (r[0] !== t && r[1] !== t) continue;
    const home = r[0] === t, won = home ? r[2] > r[3] : r[3] > r[2];
    if (home) { if (won) o.hw++; else o.hl++; } else { if (won) o.aw++; else o.al++; }
    o.l10.push(won);
  }
  o.l10 = o.l10.slice(-10); return o;
}
function drawStandingsFull(page) {
  const S = season, st = standings(), top = S.rec[st[0]];
  panel(20, 76, 920, 426, null);
  const cols = [['W', 300], ['L', 330], ['PCT', 380], ['GB', 424], ['HOME', 484], ['AWAY', 544], ['PPG', 604], ['OPP', 660], ['DIFF', 718], ['STRK', 774], ['L10', 828]];
  ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText('#', 34, 92); ctx.fillText('TEAM', 84, 92);
  ctx.textAlign = 'right'; cols.forEach(([h, x]) => ctx.fillText(h, x, 92));
  for (let r = 0; r < 16; r++) {
    const n = page * 16 + r, t = st[n]; if (t == null) break;
    const R = S.rec[t], y = 114 + r * 24.5, mine = t === S.me, sp = teamSplits(t), gp = R.w + R.l, gb = ((top.w - R.w) + (R.l - top.l)) / 2;
    if (mine) { ctx.fillStyle = 'rgba(255,157,26,.22)'; ctx.fillRect(24, y - 11, 912, 22); } else if (r % 2) { ctx.fillStyle = 'rgba(255,255,255,.03)'; ctx.fillRect(24, y - 11, 912, 22); }
    ctx.textAlign = 'left'; ctx.fillStyle = n < 16 ? '#3ddc84' : '#6a7482'; ctx.font = 'bold 12px Arial'; ctx.fillText(String(n + 1), 34, y);
    badge(C.teams[t], 66, y, 20, false);
    ctx.fillStyle = mine ? '#ffd866' : '#fff'; ctx.fillText(teamName(C.teams[t]).toUpperCase().slice(0, 22), 84, y);
    const ppg = gp ? R.pf / gp : 0, opp = gp ? R.pa / gp : 0, diff = ppg - opp, l10w = sp.l10.filter(Boolean).length;
    const vals = [R.w, R.l, winPct(R).toFixed(3).replace(/^0/, ''), gb ? gb.toFixed(1) : '—', `${sp.hw}-${sp.hl}`, `${sp.aw}-${sp.al}`, ppg.toFixed(1), opp.toFixed(1), (diff > 0 ? '+' : '') + diff.toFixed(1), R.strk ? (R.strk > 0 ? 'W' : 'L') + Math.abs(R.strk) : '—', `${l10w}-${sp.l10.length - l10w}`];
    ctx.textAlign = 'right'; ctx.font = '12px Consolas, monospace';
    vals.forEach((v, c) => { ctx.fillStyle = c === 8 ? (diff > 0 ? '#3ddc84' : diff < 0 ? '#ff5a4a' : '#e6e9ee') : c === 9 ? (R.strk > 0 ? '#3ddc84' : R.strk < 0 ? '#ff5a4a' : '#6a7482') : '#e6e9ee'; ctx.fillText(String(v), cols[c][1], y); });
    if (n === 15) { ctx.strokeStyle = '#ffd23a'; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(28, y + 12); ctx.lineTo(932, y + 12); ctx.stroke(); ctx.setLineDash([]); }
  }
}

/* ----- team leaders: the same categories, per game, by team ----- */
function teamLeaderVal(t, k) {
  const S = season, R = S.rec[t], gp = R.w + R.l, sum = q => [0, 1, 2, 3, 4].reduce((a, i) => a + ((S.ps[pkey(t, i)] || {})[q] || 0), 0);
  if (!gp) return 0;
  if (k === 'pts') return R.pf / gp;
  if (k === 'fg') return sum('fga') ? sum('fgm') / sum('fga') * 100 : 0;
  if (k === 'ftp') return sum('fta') ? sum('ftm') / sum('fta') * 100 : 0;
  return sum(k) / gp;
}
function drawTeamLeaders(k, cat) {
  const S = season, L = C.teams.map((_, t) => t).filter(t => S.rec[t].w + S.rec[t].l > 0).sort((a, b) => teamLeaderVal(b, k) - teamLeaderVal(a, k)).slice(0, 10);
  const pc = k === 'fg' || k === 'ftp' ? '%' : '';
  panel(244, 76, 696, 426, `${cat} — TEAMS (PER GAME)`);
  if (!L.length) { ctx.textAlign = 'center'; ctx.fillStyle = '#6a7482'; ctx.font = '14px Arial'; ctx.fillText('No games played yet.', 592, 280); return; }
  const t0 = L[0];
  badge(C.teams[t0], 347, 180, 120, false);
  heavy(teamLeaderVal(t0, k).toFixed(1) + pc, 347, 290, 40, FIRE, { edgeW: 5 });
  ctx.textAlign = 'center'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 12px Arial'; ctx.fillText(teamName(C.teams[t0]), 347, 324); ctx.fillStyle = '#9aa4b2'; ctx.fillText(recStr(t0), 347, 342);
  L.forEach((t, r) => {
    const y = 106 + r * 39, mine = t === S.me;
    if (mine) { ctx.fillStyle = 'rgba(255,157,26,.2)'; ctx.fillRect(452, y - 15, 478, 32); }
    ctx.textAlign = 'left'; ctx.fillStyle = r ? '#9aa4b2' : '#ffd23a'; ctx.font = 'bold 14px Arial'; ctx.fillText(String(r + 1), 462, y);
    badge(C.teams[t], 498, y, 26, false);
    ctx.fillStyle = mine ? '#ffd866' : '#fff'; ctx.font = 'bold 13px Arial'; ctx.fillText(teamName(C.teams[t]).toUpperCase(), 520, y - 5);
    ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; ctx.fillText(recStr(t) + '  ·  #' + (standings().indexOf(t) + 1), 520, y + 10);
    ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.font = 'bold 16px Consolas, monospace'; ctx.fillText(teamLeaderVal(t, k).toFixed(1) + pc, 920, y);
    tapZone(452, y - 16, 478, 34, () => openTeam(t, L));
  });
}

function hubFooter(text, pager) { // bottom bar: BACK on the left, what's next on the right, the view pager in the middle; all tappable
  const bb = ctx.createLinearGradient(0, H - 44, 0, H); bb.addColorStop(0, 'rgba(40,10,0,0)'); bb.addColorStop(1, 'rgba(40,10,0,.94)');
  ctx.fillStyle = bb; ctx.fillRect(0, H - 44, W, 44);
  const sub = PR.st === 0 && (PR.sch || PR.kit);
  hubTile(PR.sch ? '◀ BACK' : PR.st === 0 ? (PR.quitAsk ? 'SURE? SAVE & QUIT' : 'SAVE & QUIT') : '◀ HOME', 10, H - 40, 190, 36, !!PR.quitAsk, tapKey('Escape'), 14);
  if (!sub && PR.st !== 0) hubTile(continueLabel(), W - 250, H - 40, 240, 36, true, () => { PR.quitAsk = false; doAction(homeActions()[0][1]); }, 15);
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = 'bold 11px Arial';
  const tx = 212, tw = (pager ? W / 2 - 150 : W - 264) - tx;
  if (PR.quitAsk) { ctx.fillStyle = '#ffe0d8'; fitText('Esc / tap again — save & quit to the menu   (anything else — stay)', tx, H - 22, tw); }
  else { ctx.fillStyle = '#fff0dc'; fitText(text + (sub ? '' : '   ·   Q / E — tabs'), tx, H - 22, tw); }
  if (pager) hubPager(...pager);
}
const fmt1 = v => v.toFixed(1);
function drawHub() {
  const S = season, tab = PR.st, me = C.teams[S.me];
  hubFrame(tab === 0 ? teamName(me).toUpperCase() : SEASON_TABS[tab]);
  ctx.textBaseline = 'middle';
  if (tab === 0) { if (PR.sch) drawSchedule(); else drawHubHome(); if (PR.kit) drawKitPick(); }
  else if (tab === 1) drawStandings();
  else if (tab === 2) drawLeaders();
  else if (tab === 3) drawTeamStats();
  else if (tab === 4) drawTraining();
  else if (tab === 5) drawAwardsTab();
  else if (tab === 7) drawTrades();
  else if (tab === 8) drawFreeAgents();
  else drawPlayoffsTab();
  if (PR.pc && PR.st === 4) drawPractice();
  if (PR.news) drawNewsList();
  if (PR.prev) drawPreview();
  if (PR.team) drawTeamView();
  if (PR.prof) drawProfile();
  if (PR.simAsk) drawSimAsk();
  else if (season.xpNews && season.xpNews.rows.length) drawXpPop();
  ctx.textBaseline = 'alphabetic';
}
const PANEL_SK = 8;
function panel(x, y, w, h, title) { // a dark slanted tile with the main menu's double outline
  ctx.save();
  ctx.save(); ctx.translate(4, 5); skewPath(x, y, w, h, PANEL_SK); ctx.fillStyle = 'rgba(40,10,0,.45)'; ctx.fill(); ctx.restore();
  skewPath(x, y, w, h, PANEL_SK); const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, 'rgba(46,16,4,.93)'); g.addColorStop(1, 'rgba(18,7,2,.93)');
  ctx.fillStyle = g; ctx.fill();
  ctx.lineJoin = 'round'; ctx.strokeStyle = '#2a0c00'; ctx.lineWidth = 5; ctx.stroke(); ctx.strokeStyle = 'rgba(255,235,200,.85)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.restore();
  if (title) heavy(title, x + PANEL_SK + 8, y + 16, 13, ['#fff3a0', '#ffd23a'], { align: 'left', edgeW: 3, shadow: false, maxW: w - 40 });
  ctx.textBaseline = 'middle';
}
function drawHubHome() {
  const S = season, me = C.teams[S.me], gm = myGameToday(), st = standings(), rank = st.indexOf(S.me) + 1;
  // next game
  { // the next game, on an orange tile like the menu's
    const x = 20, y = 76, w = 440, h = 170, tt = PR.sT || 0;
    ctx.save(); ctx.translate(5, 6); tilePath(x, y, w, h); ctx.fillStyle = 'rgba(40,10,0,.5)'; ctx.fill(); ctx.restore();
    tilePath(x, y, w, h); const g = ctx.createLinearGradient(x, y, x + w * 0.4, y + h); g.addColorStop(0, '#ffb04a'); g.addColorStop(0.55, '#f2700f'); g.addColorStop(1, '#b23e02'); ctx.fillStyle = g; ctx.fill();
    ctx.save(); tilePath(x, y, w, h); ctx.clip(); rays(x + w / 2, y + h * 0.45, 14, w, tt * 0.1, 'rgba(255,255,255,.09)'); dots(x, y + h * 0.6, w, h * 0.4, 'rgba(255,220,150,.25)');
    ctx.fillStyle = 'rgba(40,10,0,.55)'; ctx.fillRect(x, y + h - 30, w, 30); ctx.restore();
    tilePath(x, y, w, h); ctx.lineJoin = 'round'; ctx.strokeStyle = '#2a0c00'; ctx.lineWidth = 6; ctx.stroke(); ctx.strokeStyle = 'rgba(255,235,200,.9)'; ctx.lineWidth = 2.5; ctx.stroke();
    heavy(S.phase === 'done' ? 'SEASON OVER' : gm ? (S.phase === 'playoffs' ? 'NEXT PLAYOFF GAME' : 'NEXT GAME') : 'PLAYOFFS', x + TILE_SK + 10, y + 18, 15, ['#ffffff', '#fff3c4'], { align: 'left', edgeW: 3.5 });
  }
  if (gm) {
    const opp = gm[0] === S.me ? gm[1] : gm[0], o = C.teams[opp], home = gm[0] === S.me;
    badge(me, 100, 150, 70); badge(o, 380, 150, 70);
    heavy(home ? 'VS' : '@', 240, 142, 34, FIRE, { edgeW: 4 });
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial';
    ctx.fillText(me.abbr + '  ' + recStr(S.me), 100, 200); ctx.fillText(o.abbr + '  ' + recStr(opp), 380, 200);
    ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 12px Arial'; ctx.fillText(teamName(o), 380, 216);
    ctx.fillText(home ? 'At home' : `At the ${o.name}`, 240, 178);
    if (S.phase === 'playoffs') { const s = mySeries(), wa = s.a === S.me ? s.wa : s.wb, wb = s.a === S.me ? s.wb : s.wa; ctx.fillStyle = '#fff3a0'; ctx.font = 'bold 13px Arial'; ctx.fillText(`Series ${wa}-${wb}  ·  first to 2`, 236, 232); }
    else { ctx.fillStyle = '#fff3a0'; ctx.font = 'bold 12px Arial'; ctx.fillText(`#${rank} in the league  ·  top 16 make the playoffs`, 236, 232); }
  } else {
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'bold 16px Arial';
    const P = S.po, inPo = S.seeds && S.seeds.includes(S.me);
    const msg = S.phase === 'done' ? `${teamName(C.teams[P.champ])} won the title` : !inPo ? `The ${me.name} missed the playoffs (#${rank})` : 'Your season is over — knocked out';
    ctx.fillText(msg, 240, 150);
    ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 13px Arial'; ctx.fillText(`Final record ${recStr(S.me)}  ·  #${rank} in the league`, 240, 180);
  }
  // what to do
  const A = homeActions();
  const bh = Math.min(24, 164 / A.length - 4);
  A.forEach(([n], i) => {
    const y = 78 + i * (bh + 4), sel = i === PR.sa;
    menuButton(482 + (sel ? 0 : 8), y, 456 - (sel ? 0 : 8), bh, sel, PR.sT || 0);
    heavy(n, 482 + 456 - 22, y + bh / 2 + 1, sel ? 14 : 12.5, sel ? ['#ff8a00', '#d84a00'] : ['#ffffff', '#fff3c4'], { align: 'right', edgeW: sel ? 4 : 3, shadow: false, edge: sel ? '#ffffff' : '#2a0c00' });
    if (sel) ballArt(500, y + bh / 2, 8, (PR.sT || 0) * 2);
    tapZone(482, y, 456, bh, () => { PR.sa = i; PR.quitAsk = false; doAction(A[i][1]); });
  });
  // your five
  panel(20, 256, 600, 240, 'YOUR FIVE');
  const col = kit(me, S.myJ);
  S.roster.forEach((pd, i) => {
    const x = 32 + i * 116, s = S.ps[pkey(S.me, i)];
    playerCard(pd, col, i, x + 2, 283, 104, 112, cardIntro('home' + S.me));
    tapZone(x, 276, 110, 186, () => openProfile(S.me, i));
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial';
    ctx.fillText(`${fmt1(avgOf(s, 'pts'))} PTS`, x + 54, 404);
    ctx.fillStyle = '#c9d1d9'; ctx.font = '11px Arial';
    ctx.fillText(`${fmt1(avgOf(s, 'reb'))} REB  ${fmt1(avgOf(s, 'ast'))} AST`, x + 54, 422);
    ctx.fillText(`${fmt1(avgOf(s, 'stl'))} STL  ${fmt1(avgOf(s, 'blk'))} BLK`, x + 54, 438);
    const fg = s && s.fga ? (s.fgm / s.fga * 100).toFixed(0) + '%' : '—'; ctx.fillText(`FG ${fg}  ·  ${s ? s.gp : 0} GP`, x + 54, 454);
  });
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd866'; ctx.font = 'bold 13px Arial';
  ctx.fillText(`TRAINING POINTS: ${S.tp}`, 34, 474); ctx.fillStyle = '#9aa4b2'; ctx.font = '12px Arial'; ctx.fillText('Spend them on the TRAINING tab  ·  +2 a game, +1 more for a win', 260, 474);
  // league news, then your last three results
  drawHubNews(632, 256, 308, 146); tapZone(632, 256, 308, 146, openNewsList);
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = 'bold 9px Arial'; ctx.fillText('TAP FOR ALL SEASON NEWS', 932, 392);
  panel(632, 408, 308, 88, null); tapZone(632, 408, 308, 88, () => { SFX.menu(); openSchedule(); });
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffd23a'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillText('RECENT GAMES', 644, 420);
  ctx.textAlign = 'right'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.fillText('TAP FOR SCHEDULE', 928, 420);
  // scoreboxes like a ticker: the road team on top, the home team under; the winner bright, the loser dimmed
  S.log.slice(-3).reverse().forEach((m, i) => {
    const x = 640 + i * 100, y = 430, won = m.mine > m.theirs;
    const rows = m.home ? [[m.opp, m.theirs], [S.me, m.mine]] : [[S.me, m.mine], [m.opp, m.theirs]];
    ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.beginPath(); ctx.roundRect(x, y, 94, 58, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = won ? '#3ddc84' : '#ff5a4a'; ctx.beginPath(); ctx.roundRect(x, y, 4, 58, [6, 0, 0, 6]); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.fillRect(x + 8, y + 29, 82, 1);
    const hi = Math.max(rows[0][1], rows[1][1]);
    rows.forEach(([t, sc], r) => {
      const ry = y + 15 + r * 28, win = sc === hi, tm = C.teams[t];
      ctx.save(); if (!win) ctx.globalAlpha = 0.45;
      badge(tm, x + 19, ry, 22, false);
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = t === S.me ? '#ffe27a' : '#ffffff'; ctx.font = 'bold 13px Arial'; ctx.fillText(tm.abbr, x + 34, ry + 1);
      ctx.textAlign = 'right'; ctx.fillStyle = '#ffffff'; ctx.font = (win ? 'bold ' : '') + '15px Consolas, monospace'; ctx.fillText(sc, x + 89, ry + 1);
      ctx.restore();
    });
  });
  if (!S.log.length) { ctx.textAlign = 'center'; ctx.fillStyle = '#6a7482'; ctx.font = '12px Arial'; ctx.fillText('No games yet.', 786, 458); }
  hubFooter('↑↓ choose   Enter — go   ·   tap a player for his profile');
}
function openSchedule() {
  const S = season, last = S.sched.length - 1, d = Math.min(S.day, last);
  const mine = S.sched[d].findIndex(p => p.includes(S.me));
  PR.sch = { d, x: d, sel: Math.max(0, mine), box: false, at: PR.sT };
}
function updateSchedule() {
  const S = season, P = PR.sch, n = S.sched.length, games = S.sched[P.d].length;
  if (P.box) { if (backKey() || confirmKey()) { P.box = false; SFX.menu(); } return; }
  if (backKey()) { PR.sch = null; SFX.menu(); return; }
  const lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0), ud = (hit('down') ? 1 : 0) - (hit('up') ? 1 : 0);
  if (lr && P.d + lr >= 0 && P.d + lr < n) {
    P.d += lr; SFX.menu();
    const mine = S.sched[P.d].findIndex(p => p.includes(S.me)); if (mine >= 0) P.sel = mine;
  }
  if (ud) { P.sel = (P.sel + ud + games) % games; SFX.menu(); }
  if (confirmKey()) { if (resultOf(P.d, P.sel)) { P.box = true; P.boxAt = PR.sT; SFX.menu(); } }
}
const resultOf = (d, k) => (season.res && season.res[d] && season.res[d][k]) || null;
function drawScheduleDay(d, cx, focus) {
  const S = season, day = S.sched[d], pw = 660, x = cx - pw / 2, y = 100, ph = 410, half = Math.ceil(day.length / 2);
  const played = d < S.day, today = d === S.day && S.phase === 'regular';
  const g0 = ctx.createLinearGradient(0, y, 0, y + ph); g0.addColorStop(0, '#f2780f'); g0.addColorStop(0.55, '#c24a06'); g0.addColorStop(1, '#6e2402');
  ctx.fillStyle = g0; ctx.beginPath(); ctx.roundRect(x, y, pw, ph, 16); ctx.fill();
  ctx.strokeStyle = focus ? '#ffe9a0' : 'rgba(255,200,120,.5)'; ctx.lineWidth = focus ? 3 : 2; ctx.stroke();
  ctx.save(); ctx.clip(); ctx.globalAlpha = 0.07; ctx.fillStyle = '#fff'; // light stripes
  for (let n = -2; n < 12; n++) { ctx.beginPath(); ctx.moveTo(x + n * 90, y + ph); ctx.lineTo(x + n * 90 + 40, y + ph); ctx.lineTo(x + n * 90 + 40 + ph * 0.5, y); ctx.lineTo(x + n * 90 + ph * 0.5, y); ctx.fill(); }
  ctx.restore();
  // header
  ctx.fillStyle = 'rgba(60,16,0,.55)'; ctx.beginPath(); ctx.roundRect(x + 8, y + 8, pw - 16, 26, 10); ctx.fill();
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  heavy('GAME DAY ' + (d + 1), x + 20, y + 21, 15, ['#ffffff', '#ffe9a0'], { align: 'left', edgeW: 3, shadow: false });
  ctx.textAlign = 'right'; ctx.font = 'bold 12px Arial'; ctx.fillStyle = played ? '#ffd9b0' : today ? '#ffe14a' : '#ffffff';
  ctx.fillText(played ? 'FINAL' : today ? 'TODAY' : 'UPCOMING', x + pw - 20, y + 21);
  day.forEach(([a, b], k) => {
    const c = k < half ? 0 : 1, row = k % half, gx = x + 14 + c * 322, gy = y + 42 + row * 46, gw = 310, gh = 42;
    const res = played ? resultOf(d, k) : null, mine = a === S.me || b === S.me, sel = focus && k === PR.sch.sel;
    ctx.fillStyle = sel ? 'rgba(255,225,74,.45)' : 'rgba(50,12,0,.38)'; ctx.beginPath(); ctx.roundRect(gx, gy, gw, gh, 7); ctx.fill();
    if (sel || mine) { ctx.strokeStyle = sel ? '#ffffff' : '#ffe14a'; ctx.lineWidth = sel ? 2.5 : 1.5; ctx.stroke(); }
    [[a, res && res[2], res && res[3]], [b, res && res[3], res && res[2]]].forEach(([t, sc, other], line) => {
      const ly = gy + 11 + line * 20, tm = C.teams[t], won = res && sc > other;
      badge(tm, gx + 14, ly, 17, false);
      ctx.textAlign = 'left'; ctx.font = (won ? 'bold ' : '') + '12px Arial'; ctx.fillStyle = t === S.me ? '#ffe14a' : won || !res ? '#ffffff' : '#ffcf9e';
      const nm = teamName(tm), mw = 190; let tw = ctx.measureText(nm).width;
      ctx.save(); ctx.translate(gx + 28, ly + 1); if (tw > mw) ctx.scale(mw / tw, 1); ctx.fillText(nm, 0, 0); ctx.restore();
      if (line === 0) { ctx.fillStyle = 'rgba(255,235,210,.55)'; ctx.font = '9px Arial'; ctx.fillText('HOME', gx + 222, ly + 1); }
      ctx.fillStyle = won ? '#ffffff' : 'rgba(255,255,255,.85)'; ctx.beginPath(); ctx.roundRect(gx + gw - 44, ly - 8, 36, 17, 4); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = won ? '#6e2402' : '#8a6a5a'; ctx.font = 'bold 12px Consolas, monospace';
      ctx.fillText(res ? String(sc) : played ? '·' : '-', gx + gw - 26, ly + 1);
    });
  });
}
function drawSchedule() {
  const S = season, P = PR.sch, n = S.sched.length;
  P.x += (P.d - P.x) * 0.2; if (Math.abs(P.d - P.x) < 0.002) P.x = P.d;
  heavy('SEASON SCHEDULE', 24, 86, 14, ['#ffffff', '#ffd23a'], { align: 'left', edgeW: 3, shadow: false });
  ctx.save(); ctx.beginPath(); ctx.rect(0, 94, W, 420); ctx.clip();
  for (let d = Math.floor(P.x) - 1; d <= Math.ceil(P.x) + 1; d++) {
    if (d < 0 || d >= n) continue;
    const cx = W / 2 + (d - P.x) * 700; if (cx < -340 || cx > W + 340) continue;
    ctx.save(); if (d !== P.d) ctx.globalAlpha = 0.45; drawScheduleDay(d, cx, d === P.d); ctx.restore();
  }
  ctx.restore();
  // tap a game: a finished one opens its box score
  if (!P.box) {
    const day = S.sched[P.d], half = Math.ceil(day.length / 2), x0 = W / 2 - 330;
    day.forEach((pr, k) => {
      const c = k < half ? 0 : 1, row = k % half;
      tapZone(x0 + 14 + c * 322, 142 + row * 46, 310, 42, () => { P.sel = k; SFX.menu(); if (resultOf(P.d, k)) { P.box = true; P.boxAt = PR.sT; } });
    });
  }
  // arrows to the next and previous days (tappable)
  const goDay = dd => () => { if (P.box || P.d + dd < 0 || P.d + dd >= n) return; P.d += dd; SFX.menu(); const mine = S.sched[P.d].findIndex(p => p.includes(S.me)); if (mine >= 0) P.sel = mine; };
  if (P.d > 0) hubTile('◀', 84, 270, 58, 70, false, goDay(-1), 22);
  if (P.d < n - 1) hubTile('▶', 818, 270, 58, 70, false, goDay(1), 22);
  if (P.box) { drawBoxScore(P.d, P.sel); tapZone(0, 0, W, H, () => { P.box = false; SFX.menu(); }); }
  const res = resultOf(P.d, P.sel);
  hubFooter(P.box ? 'Tap, Enter or Esc — close the box score' : `Tap ◀ ▶ or ←→ — game day   tap a game or ↑↓ Enter — box score   Esc — back`);
}
function drawBoxScore(d, k) {
  const S = season, res = resultOf(d, k); if (!res) return;
  const [a, b, sa, sb, ba, bb] = res, e = 1 - Math.pow(1 - clamp((PR.sT - (PR.sch.boxAt || 0)) * 5, 0, 1), 3);
  ctx.save(); ctx.globalAlpha = e;
  ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(0, 70, W, H - 90);
  const x = 90, y = 84 + (1 - e) * 30, w = 780, h = 420;
  ctx.fillStyle = '#0b1020'; ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.fill();
  panel(x, y, w, h, null);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText(`GAME DAY ${d + 1}  ·  FINAL`, x + w / 2, y + 16);
  badge(C.teams[a], x + 150, y + 46, 44); badge(C.teams[b], x + w - 150, y + 46, 44);
  heavy(String(sa), x + w / 2 - 60, y + 46, 34, sa > sb ? ['#ffffff', '#fff3c4'] : ['#9aa4b2', '#6a7482'], { edgeW: 4 });
  heavy(String(sb), x + w / 2 + 60, y + 46, 34, sb > sa ? ['#ffffff', '#fff3c4'] : ['#9aa4b2', '#6a7482'], { edgeW: 4 });
  ctx.fillStyle = '#6a7482'; ctx.font = 'bold 18px Arial'; ctx.fillText('–', x + w / 2, y + 46);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial'; ctx.fillText(teamName(C.teams[a]), x + 150, y + 80); ctx.fillText(teamName(C.teams[b]), x + w - 150, y + 80);
  const COLS = [['PTS', 0], ['REB', 1], ['AST', 3], ['STL', 4], ['BLK', 5], ['TO', 6], ['FG', -1], ['3PM', 9], ['FT', -2]];
  [[a, ba], [b, bb]].forEach(([t, box], side) => {
    const ty = y + 104 + side * 152, tm = C.teams[t];
    ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(x + 14, ty, w - 28, 22);
    ctx.textAlign = 'left'; ctx.fillStyle = t === S.me ? '#ffd866' : '#ffd23a'; ctx.font = 'italic 900 12px "Arial Black", Arial'; ctx.fillText(tm.abbr, x + 22, ty + 11);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial';
    COLS.forEach(([h], c) => { ctx.textAlign = 'right'; ctx.fillText(h, x + 340 + c * 50, ty + 11); });
    box.forEach((row, i) => {
      const ry = ty + 36 + i * 23, pd = tm.players[i], best = row[0] === Math.max(...box.map(q => q[0]));
      ctx.textAlign = 'left'; ctx.fillStyle = '#ff6ad5'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillText(POS[i], x + 22, ry);
      ctx.fillStyle = '#fff'; ctx.font = (best ? 'bold ' : '') + '12px Arial'; ctx.fillText(pd ? pd.name : '—', x + 56, ry);
      ctx.font = '12px Consolas, monospace';
      COLS.forEach(([, si], c) => {
        const v = si === -1 ? `${row[7]}-${row[8]}` : si === -2 ? `${row[10]}-${row[11]}` : String(row[si]);
        ctx.textAlign = 'right'; ctx.fillStyle = c === 0 && best ? '#ffd23a' : '#e6e9ee'; ctx.fillText(v, x + 340 + c * 50, ry);
      });
    });
  });
  ctx.restore();
}
function drawStandings() {
  const S = season, st = standings(), top = st[0], tw = winPct(S.rec[top]), sv = PR.sv || 0;
  void sv;
  for (let c = 0; c < 2; c++) {
    const x = 20 + c * 470;
    panel(x, 76, 450, 428, null);
    ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial';
    ctx.fillText('#', x + 12, 92); ctx.fillText('TEAM', x + 64, 92);
    ctx.textAlign = 'right'; for (const [h, hx] of [['W-L', 290], ['PCT', 340], ['GB', 385], ['STRK', 436]]) ctx.fillText(h, x + hx, 92);
    for (let r = 0; r < 16; r++) {
      const n = c * 16 + r, t = st[n]; if (t == null) break;
      const R = S.rec[t], y = 116 + r * 25, mine = t === S.me, cut = n === 15;
      if (mine) { ctx.fillStyle = 'rgba(255,157,26,.22)'; ctx.fillRect(x + 4, y - 11, 442, 22); }
      if (n === (PR.sr || 0)) { ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x + 4, y - 12, 442, 24, 5); ctx.stroke(); }
      tapZone(x + 4, y - 12, 442, 24, () => { PR.sr = n; openTeam(t); });
      ctx.textAlign = 'left'; ctx.fillStyle = n < 16 ? '#3ddc84' : '#6a7482'; ctx.font = 'bold 12px Arial'; ctx.fillText(String(n + 1), x + 12, y);
      badge(C.teams[t], x + 46, y, 20, false);
      ctx.fillStyle = mine ? '#ffd866' : '#fff'; ctx.font = 'bold 12px Arial'; ctx.fillText(teamName(C.teams[t]).toUpperCase().slice(0, 22), x + 64, y);
      ctx.textAlign = 'right'; ctx.fillStyle = '#e6e9ee'; ctx.font = '12px Consolas, monospace';
      const gb = ((S.rec[top].w - R.w) + (R.l - S.rec[top].l)) / 2;
      ctx.fillText(`${R.w}-${R.l}`, x + 290, y); ctx.fillText(winPct(R).toFixed(3).replace(/^0/, ''), x + 340, y);
      ctx.fillText(gb ? gb.toFixed(1) : '—', x + 385, y);
      ctx.fillStyle = R.strk > 0 ? '#3ddc84' : R.strk < 0 ? '#ff5a4a' : '#6a7482'; ctx.fillText(R.strk ? (R.strk > 0 ? 'W' : 'L') + Math.abs(R.strk) : '—', x + 436, y);
      if (cut) { ctx.strokeStyle = '#ffd23a'; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(x + 8, y + 12.5); ctx.lineTo(x + 442, y + 12.5); ctx.stroke(); ctx.setLineDash([]); }
    }
  }
  void tw;
  hubFooter((S.phase === 'regular' ? 'Green — playoff spot' : 'Final standings') + '   ·   tap a team (or ↑↓ Enter) for its roster');
}
function drawLeaders() {
  const S = season;
  panel(20, 76, 210, 426, 'CATEGORY');
  LEADER_CATS.forEach(([n], i) => {
    const y = 110 + i * 34, sel = i === PR.sl;
    ctx.fillStyle = sel ? '#ff9d1a' : 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.roundRect(30, y - 13, 190, 26, 13); ctx.fill();
    ctx.textAlign = 'center'; ctx.fillStyle = sel ? '#1a1206' : '#e6e9ee'; ctx.font = sel ? 'italic 900 12px "Arial Black", Arial' : 'bold 12px Arial'; ctx.fillText(n, 125, y + 1);
    tapZone(30, y - 15, 190, 30, () => { if (PR.sl !== i) { PR.sl = i; SFX.menu(); } });
  });
  const [cat, k] = LEADER_CATS[PR.sl], L = leaders(k), pg = [PR.lt ? 'TEAMS' : 'PLAYERS', () => { PR.lt = !PR.lt; }, () => { PR.lt = !PR.lt; }];
  if (PR.lt) { drawTeamLeaders(k, cat); hubFooter('↑↓ category   Enter — players / teams', pg); return; }
  panel(244, 76, 696, 426, `${cat} LEADERS`);
  if (!L.length) { ctx.textAlign = 'center'; ctx.fillStyle = '#6a7482'; ctx.font = '14px Arial'; ctx.fillText('No games played yet.', 592, 280); hubFooter('↑↓ category', pg); return; }
  const LL = L.map(q => [teamOfKey(q), Number(q.split(':')[1])]), what = 'the ' + cat.toLowerCase() + ' leaders';
  tapZone(262, 102, 170, 170, () => openProfile(LL[0][0], LL[0][1], LL, what));
  const lead = L[0], lt = teamOfKey(lead), li = Number(lead.split(':')[1]);
  const now = performance.now() / 1000; // the heads move (look around, blink), like the award races
  portrait(pdOf(lead), kit(C.teams[lt], lt === S.me ? S.myJ : 0), 262, 102, 170, 150, { t: now }); nameBar(fullName(pdOf(lead)), 262, 252, 170, 20);
  heavy(leaderVal(S.ps[lead], k).toFixed(1) + (k === 'fg' || k === 'ftp' ? '%' : ''), 347, 300, 40, FIRE, { edgeW: 5 });
  ctx.textAlign = 'center'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 12px Arial'; ctx.fillText(`${POS[li]}  ·  ${teamName(C.teams[lt])}`, 347, 334);
  ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; ctx.fillText(lineOf(S.ps[lead]), 347, 354);
  L.forEach((key, r) => {
    const y = 106 + r * 40, t = teamOfKey(key), i = Number(key.split(':')[1]), pd = pdOf(key), mine = t === S.me;
    if (mine) { ctx.fillStyle = 'rgba(255,157,26,.2)'; ctx.fillRect(452, y - 15, 478, 32); }
    ctx.textAlign = 'left'; ctx.fillStyle = r ? '#9aa4b2' : '#ffd23a'; ctx.font = 'bold 14px Arial'; ctx.fillText(String(r + 1), 462, y);
    badge(C.teams[t], 492, y, 22, false);
    ctx.save(); ctx.beginPath(); ctx.roundRect(508, y - 16, 34, 34, 6); ctx.clip(); portrait(pd, kit(C.teams[t], mine ? S.myJ : 0), 508, y - 16, 34, 34, { t: now + r * 0.37 }); ctx.restore();
    ctx.strokeStyle = r ? 'rgba(255,255,255,.25)' : '#ffd23a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(508, y - 16, 34, 34, 6); ctx.stroke();
    ctx.textAlign = 'left'; ctx.fillStyle = mine ? '#ffd866' : '#fff'; ctx.font = 'bold 13px Arial'; fitText(fullName(pd).toUpperCase(), 552, y - 5, 270);
    ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; fitText(`${POS[i]}  ·  ${C.teams[t].name}  ·  ${S.ps[key].gp} GP`, 552, y + 10, 270);
    ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.font = 'bold 16px Consolas, monospace';
    ctx.fillText(leaderVal(S.ps[key], k).toFixed(1) + (k === 'fg' || k === 'ftp' ? '%' : ''), 920, y);
    tapZone(452, y - 16, 478, 34, () => openProfile(t, i, LL, what));
  });
  hubFooter('↑↓ category   Enter — players / teams   ·   tap a player for his profile', pg);
}
function drawTeamStats() {
  const S = season, sc = PR.sc ?? 0, [, sk] = TEAM_COLS[sc], tot = C.teams.map((t, i) => [i, teamTotals(i)]);
  tot.sort((a, b) => (sk === 'opp' ? a[1][sk] - b[1][sk] : b[1][sk] - a[1][sk]));
  panel(20, 76, 920, 428, null);
  ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText('#', 34, 92); ctx.fillText('TEAM', 84, 92); ctx.textAlign = 'right'; ctx.fillText('W-L', 378, 92);
  TEAM_COLS.forEach(([h], c) => {
    const x = 450 + c * 58; if (c === sc) { ctx.fillStyle = 'rgba(255,210,58,.15)'; ctx.beginPath(); ctx.roundRect(x - 54, 81, 58, 22, 6); ctx.fill(); }
    ctx.fillStyle = c === sc ? '#ffd23a' : '#9aa4b2'; ctx.fillText(h + (c === sc ? ' ▼' : ''), x, 92);
    tapZone(x - 54, 78, 58, 28, () => { if (PR.sc !== c) { PR.sc = c; SFX.menu(); } });
  });
  const order = tot.map(r => r[0]), maxS = Math.max(0, C.teams.length - 16);
  if (maxS) { hubTile('▲', 878, 82, 26, 20, false, () => { PR.ss = clamp(PR.ss - 8, 0, maxS); SFX.menu(); }, 10); hubTile('▼', 906, 82, 26, 20, false, () => { PR.ss = clamp(PR.ss + 8, 0, maxS); SFX.menu(); }, 10); }
  for (let r = 0; r < 16; r++) {
    const n = PR.ss + r, row = tot[n]; if (!row) break;
    const [t, v] = row, y = 116 + r * 25, mine = t === S.me;
    if (mine) { ctx.fillStyle = 'rgba(255,157,26,.22)'; ctx.fillRect(24, y - 11, 912, 22); }
    tapZone(24, y - 12, 912, 25, () => openTeam(t, order));
    ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 12px Arial'; ctx.fillText(String(n + 1), 34, y);
    badge(C.teams[t], 66, y, 20, false);
    ctx.fillStyle = mine ? '#ffd866' : '#fff'; ctx.fillText(teamName(C.teams[t]).toUpperCase().slice(0, 24), 84, y);
    ctx.textAlign = 'right'; ctx.fillStyle = '#e6e9ee'; ctx.font = '12px Consolas, monospace'; ctx.fillText(recStr(t), 378, y);
    TEAM_COLS.forEach(([, k], c) => {
      const x = 450 + c * 58, val = v[k];
      ctx.fillStyle = c === sc ? '#ffd866' : k === 'diff' ? (val > 0 ? '#3ddc84' : val < 0 ? '#ff5a4a' : '#e6e9ee') : '#e6e9ee';
      ctx.fillText((k === 'diff' && val > 0 ? '+' : '') + val.toFixed(1), x, y);
    });
  }
  hubFooter(`Tap a column to sort  ·  tap a team for its page  ·  ${PR.ss + 1}-${Math.min(C.teams.length, PR.ss + 16)} of ${C.teams.length}`, ['SORT: ' + TEAM_COLS[sc][0], () => { PR.sc = (sc + TEAM_COLS.length - 1) % TEAM_COLS.length; }, () => { PR.sc = (sc + 1) % TEAM_COLS.length; }]);
}
/* Training: the starting five as a strip of slanted rating cards (the chosen one orange, lifted and
   in front), and under it the chosen player's ratings to spend points on. */
const CARD_TIERS = [[8, 'LEGEND', '#ffd23a', '#8a5a00'], [7, 'EPIC', '#c9b8ff', '#4a2a9a'], [6, 'RARE', '#8fd6ff', '#0a5a9a'], [0, 'PRO', '#e6e9ee', '#4a5262']];
const tierOf = ovr => CARD_TIERS.find(t => ovr >= t[0]);
function stripCard(pd, i, team, col, x, y, w, h, sel, t, glow, o = {}) {
  const sk = 16, ovr = RATINGS.ovr(pd, i), tier = tierOf(ovr);
  const path = () => { ctx.beginPath(); ctx.moveTo(x + sk, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - sk, y + h); ctx.lineTo(x, y + h); ctx.closePath(); };
  ctx.save();
  ctx.save(); ctx.translate(5, 7); path(); ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fill(); ctx.restore();
  if (sel || glow) { ctx.save(); ctx.shadowColor = glow ? 'rgba(61,220,132,.95)' : 'rgba(255,200,80,.9)'; ctx.shadowBlur = 22 + Math.sin(t * 5) * 5; path(); ctx.fillStyle = '#ff9a12'; ctx.fill(); ctx.restore(); }
  path(); const g0 = ctx.createLinearGradient(x, y, x + w * 0.5, y + h);
  if (sel) { g0.addColorStop(0, '#ffcf4a'); g0.addColorStop(0.5, '#ff8a00'); g0.addColorStop(1, '#c84400'); }
  else { g0.addColorStop(0, '#4aaeff'); g0.addColorStop(0.55, '#1a62d0'); g0.addColorStop(1, '#0a3488'); }
  ctx.fillStyle = g0; ctx.fill();
  ctx.save(); path(); ctx.clip();
  ctx.fillStyle = sel ? 'rgba(255,255,255,.12)' : 'rgba(255,255,255,.07)'; // diagonal sheen bands
  for (let n = -2; n < 4; n++) { ctx.beginPath(); ctx.moveTo(x + n * 70, y + h); ctx.lineTo(x + n * 70 + 40, y + h); ctx.lineTo(x + n * 70 + 40 + h * 0.6, y); ctx.lineTo(x + n * 70 + h * 0.6, y); ctx.fill(); }
  ctx.globalAlpha = 0.4; badge(team, x + w * 0.66, y + h * 0.26, w * 0.78, false); ctx.globalAlpha = 1; // the team logo, big and faded
  drawCardPlayer(pd, i, col, x + w * 0.46, y + h - 62, h - 92, o.pose || cardPoseOf(pd, i, team));
  const nb = ctx.createLinearGradient(0, y + h - 66, 0, y + h); nb.addColorStop(0, 'rgba(0,0,0,0)'); nb.addColorStop(0.45, 'rgba(0,0,0,.55)'); nb.addColorStop(1, 'rgba(0,0,0,.75)');
  ctx.fillStyle = nb; ctx.fillRect(x, y + h - 66, w, 66);
  ctx.restore();
  path(); ctx.lineJoin = 'round'; ctx.strokeStyle = '#140a02'; ctx.lineWidth = 6; ctx.stroke();
  ctx.strokeStyle = sel ? '#ffe9a0' : tier[2]; ctx.lineWidth = sel ? 4 : 3; ctx.stroke();
  // tier badge, top left: a star medallion with a ribbon
  const bx = x + sk + 14, by = y + 14;
  ctx.fillStyle = tier[3]; ctx.beginPath(); ctx.moveTo(bx - 4, by + 2); ctx.lineTo(bx + 52, by + 2); ctx.lineTo(bx + 46, by + 16); ctx.lineTo(bx - 4, by + 16); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = 'italic 900 9px "Arial Black", Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(tier[1], bx + 9, by + 9.5);
  ctx.fillStyle = tier[2]; ctx.strokeStyle = '#140a02'; ctx.lineWidth = 2; starShape(bx, by + 8, 11); ctx.fill(); ctx.stroke();
  // OVR, top right
  ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.beginPath(); ctx.roundRect(x + w - 48, y + 8, 40, 24, 6); ctx.fill();
  ctx.fillStyle = rateCol(ovr); ctx.font = 'bold 15px Consolas, monospace'; ctx.textAlign = 'center'; ctx.fillText(ovr.toFixed(1), x + w - 28, y + 21);
  // name: first in white, last in orange, then number, position and height
  const last = lastName(pd.name).toUpperCase(), first = firstName(pd).toUpperCase();
  ballArt(x + 16, y + h - 44, 7, t * 0.8);
  heavy(first || ' ', x + 28, y + h - 50, 13, ['#ffffff', '#e6e9ee'], { align: 'left', edgeW: 3, maxW: w - 50, shadow: false });
  heavy(last, x + 26, y + h - 33, 16, ['#ffd23a', '#ff8a00'], { align: 'left', edgeW: 3.5, maxW: w - 46, shadow: false });
  ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  { const info = `#${pd.num ?? ''}  ·  ${POS[i]}  ·  H: ${heightText(pd, i)}`, iw = ctx.measureText(info).width, mw = w - 30;
    ctx.save(); ctx.translate(x + 16, y + h - 14); if (iw > mw) ctx.scale(mw / iw, 1); ctx.fillText(info, 0, 0); ctx.restore(); }
  if (o.price != null) { // the salary tag
    const tx = x + w - sk - 8, ty = y + h - 84, txt = money(o.price);
    ctx.font = 'italic 900 13px "Arial Black", Arial'; const tw = ctx.measureText(txt).width + 14;
    ctx.fillStyle = o.afford ? '#1a8a4a' : '#a8241a'; ctx.strokeStyle = '#140a02'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(tx - tw, ty - 11, tw, 22, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(txt, tx - tw / 2, ty + 1);
  }
  if (o.mine) { // drafted
    ctx.fillStyle = '#3ddc84'; ctx.strokeStyle = '#0a3a1e'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + sk + 4, y + 40); ctx.lineTo(x + w - 6, y + 40); ctx.lineTo(x + w - 10, y + 60); ctx.lineTo(x + sk, y + 60); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#06200f'; ctx.font = 'italic 900 12px "Arial Black", Arial'; ctx.textAlign = 'center'; ctx.fillText('✔ DRAFTED', x + w / 2 + 4, y + 51);
  }
  if (o.dim) { ctx.save(); ctx.beginPath(); ctx.moveTo(x + sk, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - sk, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fillStyle = 'rgba(0,0,0,.42)'; ctx.fill(); ctx.restore(); }
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}
/* ----- PRACTICE (the TRAINING tab): three sessions a week (7 game days), for the whole team or one player.
   Drills are short games of their own in an empty gym; each one fills progress bars toward +1 on the ratings it
   works. The scrimmage is a real half against a practice squad in your empty arena: 5-on-5 with the team, or as one
   player (you control only him); everyone's best part of his game gets the work. ----- */
const PRACTICE_PER_GAME = 7; // a fresh seven after every one of your games
const DRILLS = [
  { id: 'run', name: 'RUNNING', keys: ['speed', 'stamina'], blurb: 'Suicides up and down the court: hold turbo, watch his legs' },
  { id: 'shoot', name: 'SHOOTING', vars: [['three', '3-POINT'], ['mid', 'MID-RANGE'], ['ft', 'FREE THROWS'], ['layup', 'LAYUPS'], ['dunk', 'DUNKS'], ['inside', 'INSIDE']], blurb: 'Contest-style ball racks on the court (layups and dunks: drive it in)' },
  { id: 'def', name: 'DEFENSE', vars: [['perim', 'PERIMETER'], ['block', 'BLOCKING'], ['steal', 'STEALING']], blurb: 'On the court vs a scout: stay in front, block his shot, poke it loose' },
  { id: 'lift', name: 'WEIGHTS', keys: ['strength'], blurb: 'Bench press, deadlift or squat (luck of the draw): tap to drive the bar up' },
  { id: 'reb', name: 'REBOUNDING', vars: [['jumps', 'SQUAT JUMPS'], ['rope', 'JUMP ROPE']], vk: [['dunk', 'reb'], ['oreb', 'dunk']],
    blurb: 'Squat jumps: explode up, bounce right back  ·  Jump rope: hop it as it hits the floor' },
  { id: 'pass', name: 'PASSING', keys: ['pass'], blurb: 'Hit the open man before the window shuts' },
  { id: 'handle', name: 'HANDLES', keys: ['handle'], blurb: 'Dribble the cones, beat the defender, finish at the rim' },
  { id: 'iq', name: 'IQ TEST', keys: ['iq'], blurb: 'Read the play: pick the right call' },
  { id: 'scrim', name: 'SCRIMMAGE', keys: [], blurb: 'A half vs the practice squad, empty arena' },
];
const drillKeys = (d, v) => (d.vk ? d.vk[v] : d.vars ? [d.vars[v][0]] : d.keys);
const xpNeed = v => 40 + v * 12; // progress for the next point: more as he gets better
function myGP(S) { // your games so far, regular season and playoffs
  const R = S.rec[S.me]; let n = R.w + R.l;
  if (S.po) for (const rd of S.po.rounds || []) for (const s of rd || []) if (s.a === S.me || s.b === S.me) n += (s.wa || 0) + (s.wb || 0);
  return n;
}
function practicesLeft() {
  const S = season; if (!S.prac || S.prac.gp !== myGP(S)) return PRACTICE_PER_GAME;
  return Math.max(0, PRACTICE_PER_GAME - S.prac.n);
}
function usePractice() { const S = season, gp = myGP(S); if (!S.prac || S.prac.gp !== gp) S.prac = { gp, n: 0 }; S.prac.n++; }
// put work into one rating; returns how many points it went up
function addXP(pd, k, n) {
  pd.xp = pd.xp || {}; let up = 0;
  if (pd[k] >= 10) return 0;
  pd.xp[k] = (pd.xp[k] || 0) + n;
  while (pd[k] < 10 && pd.xp[k] >= xpNeed(pd[k])) { pd.xp[k] -= xpNeed(pd[k]); pd[k]++; up++; }
  if (pd[k] >= 10) pd.xp[k] = 0;
  return up;
}
const xpOf = (pd, k) => (pd.xp && pd.xp[k]) || 0;

function openPractice() {
  if (season.phase === 'done') { PR.tmsg = ["The season's over: no more practice", PR.sT]; SFX.menu(); return; }
  PR.pc = { who: clamp(PR.tpk || 0, 0, 4), d: 0, v: 0, row: 1, at: PR.sT, res: null }; SFX.menu(); // starts on the player you picked in training
}
// only the 5-on-5 scrimmage is a whole-team practice; every drill is one player
const SCRIM_I = DRILLS.findIndex(d => d.id === 'scrim');
function pcFix(P, what) {
  if (what === 'who' && P.who < 0) { P.d = SCRIM_I; P.v = 0; }
  if (what === 'who' && P.who >= 0 && PR.tpk !== P.who) { PR.tpk = P.who; PR.tpkAt = PR.sT; } // training follows the player you pick here
  if (what === 'd' && P.who < 0 && P.d !== SCRIM_I) P.who = 0;
}
function startPractice() {
  const P = PR.pc, S = season, d = DRILLS[P.d];
  if (practicesLeft() <= 0) { P.msg = ['No practices left: play your next game for 7 more', PR.sT]; SFX.menu(); return; }
  if (P.who < 0 && d.id !== 'scrim') P.who = 0; // drills are one player at a time
  usePractice(); seasonSave(); SFX.swish();
  if (d.id === 'scrim') { startScrimmage(P.who); return; }
  if (COURT_DRILLS.includes(d.id)) { startCourtDrill(d, P.v, P.who); return; }
  startDrill(d, P.v, P.who);
}
function updatePractice() {
  const P = PR.pc;
  if (P.res) { if (confirmKey() || backKey()) { P.res = null; SFX.menu(); } return; }
  if (backKey()) { PR.pc = null; SFX.menu(); return; }
  const ud = (hit('down') ? 1 : 0) - (hit('up') ? 1 : 0), lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0), d = DRILLS[P.d];
  const rows = d.vars ? [0, 1, 2, 3] : [0, 1, 3];
  if (ud) { const k = rows.indexOf(P.row); P.row = rows[clamp(k + ud, 0, rows.length - 1)]; SFX.menu(); }
  if (lr) {
    if (P.row === 0) { P.who = ((P.who + 1 + lr + 6) % 6) - 1; pcFix(P, 'who'); SFX.menu(); }
    else if (P.row === 1) { P.d = (P.d + lr + DRILLS.length) % DRILLS.length; P.v = 0; pcFix(P, 'd'); SFX.menu(); }
    else if (P.row === 2 && d.vars) { P.v = (P.v + lr + d.vars.length) % d.vars.length; SFX.menu(); }
  }
  if (confirmKey()) { if (P.row === 3) startPractice(); else { P.row = d.vars && P.row < 2 ? 2 : 3; SFX.menu(); } }
}
function drawPractice() {
  const S = season, P = PR.pc, me = C.teams[S.me], col = kit(me, S.myJ), d = DRILLS[P.d], left = practicesLeft();
  tapZone(0, 0, W, H, () => {});
  ctx.fillStyle = 'rgba(20,6,0,.78)'; ctx.fillRect(0, 0, W, H);
  panel(20, 48, 920, 454, null);
  heavy('PRACTICE', 40, 72, 24, ['#ffffff', '#ffe27a', '#ff9d1a'], { align: 'left', edgeW: 4, shadow: false });
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = left ? '#3ddc84' : '#ff5a4a'; ctx.font = 'bold 13px Arial';
  ctx.fillText(`${left} OF ${PRACTICE_PER_GAME} LEFT TILL NEXT GAME`, 860, 70);
  hubTile('✕', 884, 54, 42, 34, false, () => { PR.pc = null; SFX.menu(); }, 16);
  // who: the team, or one of the five (their cards)
  ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.fillText('WHO', 40, 94);
  const CS = 0.54, CW = 178 * CS, CH = 226 * CS, cy = 100, tt = performance.now() / 1000;
  for (let k = -1; k < 5; k++) {
    const sx = 40 + (k + 1) * 146, on = P.who === k, foc = P.row === 0, pick = () => { P.who = k; pcFix(P, 'who'); P.row = 0; SFX.menu(); };
    if (k < 0) {
      ctx.save(); ctx.globalAlpha = on ? 1 : 0.75; badge(me, sx + 69, cy + 42, 70, false); ctx.restore();
      hubTile('WHOLE TEAM · 5V5', sx, cy + 84, 138, 34, on, pick, on ? 12 : 11);
      if (on && foc) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(sx - 2, cy + 82, 142, 38); }
      tapZone(sx, cy, 138, CH, pick);
      continue;
    }
    const x = sx + (138 - CW) / 2;
    ctx.save(); ctx.translate(x, cy - (on ? 3 : 0)); ctx.scale(CS, CS);
    stripCard(S.roster[k], k, me, col, 0, 0, 178, 226, on, tt, false);
    ctx.restore();
    if (on && foc) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(x - 3, cy - 6, CW + 6, CH + 6); }
    tapZone(x, cy - 4, CW, CH + 4, pick);
  }
  // what: the drills
  ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.fillText('DRILL', 40, 234);
  DRILLS.forEach((dr, k) => {
    const x = 40 + (k % 5) * 178, y = 240 + Math.floor(k / 5) * 40, on = P.d === k;
    const label = dr.id === 'scrim' ? (P.who < 0 ? '5-ON-5 SCRIMMAGE' : '1-PLAYER SCRIMMAGE') : dr.name;
    hubTile(label, x, y, 170, 34, on, () => { if (P.d !== k) { P.d = k; P.v = 0; pcFix(P, 'd'); } P.row = 1; SFX.menu(); }, on ? 13 : 12);
    if (on && P.row === 1) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(x - 2, y - 2, 174, 38); }
  });
  // the kind of shot or defense
  if (d.vars) {
    ctx.textAlign = 'left'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.fillText(d.id === 'shoot' ? 'SHOT' : d.id === 'reb' ? 'EXERCISE' : 'FOCUS', 40, 328);
    const w = Math.min(146, 880 / d.vars.length - 6);
    d.vars.forEach(([k, l], n) => {
      const x = 40 + n * (w + 6), on = P.v === n;
      hubTile(l, x, 334, w, 28, on, () => { P.v = n; P.row = 2; SFX.menu(); }, 11);
      if (on && P.row === 2) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(x - 2, 332, w + 4, 32); }
    });
  }
  // what it works on, and where each player stands
  const keys = d.id === 'scrim' ? null : drillKeys(d, P.v), who = P.who < 0 ? [0, 1, 2, 3, 4] : [P.who];
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffe27a'; ctx.font = 'bold 12px Arial';
  ctx.fillText(d.blurb + (keys ? '   ·   works on ' + keys.map(k => RATINGS.LABEL[k]).join(' + ') : '   ·   works on what each player does best'), 40, 380);
  who.forEach((i, r) => {
    const pd = S.roster[i], y = 390 + r * (who.length > 1 ? 15 : 30);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial'; fitText(fullName(pd).toUpperCase(), 40, y + 8, 180);
    (keys || []).forEach((k, n) => {
      const x = 236 + n * 300, v = pd[k], need = xpNeed(v), f = v >= 10 ? 1 : xpOf(pd, k) / need;
      ctx.fillStyle = '#c9b8a8'; ctx.font = 'bold 10px Arial'; ctx.fillText(`${RATINGS.LABEL[k]} ${v}`, x, y + 8);
      ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.beginPath(); ctx.roundRect(x + 50, y + 3, 200, 10, 4); ctx.fill();
      ctx.fillStyle = v >= 10 ? '#6a7482' : '#3ddc84'; ctx.beginPath(); ctx.roundRect(x + 50, y + 3, Math.max(4, 200 * f), 10, 4); ctx.fill();
      ctx.fillStyle = '#9aa4b2'; ctx.font = '9px Arial'; ctx.fillText(v >= 10 ? 'MAX' : `→ ${v + 1}`, x + 256, y + 8);
    });
    if (!keys) { ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; ctx.fillText('OVR ' + RATINGS.ovr(pd, i).toFixed(1) + '   ·   ' + SPECIALTY[topSkill(pd)], 236, y + 8); }
  });
  // go
  const can = left > 0;
  menuButton(600, 456, 320, 38, P.row === 3, PR.sT);
  heavy(can ? 'START PRACTICE' : 'NONE LEFT · PLAY A GAME', 900, 476, 16, can ? (P.row === 3 ? ['#ff8a00', '#d84a00'] : ['#ffffff', '#fff3c4']) : ['#9aa4b2', '#6a7482'], { align: 'right', edgeW: 3, shadow: false, edge: P.row === 3 ? '#ffffff' : '#2a0c00' });
  tapZone(600, 456, 320, 38, () => { P.row = 3; startPractice(); });
  ctx.textAlign = 'left'; ctx.fillStyle = '#8b95a5'; ctx.font = '11px Arial';
  ctx.fillText(P.who < 0 ? 'The whole team: 5-on-5 scrimmage only. Every other drill is one player at a time' : 'One player: he gets all of it', 40, 480);
  const m = P.msg && PR.sT - P.msg[1] < 2 ? P.msg : null;
  if (m) { ctx.fillStyle = '#ff6a5a'; ctx.font = 'bold 12px Arial'; ctx.fillText(m[0], 40, 496); }
  if (P.res) drawPracticeResult(P.res);
  ctx.textBaseline = 'alphabetic';
}
function drawPracticeResult(R) {
  const S = season, me = C.teams[S.me], col = kit(me, S.myJ), age = PR.sT - R.at;
  tapZone(0, 0, W, H, () => { PR.pc.res = null; SFX.menu(); });
  ctx.fillStyle = 'rgba(10,4,0,.84)'; ctx.fillRect(0, 0, W, H);
  const ph = 210 + R.gains.length * 40, py = Math.max(40, (H - ph) / 2);
  ctx.save(); ctx.translate(0, py - 60);
  panel(120, 60, 720, ph, null);
  heavy(R.title, W / 2, 92, 22, ['#ffffff', '#ffe27a', '#ff9d1a'], { edgeW: 4, shadow: false });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 14px Arial'; ctx.fillText(R.line, W / 2, 122);
  if (R.grade) heavy(R.grade, W / 2, 162, 40, [gradeColor(R.grade), gradeColor(R.grade)], { edgeW: 5 });
  R.gains.forEach(([i, k, n, up], r) => {
    const pd = S.roster[i], y = 214 + r * 40, v = pd[k], f = v >= 10 ? 1 : xpOf(pd, k) / xpNeed(v), grow2 = clamp((age - 0.3 - r * 0.12) / 0.5, 0, 1);
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; fitText(fullName(pd).toUpperCase(), 150, y, 200);
    ctx.fillStyle = '#c9b8a8'; ctx.font = 'bold 12px Arial'; ctx.fillText(`${RATINGS.LABEL[k]} ${v}`, 370, y);
    ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.beginPath(); ctx.roundRect(440, y - 6, 220, 12, 5); ctx.fill();
    ctx.fillStyle = '#3ddc84'; ctx.beginPath(); ctx.roundRect(440, y - 6, Math.max(5, 220 * f * grow2), 12, 5); ctx.fill();
    ctx.fillStyle = '#9be84a'; ctx.font = 'bold 12px Arial'; ctx.fillText(`+${n}`, 672, y);
    if (up) heavy(`${RATINGS.LABEL[k]} UP!`, 760, y, 13, ['#fff3a0', '#ffb000'], { edgeW: 3, shadow: false });
  });
  ctx.textAlign = 'center'; ctx.fillStyle = '#8b95a5'; ctx.font = '12px Arial'; ctx.fillText('Enter / tap — back to practice', W / 2, 60 + ph - 18);
  ctx.restore();
}
// hand out the work; returns the rows for the results screen
function giveWork(list) { // [i, key, amount]
  const S = season, out = [];
  for (const [i, k, n] of list) { const pd = S.roster[i]; if (pd[k] >= 10) { out.push([i, k, 0, 0]); continue; } const up = addXP(pd, k, n); out.push([i, k, n, up]); }
  RANKS = null; seasonSave(); return out;
}
function practiceDone(title, line, f, workFor) { // after a drill: f is 0..1
  const S = season, D = DR, who = D.who < 0 ? [0, 1, 2, 3, 4] : [D.who];
  const grade = f >= 0.9 ? 'A+' : f >= 0.8 ? 'A' : f >= 0.7 ? 'B+' : f >= 0.6 ? 'B' : f >= 0.5 ? 'C+' : f >= 0.4 ? 'C' : f >= 0.25 ? 'D' : 'F';
  const amt = Math.round((25 + 75 * f) * (D.who < 0 ? 0.45 : 1));
  const list = []; for (const i of who) for (const k of workFor) list.push([i, k, amt]);
  const gains = giveWork(list);
  mode = 'season'; PR.st = 4; PR.pc = PR.pc || { who: D.who, d: 0, v: 0, row: 1, at: PR.sT };
  PR.pc.res = { title, line, grade, gains, at: PR.sT }; DR = null;
  if (gains.some(g2 => g2[3])) SFX.cheer(); else SFX.swish();
}

/* ----- the drills ----- */
let DR = null;
function startDrill(d, v, who) {
  const S = season;
  const rate = k => (who < 0 ? S.roster.reduce((a, pd) => a + pd[k], 0) / 5 : S.roster[who][k]);
  DR = { id: d.id === 'reb' ? d.vars[v][0] : d.id, d, v, who, t: 0, score: 0, n: 0, max: 10, done: 0, rate, msg: null, msgT: 0, ev: [] };
  const D = DR;
  if (d.id === 'run') { D.T = 20; D.x = 0; D.side = 0; D.stumble = 0; D.legs = 0; D.max = 6; D.speed = 0; }
  else if (d.id === 'shoot') { D.k = d.vars[v][0]; D.m = 0; D.dir = 1; D.state = 'set'; D.st = 0; D.max = 10; D.green = 0.07 + D.rate(D.k) * 0.011; D.ball = null; }
  else if (d.id === 'def') { D.k = d.vars[v][0]; D.max = 10;
    if (D.k === 'perim') { D.T = 20; D.lane = 1; D.me = 1; D.next = 1; D.tell = 0; D.inFront = 0; D.mx = 1; }
    else if (D.k === 'block') { D.next = 1.2; D.jump = -1; D.pressed = false; }
    else { D.next = 1; D.open = -1; D.pressed = false; } }
  else if (d.id === 'lift') { D.T = 25; D.h = 0; D.max = 10; D.lock = 0; D.pump = 0; D.ex = LIFTS[Math.floor(Math.random() * LIFTS.length)];
    D.w = Math.max(0.12, 0.32 - D.rate('strength') * 0.015); D.tap = 0.16 + D.rate('strength') * 0.004; }
  else if (D.id === 'jumps') { D.max = 16; D.reps = 8; D.ph = 'rest'; D.pt = 0.6; D.dp = 0; D.y = 0; D.air = 0; D.big = 0; D.bounce = 0; D.best = 0;
    D.green = [0.68 - D.rate('dunk') * 0.006, 0.88]; D.win = 0.17 + D.rate('reb') * 0.009; }
  else if (D.id === 'rope') { D.max = 30; D.T = 30; D.th = Math.PI; D.spin = 0.85; D.jt = -1; D.miss = 0; D.trip = 0;
    D.air = 0.34 + D.rate('oreb') * 0.006; }
  else if (d.id === 'pass') { D.max = 14; D.tgt = -1; D.next = 0.8; D.win = 0; }
  else if (d.id === 'handle') { D.max = 5; D.round = 0; D.seq = []; D.inp = 0; D.phase = 'show'; D.pt = 0; D.strikes = 0; drillSeq(D); }
  else if (d.id === 'iq') { D.max = 6; D.qs = shuffle(IQ_QS.slice()).slice(0, 6); D.q = 0; D.sel = 0; D.qt = 0; D.answered = -1; }
  mode = 'drill'; SFX.whistle();
}
const LIFTS = ['bench', 'dead', 'squat'], LIFT_NAME = { bench: 'BENCH PRESS', dead: 'DEADLIFT', squat: 'SQUAT' };
function shuffle(a) { for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; } return a; }
const DRILL_MOVES = [['CROSS', '←', 'left'], ['BEHIND', '→', 'right'], ['SPIN', '↑', 'up'], ['HESI', '↓', 'down']];
function drillSeq(D) { D.seq = []; for (let k = 0; k < 3 + D.round; k++) D.seq.push(Math.floor(Math.random() * 4)); D.inp = 0; D.phase = 'show'; D.pt = 0; }
const IQ_QS = [
  ['Shot clock at 2. You catch it wide open at the arc.', ['Shoot it', 'Pass to the post', 'Drive', 'Call timeout'], 0],
  ['Your man gets a screen. The screener rolls and the guard turns the corner.', ['Chase over the top', 'Go under the screen', 'Show hard, then recover', 'Leave both'], 2],
  ['Up 3, ten seconds left, you have the ball.', ['Shoot a quick three', 'Hold it and get fouled', 'Throw it ahead', 'Post up'], 1],
  ['Down 3, eight seconds left, no timeouts.', ['Drive for a layup', 'Run for a three', 'Hold for the last shot', 'Pass to the big'], 1],
  ['Their center is in foul trouble.', ['Attack him inside', 'Stay out on the perimeter', 'Slow the game down', 'Run zone'], 0],
  ['Two defenders trap you near the sideline.', ['Dribble out of it', 'Pick up the ball', 'Pass to the open man', 'Shoot over them'], 2],
  ['A shooter is on fire. How do you guard him?', ['Sag off him', 'Face-guard him and deny', 'Switch everything', 'Leave him for help'], 1],
  ['3-on-1 fast break, you have the ball in the middle.', ['Pull up for three', 'Stop and wait', 'Attack and draw the defender', 'Pass back'], 2],
  ['Your big rolls to the rim and the help comes off the corner.', ['Hit the roll man', 'Hit the corner shooter', 'Shoot over the help', 'Reset'], 1],
  ['You are the last man back on a 2-on-1.', ['Take the ball', 'Stay between them and stall', 'Foul hard', 'Go for the steal'], 1],
  ['Their best scorer only goes right.', ['Force him left', 'Force him right', 'Give him space', 'Double the passer'], 0],
  ['Free throw shooter is at 40%. Late game, you are down 1.', ['Foul him on purpose', 'Foul their best shooter', 'Play straight up', 'Take a charge'], 0],
  ['Ball is swung to your man who is a non-shooter.', ['Close out hard', 'Sag into the lane', 'Deny the pass', 'Run at him to block'], 1],
  ['Defense is in a zone.', ['Isolate one-on-one', 'Get it to the middle of the zone', 'Only shoot mid-range', 'Slow down and hold'], 1],
  ['You grab an offensive rebound under the rim, three defenders near.', ['Go right back up', 'Kick it out to reset', 'Pump fake and go up', 'Dribble out'], 2],
  ['A teammate keeps getting beaten off the dribble.', ['Help early and rotate', 'Leave him alone', 'Switch him onto the center', 'Foul on purpose'], 0],
];
function drillSay(D, txt, good) { D.msg = [txt, good]; D.msgT = 0.9; }
function updateDrill(dt) {
  const D = DR; if (!D) { mode = 'season'; return; }
  if (backKey()) { DR = null; mode = 'season'; PR.st = 4; SFX.menu(); return; } // walk out: the session still counts
  D.t += dt; D.msgT -= dt;
  if (D.end != null) { D.end -= dt; if (D.end <= 0) drillFinish(D); return; }
  const L = hit('left'), Rt = hit('right'), U = hit('up'), Dn = hit('down'), A = hit('shoot') || pressed.Enter || D.tapA;
  D.tapA = false;
  const tapDir = D.tapDir; D.tapDir = null;
  const dir = L || tapDir === 'left' ? 'left' : Rt || tapDir === 'right' ? 'right' : U || tapDir === 'up' ? 'up' : Dn || tapDir === 'down' ? 'down' : null;
  if (D.id === 'run') {
    D.speed = Math.max(0, D.speed - dt * 1.4); D.stumble -= dt;
    if ((dir === 'left' || dir === 'right') && D.stumble <= 0) {
      const s = dir === 'left' ? 1 : 2;
      if (s === D.side) { D.stumble = 0.35; D.speed *= 0.4; drillSay(D, 'STUMBLE!', false); } else { D.side = s; D.speed = Math.min(1, D.speed + 0.15 + D.rate('speed') * 0.008); SFX.squeak(0.6); }
    }
    D.x += D.speed * dt * 0.55;
    while (D.x >= 1) { D.x -= 1; D.legs++; D.score = D.legs; SFX.bounce(0.5); drillSay(D, `LINE ${D.legs}!`, true); }
    if (D.t >= D.T || D.legs >= D.max) D.end = 0.8;
  } else if (D.id === 'shoot') {
    if (D.state === 'set') { D.st += dt; if (D.st > 0.6) { D.state = 'meter'; D.m = 0; D.dir = 1; } }
    else if (D.state === 'meter') {
      D.m += D.dir * dt * 1.25; if (D.m >= 1) { D.m = 1; D.dir = -1; } if (D.m <= 0 && D.dir < 0) { D.state = 'fly'; D.make = false; D.ball = 0; D.n++; drillSay(D, 'TOO LATE', false); }
      if (A && D.state === 'meter') {
        const off = Math.abs(D.m - 0.88), g2 = D.green / 2, make = off <= g2 || (off <= g2 + 0.06 && Math.random() < 0.45);
        D.make = make; D.state = 'fly'; D.ball = 0; D.n++; if (make) D.score++;
        drillSay(D, off <= g2 ? 'GREEN!' : make ? 'GOOD' : D.m < 0.88 ? 'EARLY' : 'LATE', make);
      }
    } else if (D.state === 'fly') {
      D.ball += dt * 1.6; if (D.ball >= 1) { if (D.make) SFX.swish(); else SFX.rim(); D.state = 'set'; D.st = 0; if (D.n >= D.max) D.end = 0.8; }
    }
  } else if (D.id === 'def' && D.k === 'perim') {
    D.next -= dt; D.tell -= dt;
    if (D.next <= 0 && D.tell <= 0 && D.to == null) { do D.to = Math.floor(Math.random() * 3); while (D.to === D.lane); D.tell = 0.32 - D.rate('perim') * 0.004; }
    if (D.to != null && D.tell <= 0) { D.lane = D.to; D.to = null; D.next = rand(0.55, 1.1); }
    if (dir === 'left') D.me = Math.max(0, D.me - 1); if (dir === 'right') D.me = Math.min(2, D.me + 1);
    D.mx += (D.me - D.mx) * Math.min(1, dt * 14);
    if (D.me === D.lane) D.inFront += dt;
    D.score = Math.round(D.inFront / D.t * 100);
    if (D.t >= 20) D.end = 0.8;
  } else if (D.id === 'def' && D.k === 'block') {
    if (D.jump < 0) { D.next -= dt; if (D.next <= 0) { D.jump = 0; D.pressed = false; D.n++; } if (A) drillSay(D, 'NOT YET', false); }
    else {
      D.jump += dt / 0.9;
      if (A && !D.pressed) { D.pressed = true; const off = Math.abs(D.jump - 0.5), win = 0.07 + D.rate('block') * 0.007;
        if (off <= win) { D.score++; drillSay(D, 'REJECTED!', true); SFX.block(); } else drillSay(D, D.jump < 0.5 ? 'TOO EARLY' : 'TOO LATE', false); }
      if (D.jump >= 1) { if (!D.pressed) drillSay(D, 'NO JUMP', false); D.jump = -1; D.next = rand(0.7, 1.6); if (D.n >= D.max) D.end = 0.8; }
    }
  } else if (D.id === 'def') { // steal: poke it when it's out on the open side
    if (D.open < 0) { D.next -= dt; if (A) { drillSay(D, 'REACH! FOUL', false); D.next += 0.6; } if (D.next <= 0) { D.open = 0; D.pressed = false; D.n++; } }
    else {
      D.open += dt; const win = 0.26 + D.rate('steal') * 0.016;
      if (A && !D.pressed) { D.pressed = true; if (D.open <= win) { D.score++; drillSay(D, 'STOLE IT!', true); SFX.steal(); } else drillSay(D, 'LATE', false); D.open = 9; }
      if (D.open > win) { if (!D.pressed) drillSay(D, 'MISSED IT', false); D.open = -1; D.next = rand(0.6, 1.5); if (D.n >= D.max) D.end = 0.8; }
    }
  } else if (D.id === 'lift') {
    D.pump = Math.max(0, D.pump - dt);
    if (D.lock > 0) { D.lock -= dt; D.h = D.lock > 0.25 ? 1 : Math.max(0, D.lock / 0.25); } // hold it at the top, then lower it
    else {
      D.h = Math.max(0, D.h - dt * D.w); if (A) { D.h = Math.min(1, D.h + D.tap); D.pump = 0.12; SFX.bump(); }
      if (D.h >= 1) { D.score++; D.lock = 0.55; drillSay(D, `REP ${D.score}!`, true); SFX.swish(); }
    }
    if ((D.t >= D.T || D.score >= D.max) && D.lock <= 0) D.end = 0.8;
  } else if (D.id === 'jumps') { // double-rebound squat jump: sink, explode, land, pop right back up
    D.pt -= dt;
    if (D.ph === 'rest') { D.y = 0; if (A) drillSay(D, 'WAIT FOR IT', false); if (D.pt <= 0) { if (D.n >= D.reps) { D.end = 0.8; return; } D.ph = 'sink'; D.dp = 0; D.n++; } }
    else if (D.ph === 'sink') {
      D.dp += dt * 1.15;
      const q = A ? (D.dp >= D.green[0] && D.dp <= D.green[1] ? 1 : D.dp < D.green[0] ? 0.35 + D.dp * 0.4 : 0.5) : D.dp >= 1 ? 0.25 : -1;
      if (q >= 0) {
        if (q === 1) { D.score++; D.big++; drillSay(D, 'EXPLODE!', true); } else drillSay(D, D.dp >= 1 ? 'TOO DEEP' : D.dp < D.green[0] ? 'TOO SHALLOW' : 'LATE', false);
        D.ph = 'up'; D.air = 0; D.jt = 0.62; D.jh = 60 + 90 * q; D.best = Math.max(D.best, D.jh); D.early = false; SFX.squeak(0.8);
      }
    } else if (D.ph === 'up' || D.ph === 'up2') {
      D.air += dt; D.y = D.jh * Math.sin(Math.PI * Math.min(1, D.air / D.jt)); D.dp = 0;
      if (A && D.ph === 'up' && D.air > 0.12) { D.early = true; drillSay(D, 'TOO EARLY', false); }
      if (D.air >= D.jt) {
        D.y = 0; SFX.bump();
        if (D.ph === 'up' && !D.early) { D.ph = 'land'; D.pt = D.win; } else { D.ph = 'rest'; D.pt = 0.7; }
      }
    } else if (D.ph === 'land') {
      if (A) { D.score++; D.bounce++; drillSay(D, 'REBOUND!', true); D.ph = 'up2'; D.air = 0; D.jt = 0.42; D.jh = 70; SFX.squeak(1); }
      else if (D.pt <= 0) { drillSay(D, 'SLOW OFF THE FLOOR', false); D.ph = 'rest'; D.pt = 0.6; }
    }
  } else if (D.id === 'rope') { // the rope comes round; be in the air when it passes under
    D.th += dt * D.spin * Math.PI * 2;
    if (D.jt >= 0) { D.jt += dt; if (D.jt >= D.air) { D.jt = -1; SFX.bump(); } }
    else if (A && D.trip <= 0) { D.jt = 0; SFX.squeak(0.5); }
    D.trip -= dt;
    if (D.th >= Math.PI * 2) { // under the feet now
      D.th -= Math.PI * 2;
      if (D.trip > 0) {} // still untangling
      else if (D.jt >= D.air * 0.12 && D.jt <= D.air * 0.9) { D.score++; D.spin = Math.min(1.75, D.spin + 0.035); if (D.score % 5 === 0) drillSay(D, D.score + '!', true); }
      else { D.miss++; D.trip = 0.9; D.spin = Math.max(0.85, D.spin - 0.2); drillSay(D, 'TRIPPED!', false); SFX.rim(); }
    }
    if (D.trip > 0) D.th = Math.PI; // the rope stops while he resets
    if (D.t >= D.T || D.score >= D.max || D.miss >= 4) D.end = 0.8;
  } else if (D.id === 'pass') {
    if (D.tgt < 0) { D.next -= dt; if (D.next <= 0) { D.tgt = Math.floor(Math.random() * 4); D.win = 1.25 - D.n * 0.04 + D.rate('pass') * 0.02; D.wt = 0; D.n++; } if (dir) drillSay(D, 'NOBODY OPEN', false); }
    else {
      D.wt += dt;
      if (dir) { const want = ['up', 'right', 'down', 'left'][D.tgt]; if (dir === want) { D.score++; drillSay(D, 'ON THE MONEY', true); SFX.pass(); } else drillSay(D, 'TURNOVER', false); D.tgt = -1; D.next = rand(0.3, 0.7); }
      else if (D.wt > D.win) { drillSay(D, 'TOO SLOW', false); D.tgt = -1; D.next = rand(0.3, 0.7); }
      if (D.tgt < 0 && D.n >= D.max) D.end = 0.8;
    }
  } else if (D.id === 'handle') {
    D.pt += dt;
    if (D.phase === 'show') { if (D.pt > 0.6 + D.seq.length * 0.55) { D.phase = 'input'; D.pt = 0; } }
    else {
      if (dir) {
        const want = DRILL_MOVES[D.seq[D.inp]][2];
        if (dir === want) { D.inp++; SFX.bounce(0.7); D.pt = 0; if (D.inp >= D.seq.length) { D.score++; D.round++; drillSay(D, 'CLEAN!', true); if (D.round >= D.max) D.end = 0.8; else drillSeq(D); } }
        else { D.strikes++; drillSay(D, 'LOST THE HANDLE', false); if (D.strikes >= 2) D.end = 0.8; else drillSeq(D); }
      } else if (D.pt > 1.6) { D.strikes++; drillSay(D, 'TOO SLOW', false); if (D.strikes >= 2) D.end = 0.8; else drillSeq(D); }
    }
  } else if (D.id === 'iq') {
    D.qt += dt;
    if (D.answered < 0) {
      if (dir === 'left' || dir === 'up') D.sel = (D.sel + 3) % 4; if (dir === 'right' || dir === 'down') D.sel = (D.sel + 1) % 4;
      if (A || D.tapPick != null) { if (D.tapPick != null) D.sel = D.tapPick; D.tapPick = null; D.answered = D.sel; D.qt = 0; const ok = D.sel === D.qs[D.q][2]; if (ok) { D.score++; SFX.swish(); } else SFX.rim(); }
      else if (D.qt > 14) { D.answered = 9; D.qt = 0; SFX.rim(); }
    } else if (D.qt > 1.4) { D.q++; D.sel = 0; D.answered = -1; D.qt = 0; if (D.q >= D.qs.length) D.end = 0.3; }
  }
}
function drillFinish(D) {
  const nm = D.id === 'lift' ? LIFT_NAME[D.ex] : D.d.vars ? D.d.vars[D.v][1] + ' DRILL' : D.d.name + (D.id === 'iq' ? '' : ' DRILL');
  let f = D.score / D.max, line = `${D.score} of ${D.max}`;
  if (D.id === 'run') line = `${D.legs} lines in ${Math.min(D.T, D.t).toFixed(1)} s`;
  if (D.id === 'def' && D.k === 'perim') { f = clamp((D.score - 35) / 55, 0, 1); line = `In front of him ${D.score}% of the time`; }
  if (D.id === 'lift') line = `${LIFT_NAME[D.ex].toLowerCase()}: ${D.score} reps`;
  if (D.id === 'jumps') line = `${D.big} of ${D.reps} big jumps  ·  ${D.bounce} quick rebounds`;
  if (D.id === 'rope') line = `${D.score} jumps  ·  tripped ${D.miss} time${D.miss === 1 ? '' : 's'}`;
  if (D.id === 'handle') line = `${D.score} combos clean`;
  if (D.id === 'iq') line = `${D.score} of ${D.max} right`;
  if (D.id === 'shoot') line = `${D.score} of ${D.max} made`;
  practiceDone(nm, line, clamp(f, 0, 1), drillKeys(D.d, D.v));
}
// the empty gym: dark roof, empty seats, the floor
function gymBackdrop(t) {
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#07080c'); bg.addColorStop(0.55, '#151922'); bg.addColorStop(1, '#1c2029');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(90,100,120,.25)'; ctx.lineWidth = 2;
  for (let i = -2; i < 14; i++) { ctx.beginPath(); ctx.moveTo(i * 80, 0); ctx.lineTo(i * 80 + 60, 40); ctx.lineTo(i * 80 + 120, 0); ctx.stroke(); }
  for (let i = 0; i < 12; i++) { ctx.fillStyle = i % 3 ? 'rgba(255,240,200,.25)' : 'rgba(255,240,200,.85)'; ctx.beginPath(); ctx.arc(40 + i * 80, 44, 3, 0, 7); ctx.fill(); }
  // empty seats
  for (let r = 0; r < 7; r++) { const y = 120 + r * 26; ctx.fillStyle = r % 2 ? '#262b36' : '#2c323e'; ctx.fillRect(0, y, W, 22);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; for (let x = (r % 2) * 14; x < W; x += 28) ctx.fillRect(x, y + 4, 20, 12); }
  const me = C.teams[season.me];
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 110, W, 200);
  ctx.globalAlpha = 0.18; badge(me, W / 2, 200, 120, false); ctx.globalAlpha = 1;
  // the floor
  const fl = ctx.createLinearGradient(0, 300, 0, H); fl.addColorStop(0, '#b67a3e'); fl.addColorStop(1, '#8a5627');
  ctx.fillStyle = fl; ctx.fillRect(0, 300, W, H - 300);
  ctx.strokeStyle = 'rgba(60,30,10,.25)'; ctx.lineWidth = 1; for (let y = 312; y < H; y += 14) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(0, 300, W, 6);
}
function drillHoop(x, y) { // a side view of the basket, rim at (x, y)
  ctx.fillStyle = '#d8dde6'; ctx.fillRect(x + 26, y - 70, 8, 160); ctx.fillStyle = '#eef2f8'; ctx.fillRect(x + 18, y - 64, 10, 64);
  ctx.strokeStyle = '#ff6a1a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x - 22, y); ctx.lineTo(x + 18, y); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.2; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.moveTo(x - 20 + k * 9, y); ctx.lineTo(x - 14 + k * 6, y + 24); ctx.stroke(); }
}
function drillPad(label, x, y, w, h, fn, on) { hubTile(label, x, y, w, h, !!on, fn, 16); }
function drawDrill() {
  const D = DR; if (!D) return; const S = season, me = C.teams[S.me], col = kit(me, S.myJ), t = D.t;
  tapZone(0, 0, W, H, () => {});
  if (D.id === 'lift' || D.id === 'jumps' || D.id === 'rope') weightRoom(t); else gymBackdrop(t);
  const who = D.who < 0 ? [0, 1, 2, 3, 4] : [D.who], pd0 = S.roster[who[0]];
  const fig = (i, x, feet, h, pose) => drawCardPlayer(S.roster[i], i, col, x, feet, h, pose);
  const scout = (i, x, feet, h, pose) => drawCardPlayer(S.roster[i], i, { jersey: '#f2f2f2', trim: '#ff7a1a', src: null }, x, feet, h, pose); // a scout-team player in a practice pinnie
  const tapA = () => { D.tapA = true; }, tapD = d2 => () => { D.tapDir = d2; };
  if (D.id === 'run') {
    const x0 = 80, x1 = 880, lines = [x0, x1];
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; for (const lx of lines) { ctx.beginPath(); ctx.moveTo(lx, 320); ctx.lineTo(lx, 520); ctx.stroke(); }
    const leg = D.legs % 2 === 0, px = leg ? x0 + (x1 - x0) * D.x : x1 - (x1 - x0) * D.x;
    who.forEach((i, k) => fig(i, px - (leg ? 1 : -1) * k * 26, 470 + (k % 2) * 12, 170, D.speed > 0.15 ? 'drive' : 'hip'));
    drawDrillBar(`LINE ${D.legs} / ${D.max}`, D.speed, 'PACE');
    drillPad('◀ LEFT', 60, 440, 200, 70, tapD('left'), D.side === 1); drillPad('RIGHT ▶', 700, 440, 200, 70, tapD('right'), D.side === 2);
  } else if (D.id === 'shoot') {
    const hx = 780, hy = 250, sx = D.k === 'three' ? 230 : D.k === 'mid' ? 400 : D.k === 'ft' ? 470 : 600;
    drillHoop(hx, hy);
    fig(who[D.n % who.length], sx, 480, 200, D.state === 'fly' && D.ball < 0.3 ? 'shot' : 'hip');
    if (D.state === 'fly' && D.ball != null) { const u = D.ball, bx = sx + 20 + (hx - sx - 20) * u, by = 330 - 230 * 4 * u * (1 - u) * 0.9 + (hy - 330) * u + (D.make ? 0 : (u > 0.85 ? (u - 0.85) * 300 : 0)); ballArt(bx + (D.make ? 0 : (u > 0.85 ? 30 * (u - 0.85) * 6 : 0)), by, 11, u * 8); }
    // the meter
    const mx = sx + 70, my = 300, mh = 150; ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(mx, my, 18, mh);
    const gy0 = my + mh * (1 - 0.88 - D.green / 2), gh = mh * D.green; ctx.fillStyle = '#3df03a'; ctx.fillRect(mx, gy0, 18, gh);
    if (D.state === 'meter') { ctx.fillStyle = '#ffd23a'; ctx.fillRect(mx - 4, my + mh * (1 - D.m) - 2, 26, 4); }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.strokeRect(mx, my, 18, mh);
    drawDrillBar(`${D.d.vars[D.v][1]}  ·  SHOT ${Math.min(D.n + (D.state === 'fly' ? 0 : 1), D.max)} / ${D.max}  ·  MADE ${D.score}`, null);
    drillPad('SHOOT', 700, 440, 220, 70, tapA, D.state === 'meter');
  } else if (D.id === 'def' && D.k === 'perim') {
    const lx = k => 300 + k * 180;
    for (let k = 0; k < 3; k++) { ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(lx(k) - 60, 330, 120, 190); }
    const lean = D.to != null ? (D.to - D.lane) * 22 : 0;
    scout((who[0] + 1) % 5, lx(D.lane) + lean, 410, 150, D.to != null ? 'cross' : 'hip'); // the ball handler (a scout player, your colors faded)
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, 0, 0, 0);
    fig(who[0], 300 + D.mx * 180, 520, 190, 'arms');
    drawDrillBar(`STAY IN FRONT  ·  ${Math.max(0, 20 - D.t).toFixed(1)} s`, D.t ? D.inFront / D.t : 0, 'IN FRONT');
    drillPad('◀', 40, 440, 140, 70, tapD('left')); drillPad('▶', 780, 440, 140, 70, tapD('right'));
  } else if (D.id === 'def' && D.k === 'block') {
    drillHoop(820, 220);
    const j = D.jump < 0 ? 0 : Math.sin(Math.PI * D.jump);
    scout((who[0] + 1 + D.n) % 5, 470, 470 - j * 70, 170, D.jump < 0 ? 'hip' : 'shot');
    fig(who[0], 570, 500 - (D.pressed ? Math.max(0, j) * 60 : 0), 180, D.pressed ? 'leap' : 'arms');
    drawDrillBar(`BLOCK AT THE TOP OF HIS JUMP  ·  ${D.score} / ${D.n}`, D.jump < 0 ? 0 : j, 'HIS JUMP');
    drillPad('BLOCK', 700, 440, 220, 70, tapA, D.jump >= 0);
  } else if (D.id === 'def') {
    const open = D.open >= 0 && D.open < 9, bxp = 480 + (open ? 70 : Math.sin(t * 10) * 30);
    scout((who[0] + 1 + D.n) % 5, 470, 470, 170, 'cross');
    if (open) { ctx.save(); ctx.shadowColor = '#ffe680'; ctx.shadowBlur = 22; ballArt(bxp, 430, 13, t * 6); ctx.restore(); } else ballArt(bxp, 440 + Math.abs(Math.sin(t * 10)) * 30, 12, t * 6);
    fig(who[0], 620, 510, 180, 'arms');
    drawDrillBar(`POKE IT WHEN IT GLOWS  ·  ${D.score} / ${D.n}`, null);
    drillPad('STEAL', 700, 440, 220, 70, tapA, open);
  } else if (D.id === 'lift') {
    drawLift(D, who[0], fig, t);
    drawDrillBar(`${LIFT_NAME[D.ex]}  ·  REPS ${D.score} / ${D.max}  ·  ${Math.max(0, D.T - D.t).toFixed(1)} s`, D.h, D.lock > 0 ? 'LOCKED OUT!' : 'TAP TO DRIVE IT UP');
    drillPad('LIFT!', 700, 440, 220, 70, tapA);
  } else if (D.id === 'jumps') {
    const px = 430, feet = 505, h = 250, sq = D.ph === 'sink' ? D.dp : D.ph === 'land' ? 0.35 : 0;
    // the wall chart: how high he got
    ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(600, 140, 26, 360);
    for (let k = 0; k <= 6; k++) { ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fillRect(600, 140 + k * 60, k % 2 ? 10 : 26, 2); }
    if (D.best) { ctx.fillStyle = '#ffd23a'; ctx.fillRect(594, 300 - D.best * 1.05, 38, 4); ctx.fillStyle = '#ffe27a'; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'left'; ctx.fillText('BEST', 636, 302 - D.best * 1.05); }
    ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(px, feet, 46 - D.y * 0.12, 9, 0, 0, 7); ctx.fill();
    ctx.save(); ctx.translate(px, feet - D.y); ctx.scale(1 + sq * 0.08, 1 - sq * 0.24); ctx.translate(-px, -feet);
    fig(who[0], px, feet, h, 'stand');
    for (const sd of [-1, 1]) { const dx = px + sd * h * 0.17, dy = feet - h * 0.43; // dumbbells in his hands
      ctx.fillStyle = '#2b2f38'; ctx.fillRect(dx - 3, dy - 16, 6, 32); ctx.fillStyle = '#14161b'; ctx.fillRect(dx - 8, dy - 20, 16, 10); ctx.fillRect(dx - 8, dy + 10, 16, 10); }
    ctx.restore();
    // the depth meter: let go in the green
    const mx = 260, my = 300, mh = 170; ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(mx, my, 20, mh);
    ctx.fillStyle = '#3df03a'; ctx.fillRect(mx, my + mh * D.green[0], 20, mh * (D.green[1] - D.green[0]));
    if (D.ph === 'sink') { ctx.fillStyle = '#ffd23a'; ctx.fillRect(mx - 4, my + mh * Math.min(1, D.dp) - 2, 28, 4); }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.strokeRect(mx, my, 20, mh);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'center'; ctx.fillText('DEPTH', mx + 10, my + mh + 12);
    if (D.ph === 'land') { ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.ellipse(px, feet, 70, 15, 0, 0, 7); ctx.stroke(); } // the floor flashes: pop back up now
    const tell = D.ph === 'sink' ? 'SINK… JUMP IN THE GREEN' : D.ph === 'up' ? 'LAND… AND POP RIGHT BACK UP' : D.ph === 'land' ? 'NOW!' : 'RESET';
    drawDrillBar(`REP ${Math.max(1, D.n)} / ${D.reps}  ·  ${tell}  ·  ${D.score} PTS`, null);
    drillPad('JUMP', 700, 440, 220, 70, tapA, D.ph === 'sink' || D.ph === 'land');
  } else if (D.id === 'rope') {
    const px = 480, feet = 505, h = 250, jy = D.jt >= 0 ? Math.sin(Math.PI * D.jt / D.air) * 48 : 0;
    const hx = h * 0.2, hy = feet - jy - h * 0.43, c = Math.cos(D.th), front = Math.sin(D.th) > 0;
    const rope = () => { const my = hy + c * (c > 0 ? feet + 6 - hy : h * 0.62), bulge = Math.abs(Math.sin(D.th)) * 16;
      ctx.strokeStyle = D.trip > 0 ? '#ff5a4a' : '#ffd23a'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(px - hx, hy);
      ctx.bezierCurveTo(px - hx - bulge, my, px + hx + bulge, my, px + hx, hy); ctx.stroke(); };
    ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(px, feet, 44 - jy * 0.2, 9, 0, 0, 7); ctx.fill();
    if (!front) rope();
    ctx.save(); ctx.translate(0, -jy); fig(who[0], px, feet, h, 'stand'); ctx.restore();
    for (const sd of [-1, 1]) { ctx.fillStyle = '#1a1d24'; ctx.fillRect(px + sd * hx - 4, hy - 8, 8, 16); }
    if (front) rope();
    ctx.textAlign = 'center'; ctx.fillStyle = '#ff6a5a'; ctx.font = 'bold 16px Arial'; ctx.fillText('✕'.repeat(D.miss) + '·'.repeat(4 - D.miss), px, 140);
    drawDrillBar(`JUMP AS THE ROPE HITS THE FLOOR  ·  ${D.score} / ${D.max}  ·  ${Math.max(0, D.T - D.t).toFixed(1)} s`, (D.spin - 0.85) / 0.9, 'ROPE SPEED');
    drillPad('JUMP', 700, 440, 220, 70, tapA, D.jt >= 0);
  } else if (D.id === 'pass') {
    const spots = [[480, 318], [800, 430], [480, 535], [160, 430]];
    spots.forEach(([x, y], k) => {
      const on = D.tgt === k; if (on) { ctx.fillStyle = 'rgba(82,242,58,.25)'; ctx.beginPath(); ctx.ellipse(x, y, 60, 18, 0, 0, 7); ctx.fill(); }
      fig((Math.max(0, who[0]) + k + 1) % 5, x, y, k === 2 ? 104 : 120, on ? 'arms' : 'hip');
      if (on) heavy('OPEN', x, y - 128, 16, ['#ffffff', '#52f23a'], { edgeW: 3, shadow: false });
      tapZone(x - 60, y - 130, 120, 140, tapD(['up', 'right', 'down', 'left'][k]));
    });
    fig(who[0] < 0 ? 0 : who[0], 480, 428, 108, 'hip');
    drawDrillBar(`HIT THE OPEN MAN (arrow or tap him)  ·  ${D.score} / ${D.n}`, D.tgt >= 0 ? 1 - D.wt / D.win : 0, 'WINDOW');
  } else if (D.id === 'handle') {
    fig(who[0], 220, 500, 200, 'cross');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    D.seq.forEach((m, k) => {
      const x = 480 + (k - (D.seq.length - 1) / 2) * 72, y = 360, shown = D.phase === 'show' ? D.pt > 0.4 + k * 0.55 : k < D.inp;
      ctx.fillStyle = shown ? 'rgba(255,210,58,.25)' : 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.roundRect(x - 30, y - 30, 60, 60, 8); ctx.fill();
      if (shown) { heavy(DRILL_MOVES[m][1], x, y - 4, 26, ['#ffffff', '#ffd23a'], { edgeW: 3, shadow: false }); ctx.fillStyle = '#fff'; ctx.font = 'bold 9px Arial'; ctx.fillText(DRILL_MOVES[m][0], x, y + 22); }
    });
    drawDrillBar(D.phase === 'show' ? 'WATCH THE COMBO…' : `YOUR TURN  ·  CLEAN ${D.score} / ${D.max}  ·  ${'✕'.repeat(D.strikes)}`, null);
    drillPad('←', 560, 446, 80, 64, tapD('left')); drillPad('↑', 650, 446, 80, 64, tapD('up')); drillPad('↓', 740, 446, 80, 64, tapD('down')); drillPad('→', 830, 446, 80, 64, tapD('right'));
  } else if (D.id === 'iq') {
    const q = D.qs[Math.min(D.q, D.qs.length - 1)];
    panel(60, 120, 840, 380, null);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffe27a'; ctx.font = 'italic 900 13px "Arial Black", Arial'; ctx.fillText(`QUESTION ${Math.min(D.q + 1, D.qs.length)} OF ${D.qs.length}`, 84, 150);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 18px Arial'; fitText(q[0], 84, 188, 790);
    q[1].forEach((a, k) => {
      const x = 84 + (k % 2) * 400, y = 236 + Math.floor(k / 2) * 80, sel = D.sel === k, ans = D.answered >= 0;
      const colr = ans ? (k === q[2] ? '#2e9e4a' : k === D.answered ? '#b0302a' : null) : null;
      hubTile(a.toUpperCase(), x, y, 380, 60, sel && !ans, () => { if (D.answered < 0) D.tapPick = k; }, 13);
      if (colr) { ctx.fillStyle = colr; ctx.globalAlpha = 0.45; ctx.fillRect(x, y, 380, 60); ctx.globalAlpha = 1; }
    });
    drawDrillBar(`RIGHT ${D.score}  ·  ${D.answered < 0 ? Math.max(0, 14 - D.qt).toFixed(0) + ' s' : D.answered === q[2] ? 'CORRECT' : 'WRONG'}`, null);
  }
  // the message, and the way out
  if (D.msg && D.msgT > 0) heavy(D.msg[0], W / 2, 270, 28, D.msg[1] ? ['#ffffff', '#52f23a'] : ['#ffffff', '#ff5a4a'], { edgeW: 4 });
  hubTile('◀ QUIT', 10, 8, 120, 30, false, tapKey('Escape'), 12);
  heavy(`${D.who < 0 ? 'TEAM' : lastName(pd0.name).toUpperCase()}  ·  ${D.d.vars ? D.d.vars[D.v][1] : D.d.name}`, W - 16, 22, 16, ['#ffffff', '#ffe27a'], { align: 'right', edgeW: 3, shadow: false });
  ctx.textBaseline = 'alphabetic';
}
// the lifts: the bar rides D.h (0 at the bottom, 1 locked out); he shakes a little while he grinds
function liftPlates(x0, x1, y, r) { // a barbell seen from the front
  ctx.fillStyle = '#c9ced8'; ctx.fillRect(x0 - 30, y - 3, x1 - x0 + 60, 6);
  for (const [x, d] of [[x0, -1], [x1, 1]]) {
    ctx.fillStyle = '#1a1d24'; ctx.fillRect(x + d * 4 - 8, y - r, 16, r * 2); ctx.fillStyle = '#2b303a'; ctx.fillRect(x + d * 22 - 7, y - r * 0.8, 14, r * 1.6);
    ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x + d * 4 - 8, y - r, 3, r * 2);
  }
}
const LIFT_FLOOR = 500;
// the team's weight room: concrete walls, mirrors, a dumbbell rack, rubber floor, the logo on the wall
function weightRoom(t) {
  const me = C.teams[season.me], col = kit(me, season.myJ), FY = 330;
  const wall = ctx.createLinearGradient(0, 0, 0, FY); wall.addColorStop(0, '#1b1e25'); wall.addColorStop(1, '#2c3039');
  ctx.fillStyle = wall; ctx.fillRect(0, 0, W, FY);
  ctx.strokeStyle = 'rgba(255,255,255,.035)'; ctx.lineWidth = 1; // block wall
  for (let y = 20, r = 0; y < FY; y += 26, r++) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); for (let x = (r % 2) * 40; x < W; x += 80) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 26); ctx.stroke(); } }
  for (let i = 0; i < 6; i++) { ctx.fillStyle = 'rgba(255,248,225,.9)'; ctx.fillRect(60 + i * 160, 8, 80, 5); ctx.fillStyle = 'rgba(255,248,225,.06)'; ctx.beginPath(); ctx.moveTo(60 + i * 160, 13); ctx.lineTo(140 + i * 160, 13); ctx.lineTo(170 + i * 160, 120); ctx.lineTo(30 + i * 160, 120); ctx.fill(); }
  // mirrors on both sides
  for (const mx of [24, 736]) {
    const mg = ctx.createLinearGradient(mx, 120, mx + 200, 300); mg.addColorStop(0, '#3a4656'); mg.addColorStop(1, '#232b36');
    ctx.fillStyle = '#0e1014'; ctx.fillRect(mx - 4, 116, 208, 196); ctx.fillStyle = mg; ctx.fillRect(mx, 120, 200, 188);
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.moveTo(mx + 30, 120); ctx.lineTo(mx + 70, 120); ctx.lineTo(mx + 10, 308); ctx.lineTo(mx, 308); ctx.lineTo(mx, 200); ctx.fill();
    ctx.beginPath(); ctx.moveTo(mx + 120, 120); ctx.lineTo(mx + 135, 120); ctx.lineTo(mx + 75, 308); ctx.lineTo(mx + 60, 308); ctx.fill();
  }
  // a stripe in the team colors, the logo and the name
  ctx.fillStyle = col.jersey; ctx.fillRect(0, 84, W, 16); ctx.fillStyle = col.trim; ctx.fillRect(0, 100, W, 4);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(480, 160, 66, 0, 7); ctx.fill();
  badge(me, 480, 160, 120, false);
  heavy(me.name.toUpperCase() + ' WEIGHT ROOM', 480, 244, 15, ['#ffffff', '#ffe27a'], { edgeW: 3, shadow: false });
  // a dumbbell rack along the wall
  ctx.fillStyle = '#121418'; ctx.fillRect(40, 300, 180, 8); ctx.fillRect(740, 300, 180, 8);
  for (const rx of [48, 748]) for (let k = 0; k < 6; k++) { const x = rx + k * 29, r = 6 + k * 0.8; ctx.fillStyle = '#2b2f38'; ctx.fillRect(x + 2, 296 - r, 18, 3); ctx.fillStyle = '#16181d'; ctx.fillRect(x, 298 - r * 2, 6, r * 2); ctx.fillRect(x + 16, 298 - r * 2, 6, r * 2); }
  // rubber floor, and a wooden platform in the middle
  const fl = ctx.createLinearGradient(0, FY, 0, H); fl.addColorStop(0, '#24272d'); fl.addColorStop(1, '#15171b');
  ctx.fillStyle = fl; ctx.fillRect(0, FY, W, H - FY);
  ctx.strokeStyle = 'rgba(255,255,255,.05)'; for (let x = -200; x < W + 200; x += 110) { ctx.beginPath(); ctx.moveTo(480 + (x - 480) * 0.55, FY); ctx.lineTo(x, H); ctx.stroke(); }
  for (const y of [370, 430, 505]) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, FY, W, 6);
  ctx.fillStyle = '#6e4a2a'; ctx.beginPath(); ctx.moveTo(300, 470); ctx.lineTo(660, 470); ctx.lineTo(690, 530); ctx.lineTo(270, 530); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(300, 470, 360, 3);
}
// a two-bone joint (elbow or knee) between P and Q; side picks which way it bends
function ik(P, Q, L1, L2, side) {
  const dx = Q[0] - P[0], dy = Q[1] - P[1], dd = Math.hypot(dx, dy) || 1, d = Math.min(dd, L1 + L2 - 0.5);
  const a2 = (L1 * L1 - L2 * L2 + d * d) / (2 * d), hh = Math.sqrt(Math.max(0, L1 * L1 - a2 * a2)), ux = dx / dd, uy = dy / dd;
  return [P[0] + ux * a2 - side * uy * hh, P[1] + uy * a2 + side * ux * hh];
}
// his own head (hair, face, blinking) cut from the portrait, set on the drawn body at any angle
function liftHead(pd, col, cx, cy, hr, rot, t) {
  const k = pd.build === 'lanky' ? 0.15 : 0.175, w = hr / k, x = cx - w / 2, y = cy - 0.45 * w;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot); ctx.translate(-cx, -cy);
  ctx.beginPath(); ctx.rect(x, y, w, cy + hr * 1.15 - y); ctx.clip();
  portrait(pd, col, x, y, w, w, { bare: true, t });
  ctx.restore();
}
// the drawn body, side on, facing right: J has ankle A, knee K, hip H, shoulder S, elbow E, hand Wr
function liftBody(pd, col, J, t) {
  const skin = pd.skin || '#c98f66', jc = col.jersey || '#c33', tc = col.trim || '#fff', shorts = shade(jc, 0.7), fs2 = shade(skin, 0.78);
  const seg = (p, q, w, c, cap = 'round') => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = cap; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); };
  const mix = (p, q, u) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
  const o = J.far || [-6, -3], F = p => [p[0] + o[0], p[1] + o[1]];
  const shoe = (p, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(p[0] - 9, p[1] - 1, 32, 12, 5); ctx.fill(); ctx.fillStyle = tc; ctx.fillRect(p[0] - 6, p[1] + 3, 22, 2); };
  // the far leg and arm
  seg(F(J.H), F(J.K), 25, fs2); seg(F(J.K), F(J.A), 19, fs2); shoe(F(J.A), '#c9c9c9');
  seg(F(J.H), mix(F(J.H), F(J.K), 0.5), 31, shade(shorts, 0.8));
  seg(F(J.S), F(J.E), 16, fs2); seg(F(J.E), F(J.Wr), 13, fs2);
  // neck, then the tank top, the shorts
  const dx = J.S[0] - J.H[0], dy = J.S[1] - J.H[1], dl = Math.hypot(dx, dy), ux = dx / dl, uy = dy / dl, hr = 25;
  const C2 = [J.S[0] + ux * (10 + hr * 1.1), J.S[1] + uy * (10 + hr * 1.1)];
  seg(J.S, [C2[0] - ux * hr, C2[1] - uy * hr], 15, skin);
  seg(mix(J.H, J.S, 0.08), mix(J.H, J.S, 0.92), 44, jc);
  seg(mix(J.H, J.S, 0.08), mix(J.H, J.S, 0.92), 3, shade(jc, 0.8));
  ctx.fillStyle = jc; ctx.beginPath(); ctx.arc(J.S[0], J.S[1], 14, 0, 7); ctx.fill();
  seg(J.H, mix(J.H, J.S, 0.2), 46, shorts); seg(mix(J.H, J.S, 0.2), mix(J.H, J.S, 0.24), 46, tc, 'butt'); ctx.lineCap = 'round';
  // the near leg
  seg(J.H, J.K, 26, skin); seg(J.K, J.A, 20, skin); shoe(J.A, '#f2f2f2');
  seg(J.H, mix(J.H, J.K, 0.55), 32, shorts); seg(mix(J.H, J.K, 0.1), mix(J.H, J.K, 0.55), 3, tc);
  // the head, turned with the body
  liftHead(pd, col, C2[0], C2[1], hr, Math.atan2(uy, ux) + Math.PI / 2, t);
  // the near arm, gripping the bar
  seg(J.S, J.E, 17, skin); seg(J.E, J.Wr, 14, skin);
  ctx.fillStyle = shade(skin, 0.9); ctx.beginPath(); ctx.arc(J.Wr[0], J.Wr[1], 9, 0, 7); ctx.fill();
}
function plateEnd(x, y, r) { // a barbell seen end on
  ctx.fillStyle = '#121418'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.strokeStyle = '#2e333d'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, r * 0.78, 0, 7); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r - 2, -2.4, -0.9); ctx.stroke();
  ctx.fillStyle = '#c9ced8'; ctx.beginPath(); ctx.arc(x, y, r * 0.16, 0, 7); ctx.fill();
}
function smithMachine(bx, col) { // the guided bar: two posts, a top beam, the rail the bar rides
  const top = 130;
  ctx.fillStyle = '#2b2f38'; ctx.fillRect(bx - 84, top, 14, LIFT_FLOOR - top); ctx.fillRect(bx + 70, top, 14, LIFT_FLOOR - top); ctx.fillRect(bx - 90, top - 10, 180, 14);
  ctx.fillStyle = col.jersey; ctx.fillRect(bx - 84, top + 40, 14, 60); ctx.fillRect(bx + 70, top + 40, 14, 60);
  ctx.fillStyle = '#8a929e'; ctx.fillRect(bx - 3, top + 4, 6, LIFT_FLOOR - top - 4);
  ctx.fillStyle = '#1a1d24'; ctx.fillRect(bx - 96, LIFT_FLOOR - 6, 192, 10);
}
function drawLift(D, i, fig, t) {
  const pd = season.roster[i], col = kit(C.teams[season.me], season.myJ);
  const grind = D.lock > 0 || D.h < 0.02 ? 0 : Math.sin(t * 40) * 1.2 + (D.pump > 0 ? 2 : 0);
  ctx.save(); ctx.translate(-150, 0); // the lift sits left of the logo
  const u = D.h * D.h * (3 - 2 * D.h), lerp = (p, q) => p + (q - p) * u, rad = Math.PI / 180, ay = LIFT_FLOOR - 11;
  if (D.ex === 'bench') { // on his back on the Smith bench, pressing the bar to the ceiling
    const bx = 440, pad = 420, by = lerp(352, 296) + grind;
    smithMachine(bx, col);
    ctx.fillStyle = '#3a3f4a'; ctx.fillRect(400, pad + 18, 10, LIFT_FLOOR - pad - 18); ctx.fillRect(560, pad + 18, 10, LIFT_FLOOR - pad - 18);
    ctx.fillStyle = '#1d2027'; ctx.beginPath(); ctx.roundRect(340, pad, 260, 20, 6); ctx.fill(); ctx.fillStyle = col.jersey; ctx.fillRect(344, pad + 15, 252, 3);
    plateEnd(bx, by, 40);
    const S = [432, pad - 20], H = [540, pad - 18], A = [615, ay], Wr = [bx, by + 2];
    liftBody(pd, col, { S, H, A, K: ik(H, A, 75, 70, -1), E: ik(S, Wr, 55, 52, 1), Wr, far: [-4, -4] }, t);
  } else if (D.ex === 'squat') { // the bar across his back, sitting down between the rails and standing it up
    const A = [470, ay], bx = A[0] - 10, sa = lerp(26, 0) * rad, ta = lerp(78, 0) * rad;
    const K = [A[0] + 70 * Math.sin(sa), A[1] - 70 * Math.cos(sa)], H = [K[0] - 75 * Math.sin(ta), K[1] - 75 * Math.cos(ta)];
    const la = Math.asin(clamp((bx - H[0]) / 95, -0.6, 0.95)), S = [H[0] + 95 * Math.sin(la), H[1] - 95 * Math.cos(la) + grind];
    smithMachine(bx, col);
    plateEnd(bx, S[1] - 4, 42);
    const Wr = [S[0] + 6, S[1] - 6];
    liftBody(pd, col, { A, K, H, S, E: ik(S, Wr, 52, 50, 1), Wr }, t);
  } else { // deadlift, a free bar: hinge down to the floor, drive the hips through
    const A = [478, ay], sa = lerp(22, 3) * rad, ta = lerp(70, 0) * rad, la = lerp(62, -4) * rad;
    const K = [A[0] + 70 * Math.sin(sa), A[1] - 70 * Math.cos(sa)], H = [K[0] - 75 * Math.sin(ta), K[1] - 75 * Math.cos(ta)];
    const S = [H[0] + 95 * Math.sin(la), H[1] - 95 * Math.cos(la)], Wr = [A[0] + 14, lerp(LIFT_FLOOR - 42, S[1] + 100) + grind];
    liftBody(pd, col, { A, K, H, S, E: ik(S, Wr, 55, 52, -1), Wr }, t);
    plateEnd(Wr[0], Wr[1], 42);
    ctx.fillStyle = pd.skin || '#c98f66'; ctx.beginPath(); ctx.arc(Wr[0], Wr[1], 9, 0, 7); ctx.fill();
  }
  ctx.restore();
  if (D.lock > 0.25) heavy('LOCKOUT', 330, 300, 22, ['#ffffff', '#52f23a'], { edgeW: 3, shadow: false });
}
function drawDrillBar(text, f, label) { // top bar: what to do, the count, and a meter
  ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(0, 44, W, 40);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.font = 'bold 15px Arial'; ctx.fillText(text, W / 2, 64);
  if (f != null) { ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(W / 2 - 150, 92, 300, 10); ctx.fillStyle = '#ffd23a'; ctx.fillRect(W / 2 - 150, 92, 300 * clamp(f, 0, 1), 10);
    if (label) { ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.fillText(label, W / 2, 112); } }
}

/* ----- practice on the game court (empty arena): running, shooting, defense, passing, handles -----
   Real players, the real ball and the real shot meter. Everyone not in the drill sits out of sight
   (p.hide), so the rest of the engine still finds ten players where it expects them. */
const COURT_DRILLS = ['run', 'shoot', 'def', 'pass', 'handle'];
const CD_SPOTS = {
  three: [[-22.4, 84.5], [-16.8, 71.6], [0, 63.4], [16.8, 71.6], [22.4, 84.5]],
  mid: [[-14, 83], [-11, 74], [0, 72], [11, 74], [14, 83]],
  inside: [[-7, 84], [-5.5, 80.5], [0, 79.5], [5.5, 80.5], [7, 84]],
  ft: [[0, 73.75]],
};
const CD_LANES = [[-17, 64], [17, 64], [0, 57]];
const CD_PASS = [[0, 64], [-17, 72], [17, 72], [-21.5, 85], [21.5, 85]]; // the passer, then the four spots
const CD_GATES = [[-7, 52], [7, 60], [-7, 68], [7, 76]];
const cdEat = (...as) => { for (const a of as) for (const k of C.controls[a] || []) delete pressed[k]; };
function cdShow(p, x, y) { p.hide = false; p.x = x; p.y = y; p.gx = undefined; p.vx = p.vy = p.vz = p.z = 0; p.state = 'free'; p.ix = p.iy = 0; p.stun = 0; p.dm = null; p.pm = null; }
function cdHideAll() { for (const p of g.players) { p.hide = true; p.x = 0; p.y = -400; p.vx = p.vy = 0; } }
function cdMsg(text, good, secs = 1.1) { g.cd.msg = [text, good]; g.cd.msgT = secs; }
function cdHand(p) { const b = g.ball; b.gone = false; b.state = 'held'; b.holder = null; b.rimmed = false; b.foul = null; giveBall(p); }

function startCourtDrill(d, v, who) {
  const S = season, sq = practiceSquad();
  Object.assign(menu, { home: S.me, homeJ: S.myJ, away: S.me, awayJ: S.myJ, court: -1, host: S.me, mins: 0, diff: S.diff });
  newGame();
  g.teams[1] = sq; g.colors[1] = { jersey: '#f2f2f2', trim: '#ff7a1a', src: null }; // scouts in practice pinnies
  for (const p of g.players) if (p.team === 1) { p.d = sq.players[p.i]; p.hgt = HEIGHT[p.i] * (BUILDS[p.d.build] || BUILDS.muscular).height; }
  const k = d.vars ? d.vars[v][0] : d.id, mine = who < 0 ? team(0) : [team(0)[who]], scouts = team(1);
  const D = { id: d.id, d, v, k, who, t: 0, score: 0, max: 10, rep: 0, phase: 'count', pt: 0, yaw: 0, fx: 0, fy: 70, spent: [], ps: mine, sc: scouts, msg: null, msgT: 0, log: [] };
  g.practice = { who, cd: D }; g.cd = D;
  g.state = 'live'; g.offense = 0; g.clock = 999; g.shotClock = 99; lastCpuPossession = false;
  const b = g.ball; b.state = 'dead'; b.holder = null; b.x = 0; b.y = 47; b.z = 0.4; b.vx = b.vy = b.vz = 0;
  cdHideAll();
  g.ctrl = mine[0];
  if (d.id === 'run') {
    // suicides: free-throw line, half court, the far free-throw line, the far baseline, back to the start line after each
    D.legs = [19, 2.6, 47, 2.6, 75, 2.6, 91.4, 2.6]; D.max = 0; D.T = 45;
    const runners = who < 0 ? mine : [mine[0], scouts[0]]; // alone: a scout runs it with you as a pacer
    D.run = runners.map((p, n) => { const x = (n - (runners.length - 1) / 2) * 7.5; cdShow(p, x, 2.6); return { p, x, leg: 0, done: -1, pacer: p.team === 1 }; });
    D.fy = 20;
  } else if (d.id === 'shoot' && k !== 'layup' && k !== 'dunk') {
    // the 3-point-contest setup: racks of five, the last ball of each is the money ball (worth 2)
    const sp = CD_SPOTS[k] || CD_SPOTS.three;
    if (k === 'ft') D.st = who < 0 ? mine.map(p => ({ p, x: sp[0][0], y: sp[0][1], balls: 2 })) : [{ p: mine[0], x: sp[0][0], y: sp[0][1], balls: 10 }];
    else D.st = sp.map(([x, y], n) => ({ p: who < 0 ? mine[n] : mine[0], x, y, balls: 5 }));
    D.st.forEach(s => { s.money = s.balls >= 5; s.left = s.balls; });
    D.max = D.st.reduce((a, s) => a + s.balls + (s.money ? 1 : 0), 0);
    D.T = k === 'ft' ? 50 : who < 0 ? 75 : 60; D.si = 0; D.bi = 0; D.made = 0; D.shots = 0;
    if (k === 'ft') for (const p of mine) p.d = Object.assign({}, p.d, { mid: p.d.ft, three: p.d.ft }); // free throws: his FT rating
    // the shooters wait by their racks (one at a time on the line for free throws)
    if (who < 0 && k !== 'ft') D.st.forEach(s => { const a = Math.atan2(s.x, s.y - HOOPS[0].y); cdShow(s.p, s.x + Math.sin(a) * 4, s.y + (s.y - HOOPS[0].y) / 25 * 4); });
    else if (who < 0) mine.forEach((p, n) => cdShow(p, -10 + n * 5, 58));
    else cdShow(mine[0], D.st[0].x, D.st[0].y - 6);
    D.phase = 'count'; D.fy = 72;
  } else if (d.id === 'shoot') {
    // layup lines: drive it in from the wing or the top; dunks: the same, and throw it down
    D.max = 10; D.T = null;
    if (k === 'dunk') for (const p of mine) p.d = Object.assign({}, p.d, { layup: p.d.dunk });
    mine.forEach((p, n) => cdShow(p, -23, 50 + n * 3));
  } else if (d.id === 'def') {
    g.offense = 1; D.yaw = Math.PI; D.fy = 20;
    D.max = k === 'perim' ? 8 : 10;
    mine.forEach((p, n) => cdShow(p, -23, 44 - n * 3));
  } else if (d.id === 'pass') {
    D.max = 12; D.fy = 74;
    const five = team(0); D.five = five;
    five.forEach((p, n) => cdShow(p, CD_PASS[n][0], CD_PASS[n][1]));
    for (let n = 0; n < 3; n++) cdShow(scouts[n], 0, 76);
  } else if (d.id === 'handle') {
    D.max = who < 0 ? 5 : 3; D.fy = 50;
    mine.forEach((p, n) => cdShow(p, -23, 38 + n * 3));
  }
  D.phase = 'count'; D.pt = 0;
  g.cam = { x: D.fx * 0.55, y: clamp(D.fy, 18, 76), yaw: D.yaw };
  setBanner('', 0);
  SFX.whistle();
}

function updateCourtDrill(dt) {
  const D = g.cd, b = g.ball;
  g.time += dt; D.t += dt; D.pt += dt;
  if (g.bannerT > 0) g.bannerT -= dt;
  if (D.msgT > 0) D.msgT -= dt;
  if (g.meter) { g.meter.t += dt; if (g.meter.t > 0.8) g.meter = null; }
  if (g.timing) { g.timing.t += dt; if (g.timing.t > 1.6) g.timing = null; }
  g.state = 'live'; g.clock = 999; g.shotClock = 99; g.ft = null; g.post = null; g.play = null; g.fast = null; g.oopCand = null;
  g.offense = D.id === 'def' ? 1 : 0;
  cdEat('playbook');
  if (D.phase === 'count') { // 3, 2, 1
    cdEat('shoot', 'pass', 'steal', 'move', 'post', 'oop', 'screen');
    if (D.pt > 2.4) { D.phase = 'go'; D.pt = 0; D.t0 = D.t; SFX.whistle(); if (D.id === 'run') D.tRun = 0; cdBegin(D); }
  } else if (D.phase === 'end') {
    cdEat('shoot', 'pass', 'steal', 'move');
    if (D.pt > 2 || (D.pt > 0.6 && (pressed.Enter || pressed.Space || pressed.KeyX))) { cdFinish(); return; }
  } else {
    if (D.T != null) D.left = Math.max(0, D.T - (D.t - D.t0));
    CD_RUN[D.id](D, dt);
  }
  if (mode !== 'game' || !g.cd) return;
  // the ones in the drill move; everyone else sits out of sight
  for (const p of g.players) if (!p.hide) movePlayer(p, dt);
  collide();
  if (!b.gone) updateBall(dt);
  // balls already shot keep bouncing on their own
  for (const s of D.spent) { s.life -= dt; ballFree(s, dt); }
  D.spent = D.spent.filter(s => s.life > 0);
  // the camera follows the drill
  const c = g.cam;
  c.yaw += (D.yaw - c.yaw) * Math.min(1, dt * 5);
  c.x += (D.fx * 0.55 - c.x) * Math.min(1, dt * 4);
  c.y += (clamp(D.fy, 18, 76) - c.y) * Math.min(1, dt * 4);
}
// a made basket in a drill: count it, drop it through the net (no inbound, no crowd)
function cdScored() {
  const D = g.cd, b = g.ball, p = b.shooter;
  D.made = (D.made || 0) + 1; D.hit = true;
  if (p && p.st) { p.st.pts += b.pts; p.st.fgm++; if (b.pts === 3) p.st.tpm++; }
  if (b.dunk) SFX.dunk(); else SFX.swish();
  b.state = 'dead'; b.x = b.hoop.x; b.y = b.hoop.y; b.z = RIM_H - 0.5; b.vx = b.vy = 0; b.vz = -9;
}
// the ball's done (in or out): leave a copy bouncing and take a fresh one
function cdSpend() {
  const b = g.ball;
  if (b.state === 'held' || b.gone) return;
  g.cd.spent.push({ x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, wx: b.wx || 0, wy: b.wy || 0, wz: 0, R: b.R, sq: 0, state: b.state === 'dead' ? 'dead' : 'loose', life: 2.2 });
  b.state = 'dead'; b.holder = null; b.gone = true; b.x = 0; b.y = -400; b.z = 0.4; b.vx = b.vy = b.vz = 0;
}
// user control in a drill, minus the buttons that drill doesn't use
function cdUser(p, dt, keep = []) {
  const all = ['pass', 'move', 'post', 'oop', 'screen', 'steal', 'shoot'];
  cdEat(...all.filter(a => !keep.includes(a)));
  g.ctrl = p; userControl(p, dt);
  p.autoD = false; if (!keep.includes('pass')) g.passTarget = null;
}
function cdBegin(D) {
  if (D.id === 'shoot' && D.st) cdStation(D);
  else if (D.id === 'shoot' || D.id === 'def' || D.id === 'pass' || D.id === 'handle') cdRep(D);
}

/* ----- the drills, one update each ----- */
const CD_RUN = {
  run(D, dt) {
    const me = D.run[0].p; g.ctrl = me;
    let all = true;
    for (const r of D.run) {
      const p = r.p;
      if (r.done >= 0) { steerTo(p, r.x, p.y > 47 ? 91 : 4, dt); p.turbo = false; p.ix *= 0.2; p.iy *= 0.2; continue; }
      all = all && r.pacer;
      const ty = D.legs[r.leg], up = r.leg % 2 === 0;
      if (p === me) { cdUser(p, dt); }
      else { // teammates (and the pacer) run it flat out, as far as their legs allow
        steerTo(p, r.x, up ? ty + 3 : ty - 3, dt);
        p.turbo = !p.tbOut && p.tb > (r.pacer ? 0.15 : 0.05 + (10 - p.d.stamina) * 0.02);
        if (r.pacer) { p.ix *= 0.86; p.iy *= 0.86; }
      }
      if (up ? p.y >= ty - 1 : p.y <= ty + 1) {
        r.leg++; SFX.squeak(p === me ? 1 : 0.4);
        if (r.leg >= D.legs.length) { r.done = D.t - D.t0; if (p === me) cdMsg(`${r.done.toFixed(1)} SEC`, true); else if (r.pacer && D.run[0].done < 0) cdMsg('THE PACER BEAT YOU', false); }
      }
    }
    D.fy = me.y + (D.run[0].leg % 2 === 0 ? 8 : -4); D.fx = me.x;
    if (all || D.left <= 0) {
      const mine = D.run.filter(r => !r.pacer);
      for (const r of mine) if (r.done < 0) r.done = D.T + 5;
      const fs = mine.map(r => clamp((34 - r.done) / 11, 0, 1)), f = fs.reduce((a, x) => a + x, 0) / fs.length;
      const best = Math.min(...mine.map(r => r.done));
      D.f = f; D.title = 'SUICIDES DONE';
      D.line = D.who < 0 ? `Team average ${(mine.reduce((a, r) => a + r.done, 0) / mine.length).toFixed(1)} sec  ·  best ${best.toFixed(1)}` : `${best.toFixed(1)} seconds${D.run[1] && D.run[1].done >= 0 ? (best <= D.run[1].done ? '  ·  beat the pacer' : '  ·  the pacer won') : ''}`;
      D.phase = 'end'; D.pt = 0; SFX.whistle();
    }
  },
  shoot(D, dt) { if (D.st) cdRack(D, dt); else cdLanes(D, dt); },
  def(D, dt) { cdDefense(D, dt); },
  pass(D, dt) { cdPassing(D, dt); },
  handle(D, dt) { cdHandles(D, dt); },
};

/* shooting: racks around the arc, a clock, a money ball at the end of each */
function cdStation(D) {
  const s = D.st[D.si]; D.bi = 0; D.sp = 'walk'; D.spT = 0;
  for (const o of D.st) if (o !== s && o.p !== s.p && !o.p.hide) o.p.gx = undefined;
  cdHand(s.p); g.ctrl = s.p;
}
function cdRack(D, dt) {
  const s = D.st[D.si], p = s.p, b = g.ball;
  D.fx = p.x * 0.7; D.fy = Math.min(72, (p.y + HOOPS[0].y) / 2 - 4);
  // the others stand by their racks
  for (const o of D.st) if (o.p !== p && !o.p.hide) {
    const n = D.st.indexOf(o), [hx, hy] = D.k === 'ft' ? [-10 + D.ps.indexOf(o.p) * 5, 58] : [o.x + (o.x / 25) * 4, o.y - 4 + Math.abs(o.x) / 25 * 2];
    if (n !== D.si || D.k === 'ft') { steerTo(o.p, hx, hy, dt); o.p.turbo = false; }
  }
  D.spT += dt;
  if (D.sp === 'walk') {
    cdEat('shoot', 'pass', 'steal', 'move', 'post');
    g.ctrl = p; steerTo(p, s.x, s.y, dt); p.turbo = Math.hypot(p.x - s.x, p.y - s.y) > 4;
    if (holder() !== p && b.state !== 'shot') cdHand(p);
    if (Math.hypot(p.x - s.x, p.y - s.y) < 0.8) { D.sp = 'ready'; D.spT = 0; p.ix = p.iy = 0; p.vx *= 0.2; p.vy *= 0.2; }
    if (D.left <= 0) return cdRackEnd(D);
  } else if (D.sp === 'ready') {
    if (D.left <= 0 && p.state === 'free') return cdRackEnd(D);
    if (holder() === p && p.state === 'free' && D.k === 'inside' && hit('shoot')) { startShot(p, 'hook'); cdEat('shoot'); }
    cdUser(p, dt, ['shoot']);
    p.ix = p.iy = 0; p.turbo = false; p.x += (s.x - p.x) * Math.min(1, dt * 6); p.y += (s.y - p.y) * Math.min(1, dt * 6);
    if (b.state === 'shot') { D.sp = 'air'; D.spT = 0; D.hit = false; D.money = s.money && D.bi === s.balls - 1; D.shots++; }
  } else if (D.sp === 'air') {
    cdEat('shoot', 'pass', 'steal', 'move');
    p.ix = p.iy = 0;
    if (b.state !== 'shot' && p.z <= 0) {
      const pts = D.hit ? (D.money ? 2 : 1) : 0; D.score += pts;
      s.marks = (s.marks || []).concat(D.hit ? (D.money ? 2 : 1) : 0);
      if (D.hit) cdMsg(D.money ? 'MONEY BALL!  +2' : '+1', true, 0.7); else cdMsg('MISS', false, 0.5);
      cdSpend(); D.bi++; s.left = s.balls - D.bi;
      if (D.bi >= s.balls) { D.si++; if (D.si >= D.st.length) return cdRackEnd(D); cdStation(D); }
      else { cdHand(p); D.sp = D.left <= 0 ? 'done' : 'ready'; D.spT = 0; if (D.sp === 'done') return cdRackEnd(D); }
    }
  }
}
function cdRackEnd(D) {
  const name = { three: '3-POINT CONTEST', mid: 'MID-RANGE RACKS', ft: 'FREE THROWS', inside: 'HOOK SHOTS' }[D.k];
  D.f = clamp(D.score / (D.max * 0.72), 0, 1); D.title = name;
  D.line = `${D.score} of ${D.max} points  ·  ${D.made || 0} of ${D.shots} made${D.left <= 0 && D.si < D.st.length ? '  ·  time ran out' : ''}`;
  D.phase = 'end'; D.pt = 0; SFX.whistle();
  const p = holder(); if (p) { cdSpend(); }
}

/* layups and dunks: drive in from the wing or the top, one at a time */
function cdRep(D) {
  const n = D.rep, mine = D.ps;
  if (g.ball.state !== 'held' && !g.ball.gone) cdSpend();
  D.rp = 'set'; D.rT = 0; D.hit = false; D.res = null;
  if (D.id === 'shoot') {
    const p = mine[n % mine.length], [x, y] = CD_LANES[n % 3];
    D.cur = p; cdShow(p, x, y); cdHand(p); g.ctrl = p;
  } else if (D.id === 'def') {
    const p = mine[n % mine.length], s = D.sc[p.i];
    for (const q of D.sc) if (q !== s) { q.hide = true; q.y = -400; }
    D.cur = p; D.foe = s; D.blk0 = p.st.blk; D.stl0 = p.st.stl;
    if (D.k === 'perim') {
      const x = rand(-7, 7); cdShow(s, x, 31); cdShow(p, x * 0.8, 24.5);
      const sd = Math.random() < 0.5 ? -1 : 1; D.wp = [[sd * rand(8, 13), 22], [-sd * rand(5, 10), 15], [sd * 2, 8]]; D.wi = 0; D.cutT = 0;
    } else if (D.k === 'block') {
      const a = rand(-1.15, 1.15), r = rand(13, 18), x = Math.sin(a) * r, y = HOOPS[1].y + Math.cos(a) * r;
      cdShow(s, x, y); const ux = -Math.sin(a), uy = -Math.cos(a); cdShow(p, x + ux * 6, y + uy * 6); D.wait = rand(0.9, 1.7);
    } else {
      const x = rand(-8, 8); cdShow(s, x, 23); cdShow(p, x + rand(-3, 3), 18.5); D.sx = [x - 6, x + 6]; D.sdir = Math.random() < 0.5 ? 0 : 1;
      // the strip is all timing: a warning ring tightens, then the ball's open for a blink (longer for a good STL)
      D.sw = { at: rand(1, 2.2), warn: 0.7, win: 0.3 + p.d.steal * 0.02 };
    }
    cdHand(s); g.ctrl = p; g.offense = 1;
  } else if (D.id === 'pass') {
    const five = D.five, passer = D.who < 0 ? five[Math.floor(n / 3) % 5] : D.ps[0];
    D.cur = passer; D.spots = new Map();
    const rest = five.filter(q => q !== passer);
    D.spots.set(passer, CD_PASS[0]); rest.forEach((q, k) => D.spots.set(q, CD_PASS[k + 1]));
    D.open = rest[Math.floor(Math.random() * 4)]; D.cov = rest.filter(q => q !== D.open).slice(0, 3);
    if (!holder() && g.ball.state !== 'pass') cdHand(passer);
    g.ctrl = passer; D.win = 1.25 + passer.d.pass * 0.07; D.thrown = false;
  } else if (D.id === 'handle') {
    const p = mine[n % mine.length], s = D.sc[p.i];
    for (const q of D.sc) if (q !== s) { q.hide = true; q.y = -400; }
    D.cur = p; D.foe = s; cdShow(p, 0, 40); cdShow(s, 0, 70); cdHand(p); g.ctrl = p;
    D.gi = 0; D.pen = 0; D.moves = 0; D.prevY = p.y; D.gates = CD_GATES.map(([x, y]) => ({ x: Math.random() < 0.5 ? x : -x, y, ok: null }));
    D.reach = 0.6; D.run0 = null;
  }
  for (const p of g.players) if (!p.hide && p !== D.cur && p.team === 0 && D.id !== 'pass') { p.gx = undefined; }
}
function cdNext(D, wait = 0.9) { D.rp = 'next'; D.rT = 0; D.waitN = wait; }
function cdLanes(D, dt) {
  const p = D.cur, b = g.ball, hoop = HOOPS[0];
  D.rT += dt; D.fx = p.x * 0.6; D.fy = Math.max(60, Math.min(74, p.y + 6));
  D.ps.forEach((q, n) => { if (q !== p) { steerTo(q, -23, 50 + n * 3, dt); q.turbo = false; } });
  if (D.rp === 'set') { cdEat('shoot', 'pass', 'move'); p.ix = p.iy = 0; if (D.rT > 0.5) { D.rp = 'go'; D.rT = 0; } }
  else if (D.rp === 'go') {
    cdUser(p, dt, ['shoot', 'move']);
    if (b.state === 'shot') { D.rp = 'air'; D.lay = b.T <= 0.31; D.dunk = !!b.dunk; D.hit = false; }
    else if (D.rT > 7) { cdMsg('TOO SLOW', false); cdSpend(); D.rep++; cdNext(D); }
  } else if (D.rp === 'air') {
    cdEat('shoot', 'pass', 'move');
    if (b.state !== 'shot' && p.z <= 0) {
      const ok = D.hit && D.lay, pts = ok ? (D.k === 'dunk' ? (D.dunk ? 1 : 0.5) : 1) : 0;
      D.score += pts; D.rep++;
      cdMsg(ok ? (D.dunk ? 'SLAM!' : D.k === 'dunk' ? 'LAID IT IN  +½' : 'BUCKET') : D.hit ? 'NOT A LAYUP' : 'MISSED', ok, 0.8);
      cdSpend(); cdNext(D, 0.7);
    }
  } else if (D.rp === 'next') {
    cdEat('shoot', 'pass', 'move'); p.ix *= 0.3; p.iy *= 0.3;
    if (D.rT > D.waitN) { if (D.rep >= D.max) { D.f = clamp(D.score / (D.max * 0.85), 0, 1); D.title = D.k === 'dunk' ? 'DUNK LINES' : 'LAYUP LINES'; D.line = `${D.score} of ${D.max}${D.k === 'dunk' ? ' (dunks count 1, layups ½)' : ' made'}`; D.phase = 'end'; D.pt = 0; SFX.whistle(); } else cdRep(D); }
  }
}

/* defense, at the other end: stay in front of a driver, block a jumper, poke the ball loose */
function cdDefense(D, dt) {
  const p = D.cur, s = D.foe, b = g.ball, hoop = HOOPS[1];
  D.rT += dt; D.fx = (p.x + s.x) * 0.5; D.fy = Math.min(p.y, s.y) + 2;
  D.ps.forEach((q, n) => { if (q !== p) { steerTo(q, -23, 44 - n * 3, dt); q.turbo = false; } });
  if (D.rp === 'set') { cdEat('shoot', 'steal', 'pass'); p.ix = p.iy = 0; s.ix = s.iy = 0; if (D.rT > 0.7) { D.rp = 'go'; D.rT = 0; } return; }
  if (D.rp === 'next') {
    cdEat('shoot', 'steal', 'pass'); p.ix *= 0.3; p.iy *= 0.3; s.ix = s.iy = 0;
    if (D.rT > D.waitN) {
      if (D.rep >= D.max) {
        const name = { perim: 'ON-BALL DEFENSE', block: 'SHOT BLOCKING', steal: 'STRIP DRILL' }[D.k];
        D.title = name; D.f = clamp(D.score / (D.k === 'perim' ? D.max * 0.75 : D.k === 'block' ? D.max * 1.1 : D.max * 0.7), 0, 1);
        D.line = D.k === 'perim' ? `${D.score} stops on ${D.max} drives` : D.k === 'block' ? `${D.blocks || 0} blocks, ${D.stops || 0} more forced misses on ${D.max} shots` : `${D.score} steals on ${D.max} tries`;
        D.phase = 'end'; D.pt = 0; SFX.whistle();
      } else cdRep(D);
    }
    return;
  }
  const swipeNow = D.k === 'steal' && hit('steal'); // read before cdUser eats it: the strip drill times its own steals
  cdUser(p, dt, D.k === 'steal' ? ['shoot'] : ['shoot', 'steal']);
  const stole = p.st.stl > D.stl0, blocked = p.st.blk > D.blk0;
  if (D.k === 'perim') {
    if (stole) { D.score++; D.rep++; cdMsg('STEAL!', true); cdSpend(); return cdNext(D); }
    if (holder() === s && s.state === 'free') {
      const [wx, wy] = D.wp[D.wi]; steerTo(s, wx, wy, dt); s.turbo = s.tb > 0.2;
      if (Math.hypot(s.x - wx, s.y - wy) < 2.5 && D.wi < D.wp.length - 1) D.wi++;
      // in front of him: between him and the rim, close: he's cut off (a good on-ball defender cuts him off harder)
      const dx = hoop.x - s.x, dy = hoop.y - s.y, dd = Math.hypot(dx, dy) || 1, ux = dx / dd, uy = dy / dd;
      const rx = p.x - s.x, ry = p.y - s.y, along = rx * ux + ry * uy, lat = Math.abs(rx * uy - ry * ux);
      if (along > 0 && along < 4.2 && lat < 2.4 && p.z <= 0) {
        D.cutT += dt; const k = clamp(0.55 - p.d.perim * 0.045, 0.08, 0.5); s.ix *= k; s.iy *= k; s.turbo = false;
        if (D.cutT > 0.55) { D.cutT = 0; const sd = s.x > p.x ? 1 : -1; D.wp.splice(D.wi, 0, [clamp(s.x + sd * rand(7, 11), -20, 20), Math.max(9, s.y - 4)]); flashMove(s, 'CROSSOVER'); }
      } else D.cutT = Math.max(0, D.cutT - dt);
      if (hdist(s, hoop) < 7.5) { startShot(s); D.rp = 'beat'; D.rT = 0; }
      else if (D.rT > 6) { D.score++; D.rep++; cdMsg('STOPPED HIM!', true); cdSpend(); return cdNext(D); }
    }
    if (D.rp === 'beat' && b.state !== 'held' && b.state !== 'shot' && s.z <= 0) { D.rep++; cdMsg(blocked ? 'BLOCKED!' : 'HE BEAT YOU', blocked); if (blocked) D.score++; cdSpend(); return cdNext(D, 1); }
  } else if (D.k === 'block') {
    if (holder() === s && s.state === 'free') { s.ix = s.iy = 0; if (D.rT > D.wait) { startShot(s); D.shotUp = true; } }
    if (D.shotUp && b.state !== 'shot' && b.state !== 'held' && s.z <= 0) {
      D.shotUp = false; D.rep++;
      if (blocked) { D.score += 2; D.blocks = (D.blocks || 0) + 1; cdMsg('BLOCKED!', true); }
      else if (!D.hit && hdist(p, s) < 6) { D.score += 1; D.stops = (D.stops || 0) + 1; cdMsg('CONTESTED  ·  MISS', true); }
      else cdMsg(D.hit ? 'IT WENT IN' : 'MISSED  ·  NOT YOU', false);
      D.hit = false; cdNext(D, 1.1);
    }
  } else {
    const W0 = D.sw, t0 = W0.at - W0.warn, open = D.rT >= W0.at && D.rT < W0.at + W0.win;
    if (holder() === s) { // he dribbles side to side, protecting it; on the crossover the ball's out front
      const tx = D.sx[D.sdir]; steerTo(s, tx, 23 + Math.sin(D.rT * 2) * 2, dt); if (Math.abs(s.x - tx) < 1.5) D.sdir = 1 - D.sdir;
      s.ix *= open ? 0.2 : 0.55; s.iy *= open ? 0.2 : 0.55;
    }
    if (swipeNow && p.stun <= 0) {
      swipe(p, s); D.rep++;
      const close = hdist(p, s) < 5.5;
      if (open && close) { stat(p, 'stl'); giveBall(p); SFX.steal(); D.score++; cdMsg(D.rT - W0.at < W0.win * 0.45 ? 'PERFECT STRIP!' : 'STOLE IT!', true); cdSpend(); return cdNext(D); }
      p.stun = 0.45; SFX.menu();
      cdMsg(!close ? 'TOO FAR AWAY' : D.rT < W0.at ? (D.rT < t0 ? 'REACHED  ·  WAIT FOR THE RING' : 'TOO EARLY') : 'TOO LATE', false);
      cdSpend(); return cdNext(D);
    }
    if (D.rT > W0.at + W0.win + 0.25) { D.rep++; cdMsg('MISSED THE WINDOW', false); cdSpend(); return cdNext(D); }
  }
  if (holder() && holder().team === 0 && D.k !== 'block') { cdSpend(); }
}

/* passing: four men spread around the arc, three of them covered; hit the open one in time */
function cdPassing(D, dt) {
  const b = g.ball, P = D.cur, h = holder();
  D.rT += dt; D.fx = 0; D.fy = 72;
  for (const q of D.five) { const [x, y] = D.spots.get(q); if (q !== P || h !== P || D.rp !== 'go') { steerTo(q, x, y, dt); q.turbo = hdist(q, { x, y }) > 8; } } // the passer too, till the rep starts (holding the ball or not)
  D.cov.forEach((q, n) => { const s = D.sc[n], [x, y] = D.spots.get(q), [px, py] = D.spots.get(P), dx = px - x, dy = py - y, d = Math.hypot(dx, dy) || 1; steerTo(s, x + dx / d * 3.2, y + dy / d * 3.2, dt); s.turbo = hdist(s, { x: x + dx / d * 3.2, y: y + dy / d * 3.2 }) > 5; });
  if (D.rp === 'set') {
    cdEat('pass', 'shoot', 'move');
    const settled = D.five.every(q => hdist(q, { x: D.spots.get(q)[0], y: D.spots.get(q)[1] }) < 2.5);
    if (h !== P && h && h.team === 0 && b.state === 'held') doPass(h, P);
    if ((settled && h === P && D.rT > 0.7) || D.rT > 4) { if (h !== P) cdHand(P); const [sx, sy] = D.spots.get(P); P.x = sx; P.y = sy; P.vx = P.vy = 0; D.rp = 'go'; D.rT = 0; SFX.menu(); } // never start a rep off his spot
  } else if (D.rp === 'go') {
    if (h === P && hit('pass') && !(down('left') || down('right') || down('up') || down('down'))) { cdEat('pass'); cdMsg('AIM AT HIM WITH THE STICK', false, 0.8); }
    if (h === P) { cdUser(P, dt, ['pass']); P.ix = P.iy = 0; P.turbo = false; }
    if (b.state === 'pass') D.thrown = true;
    if (D.thrown && b.state === 'held') {
      const r = holder(); D.rep++;
      if (r.team === 1) cdMsg('PICKED OFF', false);
      else if (r === D.open) { D.score++; cdMsg(D.rT < D.win * 0.5 ? 'ON THE MONEY!' : 'ON TIME', true, 0.8); stat(D.cur, 'ast'); }
      else cdMsg('HE WAS COVERED', false);
      return cdNext(D, 0.6);
    }
    if (!D.thrown && D.rT > D.win) { D.rep++; cdMsg('TOO LATE', false); return cdNext(D, 0.5); }
  } else if (D.rp === 'next') {
    cdEat('pass', 'shoot', 'move');
    if (D.rT > D.waitN && b.state !== 'pass') {
      if (D.rep >= D.max) { D.f = clamp(D.score / (D.max * 0.8), 0, 1); D.title = 'PASSING DRILL'; D.line = `${D.score} of ${D.max} to the open man`; D.phase = 'end'; D.pt = 0; SFX.whistle(); return; }
      const r = holder(); if (r && r.team === 1) cdHand(D.cur);
      cdRep(D);
    }
  }
}

/* handles: dribble the cones from half court, beat the defender at the end, finish at the rim */
function cdHandles(D, dt) {
  const p = D.cur, s = D.foe, b = g.ball, hoop = HOOPS[0];
  D.rT += dt; D.fx = p.x * 0.6; D.fy = clamp(p.y + 10, 50, 74);
  D.ps.forEach((q, n) => { if (q !== p) { steerTo(q, -23, 38 + n * 3, dt); q.turbo = false; } });
  if (D.rp === 'set') { cdEat('shoot', 'pass', 'move'); p.ix = p.iy = 0; s.ix = s.iy = 0; if (D.rT > 0.6) { D.rp = 'go'; D.rT = 0; D.run0 = D.t; } return; }
  if (D.rp === 'go') {
    const had = holder() === p;
    const dm0 = p.dm; cdUser(p, dt, ['shoot', 'move']);
    if (!dm0 && p.dm && hdist(p, s) < 6) { D.moves++; }
    // the cones: go through each gate in order
    const gt = D.gates[D.gi];
    if (gt && D.prevY < gt.y && p.y >= gt.y) {
      gt.ok = Math.abs(p.x - gt.x) <= 2.8; if (!gt.ok) { D.pen += 1.5; flashMove(p, 'MISSED A CONE'); } else SFX.menu(); D.gi++;
    }
    D.prevY = p.y;
    // the defender steps up once he's through the cones and reaches for it
    const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy);
    if (holder() === p && p.y > 62) { steerTo(s, p.x + (hoop.x - p.x) * 0.25, Math.min(p.y + 3.5, 84), dt); s.turbo = d > 6; }
    else { s.ix = s.iy = 0; }
    if (s.stun > 0 || (p.dm && p.dm.ok && d < 5)) { s.ix *= 0.2; s.iy *= 0.2; }
    D.reach -= dt;
    if (holder() === p && d < 3 && D.reach <= 0 && p.z <= 0) {
      D.reach = 0.7;
      const ch = 0.2 * clamp(1 + (5.5 - p.d.handle) * 0.14, 0.35, 1.8) * (p.dm ? 0.3 : 1);
      swipe(s, p);
      if (Math.random() < ch) { cdSpend(); D.rep++; D.res = 0; D.runs = (D.runs || []).concat(0); cdMsg('STRIPPED', false); return cdNext(D); }
    }
    if (b.state === 'shot' && !D.shotAt) { D.shotAt = D.t - D.run0; D.hit = false; D.rp = 'air'; }
    else if (D.rT > 14) { cdSpend(); D.rep++; D.runs = (D.runs || []).concat(0); cdMsg('TOO SLOW', false); return cdNext(D); }
    void had;
  } else if (D.rp === 'air') {
    cdEat('shoot', 'pass', 'move'); s.ix = s.iy = 0;
    if (b.state !== 'shot' && p.z <= 0) {
      const tm = D.shotAt + D.pen + (D.hit ? 0 : 2.5) + D.gates.filter(gg => gg.ok === null).length * 1.5;
      const sc = clamp((7.5 - tm) / 4, 0, 1) + Math.min(0.3, D.moves * 0.1);
      D.runs = (D.runs || []).concat(clamp(sc, 0, 1)); D.rep++; D.shotAt = 0;
      cdMsg(`${tm.toFixed(1)} SEC${D.hit ? '' : '  ·  MISSED THE FINISH'}`, D.hit && tm < 6, 1);
      cdSpend(); return cdNext(D, 1);
    }
  } else if (D.rp === 'next') {
    cdEat('shoot', 'pass', 'move'); p.ix *= 0.3; p.iy *= 0.3; s.ix = s.iy = 0;
    if (D.rT > D.waitN) {
      if (D.rep >= D.max) { const r = D.runs || []; D.f = r.reduce((a, x) => a + x, 0) / Math.max(1, r.length); D.score = Math.round(D.f * 100); D.title = 'BALL-HANDLING COURSE'; D.line = `${r.filter(x => x > 0).length} of ${r.length} runs finished  ·  score ${D.score}`; D.phase = 'end'; D.pt = 0; SFX.whistle(); }
      else cdRep(D);
    }
  }
}

function cdFinish() {
  const D = g.cd; g.cd = null; g.practice = null;
  const keys = drillKeys(D.d, D.v);
  goHub(4); DR = { who: D.who };
  practiceDone(D.title || D.d.name, D.line || '', D.f || 0, keys);
  PR.pc.d = DRILLS.indexOf(D.d); PR.pc.v = D.v; PR.pc.who = D.who;
}

/* ----- drawing: lines and cones on the floor, the racks, and a heads-up bar ----- */
function cdFloorBand(x1, y1, x2, y2, w, col) {
  const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy) || 1, nx = -dy / d * w / 2, ny = dx / d * w / 2;
  const pts = [[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]].map(([x, y]) => proj(x, y, 0.02));
  if (pts.some(q => !q)) return;
  ctx.fillStyle = col; ctx.beginPath(); pts.forEach((q, k) => (k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); ctx.fill();
}
function cdFloorRing(x, y, r, col, lw = 3) {
  ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); let ok = false;
  for (let k = 0; k <= 24; k++) { const a = k / 24 * Math.PI * 2, q = proj(x + Math.cos(a) * r, y + Math.sin(a) * r, 0.03); if (!q) continue; if (!ok) { ctx.moveTo(q[0], q[1]); ok = true; } else ctx.lineTo(q[0], q[1]); }
  ctx.stroke();
}
function cdCone(x, y, col) {
  const a = proj(x, y, 0), t = proj(x, y, 1.5); if (!a || !t) return;
  const w = a[2] * 0.5;
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(a[0], a[1], w * 1.2, w * 0.4, 0, 0, 7); ctx.fill();
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(a[0] - w, a[1]); ctx.lineTo(t[0], t[1]); ctx.lineTo(a[0] + w, a[1]); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(a[0] - w * 0.55, a[1] - (a[1] - t[1]) * 0.5, w * 1.1, Math.max(1, (a[1] - t[1]) * 0.12));
}
function cdRackBalls(s, k) { // the rack: what's left of the five, the money ball last
  const hx = HOOPS[0].x, hy = HOOPS[0].y, dx = s.x - hx, dy = s.y - hy, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
  const cx = s.x + ux * 3, cy = s.y + uy * 3, ox = -uy, oy = ux;
  const a = proj(cx - ox * 2, cy - oy * 2, 0), c = proj(cx + ox * 2, cy + oy * 2, 0); if (!a || !c) return;
  ctx.strokeStyle = '#3a3f4a'; ctx.lineWidth = Math.max(2, a[2] * 0.25); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.stroke();
  const n = s.balls > 5 ? 5 : s.balls, left = s.left;
  for (let j = 0; j < n; j++) {
    const idx = s.balls > 5 ? s.balls - 5 + j : j; if (idx < s.balls - left) continue;
    const f = n > 1 ? j / (n - 1) - 0.5 : 0, q = proj(cx + ox * f * 3.6, cy + oy * f * 3.6, 2.6); if (!q) continue;
    const r = Math.max(2.5, 0.42 * q[2]), money = s.money && idx === s.balls - 1;
    ballSprite(q[0], q[1], r, BALL_REST);
    if (money) { ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q[0], q[1], r + 2, 0, 7); ctx.stroke(); }
  }
}
function cdFloor() { // under the players
  const D = g.cd; if (!D) return;
  if (D.id === 'run') {
    D.legs.slice(0, 7).forEach((y, n) => { if (n % 2) return; const me = D.run[0], next = D.legs[me.leg], on = Math.abs(next - y) < 0.5 && me.done < 0, past = me.leg > n;
      cdFloorBand(-25, y, 25, y, on ? 1.3 : 0.7, on ? `rgba(255,210,58,${0.6 + Math.sin(g.time * 8) * 0.25})` : past ? 'rgba(61,220,132,.45)' : 'rgba(255,255,255,.28)'); });
    const me = D.run[0], back = me.leg % 2 === 1 && me.done < 0;
    cdFloorBand(-25, 2.6, 25, 2.6, back ? 1.3 : 0.7, back ? `rgba(255,210,58,${0.6 + Math.sin(g.time * 8) * 0.25})` : 'rgba(255,255,255,.28)');
  } else if (D.id === 'shoot' && D.st) {
    D.st.forEach((s, n) => { if (D.k === 'ft' && n) return; cdFloorRing(s.x, s.y, 1.6, n === D.si || D.k === 'ft' ? '#ffd23a' : n < D.si ? 'rgba(61,220,132,.7)' : 'rgba(255,255,255,.5)', 3); });
  } else if (D.id === 'shoot') {
    CD_LANES.forEach(([x, y], n) => cdFloorRing(x, y, 1.4, n === D.rep % 3 ? '#ffd23a' : 'rgba(255,255,255,.4)', 3));
  } else if (D.id === 'pass' && D.open && D.rp === 'go') {
    const o = D.open; cdFloorRing(o.x, o.y, 2.2 + Math.sin(g.time * 10) * 0.3, '#52f23a', 4);
  } else if (D.id === 'handle' && D.gates) {
    D.gates.forEach((gt, n) => { if (n === D.gi && D.rp === 'go') cdFloorBand(gt.x - 2.8, gt.y, gt.x + 2.8, gt.y, 0.6, 'rgba(255,210,58,.7)'); });
  } else if (D.id === 'def' && D.k === 'steal' && D.foe && D.sw && D.rp === 'go') {
    const W0 = D.sw, s = D.foe, t = D.rT;
    if (t >= W0.at - W0.warn && t < W0.at) cdFloorRing(s.x, s.y, 1.8 + 4 * (W0.at - t) / W0.warn, '#ffd23a', 3);
    else if (t >= W0.at && t < W0.at + W0.win) cdFloorRing(s.x, s.y, 2 + Math.sin(g.time * 30) * 0.2, '#52f23a', 5);
  } else if (D.id === 'def' && D.k === 'perim' && D.foe) {
    cdFloorRing(HOOPS[1].x, HOOPS[1].y, 7.5, 'rgba(255,90,74,.45)', 2);
  }
}
function cdItems(items) { // standing things, sorted in with the players
  const D = g.cd; if (!D) return;
  for (const s of D.spent) items.push({ d: view(s.x, s.y, 0)[2], f: () => { const k = g.ball; g.ball = s; drawBall(); g.ball = k; } });
  if (D.id === 'shoot' && D.st) D.st.forEach((s, n) => { if (D.k === 'ft' && n !== D.si) return; items.push({ d: view(s.x, s.y, 0)[2] + 2, f: () => cdRackBalls(s, n) }); });
  if (D.id === 'handle' && D.gates) D.gates.forEach(gt => { for (const sd of [-1, 1]) { const x = gt.x + sd * 3; items.push({ d: view(x, gt.y, 0)[2], f: () => cdCone(x, gt.y, gt.ok === false ? '#ff5a4a' : gt.ok ? '#3ddc84' : '#ff7a1a') }); } });
  if (D.id === 'run') for (const y of [19, 47, 75, 91.4]) for (const x of [-25.5, 25.5]) items.push({ d: view(x, y, 0)[2], f: () => cdCone(x, y, '#ff7a1a') });
}
function drawCourtDrillHud() {
  const D = g.cd; if (!D) return;
  const pd0 = D.ps[0].d, name = D.d.vars ? D.d.vars[D.v][1] : D.d.name;
  // labels on the court
  if (D.id === 'pass' && D.open && D.rp === 'go') label(D.open, 'OPEN', '#52f23a', '#111');
  if (D.id === 'def' && D.k === 'steal' && D.sw && D.rp === 'go' && D.rT >= D.sw.at && D.rT < D.sw.at + D.sw.win) label(D.foe, 'NOW!', '#52f23a', '#111');
  if (D.id === 'run') for (const r of D.run) if (r.pacer) label(r.p, 'PACER', 'rgba(255,255,255,.85)', '#111');
  // top bar
  const tb = ctx.createLinearGradient(0, 0, 0, 58); tb.addColorStop(0, 'rgba(30,8,0,.9)'); tb.addColorStop(1, 'rgba(30,8,0,0)');
  ctx.fillStyle = tb; ctx.fillRect(0, 0, W, 58);
  hubTile('❚❚', 10, 8, 50, 30, false, tapKey('Escape'), 13);
  heavy(`PRACTICE  ·  ${name}`, 72, 23, 17, ['#ffffff', '#ffe27a', '#ff9d1a'], { align: 'left', edgeW: 3, shadow: false });
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 11px Arial';
  ctx.fillText(D.who < 0 ? 'WHOLE TEAM' : fullName(season.roster[D.who]).toUpperCase(), 74, 44);
  // the count, and the clock
  let right = '';
  if (D.id === 'run') { const me = D.run[0]; right = `LINE ${Math.min(me.leg + 1, 8)} / 8`; }
  else if (D.id === 'shoot' && D.st) right = `${D.score} PTS`;
  else if (D.id === 'handle') right = `RUN ${Math.min(D.rep + 1, D.max)} / ${D.max}`;
  else right = `${Number.isInteger(D.score) ? D.score : D.score.toFixed(1)}  ·  ${Math.min(D.rep + 1, D.max)} / ${D.max}`;
  heavy(right, W - 16, 23, 20, ['#ffffff', '#fff3c4'], { align: 'right', edgeW: 3, shadow: false });
  const clock = D.id === 'run' ? (D.phase === 'go' ? D.t - D.t0 : 0) : D.T != null ? (D.phase === 'count' ? D.T : D.left ?? D.T) : null;
  if (clock != null) {
    const low = D.id !== 'run' && clock < 10;
    panel(W / 2 - 56, 6, 112, 40, null);
    heavy(clock.toFixed(1), W / 2, 27, 24, low ? ['#ffffff', '#ff5a4a'] : ['#ffffff', '#ffd23a'], { edgeW: 4, shadow: false });
  }
  // what to do
  const how = {
    run: 'Run to the gold line, then back to the start line · hold turbo, but watch his legs',
    three: 'Hold SHOOT, let go at the top · last ball of each rack is the money ball (2)',
    mid: 'Hold SHOOT, let go at the top · last ball of each rack is the money ball (2)',
    inside: 'Hook shots off the block · hold SHOOT, let go at the top',
    ft: 'Free throws: hold SHOOT, let go at the top',
    layup: 'Drive it in and press SHOOT inside the paint · let go on the meter',
    dunk: 'Drive it in and throw it down · dunks count 1, layups ½',
    perim: 'Stay in front of him for 6 seconds · STEAL pokes at it, SHOOT jumps',
    block: 'Close out and jump (SHOOT) as he goes up · block 2, contested miss 1',
    steal: 'Get close · when the yellow ring closes and turns GREEN, press STEAL',
    pass: 'Hit the man in the GREEN ring before it closes · aim with the stick, PASS',
    handle: 'Through the cones in order, beat the defender (DRIBBLE moves), then finish',
  }[D.id === 'run' || D.id === 'pass' || D.id === 'handle' ? D.id : D.k];
  ctx.textAlign = 'center'; ctx.font = 'bold 12px Arial'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.fillStyle = '#ffe27a';
  ctx.strokeText(how, W / 2, 62); ctx.fillText(how, W / 2, 62);
  // the passing window closing
  if (D.id === 'pass' && D.rp === 'go' && !D.thrown) {
    const f = clamp(1 - D.rT / D.win, 0, 1);
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.roundRect(W / 2 - 120, 74, 240, 10, 5); ctx.fill();
    ctx.fillStyle = f > 0.4 ? '#52f23a' : '#ffb02e'; ctx.beginPath(); ctx.roundRect(W / 2 - 120, 74, 240 * f, 10, 5); ctx.fill();
  }
  // the turbo bar for running
  const c = g.ctrl;
  if (c && (D.id === 'run' || D.id === 'handle' || D.id === 'shoot' || D.id === 'def')) {
    const tbv = c.tb ?? 1;
    ctx.fillStyle = 'rgba(8,10,16,.7)'; ctx.beginPath(); ctx.roundRect(16, H - 28, 150, 14, 7); ctx.fill();
    ctx.fillStyle = c.tbOut ? '#ff5a4a' : tbv < 0.3 ? '#ffb02e' : '#38d6ff'; ctx.beginPath(); ctx.roundRect(18, H - 26, Math.max(0, 146 * tbv), 10, 5); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'left'; ctx.fillText(`TURBO  ·  ${lastName(c.d.name).toUpperCase()}  STA ${c.d.stamina}`, 174, H - 21);
  }
  // the count-in, messages, and the end
  if (D.phase === 'count') {
    const n = 3 - Math.floor(D.pt / 0.8);
    heavy(n > 0 ? String(n) : 'GO!', W / 2, H / 2 - 40, 64, ['#ffffff', '#ffd23a', '#ff9d1a'], { edgeW: 6 });
  } else if (D.phase === 'end') {
    ctx.fillStyle = 'rgba(10,4,0,.45)'; ctx.fillRect(0, H / 2 - 80, W, 120);
    heavy(D.title || 'DONE', W / 2, H / 2 - 44, 34, ['#ffffff', '#ffe27a', '#ff9d1a'], { edgeW: 5 });
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 15px Arial'; ctx.fillText(D.line || '', W / 2, H / 2 - 4);
    ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; ctx.fillText('Enter / tap — see the results', W / 2, H / 2 + 24);
    tapZone(0, 60, W, H - 60, tapKey('Enter'));
  } else if (D.msg && D.msgT > 0) heavy(D.msg[0], W / 2, H / 2 - 60, 30, D.msg[1] ? ['#ffffff', '#52f23a'] : ['#ffffff', '#ff5a4a'], { edgeW: 4 });
  ctx.textBaseline = 'alphabetic';
  void pd0;
}

/* ----- the scrimmage: your five against a practice squad, one half, an empty arena ----- */
function practiceSquad() {
  const S = season, used = new Set([...C.teams.flatMap(t => t.players.map(p => p.name)), ...(S.fa || []).map(f => f.pd.name)]);
  const lvl = S.roster.reduce((a, pd, i) => a + RATINGS.ovr(pd, i), 0) / 5;
  const players = [0, 1, 2, 3, 4].map(i => { const pd = makeProspect(i, clamp(lvl + rand(-0.9, 0.3), 4.5, 9), used); pd.pos = i; pd.num = 10 + i * 11; if (window.HAIR) HAIR.assign([{ players: [pd] }]); return pd; });
  return { city: '', name: 'Practice Squad', abbr: 'PRC', primary: '#5a6272', secondary: '#c9d1d9', players };
}
function startScrimmage(who) {
  const S = season, sq = practiceSquad();
  Object.assign(menu, { home: S.me, homeJ: S.myJ, away: S.me, awayJ: S.myJ, court: -1, host: S.me, mins: 0, diff: S.diff });
  newGame();
  g.practice = { who, sq };
  g.teams[1] = sq; g.colors[1] = { jersey: '#f2f2f2', trim: '#ff7a1a', src: null }; // the scout team in practice pinnies
  for (const p of g.players) if (p.team === 1) { p.d = sq.players[p.i]; p.hgt = HEIGHT[p.i] * (BUILDS[p.d.build] || BUILDS.muscular).height; }
  if (who >= 0) g.practice.lock = team(0)[who];
  setBanner(who >= 0 ? `SCRIMMAGE  ·  YOU ARE ${lastName(S.roster[who].name).toUpperCase()}` : 'SCRIMMAGE  ·  ONE HALF', 2.2);
}
// what he did best decides what he works on (and a bit more for a good grade)
function scrimWork(p, single) {
  const s = p.st, cats = [
    ['shoot', (s.pts || 0) * 0.5, s.tpm ? ['three', 'mid'] : ['mid', 'layup', 'dunk', 'inside']],
    ['reb', (s.reb || 0) * 1, s.oreb ? ['reb', 'oreb'] : ['reb']],
    ['ast', (s.ast || 0) * 1.3, ['pass', 'iq']],
    ['stl', (s.stl || 0) * 2, ['steal', 'perim']],
    ['blk', (s.blk || 0) * 2, ['block']],
  ].sort((a, b) => b[1] - a[1]);
  const best = cats[0][1] > 0 ? cats[0] : ['', 0, ['iq', 'stamina', 'speed']];
  const keys = best[2], k = keys[Math.floor(Math.random() * keys.length)];
  const gi = GRADE_ORDER.indexOf(letterGrade(p)), amt = Math.round((30 + Math.max(0, gi) * 6) * (single ? 1.6 : 1));
  return [p.i, k, amt];
}
function scrimmageDone() {
  const S = season, P = g.practice, me = team(0), single = P.who >= 0;
  const list = (single ? [P.lock] : me).map(p => scrimWork(p, single));
  const gains = giveWork(list), sc = `${g.score[0]}-${g.score[1]}`;
  const best = single ? P.lock : me.slice().sort((a, b) => GRADE_ORDER.indexOf(letterGrade(b)) - GRADE_ORDER.indexOf(letterGrade(a)))[0];
  const grade = letterGrade(best);
  g.practice = null;
  goHub(4); PR.pc = { who: P.who, d: DRILLS.length - 1, v: 0, row: 1, at: PR.sT };
  PR.pc.res = { title: g.score[0] >= g.score[1] ? 'SCRIMMAGE WON' : 'SCRIMMAGE LOST', line: `${teamName(C.teams[S.me])} ${g.score[0]}, Practice Squad ${g.score[1]}  ·  ${single ? `${lastName(P.lock.d.name)}'s grade` : 'top grade'}`, grade, gains, at: PR.sT };
  if (gains.some(x => x[3])) SFX.cheer();
}
function trainUp() { // spend points on the chosen player's chosen rating
  const S = season, pd = S.roster[PR.tpk], k = RATINGS.KEYS[PR.trk], c = trainCost(pd[k]);
  if (pd[k] >= 10) { PR.tmsg = ['Already maxed out', PR.sT]; SFX.menu(); }
  else if (S.tp < c) { PR.tmsg = [`Not enough points: that costs ${c}`, PR.sT]; SFX.menu(); }
  else { pd[k]++; S.tp -= c; PR.tmsg = [`${lastName(pd.name).toUpperCase()}  ${RATINGS.LABEL[k]} → ${pd[k]}`, PR.sT, true]; PR.tUp = [PR.tpk, PR.trk, PR.sT]; RANKS = null; SFX.swish(); seasonSave(); }
}
function drawTraining() {
  const S = season, me = C.teams[S.me], col = kit(me, S.myJ), pd = S.roster[PR.tpk], k = RATINGS.KEYS[PR.trk], t = performance.now() / 1000;
  const since = cardIntro('train' + S.me), upP = PR.tUp && PR.sT >= PR.tUp[2] && PR.sT - PR.tUp[2] < 0.8 ? PR.tUp[0] : -1;
  // the strip of cards; the chosen one is drawn last so it sits in front
  const W0 = 178, H0 = 226, step = 183, x0 = 22, y0 = 84;
  const pos = i => {
    const intro = clamp((since - 0.07 * i) / 0.38, 0, 1), e = 1 - Math.pow(1 - intro, 3);
    return [x0 + i * step + (1 - e) * 90, y0, e];
  };
  const order = [0, 1, 2, 3, 4].filter(i => i !== PR.tpk).concat(PR.tpk);
  for (const i of order) {
    const [x, y, e] = pos(i); if (e <= 0) continue;
    const sel = i === PR.tpk, pop = sel ? 1 - Math.pow(1 - clamp((PR.sT - (PR.tpkAt || 0)) * 6, 0, 1), 3) : 0, kk = 1 + pop * 0.07;
    ctx.save(); ctx.globalAlpha = e; ctx.translate(x + W0 / 2, y + H0 / 2 - pop * 8); ctx.scale(kk, kk); ctx.translate(-W0 / 2, -H0 / 2);
    stripCard(S.roster[i], i, me, col, 0, 0, W0, H0, sel, t, i === upP);
    ctx.restore();
  }
  for (let i = 0; i < 5; i++) { const [x, y] = pos(i); tapZone(x + 4, y, step - 4, H0, () => { if (PR.tpk !== i) { PR.tpk = i; PR.tpkAt = PR.sT; SFX.menu(); } }); }
  // the chosen player's ratings, three columns of six
  panel(20, 322, 620, 194, null);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd23a'; ctx.font = 'italic 900 13px "Arial Black", Arial'; ctx.fillText(`TRAIN ${lastName(pd.name).toUpperCase()}`, 32, 341);
  ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText(`${POS[PR.tpk]}  ·  ${SPECIALTY[topSkill(pd)]}`, 200, 341);
  const up = PR.tUp && PR.sT >= PR.tUp[2] && PR.sT - PR.tUp[2] < 0.8 && PR.tUp[0] === PR.tpk ? PR.tUp[1] : -1;
  RATINGS.KEYS.forEach((key, n) => {
    const c = Math.floor(n / 6), row = n % 6, x = 28 + c * 204, y = 352 + row * 26, sel = n === PR.trk, v = pd[key];
    ctx.fillStyle = sel ? 'rgba(255,157,26,.3)' : 'rgba(255,255,255,.04)'; ctx.beginPath(); ctx.roundRect(x, y, 196, 23, 5); ctx.fill();
    if (sel) { ctx.strokeStyle = '#ffd866'; ctx.lineWidth = 1.5; ctx.stroke(); }
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = sel ? '#fff' : '#c9d1d9'; ctx.font = 'bold 11px Arial'; ctx.fillText(RATINGS.LABEL[key], x + 7, y + 12);
    for (let d = 0; d < 10; d++) { ctx.fillStyle = d < v ? rateCol(v) : 'rgba(255,255,255,.12)'; ctx.fillRect(x + 62 + d * 6.4, y + 9, 5, 6); }
    const pop = n === up ? 1 + (1 - (PR.sT - PR.tUp[2]) / 0.8) * 0.6 : 1;
    ctx.save(); ctx.translate(x + 146, y + 12); ctx.scale(pop, pop); ctx.textAlign = 'center'; ctx.fillStyle = rateCol(v); ctx.font = 'bold 14px Consolas, monospace'; ctx.fillText(String(v), 0, 1); ctx.restore();
    // the + button: green when you can afford it
    const cst = trainCost(v), can = v < 10 && S.tp >= cst, bx = x + 166, by = y + 2;
    ctx.fillStyle = v >= 10 ? 'rgba(255,255,255,.08)' : can ? '#1f9a52' : 'rgba(255,255,255,.14)';
    ctx.beginPath(); ctx.roundRect(bx, by, 26, 19, 5); ctx.fill();
    if (can) { ctx.strokeStyle = '#7dffb0'; ctx.lineWidth = 1.2; ctx.stroke(); }
    ctx.textAlign = 'center'; ctx.fillStyle = v >= 10 ? '#6a7482' : can ? '#fff' : '#9aa4b2'; ctx.font = 'bold 16px Arial'; ctx.fillText(v >= 10 ? '✓' : '+', bx + 13, by + 10);
    ctx.textBaseline = 'alphabetic';
    tapZone(x, y - 1, 160, 25, () => { if (PR.trk !== n) { PR.trk = n; SFX.menu(); } });
    tapZone(bx - 4, y - 2, 34, 27, () => { PR.trk = n; trainUp(); });
  });
  // points, the price of the next step, and what just happened
  panel(652, 322, 288, 194, null);
  ctx.textAlign = 'center'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 11px Arial'; ctx.fillText('TRAINING POINTS', 796, 342);
  heavy(`${S.tp}`, 796, 374, 40, ['#fff4a0', '#3ddc84', '#1a8a4a'], { edgeW: 5 });
  const v = pd[k], cost = trainCost(v);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 14px Arial'; ctx.fillText(`${RATINGS.LABEL[k]}  ${v}${v < 10 ? '  →  ' + (v + 1) : ''}`, 796, 412);
  ctx.fillStyle = v >= 10 ? '#6a7482' : S.tp >= cost ? '#3ddc84' : '#ff5a4a'; ctx.font = 'bold 13px Arial';
  ctx.fillText(v >= 10 ? 'MAXED OUT' : `Costs ${cost} point${cost > 1 ? 's' : ''}${S.tp >= cost ? '' : ' — not enough'}`, 796, 432);
  { const left = practicesLeft();
    menuButton(664, 442, 264, 40, true, PR.sT);
    heavy('PRACTICE', 900, 456, 17, ['#ff8a00', '#d84a00'], { align: 'right', edgeW: 4, shadow: false, edge: '#ffffff' });
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = left ? '#1a5a2a' : '#7a1a10'; ctx.font = 'bold 10px Arial'; ctx.fillText(`${left} OF ${PRACTICE_PER_GAME} LEFT TILL NEXT GAME`, 900, 473);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
    tapZone(664, 442, 264, 40, openPractice); }
  const m = PR.tmsg && PR.sT >= PR.tmsg[1] && PR.sT - PR.tmsg[1] < 1.8 ? PR.tmsg : null;
  if (m) { ctx.fillStyle = m[2] ? '#3ddc84' : '#ff6a5a'; ctx.font = 'bold 13px Arial'; ctx.fillText(m[0], 796, 498); }
  hubFooter(`tap + to train   ·   ←→ player   ↑↓ rating   Enter — train ${RATINGS.LABEL[k]}   ·   P — practice`);
}
function awardCard(a, x, y, w, h, onTap) {
  const S = season, t = teamOfKey(a.key), i = Number(a.key.split(':')[1]), pd = pdOf(a.key), pw = Math.round(h * 0.95);
  panel(x, y, w, h, null);
  ctx.save(); ctx.beginPath(); ctx.roundRect(x + 8, y + 6, pw, h - 12, 6); ctx.clip();
  portrait(pd, kit(C.teams[t], t === S.me ? S.myJ : 0), x + 8, y + 6, pw, h - 12, { t: performance.now() / 1000 });
  ctx.restore();
  const tx = x + pw + 18, tw = w - pw - 28;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffd23a'; ctx.font = 'italic 900 13px "Arial Black", Arial'; fitText(a.title, tx, y + 20, tw);
  ctx.fillStyle = t === S.me ? '#ffd866' : '#fff'; ctx.font = 'bold 19px Arial'; fitText(fullName(pd).toUpperCase(), tx, y + h * 0.42, tw);
  ctx.fillStyle = '#b4bdc9'; ctx.font = '13px Arial'; fitText(`${POS[i]}  ·  ${teamName(C.teams[t])}`, tx, y + h * 0.63, tw);
  ctx.fillStyle = '#e6e9ee'; ctx.font = 'bold 12px Arial'; fitText(a.line || '', tx, y + h - 14, tw);
  if (onTap) tapZone(x, y, w, h, onTap);
}
function drawAwardsTab() { // the winners: tap any of them for his profile (←→ walks the list)
  const S = season;
  if (!S.awards || PR.awRace) { drawAwardRaces(!!S.awards); return; }
  const solo = S.awards.filter(a => a.key);
  if (S.po && S.po.fmvp) solo.push({ title: 'FINALS MVP', key: S.po.fmvp, line: `${teamName(C.teams[S.po.champ])} — champions` });
  const all = S.awards.find(a => a.id === 'ALL');
  const list = [...solo.map(a => keyTI(a.key)), ...(all ? all.keys.map(keyTI) : [])];
  const go = (t, i) => () => openProfile(t, i, list, 'the award winners');
  const rows = Math.ceil(solo.length / 3), ch = rows > 2 ? 98 : 120, cw = 302;
  solo.forEach((a, n) => { const [t, i] = keyTI(a.key); awardCard(a, 20 + (n % 3) * (cw + 7), 74 + Math.floor(n / 3) * (ch + 6), cw, ch, go(t, i)); });
  if (all) {
    const y = 74 + rows * (ch + 6), h = Math.min(H - 48 - y, 140); panel(20, y, 920, h, 'ALL-LEAGUE FIRST TEAM');
    const ps = Math.min(64, h - 40);
    all.keys.forEach((key, n) => { const [t, i] = keyTI(key), pd = pdOf(key), x = 32 + n * 182, yy = y + 28;
      ctx.save(); ctx.beginPath(); ctx.roundRect(x, yy, ps, ps, 6); ctx.clip(); portrait(pd, kit(C.teams[t], t === S.me ? S.myJ : 0), x, yy, ps, ps); ctx.restore();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = t === S.me ? '#ffd866' : '#fff'; ctx.font = 'bold 14px Arial'; fitText(lastName(pd.name).toUpperCase(), x + ps + 8, yy + 12, 176 - ps - 12);
      ctx.fillStyle = '#b4bdc9'; ctx.font = '12px Arial'; fitText(C.teams[t].name, x + ps + 8, yy + 31, 176 - ps - 12);
      ctx.fillStyle = '#e6e9ee'; ctx.font = 'bold 11px Arial'; fitText(`${fmt1(avgOf(S.ps[key], 'pts'))} PTS ${fmt1(avgOf(S.ps[key], 'reb'))} R`, x + ps + 8, yy + 50, 176 - ps - 12);
      tapZone(x - 6, yy - 4, 180, ps + 8, go(t, i)); });
  }
  ctx.textBaseline = 'alphabetic';
  hubFooter('Tap a player for his profile  ·  Enter — see the final award races');
}
function drawPlayoffsTab() {
  const S = season;
  if (!S.po) {
    const st = standings();
    panel(20, 76, 920, 440, 'IF THE SEASON ENDED TODAY');
    PO_PAIRS.forEach(([x, y], n) => {
      const a = st[x], b = st[y], row = 110 + n * 48;
      ctx.textAlign = 'left'; ctx.font = 'bold 14px Arial';
      ctx.fillStyle = a === S.me ? '#ffd866' : '#fff'; ctx.fillText(`(${x + 1}) ${teamName(C.teams[a])}`, 280, row);
      ctx.fillStyle = '#9aa4b2'; ctx.fillText('vs', 500, row);
      ctx.fillStyle = b === S.me ? '#ffd866' : '#fff'; ctx.fillText(`(${y + 1}) ${teamName(C.teams[b])}`, 580, row);
      badge(C.teams[a], 250, row, 30, false); badge(C.teams[b], 552, row, 30, false);
    });
    hubFooter('Top 16 by record  ·  best of 3  ·  better seed hosts games 1 and 3');
    return;
  }
  const P = S.po, colX = [20, 262, 504, 746], cw = 194;
  PO_ROUNDS.forEach((n, r) => { ctx.textAlign = 'center'; ctx.fillStyle = r === P.round && S.phase === 'playoffs' ? '#ffd23a' : '#9aa4b2'; ctx.font = 'italic 900 12px "Arial Black", Arial'; ctx.fillText(n, colX[r] + cw / 2, 82); });
  for (let r = 0; r < 4; r++) {
    const R = P.rounds[r] || [], cnt = 8 >> r, gap = 432 / cnt;
    for (let k = 0; k < cnt; k++) {
      const s = R[k], y = 96 + gap * k + gap / 2 - 22;
      ctx.fillStyle = 'rgba(6,8,12,.8)'; ctx.beginPath(); ctx.roundRect(colX[r], y, cw, 44, 6); ctx.fill();
      ctx.strokeStyle = s && (s.a === S.me || s.b === S.me) ? '#ffd866' : 'rgba(255,255,255,.18)'; ctx.lineWidth = 1.5; ctx.stroke();
      if (r < 3) { ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.moveTo(colX[r] + cw, y + 22); ctx.lineTo(colX[r] + cw + 24, y + 22); ctx.stroke(); }
      if (!s) continue;
      [[s.a, s.wa, s.wb], [s.b, s.wb, s.wa]].forEach(([t, w, l], j) => {
        const yy = y + 12 + j * 20, done = s.wa >= 2 || s.wb >= 2, out = done && w < 2;
        ctx.globalAlpha = out ? 0.45 : 1;
        badge(C.teams[t], colX[r] + 14, yy, 16, false);
        ctx.textAlign = 'left'; ctx.fillStyle = t === S.me ? '#ffd866' : '#fff'; ctx.font = 'bold 11px Arial'; ctx.fillText(`(${seedOf(t)}) ${C.teams[t].name.toUpperCase()}`.slice(0, 22), colX[r] + 26, yy);
        ctx.textAlign = 'right'; ctx.fillStyle = w >= 2 ? '#3ddc84' : '#e6e9ee'; ctx.font = 'bold 13px Consolas, monospace'; ctx.fillText(String(w), colX[r] + cw - 8, yy);
        ctx.globalAlpha = 1; void l;
      });
    }
  }
  if (P.champ != null) { ctx.textAlign = 'center'; heavy('CHAMPIONS: ' + teamName(C.teams[P.champ]).toUpperCase(), W / 2, 510, 18, FIRE, { edgeW: 3, maxW: 900 }); }
  hubFooter('Best of 3  ·  better seed hosts games 1 and 3');
}
// awards night: one award at a time
function updateAwards(dt) {
  PR.awT += dt; const n = season.awards.length;
  if (PR.awT > 0.4 && (confirmKey() || backKey() || PR.awTap)) { PR.awTap = false; PR.aw++; PR.awT = 0; SFX.swish(); if (PR.aw >= n) { goHub(5); seasonNews(); } }
}
function drawAwards() {
  const S = season, a = S.awards[Math.min(PR.aw, S.awards.length - 1)], t0 = PR.awT;
  arenaBackdrop(performance.now() / 1000);
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 0, W, H);
  heavy('AWARDS NIGHT', W / 2, 40, 40, FIRE, { edgeW: 5 });
  const k = 1 - Math.pow(1 - clamp(t0 / 0.5, 0, 1), 3);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  heavy(a.title, W / 2, 96, 26, ['#ffffff', '#ffe27a', '#ff9d1a'], { edgeW: 4, maxW: 800 });
  if (a.key) {
    const t = teamOfKey(a.key), i = Number(a.key.split(':')[1]), pd = pdOf(a.key);
    ctx.save(); ctx.translate(W / 2, 250); ctx.scale(k, k); portrait(pd, kit(C.teams[t], t === S.me ? S.myJ : 0), -110, -110, 220, 190); nameBar(fullName(pd), -110, 80, 220, 24); ctx.restore();
    drawTrophy(160, 270, 130 * k); drawTrophy(W - 160, 270, 130 * k);
    ctx.fillStyle = '#c9d1d9'; ctx.font = 'bold 16px Arial'; ctx.fillText(`${POS[i]}  ·  ${teamName(C.teams[t])}`, W / 2, 380);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 18px Arial'; ctx.fillText(a.line, W / 2, 410);
    if (t === S.me) heavy('YOUR PLAYER!', W / 2, 446, 22, ['#ff8a7a', '#d02a20'], { edgeW: 3 });
  } else {
    a.keys.forEach((key, n) => {
      const t = teamOfKey(key), pd = pdOf(key), x = 120 + n * 180;
      portrait(pd, kit(C.teams[t], t === S.me ? S.myJ : 0), x - 75, 140, 150, 140); nameBar(fullName(pd), x - 75, 280, 150, 18);
      ctx.fillStyle = t === S.me ? '#ffd866' : '#c9d1d9'; ctx.font = 'bold 12px Arial'; ctx.fillText(C.teams[t].name, x, 316);
      ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; ctx.fillText(lineOf(S.ps[key]).replace(/ {2}· {2}/g, ' '), x, 336);
    });
  }
  ctx.fillStyle = '#9aa4b2'; ctx.font = '12px Arial'; ctx.fillText(`${PR.aw + 1} of ${S.awards.length}`, W / 2, H - 46);
  tapZone(0, 0, W, H, () => { PR.awTap = true; }); // tap anywhere for the next award
  if (Math.floor(performance.now() / 450) % 2) { ctx.fillStyle = '#ffd866'; ctx.font = 'bold 15px Arial'; ctx.fillText('TAP OR ENTER — NEXT', W / 2, H - 22); }
  ctx.textBaseline = 'alphabetic';
}
function updateSeasonChamp(dt) { PR.ct += dt; if (PR.ct > 1 && (confirmKey() || backKey())) { SFX.menu(); goHub(6); } }
function drawSeasonChamp() {
  const S = season, P = S.po, ci = P.champ, ch = C.teams[ci], mine = ci === S.me, t = PR.ct || 0, now = performance.now() / 1000;
  const col = kit(ch, mine ? S.myJ : 0), five = ch.players;
  tapZone(0, 0, W, H, tapKey('Enter'));
  const mi = P.fmvp && teamOfKey(P.fmvp) === ci ? Number(P.fmvp.split(':')[1]) : five.reduce((a, pd, i) => (RATINGS.ovr(pd, i) > RATINGS.ovr(five[a], a) ? i : a), 0);
  arenaBackdrop(t);
  // spotlight on the middle, team-colored glow behind
  const sp = ctx.createRadialGradient(W / 2, 330, 20, W / 2, 330, 420); sp.addColorStop(0, hexMix(ch.primary, '#ffffff', 0.35) + 'aa'); sp.addColorStop(1, '#00000000');
  ctx.fillStyle = sp; ctx.fillRect(0, 0, W, H);
  rays(W / 2, 250, 20, 700, now * 0.15, 'rgba(255,240,180,.07)');
  // stage floor
  const fl = ctx.createLinearGradient(0, 440, 0, H); fl.addColorStop(0, 'rgba(0,0,0,0)'); fl.addColorStop(1, 'rgba(0,0,0,.6)'); ctx.fillStyle = fl; ctx.fillRect(0, 440, W, H - 440);
  // teammates: jumping, yelling, one hoisting a cup of his own... two rows around the MVP
  const mates = [0, 1, 2, 3, 4].filter(i => i !== mi);
  const spots = [[176, 452, 250, 'cheer'], [W - 176, 452, 250, 'cheer'], [318, 470, 262, 'roar'], [W - 318, 470, 262, 'twirl']];
  mates.forEach((i, n) => {
    const [x, fy, ah, pose] = spots[n], e = 1 - Math.pow(1 - clamp((t - 0.15 - n * 0.12) / 0.5, 0, 1), 3); if (e <= 0) return;
    const hop = Math.abs(Math.sin(now * 5.2 + n * 1.7)) * 26 * (pose === 'cheer' ? 1 : 0.55), side = x < W / 2 ? -1 : 1;
    ctx.save(); ctx.globalAlpha = e;
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(x, fy, 46 - hop * 0.6, 9, 0, 0, 7); ctx.fill();
    ctx.translate(x + side * (1 - e) * 120, 0); ctx.rotate(Math.sin(now * 2.6 + n) * 0.04);
    drawCardPlayer(five[i], i, col, 0, fy - hop + (1 - e) * 40, ah, pose);
    ctx.restore();
  });
  // the Finals MVP, front and center
  const em = 1 - Math.pow(1 - clamp((t - 0.55) / 0.6, 0, 1), 3);
  if (em > 0) {
    const x = W / 2, fy = 528, bob = Math.abs(Math.sin(now * 3)) * 6;
    const gl = ctx.createRadialGradient(x, 200, 10, x, 200, 190); gl.addColorStop(0, 'rgba(255,230,140,' + 0.55 * em + ')'); gl.addColorStop(1, 'rgba(255,230,140,0)'); ctx.fillStyle = gl; ctx.fillRect(x - 200, 0, 400, 420);
    ctx.save(); ctx.globalAlpha = em;
    ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.beginPath(); ctx.ellipse(x, fy - 4, 60, 11, 0, 0, 7); ctx.fill();
    drawCardPlayer(five[mi], mi, col, x, fy - bob + (1 - em) * 120, 410, 'fmvp');
    ctx.restore();
    for (let k = 0; k < 6; k++) { // sparkles off the cup
      const a = now * 1.7 + k * 1.05, r = 60 + 22 * Math.sin(now * 2 + k), sx = x + 20 + Math.cos(a) * r * 0.7, sy = 168 + Math.sin(a) * r * 0.5, z = (Math.sin(now * 6 + k * 2) + 1) * 0.5;
      ctx.fillStyle = 'rgba(255,250,210,' + (0.4 + 0.6 * z) * em + ')'; starShape(sx, sy, 3 + z * 5); ctx.fill();
    }
  }
  // confetti over everything
  const cols = [ch.primary, ch.secondary, '#ffd23a', '#ffffff'];
  for (let i = 0; i < 150; i++) {
    const x = ((i * 97.3 + Math.sin(t * 1.3 + i) * 30 + t * 18 * (i % 3 - 1)) % W + W) % W, y = ((i * 53.7 + t * (70 + (i % 5) * 22)) % (H + 20)) - 10;
    ctx.save(); ctx.translate(x, y); ctx.rotate(t * 3 + i); ctx.fillStyle = cols[i % 4]; ctx.fillRect(-4, -2, 8, 4); ctx.restore();
  }
  // the words
  const k = 1 - Math.pow(1 - clamp(t / 0.5, 0, 1), 3);
  ctx.save(); ctx.translate(W / 2, 44); ctx.scale(0.6 + 0.4 * k, 0.6 + 0.4 * k); heavy(mine ? 'CHAMPIONS!' : 'LEAGUE CHAMPIONS', 0, 0, 50, FIRE, { edgeW: 7, maxW: W - 360 }); ctx.restore();
  badge(ch, 70, 58, 86 * k); badge(ch, W - 70, 58, 86 * k);
  heavy(teamName(ch).toUpperCase(), W / 2, 88, 26, fireOf(ch.primary === '#ffffff' ? ch.secondary : ch.primary), { edgeW: 5, maxW: 560 });
  const f = P.rounds[3][0], opp = f.a === ci ? f.b : f.a;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial';
  ctx.fillText('Beat the ' + teamName(C.teams[opp]) + ' ' + Math.max(f.wa, f.wb) + '-' + Math.min(f.wa, f.wb) + ' in the Finals  ·  ' + recStr(ci) + '  ·  seed #' + seedOf(ci), W / 2, 112);
  if (!mine) { ctx.fillStyle = '#c9d1d9'; ctx.font = '12px Arial'; ctx.fillText(S.seeds.includes(S.me) ? 'Your team went out in the playoffs.' : 'Your team missed the playoffs.', W / 2, 130); }
  // Finals MVP plate
  if (em > 0) {
    const pd = five[mi], py = 478; ctx.save(); ctx.globalAlpha = em;
    ctx.fillStyle = 'rgba(20,8,0,.88)'; ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2; skewPath(W / 2 - 170, py, 340, 46, 12); ctx.fill(); ctx.stroke();
    heavy('FINALS MVP', W / 2, py + 14, 13, ['#fff3a0', '#ffd23a'], { edgeW: 3, shadow: false });
    heavy(fullName(pd).toUpperCase(), W / 2, py + 32, 19, ['#ffffff', '#ffe27a'], { edgeW: 4, shadow: false, maxW: 300 });
    ctx.restore();
  }
  if (t > 1.2 && Math.floor(performance.now() / 450) % 2) { ctx.fillStyle = '#ffd866'; ctx.font = 'bold 14px Arial'; ctx.textAlign = 'center'; ctx.fillText('ENTER — BACK TO THE SEASON', W / 2, H - 12); }
  ctx.textBaseline = 'alphabetic';
}
// SEASON on the main menu: three save slots. Pick one to continue it, start a new season in it, or delete it.
function openSlots() { PR.ask = true; PR.slots = [...Array(SEASON_SLOTS).keys()].map(slotInfo); PR.askI = SEASON_SLOT; PR.askA = 0; PR.slotQ = null; MAIN_SAVE = undefined; }
const slotActs = i => (PR.slots[i] ? ['CONTINUE', 'NEW SEASON', 'DELETE'] : ['NEW SEASON']);
function slotDo(i, act) { // act: 'CONTINUE' | 'NEW SEASON' | 'DELETE'; the last two ask first when there's a save to lose
  const full = !!PR.slots[i];
  if (act === 'CONTINUE') { PR.ask = false; SFX.swish(); useSlot(i); if (!loadSeason()) { PR.ask = true; PR.slots[i] = null; } return; }
  if (full && !(PR.slotQ && PR.slotQ.i === i && PR.slotQ.act === act)) { PR.slotQ = { i, act, yes: false }; SFX.menu(); return; }
  PR.slotQ = null;
  if (act === 'DELETE') { try { localStorage.removeItem(slotKey(i)); } catch (e) { /* ignore */ } PR.slots[i] = null; PR.askA = 0; MAIN_SAVE = undefined; SFX.menu(); return; }
  PR.ask = false; SFX.swish(); useSlot(i); PR.tour = true; PR.season = true; goSelect(); // the new season saves into this slot after the draft
}
function updateSeasonAsk() {
  const ud = (hit('down') ? 1 : 0) - (hit('up') ? 1 : 0), lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  if (PR.slotQ) { // are you sure?
    if (lr) { PR.slotQ.yes = !PR.slotQ.yes; SFX.menu(); }
    if (backKey()) { PR.slotQ = null; SFX.menu(); return; }
    if (confirmKey()) { const q = PR.slotQ; if (q.yes) slotDo(q.i, q.act); else { PR.slotQ = null; SFX.menu(); } }
    return;
  }
  if (lr) { PR.askI = (PR.askI + lr + SEASON_SLOTS) % SEASON_SLOTS; PR.askA = 0; SFX.menu(); }
  if (ud) { const n = slotActs(PR.askI).length; PR.askA = (PR.askA + ud + n) % n; SFX.menu(); }
  if (backKey()) { PR.ask = false; SFX.menu(); return; }
  if (confirmKey()) slotDo(PR.askI, slotActs(PR.askI)[PR.askA]);
}
function drawSeasonAsk() {
  const t = PR.mainT || 0;
  ctx.fillStyle = 'rgba(20,6,0,.86)'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = 'rgba(20,6,0,.9)'; ctx.fillRect(0, H - 52, W, 52);
  tapZone(0, 0, W, H, () => {}); // nothing behind it
  heavy('SEASON', W / 2, 52, 40, FIRE, { edgeW: 6 });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 14px Arial';
  ctx.fillText('Pick a save slot: continue a season, or start a new one', W / 2, 88);
  for (let i = 0; i < SEASON_SLOTS; i++) {
    const inf = PR.slots[i], x = 36 + i * 300, y = 108, w = 288, h = 362, sel = PR.askI === i;
    panel(x, y, w, h, null);
    if (sel) { ctx.save(); ctx.strokeStyle = '#ffd866'; ctx.lineWidth = 3; ctx.shadowColor = 'rgba(255,220,120,.8)'; ctx.shadowBlur = 12 + Math.sin(t * 5) * 4; ctx.strokeRect(x + 4, y + 4, w - 8, h - 8); ctx.restore(); }
    heavy(`SLOT ${i + 1}`, x + 22, y + 26, 18, sel ? ['#fff3a0', '#ffd23a'] : ['#ffffff', '#e6e9ee'], { align: 'left', edgeW: 3, shadow: false });
    if (i === SEASON_SLOT && inf) { ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'right'; ctx.fillText('LAST PLAYED', x + w - 20, y + 26); }
    if (inf) {
      const tm = C.teams[inf.t];
      badge(tm, x + w / 2, y + 108, 104, false);
      heavy(teamName(tm).toUpperCase(), x + w / 2, y + 178, 18, ['#ffffff', '#fff3c4'], { edgeW: 3, shadow: false, maxW: w - 30 });
      ctx.textAlign = 'center'; ctx.fillStyle = '#ffd866'; ctx.font = 'bold 15px Arial'; ctx.fillText(`${inf.rec}  ·  ${inf.where}`, x + w / 2, y + 204);
      ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; ctx.fillText(`${inf.tp} training points`, x + w / 2, y + 222);
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.setLineDash([6, 6]); ctx.lineWidth = 2; ctx.strokeRect(x + w / 2 - 52, y + 56, 104, 104); ctx.setLineDash([]);
      heavy('+', x + w / 2, y + 108, 46, ['#ffffff', '#ffd23a'], { edgeW: 4, shadow: false });
      heavy('EMPTY', x + w / 2, y + 190, 20, ['#c9b8a8', '#9a8a7a'], { edgeW: 3, shadow: false });
    }
    const acts = slotActs(i);
    acts.forEach((a, n) => {
      const big = n === 0, bh = big ? 50 : 36, by = inf ? (big ? y + 238 : y + 296 + (n - 1) * 0) : y + 270;
      const bw = big ? w - 36 : (w - 46) / 2, bx = big ? x + 18 : x + 18 + (n - 1) * (bw + 10);
      hubTile(a, bx, by, bw, bh, sel && PR.askA === n, () => { PR.askI = i; PR.askA = n; slotDo(i, a); }, big ? 17 : 13);
    });
    tapZone(x, y, w, 230, () => { if (PR.askI !== i) { PR.askI = i; PR.askA = 0; SFX.menu(); } else slotDo(i, acts[0]); });
  }
  backTile(() => { PR.ask = false; });
  ctx.textAlign = 'center'; ctx.fillStyle = '#8b95a5'; ctx.font = '12px Arial'; ctx.textBaseline = 'middle';
  ctx.fillText('Tap a slot  ·  or ←→ slot, ↑↓ choice, Enter', W / 2, H - 24);
  if (PR.slotQ) { // are you sure?
    const q = PR.slotQ, inf = PR.slots[q.i], tm = inf && C.teams[inf.t];
    ctx.fillStyle = 'rgba(10,4,0,.8)'; ctx.fillRect(0, 0, W, H);
    tapZone(0, 0, W, H, () => { PR.slotQ = null; SFX.menu(); });
    panel(250, 170, 460, 200, null); tapZone(250, 170, 460, 200, () => {});
    heavy('ARE YOU SURE?', 480, 208, 26, ['#ffffff', '#ffe27a', '#ff9d1a'], { edgeW: 4, shadow: false });
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 14px Arial';
    ctx.fillText(q.act === 'DELETE' ? `Delete the ${teamName(tm)} season in slot ${q.i + 1}?` : `Start over in slot ${q.i + 1}?`, 480, 246);
    ctx.fillStyle = '#ff8a7a'; ctx.font = '12px Arial';
    ctx.fillText(q.act === 'DELETE' ? 'It will be gone for good' : `The ${teamName(tm)} season (${inf.rec}) is replaced once you finish the draft`, 480, 268);
    hubTile(q.act === 'DELETE' ? 'YES, DELETE' : 'YES, START OVER', 280, 300, 190, 46, q.yes, () => { PR.slotQ.yes = true; slotDo(q.i, q.act); }, 14);
    hubTile('NO', 490, 300, 190, 46, !q.yes, () => { PR.slotQ = null; SFX.menu(); }, 15);
  }
  ctx.textBaseline = 'alphabetic';
}
function updateSeasonUI(dt) {
  if (mode === 'sdraft') updateDraft(dt); else if (mode === 'season') updateHub(dt);
  else if (mode === 'sawards') updateAwards(dt); else if (mode === 'schamp') updateSeasonChamp(dt);
}

/* ================= 8. MENU & MAIN LOOP ================= */
const HELP = [ // plain-text version (the CONTROLS card below draws the same thing as key chips)
  'Move: WASD / Arrows    Sprint: Shift',
  'Offense — Shoot: Space or J (hold, let go at the top)   Pass: K   Dribble move: L   Post up: I   Pick: U   Alley-oop: O',
  'Defense — Jump / Block: Space or J   Switch: K   Steal: L   Guard your man: hold I',
  'Playbook: Tab   Pause: Esc / P   Mute: M   ·   Arrow keys? Use X Z C V with your left hand',
];
const KEY_ROWS = { // [keys, what it does]
  off: [[['SPACE', 'J'], 'Shoot', 'hold, let go at the top'], [['K'], 'Pass', 'hold a direction to pick'], [['L'], 'Dribble move', 'direction picks the move'],
        [['I'], 'Post up', 'near the rim'], [['U'], 'Call a pick', ''], [['O'], 'Alley-oop', 'when the tag shows']],
  def: [[['SPACE', 'J'], 'Jump / Block', ''], [['K'], 'Switch player', 'again for the next man'], [['L'], 'Steal', 'time it'], [['I'], 'Guard your man', 'hold: he guards by himself']],
};
function keyChip(k, x, y, hot) { // a little keyboard key; returns its width
  ctx.font = 'bold 13px Arial'; const w = Math.max(30, ctx.measureText(k).width + 18);
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.roundRect(x, y + 3, w, 28, 6); ctx.fill();
  const gr = ctx.createLinearGradient(0, y, 0, y + 28); gr.addColorStop(0, hot ? '#ffd27a' : '#f2f4f7'); gr.addColorStop(1, hot ? '#ff9d1a' : '#b9c0cb');
  ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(x, y, w, 27, 6); ctx.fill();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#1a1206'; ctx.fillText(k, x + w / 2, y + 14);
  return w;
}
function controlsCard(x, y, w, h) {
  panel(x, y, w, h, 'CONTROLS');
  const RH = Math.min(52, (h - 128) / 6); // row height: fills the card
  const col = (title, rows, cx, cw, tint) => {
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = tint; ctx.font = 'italic 900 15px "Arial Black", Arial'; ctx.fillText(title, cx, y + 44);
    rows.forEach(([ks, what, sub], r) => {
      const ry = y + 62 + r * RH; let kx = cx;
      ks.forEach((k, m) => { if (m) { ctx.fillStyle = '#8b95a5'; ctx.font = '11px Arial'; ctx.textAlign = 'center'; ctx.fillText('or', kx + 9, ry + 14); kx += 18; } kx += keyChip(k, kx, ry, m === 0 && r === 0) + 4; });
      const tx = cx + 118; ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = 'bold 15px Arial'; ctx.fillText(what, tx, ry + (sub ? 8 : 14));
      if (sub) { ctx.fillStyle = '#9aa4b2'; ctx.font = '11px Arial'; fitText(sub, tx, ry + 23, cw - 124); }
    });
  };
  col('OFFENSE', KEY_ROWS.off, x + 24, w / 2 - 30, '#ffb347');
  col('DEFENSE', KEY_ROWS.def, x + w / 2 + 12, w / 2 - 30, '#38d6ff');
  // the same keys, both ends: move + sprint, then the menu keys
  const by = y + 62 + 4 * RH + 6; let kx = x + w / 2 + 12;
  ctx.textAlign = 'left'; ctx.fillStyle = '#c9d1d9'; ctx.font = 'italic 900 13px "Arial Black", Arial'; ctx.fillText('ALWAYS', kx, by + 4);
  const pair = (ks, what, px, py) => { let q = px; ks.forEach(k => { q += keyChip(k, q, py, false) + 4; }); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.font = 'bold 14px Arial'; ctx.fillText(what, q + 6, py + 14); };
  pair(['W', 'A', 'S', 'D'], 'Move  (or arrows)', kx, by + 18); pair(['SHIFT'], 'Sprint', kx, by + 54);
  pair(['TAB'], 'Plays', kx + 170, by + 54); pair(['ESC'], 'Pause', kx + 296, by + 54);
  // footer: the post moves and the arrow-key layout
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffe27a'; ctx.font = 'bold 12px Arial';
  fitText('In the post:  I drop step  ·  L spin  ·  Space hook / fade  ·  Shift+Space up & under  ·  K pass out', x + 24, y + h - 44, w - 48);
  ctx.fillStyle = '#9aa4b2'; ctx.font = '12px Arial';
  fitText('Playing on the arrow keys?  Your left hand gets the same four:  X shoot  ·  Z pass  ·  C move / steal  ·  V post / guard.   On a phone: stick + buttons.', x + 24, y + h - 22, w - 48);
}

// GAME / TOURNAMENT / SEASON SETUP taps: each row's ◀ ▶ change it, the row itself picks it, the big tile starts
function setupRowTaps(i, y) {
  const pick = () => { if (menu.row !== i) { menu.row = i; SFX.menu(); } };
  tapZone(W / 2 - 90, y - 26, 180, 52, pick);
  tapZone(W / 2 - 190, y - 26, 100, 52, () => { menu.row = i; pressed.ArrowLeft = true; });
  tapZone(W / 2 + 90, y - 26, 100, 52, () => { menu.row = i; pressed.ArrowRight = true; });
}
function setupGo(label) { hubTile(label, W / 2 - 130, 352, 260, 44, Math.floor(performance.now() / 500) % 2 === 1, () => { pressed.Enter = true; }, 16); }
function updateMenu() {
  const cyc = (v, d, m) => (v + d + m) % m;
  if (hit('up') || hit('down')) { menu.row = 1 - menu.row; SFX.menu(); }
  const d = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  if (d) {
    SFX.menu();
    if (menu.row === 0) menu.mins = cyc(menu.mins, d, C.rules.quarterMinuteOptions.length);
    else menu.diff = cyc(menu.diff, d, C.difficultyNames.length);
  }
  if (pressed.Enter || pressed.Space || pressed.KeyX) { if (PR.season) startSeason(); else if (PR.tour) startTournament(); else startMatch(); }
}

function drawMenu() { // GAME SETUP: quarter length and difficulty
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#101726'); bg.addColorStop(1, '#3a2412');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  goldBar(0, 34); heavy('GAME SETUP', W / 2, 17, 28, ['#fff3c4', '#ff9d1a', '#c84a00'], { edgeW: 4 });
  const A = C.teams[menu.home], B = C.teams[menu.away];
  drawKitModel(A, menu.homeJ, 150, 420, 300); drawKitModel(B, menu.awayJ, W - 150, 420, 300);
  badge(A, 150, 70, 50, false); badge(B, W - 150, 70, 50, false);
  heavy('1UP', 150, 452, 18, ['#ff6a5a', '#d02a20'], { edgeW: 3, shadow: false });
  heavy('CPU', W - 150, 452, 18, ['#5ee0e0', '#1a9a9a'], { edgeW: 3, shadow: false });
  heavy(`${A.abbr}  VS  ${B.abbr}`, W / 2, 90, 42, FIRE, { edgeW: 5 });
  ctx.fillStyle = '#c9d1d9'; ctx.font = '14px Arial';
  ctx.fillText(`On the ${teamName(C.teams[menu.host ?? menu.home])} home court`, W / 2, 128);
  const rows = [['QUARTER LENGTH', `${C.rules.quarterMinuteOptions[menu.mins]} min`], ['DIFFICULTY', C.difficultyNames[menu.diff]]];
  rows.forEach((r, i) => {
    const y = 200 + i * 64, sel = i === menu.row;
    ctx.fillStyle = sel ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.06)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 180, y - 24, 360, 48, 10); ctx.fill();
    if (sel) { ctx.strokeStyle = '#ffd866'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 12px Arial'; ctx.fillText(r[0], W / 2, y - 10);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 22px Arial'; ctx.fillText(r[1], W / 2, y + 10);
    ctx.fillStyle = sel ? '#ff8a2a' : 'rgba(255,138,42,.45)'; ctx.fillText('◀', W / 2 - 150, y + 2); ctx.fillText('▶', W / 2 + 150, y + 2);
    setupRowTaps(i, y);
  });
  ctx.fillStyle = '#ffd866'; ctx.font = 'bold 19px Arial';
  setupGo('TIP OFF ▶');
  ctx.fillStyle = '#aab3bf'; ctx.font = '13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('Tap ◀ ▶ to change    ↑↓ ←→ Enter also work    Esc — back', W / 2, 410);
}

function drawOverlay(title, lines) {
  ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ff8a2a'; ctx.font = 'italic 900 48px Arial'; ctx.fillText(title, W / 2, 150);
  ctx.fillStyle = '#e6e9ee'; ctx.font = '16px Arial';
  lines.forEach((t, i) => ctx.fillText(t, W / 2, 220 + i * 26));
}

/* ----- taps and clicks on the canvas: whatever was drawn as a button last frame can be tapped ----- */
let TAPS = [], tapQ = null;
function tapZone(x, y, w, h, fn) { TAPS.push([x, y, w, h, fn]); }
canvas.addEventListener('pointerdown', e => {
  const r = canvas.getBoundingClientRect(); if (!r.width) return;
  tapQ = [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height];
});
function runTap() { // the newest zone on top wins
  const q = tapQ; tapQ = null; const zs = TAPS; TAPS = [];
  if (!q) return;
  for (let k = zs.length - 1; k >= 0; k--) { const [x, y, w, h, fn] = zs[k]; if (q[0] >= x && q[0] <= x + w && q[1] >= y && q[1] <= y + h) { fn(); return; } }
}

/* ----- the PAUSE menu, in the season hub's look: the score up top, tabs, and tiles; every tab and row can be tapped -----
   TEAM STATS: the score by quarter and the two teams side by side
   PLAYER STATS: tonight's box score, one team at a time (tap a player for his ratings)
   RATINGS: one player's card, his ratings by group, what he's best at and his line tonight
   CONTROLS: the keys */
const PAUSE_TABS = ['TEAM STATS', 'PLAYER STATS', 'RATINGS', 'CONTROLS'];
const PZ = { tab: 0, side: 0, pl: 0, at: 0, quit: false };
function openPause() { paused = true; PZ.quit = false; PZ.at = performance.now(); SFX.menu(); }
function resumeGame() { paused = false; PZ.quit = false; SFX.menu(); }
function quitGame() { if (g && g.practice) { g.practice = null; paused = false; PZ.quit = false; goHub(4); return; } tour = null; leaveSeason(); goTitle(); paused = false; PZ.quit = false; }
function pzTab(k) { if (k !== PZ.tab) { PZ.tab = k; PZ.at = performance.now(); SFX.menu(); } PZ.quit = false; }
function pzPick(s, i) { if (s !== PZ.side || i !== PZ.pl) { PZ.side = s; PZ.pl = i; PZ.at = performance.now(); SFX.menu(); } PZ.quit = false; }
function askQuit() { if (PZ.quit) quitGame(); else { PZ.quit = true; SFX.menu(); } }
function updatePause() {
  const ud = (hit('down') ? 1 : 0) - (hit('up') ? 1 : 0), lr = (hit('right') ? 1 : 0) - (hit('left') ? 1 : 0);
  if (pressed.KeyQ) { askQuit(); return; }
  if (PZ.quit && (pressed.Enter || pressed.KeyX || pressed.Space)) { quitGame(); return; }
  if (hit('pause') || backKey()) { if (PZ.quit) { PZ.quit = false; SFX.menu(); } else resumeGame(); return; }
  if (lr) pzTab((PZ.tab + lr + PAUSE_TABS.length) % PAUSE_TABS.length);
  if (ud) { const n = (PZ.side * 5 + PZ.pl + ud + 10) % 10; pzPick(Math.floor(n / 5), n % 5); }
}
const pzSum = (s, k) => team(s).reduce((a, p) => a + ((p.st && p.st[k]) || 0), 0);
function pzChip(label, x, y, w, h, on, t, fn, size = 12) { // a slanted orange tile with a label, tappable
  menuButton(x, y, w, h, on, t);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `italic 900 ${size}px "Arial Black", Arial`;
  ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = on ? 'rgba(255,255,255,.5)' : '#2a0c00';
  ctx.save(); const mw = w - 18, ww = ctx.measureText(label).width; ctx.translate(x + w / 2, y + h / 2 + 1); if (ww > mw) ctx.scale(mw / ww, 1);
  ctx.strokeText(label, 0, 0); ctx.fillStyle = on ? '#2a0c00' : '#ffffff'; ctx.fillText(label, 0, 0); ctx.restore();
  if (fn) tapZone(x, y, w, h, fn);
}
function drawPause() {
  const T = performance.now() / 1000, age = (performance.now() - PZ.at) / 1000, A = g.teams[0], B = g.teams[1];
  ctx.save(); ctx.globalAlpha = 0.96; menuBackdrop(T); ctx.restore();
  ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.restore();
  // top bar: PAUSED on the left, the score and the clock in pills on the right
  const tb = ctx.createLinearGradient(0, 0, 0, 44); tb.addColorStop(0, 'rgba(40,10,0,.9)'); tb.addColorStop(1, 'rgba(40,10,0,0)');
  ctx.fillStyle = tb; ctx.fillRect(0, 0, W, 44);
  ballArt(28, 20, 13, T * 0.6);
  heavy('PAUSED', 50, 20, 22, ['#ffffff', '#ffe27a', '#ff9d1a'], { align: 'left', edgeW: 4 });
  { const cl = Math.max(0, g.clock), clock = cl >= 60 ? `${Math.floor(cl / 60)}:${pad2(Math.floor(cl % 60))}` : cl.toFixed(1);
    const pills = [`${A.abbr}  ${g.score[0]}  –  ${g.score[1]}  ${B.abbr}`, `${periodName(g.quarter)}  ${clock}`];
    let px = W - 14; ctx.font = 'bold 13px Arial'; ctx.textBaseline = 'middle';
    for (let k = pills.length - 1; k >= 0; k--) {
      const tw = ctx.measureText(pills[k]).width + 28; px -= tw;
      ctx.fillStyle = 'rgba(50,14,0,.85)'; ctx.strokeStyle = '#ffb04a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(px, 7, tw, 26, 13); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(pills[k], px + tw / 2, 20.5); px -= 8;
    } }
  // the tabs
  const tw = (W - 36) / PAUSE_TABS.length;
  PAUSE_TABS.forEach((n, k) => pzChip(n, 18 + k * tw + 2, 44, tw - 4, 30, k === PZ.tab, T, () => pzTab(k), 13));
  ctx.textBaseline = 'middle';
  if (PZ.tab === 0) pzTeamStats(T); else if (PZ.tab === 1) pzPlayerStats(T); else if (PZ.tab === 2) pzRatings(T, age); else pzControls();
  // bottom: what the keys do, and QUIT / RESUME tiles
  const bb = ctx.createLinearGradient(0, H - 44, 0, H); bb.addColorStop(0, 'rgba(40,10,0,0)'); bb.addColorStop(1, 'rgba(40,10,0,.92)');
  ctx.fillStyle = bb; ctx.fillRect(0, H - 44, W, 44);
  ctx.textAlign = 'left'; ctx.font = 'bold 12px Arial'; ctx.fillStyle = PZ.quit ? '#ffe0d8' : '#fff0dc';
  fitText(PZ.quit ? 'Quit this game? The score is lost.   Tap QUIT again (or Q / Enter) — quit      Esc — stay' : '←→ tabs   ↑↓ players   Enter / Esc — resume   Q — quit   (or just tap)', 20, H - 18, W - 400);
  pzChip(PZ.quit ? 'YES, QUIT' : 'QUIT GAME', W - 356, H - 40, 150, 32, false, T, askQuit, 13);
  pzChip('RESUME', W - 196, H - 40, 180, 32, true, T, resumeGame, 15);
  ctx.textBaseline = 'alphabetic';
}
function pzTeamStats(T) {
  const A = g.teams[0], B = g.teams[1];
  // the score by quarter
  panel(20, 84, 920, 128, 'SCORE BY QUARTER');
  const nq = Math.max(C.rules.quarters, g.quarter), qx = q => 400 + q * Math.min(70, 340 / nq);
  ctx.font = 'bold 12px Arial'; ctx.fillStyle = '#ffd23a'; ctx.textAlign = 'center';
  for (let q = 0; q < nq; q++) ctx.fillText(q < C.rules.quarters ? 'Q' + (q + 1) : 'OT' + (q - C.rules.quarters > 0 ? q - C.rules.quarters + 1 : ''), qx(q), 116);
  ctx.fillText('TOTAL', 850, 116);
  [A, B].forEach((tm, s) => {
    const y = 144 + s * 40;
    if (s === 0) { ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(36, y - 17, 888, 34); }
    badge(tm, 56, y, 30, false);
    heavy(teamName(tm).toUpperCase(), 80, y, 18, fireOf(tm.primary), { align: 'left', edgeW: 3, shadow: false, maxW: 250 });
    let before = 0;
    for (let q = 0; q < nq; q++) {
      let v = null;
      if (q < g.quarter - 1) { v = (g.qs[s] && g.qs[s][q]) || 0; before += v; }
      else if (q === g.quarter - 1) v = g.score[s] - before;
      ctx.font = 'bold 18px Consolas, monospace'; ctx.fillStyle = v == null ? 'rgba(255,255,255,.25)' : '#fff'; ctx.textAlign = 'center';
      ctx.fillText(v == null ? '–' : String(v), qx(q), y + 1);
    }
    heavy(String(g.score[s]), 850, y + 1, 26, g.score[s] >= g.score[1 - s] ? FIRE : ['#ffffff', '#dfe3ea'], { edgeW: 4, shadow: false });
  });
  // the two teams side by side
  panel(20, 222, 920, 268, null);
  badge(A, 70, 246, 30, false); heavy(A.abbr, 92, 246, 16, fireOf(A.primary), { align: 'left', edgeW: 3, shadow: false });
  badge(B, 890, 246, 30, false); heavy(B.abbr, 868, 246, 16, fireOf(B.primary), { align: 'right', edgeW: 3, shadow: false });
  heavy('TEAM STATS', W / 2, 246, 15, ['#fff3a0', '#ffd23a'], { edgeW: 3, shadow: false });
  const fg = s => g.fg[s] || [0, 0], pct = (m, a) => (a ? Math.round(m / a * 100) : 0);
  const rows = [
    ['FIELD GOALS', s => `${fg(s)[0]}/${fg(s)[1]}`, s => fg(s)[0]],
    ['FIELD-GOAL %', s => pct(...fg(s)) + '%', s => pct(...fg(s))],
    ['3-POINTERS', s => String(pzSum(s, 'tpm')), s => pzSum(s, 'tpm')],
    ['FREE THROWS', s => `${pzSum(s, 'ftm')}/${pzSum(s, 'fta')}`, s => pzSum(s, 'ftm')],
    ['REBOUNDS', s => String(pzSum(s, 'reb')), s => pzSum(s, 'reb')],
    ['OFF. REBOUNDS', s => String(pzSum(s, 'oreb')), s => pzSum(s, 'oreb')],
    ['ASSISTS', s => String(pzSum(s, 'ast')), s => pzSum(s, 'ast')],
    ['STEALS', s => String(pzSum(s, 'stl')), s => pzSum(s, 'stl')],
    ['BLOCKS', s => String(pzSum(s, 'blk')), s => pzSum(s, 'blk')],
    ['TURNOVERS', s => String(pzSum(s, 'to')), s => -pzSum(s, 'to')],
  ];
  const bw = 250;
  rows.forEach(([lab, txt, val], j) => {
    const y = 278 + j * 21, a = val(0), b = val(1), ta = Math.abs(a), tb2 = Math.abs(b), tot = ta + tb2 || 1;
    if (j % 2 === 0) { ctx.fillStyle = 'rgba(255,255,255,.04)'; ctx.fillRect(36, y - 10, 888, 20); }
    // bars grow out from the label, the leader's in gold
    const wa = bw * ta / tot, wb = bw * tb2 / tot;
    ctx.fillStyle = a > b ? '#ffd23a' : 'rgba(255,255,255,.28)'; ctx.fillRect(400 - wa, y - 6, wa, 12);
    ctx.fillStyle = b > a ? '#ffd23a' : 'rgba(255,255,255,.28)'; ctx.fillRect(560, y - 6, wb, 12);
    ctx.textAlign = 'center'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillStyle = '#fff'; ctx.fillText(lab, W / 2, y + 1);
    ctx.font = 'bold 15px Consolas, monospace'; ctx.fillStyle = a > b ? '#ffe27a' : '#fff'; ctx.textAlign = 'right'; ctx.fillText(txt(0), 140, y + 1);
    ctx.fillStyle = b > a ? '#ffe27a' : '#fff'; ctx.textAlign = 'left'; ctx.fillText(txt(1), 820, y + 1);
  });
}
function pzTeamChips(T, x, y, w, h) { // which team you're looking at
  [0, 1].forEach(s => pzChip(teamName(g.teams[s]).toUpperCase(), x + s * (w + 8), y, w, h, PZ.side === s, T, () => pzPick(s, PZ.side === s ? PZ.pl : 0), 12));
}
function pzPlayerStats(T) {
  pzTeamChips(T, 22, 84, 250, 30);
  ctx.textAlign = 'right'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 12px Arial'; ctx.fillText('Tap a player to see his ratings', 936, 100);
  const s = PZ.side, tm = g.teams[s], col = g.colors[s], ps = team(s);
  panel(20, 122, 920, 368, null);
  const heads = ['PTS', 'REB', 'AST', 'STL', 'BLK', 'TO', 'FG', '3PM', 'FT', 'GRD'], cx = k => 450 + k * 52;
  ctx.font = 'bold 11px Arial'; ctx.fillStyle = '#ffd23a'; ctx.textAlign = 'left'; ctx.fillText('PLAYER', 120, 146); ctx.fillText('OVR', 360, 146);
  ctx.textAlign = 'center'; heads.forEach((h2, k) => ctx.fillText(h2, cx(k), 146));
  const v = (p, k) => (p.st && p.st[k]) || 0;
  ps.forEach((p, i) => {
    const y = 160 + i * 56, sel = i === PZ.pl, yc = y + 26;
    ctx.fillStyle = sel ? 'rgba(255,210,58,.2)' : i % 2 ? 'rgba(255,255,255,.03)' : 'rgba(255,255,255,.06)';
    ctx.beginPath(); ctx.roundRect(32, y, 896, 52, 8); ctx.fill();
    if (sel) { ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2; ctx.stroke(); }
    heavy(POS[i], 54, yc, 15, ['#ff6ad5', '#e0209a'], { edgeW: 3, shadow: false });
    ctx.save(); ctx.beginPath(); ctx.roundRect(74, y + 4, 40, 44, 6); ctx.clip(); portrait(p.d, col, 74, y + 4, 40, 44); ctx.restore();
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = 'bold 15px Arial'; fitText(fullName(p.d).toUpperCase(), 122, yc - 6, 220);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.fillText('#' + (p.d.num ?? '') + '  ·  ' + (bestAt(p.d) || 'ROLE PLAYER'), 122, yc + 11);
    const o = RATINGS.ovr(p.d, i); ctx.fillStyle = rateCol(o); ctx.font = 'bold 15px Consolas, monospace'; ctx.fillText(o.toFixed(1), 360, yc + 1);
    ctx.textAlign = 'center'; ctx.font = 'bold 16px Consolas, monospace';
    const cells = [v(p, 'pts'), v(p, 'reb'), v(p, 'ast'), v(p, 'stl'), v(p, 'blk'), v(p, 'to'), `${v(p, 'fgm')}/${v(p, 'fga')}`, v(p, 'tpm'), `${v(p, 'ftm')}/${v(p, 'fta')}`];
    cells.forEach((c, k) => { ctx.fillStyle = k === 0 ? '#ffe27a' : '#fff'; ctx.font = (typeof c === 'string' ? 'bold 13px' : 'bold 16px') + ' Consolas, monospace'; ctx.fillText(String(c), cx(k), yc + 1); });
    const l = letterGrade(p); heavy(l, cx(9), yc + 1, 18, [gradeColor(l), gradeColor(l)], { edgeW: 3, shadow: false });
    tapZone(32, y, 896, 52, () => { pzPick(s, i); pzTab(2); });
  });
  // the team's totals
  const y = 446; ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.roundRect(32, y, 896, 34, 8); ctx.fill();
  heavy('TEAM', 122, y + 17, 14, ['#fff3a0', '#ffd23a'], { align: 'left', edgeW: 3, shadow: false });
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
  const fg = g.fg[s] || [0, 0];
  [pzSum(s, 'pts'), pzSum(s, 'reb'), pzSum(s, 'ast'), pzSum(s, 'stl'), pzSum(s, 'blk'), pzSum(s, 'to'), `${fg[0]}/${fg[1]}`, pzSum(s, 'tpm'), `${pzSum(s, 'ftm')}/${pzSum(s, 'fta')}`]
    .forEach((c, k) => { ctx.font = (typeof c === 'string' ? 'bold 13px' : 'bold 16px') + ' Consolas, monospace'; ctx.fillText(String(c), cx(k), y + 18); });
  badge(tm, 60, y + 17, 26, false);
}
// what he's best at, in words: his top rating group, or his specialty if he has one
function bestAt(pd) {
  const k = RATINGS.KEYS.filter(q => pd[q] >= 9).sort((a, b) => pd[b] - pd[a])[0];
  if (k) return SPECIALTY[k];
  const n = [0, 1, 2, 3, 4, 5].sort((a, b) => RATINGS.group(pd, b) - RATINGS.group(pd, a))[0];
  return RATINGS.group(pd, n) >= 6.5 ? 'GOOD AT ' + RATINGS.GROUPS[n][0] : null;
}
function pzRatings(T, age) {
  const R = RATINGS, s = PZ.side, tm = g.teams[s], col = g.colors[s], ps = team(s), i = clamp(PZ.pl, 0, ps.length - 1), p = ps[i], pd = p.d;
  const grow = u => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
  // left: the two teams, then the five to pick from, then his line tonight
  panel(20, 84, 228, 406, null);
  [0, 1].forEach(k => pzChip(g.teams[k].abbr, 32 + k * 104, 94, 98, 28, s === k, T, () => pzPick(k, s === k ? PZ.pl : 0), 13));
  ps.forEach((q, n) => {
    const y = 132 + n * 42, on = n === i;
    ctx.fillStyle = on ? 'rgba(255,210,58,.25)' : n % 2 ? 'rgba(255,255,255,.04)' : 'rgba(255,255,255,.08)';
    ctx.beginPath(); ctx.roundRect(30, y, 208, 36, 7); ctx.fill(); if (on) { ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = on ? '#ffd23a' : '#ff6ad5'; ctx.font = 'italic 900 12px "Arial Black", Arial'; ctx.fillText(POS[n], 38, y + 18);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; fitText(lastName(q.d.name).toUpperCase(), 72, y + 18, 120);
    const o = R.ovr(q.d, n); ctx.textAlign = 'right'; ctx.fillStyle = rateCol(o); ctx.font = 'bold 13px Consolas, monospace'; ctx.fillText(o.toFixed(1), 230, y + 18);
    tapZone(30, y, 208, 36, () => pzPick(s, n));
  });
  heavy('TONIGHT', 34, 354, 13, ['#fff3a0', '#ffd23a'], { align: 'left', edgeW: 3, shadow: false });
  const v = k => (p.st && p.st[k]) || 0, line = [['PTS', v('pts')], ['REB', v('reb')], ['AST', v('ast')], ['STL', v('stl')], ['BLK', v('blk')], ['TO', v('to')], ['FG', `${v('fgm')}/${v('fga')}`], ['3PM', v('tpm')], ['FT', `${v('ftm')}/${v('fta')}`]];
  line.forEach(([l, x], n) => {
    const cx2 = 58 + (n % 3) * 72, cy = 384 + Math.floor(n / 3) * 34;
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = (typeof x === 'string' ? 'bold 14px' : 'bold 18px') + ' Consolas, monospace'; ctx.fillText(String(x), cx2, cy);
    ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.fillText(l, cx2, cy + 14);
  });
  { const l = letterGrade(p); ctx.textAlign = 'right'; ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 10px Arial'; ctx.fillText('GRADE', 200, 354); heavy(l, 232, 354, 18, [gradeColor(l), gradeColor(l)], { edgeW: 3, shadow: false }); }
  // middle: his card, sliding in, and his specialties under it
  ctx.save(); ctx.globalAlpha = grow(age / 0.2);
  drawPlayerCard(pd, i, col, tm, 262 - (1 - grow(age / 0.28)) * 30, 84, 186, 318, { t: age });
  ctx.restore();
  const best = R.KEYS.filter(k => pd[k] >= 9).sort((a, b) => pd[b] - pd[a]).slice(0, 4);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  if (!best.length) { iconDisc(355, 432, 20, 2, '#8a929e', '#c9d0da'); ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 9px Arial'; ctx.fillText('ROLE PLAYER', 355, 468); }
  best.forEach((k, n) => {
    const x = 355 + (n - (best.length - 1) / 2) * 48, pop = grow((age - 0.15 - n * 0.07) / 0.2); if (pop <= 0) return;
    ctx.save(); ctx.translate(x, 430); ctx.scale(pop, pop); ctx.translate(-x, -430); iconDisc(x, 430, 19, groupOfKey(k), pd[k] >= 10 ? '#ffb11a' : '#e3a21a', '#ffe58a'); ctx.restore();
    ctx.fillStyle = '#ffe27a'; ctx.font = 'bold 7.5px Arial'; ctx.fillText(SPECIALTY[k], x, 462); ctx.fillStyle = '#fff0dc'; ctx.fillText(`${R.LABEL[k]} ${pd[k]}`, x, 472);
  });
  // right: every rating, by group
  panel(462, 84, 478, 406, null);
  const o = R.ovr(pd, i), top2 = [0, 1, 2, 3, 4, 5].sort((a, b) => R.group(pd, b) - R.group(pd, a)).slice(0, 2);
  heavy(fullName(pd).toUpperCase(), 480, 104, 16, ['#ffffff', '#fff3c4'], { align: 'left', edgeW: 3, shadow: false, maxW: 300 });
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff0dc'; ctx.font = 'bold 11px Arial';
  fitText(`${POS[i]}  ·  #${pd.num ?? ''}  ·  BEST AT ${R.GROUPS[top2[0]][0]} AND ${R.GROUPS[top2[1]][0]}`, 480, 124, 330);
  heavy(o.toFixed(1), 900, 108, 30, o >= 8 ? FIRE : [rateCol(o), rateCol(o)], { edgeW: 4, shadow: false });
  ctx.fillStyle = '#9aa4b2'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'center'; ctx.fillText('OVR', 900, 130);
  const bx = 516, bw = 400, top0 = 140, rh = 58;
  R.GROUPS.forEach(([name, ks], n) => {
    const y = top0 + n * rh, gv = R.group(pd, n), fill = grow((age - n * 0.05) / 0.45) * gv / 10, star = top2.includes(n);
    iconDisc(bx - 20, y + 14, 18, n, star ? '#ffd23a' : '#ffffff', '#1a1d26');
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.roundRect(bx + 6, y + 3, bw, 22, 4); ctx.fill();
    ctx.strokeStyle = star ? '#ffd23a' : 'rgba(255,255,255,.14)'; ctx.lineWidth = star ? 1.5 : 1; ctx.stroke();
    const fgr = ctx.createLinearGradient(0, y + 5, 0, y + 23); fgr.addColorStop(0, hexMix(rateCol(gv), '#ffffff', 0.35)); fgr.addColorStop(1, rateCol(gv));
    ctx.fillStyle = fgr; ctx.beginPath(); ctx.roundRect(bx + 8, y + 5, Math.max(4, (bw - 4) * fill), 18, 3); ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = 'bold 14px Consolas, monospace'; ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
    ctx.strokeText(gv.toFixed(1), bx + 18, y + 15); ctx.fillText(gv.toFixed(1), bx + 18, y + 15);
    ctx.textBaseline = 'alphabetic'; ctx.font = 'italic 900 11px "Arial Black", Arial'; ctx.fillStyle = star ? '#ffe27a' : '#fff'; ctx.fillText(name, bx + 8, y + 41);
    let cx2 = bx + 12 + ctx.measureText(name).width + 14;
    for (const k of ks) {
      const s2 = `${R.LABEL[k]} `; ctx.font = 'bold 11px Arial'; ctx.fillStyle = '#c9b8a8'; ctx.fillText(s2, cx2, y + 41); cx2 += ctx.measureText(s2).width;
      ctx.font = 'bold 12px Consolas, monospace'; ctx.fillStyle = rateCol(pd[k]); ctx.fillText(String(pd[k]), cx2, y + 41); cx2 += ctx.measureText(String(pd[k])).width + 14;
    }
  });
  ctx.textBaseline = 'middle';
}
function pzControls() { controlsCard(20, 84, 920, 406); }

let lastT = performance.now();
function soundtrack() {
  if (!window.SND) return;
  const LOOPS = ['short_loop_music_1_ver_2', 'short_loop_music_2_ver_2', 'short_loop_music_3'];
  let mus = null, amb = null, av = 0.5;
  if (mode === 'title') mus = 'sound2';
  else if (mode === 'select' || mode === 'setup' || mode === 'main' || mode === 'side' || mode === 'bracket' || mode === 'sdraft' || mode === 'season') mus = 'select_music';
  else if (mode === 'champ' || mode === 'schamp' || mode === 'sawards') { mus = 'short_upbeat_trumpet_music'; amb = 'crowd_noise'; av = 0.4; }
  else if (mode === 'load') mus = LOOPS[0];
  else if (mode === 'intro') { mus = 'short_upbeat_trumpet_music'; amb = 'crowd_noise'; av = 0.35; }
  else if (mode === 'stats') { mus = LOOPS[(g.quarter || 1) % 3]; amb = 'crowd_noise'; av = 0.25; }
  else if (mode === 'over') { mus = 'short_upbeat_trumpet_music'; amb = 'crowd_noise'; av = 0.3; }
  else if (mode === 'drill') mus = null;
  else if (mode === 'game' && g.practice) { amb = null; }
  else if (mode === 'game') { amb = 'crowd_noise_loop'; av = paused || book.open ? 0.15 : 0.45 + Math.min(1, g.hype) * 0.3; }
  SND.channel('music', mus);
  SND.channel('amb', amb, { vol: av });
}

/* Auto quality (tuning.quality: 'auto' | 'high' | 'lite'). In 'auto', if games run under about
   45 fps for two checks in a row (~3 s), switch to lite for the rest of the session: half the
   crowd, a coarser floor and no tattoos (gear still shows). It never switches back, so it can't
   flicker between the two. */
const PERF = { lite: T.quality === 'lite', ms: 0, n: 0, slow: 0 };
function trackPerf(interval) {
  if (PERF.lite || (T.quality ?? 'auto') !== 'auto' || mode !== 'game' || paused || book.open) return;
  if (interval > 100) return; // a hidden tab or a hiccup, not the game being slow
  PERF.ms += interval; PERF.n++;
  if (PERF.n < 90) return;
  PERF.slow = PERF.ms / PERF.n > 22 ? PERF.slow + 1 : 0; PERF.ms = 0; PERF.n = 0;
  if (PERF.slow >= 2) { PERF.lite = true; console.info('Franchise Hoopin: lite graphics on (device is running slow)'); }
}

// One frame. If anything in it ever throws, the next frame is already booked and the error is
// logged once, so a bug costs one frame instead of freezing the game.
function frame(now) {
  requestAnimationFrame(frame);
  if (ADS.on) { lastT = now; return; } // an ad is playing: everything waits
  try { frameBody(now); }
  catch (e) { if (!frame.told) { frame.told = true; console.error('Franchise Hoopin: a frame failed (the game keeps going):', e); } for (const k in pressed) delete pressed[k]; }
}
function frameBody(now) {
  trackPerf(now - lastT);
  const dt = Math.min(0.033, (now - lastT) / 1000); lastT = now;
  runTap(); // a tap on something drawn last frame
  if (hit('mute')) { muted = !muted; if (window.SND) SND.setMuted(muted); }
  soundtrack();
  if (mode === 'title') { updateTitle(dt); drawTitle(); }
  else if (mode === 'select') { updateSelect(dt); drawSelect(); }
  else if (mode === 'setup') { updateSetup(); drawScreen(); }
  else if (mode === 'main') { updateMain(dt); drawScreen(); }
  else if (mode === 'side') { updateSide(dt); drawScreen(); }
  else if (mode === 'bracket') { updateBracket(dt); drawScreen(); }
  else if (mode === 'champ') { updateChamp(dt); drawScreen(); }
  else if (mode === 'sdraft' || mode === 'season' || mode === 'sawards' || mode === 'schamp') { updateSeasonUI(dt); drawScreen(); }
  else if (mode === 'drill') { updateDrill(dt); if (mode === 'drill') drawDrill(); else drawScreen(); }
  else if (mode === 'load') { updateLoad(dt); drawLoad(); }
  else if (mode === 'intro') { updateIntro(dt); if (mode === 'intro') drawIntro(); else drawGame(); }
  else if (mode === 'stats') { updateStats(); if (mode === 'stats') drawStats(false); else drawGame(); }
  else if (mode === 'game') {
    const bookWasOpen = book.open;
    if (!book.open && !paused && hit('playbook') && LIB.length) openBook();
    else if (book.open) updateBook();
    if (!book.open && !bookWasOpen) {
      if (!paused && hit('pause') && !(g.cd && g.cd.phase === 'end')) openPause(); else if (paused) updatePause();
      if (g.practice && g.practice.lock && g.state !== 'tip') g.ctrl = g.practice.lock; // one-player scrimmage: you stay him
      if (!paused && mode === 'game') { if (g.cd) updateCourtDrill(dt); else updateGame(dt); }
    }
    drawGame();
    if (book.open) drawBook();
    if (paused && mode === 'game') drawPause();
  } else if (mode === 'over') {
    drawStats(true);
    if (pressed.Enter || backKey()) { if (g.practice) scrimmageDone(); else if (season && season.playing) seasonAfterGame(); else if (tour && tour.playing) tourAfterGame(); else goSelect(); }
  }
  for (const k in pressed) delete pressed[k];
}
pickStar();
requestAnimationFrame(frame);

// Small hook for testing and tinkering from the browser console
window.HR = { fullName: pd => fullName(pd), practice: { drill: (id, v = 0, who = -1) => startDrill(DRILLS.find(d => d.id === id), v, who), court: (id, v = 0, who = -1) => startCourtDrill(DRILLS.find(d => d.id === id), v, who), scrim: who => startScrimmage(who), get dr() { return DR; } }, get game() { return g; }, get mode() { return mode; }, get paused() { return paused; }, start: newGame, tourStart: () => startTournament(), shoot: (p, k) => startShot(p, k), step: (n = 1) => { for (let k = 0; k < n; k++) frameBody(lastT + 33); }, match: startMatch, get pr() { return PR; }, get tour() { return tour; }, get season() { return season; }, get menu() { return menu; }, card: (...a) => drawPlayerCard(...a), get teams() { return C.teams; }, kit: (t, j) => kit(t, j), get poses() { return CARD_POSES; }, bench: (pd, col, up, lean) => { pixBudget = 1; return benchSprite(pd, col, up, lean, "t" + Math.random()); }, get benchCast() { return BENCH; }, market: { ensureLeague, ensureFA, cpuTrade, cpuSign, dealFor, doTrade, signFA, payroll, aiMarket, feedPush, load: () => loadSeason(), hub: tab => goHub(tab), main: () => goMain(), sim: n => { for (let k = 0; k < n; k++) simStep(); }, save: () => seasonSave(), champ: () => { mode = 'schamp'; PR.ct = 0; }, news: () => seasonNews() } };
})();
