/* ============================================================
   FRANCHISE HOOPIN — tattoos and accessories.
   Every player gets a look: some have no ink, some one piece, an arm sleeve, both arms,
   a leg sleeve, or a full body (arms, legs, neck and shoulders). Each tattoo is drawn from
   one of the designs below with its own seed, so no two players' ink is the same.
   Gear: headband, wristbands, bicep band, arm sleeve, leg sleeve, knee sleeve, calf sleeve,
   in team colors, black or white.

   Pick it yourself on a player in teams.js (anything left out is handed out automatically):
     tattoos: 'none' | 'piece' | 'arm' | 'arms' | 'leg' | 'arm-leg' | 'full'
     ink: 'tribal' (the main design; the full list is INK.designs)
     gear: ['headband', 'wristbands', 'bicep-band', 'arm-sleeve', 'leg-sleeve', 'knee-sleeve', 'calf-sleeve']
     gearColor: '#111111'
   INK.list() in the browser console prints the designs and gear.
   ============================================================ */
(() => {
  const DESIGNS = ['tribal', 'rose', 'script', 'mandala', 'polynesian', 'stars', 'clock', 'barbed', 'flames', 'waves',
    'hoops', 'dots', 'skull', 'feather', 'lion', 'cross'];
  const GEAR = ['headband', 'wristbands', 'bicep-band', 'arm-sleeve', 'leg-sleeve', 'knee-sleeve', 'calf-sleeve'];
  const COVER = ['none', 'piece', 'arm', 'arms', 'leg', 'arm-leg', 'full'];
  const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const lum = c => { const n = parseInt(String(c || '#888888').slice(1, 7), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255; };

  /* ---------- who gets what ---------- */
  function lookOf(pd) {
    if (pd._ink && pd._ink.key === JSON.stringify([pd.tattoos, pd.ink, pd.gear, pd.gearColor])) return pd._ink;
    const r = rng(hash(pd.name + '|ink'));
    let cover = pd.tattoos;
    if (!COVER.includes(cover)) { const x = r(); cover = x < 0.36 ? 'none' : x < 0.56 ? 'piece' : x < 0.69 ? 'arm' : x < 0.77 ? 'arms' : x < 0.83 ? 'leg' : x < 0.9 ? 'arm-leg' : 'full'; }
    const main = DESIGNS.includes(pd.ink) ? pd.ink : DESIGNS[Math.floor(r() * DESIGNS.length)];
    const pick = () => (r() < 0.55 ? main : DESIGNS[Math.floor(r() * DESIGNS.length)]);
    const side = r() < 0.5 ? -1 : 1; // which arm / leg the single pieces go on
    const ink = {}; // part -> { d: design, seed, from, to } (from/to: how much of the segment it covers)
    const put = (part, from = 0, to = 1, d = pick()) => { ink[part] = { d, seed: hash(pd.name + part), from, to }; };
    const arm = s => { put('upper' + s); put('fore' + s); put('delt' + s); };
    const leg = s => { put('thigh' + s); put('calf' + s); };
    if (cover === 'piece') { const parts = ['upper', 'fore', 'calf', 'neck']; const pt = parts[Math.floor(r() * parts.length)]; pt === 'neck' ? put('neck', 0, 1, main) : put(pt + side, 0.25, 0.8, main); }
    if (cover === 'arm' || cover === 'arm-leg') arm(side);
    if (cover === 'arms') { arm(-1); arm(1); }
    if (cover === 'leg' || cover === 'arm-leg') leg(cover === 'leg' ? side : -side);
    if (cover === 'full') { arm(-1); arm(1); leg(-1); leg(1); put('neck'); put('chest'); }
    if (cover !== 'none' && cover !== 'full' && cover !== 'piece' && r() < 0.3) put('neck', 0, 1, main); // a neck piece to go with it
    // gear
    let gear = Array.isArray(pd.gear) ? pd.gear.filter(x => GEAR.includes(x)) : null;
    if (!gear) {
      gear = [];
      if (r() < 0.24) gear.push('headband');
      if (r() < 0.3) gear.push('wristbands');
      const a = r(); if (a < 0.18) gear.push('arm-sleeve'); else if (a < 0.28) gear.push('bicep-band');
      const l = r(); if (l < 0.12) gear.push('leg-sleeve'); else if (l < 0.2) gear.push('knee-sleeve'); else if (l < 0.26) gear.push('calf-sleeve');
    }
    const gearSide = { arm: r() < 0.6 ? side : -side, leg: r() < 0.5 ? -1 : 1, band: r() < 0.5 ? -1 : 1 };
    const gc = r(), gearPick = pd.gearColor || (gc < 0.35 ? 'jersey' : gc < 0.6 ? 'trim' : gc < 0.82 ? '#141414' : '#f2f2f2');
    return (pd._ink = { key: JSON.stringify([pd.tattoos, pd.ink, pd.gear, pd.gearColor]), cover, main, ink, gear, gearSide, gearPick });
  }
  const gearCol = (L, col) => (L.gearPick === 'jersey' ? col.jersey : L.gearPick === 'trim' ? col.trim : L.gearPick);

  /* ---------- the designs: drawn along a limb, x = 0..len down the limb, y = -R..R across ---------- */
  function inkStyle(c, skin) { // tattoo ink: dark blue-black, softer on dark skin like the real thing
    const a = lum(skin) < 0.3 ? 0.72 : 0.85;
    c.strokeStyle = c.fillStyle = lum(skin) < 0.3 ? `rgba(4,4,10,${a})` : `rgba(16,18,32,${a})`; c.lineWidth = 0.045; c.lineJoin = c.lineCap = 'round';
    return a;
  }
  const accent = (c, rgb, a) => { c.fillStyle = `rgba(${rgb},${a * 0.75})`; };
  const star = (c, x, y, r, fill) => {
    c.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    c.closePath(); fill ? c.fill() : c.stroke();
  };
  const D = {
    tribal(c, len, R, r) { // sharp curved blades, alternating sides
      for (let u = r() * 0.2; u < len; u += 0.42 + r() * 0.2) {
        const s = r() < 0.5 ? 1 : -1, l = 0.35 + r() * 0.35;
        c.beginPath(); c.moveTo(u, -s * R); c.quadraticCurveTo(u + l * 0.25, 0, u + l, s * R * 0.75);
        c.quadraticCurveTo(u + l * 0.45, s * R * 0.05, u + 0.14, -s * R); c.fill();
      }
    },
    rose(c, len, R, r, a) {
      const x = len * (0.35 + r() * 0.3), rr = Math.min(R * 0.75, 0.32);
      c.beginPath(); c.moveTo(0, R * 0.2); for (let u = 0; u < len; u += 0.08) c.lineTo(u, Math.sin(u * 5 + 1) * R * 0.25); c.stroke(); // stem
      for (let u = 0.15; u < len; u += 0.22) { c.beginPath(); c.moveTo(u, Math.sin(u * 5 + 1) * R * 0.25); c.lineTo(u + 0.05, Math.sin(u * 5 + 1) * R * 0.25 - 0.09); c.stroke(); } // thorns
      accent(c, '200,30,45', a); c.beginPath(); c.arc(x, 0, rr, 0, 7); c.fill();
      inkStyle(c, c._skin); c.globalAlpha = a / 0.82;
      for (let i = 0; i < 3; i++) { c.beginPath(); c.arc(x, 0, rr * (0.3 + i * 0.3), i, i + 4.2); c.stroke(); } // petals
      c.beginPath(); c.ellipse(x - rr * 1.6, R * 0.35, rr * 0.7, rr * 0.3, 0.5, 0, 7); c.fill(); // leaf
      c.globalAlpha = 1;
    },
    script(c, len, R, r) { // handwriting: lines of loops
      const lines = R > 0.3 ? 2 : 1;
      for (let k = 0; k < lines; k++) {
        const y0 = (k - (lines - 1) / 2) * R * 0.7; c.beginPath();
        for (let u = 0.1; u < len - 0.1; u += 0.02) { const t = u * 26 + r() * 0.2; c.lineTo(u + Math.cos(t) * 0.03, y0 + Math.sin(t) * R * 0.16 - (Math.sin(u * 3.3 + k) > 0.8 ? R * 0.12 : 0)); }
        c.stroke();
      }
    },
    mandala(c, len, R, r) {
      const x = len * 0.5, rr = Math.min(R * 0.85, 0.38);
      c.beginPath(); c.arc(x, 0, rr * 0.25, 0, 7); c.fill();
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; c.beginPath(); c.ellipse(x + Math.cos(a) * rr * 0.6, Math.sin(a) * rr * 0.6, rr * 0.3, rr * 0.11, a, 0, 7); c.stroke(); }
      c.beginPath(); c.arc(x, 0, rr, 0, 7); c.stroke();
      for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; c.beginPath(); c.arc(x + Math.cos(a) * rr * 1.18, Math.sin(a) * rr * 1.18, 0.022, 0, 7); c.fill(); }
      for (const e of [0.12, len - 0.12]) for (let y = -R; y < R; y += 0.14) { c.beginPath(); c.moveTo(e - 0.07, y); c.lineTo(e, y + 0.07); c.lineTo(e + 0.07, y); c.fill(); }
    },
    polynesian(c, len, R, r) { // bands across the limb with rows of teeth
      for (let u = 0.08; u < len; u += 0.3) {
        c.fillRect(u, -R * 1.2, 0.05, R * 2.4);
        for (let y = -R; y < R; y += 0.12) { c.beginPath(); c.moveTo(u + 0.05, y); c.lineTo(u + 0.17, y + 0.06); c.lineTo(u + 0.05, y + 0.12); c.fill(); }
        if (r() < 0.5) { c.beginPath(); c.moveTo(u + 0.2, -R); c.quadraticCurveTo(u + 0.28, 0, u + 0.2, R); c.stroke(); }
      }
    },
    stars(c, len, R, r) {
      for (let i = 0; i < 2 + len * 3; i++) star(c, r() * len, (r() * 2 - 1) * R * 0.8, 0.06 + r() * 0.1, r() < 0.4);
    },
    clock(c, len, R, r) {
      const x = len * (0.4 + r() * 0.2), rr = Math.min(R * 0.85, 0.36);
      c.beginPath(); c.arc(x, 0, rr, 0, 7); c.stroke(); c.beginPath(); c.arc(x, 0, rr * 0.86, 0, 7); c.stroke();
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; c.beginPath(); c.moveTo(x + Math.cos(a) * rr * 0.7, Math.sin(a) * rr * 0.7); c.lineTo(x + Math.cos(a) * rr * 0.84, Math.sin(a) * rr * 0.84); c.stroke(); }
      const h = r() * 7, m = r() * 7;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x + Math.cos(h) * rr * 0.4, Math.sin(h) * rr * 0.4); c.moveTo(x, 0); c.lineTo(x + Math.cos(m) * rr * 0.65, Math.sin(m) * rr * 0.65); c.stroke();
      for (let u = x + rr + 0.15; u < len; u += 0.2) { c.beginPath(); c.arc(u, 0, 0.035, 0, 7); c.fill(); } // chain
    },
    barbed(c, len, R, r) { // barbed wire round the limb
      for (const u of [len * 0.3, len * 0.72]) for (const ph of [0, Math.PI]) {
        c.beginPath(); for (let y = -R * 1.2; y <= R * 1.2; y += 0.03) c.lineTo(u + Math.sin(y * 14 + ph) * 0.06, y); c.stroke();
        for (let y = -R; y < R; y += 0.22) { c.beginPath(); c.moveTo(u - 0.08, y - 0.06); c.lineTo(u + 0.08, y + 0.06); c.moveTo(u + 0.08, y - 0.06); c.lineTo(u - 0.08, y + 0.06); c.stroke(); }
      }
    },
    flames(c, len, R, r, a) { // flames climbing from the far end
      accent(c, '255,120,20', a * 0.6); c.fillRect(len * 0.55, -R * 1.2, len * 0.45, R * 2.4); inkStyle(c, c._skin);
      for (let y = -R; y < R + 0.1; y += 0.16) {
        const l = len * (0.35 + r() * 0.45);
        c.beginPath(); c.moveTo(len, y - 0.08); c.quadraticCurveTo(len - l * 0.6, y - 0.12, len - l, y + (r() - 0.5) * 0.1);
        c.quadraticCurveTo(len - l * 0.5, y + 0.06, len, y + 0.09); c.stroke();
      }
    },
    waves(c, len, R, r, a) { // big curling waves over fish scales
      for (let u = 0.1; u < len; u += 0.16) for (let y = -R; y < R; y += 0.16) { c.beginPath(); c.arc(u + ((y / 0.16) % 2 ? 0.08 : 0), y, 0.07, 0, Math.PI); c.stroke(); }
      accent(c, '40,100,210', a); const x = len * 0.5;
      c.beginPath(); c.arc(x, 0, R * 0.7, Math.PI, Math.PI * 2.4); c.arc(x + R * 0.2, -R * 0.1, R * 0.35, Math.PI * 0.4, Math.PI * 2.2, true); c.fill();
      inkStyle(c, c._skin); c.beginPath(); c.arc(x, 0, R * 0.7, Math.PI, Math.PI * 2.4); c.stroke();
    },
    hoops(c, len, R, r) { // basketball, net and a crown
      const x = len * 0.55, rr = Math.min(R * 0.7, 0.3);
      c.beginPath(); c.arc(x, 0, rr, 0, 7); c.moveTo(x - rr, 0); c.lineTo(x + rr, 0); c.moveTo(x, -rr); c.lineTo(x, rr); c.stroke();
      c.beginPath(); c.arc(x - rr * 1.3, 0, rr * 1.05, -0.8, 0.8); c.arc(x + rr * 1.3, 0, rr * 1.05, Math.PI - 0.8, Math.PI + 0.8); c.stroke();
      const cx = x - rr - 0.25; c.beginPath(); c.moveTo(cx, -rr); c.lineTo(cx - 0.18, -rr * 0.9); c.lineTo(cx - 0.1, -rr * 0.3); c.lineTo(cx - 0.2, 0); c.lineTo(cx - 0.1, rr * 0.3); c.lineTo(cx - 0.18, rr * 0.9); c.lineTo(cx, rr); c.closePath(); c.fill();
    },
    dots(c, len, R, r) { // dotwork fading in, with a diamond
      for (let u = 0; u < len; u += 0.07) for (let y = -R; y < R; y += 0.07) if (r() < u / len * 0.9) { c.beginPath(); c.arc(u, y, 0.017, 0, 7); c.fill(); }
      const x = len * 0.35; c.beginPath(); c.moveTo(x - 0.25, 0); c.lineTo(x, -R * 0.8); c.lineTo(x + 0.25, 0); c.lineTo(x, R * 0.8); c.closePath(); c.stroke();
    },
    skull(c, len, R, r) {
      const x = len * 0.5, rr = Math.min(R * 0.75, 0.3);
      c.beginPath(); c.arc(x, -rr * 0.1, rr, Math.PI * 0.85, Math.PI * 2.15); c.lineTo(x + rr * 0.55, rr * 0.9); c.lineTo(x - rr * 0.55, rr * 0.9); c.closePath(); c.fill();
      const bg = c.fillStyle; c.globalCompositeOperation = 'destination-out';
      c.beginPath(); c.arc(x - rr * 0.38, -rr * 0.05, rr * 0.24, 0, 7); c.arc(x + rr * 0.38, -rr * 0.05, rr * 0.24, 0, 7); c.fill();
      c.beginPath(); c.moveTo(x, rr * 0.2); c.lineTo(x - 0.05, rr * 0.4); c.lineTo(x + 0.05, rr * 0.4); c.fill();
      for (let i = -2; i <= 2; i++) c.fillRect(x + i * rr * 0.2 - 0.015, rr * 0.6, 0.03, rr * 0.3);
      c.globalCompositeOperation = 'source-over'; c.fillStyle = bg;
      for (const sgn of [-1, 1]) { c.beginPath(); c.moveTo(x + sgn * rr, -rr * 0.6); c.lineTo(x + sgn * rr * 2, -R * 0.9); c.moveTo(x + sgn * rr, rr * 0.6); c.lineTo(x + sgn * rr * 2, R * 0.9); c.stroke(); }
    },
    feather(c, len, R, r) {
      c.beginPath(); c.moveTo(0.1, 0); c.quadraticCurveTo(len * 0.5, R * 0.2, len - 0.08, 0); c.stroke();
      for (let u = 0.2; u < len - 0.15; u += 0.045) {
        const w = Math.sin((u / len) * Math.PI) * R * 0.85, y0 = Math.sin(u / len * Math.PI) * R * 0.1;
        c.beginPath(); c.moveTo(u, y0); c.lineTo(u + 0.1, y0 - w); c.moveTo(u, y0); c.lineTo(u + 0.1, y0 + w * (r() < 0.12 ? 0.4 : 1)); c.stroke();
      }
    },
    lion(c, len, R, r) { // a lion head: mane rays round a face
      const x = len * 0.5, rr = Math.min(R * 0.55, 0.24);
      for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; c.beginPath(); c.moveTo(x + Math.cos(a) * rr, Math.sin(a) * rr); c.quadraticCurveTo(x + Math.cos(a + 0.3) * rr * 1.6, Math.sin(a + 0.3) * rr * 1.6, x + Math.cos(a + 0.1) * rr * 1.9, Math.sin(a + 0.1) * rr * 1.9); c.stroke(); }
      c.beginPath(); c.arc(x, 0, rr, 0, 7); c.stroke();
      c.beginPath(); c.arc(x - rr * 0.35, -rr * 0.35, 0.03, 0, 7); c.arc(x - rr * 0.35, rr * 0.35, 0.03, 0, 7); c.fill();
      c.beginPath(); c.moveTo(x + rr * 0.2, -rr * 0.15); c.lineTo(x + rr * 0.45, 0); c.lineTo(x + rr * 0.2, rr * 0.15); c.closePath(); c.fill();
    },
    cross(c, len, R, r) { // a cross with rays and beads
      const x = len * 0.5, h = Math.min(len * 0.35, 0.45), wd = Math.min(R * 0.6, 0.22);
      c.fillRect(x - h, -0.04, h * 2, 0.08); c.fillRect(x - h * 0.45, -wd, 0.08, wd * 2);
      for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; c.beginPath(); c.moveTo(x - h * 0.41 + Math.cos(a) * 0.14, Math.sin(a) * 0.14); c.lineTo(x - h * 0.41 + Math.cos(a) * 0.26, Math.sin(a) * 0.26); c.stroke(); }
      for (let u = 0.05; u < x - h; u += 0.09) { c.beginPath(); c.arc(u, Math.sin(u * 6) * R * 0.4, 0.03, 0, 7); c.fill(); }
    },
  };

  // Draw one tattoo on one segment. clip: the skin shape (Path2D) · a → b: the segment · R: its half width
  // the tattoo itself, in segment space: x along the limb from 0 to len, y across it (±R)
  function tatArt(c, t, len, R, skin, sleeve) {
    c._skin = skin; const al = inkStyle(c, skin), r = rng(t.seed);
    if (sleeve && t.from === 0 && t.to === 1) { // a full sleeve: filler shading and swirls behind the main piece
      c.globalAlpha = 0.22; c.fillRect(-0.2, -R * 1.3, len + 0.4, R * 2.6); c.globalAlpha = 1;
      for (let i = 0; i < len * 4; i++) { c.beginPath(); c.arc(r() * len, (r() * 2 - 1) * R, 0.05 + r() * 0.08, r() * 6, r() * 6 + 3.5); c.stroke(); }
    }
    c.translate(t.from * len, 0);
    (D[t.d] || D.tribal)(c, (t.to - t.from) * len, R, r, al);
  }

  /* Tattoos are made of dozens of tiny shapes, too many to redraw every frame on a phone. Each one is
     drawn once into a small picture (per design, limb length to 0.5 ft, and on-screen size), then
     reused: one clipped drawImage, stretched to the limb's current length. */
  const tatCache = new Map(), TAT_MAX = 600;
  function tatImage(t, len, R, skin, sleeve, ppu) {
    // limb length to 0.5 ft, on-screen size rounded UP to steps of 1.5× (so it's never blurry)
    const lq = Math.max(0.5, Math.round(len * 2) / 2), sq = Math.pow(1.5, Math.ceil(Math.log(ppu) / Math.log(1.5)));
    const key = t.seed + '|' + t.d + '|' + t.from + '|' + t.to + '|' + (sleeve ? 1 : 0) + '|' + R.toFixed(2) + '|' + skin + '|' + lq + '|' + sq.toFixed(2);
    let e = tatCache.get(key);
    if (e) { tatCache.delete(key); tatCache.set(key, e); return e; } // keep recently used ones
    const pad = 0.25, w = lq + pad * 2, h = R * 2.8 + pad * 2;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil(w * sq)); cv.height = Math.max(1, Math.ceil(h * sq));
    const x = cv.getContext('2d'); x.scale(sq, sq); x.translate(pad, h / 2);
    tatArt(x, t, lq, R, skin, sleeve);
    e = { cv, lq, pad, w, h };
    tatCache.set(key, e);
    if (tatCache.size > TAT_MAX) tatCache.delete(tatCache.keys().next().value);
    return e;
  }

  function tat(c, t, clip, a, b, R, skin, sleeve) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 0.05) return;
    c.save(); c.clip(clip);
    c.translate(a[0], a[1]); c.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
    const m = c.getTransform(), ppu = Math.max(1, Math.hypot(m.a, m.b));
    const e = tatImage(t, len, R, skin, sleeve, ppu), k = len / e.lq;
    if (e.cv.width && e.cv.height) c.drawImage(e.cv, -e.pad * k, -e.h / 2, e.w * k, e.h); // an empty one (tiny on screen) would throw and skip the frame
    c.restore();
  }

  /* ---------- gear: a band of color over part of a segment ---------- */
  function band(c, clip, a, b, R, u0, u1, color, cuffs) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 0.05) return;
    c.save(); c.clip(clip);
    c.translate(a[0], a[1]); c.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
    c.fillStyle = color; c.fillRect(u0 * len, -R * 1.6, (u1 - u0) * len, R * 3.2);
    c.fillStyle = 'rgba(255,255,255,.16)'; c.fillRect(u0 * len, -R * 0.55, (u1 - u0) * len, R * 0.3); // shine
    c.fillStyle = 'rgba(0,0,0,.28)';
    if (cuffs) for (const u of [u0, u1]) if (u > 0.001 && u < 0.999) c.fillRect(u * len - (u === u0 ? 0 : 0.06), -R * 1.6, 0.06, R * 3.2);
    c.restore();
  }

  /* ---------- hooks called from game.js drawPlayer (body units, y down) ---------- */
  // arm: side = which arm on screen, already flipped for players facing away
  function arm(c, pd, side, upper, fore, delt, sh, el, wr, Ru, Rf, skin, col, s) {
    const L = lookOf(pd);
    if (s > 3.2) {
      const u = L.ink['upper' + side], f = L.ink['fore' + side], d = L.ink['delt' + side];
      if (u) { const cl = new Path2D(); cl.addPath(upper); if (d) cl.addPath(delt); tat(c, u, cl, sh, el, Ru, skin, true); }
      if (f) tat(c, f, fore, el, wr, Rf, skin, true);
    }
    const gc = gearCol(L, col);
    if (L.gear.includes('arm-sleeve') && L.gearSide.arm === side) { band(c, upper, sh, el, Ru, 0.45, 1, gc, true); band(c, fore, el, wr, Rf, 0, 0.9, gc, true); }
    if (L.gear.includes('bicep-band') && L.gearSide.band === side) band(c, upper, sh, el, Ru, 0.42, 0.56, gc, false);
    if (L.gear.includes('wristbands')) band(c, fore, el, wr, Rf, 0.74, 0.92, L.gearPick === '#f2f2f2' || L.gearPick === '#141414' ? L.gearPick : col.trim, false);
  }
  function leg(c, pd, side, thigh, calf, hip, knee, ank, Rt, Rc, skin, col, s) {
    const L = lookOf(pd);
    if (s > 3.2) {
      const t = L.ink['thigh' + side], k = L.ink['calf' + side];
      if (t) tat(c, t, thigh, hip, knee, Rt, skin, true);
      if (k) tat(c, k, calf, knee, ank, Rc, skin, true);
    }
    const gc = gearCol(L, col), mine = L.gearSide.leg === side;
    if (mine && L.gear.includes('leg-sleeve')) { band(c, thigh, hip, knee, Rt, 0.5, 1, gc, true); band(c, calf, knee, ank, Rc, 0, 0.86, gc, true); }
    if (mine && L.gear.includes('knee-sleeve')) { band(c, thigh, hip, knee, Rt, 0.72, 1, gc, true); band(c, calf, knee, ank, Rc, 0, 0.3, gc, true); }
    if (mine && L.gear.includes('calf-sleeve')) band(c, calf, knee, ank, Rc, 0.12, 0.86, gc, true);
  }
  // neck and the shoulders / chest the tank top leaves bare (drawn before the jersey goes on)
  function torso(c, pd, torsoPath, neckPath, T, B, w, skin, s) {
    const L = lookOf(pd);
    if (s < 3.2) return;
    const n = L.ink.neck, ch = L.ink.chest;
    if (n) tat(c, { ...n, from: 0.15, to: 0.95 }, neckPath, [0, -(T + 2.25 * B.tv)], [0, -(T + 2.745 * B.tv + B.neckLen)], B.neck, skin, false);
    if (ch) for (const sd of [-1, 1]) tat(c, { ...ch, seed: ch.seed + sd, from: 0, to: 1 }, torsoPath,
      [sd * 0.35 * w, -(T + 2.65 * B.tv)], [sd * 1.08 * w, -(T + 1.45 * B.tv)], 0.42, skin, true);
  }
  // headband round the forehead (on top of the hair)
  function head(c, pd, hv, hr, col, facing) {
    const L = lookOf(pd); if (!L.gear.includes('headband')) return;
    const gc = gearCol(L, col);
    c.save(); c.beginPath(); c.ellipse(0, -hv, hr * 1.06, hr * 1.1, 0, 0, 7); c.clip();
    c.fillStyle = gc; c.fillRect(-hr * 1.2, -hv - hr * 0.62, hr * 2.4, hr * 0.3);
    c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(-hr * 1.2, -hv - hr * 0.6, hr * 2.4, hr * 0.07);
    c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(-hr * 1.2, -hv - hr * 0.36, hr * 2.4, hr * 0.04);
    if (facing) { c.fillStyle = gc === col.trim ? col.jersey : col.trim; c.fillRect(-hr * 0.12, -hv - hr * 0.56, hr * 0.24, hr * 0.18); } // logo
    c.restore();
  }
  // portraits (team select, lineups): headband and neck ink
  function portrait(c, pd, cx, hy, hw, hh, col, neckY, neckW, neckH, part) {
    const L = lookOf(pd);
    if (part === 'neck' && L.ink.neck) {
      c.save(); c.beginPath(); c.rect(cx - neckW / 2, neckY, neckW, neckH); c.clip();
      c.translate(cx - neckW / 2, neckY + neckH * 0.45); c.scale(neckW / 1.2, neckW / 1.2);
      c._skin = pd.skin; inkStyle(c, pd.skin); (D[L.ink.neck.d] || D.script)(c, 1.2, 0.35, rng(L.ink.neck.seed), 0.8);
      c.restore();
    }
    if (part === 'head' && L.gear.includes('headband')) {
      const gc = gearCol(L, col);
      c.save(); c.beginPath(); c.ellipse(cx, hy, hw * 1.05, hh * 1.05, 0, 0, 7); c.clip();
      c.fillStyle = gc; c.fillRect(cx - hw * 1.2, hy - hh * 0.6, hw * 2.4, hh * 0.24);
      c.fillStyle = 'rgba(255,255,255,.2)'; c.fillRect(cx - hw * 1.2, hy - hh * 0.58, hw * 2.4, hh * 0.05);
      c.fillStyle = gc === col.trim ? col.jersey : col.trim; c.fillRect(cx - hw * 0.12, hy - hh * 0.56, hw * 0.24, hh * 0.15);
      c.restore();
    }
  }

  window.INK = {
    designs: DESIGNS, gear: GEAR, covers: COVER, of: lookOf, arm, leg, torso, head, portrait,
    list: () => `Coverage: ${COVER.join(', ')}\nDesigns: ${DESIGNS.join(', ')}\nGear: ${GEAR.join(', ')}`,
  };
})();
