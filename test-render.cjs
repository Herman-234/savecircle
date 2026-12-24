#!/usr/bin/env node
/* SaveCircle render + flow test (phone viewport, via proven Playwright pipe).
   Uses file:// (HTTP loopback is blocked for the sandboxed Chromium — same
   lesson as the soccer screenshot route).
   Tests: (1) landing renders, no page errors; (2) demo sign-in + sign-out;
   (3) create circle WITHOUT ghosts (only real members in rotation/pot);
   (4) real join via localStorage (simulates a second person joining);
   (5) contribute until round auto-advances; (6) streak + history render;
   (7) invite deep-link (?join=) end-to-end; (8) ghost check (5-member
   circle stays 1 real member, round cannot auto-advance while waiting);
   (9) overdue countdown + late payment breaks the streak;
   (10) sample circles fully read-only (Preview works, no payment path);
   (11) corrupted store is backed up, not silently destroyed.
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
  let lastDialog = null;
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
  page.on('dialog', async d => {
    lastDialog = { type: d.type(), message: d.message(), defaultValue: d.defaultValue() };
    // Confirm dialogs for close-early / delete are ACCEPTED (the test
    // clicks those buttons on purpose); everything else is dismissed.
    if (d.type() === 'confirm' && /Close round|Delete the circle/.test(d.message())) await d.accept();
    else await d.dismiss();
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
    signoutHidden: document.getElementById('btn-signout').hidden,
  }));
  check('demo sign-in', !chip.hidden && chip.chip.includes('Demo Pioneer'), JSON.stringify(chip));
  check('sign-out button visible after sign-in', !chip.signoutHidden, JSON.stringify(chip));
  // Demo identity must NOT leak into localStorage (P1-1 / m9).
  const demoStore = await page.evaluate(() => ({
    localMe: (JSON.parse(localStorage.getItem('savecircle.v1') || '{}') || {}).me,
    sessionMe: sessionStorage.getItem('savecircle.demo-me'),
  }));
  check('demo identity NOT in localStorage (session only)', demoStore.localMe == null && !!demoStore.sessionMe, JSON.stringify(demoStore));

  // 3. Create a circle (2 members, 5 Pi weekly) — NO ghosts (P0-2).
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
    note: (document.getElementById('circle-note') || {}).textContent,
    noteHidden: document.getElementById('circle-note').hidden,
    members: document.querySelectorAll('#circle-members .member-row').length,
    rotation: document.querySelectorAll('#circle-rotation li').length,
  }));
  check('create circle', circle.name === 'Test Savers', JSON.stringify(circle));
  check('pot shows 5 Pi (1 real member, no ghosts)', /5 Pi/.test(circle.pot) && !/10 Pi/.test(circle.pot), circle.pot);
  check('waiting for members 1 of 2', !circle.noteHidden && /Waiting for members: 1 of 2/.test(circle.note), circle.note);
  check('rotation has only the creator', circle.rotation === 1, 'rotation=' + circle.rotation);
  check('countdown + next payout line', /Round closes in/.test(circle.next) && /receive the pot/.test(circle.next), circle.next);
  await page.screenshot({ path: path.join(outDir, '1-circle-detail.png'), type: 'png' });

  // 3b. A second REAL member joins (simulates an invite join): add a real
  // person object to members + rotation, then reload so the app re-reads it.
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('savecircle.v1'));
    const c = s.circles.find(x => !x.sample);
    c.members.push({ uid: 'member-2', username: 'Member 2' });
    c.rotation.push('member-2');
    localStorage.setItem('savecircle.v1', JSON.stringify(s));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  const dash = await page.evaluate(() => ({
    cards: document.querySelectorAll('#my-list .circle-card').length,
  }));
  check('dashboard shows my circle', dash.cards === 1, JSON.stringify(dash));
  await page.click('#my-list .circle-card');
  await page.waitForTimeout(500);
  const joined = await page.evaluate(() => ({
    pot: (document.getElementById('circle-pot') || {}).textContent,
    round: (document.getElementById('circle-round') || {}).textContent,
    noteHidden: document.getElementById('circle-note').hidden,
    members: document.querySelectorAll('#circle-members .member-row').length,
  }));
  check('pot shows 10 Pi after real join (2 members x 5)', /10 Pi/.test(joined.pot), joined.pot);
  check('round 1: 0 of 2 contributions', /0 of 2/.test(joined.round), joined.round);
  check('waiting note gone once full', joined.noteHidden, 'noteHidden=' + joined.noteHidden);

  // 4. Contribute as member 1 (demo) — only 1 of 2 paid, round must NOT advance.
  await page.click('#btn-contribute');
  await page.waitForTimeout(500);
  const after1 = await page.evaluate(() => ({
    round: (document.getElementById('circle-round') || {}).textContent,
    note: (document.getElementById('pay-note') || {}).textContent,
  }));
  check('1 of 2 paid, round stays open', /1 of 2/.test(after1.round), after1.round);

  // 5. Pay as member 2 via direct state manipulation (simulates 2nd member).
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
  // Reopen the circle from dashboard (still signed in via sessionStorage).
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  const dash2 = await page.evaluate(() => ({
    cards: document.querySelectorAll('#my-list .circle-card').length,
  }));
  check('dashboard still shows my circle after reload', dash2.cards === 1, JSON.stringify(dash2));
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

  // 6. Invite deep-link flow (P0-3): create a 5-member circle, sign out,
  // open ?join=<id> as a second user, join via the banner.
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  await page.click('[data-action="show-create"]');
  await page.waitForTimeout(300);
  await page.fill('input[name="name"]', 'Join Test');
  await page.fill('input[name="amount"]', '5');
  await page.fill('input[name="members"]', '5');
  await page.click('#form-create button[type="submit"]');
  await page.waitForTimeout(500);
  const joinId = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('savecircle.v1'));
    return s.circles.find(x => x.name === 'Join Test').id;
  });
  check('join-test circle created', typeof joinId === 'string' && joinId.indexOf('c-') === 0, 'id=' + joinId);
  await page.click('#btn-signout');
  await page.waitForTimeout(500);
  const signedOut = await page.evaluate(() => ({
    chipHidden: document.getElementById('user-chip').hidden,
    signinHidden: document.getElementById('btn-signin').hidden,
  }));
  check('sign-out clears the profile', signedOut.chipHidden && !signedOut.signinHidden, JSON.stringify(signedOut));
  const afterSignOut = await page.evaluate(() => ({
    sessionMe: sessionStorage.getItem('savecircle.demo-me'),
  }));
  check('sign-out clears the demo identity from the session', afterSignOut.sessionMe == null, JSON.stringify(afterSignOut));
  // Simulate a DIFFERENT device for the join: a new tab has its own
  // sessionStorage, so its demo UID differs (m7 keeps one UID per tab).
  await page.evaluate(() => sessionStorage.removeItem('savecircle.demo-uid'));
  await page.goto(base + '/index.html?join=' + encodeURIComponent(joinId), { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(600);
  const banner = await page.evaluate(() => ({
    hidden: document.getElementById('join-banner').hidden,
    text: (document.getElementById('join-text') || {}).textContent,
    btnHidden: document.getElementById('btn-join-banner').hidden,
  }));
  check('join banner visible with invite text', !banner.hidden && /invited to join/.test(banner.text) && !banner.btnHidden, JSON.stringify(banner));
  await page.click('#btn-join-banner');
  await page.waitForTimeout(900);
  const joinedCircle = await page.evaluate(() => ({
    name: (document.getElementById('circle-name') || {}).textContent,
    pot: (document.getElementById('circle-pot') || {}).textContent,
    members: document.querySelectorAll('#circle-members .member-row').length,
    rotation: document.querySelectorAll('#circle-rotation li').length,
  }));
  check('join adds a real member (2 members, pot 10 Pi)', joinedCircle.name === 'Join Test' && joinedCircle.members === 2 && /10 Pi/.test(joinedCircle.pot) && joinedCircle.rotation === 2, JSON.stringify(joinedCircle));
  // Invite URL format: force the prompt path (navigator.share would swallow it).
  await page.evaluate(() => { try { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); } catch (e) {} });
  lastDialog = null;
  await page.click('#btn-invite');
  await page.waitForTimeout(500);
  check('invite URL carries ?join=<circleId>', !!(lastDialog && lastDialog.defaultValue && lastDialog.defaultValue.indexOf('?join=' + joinId) >= 0), JSON.stringify(lastDialog));

  // 7. Ghost check (P0-2): a 5-member circle has 1 real member only, and a
  // lone member paying cannot auto-advance the round while waiting.
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  await page.click('[data-action="show-create"]');
  await page.waitForTimeout(300);
  await page.fill('input[name="name"]', 'Ghost Check');
  await page.fill('input[name="amount"]', '5');
  await page.fill('input[name="members"]', '5');
  await page.click('#form-create button[type="submit"]');
  await page.waitForTimeout(500);
  const ghost = await page.evaluate(() => ({
    pot: (document.getElementById('circle-pot') || {}).textContent,
    note: (document.getElementById('circle-note') || {}).textContent,
    members: document.querySelectorAll('#circle-members .member-row').length,
    rotation: document.querySelectorAll('#circle-rotation li').length,
  }));
  check('ghost circle: pot 5 Pi, not 25', /5 Pi/.test(ghost.pot) && !/25 Pi/.test(ghost.pot), ghost.pot);
  check('ghost circle: waiting 1 of 5, rotation 1', /Waiting for members: 1 of 5/.test(ghost.note) && ghost.rotation === 1 && ghost.members === 1, JSON.stringify(ghost));
  await page.click('#btn-contribute');
  await page.waitForTimeout(600);
  const ghostAfter = await page.evaluate(() => ({
    round: (document.getElementById('circle-round') || {}).textContent,
    note: (document.getElementById('circle-note') || {}).textContent,
    // NOTE: #circle-history always has 1 <li> — the "No completed rounds
    // yet." placeholder — so the empty state is checked via its text.
    historyText: (document.getElementById('circle-history') || {}).textContent,
  }));
  check('lone member pays but round does NOT auto-advance while waiting', /Round 1/.test(ghostAfter.round) && /All members paid — waiting for more members/.test(ghostAfter.note) && /No completed rounds yet/.test(ghostAfter.historyText), JSON.stringify(ghostAfter));

  // 8. Overdue + late streak (P1-4, P1-5): rewind Join Test's round clock
  // 10 days; weekly round is then 3 days overdue; a late payment breaks
  // the streak (no streak text on the row).
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('savecircle.v1'));
    const c = s.circles.find(x => x.name === 'Join Test');
    c.roundStartedAt = Date.now() - 10 * 86400000;
    localStorage.setItem('savecircle.v1', JSON.stringify(s));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('#my-list .circle-card'));
    const c = cards.find(x => (x.querySelector('h3') || {}).textContent === 'Join Test');
    if (c) c.click();
  });
  await page.waitForTimeout(500);
  const overdue = await page.evaluate(() => ({
    next: (document.getElementById('circle-next') || {}).textContent,
  }));
  check('overdue line shows "Overdue by 3 days"', /Overdue by 3 days/.test(overdue.next), overdue.next);
  await page.click('#btn-contribute');
  await page.waitForTimeout(600);
  const lateRows = await page.evaluate(() => ({
    memberRows: Array.from(document.querySelectorAll('#circle-members .member-row')).map(r => r.textContent),
  }));
  check('late payment breaks the streak (no streak text)', !lateRows.memberRows.some(t => /streak/.test(t)) && lateRows.memberRows.some(t => /Paid/.test(t)), JSON.stringify(lateRows.memberRows));

  // 9. Sample read-only (P1-2, P1-3): Preview opens the sample; nothing
  // on it can be paid or joined.
  await page.click('[data-nav="landing"]');
  await page.waitForTimeout(500);
  await page.click('#public-list .circle-card button');
  await page.waitForTimeout(500);
  const sample = await page.evaluate(() => ({
    name: (document.getElementById('circle-name') || {}).textContent,
    contributeHidden: document.getElementById('btn-contribute').hidden,
    joinHidden: document.getElementById('btn-join-circle').hidden,
    inviteHidden: document.getElementById('btn-invite').hidden,
    note: (document.getElementById('circle-note') || {}).textContent,
    noteHidden: document.getElementById('circle-note').hidden,
    round: (document.getElementById('circle-round') || {}).textContent,
  }));
  check('preview opens sample read-only', /sample/.test(sample.name) && sample.contributeHidden && sample.joinHidden && sample.inviteHidden && !sample.noteHidden && /read-only/.test(sample.note), JSON.stringify(sample));
  check('sample round line never says "1 of 0"', /sample preview, read-only/.test(sample.round) && !/1 of 0/.test(sample.round), sample.round);

  // 10. Corrupted store (P1-7): backup, warn, reseed — never silent loss.
  await page.evaluate(() => { localStorage.setItem('savecircle.v1', '{corrupted'); });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  const recovered = await page.evaluate(() => ({
    warningHidden: document.getElementById('store-warning').hidden,
    warning: (document.getElementById('store-warning') || {}).textContent,
    backup: localStorage.getItem('savecircle.v1.bak'),
    publicCards: document.querySelectorAll('#public-list .circle-card').length,
  }));
  check('corrupt store: warning shown + backup saved + reseeded', !recovered.warningHidden && /backed up/.test(recovered.warning) && recovered.backup === '{corrupted' && recovered.publicCards === 2, JSON.stringify(recovered));

  // 11. Migration (m5): an old store with ghost members is cleaned on load.
  await page.evaluate(() => {
    const now = Date.now();
    const old = {
      me: null,
      circles: [{
        id: 'c-old', name: 'Old Circle', amount: 5, cycleDays: 7,
        members: [
          { uid: 'demo-old', username: 'Old Pioneer' },
          { uid: 'invite-2', username: 'Member 2 (invite pending)' },
          { uid: 'invite-3', username: 'Member 3 (invite pending)' },
        ],
        rotation: ['demo-old', 'invite-2', 'invite-3'],
        currentCycle: 1,
        contributions: { '1': { 'demo-old': true, 'invite-2': true } },
        streaks: { 'demo-old': 2, 'invite-2': 1 },
        history: [],
        createdAt: now - 3 * 86400000,
      }],
    };
    localStorage.setItem('savecircle.v1', JSON.stringify(old));
    sessionStorage.setItem('savecircle.demo-me', JSON.stringify({ uid: 'demo-old', username: 'Old Pioneer' }));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  await page.click('#my-list .circle-card');
  await page.waitForTimeout(500);
  const migrated = await page.evaluate(() => ({
    name: (document.getElementById('circle-name') || {}).textContent,
    pot: (document.getElementById('circle-pot') || {}).textContent,
    note: (document.getElementById('circle-note') || {}).textContent,
    round: (document.getElementById('circle-round') || {}).textContent,
    members: document.querySelectorAll('#circle-members .member-row').length,
    rotation: document.querySelectorAll('#circle-rotation li').length,
    memberRows: Array.from(document.querySelectorAll('#circle-members .member-row')).map(r => r.textContent),
  }));
  check('migration: ghosts gone, pot 5 Pi (not 15)', /5 Pi/.test(migrated.pot) && !/15 Pi/.test(migrated.pot) && migrated.members === 1 && migrated.rotation === 1, JSON.stringify(migrated));
  check('migration: target 3 kept, ghost payment not counted', /1 of 3 joined/.test(migrated.note) && /1 of 1 contributions/.test(migrated.round), JSON.stringify(migrated));
  check('migration: old streak preserved (backfill)', migrated.memberRows.some(t => /2-round streak/.test(t)), JSON.stringify(migrated.memberRows));
  // Reset to a clean store for the next sections.
  await page.evaluate(() => { localStorage.removeItem('savecircle.v1'); });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);

  // 12. Join to a FULL circle is rejected (m2).
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  await page.click('[data-action="show-create"]');
  await page.waitForTimeout(300);
  await page.fill('input[name="name"]', 'Full Test');
  await page.fill('input[name="amount"]', '5');
  await page.fill('input[name="members"]', '2');
  await page.click('#form-create button[type="submit"]');
  await page.waitForTimeout(500);
  const fullId = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('savecircle.v1'));
    return s.circles.find(x => x.name === 'Full Test').id;
  });
  // Second user joins -> full (2 of 2).
  await page.click('#btn-signout');
  await page.waitForTimeout(400);
  await page.evaluate(() => sessionStorage.removeItem('savecircle.demo-uid'));
  await page.goto(base + '/index.html?join=' + encodeURIComponent(fullId), { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(600);
  await page.click('#btn-join-banner');
  await page.waitForTimeout(900);
  const fullAfterJoin = await page.evaluate(() => ({
    members: document.querySelectorAll('#circle-members .member-row').length,
  }));
  check('second user joins, circle now full (2 of 2)', fullAfterJoin.members === 2, JSON.stringify(fullAfterJoin));
  // Third user tries to join -> banner says full, Join hidden.
  await page.click('#btn-signout');
  await page.waitForTimeout(400);
  await page.evaluate(() => sessionStorage.removeItem('savecircle.demo-uid'));
  await page.goto(base + '/index.html?join=' + encodeURIComponent(fullId), { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(600);
  const fullBanner = await page.evaluate(() => ({
    hidden: document.getElementById('join-banner').hidden,
    text: (document.getElementById('join-text') || {}).textContent,
    btnHidden: document.getElementById('btn-join-banner').hidden,
  }));
  check('third user sees full banner, Join hidden', !fullBanner.hidden && /is full/.test(fullBanner.text) && fullBanner.btnHidden, JSON.stringify(fullBanner));

  // 13. Close round early (M1/M2): creator closes a partially-paid round;
  // history records the collected pot, not the full pot. Scenario: 2
  // members, only the second one paid, creator closes early -> "5 of 10 Pi".
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  await page.click('[data-action="show-create"]');
  await page.waitForTimeout(300);
  await page.fill('input[name="name"]', 'Early Close');
  await page.fill('input[name="amount"]', '5');
  await page.fill('input[name="members"]', '3');
  await page.click('#form-create button[type="submit"]');
  await page.waitForTimeout(500);
  const earlyId = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('savecircle.v1'));
    return s.circles.find(x => x.name === 'Early Close').id;
  });
  // Keep the creator's demo UID so we can sign back in as the creator later.
  const creatorUid = await page.evaluate(() => sessionStorage.getItem('savecircle.demo-uid'));
  // A second user joins and pays (1 of 2 paid).
  await page.click('#btn-signout');
  await page.waitForTimeout(400);
  await page.evaluate(() => sessionStorage.removeItem('savecircle.demo-uid'));
  await page.goto(base + '/index.html?join=' + encodeURIComponent(earlyId), { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(600);
  await page.click('#btn-join-banner');
  await page.waitForTimeout(900);
  await page.click('#btn-contribute');
  await page.waitForTimeout(600);
  // Sign back in as the creator and close the round early.
  await page.click('#btn-signout');
  await page.waitForTimeout(400);
  await page.evaluate((uid) => sessionStorage.setItem('savecircle.demo-uid', uid), creatorUid);
  await page.goto(base + '/index.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(600);
  await page.click('[data-nav="dashboard"]');
  await page.waitForTimeout(400);
  await page.locator('#my-list .circle-card', { hasText: 'Early Close' }).click();
  await page.waitForTimeout(500);
  await page.click('#btn-advance-round');
  await page.waitForTimeout(600);
  const early = await page.evaluate(() => ({
    round: (document.getElementById('circle-round') || {}).textContent,
    historyText: (document.getElementById('circle-history') || {}).textContent,
    due: (document.getElementById('circle-due') || {}).textContent,
    receipts: (document.getElementById('circle-receipts') || {}).textContent,
    dispute: (document.getElementById('circle-dispute') || {}).textContent,
  }));
  check('close early advances the round', /Round 2/.test(early.round), JSON.stringify(early));
  check('close early records collected pot (5 of 10 Pi)', /5 of 10 Pi/.test(early.historyText) && /closed early, partial/.test(early.historyText), early.historyText);
  check('history reconciles paid/unpaid/receipts', /Paid:/.test(early.historyText) && /Unpaid:/.test(early.historyText) && /Receipts:/.test(early.historyText), early.historyText);
  check('next due date shown', /next contribution/i.test(early.due), early.due);
  check('payment record receipts shown', /Round 1/.test(early.receipts) && /demo-simulated/.test(early.receipts), early.receipts);
  check('unpaid/dispute/no-guarantee explained', /does not guarantee a payout/.test(early.dispute) && /To dispute/.test(early.dispute), early.dispute);

  // 14. Landing screenshot (preview image material)
  await page.click('[data-nav="landing"]');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, '0-landing.png'), type: 'png' });

  check('no page errors', errors.length === 0, errors.join(' ; ') || 'none');
  await browser.close();

  const failed = results.filter(r => !r.ok);
  console.log('\n' + results.length + ' checks, ' + failed.length + ' failed.');
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
