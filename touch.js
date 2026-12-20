/* ============================================================
   FRANCHISE HOOPIN — touch controls for phones and tablets.
   Shows only on a touch screen. Every control presses the same key the keyboard would, so the
   game itself doesn't know the difference:
     left thumb:  a stick (appears where you put your thumb); push it all the way for turbo
     right thumb: two sets of buttons that swap with the ball —
                  offense: SHOOT (hold, let go at the top; also "OK" in menus), PASS, DRIBBLE, PICK, OOP, POST
                  defense: BLOCK, STEAL, SWITCH, and DEFEND (hold: he guards his man by himself)
     top:         START (Enter: start / pause / confirm), BACK (Esc), PLAYS (Tab, in a game), MUTE (M, in a game)
   In the menus only BACK, START and OK show: the menu screens are tapped directly.
   Turn the phone sideways to play.
   ============================================================ */
(() => {
  const touch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
  if (!touch) return;

  // press / let go of a key, the way the keyboard would
  const held = {};
  const capture = (el, id) => { try { el.setPointerCapture(id); } catch (e) { /* some browsers refuse: the finger still works */ } };
  function key(code, down) {
    if (!!held[code] === down) return;
    held[code] = down;
    const ev = new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
  }

  const css = `
    #tc { position: fixed; inset: 0; pointer-events: none; z-index: 10; font-family: Arial, Helvetica, sans-serif;
          -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; touch-action: none; }
    #tc .zone { position: absolute; left: 0; top: 18%; bottom: 0; width: 46%; pointer-events: auto; touch-action: none; }
    #tc .base, #tc .knob { position: absolute; border-radius: 50%; pointer-events: none; transform: translate(-50%, -50%); }
    #tc .base { width: 124px; height: 124px; border: 3px solid rgba(255,255,255,.35); background: rgba(10,14,22,.28); }
    #tc .knob { width: 56px; height: 56px; background: rgba(255,255,255,.55); box-shadow: 0 2px 6px rgba(0,0,0,.4); }
    #tc .knob.turbo { background: rgba(255,170,40,.85); }
    #tc .hint { position: absolute; left: calc(14px + env(safe-area-inset-left, 0px)); bottom: calc(16px + env(safe-area-inset-bottom, 0px));
          color: rgba(255,255,255,.45); font-size: 11px; letter-spacing: .06em; pointer-events: none; }
    #tc .btn { position: absolute; display: grid; place-items: center; border-radius: 50%; pointer-events: auto; touch-action: none;
          color: #fff; font-weight: 700; letter-spacing: .04em; text-shadow: 0 1px 2px rgba(0,0,0,.6);
          border: 2px solid rgba(255,255,255,.55); box-shadow: 0 3px 8px rgba(0,0,0,.35); }
    #tc .btn.on { filter: brightness(1.5); transform: scale(.93); }
    #tc .big { width: 84px; height: 84px; font-size: 15px; }
    #tc .mid { width: 62px; height: 62px; font-size: 12px; }
    #tc .sm  { width: 46px; height: 46px; font-size: 10px; }
    #tc .pill { border-radius: 14px; width: auto; height: 32px; padding: 0 12px; font-size: 11px; }
    #tc .shoot { background: rgba(226,80,30,.72); }
    #tc .pass  { background: rgba(40,120,220,.68); }
    #tc .steal { background: rgba(40,170,90,.68); }
    #tc .move  { background: rgba(150,70,200,.62); }
    #tc .block { background: rgba(210,40,50,.72); }
    #tc .guard { background: rgba(230,150,20,.68); }
    #tc .xl  { width: 92px; height: 92px; font-size: 16px; }
    #tc .lg  { width: 74px; height: 74px; font-size: 13px; }
    #tc .misc  { background: rgba(20,26,38,.62); }
    #tc .right { position: absolute; right: calc(16px + env(safe-area-inset-right, 0px)); bottom: calc(14px + env(safe-area-inset-bottom, 0px));
          width: 270px; height: 250px; pointer-events: none; }
    #tc .set { position: absolute; inset: 0; pointer-events: none; }
    #tc.def .set.off, #tc:not(.def) .set.def { display: none; }
    #tc .top { position: absolute; top: calc(8px + env(safe-area-inset-top, 0px)); left: 0; right: 0; display: flex; justify-content: space-between;
          padding: 0 calc(12px + env(safe-area-inset-right, 0px)) 0 calc(12px + env(safe-area-inset-left, 0px)); pointer-events: none; }
    #tc .top .grp { display: flex; gap: 8px; }
    #tc .top .btn { position: static; }
    #turn { position: fixed; inset: 0; z-index: 20; display: none; place-items: center; text-align: center; background: #0b0d12;
          color: #fff; font: 700 18px/1.4 Arial, Helvetica, sans-serif; padding: 24px; }
    #turn small { display: block; font-weight: 400; font-size: 14px; color: #9aa4b5; margin-top: 8px; }
    @media (orientation: portrait) { #turn { display: grid; } }
    @media (max-height: 420px) { #tc .right { transform: scale(.84); transform-origin: 100% 100%; } }
    /* in the menus: just OK (shoot), START and BACK; no stick (the screens are tapped), no PLAYS */
    #tc.menu .right .btn:not(.shoot), #tc.menu .set.def, #tc.menu .hint, #tc.menu [data-k="KeyM"], #tc.menu [data-k="Tab"], [data-k="KeyR"] { display: none; }
    #tc.draft .right, #tc.draft [data-k="Enter"] { display: none; } /* the draft and match setup are all taps: only BACK stays */
    #tc.menu .zone { display: none; } /* every menu screen is tapped */
    #tc.pz .zone, #tc.pz .right, #tc.pz .top { display: none; } /* the pause menu has its own buttons to tap */
    #tc.tapui .zone, #tc.tapui .right, #tc.tapui .top { display: none; } /* menus drawn with their own tappable buttons */
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const root = document.createElement('div'); root.id = 'tc';
  root.innerHTML = `
    <div class="zone"></div>
    <div class="hint">MOVE · PUSH ALL THE WAY FOR TURBO</div>
    <div class="top">
      <div class="grp"><div class="btn pill misc" data-k="Escape">BACK</div><div class="btn pill misc" data-k="Tab">PLAYS</div></div>
      <div class="grp"><div class="btn pill misc" data-k="KeyM">MUTE</div><div class="btn pill misc" data-k="Enter">START</div></div>
    </div>
    <div class="right">
      <div class="set off">
        <div class="btn xl shoot" data-k="KeyX" style="right:0;bottom:84px">SHOOT</div>
        <div class="btn xl pass"  data-k="KeyZ" style="right:84px;bottom:0">PASS</div>
        <div class="btn lg move"  data-k="KeyL" style="right:164px;bottom:86px">DRIBBLE</div>
        <div class="btn mid misc" data-k="KeyF" style="right:30px;bottom:186px">PICK</div>
        <div class="btn sm misc"  data-k="KeyQ" style="right:112px;bottom:200px">OOP</div>
        <div class="btn sm misc"  data-k="KeyI" style="right:178px;bottom:176px">POST</div>
      </div>
      <div class="set def">
        <div class="btn xl block" data-k="KeyX" style="right:90px;bottom:152px">BLOCK</div>
        <div class="btn lg steal" data-k="KeyC" style="right:178px;bottom:72px">STEAL</div>
        <div class="btn lg guard" data-k="KeyI" style="right:0;bottom:72px">DEFEND</div>
        <div class="btn lg pass"  data-k="KeyZ" style="right:96px;bottom:0">SWITCH</div>
      </div>
    </div>`;
  document.body.appendChild(root);
  const turn = document.createElement('div'); turn.id = 'turn';
  turn.innerHTML = 'Turn your phone sideways to play<small>Franchise Hoopin plays in landscape</small>';
  document.body.appendChild(turn);

  // buttons: hold to hold the key; each finger is tracked on its own
  for (const b of root.querySelectorAll('.btn')) {
    const code = b.dataset.k;
    const on = e => { e.preventDefault(); capture(b, e.pointerId); b.classList.add('on'); key(code, true); };
    const off = e => { e.preventDefault(); b.classList.remove('on'); key(code, false); };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
    b.addEventListener('contextmenu', e => e.preventDefault());
  }

  // the stick: appears under the thumb, eight directions, turbo when pushed to the edge
  const zone = root.querySelector('.zone');
  let base = null, knob = null, sid = null, ox = 0, oy = 0;
  const R = 52, DEAD = 14;
  function setDir(dx, dy) {
    const d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    const on = d > DEAD;
    key('ArrowRight', on && Math.cos(a) > 0.38); key('ArrowLeft', on && Math.cos(a) < -0.38);
    key('ArrowDown', on && Math.sin(a) > 0.38); key('ArrowUp', on && Math.sin(a) < -0.38);
    const turbo = d > R * 0.95;
    key('ShiftRight', turbo); if (knob) knob.classList.toggle('turbo', turbo);
  }
  zone.addEventListener('pointerdown', e => {
    if (sid !== null) return;
    e.preventDefault(); sid = e.pointerId; capture(zone, sid);
    ox = e.clientX; oy = e.clientY;
    base = document.createElement('div'); base.className = 'base'; knob = document.createElement('div'); knob.className = 'knob';
    for (const el of [base, knob]) { el.style.left = ox + 'px'; el.style.top = oy + 'px'; root.appendChild(el); }
  });
  zone.addEventListener('pointermove', e => {
    if (e.pointerId !== sid || !knob) return;
    e.preventDefault();
    let dx = e.clientX - ox, dy = e.clientY - oy; const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.left = ox + dx + 'px'; knob.style.top = oy + dy + 'px';
    setDir(e.clientX - ox, e.clientY - oy);
  });
  const end = e => {
    if (e.pointerId !== sid) return;
    sid = null; setDir(0, 0);
    if (base) base.remove(); if (knob) knob.remove(); base = knob = null;
  };
  zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end); zone.addEventListener('lostpointercapture', end);

  // menus vs. a game: show the game buttons only while playing; SHOOT reads OK in the menus
  // on defense (the CPU has the ball) the defense set shows instead
  const shootBtn = root.querySelector('.shoot');
  setInterval(() => {
    const menu = !(window.HR && HR.mode === 'game' && !HR.paused);
    root.classList.toggle('pz', !!(window.HR && ((HR.mode === 'game' && HR.paused) || HR.mode === 'drill'))); // paused: the whole screen is tappable
    root.classList.toggle('draft', !!(window.HR && ['sdraft', 'setup', 'stats', 'over'].includes(HR.mode))); // all taps here: only BACK
    root.classList.toggle('tapui', !!(window.HR && ['title', 'main', 'select', 'side', 'season', 'sawards', 'schamp'].includes(HR.mode))); // these screens: tap the screen itself (the season hub has its own SAVE & QUIT / ◀ HOME tile)
    if (root.classList.contains('menu') !== menu) { root.classList.toggle('menu', menu); shootBtn.textContent = menu ? 'OK' : 'SHOOT'; }
    const gm = !menu && HR.game, def = !!gm && gm.offense === 1;
    if (root.classList.contains('def') !== def) {
      root.classList.toggle('def', def);
      for (const b of root.querySelectorAll('.set .btn.on')) { b.classList.remove('on'); key(b.dataset.k, false); } // let go of the set that hid
    }
  }, 100);

  // let go of everything if the page loses focus (a call, the app switcher)
  const release = () => { for (const c in held) key(c, false); };
  addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  // no page zoom, scroll or text selection while playing
  document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
  document.addEventListener('gesturestart', e => e.preventDefault());
})();
