// ================================================================
//  PENALTY SHOOTOUT — PewPlay
//  @bg #1d6b35
//  @accent #ffd23f
//  5 rigori a testa, poi a oltranza. Quando tiri: trascina dal pallone
//  o tocca un punto della porta. Quando pari: tocca dove tuffarti.
//  Scena logica 800×600 scalata; il prato riempie tutto lo schermo.
// ================================================================
(function () {
  'use strict';
  const { clamp, rand, sfx, store } = PP;

  const GAME_ID = 'penalty-shootout';
  const LEVELS = ['Easy', 'Normal', 'Hard'];
  const GX0 = 170, GX1 = 630, GY0 = 130, GY1 = 330;   // porta
  const BALL0 = { x: 400, y: 530 };

  let level = 1;
  let v, round, turnShoot, kicks, phase, t, ball, keeper, aim, result, resultT, dragStart, drag, dive, runT, shooterX;

  const scoreOf = arr => arr.filter(Boolean).length;

  function start() {
    kicks = { you: [], cpu: [] };
    round = 0; turnShoot = true; aim = { x: 400, y: 230 };
    nextKick();
  }
  function nextKick() {
    phase = turnShoot ? 'aim' : 'runup';
    t = 0; result = ''; resultT = 0; drag = null; dragStart = null; dive = null; runT = 0;
    ball = { x: BALL0.x, y: BALL0.y, z: 0, tx: 0, ty: 0, dur: 0.55, spin: 0, curve: 0 };
    keeper = { x: 400, y: 330, tx: 400, ty: 330, lean: 0, t: 0 };
    shooterX = 400;
    if (!turnShoot) {
      // il computer sceglie dove tirare
      const miss = Math.random() < [0.18, 0.1, 0.06][level];
      ball.tx = miss ? PP.pick([rand(GX0 - 60, GX0 - 10), rand(GX1 + 10, GX1 + 60)]) : rand(GX0 + 18, GX1 - 18);
      ball.ty = miss ? rand(GY0 + 40, GY1 - 20) : rand(GY0 + 18, GY1 - 18);
      ball.dur = [0.75, 0.62, 0.5][level];
      ball.curve = rand(-30, 30);
      runT = 1.0;
    }
  }

  // ── TIRO DEL GIOCATORE ──────────────────────────
  function shoot(tx, ty, power) {
    if (phase !== 'aim') return;
    // errore casuale: più grande se il tiro è molto forte
    const err = 6 + power * 22;
    ball.tx = tx + rand(-err, err); ball.ty = ty + rand(-err, err) - power * 18;
    ball.dur = 0.65 - power * 0.22; ball.curve = rand(-20, 20);
    phase = 'flight'; t = 0;
    sfx.noise(0.12, 0.35, 900); sfx.tone(120, 0.1, 'sine', 0.3, 60);
    // il portiere sceglie un lato
    const guess = Math.random() < [0.28, 0.4, 0.55][level];
    const kx = guess ? clamp(ball.tx, GX0 + 40, GX1 - 40) : rand(GX0 + 40, GX1 - 40);
    const ky = guess ? clamp(ball.ty, GY0 + 40, GY1 - 30) : rand(GY0 + 50, GY1 - 30);
    keeper.tx = kx; keeper.ty = ky; keeper.t = 0; keeper.delay = rand(0.05, 0.18);
  }

  // ── TIRO DEL COMPUTER ───────────────────────────
  function cpuKick() {
    phase = 'flight'; t = 0;
    sfx.noise(0.12, 0.35, 900); sfx.tone(120, 0.1, 'sine', 0.3, 60);
  }
  function playerDive(x, y) {
    if (dive || (phase !== 'runup' && phase !== 'flight')) return;
    dive = { x: clamp(x, GX0 + 30, GX1 - 30), y: clamp(y, GY0 + 40, GY1 - 20) };
    keeper.tx = dive.x; keeper.ty = dive.y; keeper.t = 0; keeper.delay = 0;
    sfx.tone(300, 0.08, 'triangle', 0.1);
  }

  function resolve() {
    const inGoal = ball.tx > GX0 + 6 && ball.tx < GX1 - 6 && ball.ty > GY0 + 6 && ball.ty < GY1;
    const post = !inGoal && ((Math.abs(ball.tx - GX0) < 12 || Math.abs(ball.tx - GX1) < 12) && ball.ty > GY0 && ball.ty < GY1 || (Math.abs(ball.ty - GY0) < 12 && ball.tx > GX0 && ball.tx < GX1));
    const reach = turnShoot ? [62, 72, 82][level] : 84;
    const kp = { x: keeper.x, y: keeper.y - 40 };
    const saved = inGoal && Math.hypot(kp.x - ball.tx, kp.y - ball.ty) < reach;
    const goal = inGoal && !saved;
    (turnShoot ? kicks.you : kicks.cpu).push(goal);
    result = goal ? 'GOAL!' : saved ? 'SAVED!' : post ? 'OFF THE POST!' : 'MISSED!';
    phase = 'result'; resultT = 1.6;
    const good = turnShoot ? goal : !goal;
    if (good) { sfx.win(); PP.burst(PP.W / 2, PP.H * 0.35, ['#ffd23f', '#fff', '#2ec4b6'], 40, 360, 5, 1.1, 300); }
    else { sfx.tone(220, 0.3, 'sawtooth', 0.1, 120); PP.shake = 6; }
    if (post) sfx.tone(1200, 0.25, 'square', 0.08, 900);
    if (saved) { ball.bounce = { vx: (ball.x - kp.x) * 2 + rand(-80, 80), vy: 200 }; }
  }

  function decided() {
    const a = scoreOf(kicks.you), b = scoreOf(kicks.cpu), na = kicks.you.length, nb = kicks.cpu.length;
    if (na <= 5 && nb <= 5) {
      if (a + (5 - na) < b) return 'cpu';
      if (b + (5 - nb) < a) return 'you';
      if (na === 5 && nb === 5) return a > b ? 'you' : b > a ? 'cpu' : null;
      return null;
    }
    if (na === nb) return a > b ? 'you' : b > a ? 'cpu' : null;
    return null;
  }

  function afterResult() {
    const d = decided();
    if (d) {
      const st = store.get('stats', { w: 0, l: 0 });
      if (d === 'you') st.w++; else st.l++;
      store.set('stats', st);
      phase = 'done';
      PP.game.overDelay = 300;
      PP.over(d === 'you' ? 'You win the shootout!' : 'You lose the shootout', `${scoreOf(kicks.you)} – ${scoreOf(kicks.cpu)} · ${LEVELS[level]}\nShootouts won ${st.w} · lost ${st.l}`);
      return;
    }
    turnShoot = !turnShoot;
    nextKick();
  }

  function update(dt) {
    t += dt;
    if (phase === 'runup') {
      runT -= dt; shooterX = 400 + Math.sin(PP.time * 10) * 3;
      if (runT <= 0) cpuKick();
    }
    if (phase === 'flight') {
      const k = clamp(t / ball.dur, 0, 1);
      ball.z = k;
      const e = PP.easeOut(k);
      ball.x = PP.lerp(BALL0.x, ball.tx, e) + Math.sin(k * Math.PI) * ball.curve;
      ball.y = PP.lerp(BALL0.y, ball.ty, e) - Math.sin(k * Math.PI) * 30;
      ball.spin += dt * 20;
      if (k >= 1) resolve();
    }
    // portiere
    keeper.t += dt;
    const delay = keeper.delay || 0;
    if (keeper.t > delay && (keeper.tx !== 400 || keeper.ty !== 330)) {
      const k = clamp((keeper.t - delay) / 0.32, 0, 1);
      keeper.x = PP.lerp(400, keeper.tx, PP.easeOut(k));
      keeper.y = PP.lerp(330, keeper.ty + 40, PP.easeOut(k));
      keeper.lean = (keeper.tx - 400) / 230;
      keeper.moved = true;
    }
    if (phase === 'result') {
      resultT -= dt;
      if (ball.bounce) { ball.x += ball.bounce.vx * dt; ball.y += ball.bounce.vy * dt; ball.bounce.vy += 400 * dt; }
      if (resultT <= 0) afterResult();
    }
    if (phase === 'aim' && drag) { const dx = drag.x - dragStart.x, dy = drag.y - dragStart.y; aim = { x: clamp(400 + dx * 1.6, 100, 700), y: clamp(330 + dy * 1.1, 60, 360) }; }
  }

  // ── DISEGNO ─────────────────────────────────────
  const S = (x, y) => ({ x: v.x + x * v.s, y: v.y + y * v.s });
  function draw(ctx, W, H) {
    // la porta (larga 460) deve entrare sempre; il resto della scena può uscire ai lati
    const sc = Math.min(W / 560, H / 600);
    v = { s: sc, x: W / 2 - 400 * sc, y: H / 2 - 300 * sc };
    // cielo e tribuna
    const horizon = S(0, 110).y;
    ctx.fillStyle = PP.vgrad(0, horizon, '#0d1b3a', '#2a3f73'); ctx.fillRect(0, 0, W, horizon);
    for (let i = 0; i < 70; i++) { const x = (i * 97) % W, y = horizon * 0.35 + ((i * 53) % Math.max(1, horizon * 0.6)); ctx.fillStyle = ['#ffd23f', '#ff6b6b', '#4fb3ff', '#fff'][i % 4]; ctx.globalAlpha = 0.35; ctx.fillRect(x, y, 4, 4); }
    ctx.globalAlpha = 1;
    for (const lx of [0.15, 0.85]) { const g = ctx.createRadialGradient(W * lx, horizon * 0.15, 2, W * lx, horizon * 0.15, horizon * 0.6); g.addColorStop(0, 'rgba(255,255,230,.7)'); g.addColorStop(1, 'rgba(255,255,230,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, horizon); }
    // prato a strisce
    ctx.fillStyle = '#2b8a46'; ctx.fillRect(0, horizon, W, H - horizon);
    for (let i = 0; i < 12; i++) { if (i % 2) continue; const y0 = horizon + (H - horizon) * Math.pow(i / 12, 1.4), y1 = horizon + (H - horizon) * Math.pow((i + 1) / 12, 1.4); ctx.fillStyle = '#33994f'; ctx.fillRect(0, y0, W, y1 - y0); }
    // area di rigore
    ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 3 * v.s;
    const a = S(60, 330), b = S(740, 330), c = S(800, 470), d = S(0, 470);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.moveTo(a.x, a.y); ctx.lineTo(d.x, d.y); ctx.stroke();
    const sp = S(400, 530); ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.beginPath(); ctx.ellipse(sp.x, sp.y + 22 * v.s, 8 * v.s, 4 * v.s, 0, 0, 7); ctx.fill();
    // rete
    const g0 = S(GX0, GY0), g1 = S(GX1, GY1);
    ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(g0.x, g0.y, g1.x - g0.x, g1.y - g0.y);
    ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = 1;
    for (let x = GX0; x <= GX1; x += 18) { const p = S(x, GY0), q = S(x, GY1); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
    for (let y = GY0; y <= GY1; y += 18) { const p = S(GX0, y), q = S(GX1, y); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
    // pali
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 9 * v.s; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(g0.x, g1.y); ctx.lineTo(g0.x, g0.y); ctx.lineTo(g1.x, g0.y); ctx.lineTo(g1.x, g1.y); ctx.stroke();
    if (!kicks) return;

    drawKeeper(ctx);
    // mirino
    if (phase === 'aim') {
      const p = S(aim.x, aim.y);
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, 18 * v.s, 0, 7); ctx.moveTo(p.x - 26 * v.s, p.y); ctx.lineTo(p.x + 26 * v.s, p.y); ctx.moveTo(p.x, p.y - 26 * v.s); ctx.lineTo(p.x, p.y + 26 * v.s); ctx.stroke();
      if (drag) { const bp = S(BALL0.x, BALL0.y); ctx.setLineDash([8, 8]); ctx.beginPath(); ctx.moveTo(bp.x, bp.y); ctx.lineTo(p.x, p.y); ctx.stroke(); ctx.setLineDash([]); const pw = power(); PP.rr(bp.x - 50, bp.y + 40 * v.s, 100, 10, 5); ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fill(); PP.rr(bp.x - 50, bp.y + 40 * v.s, 100 * pw, 10, 5); ctx.fillStyle = pw > 0.8 ? '#ff6b6b' : '#ffd23f'; ctx.fill(); }
    }
    if (!turnShoot && (phase === 'runup' || phase === 'flight') && !dive) { PP.text('Tap where to dive!', W / 2, S(0, 380).y, Math.max(18, 26 * v.s), '#fff', 'center', 900); }
    if (!turnShoot && phase === 'runup') drawShooter(ctx);
    drawBall(ctx);
    PP.drawFx();
    if (phase === 'result') { const k = clamp((1.6 - resultT) * 4, 0, 1); ctx.save(); ctx.translate(W / 2, S(0, 230).y); ctx.scale(0.6 + k * 0.4, 0.6 + k * 0.4); PP.text(result, 0, 0, Math.max(36, 64 * v.s), result === 'GOAL!' ? (turnShoot ? '#ffd23f' : '#ff6b6b') : (turnShoot ? '#ff6b6b' : '#7dffb0'), 'center', 900); ctx.restore(); }
    drawScore(ctx, W);
    if (phase === 'aim') PP.text('Drag from the ball or tap the goal to shoot', W / 2, H - 16, 13, 'rgba(255,255,255,.85)', 'center', 700);
  }

  function drawKeeper(ctx) {
    const p = S(keeper.x, keeper.y);
    const s = v.s;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(keeper.lean * 1.1); ctx.scale(s, s);
    const col = turnShoot ? '#ff8c42' : '#2ec4b6';
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(0, 0, 34, 8, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = '#1a1a2e'; ctx.lineWidth = 10; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-10, -50); ctx.lineTo(-16, -4); ctx.moveTo(10, -50); ctx.lineTo(16, -4); ctx.stroke();
    ctx.fillStyle = col; PP.rr(-24, -110, 48, 64, 14); ctx.fill();
    ctx.strokeStyle = col; ctx.lineWidth = 11;
    const arm = keeper.moved ? -1 : 0;
    ctx.beginPath(); ctx.moveTo(-20, -100); ctx.lineTo(-48, -130 + arm * 10); ctx.moveTo(20, -100); ctx.lineTo(48, -130 + arm * 10); ctx.stroke();
    ctx.fillStyle = '#fff'; for (const sx of [-48, 48]) { ctx.beginPath(); ctx.arc(sx, -134 + arm * 10, 9, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#f1c9a5'; ctx.beginPath(); ctx.arc(0, -128, 17, 0, 7); ctx.fill();
    ctx.fillStyle = '#3b2a1a'; ctx.beginPath(); ctx.arc(0, -134, 17, Math.PI, 0); ctx.fill();
    ctx.restore();
  }
  function drawShooter(ctx) {
    const p = S(shooterX + 70 * (runT), 560 + runT * 20);
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(v.s * 1.3, v.s * 1.3);
    ctx.fillStyle = '#e63946'; PP.rr(-20, -90, 40, 50, 12); ctx.fill();
    ctx.fillStyle = '#f1c9a5'; ctx.beginPath(); ctx.arc(0, -104, 14, 0, 7); ctx.fill();
    ctx.strokeStyle = '#1a1a2e'; ctx.lineWidth = 9; ctx.lineCap = 'round';
    const step = Math.sin(PP.time * 18) * 12;
    ctx.beginPath(); ctx.moveTo(-8, -42); ctx.lineTo(-10 + step, 0); ctx.moveTo(8, -42); ctx.lineTo(10 - step, 0); ctx.stroke();
    ctx.restore();
  }
  function drawBall(ctx) {
    const p = S(ball.x, ball.y);
    const r = (26 - ball.z * 15) * v.s;
    const shadow = S(ball.x, phase === 'flight' ? PP.lerp(BALL0.y + 20, Math.min(ball.ty + 20, GY1 + 10), ball.z) : ball.y + 20);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(shadow.x, shadow.y, r, r * 0.35, 0, 0, 7); ctx.fill();
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ball.spin);
    const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
    g.addColorStop(0, '#fff'); g.addColorStop(1, '#cfd6e0');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
    ctx.fillStyle = '#1a1a2e';
    ctx.beginPath(); for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5 - Math.PI / 2; ctx.lineTo(Math.cos(a) * r * 0.35, Math.sin(a) * r * 0.35); } ctx.closePath(); ctx.fill();
    for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5 + Math.PI / 2; ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85, r * 0.2, 0, 7); ctx.fill(); }
    ctx.restore();
  }
  function drawScore(ctx, W) {
    const rows = [['YOU', kicks.you, '#ffd23f'], ['CPU', kicks.cpu, '#2ec4b6']];
    const n = Math.max(5, kicks.you.length, kicks.cpu.length);
    rows.forEach(([name, arr, col], r) => {
      const y = 24 + r * 26;
      PP.text(name, 14, y, 14, col, 'left', 900);
      PP.text(String(scoreOf(arr)), 54, y, 16, '#fff', 'left', 900);
      for (let i = 0; i < n; i++) {
        const x = 84 + i * 20;
        if (i < arr.length) PP.circle(x, y, 7, arr[i] ? '#5ac46e' : '#e63946');
        else { ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.stroke(); }
      }
    });
    if (W >= 640) PP.text(turnShoot ? 'You shoot' : 'You save', W / 2, 24, 16, '#fff', 'center', 900);
    else PP.text(turnShoot ? 'You shoot' : 'You save', 14, 74, 15, '#fff', 'left', 900);
  }

  // ── INPUT ───────────────────────────────────────
  const toScene = p => ({ x: (p.x - v.x) / v.s, y: (p.y - v.y) / v.s });
  const power = () => drag ? clamp(Math.hypot(drag.x - dragStart.x, drag.y - dragStart.y) / (220 * v.s), 0.1, 1) : 0.5;
  function pointerDown(p) {
    const q = toScene(p);
    if (turnShoot && phase === 'aim') {
      if (q.y < GY1 + 30 && q.x > GX0 - 60 && q.x < GX1 + 60) { aim = q; shoot(q.x, q.y, 0.5); }
      else { dragStart = p; drag = p; }
    } else if (!turnShoot) playerDive(q.x, q.y);
  }
  function pointerMove(p) { if (drag) drag = p; }
  function pointerUp() { if (drag && phase === 'aim') { const pw = power(); shoot(aim.x, aim.y, pw); } drag = null; }
  function keyDown(code) {
    if (turnShoot && phase === 'aim') {
      const st = 40;
      if (code === 'ArrowLeft') aim.x = clamp(aim.x - st, 120, 680);
      if (code === 'ArrowRight') aim.x = clamp(aim.x + st, 120, 680);
      if (code === 'ArrowUp') aim.y = clamp(aim.y - st, 90, 340);
      if (code === 'ArrowDown') aim.y = clamp(aim.y + st, 90, 340);
      if (code === 'Space' || code === 'Enter') shoot(aim.x, aim.y, 0.55);
    } else if (!turnShoot) {
      const map = { ArrowLeft: [GX0 + 60, 260], ArrowRight: [GX1 - 60, 260], ArrowUp: [400, GY0 + 40], ArrowDown: [400, GY1 - 30] };
      if (map[code]) playerDive(...map[code]);
    }
  }

  function demo(n) {
    start();
    kicks = { you: [true, false, true, true].slice(0, n + 1), cpu: [true, true, false].slice(0, n) };
    if (n === 1) { turnShoot = true; nextKick(); aim = { x: 560, y: 175 }; dragStart = { x: 300, y: 500 }; drag = { x: 420, y: 300 }; }
    if (n === 2) { turnShoot = true; nextKick(); phase = 'result'; result = 'GOAL!'; resultT = 1.2; ball.x = 590; ball.y = 170; ball.z = 1; keeper.x = 260; keeper.y = 300; keeper.lean = -0.6; keeper.moved = true; PP.burst(PP.W / 2, PP.H * 0.35, ['#ffd23f', '#fff', '#2ec4b6'], 40, 200, 5, 2, 0); }
    if (n === 3) { turnShoot = false; nextKick(); phase = 'flight'; ball.x = 330; ball.y = 340; ball.z = 0.6; keeper.x = 280; keeper.y = 320; keeper.lean = -0.5; keeper.moved = true; dive = { x: 260, y: 250 }; }
    PP.game.update = () => {};
  }

  function icon(c, S2) {
    const g = c.createLinearGradient(0, 0, 0, S2); g.addColorStop(0, '#1d3a73'); g.addColorStop(0.45, '#1d3a73'); g.addColorStop(0.45, '#2b8a46'); g.addColorStop(1, '#1e6b35');
    c.fillStyle = g; c.fillRect(0, 0, S2, S2);
    c.strokeStyle = 'rgba(255,255,255,.3)'; c.lineWidth = 1.5;
    for (let x = S2 * 0.2; x <= S2 * 0.8; x += S2 * 0.04) { c.beginPath(); c.moveTo(x, S2 * 0.25); c.lineTo(x, S2 * 0.55); c.stroke(); }
    for (let y = S2 * 0.25; y <= S2 * 0.55; y += S2 * 0.04) { c.beginPath(); c.moveTo(S2 * 0.2, y); c.lineTo(S2 * 0.8, y); c.stroke(); }
    c.strokeStyle = '#fff'; c.lineWidth = S2 * 0.025; c.lineCap = 'round';
    c.beginPath(); c.moveTo(S2 * 0.2, S2 * 0.55); c.lineTo(S2 * 0.2, S2 * 0.25); c.lineTo(S2 * 0.8, S2 * 0.25); c.lineTo(S2 * 0.8, S2 * 0.55); c.stroke();
    const r = S2 * 0.1, bx = S2 * 0.62, by = S2 * 0.38;
    c.fillStyle = '#fff'; c.beginPath(); c.arc(bx, by, r, 0, 7); c.fill();
    c.fillStyle = '#1a1a2e'; c.beginPath(); for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5 - Math.PI / 2; c.lineTo(bx + Math.cos(a) * r * 0.38, by + Math.sin(a) * r * 0.38); } c.fill();
    c.strokeStyle = '#ffd23f'; c.lineWidth = S2 * 0.012; c.setLineDash([S2 * 0.03, S2 * 0.02]); c.beginPath(); c.moveTo(S2 * 0.5, S2 * 0.8); c.quadraticCurveTo(S2 * 0.48, S2 * 0.5, bx - r, by + r * 0.4); c.stroke();
  }

  const realUpdate = update;
  PP.run({
    id: GAME_ID,
    title: 'Penalty Shootout',
    intro: 'Five penalties each, then sudden death.\nShoot: drag from the ball or tap the goal. Save: tap where the keeper should dive.',
    choices: () => [{ label: 'Difficulty', options: LEVELS, value: level, onChange: i => { level = i; store.set('level', i); PP.showMain(); } }],
    bestText: () => { const s = store.get('stats', { w: 0, l: 0 }); return s.w + s.l ? `Shootouts won ${s.w} · lost ${s.l}` : ''; },
    pauseText: () => `${scoreOf(kicks.you)} – ${scoreOf(kicks.cpu)}`,
    init() { level = store.get('level', 1); },
    start() { PP.game.update = realUpdate; start(); },
    update, draw, pointerDown, pointerMove, pointerUp, keyDown, demo, icon,
  });
})();
