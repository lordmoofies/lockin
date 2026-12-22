// Browser tests: drives the real app in headless Chrome at phone and desktop sizes.
// Needs Chrome/Chromium installed. Set CHROME_PATH if it is not at /usr/bin/google-chrome.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';

const PORT = 8765;
const BASE = `http://localhost:${PORT}/`;
const SHOTS = process.env.SHOTS_DIR || join(tmpdir(), 'lockin-shots');
mkdirSync(SHOTS, { recursive: true });

let server; let browser; let page;
const url = (today, hash = 'today') => `${BASE}?today=${today}&nosw=1#${hash}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = () => page.$eval('#main', (el) => el.innerText);
const click = async (sel) => { await page.waitForSelector(sel, { visible: true }); await page.click(sel); await sleep(60); };
const clickText = async (label) => {
  const ok = await page.evaluate((label) => {
    const el = [...document.querySelectorAll('button, a, summary')].find((b) => b.innerText.trim().startsWith(label) && b.offsetParent);
    if (el) el.click();
    return !!el;
  }, label);
  assert.ok(ok, `button "${label}" not found`);
  await sleep(80);
};
const openEx = async (i) => {
  if (!(await page.$(`#ex-${i}.open`))) await click(`[data-action=open-ex][data-i="${i}"]`);
};
const state = () => page.evaluate(() => window.__lockin.store.get());

test.before(async () => {
  server = spawn(process.execPath, ['scripts/serve.mjs', String(PORT)], { stdio: 'ignore' });
  await sleep(400);
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: true });
  page = await browser.newPage();
  await page.emulate({
    viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  page.on('pageerror', (e) => { throw e; });
});

test.after(async () => { await browser?.close(); server?.kill(); });

test('Sunday of week 1 shows Workout A with a start button', async () => {
  await page.goto(url('2026-12-20'));
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const t = await text();
  assert.match(t, /Workout A/);
  assert.match(t, /Push-up\s+3 × 8/);
  assert.match(t, /0\/3 workouts/);
  await page.screenshot({ path: join(SHOTS, '01-today.png'), fullPage: true });
});

test('log a workout: sets, rest timer, skip, substitute, pause, reload, resume, finish', async () => {
  await clickText('Start workout');
  assert.match(await text(), /Warm-up/);
  await clickText('Warm-up done');
  // Push-ups open first, stepper pre-filled with the target (8)
  assert.equal(await page.$eval('#ex-0 input[type=number]', (el) => el.value), '8');
  await click('#ex-0 [data-action=step][data-d="1"]');
  await click('#ex-0 [data-action=step][data-d="1"]');
  for (let i = 0; i < 3; i++) await clickText('Log set');
  let st = await state();
  let s = st.sessions[0];
  assert.deepEqual(s.exercises[0].sets.map((x) => x.value), [10, 10, 10]);
  assert.equal(await page.$eval('#rest', (el) => el.hidden), false, 'rest timer runs after a set');
  await page.screenshot({ path: join(SHOTS, '02-runner.png'), fullPage: false });
  await click('#ex-0 [data-action=rir][data-n="2"]');
  await click('#ex-0 [data-action=form][data-k="good"]');
  await page.type('#ex-0 .notes', 'felt strong');
  await page.$eval('#ex-0 .notes', (el) => el.dispatchEvent(new Event('change', { bubbles: true })));
  await click('[data-action=rest-skip]');
  // Squats: skip the exercise
  await openEx(1);
  await click('#ex-1 [data-action=skip-ex]');
  // Curls: per-arm input with effort
  await openEx(2);
  assert.match(await page.$eval('#ex-2', (el) => el.innerText), /Left[\s\S]*Right[\s\S]*Effort/);
  await click('#ex-2 [data-action=effort][data-n="8"]');
  await click('#ex-2 [data-action=log-set]');
  // Crunches: substitute reverse crunches
  await openEx(6);
  await click('#ex-6 [data-action=substitute]');
  await click('#ex-6 [data-action=do-substitute][data-v="reverse-crunch"]');
  st = await state();
  s = st.sessions[0];
  assert.equal(s.exercises[1].skipped, true);
  assert.deepEqual(s.exercises[2].sets[0], { left: 10, right: 10, effort: 8 });
  assert.equal(s.exercises[6].variationId, 'reverse-crunch');
  assert.equal(s.exercises[6].substitutedFrom, 'crunch');
  assert.equal(s.exercises[0].rir, 2);
  assert.equal(s.exercises[0].notes, 'felt strong');

  // Pause, close and reopen the app: the session survives
  await clickText('Pause');
  assert.match(await text(), /Resume workout/);
  await page.reload();
  assert.match(await text(), /Workout A paused/);
  await clickText('Resume workout');
  await clickText('Resume');
  await clickText('Finish workout');
  const summary = await text();
  assert.match(summary, /Saved/);
  assert.match(summary, /Push-up: 10/, 'all sets reached 10 with reps in reserve, so the next target is 10');
});

test('history and persistence', async () => {
  await page.goto(url('2026-12-20', 'history'));
  const t = await text();
  assert.match(t, /Workout A/);
  await clickText('Workout A');
  assert.match(await text(), /10, 10, 10/);
  assert.match(await text(), /skipped/);
  await page.screenshot({ path: join(SHOTS, '03-history.png'), fullPage: true });
});

test('pull-up bar setting adds pull-ups / chin-ups and keeps history', async () => {
  await page.goto(url('2026-12-20', 'settings'));
  await page.evaluate(() => { document.querySelector('[data-key=pullupBar]').click(); });
  await sleep(100);
  assert.equal((await state()).settings.pullupBar, true);
  await page.goto(url('2026-12-22', 'today')); // Tuesday week 1: B
  const t = await text();
  assert.match(t, /Workout B/);
  assert.match(t, /Chin-up\s+3 × 5/);
  assert.match(t, /Self-resisted bicep curl\s+2 × 10/);
  assert.equal((await state()).sessions.length, 1);
  await page.goto(url('2026-12-22', 'programme'));
  assert.match(await text(), /Pull-up\n/);
  await page.screenshot({ path: join(SHOTS, '04-programme.png'), fullPage: true });
});

test('missed workout can shift the week without back-to-back days', async () => {
  // Monday 28 Dec (week 2): Sunday's B was not done
  await page.goto(url('2026-12-28', 'today'));
  assert.match(await text(), /Sunday's Workout B wasn't logged/);
  assert.match(await text(), /Make it up today only/);
  await clickText('Do it today, shift the week');
  const st = await state();
  assert.equal(st.schedule.overrides['2026-12-28'].type, 'B');
  assert.equal(st.schedule.overrides['2026-12-30'].type, 'A');
  assert.match(await text(), /Workout B/);
  await clickText('Start workout');
  await clickText('Discard this session');
  await click('#modal [data-modal="1"]');
  assert.equal((await state()).activeSessionId, null);
});

test('quick log reads natural language and asks before saving', async () => {
  await page.goto(url('2026-12-20', 'today'));
  await page.type('#quick-text', 'Did 12, 11 and 9 push-ups today. Third set was hard.');
  await clickText('Read it');
  const t = await text();
  assert.match(t, /Check before saving/i);
  assert.match(t, /12, 11, 9/);
  assert.equal((await state()).sessions.length, 1, 'nothing saved before confirming');
  await clickText('Save to today');
  const st = await state();
  assert.equal(st.sessions.length, 2);
  assert.equal(st.sessions[1].exercises[0].rir, 1);
});

test('progress charts render and respond to taps', async () => {
  await page.goto(url('2026-12-20', 'progress'));
  await page.waitForSelector('#line-chart svg');
  assert.ok(await page.$('#line-chart circle'));
  assert.ok(await page.$('#bar-chart svg'));
  const box = await (await page.$('#line-chart svg')).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(100);
  assert.equal(await page.$eval('#line-chart .tooltip', (el) => el.hidden), false);
  await clickText('Each set');
  await page.waitForSelector('#line-chart .legend');
  await page.type('#test-value', '15');
  await clickText('Save');
  const st = await state();
  assert.equal(st.sessions.at(-1).type, 'test');
  await page.screenshot({ path: join(SHOTS, '05-progress.png'), fullPage: true });
});

test('export / import JSON backup restores data', async () => {
  const backup = await page.evaluate(async () => {
    const m = await import('./js/backup.js');
    return m.exportJSON(window.__lockin.store.get());
  });
  const dir = mkdtempSync(join(tmpdir(), 'lockin-'));
  const file = join(dir, 'backup.json');
  writeFileSync(file, backup);
  await page.goto(url('2026-12-20', 'settings'));
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  assert.equal((await state()).sessions.length, 0);
  await page.select('#import-mode', 'replace');
  const input = await page.$('#import-file');
  await input.uploadFile(file);
  await sleep(300);
  assert.equal((await state()).sessions.length, 3);
  const csv = await page.evaluate(async () => (await import('./js/backup.js')).exportCSV(window.__lockin.store.get()));
  assert.match(csv, /2026-12-20,A,.*pushup,Push-up,reps,1,10/);
});

test('sync: two devices share data through a (mocked) GitHub gist', async () => {
  const gists = {};
  const mock = async (pg) => {
    await pg.setRequestInterception(true);
    const handler = (req) => {
      const u = new URL(req.url());
      if (u.hostname !== 'api.github.com') return req.continue();
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH' };
      if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: cors });
      const json = (status, body) => req.respond({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
      if (req.headers().authorization !== 'Bearer ghp_test') return json(401, {});
      if (req.method() === 'GET' && u.pathname === '/gists') return json(200, Object.values(gists));
      if (req.method() === 'POST' && u.pathname === '/gists') { const g = { id: 'g1', ...JSON.parse(req.postData()) }; gists.g1 = g; return json(201, g); }
      const id = u.pathname.split('/')[2];
      if (req.method() === 'GET') return json(200, gists[id]);
      if (req.method() === 'PATCH') { gists[id].files = JSON.parse(req.postData()).files; return json(200, gists[id]); }
      return req.continue();
    };
    pg.on('request', handler);
    return handler;
  };
  const handler = await mock(page);
  await page.goto(url('2026-12-20', 'settings'));
  await page.type('[data-change=sync-token]', 'ghp_test');
  await page.$eval('[data-change=sync-token]', (el) => el.dispatchEvent(new Event('change', { bubbles: true })));
  await sleep(500);
  assert.ok(gists.g1, 'gist created');
  const phoneSessions = (await state()).sessions.length;
  assert.ok(!JSON.stringify(gists.g1).includes('ghp_test'), 'token not uploaded');

  // Second device: a fresh browser context with an empty store
  const ctx = await browser.createBrowserContext();
  const pc = await ctx.newPage();
  await mock(pc);
  await pc.goto(url('2026-12-20', 'settings'));
  await pc.type('[data-change=sync-token]', 'ghp_test');
  await pc.$eval('[data-change=sync-token]', (el) => el.dispatchEvent(new Event('change', { bubbles: true })));
  await sleep(500);
  const pcState = await pc.evaluate(() => window.__lockin.store.get());
  assert.equal(pcState.sessions.length, phoneSessions, 'second device received the history');
  assert.match(await pc.$eval('#sync-status', (el) => el.innerText), /Last synced/);
  await ctx.close();
  await page.evaluate(() => window.__lockin.store.update((st) => { st.sync = { token: '', gistId: '', lastSync: null }; }));
  await sleep(200);
  page.off('request', handler);
  await page.setRequestInterception(false);
});

test('dark theme switches colours', async () => {
  await page.goto(url('2026-12-20', 'settings'));
  await clickText('Dark');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(bg, 'rgb(11, 11, 11)');
  await page.goto(url('2026-12-20', 'today'));
  await page.screenshot({ path: join(SHOTS, '06-today-dark.png'), fullPage: true });
  await page.goto(url('2026-12-20', 'settings'));
  await clickText('Light');
});

test('mobile layout: no sideways scrolling, large touch targets, at 320 / 390 / desktop widths', async () => {
  for (const width of [320, 390, 1280]) {
    await page.setViewport({ width, height: 800, isMobile: width < 900, hasTouch: width < 900 });
    for (const route of ['today', 'programme', 'history', 'progress', 'settings']) {
      await page.goto(url('2026-12-20', route));
      await sleep(80);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${route} overflows by ${overflow}px at ${width}px`);
      const small = await page.evaluate(() => [...document.querySelectorAll('.btn, .chip, .step, nav.tabs a')]
        .filter((el) => el.offsetParent)
        .map((el) => ({ t: el.innerText.trim().slice(0, 20), h: el.getBoundingClientRect().height }))
        .filter((x) => x.h < 40));
      assert.deepEqual(small, [], `${route} has small targets at ${width}px`);
    }
  }
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(url('2026-12-20', 'progress'));
  await page.screenshot({ path: join(SHOTS, '07-desktop-progress.png'), fullPage: true });
});
