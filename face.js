/* ============================================================
   FRANCHISE HOOPIN — faces, drawn in code: bold black-outlined eyes, block eyebrows, a small
   triangle nose and a flat line mouth.
   3 eye types × 3 brow types = 9 faces. Brows take the hair color (darkened).

   Pick them yourself in teams.js, or leave them out and each player gets a mix from his name:
       { name: 'J. Kincaid', ..., eyes: 'sleepy', brows: 'arch' }
   eyes:  sharp, sleepy              brows: slant, arch, flat
   FACE.list() in the browser console prints them.
   ============================================================ */
(() => {
  const EYES = ['sharp', 'sleepy'];
  const BROWS = ['slant', 'arch', 'flat'];
  const INK = '#111111', WHITE = '#ffffff';
  const hash = s => { let h = 7; for (const c of String(s)) h = (h * 131 + c.charCodeAt(0)) % 1000003; return h; };
  const rgb = c => { const n = parseInt(String(c).slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const hex = a => '#' + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };

  function of(pd) {
    const key = pd.eyes + '|' + pd.brows + '|' + pd.beard;
    if (pd._face && pd._face.key === key && EYES.includes(pd._face.eye)) return pd._face;
    const h = hash(pd.name || '');
    const eye = EYES.includes(pd.eyes) ? pd.eyes : EYES[h % EYES.length];
    const brow = BROWS.includes(pd.brows) ? pd.brows : BROWS[(h >> 3) % 3];
    // facial hair: about half the league is clean-shaven
    const beard = BEARDS.includes(pd.beard) || pd.beard === 'none' ? pd.beard
      : ((h >> 5) % 100 < 45 ? 'none' : BEARDS[(h >> 9) % BEARDS.length]);
    return (pd._face = { key, eye, brow, beard, blinkAt: (h % 97) / 10 });
  }

  /* ---------- facial hair, in face coordinates (head radii, y down, 0 = eye line-ish) ---------- */
  const BEARDS = ['stubble', 'mustache', 'handlebar', 'horseshoe', 'goatee', 'chin-beard', 'soul-patch', 'chin-strap', 'short-beard', 'full-beard'];

  // the jaw below an inner edge that runs from the sideburns (±sx, top) down to the chin (0, chinY);
  // whatever spills past the head is clipped off
  function jaw(sx, top, chinY) {
    const p = new Path2D();
    p.moveTo(-1.3, top); p.lineTo(-sx, top); p.bezierCurveTo(-sx + 0.02, 0.55, -0.45, chinY, 0, chinY);
    p.bezierCurveTo(0.45, chinY, sx - 0.02, 0.55, sx, top); p.lineTo(1.3, top); p.lineTo(1.3, 1.4); p.lineTo(-1.3, 1.4); p.closePath();
    return p;
  }
  // a band hugging the jawline: everything outside a circle of radius rin, below the sideburn tops
  function strap(rin, a0) {
    const p = new Path2D(), n = 24;
    p.moveTo(1.3, 0.04 + rin * Math.sin(a0));
    for (let i = 0; i <= n; i++) { const a = a0 + (Math.PI - 2 * a0) * i / n; p.lineTo(rin * Math.cos(a), 0.04 + rin * Math.sin(a)); }
    p.lineTo(-1.3, 0.04 + rin * Math.sin(a0)); p.lineTo(-1.3, 1.4); p.lineTo(1.3, 1.4); p.closePath();
    return p;
  }
  function stache(curl) {
    const p = new Path2D();
    p.moveTo(-0.31, 0.57); p.quadraticCurveTo(-0.17, 0.44, 0, 0.47); p.quadraticCurveTo(0.17, 0.44, 0.31, 0.57);
    p.quadraticCurveTo(0.15, 0.59, 0, 0.565); p.quadraticCurveTo(-0.15, 0.59, -0.31, 0.57); p.closePath();
    if (curl) for (const s of [-1, 1]) { // handlebar: the tips curl up
      p.moveTo(s * 0.26, 0.52); p.quadraticCurveTo(s * 0.4, 0.6, s * 0.46, 0.45); p.quadraticCurveTo(s * 0.47, 0.41, s * 0.43, 0.42);
      p.quadraticCurveTo(s * 0.41, 0.53, s * 0.3, 0.57); p.closePath();
    }
    return p;
  }
  const chin = (y, w, h) => { const p = new Path2D(); p.ellipse(0, y, w, h, 0, 0, Math.PI * 2); return p; };
  const bar = (x0, y0, x1, y1, w) => { const p = new Path2D(); p.moveTo(x0 - w, y0); p.lineTo(x0 + w, y0); p.lineTo(x1 + w, y1); p.lineTo(x1 - w, y1); p.closePath(); return p; };

  // the pieces of each style: [shape, ...]; 'jaw' pieces sit still, the rest follow the nose when he turns
  function beardParts(id) {
    switch (id) {
      case 'mustache': return { near: [stache()] };
      case 'handlebar': return { near: [stache(true)] };
      case 'horseshoe': return { near: [stache(), bar(-0.27, 0.53, -0.29, 0.95, 0.045), bar(0.27, 0.53, 0.29, 0.95, 0.045)] };
      case 'goatee': return { near: [stache(), chin(0.85, 0.25, 0.16), bar(-0.27, 0.54, -0.2, 0.82, 0.04), bar(0.27, 0.54, 0.2, 0.82, 0.04)] };
      case 'chin-beard': return { near: [chin(0.88, 0.24, 0.15), bar(-0.06, 0.95, 0.06, 0.95, 0.06)] };
      case 'soul-patch': return { near: [chin(0.75, 0.055, 0.06)] };
      case 'chin-strap': return { jaw: [strap(0.86, 0.12)] };
      case 'short-beard': return { jaw: [jaw(0.84, 0.14, 0.78)], near: [stache()] };
      case 'full-beard': return { jaw: [jaw(0.76, 0.04, 0.72)], near: [stache(), bar(-0.29, 0.55, -0.36, 0.78, 0.06), bar(0.29, 0.55, 0.36, 0.78, 0.06)] };
      case 'stubble': return { jaw: [jaw(0.78, 0.1, 0.72)], near: [stache()], soft: true };
    }
    return null;
  }

  function drawBeard(ctx, id, nx, col, edge, t) {
    const B = beardParts(id); if (!B) return;
    ctx.save();
    if (B.soft) ctx.globalAlpha = 0.28;
    ctx.fillStyle = col; ctx.strokeStyle = edge; ctx.lineWidth = t(0.025); ctx.lineJoin = 'round';
    const paint = p => { ctx.fill(p); if (!B.soft) ctx.stroke(p); };
    (B.jaw || []).forEach(paint);
    ctx.translate(nx, 0); (B.near || []).forEach(paint);
    ctx.restore();
  }

  /* Every shape below is the LEFT eye/brow on screen, in head radii (y down), centered on the eye,
     with the inner corner (toward the nose) at +x. The right one is the mirror. */
  const EYE = {
    // angled almond: pointed outer corner up high, lid slanting down to the nose, thick outline
    sharp: {
      path() { const p = new Path2D(); p.moveTo(-0.25, -0.09); p.quadraticCurveTo(0.0, -0.15, 0.22, -0.03);
        p.lineTo(0.2, 0.05); p.quadraticCurveTo(-0.04, 0.2, -0.25, -0.09); p.closePath(); return p; },
      lid() { const p = new Path2D(); p.moveTo(-0.27, -0.1); p.quadraticCurveTo(0.0, -0.16, 0.23, -0.03); return p; },
      iris: [0.0, -0.01, 0.1], line: 0.05, lidLine: 0.08,
    },
    // long almond with a heavy top lid that flicks out past the outer corner
    wide: {
      path() { const p = new Path2D(); p.moveTo(-0.27, -0.01); p.quadraticCurveTo(-0.02, -0.18, 0.22, 0.01);
        p.quadraticCurveTo(-0.03, 0.15, -0.27, -0.01); p.closePath(); return p; },
      lid() { const p = new Path2D(); p.moveTo(-0.32, -0.08); p.lineTo(-0.25, -0.03); p.quadraticCurveTo(-0.02, -0.19, 0.23, 0.0); return p; },
      iris: [-0.02, -0.01, 0.09], line: 0.035, lidLine: 0.075,
    },
  };

  // half-closed eye: a flat lid on top, a bowl below with a white crescent around a half iris
  function sleepyEye(ctx, ix, t) {
    const w = 0.22, h = 0.17, y0 = -0.05;
    // on a tiny head the outline can be thicker than the eye: keep every radius above zero
    const half = (rw, rh) => { const p = new Path2D(); p.ellipse(0, y0, Math.max(0.005, rw), Math.max(0.005, rh), 0, 0, Math.PI); p.closePath(); return p; };
    const ring = Math.min(t(0.05), h * 0.6);
    ctx.fillStyle = INK; ctx.fill(half(w, h));
    ctx.fillStyle = WHITE; ctx.fill(half(w - ring, h - ring));
    ctx.save(); ctx.clip(half(w - ring, h - ring));
    ctx.fillStyle = INK; ctx.beginPath(); ctx.ellipse(ix * 0.6, y0, w * 0.52, h * 0.55, 0, 0, Math.PI); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = INK; ctx.lineWidth = t(0.06); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-w - 0.01, y0); ctx.lineTo(w + 0.01, y0); ctx.stroke();
  }

  function closedEye(ctx, t) {
    ctx.strokeStyle = INK; ctx.lineWidth = t(0.06); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-0.24, -0.02); ctx.quadraticCurveTo(0, 0.06, 0.22, -0.01); ctx.stroke();
  }

  // eye at (x, y); s = -1 left, 1 right; look -1..1 = where he's looking on screen
  function eye(ctx, id, s, x, y, look, shut, t) {
    ctx.save(); ctx.translate(x, y); ctx.scale(-s * 1.2, 1.2);
    const ix = -s * look * 0.08; // flip the look back so both eyes look the same way
    if (shut > 0.5) closedEye(ctx, t);
    else if (id === 'sleepy') sleepyEye(ctx, ix, t);
    else {
      const E = EYE[id], shape = E.path();
      ctx.fillStyle = WHITE; ctx.fill(shape);
      ctx.save(); ctx.clip(shape);
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(E.iris[0] + ix, E.iris[1], E.iris[2], 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = INK; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.lineWidth = t(E.line); ctx.stroke(shape);
      ctx.lineWidth = t(E.lidLine); ctx.stroke(E.lid());
    }
    ctx.restore();
  }

  const BROW = {
    // thick block, tall at the outer end and slanting down to the nose: a stern look
    slant() { const p = new Path2D(); p.moveTo(-0.28, -0.12); p.lineTo(0.22, -0.03); p.lineTo(0.2, 0.05); p.lineTo(-0.27, 0.05); p.closePath(); return p; },
    // thick arch, blunt by the nose, tapering to a point at the outer end
    arch() { const p = new Path2D(); p.moveTo(-0.3, 0.07); p.quadraticCurveTo(-0.14, -0.13, 0.2, -0.08);
      p.lineTo(0.21, 0.02); p.quadraticCurveTo(-0.1, -0.01, -0.3, 0.07); p.closePath(); return p; },
    // straight flat bar
    flat() { const p = new Path2D(); p.rect(-0.25, -0.05, 0.47, 0.1); return p; },
  };

  /* draw(ctx, player, head center x/y, head radius, y-stretch, yaw, head radius in screen pixels, opts)
       yaw: 0 = facing us, + = turned to our right; opts.blink: blink now and then (in games) */
  function draw(ctx, pd, cx, cy, r, sy, yaw, px, opts = {}) {
    const F = of(pd);
    const look = Math.max(-1, Math.min(1, Math.sin(yaw || 0) * 1.6)), kx = 0.72 + 0.28 * Math.abs(Math.cos(yaw || 0));
    let shut = 0;
    if (opts.blink) { const tt = (performance.now() / 1000 + F.blinkAt) % 4.2; if (tt < 0.14) shut = 1; }
    const P = px || r * 20, t = v => Math.max(v, 0.9 / P); // never thinner than about a pixel
    const hc = window.HAIR ? HAIR.of(pd).col : '#1b1512', bc = mix(hc, '#1a1210', hc === '#e6c383' ? 0.45 : 0.35);
    const nx = look * 0.06;
    // facial hair first, clipped to the head (opts.headX/headY: the head's center, if not the face's)
    if (F.beard !== 'none') {
      ctx.save(); ctx.beginPath(); ctx.ellipse(opts.headX ?? cx, opts.headY ?? cy, r, r * (sy || 1), 0, 0, Math.PI * 2); ctx.clip();
      ctx.translate(cx, cy); ctx.scale(r * kx, r * (sy || 1));
      drawBeard(ctx, F.beard, nx, mix(hc, '#1a1210', hc === '#e6c383' ? 0.25 : 0.12), mix(hc, '#000000', 0.5), t);
      ctx.restore();
    }
    ctx.save(); ctx.translate(cx, cy); ctx.scale(r * kx, r * (sy || 1));
    const ex = 0.42, ey = 0.06, by = -0.24;
    // brows (drawn 1.15× wide, 1.4× thick)
    ctx.fillStyle = bc;
    for (const s of [-1, 1]) { ctx.save(); ctx.translate(s * ex, by); ctx.scale(-s * 1.15, 1.4); ctx.fill(BROW[F.brow]()); ctx.restore(); }
    // eyes
    for (const s of [-1, 1]) eye(ctx, F.eye, s, s * ex, ey, look, shut, t);
    // nose: a small triangle pointing up
    ctx.fillStyle = INK; ctx.beginPath(); ctx.moveTo(nx, 0.31); ctx.lineTo(nx - 0.085, 0.41); ctx.lineTo(nx + 0.085, 0.41); ctx.closePath(); ctx.fill();
    // mouth: a flat line
    ctx.strokeStyle = INK; ctx.lineWidth = t(0.05); ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(nx - 0.22, 0.64); ctx.lineTo(nx + 0.22, 0.64); ctx.stroke();
    ctx.restore();
  }

  window.FACE = { eyes: EYES, brows: BROWS, beards: BEARDS, of, draw,
    list: () => 'eyes: ' + EYES.join(', ') + '\nbrows: ' + BROWS.join(', ') + '\nbeard: none, ' + BEARDS.join(', ') };
})();
