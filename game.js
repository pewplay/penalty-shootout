/* ================================================================
   PENALTY SHOOTOUT — PewPlay original
   Five penalties each under the stadium lights, then sudden death.
   Shoot: drag from the ball (direction aims, length sets power) or
   tap a spot in the goal. Save: tap where the keeper should dive.
   Vs Computer (three levels, the original game), 2 players on one
   device (aim in secret, pass the device, dive), or Online.

   Turn-based multiplayer: no pewplay-net.js / latency rule 4a and
   no lag-test, because nothing is shared in real time. Shot and
   dive are chosen at the same time and must stay secret, so online
   uses commit-reveal: each player first sends only a hash of the
   choice plus a random salt, and reveals the choice only after
   both hashes are in. The host then arbitrates the kick (shot
   error, save or goal) and broadcasts the outcome; both screens
   animate the same flight. Every relay payload carries k: tipo.
   Graphics and sounds are all drawn/synthesised in code.
   Rifacimento profondo: zero barre, pannello modalità alto-sinistra,
   tabellone grande alto-centro con pallini dei rigori, fullscreen
   rosso alto-destra anche in menu, ping mini basso-sinistra solo
   online (sonde ping/pong che i client vecchi ignorano), hint in
   basso al centro. Niente pillole/chip, niente viola.
   ================================================================ */
(function () {
  'use strict';
  var GAME_ID = 'penalty-shootout';
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var startEl = document.getElementById('start');
  var overlayEl = document.getElementById('overlay');
  var hudModeEl = document.getElementById('hud-mode');
  var scoreEl = document.getElementById('scoreboard');
  var pingEl = document.getElementById('ping');
  var pingMs = document.getElementById('ping-ms');
  var hintEl = document.getElementById('hint');
  var btnPause = document.getElementById('btn-pause');
  var recordEl = document.getElementById('record');
  var srEl = document.getElementById('sr-status');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* scene measures and numbers, as in the original game */
  var GX0 = 170, GX1 = 630, GY0 = 130, GY1 = 330;   /* goal frame */
  var BALL0 = { x: 400, y: 530 };
  var LEVELS = ['Easy', 'Normal', 'Hard'];
  /* computer keeper: reads the shot with this probability, dives
     with this much error around the ball when it reads it, and
     saves inside this reach. Recalibrated 14/12/2026: the original
     keeper teleported exactly onto the ball when it read the shot,
     which capped the player near 39% goals on Hard. */
  var READ_P = [0.28, 0.38, 0.46];
  var READ_ERR = [110, 85, 60];
  var KEEPER_REACH = [62, 70, 78];
  var HUMAN_REACH = 84;
  var CPU_MISS = [0.18, 0.10, 0.06];
  var CPU_DUR = [0.75, 0.62, 0.50];
  var TEAM = [
    { col: '#ff7a45', dark: '#c24e1d', mark: '●' },
    { col: '#2ec4b6', dark: '#178a7e', mark: '■' }
  ];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function announce(t) { srEl.textContent = t; }

  /* old keys kept: penalty-shootout:level/stats/muted (kit store) */
  function store(k, v) {
    try {
      if (v === undefined) {
        var s = localStorage.getItem(GAME_ID + ':' + k);
        return s === null ? null : JSON.parse(s);
      }
      if (v === null) localStorage.removeItem(GAME_ID + ':' + k);
      else localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { /* storage full or blocked */ }
    return null;
  }

  /* ---------- sound, synthesised ---------- */
  var audio = null, muted = store('muted') === true;
  function ac() {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    return audio;
  }
  function beep(freq, dur, type, vol, slideTo) {
    if (muted) return;
    try {
      var a = ac(), o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* no audio */ }
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    try {
      var a = ac(), n = Math.max(1, (a.sampleRate * dur) | 0);
      var buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = a.createBufferSource(); src.buffer = buf;
      var f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 800; f.Q.value = 0.8;
      var g = a.createGain(); g.gain.value = vol || 0.1;
      src.connect(f); f.connect(g); g.connect(a.destination); src.start();
    } catch (e) { /* no audio */ }
  }
  var sClick = function () { beep(520, 0.06, 'triangle', 0.06); };
  var sKick = function () { noise(0.12, 0.3, 900); beep(120, 0.1, 'sine', 0.28, 60); };
  var sPost = function () { beep(1200, 0.25, 'square', 0.07, 900); };
  var sGoal = function () {
    noise(0.7, 0.16, 1200);
    [523, 659, 784].forEach(function (f, i) {
      setTimeout(function () { beep(f, 0.2, 'triangle', 0.1); }, i * 90);
    });
  };
  var sSave = function () { beep(392, 0.16, 'triangle', 0.11); beep(523, 0.2, 'triangle', 0.1); };
  var sGroan = function () { noise(0.5, 0.1, 500); beep(220, 0.3, 'sawtooth', 0.07, 140); };
  var sWin = function () { [523, 659, 784, 1047].forEach(function (f, i) { setTimeout(function () { beep(f, 0.24, 'triangle', 0.1); }, i * 120); }); };
  var sLose = function () { beep(330, 0.36, 'triangle', 0.09, 196); };

  /* ---------- kick maths: the original ---------- */
  /* shooter choice {x,y,p} + keeper dive {x,y} -> full outcome.
     The shot error grows with power, as in the original. */
  function computeKick(shot, dive, reach) {
    var err = 6 + shot.p * 22;
    var tx = shot.x + rand(-err, err);
    var ty = shot.y + rand(-err, err) - shot.p * 18;
    return outcome(tx, ty, 0.65 - shot.p * 0.22, rand(-20, 20), dive, reach);
  }
  function outcome(tx, ty, dur, curve, dive, reach) {
    var inGoal = tx > GX0 + 6 && tx < GX1 - 6 && ty > GY0 + 6 && ty < GY1;
    var post = !inGoal && (((Math.abs(tx - GX0) < 12 || Math.abs(tx - GX1) < 12) &&
      ty > GY0 && ty < GY1) || (Math.abs(ty - GY0) < 12 && tx > GX0 && tx < GX1));
    var saved = inGoal && Math.hypot(dive.x - tx, dive.y - ty) < reach;
    var goal = inGoal && !saved;
    return {
      tx: tx, ty: ty, dur: dur, curve: curve,
      kx: dive.x, ky: dive.y, goal: goal,
      result: goal ? 'GOAL!' : saved ? 'SAVED!' : post ? 'OFF THE POST!' : 'MISSED!'
    };
  }
  /* computer keeper dive against a shot that ends at tx,ty */
  function cpuDive(tx, ty) {
    var reads = Math.random() < READ_P[level];
    if (reads) {
      return {
        x: clamp(tx + rand(-READ_ERR[level], READ_ERR[level]), GX0 + 40, GX1 - 40),
        y: clamp(ty + rand(-READ_ERR[level], READ_ERR[level]), GY0 + 40, GY1 - 30)
      };
    }
    return { x: rand(GX0 + 40, GX1 - 40), y: rand(GY0 + 50, GY1 - 30) };
  }
  /* computer shot target, as in the original */
  function cpuShot() {
    var miss = Math.random() < CPU_MISS[level];
    var tx = miss ? (Math.random() < 0.5 ? rand(GX0 - 60, GX0 - 10) : rand(GX1 + 10, GX1 + 60))
                  : rand(GX0 + 18, GX1 - 18);
    var ty = miss ? rand(GY0 + 40, GY1 - 20) : rand(GY0 + 18, GY1 - 18);
    return { tx: tx, ty: ty, dur: CPU_DUR[level], curve: rand(-30, 30) };
  }
  function scoreOf(arr) { return arr.filter(Boolean).length; }
  /* winner slot or -1; early decision and sudden death, original */
  function decided(kicks) {
    var a = scoreOf(kicks[0]), b = scoreOf(kicks[1]);
    var na = kicks[0].length, nb = kicks[1].length;
    if (na <= 5 && nb <= 5) {
      if (a + (5 - na) < b) return 1;
      if (b + (5 - nb) < a) return 0;
      if (na === 5 && nb === 5) return a > b ? 0 : b > a ? 1 : -1;
      return -1;
    }
    if (na === nb) return a > b ? 0 : b > a ? 1 : -1;
    return -1;
  }
  function hashChoice(choice, salt) {
    var s = JSON.stringify(choice) + ':' + salt, h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16) + '-' + s.length;
  }
  function validShot(c) {
    if (!c || c.type !== 'shot') return null;
    if (!isFinite(c.x) || !isFinite(c.y) || !isFinite(c.p)) return null;
    return {
      type: 'shot',
      x: clamp(c.x, 100, 700), y: clamp(c.y, 60, 360), p: clamp(c.p, 0.1, 1)
    };
  }
  function validDive(c) {
    if (!c || c.type !== 'dive') return null;
    if (!isFinite(c.x) || !isFinite(c.y)) return null;
    return {
      type: 'dive',
      x: clamp(c.x, GX0 + 30, GX1 - 30), y: clamp(c.y, GY0 + 40, GY1 - 20)
    };
  }

  /* ---------- state ---------- */
  var kind = 'cpu';            /* cpu | duo | online */
  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var playing = false, paused = false, panelOpen = false, panelKind = '';
  var G = null;
  var room = null, mySlot = 0;
  var stateSeq = 0, appliedSeq = 0, replayedKick = -1, pendingSnap = null;
  var againMe = false, againPeer = false, counted = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  /* online secret choices for the current kick */
  var myChoice = null, mySalt = 0, revealSent = false;
  var peerCommit = null, peerChoice = null;
  var queuedCommit = null, queuedReveal = null;

  function slotName(slot) {
    if (kind === 'cpu') return slot === 0 ? 'You' : 'CPU';
    if (kind === 'duo') return slot === 0 ? 'Player 1' : 'Player 2';
    return slot === mySlot ? 'You' : 'Rival';
  }
  function newMatch(first) {
    G = {
      kicks: [[], []], first: first, cur: first, kickNo: 0,
      matchId: G ? G.matchId : 1, over: false, winner: -1,
      phase: 'aim', t: 0, resultT: 0, runT: 0,
      ball: null, keeper: null, aim: { x: 400, y: 230 }, diveMark: { x: 400, y: 230 },
      drag: null, dragStart: null, shotChoice: null, diveChoice: null,
      kick: null, result: '', shooterX: 400, banner: '', bannerT: 0, bannerCol: '#fff',
      fx: [], shake: 0, time: 0
    };
    counted = false;
    queuedCommit = null; queuedReveal = null;
    resetKick();
  }
  function resetKick() {
    G.t = 0; G.result = ''; G.resultT = 0; G.runT = 0;
    G.drag = null; G.dragStart = null;
    G.shotChoice = null; G.diveChoice = null; G.kick = null;
    G.aim = { x: 400, y: 230 }; G.diveMark = { x: 400, y: 230 };
    G.ball = { x: BALL0.x, y: BALL0.y, z: 0, spin: 0, bounce: null };
    G.keeper = { x: 400, y: GY1, tx: 400, ty: GY1, lean: 0, t: 0, delay: 0, moved: false };
    G.shooterX = 400;
    myChoice = null; revealSent = false; peerCommit = null; peerChoice = null;
    if (queuedCommit && queuedCommit.kick === G.kickNo) {
      peerCommit = queuedCommit.h; queuedCommit = null;
    }
    if (queuedReveal && queuedReveal.kick === G.kickNo && peerCommit &&
        hashChoice(queuedReveal.choice, queuedReveal.salt) === peerCommit) {
      peerChoice = queuedReveal.choice; queuedReveal = null;
    }
  }
  function say(t, c, d) { G.banner = t; G.bannerT = d || 1.3; G.bannerCol = c || '#fff'; }
  function burst(x, y, cols, n) {
    if (reduced) return;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, sp = rand(60, 340);
      G.fx.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 80, age: 0, col: cols[i % cols.length] });
    }
  }
  function kickLabel() {
    var n = Math.max(G.kicks[0].length, G.kicks[1].length);
    return n >= 5 ? 'Sudden death' : 'Kick ' + (Math.min(G.kicks[G.cur].length, 4) + 1) + ' of 5';
  }
  function announceKick() {
    var score = scoreOf(G.kicks[0]) + ' to ' + scoreOf(G.kicks[1]);
    if (kind === 'online') {
      announce(kickLabel() + '. ' + (G.cur === mySlot
        ? 'You shoot: drag from the ball or tap the goal. Your aim stays secret until both choices are locked.'
        : 'You save: tap where to dive. Your dive stays secret until both choices are locked.') +
        ' Score ' + score + '.');
    } else if (kind === 'duo') {
      announce(kickLabel() + '. ' + slotName(G.cur) + ' to shoot in secret. Score ' + score + '.');
    } else {
      announce(kickLabel() + '. ' + (G.cur === 0
        ? 'You shoot: drag from the ball or tap the goal.'
        : 'CPU shoots: tap where to dive.') + ' Score ' + score + '.');
    }
  }
  function saveLocal() {
    if (kind === 'online' || !G || G.over) { store('save', null); return; }
    store('save', {
      kind: kind, level: level, first: G.first, cur: G.cur,
      kicks: [G.kicks[0].slice(), G.kicks[1].slice()]
    });
  }

  /* ---------- choosing ---------- */
  function iShoot() {
    if (kind === 'online') return G.cur === mySlot;
    if (kind === 'cpu') return G.cur === 0;
    return true;               /* duo: whoever holds the device */
  }
  function canChoose() {
    return playing && G && !G.over && !panelOpen && !paused &&
      (G.phase === 'aim' || G.phase === 'dive' || G.phase === 'runup' || G.phase === 'flight');
  }
  /* the shooter locks aim + power (cpu/duo/online) */
  function lockShot(x, y, p) {
    if (!G || G.phase !== 'aim') return false;
    var choice = validShot({ type: 'shot', x: x, y: y, p: p });
    if (!choice) return false;
    G.shotChoice = choice;
    G.drag = null; G.dragStart = null;
    if (kind === 'cpu') {
      /* keeper dives as the ball leaves, original flow */
      var err = 6 + choice.p * 22;
      var tx = choice.x + rand(-err, err);
      var ty = choice.y + rand(-err, err) - choice.p * 18;
      var dive = cpuDive(tx, ty);
      startFlight(outcome(tx, ty, 0.65 - choice.p * 0.22, rand(-20, 20), dive, KEEPER_REACH[level]));
    } else if (kind === 'duo') {
      G.phase = 'cover';
      showPanel('Pass the device', slotName(1 - G.cur) + ', you are the keeper',
        slotName(G.cur) + ' has locked the shot in secret. ' +
        slotName(1 - G.cur) + ', tap where to dive — no peeking at the aim!',
        'I am ready to dive', function () {
          hidePanel();
          G.phase = 'dive';
          announce(slotName(1 - G.cur) + ' to dive: tap a spot in the goal, or move the marker with the arrows and press Space.');
        }, 'Main menu', openMenu, 'cover');
      announce('Shot locked. Pass the device to ' + slotName(1 - G.cur) + '.');
    } else {
      lockOnline(choice);
    }
    return true;
  }
  /* the keeper locks the dive (duo/online; cpu mode dives live) */
  function lockDive(x, y) {
    if (!G) return false;
    var choice = validDive({ type: 'dive', x: x, y: y });
    if (!choice) return false;
    if (kind === 'duo' && G.phase === 'dive') {
      G.diveChoice = choice;
      startFlight(computeKick(G.shotChoice, choice, HUMAN_REACH));
      return true;
    }
    if (kind === 'online' && G.phase === 'dive') {
      G.diveChoice = choice;
      lockOnline(choice);
      return true;
    }
    if (kind === 'cpu' && G.cur === 1 && (G.phase === 'runup' || G.phase === 'flight') && !G.diveChoice) {
      G.diveChoice = choice;
      G.keeper.tx = choice.x; G.keeper.ty = choice.y + 40;
      G.keeper.t = 0; G.keeper.delay = 0;
      beep(300, 0.08, 'triangle', 0.08);
      return true;
    }
    return false;
  }
  function startFlight(kick) {
    G.kick = kick;
    G.phase = 'flight'; G.t = 0;
    G.ball = { x: BALL0.x, y: BALL0.y, z: 0, spin: 0, bounce: null };
    G.keeper.tx = kick.kx; G.keeper.ty = kick.ky + 40;
    G.keeper.t = 0; G.keeper.delay = 0.05;
    sKick();
  }
  /* cpu takes its kick: run-up first, dive any time */
  function cpuRunup() {
    var s = cpuShot();
    G.kick = null;
    G.cpuTarget = s;
    G.phase = 'runup'; G.runT = 1.0; G.t = 0;
    say('CPU to shoot — tap where to dive!', '#9fd3ff', 1.1);
  }
  function cpuKickNow() {
    var s = G.cpuTarget;
    var dive = G.diveChoice || { x: 400, y: 290 };
    G.kick = outcome(s.tx, s.ty, s.dur, s.curve, dive, HUMAN_REACH);
    G.phase = 'flight'; G.t = 0;
    sKick();
  }
  function resolveFlight() {
    var kick = G.kick;
    /* in cpu mode the keeper may have dived after the target was
       fixed: the save is judged on the dive actually made */
    if (kind === 'cpu' && G.cur === 1 && G.diveChoice) {
      kick = outcome(kick.tx, kick.ty, kick.dur, kick.curve, G.diveChoice, HUMAN_REACH);
      G.kick = kick;
    }
    G.kicks[G.cur].push(kick.goal);
    G.result = kick.result;
    G.phase = 'result'; G.resultT = 1.6;
    var shooterIsMe = kind === 'duo' ? null : G.cur === (kind === 'online' ? mySlot : 0);
    var goodForMe = shooterIsMe === null ? kick.goal : (shooterIsMe ? kick.goal : !kick.goal);
    if (kick.result === 'GOAL!') {
      sGoal();
      burst(400, 230, ['#ffd23f', '#ffffff', TEAM[G.cur].col], 42);
    } else if (kick.result === 'SAVED!') {
      sSave();
      G.ball.bounce = { vx: (G.ball.x - kick.kx) * 2 + rand(-80, 80), vy: 200 };
    } else {
      sGroan();
      if (kick.result === 'OFF THE POST!') sPost();
    }
    if (!goodForMe && !reduced) G.shake = 6;
    announce(kick.result + ' ' + slotName(G.cur) + (kick.goal ? ' scores.' : ' does not score.') +
      ' Score ' + scoreOf(G.kicks[0]) + ' to ' + scoreOf(G.kicks[1]) + '.');
  }
  function afterResult() {
    var w = decided(G.kicks);
    if (w >= 0) { G.winner = w; G.over = true; finishMatch(); return; }
    G.cur = 1 - G.cur;
    G.kickNo++;
    resetKick();
    saveLocal();
    beginKick();
  }
  function beginKick() {
    if (kind === 'cpu') {
      if (G.cur === 0) { G.phase = 'aim'; say('Your kick', TEAM[0].col, 0.9); }
      else cpuRunup();
    } else if (kind === 'duo') {
      G.phase = 'aim';
      say(slotName(G.cur) + ' to shoot', TEAM[G.cur].col, 1.0);
    } else {
      G.phase = G.cur === mySlot ? 'aim' : 'dive';
      say(G.cur === mySlot ? 'You shoot' : 'You save', TEAM[mySlot].col, 1.0);
    }
    announceKick();
    if (kind === 'online') maybeReveal();
  }

  /* ---------- finish / records ---------- */
  function finishMatch() {
    G.phase = 'over';
    store('save', null);
    var w = G.winner;
    var score = scoreOf(G.kicks[0]) + ' – ' + scoreOf(G.kicks[1]);
    var sudden = G.kicks[0].length > 5 || G.kicks[1].length > 5;
    var title, text;
    if (kind === 'cpu') {
      if (!counted) {
        counted = true;
        var st = store('stats') || { w: 0, l: 0 };
        if (w === 0) st.w++; else st.l++;
        store('stats', st);
      }
      var stats = store('stats') || { w: 0, l: 0 };
      title = w === 0 ? 'You win the shootout!' : 'You lose the shootout';
      text = score + ' · ' + LEVELS[level] + (sudden ? ' · sudden death' : '') +
        '\nShootouts won ' + stats.w + ' · lost ' + stats.l;
    } else {
      title = slotName(w) + ' ' + TEAM[w].mark + ' win' + (slotName(w) === 'You' ? '' : 's') + '!';
      text = slotName(0) + ' ' + scoreOf(G.kicks[0]) + ' — ' + scoreOf(G.kicks[1]) + ' ' + slotName(1) +
        (sudden ? ' · decided in sudden death' : '') + '.';
    }
    var youWon = kind === 'duo' ? null : w === (kind === 'online' ? mySlot : 0);
    if (youWon === null || youWon) sWin(); else sLose();
    announce(title + ' ' + text.replace('\n', ' '));
    if (kind === 'online') {
      showPanel('Shootout over', title, text, 'Rematch', requestRematch, 'Leave match', openMenu, 'over');
    } else {
      showPanel('Shootout over', title, text, 'Rematch', function () {
        hidePanel();
        store('played', (store('played') || 0) + 1);
        newMatch(1 - G.first);
        saveLocal();
        beginKick();
      }, 'Main menu', openMenu, 'over');
    }
  }

  /* ---------- online: commit-reveal, host arbitrates ---------- */
  function sendPeer(msg) {
    if (!room) return;
    if (!room.sendDirect(msg, { reliable: true })) room.send(msg.k, msg);
  }
  function lockOnline(choice) {
    myChoice = choice;
    mySalt = (Math.random() * 1e9) | 0;
    revealSent = false;
    G.phase = 'waitpeer';
    sendPeer({ k: 'commit', kick: G.kickNo, h: hashChoice(choice, mySalt) });
    announce('Choice locked in secret. Waiting for your rival to lock theirs.');
    maybeReveal();
  }
  function maybeReveal() {
    if (!myChoice || !peerCommit || revealSent) return;
    revealSent = true;
    sendPeer({ k: 'reveal', kick: G.kickNo, choice: myChoice, salt: mySalt });
    if (room && room.isHost) hostResolveKick();
  }
  function hostResolveKick() {
    if (!room || !room.isHost || !G || G.over) return;
    if (!myChoice || !peerChoice) return;
    var shooterChoice = G.cur === 0 ? myChoice : peerChoice;
    var keeperChoice = G.cur === 0 ? peerChoice : myChoice;
    var shot = validShot(shooterChoice), dive = validDive(keeperChoice);
    if (!shot || !dive) return;
    var kick = computeKick(shot, dive, HUMAN_REACH);
    G.kicks[G.cur].push(kick.goal);
    var w = decided(G.kicks);
    var lastKick = {
      kickNo: G.kickNo, shooter: G.cur, tx: kick.tx, ty: kick.ty,
      dur: kick.dur, curve: kick.curve, kx: kick.kx, ky: kick.ky,
      goal: kick.goal, result: kick.result
    };
    if (w >= 0) { G.winner = w; G.over = true; }
    else { G.cur = 1 - G.cur; G.kickNo++; }
    broadcast(lastKick);
    /* watch the same flight the guest watches, then move on */
    G.cur = lastKick.shooter;
    G.kicks[lastKick.shooter].pop();
    G.over = false; G.winner = -1;
    pendingSnap = snapshot(null);
    pendingSnap.kicks = [G.kicks[0].slice(), G.kicks[1].slice()];
    pendingSnap.kicks[lastKick.shooter].push(lastKick.goal);
    pendingSnap.cur = w >= 0 ? lastKick.shooter : 1 - lastKick.shooter;
    pendingSnap.kickNo = w >= 0 ? lastKick.kickNo : lastKick.kickNo + 1;
    pendingSnap.over = w >= 0;
    pendingSnap.winner = w;
    playKick(lastKick);
  }
  function playKick(lk) {
    G.cur = lk.shooter;
    G.kick = {
      tx: lk.tx, ty: lk.ty, dur: lk.dur, curve: lk.curve,
      kx: lk.kx, ky: lk.ky, goal: lk.goal, result: lk.result
    };
    G.diveChoice = { type: 'dive', x: lk.kx, y: lk.ky };
    startFlight(G.kick);
  }
  function snapshot(lastKick) {
    return {
      seq: ++stateSeq, matchId: G.matchId, kickNo: G.kickNo,
      first: G.first, cur: G.cur,
      kicks: [G.kicks[0].slice(), G.kicks[1].slice()],
      over: G.over, winner: G.winner, lastKick: lastKick || null
    };
  }
  function broadcast(lastKick) { if (room) room.replaceState(snapshot(lastKick)); }
  function peerCommitIn(msg) {
    if (typeof msg.h !== 'string') return;
    if (msg.kick === G.kickNo) {
      peerCommit = msg.h;
      if (queuedReveal && queuedReveal.kick === G.kickNo) {
        var qr = queuedReveal; queuedReveal = null; peerRevealIn(qr);
      }
      maybeReveal();
    }
    else if (msg.kick === G.kickNo + 1) queuedCommit = msg;
  }
  function peerRevealIn(msg) {
    if (msg.kick === G.kickNo) {
      if (!peerCommit) { queuedReveal = msg; return; }
      if (hashChoice(msg.choice, msg.salt) !== peerCommit) return;
      peerChoice = msg.choice;
      if (room && room.isHost) hostResolveKick();
    } else if (msg.kick === G.kickNo + 1) queuedReveal = msg;
  }
  function hostReceive(msg) {
    if (!room || !room.isHost || !G) return;
    if (pingReceive(msg)) return;
    if (msg.k === 'commit') peerCommitIn(msg);
    else if (msg.k === 'reveal') peerRevealIn(msg);
    else if (msg.k === 'again') { againPeer = true; checkRematch(); }
  }
  function guestReceive(msg) {
    if (!room || room.isHost || !G) return;
    if (pingReceive(msg)) return;
    if (msg.k === 'commit') peerCommitIn(msg);
    else if (msg.k === 'reveal') peerRevealIn(msg);
    else if (msg.k === 'again') { againPeer = true; checkRematch(); }
  }
  /* Firebase RTDB deletes null and empty arrays/objects and stores
     arrays as numeric-keyed objects: the opening snapshot
     kicks:[[],[]] arrives with no kicks field at all, and
     kicks:[[true],[]] arrives as {0:[true]}. Normalise on receipt
     (indices preserved: position is the kick) so relay works. */
  function asArray(v) {
    if (Array.isArray(v)) return v.slice();
    if (v && typeof v === 'object') {
      var out = [];
      Object.keys(v).forEach(function (k) {
        var i = parseInt(k, 10);
        if (isFinite(i) && i >= 0) out[i] = v[k];
      });
      for (var j = 0; j < out.length; j++) if (!(j in out)) out[j] = false;
      return out;
    }
    return [];
  }
  function normalizeSnapshot(snap) {
    var kicks = asArray(snap.kicks);
    var lk = snap.lastKick && typeof snap.lastKick === 'object' ? snap.lastKick : null;
    return {
      seq: isFinite(snap.seq) ? snap.seq : 0,
      matchId: isFinite(snap.matchId) ? snap.matchId : 1,
      kickNo: isFinite(snap.kickNo) ? snap.kickNo : 0,
      first: snap.first === 1 ? 1 : 0,
      cur: snap.cur === 1 ? 1 : 0,
      kicks: [
        asArray(kicks[0]).map(Boolean),
        asArray(kicks[1]).map(Boolean)
      ],
      over: !!snap.over,
      winner: isFinite(snap.winner) ? snap.winner : -1,
      lastKick: lk ? {
        kickNo: isFinite(lk.kickNo) ? lk.kickNo : 0,
        shooter: lk.shooter === 1 ? 1 : 0,
        tx: isFinite(lk.tx) ? lk.tx : 400, ty: isFinite(lk.ty) ? lk.ty : 230,
        dur: isFinite(lk.dur) ? lk.dur : 0.6,
        curve: isFinite(lk.curve) ? lk.curve : 0,
        kx: isFinite(lk.kx) ? lk.kx : 400, ky: isFinite(lk.ky) ? lk.ky : 290,
        goal: !!lk.goal,
        result: typeof lk.result === 'string' ? lk.result : ''
      } : null
    };
  }
  function applySnapshot(snap) {
    if (!snap) return;
    snap = normalizeSnapshot(snap);
    if (snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    if (G && (G.phase === 'flight' || G.phase === 'result') && snap.lastKick &&
        snap.lastKick.kickNo === replayedKick) { appliedSeq = snap.seq; return; }
    appliedSeq = snap.seq;
    if (!G || snap.matchId !== G.matchId) {
      newMatch(snap.first);
      G.matchId = snap.matchId;
      replayedKick = -1;
      hidePanel();
      againMe = false; againPeer = false;
    }
    var lk = snap.lastKick;
    if (lk && lk.kickNo !== replayedKick) {
      replayedKick = lk.kickNo;
      G.kicks = [snap.kicks[0].slice(), snap.kicks[1].slice()];
      G.kicks[lk.shooter].pop();
      G.first = snap.first;
      pendingSnap = snap;
      playKick(lk);
      return;
    }
    applyAuth(snap);
  }
  function applyAuth(snap) {
    G.matchId = snap.matchId;
    G.first = snap.first;
    G.cur = snap.cur;
    G.kickNo = snap.kickNo;
    G.kicks = [snap.kicks[0].slice(), snap.kicks[1].slice()];
    G.over = snap.over; G.winner = snap.winner;
    if (panelKind === 'again-wait') hidePanel();
    againMe = false; againPeer = false;
    resetKick();
    if (G.over) { finishMatch(); return; }
    beginKick();
  }
  function requestRematch() {
    againMe = true;
    sendPeer({ k: 'again' });
    showPanel('Shootout over', 'Waiting for your rival',
      'Waiting for your rival to accept the rematch…',
      'Waiting…', function () {}, 'Leave match', openMenu, 'again-wait');
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel();
    store('played', (store('played') || 0) + 1);
    var first = 1 - G.first, mid = G.matchId + 1;
    newMatch(first);
    G.matchId = mid;
    replayedKick = -1; pendingSnap = null;
    broadcast(null);
    beginKick();
  }
  function startOnline(r) {
    room = r; kind = 'online'; mySlot = r.isHost ? 0 : 1;
    playing = true; paused = false; againMe = false; againPeer = false;
    stateSeq = 0; appliedSeq = 0; replayedKick = -1; pendingSnap = null;
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    pingRtt = null;
    startEl.classList.add('hidden');
    hidePanel();
    newMatch(0);
    G.matchId = 1;
    if (r.isHost) { broadcast(null); beginKick(); }
    else { G.phase = 'waitpeer'; announce('Connected. Waiting for the shootout to start.'); }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    r.on('event', function (e) {
      if (e.mine) return;
      lastPeerSeen = performance.now();
      var msg = e.d || {}; msg.k = msg.k || e.type;
      if (r.isHost) hostReceive(msg); else guestReceive(msg);
    });
    r.on('direct-message', function (msg) {
      lastPeerSeen = performance.now();
      if (r.isHost) hostReceive(msg); else guestReceive(msg);
    });
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
    pingProbe();
  }
  function leftAlone(text) {
    if (!playing || kind !== 'online') return;
    showPanel('Online', 'Match ended', text, 'Main menu', openMenu, 'Main menu', openMenu, 'left');
  }
  function leaveOnline() {
    pingRtt = null; updatePing();
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- HUD (DOM) + mini ping ---------- */
  var pingRtt = null;
  function updatePing() {
    var show = playing && kind === 'online' && pingRtt != null;
    pingEl.classList.toggle('hidden', !show);
    if (show) {
      var ms = Math.round(pingRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function pingProbe() { if (room) sendPeer({ k: 'ping', t: performance.now() }); }
  function pingReceive(msg) {
    if (msg.k === 'ping') { sendPeer({ k: 'pong', t: msg.t }); return true; }
    if (msg.k === 'pong') {
      if (msg.t) {
        var r = performance.now() - msg.t;
        pingRtt = pingRtt == null ? r : pingRtt + (r - pingRtt) * 0.4;
        updatePing();
      }
      return true;
    }
    return false;
  }
  function hintText() {
    if (!playing || !G) return '';
    if (G.phase === 'aim') return kind === 'cpu'
      ? 'Drag from the ball or tap the goal to shoot'
      : 'Aim in secret: drag from the ball or tap the goal to lock the shot';
    if (G.phase === 'dive') return kind === 'online'
      ? 'Tap where to dive — choices stay secret until both are locked'
      : 'Tap where to dive — the shot is already locked in secret';
    if (G.phase === 'runup') return 'Tap where to dive!';
    if (G.phase === 'waitpeer') return myChoice
      ? 'Locked in secret — waiting for your rival…'
      : 'Waiting for your rival…';
    return '';
  }
  var hudCache = '';
  function syncHud() {
    var inGame = playing && !!G;
    hudModeEl.classList.toggle('hidden', !inGame);
    scoreEl.classList.toggle('hidden', !inGame);
    btnPause.classList.toggle('hidden', !inGame);
    var hint = hintText();
    hintEl.classList.toggle('hidden', !hint);
    if (hint && hintEl.textContent !== hint) hintEl.textContent = hint;
    updatePing();
    if (!inGame) { hudCache = ''; return; }
    var modeName = kind === 'cpu' ? 'Vs Computer' : kind === 'duo' ? '2 players' : 'Online';
    var modeSub = kind === 'cpu' ? LEVELS[level] + ' · five each'
      : kind === 'duo' ? 'One device · five each'
      : 'Five each · sudden death';
    var status = G.over ? 'Shootout over'
      : kickLabel() + ' · ' + slotName(G.cur) + ' shoots';
    var key = [modeName, modeSub, status, hudName(0), hudName(1),
      G.kicks[0].join(','), G.kicks[1].join(',')].join('|');
    if (key === hudCache) return;
    hudCache = key;
    document.getElementById('hud-mode-name').textContent = modeName;
    document.getElementById('hud-mode-sub').textContent = modeSub;
    document.getElementById('sb-name-l').textContent = TEAM[0].mark + ' ' + hudName(0);
    document.getElementById('sb-name-r').textContent = TEAM[1].mark + ' ' + hudName(1);
    document.getElementById('sb-score-l').textContent = scoreOf(G.kicks[0]);
    document.getElementById('sb-score-r').textContent = scoreOf(G.kicks[1]);
    document.getElementById('sb-status').textContent = status;
    [0, 1].forEach(function (slot) {
      var box = document.getElementById(slot === 0 ? 'sb-kicks-l' : 'sb-kicks-r');
      var n = Math.max(5, G.kicks[0].length, G.kicks[1].length);
      var html = '';
      for (var i = 0; i < n; i++) {
        if (i < G.kicks[slot].length) {
          html += '<i class="' + (G.kicks[slot][i] ? 'goal' : 'miss') + '">' +
            (G.kicks[slot][i] ? '✓' : '✕') + '</i>';
        } else html += '<i></i>';
      }
      box.innerHTML = html;
    });
  }

  /* ---------- panel / menu ---------- */
  var ovTitle = document.getElementById('ov-title');
  var ovName = document.getElementById('ov-name');
  var ovText = document.getElementById('ov-text');
  var ovPrimary = document.getElementById('ov-primary');
  var ovSecondary = document.getElementById('ov-secondary');
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, title, text, pLabel, pFn, sLabel, sFn, pKind) {
    ovTitle.textContent = eyebrow;
    ovName.textContent = title;
    ovText.textContent = text;
    ovPrimary.textContent = pLabel;
    ovSecondary.textContent = sLabel;
    primaryFn = pFn; secondaryFn = sFn;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!sLabel || sLabel === pLabel) ? 'none' : '';
    panelOpen = true; panelKind = pKind || '';
    overlayEl.classList.remove('hidden');
    ovPrimary.focus();
  }
  function hidePanel() {
    panelOpen = false; panelKind = '';
    overlayEl.classList.add('hidden');
  }
  ovPrimary.addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  ovSecondary.addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });
  function pauseGame() {
    if (!playing || panelOpen) return;
    paused = true;
    var score = G ? scoreOf(G.kicks[0]) + ' – ' + scoreOf(G.kicks[1]) : '';
    showPanel('Paused', 'Penalty Shootout',
      (kind === 'online' ? 'The online shootout carries on while this is open. ' : '') +
      'Score ' + score + '.',
      'Resume', function () { paused = false; hidePanel(); },
      'Main menu', openMenu, 'pause');
  }
  function updateRecord() {
    var st = store('stats') || { w: 0, l: 0 };
    recordEl.textContent = (st.w + st.l)
      ? 'Vs Computer: shootouts won ' + st.w + ' · lost ' + st.l + ' · ' + LEVELS[level]
      : 'Drag from the ball to shoot, tap the goal to dive. Esc pauses, M mutes.';
    var save = store('save');
    var row = document.getElementById('continue-row');
    if (save && save.kicks) {
      row.classList.remove('hidden');
      document.getElementById('continue-text').textContent =
        (save.kind === 'duo' ? '2 players' : 'Vs Computer · ' + LEVELS[save.level]) +
        ' · ' + scoreOf(save.kicks[0]) + ' – ' + scoreOf(save.kicks[1]);
    } else row.classList.add('hidden');
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false;
    hidePanel();
    startEl.classList.remove('hidden');
    updateRecord();
  }
  function startLocal(k, resume) {
    kind = k; mySlot = 0;
    playing = true; paused = false;
    startEl.classList.add('hidden');
    hidePanel();
    if (resume) {
      level = clamp(resume.level, 0, 2);
      newMatch(resume.first);
      G.kicks = [resume.kicks[0].slice(), resume.kicks[1].slice()];
      G.cur = resume.cur;
      G.kickNo = G.kicks[0].length + G.kicks[1].length;
      resetKick();
    } else {
      store('played', (store('played') || 0) + 1);
      newMatch(0);
      saveLocal();
    }
    beginKick();
  }

  /* ---------- drawing ---------- */
  var view = { w: 0, h: 0, dpr: 1 };
  var v = { s: 1, x: 0, y: 0 };
  function resize() {
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = canvas.clientWidth; view.h = canvas.clientHeight;
    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 120); });
  function layout() {
    var W = view.w, H = view.h;
    /* room for the DOM HUD: mode/scoreboard rows on top, hint below;
       the goal (460 wide) always fits, the rest may leave the sides */
    var portrait = W <= 640, landscape = H <= 520 && W > 640;
    var top = portrait ? 178 : landscape ? 84 : 122;
    var bottom = landscape ? 44 : 58;
    var s = Math.min(W / (portrait ? 505 : 560), (H - top - bottom) / 600);
    v = { s: s, x: W / 2 - 400 * s,
          y: portrait ? top + 6 : top + Math.max(0, (H - top - bottom - 600 * s) / 2) };
  }
  function S(x, y) { return { x: v.x + x * v.s, y: v.y + y * v.s }; }
  function text(t, x, y, size, col, align, weight) {
    ctx.font = (weight || 700) + ' ' + size + 'px system-ui, sans-serif';
    ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = col;
    ctx.fillText(t, x, y);
  }
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function draw() {
    var W = view.w, H = view.h;
    if (!W || !H) return;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    layout();
    if (G && G.shake > 0 && !reduced) {
      ctx.translate(rand(-G.shake, G.shake), rand(-G.shake, G.shake) * 0.6);
    }
    var dark = isDark();
    var horizon = S(0, 110).y;
    /* sky / stand */
    var sky = ctx.createLinearGradient(0, 0, 0, Math.max(1, horizon));
    if (dark) { sky.addColorStop(0, '#0d1b3a'); sky.addColorStop(1, '#2a3f73'); }
    else { sky.addColorStop(0, '#7ec3ee'); sky.addColorStop(1, '#cfe9f7'); }
    ctx.fillStyle = sky; ctx.fillRect(-20, -20, W + 40, horizon + 20);
    for (var i = 0; i < 90; i++) {
      var cx = (i * 97) % Math.max(1, W), cy = horizon * 0.3 + ((i * 53) % Math.max(1, horizon * 0.62));
      ctx.fillStyle = ['#ffd23f', '#ff6b6b', '#4fb3ff', '#ffffff'][i % 4];
      ctx.globalAlpha = dark ? 0.4 : 0.55;
      ctx.fillRect(cx, cy, 4, 4);
    }
    ctx.globalAlpha = 1;
    /* stand tiers + gold trim above the pitch */
    ctx.strokeStyle = dark ? 'rgba(255,210,63,.5)' : 'rgba(255,255,255,.65)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-20, horizon - 2); ctx.lineTo(W + 20, horizon - 2); ctx.stroke();
    ctx.strokeStyle = dark ? 'rgba(255,255,255,.14)' : 'rgba(20,60,90,.18)';
    ctx.lineWidth = 2;
    [0.42, 0.68].forEach(function (f) {
      ctx.beginPath(); ctx.moveTo(-20, horizon * f); ctx.lineTo(W + 20, horizon * f); ctx.stroke();
    });
    /* floodlight pylons */
    [0.12, 0.88].forEach(function (fx) {
      var px = W * fx, py = Math.max(26, horizon * 0.2);
      ctx.strokeStyle = dark ? '#9fb4cc' : '#5d7d99'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(px, horizon); ctx.lineTo(px, py + 12); ctx.stroke();
      ctx.fillStyle = dark ? '#16283f' : '#33506b';
      rr(px - 26, py - 14, 52, 26, 5); ctx.fill();
      ctx.fillStyle = dark ? '#fff3c4' : '#eaf6ff';
      for (var r2 = 0; r2 < 2; r2++) for (var c2 = 0; c2 < 4; c2++) {
        ctx.beginPath(); ctx.arc(px - 18 + c2 * 12, py - 6 + r2 * 12, 3.6, 0, 7); ctx.fill();
      }
    });
    if (dark) {
      [0.15, 0.85].forEach(function (lx) {
        var g = ctx.createRadialGradient(W * lx, horizon * 0.15, 2, W * lx, horizon * 0.15, horizon * 0.7);
        g.addColorStop(0, 'rgba(255,255,230,.75)');
        g.addColorStop(1, 'rgba(255,255,230,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, horizon);
      });
    }
    /* pitch stripes */
    ctx.fillStyle = dark ? '#256b3a' : '#2b8a46';
    ctx.fillRect(-20, horizon, W + 40, H - horizon + 20);
    for (var j = 0; j < 12; j++) {
      if (j % 2) continue;
      var y0 = horizon + (H - horizon) * Math.pow(j / 12, 1.4);
      var y1 = horizon + (H - horizon) * Math.pow((j + 1) / 12, 1.4);
      ctx.fillStyle = dark ? '#2b7a42' : '#33994f';
      ctx.fillRect(-20, y0, W + 40, y1 - y0);
    }
    /* penalty box + spot */
    ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 3 * v.s;
    var a = S(60, GY1), b = S(740, GY1), c = S(800, 470), d = S(0, 470);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y);
    ctx.moveTo(a.x, a.y); ctx.lineTo(d.x, d.y);
    ctx.stroke();
    /* penalty arc in front of the box */
    ctx.beginPath();
    ctx.ellipse(S(BALL0.x, 0).x, S(0, 470).y, 150 * v.s, 42 * v.s, 0, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    var sp = S(BALL0.x, BALL0.y);
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.beginPath(); ctx.ellipse(sp.x, sp.y + 22 * v.s, 8 * v.s, 4 * v.s, 0, 0, 7); ctx.fill();
    /* net + frame */
    var g0 = S(GX0, GY0), g1 = S(GX1, GY1);
    ctx.fillStyle = dark ? 'rgba(255,255,255,.07)' : 'rgba(255,255,255,.16)';
    ctx.fillRect(g0.x, g0.y, g1.x - g0.x, g1.y - g0.y);
    ctx.strokeStyle = dark ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.5)';
    ctx.lineWidth = 1;
    for (var x = GX0; x <= GX1; x += 18) {
      var p = S(x, GY0), q = S(x, GY1);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    }
    for (var y = GY0; y <= GY1; y += 18) {
      var p2 = S(GX0, y), q2 = S(GX1, y);
      ctx.beginPath(); ctx.moveTo(p2.x, p2.y); ctx.lineTo(q2.x, q2.y); ctx.stroke();
    }
    /* goal depth: side netting back from the posts */
    var depth = 34 * v.s;
    ctx.strokeStyle = dark ? 'rgba(255,255,255,.4)' : 'rgba(255,255,255,.7)';
    ctx.lineWidth = 2;
    [[g0.x, 1], [g1.x, -1]].forEach(function (side) {
      var x0 = side[0], dir = side[1];
      ctx.beginPath();
      ctx.moveTo(x0, g0.y); ctx.lineTo(x0 + dir * depth, g0.y + depth * 0.55);
      ctx.lineTo(x0 + dir * depth, g1.y); ctx.lineTo(x0, g1.y);
      ctx.stroke();
      for (var t2 = 1; t2 < 4; t2++) {
        ctx.beginPath();
        ctx.moveTo(x0 + dir * depth * t2 / 4, g0.y + depth * 0.55 * t2 / 4);
        ctx.lineTo(x0 + dir * depth * t2 / 4, g1.y);
        ctx.stroke();
      }
    });
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 9 * v.s; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(g0.x, g1.y); ctx.lineTo(g0.x, g0.y); ctx.lineTo(g1.x, g0.y); ctx.lineTo(g1.x, g1.y);
    ctx.stroke();
    if (!G) return;

    drawKeeper();
    if (G.phase === 'runup') drawShooter();
    /* aim marker while shooting */
    if (G.phase === 'aim' && playing) {
      var ap = S(G.aim.x, G.aim.y);
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(ap.x, ap.y, 18 * v.s, 0, 7);
      ctx.moveTo(ap.x - 26 * v.s, ap.y); ctx.lineTo(ap.x + 26 * v.s, ap.y);
      ctx.moveTo(ap.x, ap.y - 26 * v.s); ctx.lineTo(ap.x, ap.y + 26 * v.s);
      ctx.stroke();
      if (G.drag) {
        ctx.setLineDash([8, 8]);
        ctx.beginPath(); ctx.moveTo(sp.x, sp.y); ctx.lineTo(ap.x, ap.y); ctx.stroke();
        ctx.setLineDash([]);
        var pw = dragPower();
        rr(sp.x - 50, sp.y + 40 * v.s, 100, 10, 3);
        ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fill();
        rr(sp.x - 50, sp.y + 40 * v.s, 100 * pw, 10, 3);
        ctx.fillStyle = pw > 0.8 ? '#ff6b6b' : '#ffd23f'; ctx.fill();
      }
    }
    /* dive marker for keyboard choice */
    if (G.phase === 'dive' && playing) {
      var dp = S(G.diveMark.x, G.diveMark.y);
      ctx.strokeStyle = TEAM[1 - G.cur].col; ctx.lineWidth = 3;
      ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.arc(dp.x, dp.y, 30 * v.s, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
      text('dive', dp.x, dp.y, Math.max(11, 15 * v.s), '#ffffff', 'center', 900);
    }
    drawBall();
    /* particles */
    G.fx.forEach(function (f) {
      var fp = S(f.x, f.y);
      ctx.globalAlpha = clamp(1 - f.age / 0.9, 0, 1);
      ctx.fillStyle = f.col;
      ctx.fillRect(fp.x - 3, fp.y - 3, 6, 6);
    });
    ctx.globalAlpha = 1;
    if (G.bannerT > 0 && playing) {
      text(G.banner, W / 2, S(0, 104).y, Math.max(16, 24 * v.s), G.bannerCol, 'center', 900);
    }
    if (G.phase === 'result') {
      var k = reduced ? 1 : clamp((1.6 - G.resultT) * 4, 0, 1);
      ctx.save();
      ctx.translate(W / 2, S(0, 230).y);
      ctx.scale(0.6 + k * 0.4, 0.6 + k * 0.4);
      var mine = kind === 'duo' ? null : G.cur === (kind === 'online' ? mySlot : 0);
      var col = G.result === 'GOAL!'
        ? (mine === false ? '#ff6b6b' : '#ffd23f')
        : (mine === true ? '#ff6b6b' : '#7dffb0');
      text(G.result, 0, 0, Math.max(34, 62 * v.s), col, 'center', 900);
      ctx.restore();
    }
  }
  function drawKeeper() {
    var keeperSlot = 1 - G.cur;
    var p = S(G.keeper.x, G.keeper.y), s = v.s;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(G.keeper.lean * 1.1);
    ctx.scale(s, s);
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.ellipse(0, 0, 34, 8, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = '#1a1a2e'; ctx.lineWidth = 10; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-10, -50); ctx.lineTo(-16, -4);
    ctx.moveTo(10, -50); ctx.lineTo(16, -4);
    ctx.stroke();
    ctx.fillStyle = TEAM[keeperSlot].col;
    rr(-24, -110, 48, 64, 14); ctx.fill();
    /* shape badge: never colour alone */
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(0, -82, 11, 0, 7); ctx.fill();
    text(TEAM[keeperSlot].mark, 0, -81, 13, TEAM[keeperSlot].dark, 'center', 900);
    ctx.strokeStyle = TEAM[keeperSlot].col; ctx.lineWidth = 11;
    var arm = G.keeper.moved ? -1 : 0;
    ctx.beginPath();
    ctx.moveTo(-20, -100); ctx.lineTo(-48, -130 + arm * 10);
    ctx.moveTo(20, -100); ctx.lineTo(48, -130 + arm * 10);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    [-48, 48].forEach(function (sx) {
      ctx.beginPath(); ctx.arc(sx, -134 + arm * 10, 9, 0, 7); ctx.fill();
    });
    ctx.fillStyle = '#f1c9a5';
    ctx.beginPath(); ctx.arc(0, -128, 17, 0, 7); ctx.fill();
    ctx.fillStyle = '#3b2a1a';
    ctx.beginPath(); ctx.arc(0, -134, 17, Math.PI, 0); ctx.fill();
    ctx.restore();
  }
  function drawShooter() {
    var p = S(G.shooterX + 70 * G.runT, 560 + G.runT * 20);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(v.s * 1.3, v.s * 1.3);
    ctx.fillStyle = TEAM[G.cur].col;
    rr(-20, -90, 40, 50, 12); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(0, -66, 9, 0, 7); ctx.fill();
    text(TEAM[G.cur].mark, 0, -65, 11, TEAM[G.cur].dark, 'center', 900);
    ctx.fillStyle = '#f1c9a5';
    ctx.beginPath(); ctx.arc(0, -104, 14, 0, 7); ctx.fill();
    ctx.strokeStyle = '#1a1a2e'; ctx.lineWidth = 9; ctx.lineCap = 'round';
    var step = reduced ? 0 : Math.sin(G.time * 18) * 12;
    ctx.beginPath();
    ctx.moveTo(-8, -42); ctx.lineTo(-10 + step, 0);
    ctx.moveTo(8, -42); ctx.lineTo(10 - step, 0);
    ctx.stroke();
    ctx.restore();
  }
  function drawBall() {
    var ball = G.ball;
    var p = S(ball.x, ball.y);
    var r = Math.max(4, (26 - ball.z * 15) * v.s);
    var shadowY = G.phase === 'flight' && G.kick
      ? lerp(BALL0.y + 20, Math.min(G.kick.ty + 20, GY1 + 10), ball.z)
      : ball.y + 20;
    var sh = S(ball.x, shadowY);
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.ellipse(sh.x, sh.y, r, r * 0.35, 0, 0, 7); ctx.fill();
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(ball.spin);
    var g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#cfd6e0');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
    ctx.fillStyle = '#1a1a2e';
    ctx.beginPath();
    for (var i = 0; i < 5; i++) {
      var ang = i * Math.PI * 2 / 5 - Math.PI / 2;
      ctx.lineTo(Math.cos(ang) * r * 0.35, Math.sin(ang) * r * 0.35);
    }
    ctx.closePath(); ctx.fill();
    for (var j = 0; j < 5; j++) {
      var a2 = j * Math.PI * 2 / 5 + Math.PI / 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a2) * r * 0.85, Math.sin(a2) * r * 0.85, r * 0.2, 0, 7);
      ctx.fill();
    }
    ctx.restore();
  }
  function hudName(slot) {
    if (kind === 'cpu') return slot === 0 ? 'YOU' : 'CPU';
    if (kind === 'duo') return slot === 0 ? 'P1' : 'P2';
    return slot === mySlot ? 'YOU' : 'RIVAL';
  }
  /* ---------- input ---------- */
  function toScene(px, py) { return { x: (px - v.x) / v.s, y: (py - v.y) / v.s }; }
  function dragPower() {
    if (!G.drag || !G.dragStart) return 0.5;
    return clamp(Math.hypot(G.drag.x - G.dragStart.x, G.drag.y - G.dragStart.y) / (220 * v.s), 0.1, 1);
  }
  var dragId = null;
  canvas.addEventListener('pointerdown', function (e) {
    if (!canChoose()) return;
    var r = canvas.getBoundingClientRect();
    var px = e.clientX - r.left, py = e.clientY - r.top;
    var q = toScene(px, py);
    if (G.phase === 'aim') {
      if (q.y < GY1 + 30 && q.x > GX0 - 60 && q.x < GX1 + 60) {
        G.aim = q;
        lockShot(q.x, q.y, 0.5);
      } else {
        dragId = e.pointerId;
        G.dragStart = { x: px, y: py };
        G.drag = { x: px, y: py };
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      }
    } else if (G.phase === 'dive') {
      lockDive(q.x, q.y);
    } else if (kind === 'cpu' && G.cur === 1) {
      lockDive(q.x, q.y);
    }
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!G || dragId !== e.pointerId || !G.drag) return;
    var r = canvas.getBoundingClientRect();
    G.drag = { x: e.clientX - r.left, y: e.clientY - r.top };
    var dx = G.drag.x - G.dragStart.x, dy = G.drag.y - G.dragStart.y;
    G.aim = {
      x: clamp(400 + dx * 1.6, 100, 700),
      y: clamp(330 + dy * 1.1, 60, 360)
    };
  });
  function pointerEnd(e, cancelled) {
    if (dragId !== e.pointerId) return;
    dragId = null;
    if (!G || !G.drag) return;
    if (!cancelled && G.phase === 'aim' && canChoose()) {
      var pw = dragPower();
      if (Math.hypot(G.drag.x - G.dragStart.x, G.drag.y - G.dragStart.y) > 14) {
        lockShot(G.aim.x, G.aim.y, pw);
        return;
      }
      announce('Drag further from the ball to set the power, or tap a spot in the goal.');
    }
    G.drag = null; G.dragStart = null;
  }
  canvas.addEventListener('pointerup', function (e) { pointerEnd(e, false); });
  canvas.addEventListener('pointercancel', function (e) { pointerEnd(e, true); });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
    if (e.key === 'Escape' || e.key.toLowerCase() === 'p') {
      if (panelOpen && panelKind === 'pause') { paused = false; hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (e.key.toLowerCase() === 'm' && !e.repeat) {
      muted = !muted; store('muted', muted); syncSound();
      if (!muted) sClick();
      return;
    }
    if (!canChoose() || e.repeat) return;
    var used = true, st = 40;
    if (G.phase === 'aim') {
      if (e.key === 'ArrowLeft') G.aim.x = clamp(G.aim.x - st, 120, 680);
      else if (e.key === 'ArrowRight') G.aim.x = clamp(G.aim.x + st, 120, 680);
      else if (e.key === 'ArrowUp') G.aim.y = clamp(G.aim.y - st, 90, 340);
      else if (e.key === 'ArrowDown') G.aim.y = clamp(G.aim.y + st, 90, 340);
      else if (e.key === ' ' || e.key === 'Enter') lockShot(G.aim.x, G.aim.y, 0.55);
      else used = false;
    } else if (G.phase === 'dive') {
      if (e.key === 'ArrowLeft') G.diveMark.x = clamp(G.diveMark.x - st, GX0 + 30, GX1 - 30);
      else if (e.key === 'ArrowRight') G.diveMark.x = clamp(G.diveMark.x + st, GX0 + 30, GX1 - 30);
      else if (e.key === 'ArrowUp') G.diveMark.y = clamp(G.diveMark.y - st, GY0 + 40, GY1 - 20);
      else if (e.key === 'ArrowDown') G.diveMark.y = clamp(G.diveMark.y + st, GY0 + 40, GY1 - 20);
      else if (e.key === ' ' || e.key === 'Enter') lockDive(G.diveMark.x, G.diveMark.y);
      else used = false;
    } else if (kind === 'cpu' && G.cur === 1) {
      var map = {
        ArrowLeft: [GX0 + 60, 260], ArrowRight: [GX1 - 60, 260],
        ArrowUp: [400, GY0 + 40], ArrowDown: [400, GY1 - 30]
      };
      if (map[e.key]) lockDive(map[e.key][0], map[e.key][1]);
      else used = false;
    } else used = false;
    if (used) e.preventDefault();
  });

  /* ---------- update loop ---------- */
  function update(dt) {
    if (!G) return;
    G.time += dt;
    G.bannerT -= dt;
    G.shake = Math.max(0, G.shake - dt * 18);
    G.fx.forEach(function (f) { f.age += dt; f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 420 * dt; });
    G.fx = G.fx.filter(function (f) { return f.age < 0.9; });
    G.t += dt;
    if (G.phase === 'runup') {
      G.runT -= dt;
      G.shooterX = 400 + (reduced ? 0 : Math.sin(G.time * 10) * 3);
      if (G.runT <= 0) cpuKickNow();
    }
    if (G.phase === 'flight' && G.kick) {
      var k = clamp(G.t / G.kick.dur, 0, 1);
      var e = easeOut(k);
      G.ball.z = k;
      G.ball.x = lerp(BALL0.x, G.kick.tx, e) + Math.sin(k * Math.PI) * G.kick.curve;
      G.ball.y = lerp(BALL0.y, G.kick.ty, e) - Math.sin(k * Math.PI) * 30;
      G.ball.spin += dt * 20;
      if (k >= 1) resolveFlight();
    }
    /* keeper dives toward the locked spot */
    var keeper = G.keeper;
    keeper.t += dt;
    if (keeper.t > keeper.delay && (keeper.tx !== 400 || keeper.ty !== GY1)) {
      var kk = clamp((keeper.t - keeper.delay) / 0.32, 0, 1);
      keeper.x = lerp(400, keeper.tx, easeOut(kk));
      keeper.y = lerp(GY1, keeper.ty, easeOut(kk));
      keeper.lean = (keeper.tx - 400) / 230;
      keeper.moved = true;
    }
    if (G.phase === 'result') {
      G.resultT -= dt;
      if (G.ball.bounce) {
        G.ball.x += G.ball.bounce.vx * dt;
        G.ball.y += G.ball.bounce.vy * dt;
        G.ball.bounce.vy += 400 * dt;
      }
      if (G.resultT <= 0) {
        if (kind === 'online' && pendingSnap) {
          var snap = pendingSnap;
          pendingSnap = null;
          applyAuth(snap);
        } else if (kind !== 'online') afterResult();
      }
    }
  }
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (playing && (!paused || kind === 'online') && (!panelOpen || kind === 'online')) update(dt);
    if (kind === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} pingProbe(); }
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && G && !G.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && G && !G.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu, 'waiting');
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
    draw();
    syncHud();
  }

  /* ---------- wiring ---------- */
  function segGroup(selector, attr, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset[attr];
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset[attr];
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
        updateRecord();
      });
    });
  }
  segGroup('.seg-btn.lvl', 'level', level, function (val) { level = val; store('level', val); });
  document.getElementById('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  document.getElementById('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  document.getElementById('btn-continue').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    var save = store('save');
    if (save && save.kicks) startLocal(save.kind === 'duo' ? 'duo' : 'cpu', save);
  });
  document.getElementById('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Penalty Shootout', onReady: startOnline, onCancel: openMenu });
  });
  document.getElementById('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = document.getElementById('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  syncSound(); updateRecord();

  /* fullscreen: red button inside the game, also in the menu.
     iPhone Safari has no element fullscreen: button hidden.
     If the request is refused (iframe without allowfullscreen) it hides. */
  var btnFs = document.getElementById('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && kind !== 'online' && !panelOpen && !(G && G.over)) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* Screenshot/test hook: arrange(n) puts a live scene on screen
     (0 cpu aim with drag, 1 duo dive choice, 2 goal result).
     state() never exposes a locked secret choice. */
  function arrange(n) {
    playing = true; paused = false;
    startEl.classList.add('hidden');
    hidePanel();
    layout();
    if (n === 1) {
      kind = 'duo';
      newMatch(0);
      G.kicks = [[true, false, true], [true, true]];
      G.cur = 1; G.kickNo = 5;
      resetKick();
      G.shotChoice = { type: 'shot', x: 220, y: 180, p: 0.6 };
      G.phase = 'dive';
      G.diveMark = { x: 250, y: 210 };
      say('Player 1 to dive', TEAM[0].col, 99);
    } else if (n === 2) {
      kind = 'cpu';
      newMatch(0);
      G.kicks = [[true, false, true, true], [true, true, false]];
      G.cur = 0; G.kickNo = 7;
      resetKick();
      G.kick = { tx: 590, ty: 170, dur: 0.5, curve: 0, kx: 260, ky: 260, goal: true, result: 'GOAL!' };
      G.phase = 'result'; G.result = 'GOAL!'; G.resultT = 1.2;
      G.ball.x = 590; G.ball.y = 170; G.ball.z = 1;
      G.keeper.x = 260; G.keeper.y = 300; G.keeper.tx = 260; G.keeper.ty = 300;
      G.keeper.lean = -0.6; G.keeper.moved = true;
      burst(400, 230, ['#ffd23f', '#ffffff', TEAM[0].col], 42);
    } else {
      kind = 'cpu';
      newMatch(0);
      G.kicks = [[true, false, true], [true, true, false]];
      G.cur = 0; G.kickNo = 6;
      resetKick();
      G.phase = 'aim';
      G.aim = { x: 560, y: 175 };
      var bp = S(BALL0.x, BALL0.y), ap = S(560, 175);
      G.dragStart = { x: bp.x, y: bp.y };
      G.drag = { x: bp.x + (ap.x - bp.x) * 0.55, y: bp.y + (ap.y - bp.y) * 0.55 };
      say('Your kick', TEAM[0].col, 99);
    }
    draw();
  }
  window.__penaltyShootout = {
    arrange: arrange,
    state: function () {
      return G ? {
        kind: kind, phase: G.phase, cur: G.cur, first: G.first,
        kickNo: G.kickNo, matchId: G.matchId,
        kicks: [G.kicks[0].slice(), G.kicks[1].slice()],
        score: [scoreOf(G.kicks[0]), scoreOf(G.kicks[1])],
        over: G.over, winner: G.winner, result: G.result,
        locked: !!myChoice, peerCommitted: !!peerCommit,
        panel: panelKind, mySlot: mySlot, level: level
      } : null;
    },
    lockShot: function (x, y, p) { return canChoose() ? lockShot(x, y, p) : false; },
    lockDive: function (x, y) { return canChoose() ? lockDive(x, y) : false; },
    fastForward: function () {
      var guard = 0;
      while (G && guard++ < 6000 &&
             (G.phase === 'flight' || G.phase === 'result' || G.phase === 'runup')) {
        update(0.05);
      }
      return guard;
    },
    debugSet: function (o) {
      if (!G) return;
      if (o.kicks) G.kicks = [o.kicks[0].slice(), o.kicks[1].slice()];
      if (o.cur !== undefined) G.cur = o.cur;
      if (o.first !== undefined) G.first = o.first;
      G.kickNo = G.kicks[0].length + G.kicks[1].length;
      G.over = false; G.winner = -1;
      resetKick();
      beginKick();
    }
  };

  resize();
  kind = 'cpu';
  newMatch(0);
  playing = false;
  G.kicks = [[true, false, true], [true, true, false]];
  G.phase = 'aim';
  G.aim = { x: 560, y: 175 };
  requestAnimationFrame(frame);
})();
