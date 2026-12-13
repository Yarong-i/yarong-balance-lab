/**
 * Repeats the auto-balancing "cancel, then run again" scenario (P5.1), each time in a fresh browser profile.
 *
 *   npm run dev                      # in another terminal (http://127.0.0.1:5173)
 *   node e2e/optimizer-cancel.mjs    # RUNS=10 by default
 *
 * Random search, sorter range 240–900,000 step 1, 400,000 evaluations. While it runs: the evaluation count must
 * grow, [Stop] must turn the panel into "cancelled" at once (never into a new run or a finished result), the
 * count must stay frozen afterwards, and a second run must finish with a verdict.
 * Prints per run: evaluations before the click, at the cancelled state, and after one more second.
 * History: the page used to recount every variable range (900,000 values) on each progress update, which kept the
 * main thread busy, so [Stop] was only handled seconds later — sometimes after the run had already finished.
 */
import { chromium } from 'playwright-core';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const CHROME = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const RUNS = Number(process.env.RUNS ?? 10);

let failed = 0;
const errors = [];
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const text = async (p, id) => ((await p.textContent(`[data-testid=${id}]`).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const count = (s) => Number(s.replace(/[^0-9]/g, '') || 'NaN');

const browser = await chromium.launch({ executablePath: CHROME });
try {
  for (let i = 1; i <= RUNS; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await p.goto(BASE + '#workspace');
    await p.waitForSelector('[data-testid=workspace]');
    await p.click('[data-testid=nav-optimizer]');
    if (!(await p.locator('[data-testid=advanced]').count())) await p.click('[data-testid=advanced-toggle]');
    if (await p.locator('[data-testid=auto-algorithm]').isChecked()) await p.click('[data-testid=auto-algorithm]');
    await p.selectOption('[data-testid=algorithm]', 'random');
    await p.fill('[data-testid=budget]', '400000');
    await p.locator('[data-testid=budget]').blur();
    await p.fill('[data-testid=var-max-0]', '900000');
    await p.fill('[data-testid=var-step-0]', '1');
    await p.locator('[data-testid=var-step-0]').blur();
    await p.click('[data-testid=opt-start]');
    // wait until evaluations are visibly counting (not a fixed delay)
    await p.waitForFunction(() => Number((document.querySelector('[data-testid=opt-evals]')?.textContent ?? '').replace(/[^0-9]/g, '')) > 0, null, { timeout: 20000 });
    const before = count(await text(p, 'opt-evals'));
    const c0 = Date.now();
    await p.click('[data-testid=opt-stop]');
    await p.waitForSelector('[data-testid=opt-cancelled]', { timeout: 5000 }).catch(() => {});
    const stopMs = Date.now() - c0;
    const cancelled = (await p.locator('[data-testid=opt-cancelled]').count()) === 1;
    const atCancel = count(await text(p, 'opt-evals'));
    await p.waitForTimeout(1000); // the count must not move after cancelling
    const later = count(await text(p, 'opt-evals'));
    const startBack = (await p.locator('[data-testid=opt-start]').count()) === 1 && (await p.locator('[data-testid=opt-stop]').count()) === 0;
    check(`run ${i}: cancelled while counting, count frozen, can start again`, before > 0 && cancelled && atCancel === later && atCancel >= before && startBack, `${before} → ${atCancel} → ${later}`);
    // the click is handled at once: the run is far from its 400,000 budget when it stops (P5.1 regression)
    check(`run ${i}: stop answered within 1 s, before the run finished`, stopMs < 1000 && atCancel < 400000, `${stopMs} ms`);
    // run again with a small budget: must finish with a verdict
    await p.fill('[data-testid=budget]', '3000');
    await p.locator('[data-testid=budget]').blur();
    await p.click('[data-testid=opt-start]');
    await p.waitForSelector('[data-testid=outcome]', { timeout: 60000 });
    check(`run ${i}: runs again after cancelling`, (await text(p, 'outcome')).length > 0);
    await ctx.close();
  }
} catch (e) {
  failed++;
  console.log('FAIL  unexpected error:', e);
}
check('browser console: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
