/**
 * Rendering time of the play-results page on a large model (P3.3 performance check).
 *
 *   npm run dev                      # in another terminal (http://127.0.0.1:5173)
 *   node e2e/perf-sim.mjs            # prints timings; LIMIT_MS (default 1000) fails a re-render slower than that
 *
 * Imports e2e/fixtures/stress-200.json (200 facilities, ~13,000 events), opens "Play results" and measures:
 * - opening the page until the results are on screen,
 * - re-rendering it (switching the decimals setting), three times,
 * - switching to the whole-run event view and back to cycle 1,
 * - the number of DOM nodes and chart points drawn.
 */
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const CHROME = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const STRESS = fileURLToPath(new URL('./fixtures/stress-200.json', import.meta.url));
const LIMIT = Number(process.env.LIMIT_MS ?? 1000);

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(String(e)));
await p.goto(BASE + '#workspace');
await p.waitForSelector('[data-testid=workspace]');
await p.click('[data-testid=nav-projects]');
await p.setInputFiles('[data-testid=import-file]', STRESS);
await p.waitForSelector('[data-testid=dlg-import]');
if (await p.locator('[data-testid=import-as-new]').count()) await p.click('[data-testid=import-as-new]');
await p.click('[data-testid=import-go]');
await p.click('[data-testid=nav-economy]');
await p.waitForSelector('main h1');

/** Runs `action` and returns ms until the page has painted after the change (`ready` true). */
async function timed(action, ready) {
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
  const t0 = await p.evaluate(() => performance.now());
  await action();
  await p.waitForFunction(ready, null, { timeout: 120000 });
  return (await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now()), 0))))) - t0;
}

const open = await timed(
  () => p.click('[data-testid=nav-simulation]'),
  () => document.querySelector('[data-testid=metric-first] strong')?.textContent?.includes('770'),
);
const toggles = [];
for (let i = 0; i < 3; i++) {
  toggles.push(await timed(() => p.click('[data-testid=sim-precision] >> text=전체'), () => document.querySelector('[data-testid=sim-precision] [aria-pressed=true], [data-testid=sim-precision] .active')?.textContent?.includes('전체') ?? true));
  toggles.push(await timed(() => p.click('[data-testid=sim-precision] >> text=소수 2자리'), () => true));
}
const all = await timed(() => p.click('[data-testid=sim-cycle] >> text=전체'), () => true);
const back = await timed(() => p.click('[data-testid=sim-cycle] >> text=1회차'), () => true);
const dom = await p.evaluate(() => ({
  nodes: document.querySelectorAll('*').length,
  svgPaths: document.querySelectorAll('svg path, svg circle').length,
  rows: document.querySelectorAll('main tr').length,
}));
const round = (x) => Math.round(x);
console.log(`page open (until results shown): ${round(open)} ms`);
console.log(`re-render (decimals toggle): ${toggles.map(round).join(', ')} ms`);
console.log(`whole-run view: ${round(all)} ms · back to cycle 1: ${round(back)} ms`);
console.log(`DOM nodes ${dom.nodes} · svg paths/circles ${dom.svgPaths} · table rows ${dom.rows}`);
const worst = Math.max(...toggles, all, back);
console.log(errors.length ? `page errors: ${errors.join(' | ')}` : 'no page errors');
console.log(worst <= LIMIT ? `\nall re-renders within ${LIMIT} ms` : `\nslowest re-render ${round(worst)} ms exceeds ${LIMIT} ms`);
await browser.close();
process.exit(worst <= LIMIT && !errors.length ? 0 : 1);
