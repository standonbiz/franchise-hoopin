/* ============================================================
   FRANCHISE HOOPIN — hairstyles: original flat vector hair, drawn in code.
   Every style is built from a few numbers (how thick it sits on top and at the sides, how far
   down it comes, the texture of its edge, the shape of the hairline) plus a few extras (buns,
   ponytails, puffs, braids, cornrow and wave lines). Flat fill, a thin outline in a darker shade
   of the hair color, one soft highlight. There's a front picture and a back-of-head picture,
   and it narrows and slides as he turns. No sway.

   The head is a circle of radius 1 here (y points down, 0 = the head's center); draw() scales it
   to the real head.

   Hair colors: only these four — black, blonde, brown, red.
   Pick a style or color yourself in teams.js:
       { name: 'J. Kincaid', ..., hair: 'long-locs', hairColor: 'red' }
   Leave "hair" out and the league hands the styles out so every one is in use.
   HAIR.list() in the browser console prints every style id.
   ============================================================ */
(() => {
  const COLORS = { black: '#1b1512', blonde: '#e6c383', brown: '#74592a', red: '#972701' };
  const PAL = Object.values(COLORS);

  // ---- color helpers ----
  const rgb = c => { const n = parseInt(String(c).slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const hex = a => '#' + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
  const lum = c => { const [r, g, b] = rgb(String(c || '#888888')); return (r * 0.3 + g * 0.59 + b * 0.11) / 255; };
  const hash = s => { let h = 7; for (const c of String(s)) h = (h * 131 + c.charCodeAt(0)) % 1000003; return h; };
  const rnd = k => { const v = Math.sin(k * 12.9898 + 4.1) * 43758.5453; return v - Math.floor(v); };
  function nearest(c) { // any color → the closest of the four
    if (COLORS[c]) return COLORS[c];
    if (!/^#[0-9a-f]{6}/i.test(String(c))) return null;
    const a = rgb(c); let best = PAL[0], bd = 1e9;
    for (const p of PAL) { const b = rgb(p), d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2; if (d < bd) { bd = d; best = p; } }
    return best;
  }

  /* ---- the styles ----
     th / ts: how thick the hair sits above the head on top / at the sides (head radii)
     A:       how far round the head the outline comes, in degrees from the top (90 = ear level)
     len:     long hair hangs to this height below the head's center (none = short)
     flare:   how much long hair widens toward its ends
     tex:     the edge: [kind, bumps, size] — 'curl' scallops, 'spike' points, 'wave', 'loc' strands
     hl:      the hairline: [kind, height, curve, (bumps, size)] — 'arc' (y = -height + curve·x²),
              'bangs' (a fringe that comes down to -height), 'side' (swept to one side), 'part'
              (center part, curtains), with an optional 'zig' or 'curl' edge
     sb:      how low the sideburns come (short styles)
     flat:    squares off the top (flat-top, box)
     ext:     extras — bun, manbun, tail (ponytail), pigtails, puffs, braids, rows (cornrows),
              waves, locs (strand lines), streak (a lighter streak), shave (sides buzzed)
     soft:    a buzz-length cut: lighter, no outline
     pool:    who gets it when styles are handed out: 'coily', 'straight' or 'any' */
  const STYLES = [
    // ---- short ----
    { id: 'buzz', name: 'Buzz cut', th: 0.04, ts: 0.03, A: 100, hl: ['arc', 0.62, 0.2], soft: true, pool: 'any' },
    { id: 'crew', name: 'Crew cut', th: 0.14, ts: 0.05, A: 102, hl: ['arc', 0.56, 0.18], pool: 'any' },
    { id: 'caesar', name: 'Caesar', th: 0.12, ts: 0.06, A: 104, hl: ['bangs', 0.5, 0.1], pool: 'any' },
    { id: 'edge-up', name: 'Edge-up', th: 0.1, ts: 0.04, A: 100, hl: ['arc', 0.6, 0.12], sharp: true, pool: 'coily' },
    { id: 'waves', name: '360 waves', th: 0.07, ts: 0.04, A: 102, hl: ['arc', 0.6, 0.15], ext: { waves: 4 }, pool: 'coily' },
    { id: 'spiky', name: 'Spiky', th: 0.24, ts: 0.08, A: 106, tex: ['spike', 11, 0.22], hl: ['arc', 0.5, 0.2, 'zig', 5, 0.14], pool: 'straight' },
    { id: 'flat-top', name: 'Flat-top', th: 0.62, ts: 0.04, A: 100, flat: 0.9, hl: ['arc', 0.62, 0.12], sharp: true, pool: 'coily' },
    { id: 'curly-crop', name: 'Curly crop', th: 0.22, ts: 0.08, A: 104, tex: ['curl', 13, 0.09], hl: ['arc', 0.55, 0.18, 'curl', 6, 0.08], pool: 'coily' },
    { id: 'mohawk', name: 'Mohawk', th: 0.04, ts: 0.03, A: 100, hl: ['arc', 0.62, 0.2], soft: true, ext: { hawk: 'spike' }, pool: 'straight' },
    // ---- big ----
    { id: 'afro', name: 'Afro', th: 0.72, ts: 0.48, A: 128, tex: ['curl', 17, 0.08], hl: ['arc', 0.55, 0.16, 'curl', 7, 0.06], pool: 'coily' },
    { id: 'high-top', name: 'High-top', th: 0.95, ts: 0.12, A: 104, flat: 0.75, tex: ['curl', 15, 0.05], hl: ['arc', 0.6, 0.12], pool: 'coily' },
    // ---- medium ----
    // ---- long ----
    { id: 'long-hair', name: 'Long hair', th: 0.16, ts: 0.12, A: 104, len: 1.75, flare: 0.1, hl: ['part', 0.78, 0.5], pool: 'straight' },
    { id: 'long-wavy', name: 'Long wavy', th: 0.2, ts: 0.16, A: 104, len: 1.6, flare: 0.2, tex: ['wave', 14, 0.04], hl: ['side', 0.62, 0.3], ext: { part: 0.4 }, pool: 'straight' },
    { id: 'long-locs', name: 'Long locs', th: 0.2, ts: 0.16, A: 104, len: 1.65, flare: 0.14, tex: ['loc', 8, 0.08], hl: ['arc', 0.6, 0.15], ext: { locs: 7 }, pool: 'coily' },
  ];
  // picture styles cut from "hair unique.psd" (hairpics.js): shade maps tinted to any of the four colors
  const PICS = window.HAIRPICS || {};
  for (const [id, P] of Object.entries(PICS)) STYLES.push({ id, name: P.name, pic: P, pool: P.pool });
  const BY = {}; for (const s of STYLES) BY[s.id] = s;

  // ---- picture styles: load, tint (cached per style, color and side) and keep smaller copies ----
  const picImg = {};
  for (const [id, P] of Object.entries(PICS)) for (const side of ['front', 'back', 'over']) {
    if (!P[side]) continue;
    const im = new Image(); im.src = P[side]; picImg[id + side] = im;
  }
  const tintCache = new Map();
  function tinted(id, side, col) {
    const key = id + side + col;
    let t = tintCache.get(key); if (t) return t;
    const im = picImg[id + side]; if (!im || !im.complete || !im.naturalWidth) return null;
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(im, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height), a = d.data, C = rgb(col);
    // a print (leopard) on black hair: the spots go warm gray so they still show
    const S0 = BY[id], shine = (S0 && S0.pic.shine) ?? 0.55, spot = S0 && S0.pic.pattern && lum(col) < 0.3 ? rgb('#8a7a6e') : null;
    for (let i = 0; i < a.length; i += 4) {
      if (!a[i + 3]) continue;
      const s = a[i] / 127.5; // 1 = the hair color, under 1 = shadow, over 1 = shine
      if (spot) { for (let k = 0; k < 3; k++) a[i + k] = s < 1 ? C[k] + (spot[k] - C[k]) * (1 - s) : C[k] + (255 - C[k]) * (s - 1) * 0.55; continue; }
      for (let k = 0; k < 3; k++) a[i + k] = s <= 1 ? C[k] * (0.25 + 0.75 * s) : C[k] + (255 - C[k]) * (s - 1) * shine;
    }
    x.putImageData(d, 0, 0);
    // halved copies so tiny heads on the court don't shimmer
    const mips = [c];
    while (mips[mips.length - 1].width > 24) {
      const p = mips[mips.length - 1], h = document.createElement('canvas');
      h.width = Math.max(1, p.width >> 1); h.height = Math.max(1, p.height >> 1);
      const hx = h.getContext('2d'); hx.imageSmoothingQuality = 'high'; hx.drawImage(p, 0, 0, h.width, h.height); mips.push(h);
    }
    tintCache.set(key, t = mips); return t;
  }
  // draws a picture style in head units (the caller has already moved/scaled to the head)
  function drawPic(ctx, S, H, back, px, side) {
    const P = S.pic, mips = tinted(S.id, side || (back ? 'back' : 'front'), H.col); if (!mips) return;
    let lv = 0; while (lv < mips.length - 1 && P.u / (1 << (lv + 1)) >= (px || 40) * 1.1) lv++;
    const im = mips[lv], k = 1 << lv, w = im.width * k / P.u, h = im.height * k / P.u;
    ctx.save();
    if (back) ctx.scale(-1, 1); // from behind, the picture is mirrored
    ctx.drawImage(im, -P.ox / P.u, -P.oy / P.u, w, h);
    ctx.restore();
  }

  // ---- building the outlines (head radius 1, y down) ----
  const D2R = Math.PI / 180;
  function edgeTex(tex, phi, i) { // extra radius from the edge texture at angle phi (0 = top)
    if (!tex) return 0;
    const [k, n, a, jit] = tex, u = (phi / Math.PI + 1) * n / 2; // bumps along the edge
    const j = jit ? 0.55 + 0.9 * rnd(Math.floor(u) + 3) : 1;
    if (k === 'curl') return a * j * Math.pow(Math.abs(Math.sin(u * Math.PI)), 0.55);
    if (k === 'spike') return a * j * Math.pow(1 - Math.abs(Math.cos(u * Math.PI)), 1.6);
    if (k === 'wave') return a * Math.sin(u * Math.PI * 2);
    if (k === 'loc') return a * 0.4 * Math.pow(Math.abs(Math.sin(u * Math.PI)), 0.5);
    return 0;
  }
  function radius(S, phi) {
    const c = Math.cos(phi), top = Math.max(0, c);
    let th = S.ts + (S.th - S.ts) * top * top;
    if (S.lift) th += S.lift * Math.exp(-((phi + 0.35) ** 2) / 0.12) * 0.5; // a front lift (quiff, pompadour)
    let R = 1 + th;
    if (S.flat) { // a box: flat top, straight sides, slightly rounded corners
      const top = 1 + S.th * S.flat, wall = 1 + S.ts + 0.05, s = Math.abs(Math.sin(phi));
      const box = Math.min(c > 0.01 ? top / c : 99, s > 0.01 ? wall / s : 99);
      const corner = Math.hypot(wall, top) * 0.94; // shave the corners a touch
      R = Math.min(box, corner);
    }
    return R + edgeTex(S.tex, phi);
  }
  function outerArc(S, A, n = 72) {
    const pts = [];
    for (let i = 0; i <= n; i++) { const phi = -A + 2 * A * i / n, R = radius(S, phi); pts.push([Math.sin(phi) * R, -Math.cos(phi) * R]); }
    return pts;
  }
  // the hairline across the forehead, from x = +x0 to -x0
  function hairline(S, side) {
    const [k, h, c, ek, en, ea] = S.hl, x0 = 0.9, pts = [], n = 36;
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 - 2 * x0 * t, ax = Math.abs(x);
      let y;
      if (k === 'arc') y = -h + c * x * x;
      else if (k === 'bangs') y = -h + c * x * x + (ax > 0.78 ? (ax - 0.78) * 2.2 : 0);
      else if (k === 'side') { const s = x * side; y = -h + c * (s + 0.9) * 0.55 - 0.05 + 0.18 * x * x; }
      else if (k === 'part') y = -h + c * Math.pow(ax, 0.75) + (ax > 0.75 ? (ax - 0.75) * 1.5 : 0);
      else y = -h;
      if (ek) { // a jagged or curly front edge
        const u = t * en;
        if (ek === 'zig') y += ea * Math.pow(1 - Math.abs(Math.cos(u * Math.PI)), 1.4);
        if (ek === 'curl') y += ea * Math.pow(Math.abs(Math.sin(u * Math.PI)), 0.6);
      }
      pts.push([x, Math.min(y, 0.25)]);
    }
    return pts;
  }
  // a style's front and back outlines, built once per side it's parted to
  const CACHE = {};
  function shapes(S, side) {
    const key = S.id + side; if (CACHE[key]) return CACHE[key];
    const A = S.A * D2R, arc = outerArc(S, A), L = arc[0], Rr = arc[arc.length - 1];
    let front, back;
    if (S.len) { // long: the sides fall straight down to len, the ends follow the texture
      const W = Rr[0] + S.flare, yb = S.len, xin = 0.8;
      const ends = (xa, xb) => { const pts = [], n = 10; for (let i = 0; i <= n; i++) { const x = xa + (xb - xa) * i / n; pts.push([x, yb + edgeTex(S.tex ? [S.tex[0], 3, S.tex[2] * 1.4] : null, x * 3, i) * (S.tex && S.tex[0] === 'spike' ? 1 : 0.6)]); } return pts; };
      const hl = hairline(S, side), top = hl[0][1];
      front = [[-W, yb], ...arc, [W, yb], ...ends(W, xin), [xin, Math.max(top + 0.1, 0.35)], [0.9, top + 0.05], ...hl, [-0.9, top + 0.05], [-xin, Math.max(top + 0.1, 0.35)], ...ends(-xin, -W)];
      back = [[-W, yb], ...arc, [W, yb], ...ends(W, -W)];
    } else {
      const sb = S.sb ?? 0.18, hl = hairline(S, side);
      front = [[-0.94, sb], ...arc, [0.94, sb], [0.93, hl[0][1] + 0.08], ...hl, [-0.93, hl[hl.length - 1][1] + 0.08]];
      const nape = []; for (let i = 0; i <= 12; i++) { const x = Rr[0] - 2 * Rr[0] * i / 12; nape.push([x * 0.94, Math.max(0.42, Rr[1] - 0.05) + 0.12 * (1 - (x / Rr[0]) ** 2)]); }
      back = [...arc, ...nape];
    }
    return (CACHE[key] = { front: toPath(front), back: toPath(back), arc });
  }
  function toPath(pts) { const p = new Path2D(); pts.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); p.closePath(); return p; }
  const circlePath = (x, y, r, sx = 1, sy = 1) => { const p = new Path2D(); p.ellipse(x, y, r * sx, r * sy, 0, 0, Math.PI * 2); return p; };
  function curlBall(x, y, r, n = 9, a = 0.18) { // a round clump with a curly edge (buns, puffs)
    const p = new Path2D();
    for (let i = 0; i <= 48; i++) { const t = i / 48 * Math.PI * 2, rr = r * (1 + a * Math.pow(Math.abs(Math.sin(t * n / 2)), 0.6)); i ? p.lineTo(x + Math.cos(t) * rr, y + Math.sin(t) * rr) : p.moveTo(x + Math.cos(t) * rr, y + Math.sin(t) * rr); }
    p.closePath(); return p;
  }
  function drop(x0, y0, x1, y1, w0, w1) { // a tapered strand from (x0,y0) to (x1,y1), round ends
    const p = new Path2D(), a = Math.atan2(y1 - y0, x1 - x0), nx = -Math.sin(a), ny = Math.cos(a);
    p.moveTo(x0 + nx * w0, y0 + ny * w0);
    p.quadraticCurveTo((x0 + x1) / 2 + nx * (w0 + w1) * 0.75, (y0 + y1) / 2 + ny * (w0 + w1) * 0.75, x1 + nx * w1, y1 + ny * w1);
    p.arc(x1, y1, w1, a + Math.PI / 2, a - Math.PI / 2, true);
    p.quadraticCurveTo((x0 + x1) / 2 - nx * (w0 + w1) * 0.75, (y0 + y1) / 2 - ny * (w0 + w1) * 0.75, x0 - nx * w0, y0 - ny * w0);
    p.arc(x0, y0, w0, a - Math.PI / 2, a + Math.PI / 2, true);
    p.closePath(); return p;
  }
  function braid(x0, y0, x1, y1, w) { // a plaited braid: a chain of overlapping lobes
    const p = new Path2D(), n = 9; // overlapping lobes, alternating a little side to side
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, ww = w * (1 - t * 0.3), x = x0 + (x1 - x0) * t + (i % 2 ? 1 : -1) * ww * 0.25, y = y0 + (y1 - y0) * t; p.moveTo(x + ww, y); p.ellipse(x, y, ww, ww * 1.05, 0, 0, Math.PI * 2); }
    return p;
  }

  // ---- who wears what ----
  function assign(teams) {
    const pools = { dark: STYLES.filter(s => s.pool !== 'straight'), light: STYLES.filter(s => s.pool !== 'coily') };
    const n = { dark: 0, light: 0 };
    for (const t of teams) for (const pd of t.players) {
      if (pd.hair && BY[pd.hair]) continue;
      const k = lum(pd.skin || '#8d5a3b') < 0.42 ? 'dark' : 'light', P = pools[k];
      pd._hair = P[(n[k]++ * 7 + 3) % P.length].id;
    }
  }
  function of(pd) {
    const key = pd.hair + '|' + pd.hairColor + '|' + pd._hair;
    if (pd._hairC && pd._hairC.key === key) return pd._hairC;
    const st = BY[pd.hair] || BY[pd._hair] || STYLES[hash(pd.name) % STYLES.length];
    let col = pd.hairColor && nearest(pd.hairColor);
    if (!col) {
      const h = hash(pd.name + 'hair') % 100, dark = lum(pd.skin || '#8d5a3b') < 0.42;
      col = dark ? (h < 72 ? COLORS.black : h < 90 ? COLORS.brown : h < 96 ? COLORS.blonde : COLORS.red)
                 : (h < 34 ? COLORS.black : h < 66 ? COLORS.brown : h < 88 ? COLORS.blonde : COLORS.red);
    }
    const side = hash(pd.name + 'part') % 2 ? 1 : -1;
    return (pd._hairC = { key, st, col, side, line: mix(col, '#000000', 0.45), hi: mix(col, '#ffffff', col === COLORS.black ? 0.22 : 0.3) });
  }

  /* draw(ctx, player, head center x/y, head radius, y-stretch, yaw, layer, head radius in screen pixels)
       yaw: 0 = facing us, PI = his back to us, + = turned to our right.
       layer: 'back' = what hangs behind his head (ponytail, pigtails, a bun behind) — call it before
       his head and body; 'after' = the rest, over the head; 'over' = strands that hang in front of
       the face (a few picture styles) — call it after the face. */
  function draw(ctx, pd, cx, cy, r, sy, yaw, layer, px) {
    const H = of(pd), S = H.st, E = S.ext || {};
    yaw = yaw || 0;
    const back = Math.cos(yaw) < -0.15, sn = Math.sin(yaw);
    const kx = 0.8 + 0.2 * Math.abs(Math.cos(yaw)), shift = sn * 0.12 * (back ? -1 : 1);
    const lw = Math.max(0.045, 1.1 / Math.max(4, px || r * 20));
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(r * kx, r * (sy || 1)); ctx.translate(shift / kx, 0);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.lineWidth = lw;
    const paint = (p, fill = H.col, line = H.line) => { ctx.fillStyle = fill; ctx.fill(p); if (line) { ctx.strokeStyle = line; ctx.stroke(p); } };
    const side = H.side * (back ? -1 : 1);

    // the parts behind the head: front view only (from the back they hang over him)
    const behind = () => {
      if (E.tail) { const t = sn > 0.2 ? -1 : 1; paint(drop(0.55 * t, -0.55, 1.18 * t, 0.75, 0.24, 0.13)); }
      if (E.bun === 'back') paint(curlBall(0.18 * (sn > 0.2 ? -1 : 1), -1.2, 0.3, 8, 0.12));
      if (E.pigtails) for (const s of [-1, 1]) paint(drop(0.92 * s, -0.1, 1.32 * s, 1.05, 0.2, 0.12));
      if (E.braids) for (const s of [-1, 1]) { const b = braid(0.9 * s, 0.1, 1.0 * s, 1.75, 0.16); paint(b); }
    };
    if (S.pic) {
      if (layer === 'after') drawPic(ctx, S, H, back, px);
      else if (layer === 'over' && !back && S.pic.over) drawPic(ctx, S, H, false, px, 'over'); // strands in front of the face
      ctx.restore(); return;
    }
    if (layer === 'over') { ctx.restore(); return; }
    if (layer === 'back') { if (!back) behind(); ctx.restore(); return; }

    const sh = shapes(S, side);
    // things that sit on top of the head
    if (E.bun === 'top') paint(curlBall(0, -1.32, 0.34, 9, 0.1));
    if (E.bun === 'puff') paint(curlBall(0, -1.42, 0.5, 13, 0.14));
    if (E.puffs) for (const s of [-1, 1]) paint(curlBall(0.72 * s, -0.98, 0.36, 10, 0.12));
    if (back && E.bun === 'back') paint(curlBall(0, -0.55, 0.32, 8, 0.12));

    // the main shape
    if (S.soft) { ctx.globalAlpha = 0.6; ctx.fillStyle = H.col; ctx.fill(back ? sh.back : sh.front); ctx.globalAlpha = 1; }
    else paint(back ? sh.back : sh.front);
    if (E.shave) { // buzzed sides: a lighter band under the top
      ctx.save(); ctx.clip(back ? sh.back : sh.front); ctx.globalAlpha = 0.5; ctx.fillStyle = mix(H.col, '#c9a27e', 0.35);
      ctx.fillRect(-2, -0.62, 0.62, 2); ctx.fillRect(1.38, -0.62, 0.62, 2); ctx.restore();
    }
    if (E.hawk) { // a strip down the middle
      const p = new Path2D(), n = 24;
      for (let i = 0; i <= n; i++) {
        const phi = -0.62 + 1.24 * i / n, bump = E.hawk === 'spike' ? 0.3 * Math.pow(1 - Math.abs(Math.cos(i / n * 5 * Math.PI)), 1.5) : 0.1 * Math.pow(Math.abs(Math.sin(i / n * 6 * Math.PI)), 0.6);
        const R = 1.38 + bump; p[i ? 'lineTo' : 'moveTo'](Math.sin(phi) * R * 0.42, -Math.cos(phi) * R);
      }
      p.lineTo(0.24, -0.6); p.quadraticCurveTo(0, -0.66, -0.24, -0.6); p.closePath(); paint(p);
    }
    // lines on the hair
    ctx.strokeStyle = H.line; ctx.lineWidth = lw * 0.9;
    if (E.rows) for (let i = 0; i < E.rows; i++) { // cornrows: from the hairline back over the top
      const x = -0.62 + 1.24 * i / (E.rows - 1); ctx.beginPath();
      if (back) { ctx.moveTo(x * 1.1, -0.95); ctx.quadraticCurveTo(x * 1.05, -0.2, x * 0.9, 0.45); }
      else { ctx.moveTo(x, -0.58 + 0.12 * x * x); ctx.quadraticCurveTo(x * 1.05, -0.95, x * 0.95, -1.04); }
      ctx.stroke();
    }
    if (E.waves) { ctx.save(); ctx.clip(back ? sh.back : sh.front); for (let i = 1; i <= E.waves; i++) { ctx.beginPath(); ctx.ellipse(0, back ? -0.2 : -1.05, i * 0.26, i * 0.17, 0, 0, Math.PI * 2); ctx.stroke(); } ctx.restore(); }
    if (E.lines && !back) for (let i = 0; i < E.lines; i++) { const x = (-0.4 + 0.8 * i / Math.max(1, E.lines - 1)) * (1 + (S.lift || 0) * 0.3); ctx.beginPath(); ctx.moveTo(x * 0.9, -0.66); ctx.quadraticCurveTo(x, -1.0 - (S.lift || 0) * 0.3, x * 1.1, -1.08 - (S.lift || 0) * 0.25); ctx.stroke(); }
    if (E.lines && back) for (let i = 0; i < E.lines; i++) { const x = -0.5 + i * 0.5; ctx.beginPath(); ctx.moveTo(x, -1.0); ctx.quadraticCurveTo(x * 0.6, -0.4, x * 0.3, 0.2); ctx.stroke(); }
    if (E.part && !back) { const x = 0.42 * side; ctx.beginPath(); ctx.moveTo(x, -0.62); ctx.quadraticCurveTo(x * 1.05, -0.95, x * 1.15, -1.12); ctx.stroke(); }
    if (E.locs) { // strand lines down long locs
      ctx.save(); ctx.clip(back ? sh.back : sh.front);
      for (let i = 0; i < E.locs; i++) { const x = -1.1 + 2.2 * (i + 0.5) / E.locs; ctx.beginPath(); ctx.moveTo(x * 0.6, -1.0); ctx.quadraticCurveTo(x * 1.05, 0, x * 1.1, (S.len || 0.6) + 0.2); ctx.stroke(); }
      ctx.restore();
    }
    if (S.twist) { ctx.save(); ctx.clip(sh.front); for (let i = 0; i < 6; i++) { const x = -0.75 + i * 0.3; ctx.beginPath(); ctx.moveTo(x, -0.6); ctx.lineTo(x * 1.15, -1.25); ctx.stroke(); } ctx.restore(); }
    // from the back: whatever hangs behind, now over his back
    if (back) {
      if (E.tail) paint(drop(0, -0.3, 0.05, 1.35, 0.26, 0.14));
      if (E.pigtails) for (const s of [-1, 1]) paint(drop(0.75 * s, 0.1, 1.05 * s, 1.15, 0.2, 0.12));
      if (E.braids) for (const s of [-1, 1]) paint(braid(0.55 * s, 0.2, 0.62 * s, 1.75, 0.16));
    }
    // one soft highlight on the top-left
    if (!S.soft) {
      ctx.save(); ctx.clip(back ? sh.back : sh.front);
      ctx.strokeStyle = H.hi; ctx.globalAlpha = 0.75; ctx.lineWidth = Math.max(lw * 1.6, 0.07);
      const R = 1 + S.th * 0.55; ctx.beginPath(); ctx.arc(0, 0, R * 0.92, -Math.PI / 2 - 0.95, -Math.PI / 2 - 0.4); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  window.HAIR = {
    styles: STYLES, colors: COLORS, assign, of, draw,
    list: () => STYLES.map(s => `${s.id} — ${s.name}`).join('\n'),
  };
})();
