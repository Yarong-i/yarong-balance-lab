/**
 * Browser check of the start screen and the quick trial (P5.2).
 *
 *   npm run dev                      # in another terminal (http://127.0.0.1:5173)
 *   node e2e/home.mjs
 *
 * - First visit (empty storage): the first-visit layout appears directly (never the returning one first), with the
 *   real first-rebirth time; the trial gives the optimizer's answer for 80 / 85 / 90 / 95 s; closing it stores nothing.
 * - "Start with this example": a new project with the recommended price opens in the workspace; a reload keeps the
 *   workspace; the brand button goes back to the start screen, which now lists recent projects; reload keeps that.
 * - JSON import from the first-visit screen opens the imported project.
 * - Korean and English at 1280×720, 1440×900, 1920×1080, nothing cut off (screenshots e2e/shots/home-*.png).
 * - With MOCKUP set (or BalanceLab.html in the project folder), the design mockup is captured at the same sizes for a
 *   side-by-side comparison (e2e/shots/mockup-*.png). The mockup is not part of the repository.
 * Exits non-zero on any failed check, console error, or a request outside the app's base path.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const CHROME = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
const MOCKUP = process.env.MOCKUP ?? fileURLToPath(new URL('../BalanceLab.html', import.meta.url));
const SIZES = [
  [1280, 720],
  [1440, 900],
  [1920, 1080],
];
mkdirSync(OUT, { recursive: true });

let failed = 0;
const errors = [];
const outside = [];
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const say = (label, s) => console.log(`  [${label}] ${s}`);
const text = async (p, sel) => ((await p.textContent(sel.startsWith('[') ? sel : `[data-testid=${sel}]`)) ?? '').replace(/\s+/g, ' ').trim();
const variant = (p) => p.getAttribute('[data-testid=home]', 'data-variant');

/** Elements cut off horizontally or overflowing the page. */
async function overflowing(p, rootSel) {
  return p.evaluate((sel) => {
    const out = [];
    const root = document.querySelector(sel);
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`page ${document.documentElement.scrollWidth}>${innerWidth}`);
    for (const el of root.querySelectorAll('button, h1, h2, p, small, strong, b, select, .home-tag')) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible' && !el.classList.contains('clip')) out.push(`${el.tagName}.${el.className}: ${el.textContent.slice(0, 30)}`);
      if (r.right > innerWidth + 1) out.push(`right ${el.tagName}: ${el.textContent.slice(0, 30)}`);
    }
    return out;
  }, rootSel);
}

async function newPage(ctx) {
  const p = await ctx.newPage();
  const prefix = new URL(BASE);
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  p.on('request', (r) => {
    const u = new URL(r.url());
    if (u.origin === prefix.origin && !u.pathname.startsWith(prefix.pathname)) outside.push(u.pathname);
  });
  // record every layout the start screen shows, from the very first paint
  await p.addInitScript(() => {
    window.__variants = [];
    new MutationObserver(() => {
      const v = document.querySelector('[data-testid=home]')?.getAttribute('data-variant');
      if (v && window.__variants[window.__variants.length - 1] !== v) window.__variants.push(v);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  return p;
}

async function runGoal(p, goal) {
  await p.selectOption('[data-testid=trial-goal]', String(goal));
  const t0 = Date.now();
  await p.click('[data-testid=trial-run]');
  await p.waitForSelector('[data-testid=dlg-trial][data-step="2"]');
  return Date.now() - t0;
}

const browser = await chromium.launch({ executablePath: CHROME });
try {
  // ── first visit, Korean ───────────────────────────────────────────────────
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
  const p = await newPage(ctx);
  await p.goto(BASE);
  await p.waitForSelector('[data-testid=home]');
  check('first visit: first-visit layout', (await variant(p)) === 'first');
  check('first visit: never showed another layout first', JSON.stringify(await p.evaluate(() => window.__variants)) === '["first"]');
  const hero = await text(p, 'home-hero');
  say('첫 화면', hero);
  check('hero shows the real first rebirth', hero.includes('첫 환생까지 79.57초.') && hero.includes('90초에 맞추려면 얼마가 좋을까요?'));
  check('no mockup-only controls or notice', !/시안|첫 방문|다시 방문/.test(await text(p, 'home')));
  check('language switch at the top right', await p.evaluate(() => {
    const r = document.querySelector('.home-head [data-testid=lang]').getBoundingClientRect();
    return r.right > innerWidth * 0.85 && r.top < 74;
  }));

  await p.click('[data-testid=trial-open]');
  await p.waitForSelector('[data-testid=dlg-trial][data-step="1"]');
  say('1단계', await text(p, 'dlg-trial'));
  check('step 1 text', (await text(p, 'dlg-trial')).includes('현재 분류기 가격은 480원, 첫 환생까지 79.57초가 걸려요.'));
  const expected = { 80: ['480원 → 480원', '79.57초 → 79.57초', '이미 목표 범위에 있어요'], 85: ['480원 → 600원', '79.57초 → 84.57초', '목표 범위에 들어왔어요'], 90: ['480원 → 720원', '79.57초 → 89.57초', '목표 범위에 들어왔어요'], 95: ['480원 → 840원', '79.57초 → 94.57초', '목표 범위에 들어왔어요'] };
  for (const goal of [80, 85, 90, 95]) {
    const ms = await runGoal(p, goal);
    const [price, time, head] = expected[goal];
    const got = [await text(p, 'trial-price'), await text(p, 'trial-time'), await text(p, 'trial-head'), await text(p, 'trial-why'), await text(p, 'trial-range')];
    say(`목표 ${goal}초`, `${got.join(' | ')} · ${ms} ms`);
    check(`goal ${goal}: ${price}, ${time}`, got[0] === price && got[1] === time && got[2] === head && got[3].includes(`73개 가격 중 3개가 목표 ${goal}초(±0.5초)를 만족`) && got[4].endsWith('만족'));
    if (goal === 90) await p.screenshot({ path: `${OUT}home-trial2-ko-1440.png` });
    await p.click('[data-testid=trial-again]');
  }
  await p.screenshot({ path: `${OUT}home-trial1-ko-1440.png` });
  await p.click('[data-testid=trial-close]');
  // closing stores nothing: still the first-visit layout after a reload, and the stored projects are only the sample
  await p.reload();
  await p.waitForSelector('[data-testid=home]');
  check('closing the trial stores nothing (still first visit after reload)', (await variant(p)) === 'first');

  // start with this example
  await p.click('[data-testid=trial-open]');
  await runGoal(p, 90);
  await p.click('[data-testid=trial-start]');
  await p.waitForSelector('[data-testid=workspace]');
  check('opens the workspace with #workspace in the address', p.url().endsWith('#workspace'));
  check('new project is current', (await text(p, '[data-testid=workspace] .crumbs')).includes('폐품 공장 · 목표 90초'));
  await p.waitForFunction(() => /저장됨/.test(document.querySelector('[data-testid=save-state]')?.textContent ?? ''), null, { timeout: 10000 });
  await p.reload();
  await p.waitForSelector('[data-testid=workspace]');
  check('reload keeps the workspace and the project', (await text(p, '[data-testid=workspace] .crumbs')).includes('폐품 공장 · 목표 90초'));
  await p.click('[data-testid=go-home]');
  await p.waitForSelector('[data-testid=home]');
  check('brand button returns to the start screen (address without #workspace)', !p.url().includes('#'));
  check('returning layout now', (await variant(p)) === 'returning');
  await p.waitForFunction(() => document.querySelector('[data-testid=home-project-first]')?.textContent.includes('89.57'));
  const items = await p.$$eval('[data-testid=home-project]', (xs) => xs.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  items.forEach((x) => say('최근', x));
  check('recent list: trial project first, with its real first rebirth', items[0].startsWith('폐품 공장 · 목표 90초') && items[0].includes('89.57초') && items.length === 2);
  await p.reload();
  await p.waitForSelector('[data-testid=home]');
  check('reload on the start screen stays there, returning layout directly', (await variant(p)) === 'returning' && JSON.stringify(await p.evaluate(() => window.__variants)) === '["returning"]');
  await p.screenshot({ path: `${OUT}home-b-ko-1440.png` });
  await ctx.close();

  // ── import from the first-visit screen ─────────────────────────────────────
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
  const p2 = await newPage(ctx2);
  await p2.goto(BASE);
  await p2.waitForSelector('[data-testid=home][data-variant=first]');
  const file = fileURLToPath(new URL('./shots/import-sample.json', import.meta.url));
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, id: 'm', name: '가져온 경제', description: '', base: { startingCurrency: 0, baseIncomePerSecond: 2, incomeMultiplier: 1, maxSimulationSeconds: 3600, targetRebirths: 1 }, facilities: [], rebirth: { firstCost: 100, costGrowth: 1, bonusPerRebirth: 0, resetCurrency: true, resetFacilities: true } }));
  await p2.setInputFiles('[data-testid=import-file]', file);
  await p2.waitForSelector('[data-testid=dlg-import]');
  const importErr = await p2.$('[data-testid=import-error]');
  if (importErr) say('가져오기 오류', await text(p2, 'import-error'));
  await p2.click('[data-testid=import-go]');
  await p2.waitForSelector('[data-testid=workspace]');
  check('import opens the imported project', (await text(p2, '[data-testid=workspace] .crumbs')).includes('가져온 경제'));
  await ctx2.close();

  // ── screenshots: KO / EN × three sizes, first visit and returning ─────────
  for (const [lang, locale] of [
    ['ko', 'ko-KR'],
    ['en', 'en-US'],
  ]) {
    for (const [w, h] of SIZES) {
      const c = await browser.newContext({ viewport: { width: w, height: h }, locale });
      const q = await newPage(c);
      await q.goto(BASE);
      await q.waitForSelector('[data-testid=home][data-variant=first]');
      check(`${lang} ${w}×${h}: language detected`, (await q.getAttribute('html', 'lang')) === lang);
      const o1 = await overflowing(q, '[data-testid=home]');
      check(`${lang} ${w}×${h} first visit: nothing cut off`, o1.length === 0, o1.join(' | '));
      await q.screenshot({ path: `${OUT}home-a-${lang}-${w}.png` });
      await q.click('[data-testid=trial-open]');
      await q.waitForSelector('[data-testid=dlg-trial]');
      await q.screenshot({ path: `${OUT}home-trial1-${lang}-${w}.png` });
      await runGoal(q, 90);
      const o2 = await overflowing(q, '[data-testid=dlg-trial]');
      check(`${lang} ${w}×${h} trial result: nothing cut off`, o2.length === 0, o2.join(' | '));
      if (lang === 'en' && w === 1440) {
        for (const id of ['trial-head', 'trial-why', 'trial-price', 'trial-time', 'trial-range']) say('EN', await text(q, id));
        check('English result', (await text(q, 'trial-price')) === '480 coins → 720 coins' && (await text(q, 'trial-time')) === '79.57 s → 89.57 s');
      }
      await q.screenshot({ path: `${OUT}home-trial2-${lang}-${w}.png` });
      await q.click('[data-testid=trial-start]');
      await q.waitForSelector('[data-testid=workspace]');
      await q.click('[data-testid=go-home]');
      await q.waitForSelector('[data-testid=home][data-variant=returning]');
      await q.waitForFunction(() => document.querySelector('[data-testid=home-project-first]')?.textContent.includes('89.57'));
      const o3 = await overflowing(q, '[data-testid=home]');
      check(`${lang} ${w}×${h} returning: nothing cut off`, o3.length === 0, o3.join(' | '));
      await q.screenshot({ path: `${OUT}home-b-${lang}-${w}.png` });
      await c.close();
    }
  }

  // ── the design mockup at the same sizes, for comparison ────────────────────
  if (existsSync(MOCKUP)) {
    for (const [w, h] of SIZES) {
      const c = await browser.newContext({ viewport: { width: w, height: h } });
      const q = await c.newPage();
      await q.goto(pathToFileURL(MOCKUP).href);
      await q.screenshot({ path: `${OUT}mockup-a-${w}.png` });
      await q.evaluate(() => window.trial());
      await q.screenshot({ path: `${OUT}mockup-trial1-${w}.png` });
      await q.evaluate(() => window.solve(90));
      await q.screenshot({ path: `${OUT}mockup-trial2-${w}.png` });
      await q.evaluate(() => (document.querySelector('dialog').close(), window.show(1)));
      await q.screenshot({ path: `${OUT}mockup-b-${w}.png` });
      await c.close();
    }
    say('시안', `captured ${MOCKUP} at ${SIZES.map((s) => s.join('×')).join(', ')}`);
  }
} catch (e) {
  failed++;
  console.log('FAIL  unexpected error:', e);
}
check('browser console: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
check('no requests outside the base path', outside.length === 0, outside.slice(0, 3).join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
