/* ============================================================
   FRANCHISE HOOPIN — everything you are likely to want to change
   lives in this file. Edit a number, save, refresh the page.
   ============================================================ */
const CONFIG = {

  /* ---------- Rules ---------- */
  rules: {
    quarters: 4,
    quarterMinuteOptions: [1, 2, 3, 5], // choices shown in the menu
    defaultQuarterOption: 1,            // index into the list above
    overtimeMinutes: 1,
    shotClock: 24,                      // seconds; set 0 to turn it off
    outOfBounds: true,
  },

  /* ---------- Keys (KeyboardEvent.code names) ----------
     One layout, two hands. Left hand moves (WASD) and sprints (Shift); right hand plays on
     Space + the J K L I row. The same key does the matching job on offense and defense:
       Space / J  shoot (hold, let go at the top)   ·  jump / block
       K          pass                              ·  switch player
       L          dribble move                      ·  steal
       I          post up                           ·  hold: guard your man by himself
       U pick · O alley-oop · Tab playbook · Esc / P pause · M mute
     Playing on the arrow keys instead? Your left hand gets the same four on X Z C V. */
  controls: {
    up:    ['KeyW', 'ArrowUp'],
    down:  ['KeyS', 'ArrowDown'],
    left:  ['KeyA', 'ArrowLeft'],
    right: ['KeyD', 'ArrowRight'],
    turbo: ['ShiftLeft', 'ShiftRight'],
    shoot: ['Space', 'KeyJ', 'KeyX'],   // offense: shoot · defense: jump / block
    pass:  ['KeyK', 'KeyZ'],            // offense: pass · defense: switch player
    move:  ['KeyL', 'KeyC'],            // offense: dribble move (direction picks it) · in the post: spin
    steal: ['KeyL', 'KeyC'],            // defense: steal (same key as the dribble move)
    post:  ['KeyI', 'KeyV'],            // offense near the basket: post up · while posting: drop step
    defend: ['KeyI', 'KeyV'],           // defense: hold to auto-guard your man (same key as post up)
    screen: ['KeyU', 'KeyF'],           // offense: call for a pick (pick-and-roll)
    oop:   ['KeyO', 'KeyQ'],            // offense: alley-oop to the teammate marked ALLEY-OOP
    playbook: ['Tab', 'KeyB'],          // call a play or a defense
    pause: ['Escape', 'KeyP', 'Enter'],
    mute:  ['KeyM'],
  },

  /* ---------- Post game ----------
     Post up (I) near the basket: your teammates spread out 5-out and you go to work.
     While posting: hold toward the rim to back down · I drop step · L spin ·
     Space hook (fadeaway if you hold away from the rim) · Shift+Space up-and-under · K pass out.
     Hold away from the rim to dribble out of the post. */
  post: {
    enabled: true,
    maxDistance: 18,        // feet from the rim where a post-up is allowed
    backDownSpeed: 0.4,     // how fast you move while backing down (share of full speed)
    cpuPostChance: 0.45,    // chance a CPU big posts up when he has the ball near the basket
    doubleTeamChance: 0.25, // when the post defender is losing ground, chance a teammate comes to double
  },

  /* ---------- Dribble moves ----------
     With the ball, press L for a move. The direction you hold picks it:
       toward your off hand: crossover (hold Shift: behind the back) · toward the ball hand: in-and-out
       no direction: between the legs · toward the rim: hesitation (Shift: spin) · away: step-back */
  dribble: {
    enabled: true,
    cpuMoveChance: 0.5,     // how often a CPU ball handler with a man in his face tries a move
    ankleBreakChance: 0.2,  // when a move beats a close defender, chance he falls (ANKLES!)
  },

  /* ---------- Pick-and-roll ----------
     With the ball in the half court, press F: the best screener nearby (bigs and strong players
     first) comes and sets a pick on your defender, on the side you hold (or toward the middle).
     Use it: dribble past his shoulder. The screen hits your defender harder the stronger the
     screener is (his STRength against the defender's STRength and Perimeter D): he gets stuck,
     fights over the top, or gets flattened. The screener's man may switch onto you, and after
     the pick the screener rolls to the rim, pops out to the arc, or stays (inside / 3PT ratings). */
  pnr: {
    enabled: true,
    cpuChance: 0.5,         // per second, how often a CPU ball handler in the half court calls a pick
    switchChance: 0.3,      // base chance the screener's defender switches onto the ball (IQ adds to it)
    hold: 0.55,             // how long (s) an even screen holds a defender up; strength adds or takes away
  },

  /* ---------- Tip-off: a tapping battle ----------
     Tap SHOOT (or PASS; alternate them to go faster) to fill your POWER bar; it leaks back down
     all the time. The fuller bar when time runs out wins the tip. A bar settles where your taps
     per second × tapPower ÷ drain puts it (8 taps a second ≈ 73% full). */
  tipOff: {
    intro: 1.4,             // seconds of "TIP-OFF" before tapping starts
    seconds: 3,             // how long the tapping lasts
    tapPower: 0.05,         // how much one tap fills (better rebounders get a little more)
    drain: 0.55,            // how fast the bars leak back down
    cpuTaps: [5, 6.3, 7.6], // the CPU center's taps per second on easy / normal / hard (+0.25 per REB point over 5)
    yourTapBoost: 1.3,      // your taps fill this much more than his (1 = even); ties go to you
  },

  /* ---------- Alley-oops ----------
     With the ball, when a teammate who can dunk is near the rim an ALLEY-OOP [Q] tag pops up over
     him: press Q to lob it. He times his jump, catches it at the top and throws it down. Whether
     it works is the passer's PASSING plus the catcher's DUNK (and speed), minus any shot blocker
     waiting at the rim; it fails as a bad lob, a block or off the rim. The CPU throws them too. */
  oop: {
    enabled: true,
    range: 13,              // how close to the rim (ft) the catcher has to be for the prompt
    minDunk: 5,             // catcher's dunk rating needed to try one
    cpuChance: 0.35,        // when a CPU handler sees a good one (better than 50%), chance he throws it per read
  },

  /* ---------- Plays (the library itself is in plays.js) ---------- */
  plays: {
    enabled: true,
    secondsPerStep: 0.9,     // how long one step of a play diagram takes (lower = faster plays)
    setupTimeout: 2,         // seconds to get into a play's starting spots before it starts anyway
    lookAhead: 0.35,         // players aim this far ahead along their path (in steps) so they flow, not stop-start
    goalSmoothing: 7,        // how quickly players react to a new spot (lower = lazier, rounder movement)
    cpuUsesPlays: true,
    cpuPlayChance: 0.55,      // chance the CPU runs a set on a half-court trip
    userAutoPlays: true,     // your teammates run a random set when your call is "Auto"
    inboundPlays: true,      // baseline / sideline inbound plays after out-of-bounds and violations
    fullCourtPlays: true,    // transition and press-break plays after made baskets
    fullCourtChance: 0.45,
    fastBreakChance: 0.3,    // chance a rebound or steal becomes a fast break straight at the rim (doubled when 2 or fewer defenders are back; 0 = off)
    cpuManChance: 0.85,      // man-to-man with switches; otherwise a zone, press or help set from the library
    mirrorRandomly: true,    // run half-court sets to either side
    showPlayLines: true,     // draw your play's next moves on the floor
    excludeCategories: [],   // e.g. ['screens', 'youth-man'] — slugs from PLAY_CATEGORIES in plays.js
  },

  /* ---------- Feel / balance ---------- */
  tuning: {
    runSpeed: 17.5,        // feet per second for an average player (SPD 1 runs 85% of this, SPD 10 runs 112%)
    turboBoost: 1.4,       // turbo speed multiplier at SPD 5
    turboPerSpeed: 0.05,   // extra turbo per SPD point above 5 (less below): SPD 1 = 1.2x, SPD 10 = 1.65x
    turboSeconds: 4,       // how long a full turbo bar lasts
                           // (turboSeconds / turboRecharge below are for a STA 5 player: STA 10 lasts 1.5x as long and refills faster, STA 1 lasts 0.6x)
    turboRecharge: 7,      // seconds to refill from empty
    fatigue: true,         // scoring, dunks, dribble moves and turbo (most of all with the ball) tire a player: his turbo bar
                           //   locks part of the way (it can't fill), refills slower, and he shoots and handles worse until he rests
    fatigueRate: 0.65,     //   how fast players tire (low STA tires faster, high STA slower)
    fatigueRecovery: 0.016,//   how fast it wears off per second (x2.2 standing still, x3 in a dead ball; quarter breaks clear most of it)
    cpuThreeMake: 1.12,    // every CPU three goes in this much more often (1 = no help)
    cpuThreeGreen: 1.4,    // ...and CPU threes go green this much more often
    cpuEliteShooterBoost: 1, // the CPU's best shooters (3PT 8+, full at 10) hit threes more: better timing, more greens, contests bother them less (yours are not boosted; 0 = off)
    clutch: true,          // clutch time: the CPU behind or tied late in the last period (or overtime) gets the ball to its best shooter...
    clutchSeconds: 60,     //   ...with this many seconds or fewer left
    clutchThreeDown: 3,    //   down this many or more, he gets to the arc and hunts threes
    cpuGuardScoring: 1,    // CPU guards (PG, SG) score off the dribble from high ratings (7+, full at 9): HND more moves and ankle breakers, 3PT step-back and pull-up threes, LAY+SPD drives (0 = off)
    tendencyStrength: 1,   // how strongly CPU scorers play to their ratings: 3PT 6+ hunt threes (fully at 9) and call picks to pull up; DNK/INS 7+ attack the rim, drive off picks, post up (0 = off)
    cpuThreeBias: 1.5,     // how much more the CPU likes the three (1 = no extra; it also steps out behind the arc for them)
    comebackDeficit: 10,   // the CPU down by this many locks in (0 = never): better shots, tighter D, more contests and steals, reads your moves, a bit faster
    comebackShot: 1.1,     //   its shot chances x this
    comebackContest: 0.2,  //   this much more likely to jump at your shot
    comebackRead: 0.06,    //   this much better at reading your dribble moves
    comebackSpeed: 1.04,   //   runs this much faster
    readPerRepeat: 0.07,   // a dribble move you've used in the last readMemory seconds is this much easier for the defender to read (per repeat)
    readMemory: 20,
    dribbleSlow: 0.9,      // speed multiplier while holding the ball
    accel: 10,             // your player's acceleration
    aiAccel: 6.5,          // everyone else's (lower = rounder cuts and stops)
    jumpVel: 17,           // jump strength
    dunkJumpVel: 22,
    layupRange: 7.5,       // inside this distance "shoot" becomes a layup or dunk
    dunkRange: 6.5,
    dunkRatingNeeded: 7,   // player "dunk" rating needed to dunk instead of lay up
    passSpeed: 44,
    blockChance: 0.4,
    userStealChance: 0.12,
    userInterceptChance: 0.4,
    interceptRange: 1.7,   // a pass has to come this close (feet) to a defender for him to try to pick it off
    stealCooldown: 0.9,

    // Shot percentages before ratings, timing and defense are applied
    shotClose: 0.66,       // under 10 ft
    shotMid: 0.5,          // 10 ft out to the arc
    shotThree: 0.38,
    layupPct: 0.82,        // a LAY 6 layup with good timing; each LAY point adds or takes layupPerPoint
    layupPerPoint: 0.035,
    layupMeter: true,      // your layups get a timing meter (LAY sets its green box)...
    layupAutoFrom: 6,      // ...but with nobody near him, a finisher above this LAY often just lays it in, no meter:
    layupAutoMax: 0.9,     //   this often at LAY 9+ (LAY 7: 30%, LAY 8: 60%)
    floaterRange: 15,      // shoot while driving at the rim between layupRange and this distance = a floater (uses INS)
    floaterSpeed: 7,       // ...when he's moving toward the rim at least this fast (ft/s)
    dunkPct: 0.96,
    greenWindow: 0.11,     // let go of shoot within this fraction of the jump's peak (on the meter: the green box) = guaranteed make
                           //   (this is for a 6 shooter with nobody on him; his rating and the defense change it:)
    greenPerPoint: 0.012,  // each point of 3PT (threes) / MID (inside the arc) above or below 6 widens or narrows the green
    contestRange: 6,       // a defender closer than this (feet) shrinks the green...
    contestMax: 0.7,       // ...by up to this share, with his perimeter D (PER 10 right on him ≈ 0.7, PER 1 ≈ 0.2)
    contestGreenMax: 0.55, // a contest also cuts the chance a perfect release goes green, even for a 10 shooter: by up to this share
                           //   (PER 10 closing out right on him ≈ 55% off, PER 5 ≈ 35%, PER 1 ≈ 12%; a defender running at him counts from 2 ft further)
    heatSeconds: 50,       // a made three heats a shooter up (a miss cools him); at 2+ the defense face-guards him. One three cools off in this many seconds
    meterSpeedPerPoint: 0.08, // a shooter under 6 (3PT on threes, MID inside) gets a faster meter: 8% per point (a 1 runs 40% faster)
    greenSureRating: 7,     // a perfect release is always green at this 3PT / MID (INS on hooks and floaters, LAY on layups) and up...
    greenChancePerPoint: 0.09, // ...and 9% less likely per point under it (6: 91%, 5: 82%, 3: 64%, 1: 46%)
    headScale: 1.4,        // how big player heads are drawn in games (1 = the old size)
    inboundToPG: 0.8,     // how often the point guard is the one who comes back for the inbound pass (0..1)
    quality: 'auto',      // graphics: 'auto' (drops to lite on a slow phone), 'high' or 'lite' (half crowd, coarser floor)

    // Indexed by difficulty: [Rookie, Pro, All-Star]
    cpuSpeed:          [0.9, 1.0, 1.05],
    cpuStealChance:    [0.02, 0.04, 0.07],
    cpuInterceptChance:[0.08, 0.16, 0.26],
    cpuContest:        [0.35, 0.65, 0.9],   // how often the CPU jumps at your shot
    cpuShotBoost:      [0.95, 1.06, 1.12],  // CPU make % multiplier
    cpuShotTimingError:[0.6, 0.35, 0.2],    // lower = CPU misses the timing by less
    cpuGreenChance:    [0.06, 0.1, 0.15],   // chance a CPU jumper is a perfect release (guaranteed make)
  },

  difficultyNames: ['Rookie', 'Pro', 'All-Star'],
  defaultDifficulty: 1,

  /* ---------- Court ----------
     A top-down picture of the court, laid on the floor. It must have the same framing as
     sprites/court.jpg: 60 ft across x 106 ft long (the 50 x 94 ft court plus a margin of
     5 ft at each side and 6 ft at each end), home basket at the top. Any size works as long
     as it keeps that 60:106 shape. Set image to '' to use the built-in court. */
  court: {
    image: 'sprites/custom-court.jpg',
    apronColor: '#343434',   // floor color beyond the edge of the picture
  },

  /* ---------- Camera ---------- */
  camera: { distance: 36, height: 20, pitchDeg: 26, focal: 780 },

  /* ---------- Teams ----------
     Ratings run 1–10. Player order must be PG, SG, SF, PF, C.
     Add a team by copying a block; it shows up in the menu automatically. */
  teams: [
    // The league lives in teams.js. A team added here (same format) is listed after those.
  ],
};
