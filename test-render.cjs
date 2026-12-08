#!/usr/bin/env node
/* SaveCircle render + flow test (phone viewport, via proven Playwright pipe).
   Uses file:// (HTTP loopback is blocked for the sandboxed Chromium — same
   lesson as the soccer screenshot route).
   Tests: (1) landing renders, no page errors; (2) demo sign-in; (3) create
   circle; (4) contribute until round auto-advances; (5) streak + history
   render; (6) screenshots for preview images.
   Usage: node test-render.cjs --out <dir>
*/
const { chromium } = require('/home/hatch/workspace/makefun-game/node_modules/playwright-core');
const fs = require('fs');
const path = require('path');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const base = 'file:///home/hatch/workspace/savecircle';
const outDir = path.resolve(arg('out', '/home/hatch/workspace/savecircle/test-shots'));
fs.mkdirSync(outDir, { recursive: true });

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : ''));
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/hatch/bin/hatch-chromium-sandbox',
    args: ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1', '--hide-scrollbars', '--mute-audio'],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const errors = [];
  // The Pi SDK is an external resource; the sandboxed Chromium has no
  // internet, so its load failure is EXPECTED here (the app falls back to
  // demo mode). Only real JS exceptions / other console errors count.
  page.on('pageerror', e => errors.push('pageerror: ' + String(e)));
  page.on('console', m => {
    if (m.type() === 'error' && !/sdk\.minepi\.com|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text());
  });
  page.on('requestfailed', r => {
    if (!/sdk\.minepi\.com/.test(r.url())) errors.push('requestfailed: ' + r.url());
  });

  await page.goto(base + '/index.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(800);

  // 1. Landing renders
  const landing = await page.evaluate(() => ({
    hero: (document.querySelector('.hero h1') || {}).textContent,
    publicCards: document.querySelectorAll('#public-list .circle-card').length,
    piStatus: (document.getElementById('pi-status') || {}).textContent,
  }));
  check('landing renders', landing.hero === 'Save together, in Pi.', JSON.stringify(landing));
  check('public sample circles visible', landing.publicCards === 2, 'cards=' + landing.publicCards);

  // 2. Demo sign-in
  await page.click('#btn-signin');
  await page.waitForTimeout(500);
  const chip = await page.evaluate(() => ({
    chip: (document.getElementById('user-chip') || {}).textContent,
    hidden: document.getElementById('user-chip').hidden,
  }));
  check('demo sign-in', !chip.hidden && chip.chip.includes('Demo Pioneer'), JSON.stringify(chip));

  // 3. Create a circle (2 members, 5 Pi weekly)
  await page.click('[data-action="show-create"]');
  await page.waitForTimeout(300);
  await page.fill('input[name="name"]', 'Test Savers');
  await page.fill('input[name="amount"]', '5');
  await page.fill('input[name="members"]', '2');
  await page.click('#form-create button[type="submit"]');
  await page.waitForTimeout(500);
  const circle = await page.evaluate(() => ({
    name: (document.getElementById('circle-name') || {}).textContent,
    pot: (document.getElementById('circle-pot') || {}).textContent,
    next: (document.getElementById('circle-next') || {}).textContent,
    members: document.querySelectorAll('#circle-members .member-row').length,
  }));
  check('create circle', circle.name === 'Test Savers', JSON.stringify(circle));
  check('pot shows 10 Pi (2 members x 5)', /10 Pi/.test(circle.pot), circle.pot);
  check('countdown + next payout line', /Round closes in/.test(circle.next) && /receive the pot/.test(circle.next), circle.next);
  await page.screenshot({ path: path.join(outDir, '1-circle-detail.png'), type: 'png' });

  // 4. Contribute as member 1 (demo) — only 1 of 2 paid, round must NOT advance.
  await page.click('#btn-contribute');
  await page.waitForTimeout(500);
  const after1 = await page.evaluate(() => ({
    round: (document.getElementById('circle-round') || {}).textContent,
    note: (document.getElementById('pay-note') || {}).textContent,
  }));
  check('1 of 2 paid, round stays open', /1 of 2/.test(after1.round), after1.round);

  // 5. Pay as member 2 via direct state manipulation (simulates 2nd member).
  //    Use the app's own localStorage model: mark member 2 paid by calling
  //    the same flow through a second demo profile is not possible in one
  //    browser, so simulate via localStorage then reload.
  await page.evaluate(() => {
    const raw = localStorage.getItem('savecircle.v1');
    const s = JSON.parse(raw);
    const c = s.circles.find(x => !x.sample);
    const uid2 = c.members[1].uid;
    c.contributions['1'][uid2] = true;
    // streak for member 2: round 1 paid, streak 1
    c.streaks = c.streaks || {};
    c.streaks[uid2] = 1;
    localStorage.setItem('savecircle.v1', JSON.stringify(s));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  // Reopen the circle from dashboard (still signed in via localStorage).
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  const dash = await page.evaluate(() => ({
    cards: document.querySelectorAll('#my-list .circle-card').length,
  }));
  check('dashboard shows my circle', dash.cards === 1, JSON.stringify(dash));
  await page.click('#my-list .circle-card');
  await page.waitForTimeout(500);
  // openCircle auto-advances the fully-paid round 1 on open (no extra click
  // needed — the last payment completed before the reload).
  const after2 = await page.evaluate(() => ({
    round: (document.getElementById('circle-round') || {}).textContent,
    history: document.querySelectorAll('#circle-history li').length,
    historyText: (document.getElementById('circle-history') || {}).textContent,
    pot: (document.getElementById('circle-pot') || {}).textContent,
    memberRows: Array.from(document.querySelectorAll('#circle-members .member-row')).map(r => r.textContent),
  }));
  check('round auto-advanced to 2', /Round 2/.test(after2.round), after2.round);
  check('round 2 starts 0 of 2', /0 of 2/.test(after2.round), after2.round);
  check('history has 1 completed round', after2.history === 1 && /Round 1/.test(after2.historyText), after2.historyText);
  await page.screenshot({ path: path.join(outDir, '2-round-advanced.png'), type: 'png' });

  // 5b. Pay round 2 as member 1 → streak becomes 2, shown on the row.
  await page.click('#btn-contribute');
  await page.waitForTimeout(600);
  const after3 = await page.evaluate(() => ({
    memberRows: Array.from(document.querySelectorAll('#circle-members .member-row')).map(r => r.textContent),
    round: (document.getElementById('circle-round') || {}).textContent,
  }));
  check('streak shown on member row', after3.memberRows.some(t => /2-round streak/.test(t)), JSON.stringify(after3.memberRows));
  check('round 2: 1 of 2 paid', /1 of 2/.test(after3.round), after3.round);

  // 6. Landing screenshot (preview image material)
  await page.click('[data-nav="landing"]');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, '0-landing.png'), type: 'png' });

  check('no page errors', errors.length === 0, errors.join(' ; ') || 'none');
  await browser.close();

  const failed = results.filter(r => !r.ok);
  console.log('\n' + results.length + ' checks, ' + failed.length + ' failed.');
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
