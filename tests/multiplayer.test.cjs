// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// penalty-shootout online relay, finto Firebase semantica RTDB vera, diretto off.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => { delete window.RTCPeerConnection; });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  const pages = [host, guest];
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(3500);
  const st = async p => p.evaluate(() => window.__penaltyShootout.state());
  const show = async label => console.log(label, 'HOST', JSON.stringify(await st(host)), 'GUEST', JSON.stringify(await st(guest)));
  await show('join');

  async function settle() {
    for (let i = 0; i < 40; i++) {
      await host.evaluate(() => window.__penaltyShootout.fastForward());
      await guest.evaluate(() => window.__penaltyShootout.fastForward());
      const hs = await st(host), gs = await st(guest);
      const ready = s => s.over || s.phase === 'aim' || s.phase === 'dive';
      if (ready(hs) && ready(gs)) return [hs, gs];
      await sleep(200);
    }
    return [await st(host), await st(guest)];
  }
  // slot 0 scores (corner, keeper dives far), slot 1 saved (centre, keeper centre)
  async function playKick(label, checkPrivacy) {
    const [hs] = await settle();
    if (hs.over) return hs;
    const shooter = pages[hs.cur], keeper = pages[1 - hs.cur];
    const shot = hs.cur === 0 ? [220, 180, 0.1] : [400, 230, 0.1];
    const dive = hs.cur === 0 ? [580, 300] : [400, 230];
    const okS = await shooter.evaluate(([x, y, p]) => window.__penaltyShootout.lockShot(x, y, p), shot);
    if (checkPrivacy) {
      await sleep(1200);
      const ks = await st(keeper);
      const dom = await keeper.evaluate(() => document.body.innerText);
      console.log('privacy: keeper peerCommitted', ks.peerCommitted, 'keeper locked', ks.locked,
        'shot coords in keeper DOM', dom.includes('220') || dom.includes('180'));
    }
    const okD = await keeper.evaluate(([x, y]) => window.__penaltyShootout.lockDive(x, y), dive);
    console.log(label, 'kickNo', hs.kickNo, 'shooter slot', hs.cur, 'lockShot', okS, 'lockDive', okD);
    await sleep(800);
    const [h2, g2] = await settle();
    console.log(label, 'after HOST kicks', JSON.stringify(h2.kicks), 'score', h2.score, 'over', h2.over,
      '| GUEST kicks', JSON.stringify(g2.kicks), 'score', g2.score, 'over', g2.over, 'phase', g2.phase);
    return h2;
  }
  let s = await playKick('m1k1', true);
  for (let i = 2; i <= 12 && !s.over; i++) s = await playKick('m1k' + i);
  await show('match1 end');
  const hs = await st(host), gs = await st(guest);
  console.log('match1 over:', hs.over, gs.over, 'winner', hs.winner, gs.winner, 'score', hs.score, gs.score);
  if (hs.over && gs.over) {
    await host.click('#ov-primary'); await sleep(800);
    await guest.click('#ov-primary'); await sleep(3000);
    await show('rematch');
    const h2 = await st(host), g2 = await st(guest);
    console.log('rematch started:', !h2.over && !g2.over, 'first', h2.first, g2.first, 'cur', h2.cur, g2.cur, 'matchId', h2.matchId, g2.matchId);
    s = await playKick('m2k1', true);
    for (let i = 2; i <= 12 && !s.over; i++) s = await playKick('m2k' + i);
    await show('match2 end');
    const h3 = await st(host), g3 = await st(guest);
    console.log('match2 over:', h3.over, g3.over, 'winner', h3.winner, g3.winner, 'score', h3.score, g3.score);
  }
  console.log('--- ERROR LOGS (' + logs.length + ') ---');
  logs.forEach(l => console.log(l));
  await browser.close(); server.close();
  process.exit(logs.length ? 2 : 0);
})().catch(e => { console.error('SCRIPT FAIL', e.message); logs.forEach(l => console.log(l)); process.exit(1); });
