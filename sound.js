/* Franchise Hoopin — sound engine
   Loads the recorded sounds in sounds/ and plays them. game.js calls:
     SND.unlock()                      on the first key press (browsers start audio muted)
     SND.play(name, {vol, rate, delay}) a one-shot; name is a file or a set below. Returns false if not loaded
     SND.channel(ch, name, {vol, loop}) music / ambience: switches tracks with a short crossfade (name null = stop)
     SND.setMuted(bool)
   If the game is opened straight from disk (file://) and fetch is blocked, it falls back to <audio> tags.
   Anything that isn't loaded yet just returns false, and game.js plays its old synth beep instead. */
(() => {
  const DIR = 'sounds/';
  const FILES = [
    'ball_clank_missed_shot', 'ball_in_hoop', 'ball_steal', 'basketball_game_buzzer', 'crowd_cheer',
    'crowd_noise', 'crowd_noise_loop', 'defence_chant_multiple_ver_2', 'defence_chant_single_ver_2', 'dunk',
    'feint_dribbling', 'feint_dribbling_01', 'feint_dribbling_02', 'feint_dribbling_03',
    'feint_shoe_squeak', 'feint_shoe_squeak_01', 'feint_shoe_squeak_02', 'feint_shoe_squeak_03', 'feint_shoe_squeak_04',
    'feint_shoe_squeak_05', 'feint_shoe_squeak_06', 'feint_shoe_squeak_07', 'menu_click', 'select_music',
    'short_loop_music_1_ver_2', 'short_loop_music_2_ver_2', 'short_loop_music_3', 'short_upbeat_trumpet_music',
    'shot_clock_alarm', 'sound2', 'three_point_announce_type_1', 'three_point_announce_type_2', 'whistle_ver_2',
  ];
  // Sets pick one take at random. [file, start, length, volume]: the long takes are cut into single bounces / squeaks.
  const SETS = {
    dribble: [['feint_dribbling_01', 0.3, 0.6, 1.5], ['feint_dribbling_02', 0.26, 0.5, 1.2], ['feint_dribbling_03', 0.3, 0.55, 1.2],
      ['feint_dribbling', 0.18, 0.45, 1.2], ['feint_dribbling', 0.76, 0.45, 1.2], ['feint_dribbling', 1.6, 0.45, 1.2],
      ['feint_dribbling', 2.58, 0.45, 1.2], ['feint_dribbling', 3.64, 0.45, 1.2]],
    squeak: [['feint_shoe_squeak_01', 0.1, 0.45, 1.6], ['feint_shoe_squeak_02', 0, 0.46, 1.8], ['feint_shoe_squeak_03', 0, 0.7, 1.1],
      ['feint_shoe_squeak_04', 0, 0.78, 1.1], ['feint_shoe_squeak_05', 0, 0.63, 2.4], ['feint_shoe_squeak_06', 0, 0.8, 2],
      ['feint_shoe_squeak_07', 0.02, 0.72, 1.1], ['feint_shoe_squeak', 0.22, 0.4, 1.1], ['feint_shoe_squeak', 0.64, 0.4, 1.1],
      ['feint_shoe_squeak', 1.06, 0.45, 1.1], ['feint_shoe_squeak', 1.92, 0.5, 1.1], ['feint_shoe_squeak', 2.68, 0.5, 1.1],
      ['feint_shoe_squeak', 3.36, 0.5, 1.1], ['feint_shoe_squeak', 4.3, 0.6, 1.1]],
    three: [['three_point_announce_type_1', 0.4, 0, 1], ['three_point_announce_type_2', 0, 0, 1]],
    chant: [['defence_chant_multiple_ver_2', 0, 0, 1], ['defence_chant_single_ver_2', 0, 0, 1]],
  };
  const MUSIC_VOL = 0.5, SFX_VOL = 0.9;

  let ac = null, master, buses = {}, muted = false, loading = false, htmlMode = false;
  const buf = {}, chans = {};

  function unlock() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { htmlMode = true; load(); return; }
    ac = new AC();
    master = ac.createGain(); master.gain.value = muted ? 0 : 1; master.connect(ac.destination);
    for (const [k, v] of [['sfx', SFX_VOL], ['music', MUSIC_VOL]]) { buses[k] = ac.createGain(); buses[k].gain.value = v; buses[k].connect(master); }
    load();
  }

  function load() {
    if (loading) return; loading = true;
    // small one-shots first so the game sounds right away; the long music tracks after
    const order = FILES.slice().sort((a, b) => (/music|sound2/.test(a) ? 1 : 0) - (/music|sound2/.test(b) ? 1 : 0));
    for (const n of order) {
      const url = DIR + n + '.mp3';
      if (htmlMode) { buf[n] = { url }; continue; }
      fetch(url).then(r => { if (!r.ok) throw 0; return r.arrayBuffer(); })
        .then(a => ac.decodeAudioData(a)).then(b => { buf[n] = b; })
        .catch(() => { buf[n] = { url }; }); // blocked (file://): use an <audio> tag for this one
    }
  }

  function pick(name) {
    const s = SETS[name];
    if (!s) return [name, 0, 0, 1];
    const ok = s.filter(t => buf[t[0]]);
    return ok.length ? ok[Math.floor(Math.random() * ok.length)] : s[0];
  }

  function play(name, o = {}) {
    if (!ac && !htmlMode) return false;
    const [file, start, len, tv] = pick(name), b = buf[file];
    if (!b) return false;
    if (muted) return true;
    const vol = (o.vol == null ? 1 : o.vol) * tv;
    if (b.url) { // <audio> fallback
      const a = new Audio(b.url); a.volume = Math.min(1, vol * SFX_VOL); a.playbackRate = o.rate || 1;
      setTimeout(() => { try { a.currentTime = start; } catch (e) {} a.play().catch(() => {}); }, (o.delay || 0) * 1000);
      return true;
    }
    const src = ac.createBufferSource(), gn = ac.createGain(), t = ac.currentTime + (o.delay || 0);
    src.buffer = b; src.playbackRate.value = o.rate || 1;
    gn.gain.value = vol;
    src.connect(gn).connect(buses.sfx);
    if (len) { src.start(t, start, len + 0.05); gn.gain.setValueAtTime(vol, t + len - 0.04); gn.gain.linearRampToValueAtTime(0, t + len + 0.05); }
    else src.start(t, start);
    return true;
  }

  // A synth beep through the same (unlocked) audio as the recordings, so it's heard on phones too
  function tone(freq, dur, type = 'square', vol = 0.06, slide = 0, delay = 0) {
    if (!ac) return false;
    if (ac.state === 'suspended') ac.resume();
    if (muted) return true;
    const o = ac.createOscillator(), gn = ac.createGain(), t = ac.currentTime + delay;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.linearRampToValueAtTime(freq + slide, t + dur);
    gn.gain.setValueAtTime(vol, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(gn).connect(buses.sfx); o.start(t); o.stop(t + dur + 0.02);
    return true;
  }

  // One track per channel ('music', 'amb'); asking for the track that's already on does nothing.
  function channel(ch, name, o = {}) {
    const c = chans[ch];
    if (c && c.name === name) { if (o.vol != null && c.gn && Math.abs(c.vol - o.vol) > 0.01) { c.vol = o.vol; c.gn.gain.setTargetAtTime(o.vol, ac.currentTime, 0.3); } else if (o.vol != null && c.el) c.el.volume = Math.min(1, o.vol * MUSIC_VOL); return; }
    if (name && !buf[name]) return; // not loaded yet: try again next frame
    if (c) stopChan(c);
    delete chans[ch];
    if (!name) return;
    const vol = o.vol == null ? 1 : o.vol, loop = o.loop !== false, b = buf[name];
    if (b.url) {
      const el = new Audio(b.url); el.loop = loop; el.volume = muted ? 0 : Math.min(1, vol * MUSIC_VOL); el.play().catch(() => {});
      chans[ch] = { name, el, vol }; return;
    }
    const src = ac.createBufferSource(), gn = ac.createGain(), t = ac.currentTime;
    src.buffer = b; src.loop = loop;
    if (o.from) { src.loopStart = o.from; src.loopEnd = b.duration; }
    gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(vol, t + 0.5);
    src.connect(gn).connect(buses.music); src.start(t, o.from || 0);
    chans[ch] = { name, src, gn, vol };
  }
  function stopChan(c) {
    if (c.el) { c.el.pause(); return; }
    const t = ac.currentTime;
    c.gn.gain.cancelScheduledValues(t); c.gn.gain.setValueAtTime(c.gn.gain.value, t); c.gn.gain.linearRampToValueAtTime(0, t + 0.6);
    try { c.src.stop(t + 0.65); } catch (e) {}
  }

  function setMuted(m) {
    muted = !!m;
    if (master) master.gain.setTargetAtTime(muted ? 0 : 1, ac.currentTime, 0.05);
    for (const k in chans) if (chans[k].el) chans[k].el.volume = muted ? 0 : Math.min(1, chans[k].vol * MUSIC_VOL);
  }

  window.SND = { unlock, play, tone, channel, setMuted, loaded: n => !!buf[n], get ready() { return FILES.every(n => buf[n]); } };
  addEventListener('pointerdown', unlock);
})();
