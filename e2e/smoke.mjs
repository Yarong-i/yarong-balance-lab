/**
 * Smoke check of a deployed build (P5.4). Uses a fresh, temporary browser profile for every visit, so no real
 * browser data is read or changed.
 *
 *   BASE=https://<host>/<path>/ node e2e/smoke.mjs
 *
 * Checks: HTTPS (when BASE is https), every request answered without an error status and none failed, every
 * request stays on BASE's origin, no console error, CSS and JavaScript loaded, first visit in Korean and in
 * English shows the start screen in that language, the quick trial (sorter 480 → 720, first rebirth 89.57 s)
 * (computed on the page) and auto-balancing (computed in a Web Worker) both work, and THIRD_PARTY_NOTICES.md is
 * served. Exits non-zero on any failure.
 */
import { chromium } from 'playwright-core';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const CHROME = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const origin = new URL(BASE).origin;
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const browser = await chromium.launch({ executablePath: CHROME });

async function visit(locale) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale });
  const p = await ctx.newPage();
  const problems = [];
  const offOrigin = [];
  const workers = [];
  p.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  p.on('pageerror', (e) => problems.push(`page error: ${e}`));
  p.on('requestfailed', (r) => problems.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  p.on('response', (r) => {
    if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  p.on('request', (r) => {
    const u = new URL(r.url());
    if (!['data:', 'blob:'].includes(u.protocol) && u.origin !== origin) offOrigin.push(r.url());
  });
  p.on('worker', (w) => workers.push(w.url()));
  const res = await p.goto(BASE, { waitUntil: 'load' });
  return { ctx, p, res, problems, offOrigin, workers };
}

// ── Korean first visit ─────────────────────────────────────────────────────
{
  const { ctx, p, res, problems, offOrigin } = await visit('ko-KR');
  if (BASE.startsWith('https:')) {
    check('HTTPS: page served over https', new URL(p.url()).protocol === 'https:', p.url());
    check('HTTPS: response secure', !!(await res.securityDetails()), (await res.securityDetails())?.protocol() ?? 'none');
  }
  check('page: HTTP 200', res.status() === 200, `${res.status()} ${p.url()}`);
  await p.waitForSelector('[data-testid=home]');
  check('ko: first visit shows the start screen in Korean', (await p.textContent('[data-testid=home]'))?.includes('빠르게 체험하기'));
  const css = await p.evaluate(() => [...document.styleSheets].reduce((n, s) => n + (s.cssRules?.length ?? 0), 0));
  check('CSS loaded', css > 50, `${css} rules`);
  const scripts = await p.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.initiatorType === 'script' || e.name.endsWith('.js')).length);
  check('JavaScript loaded', scripts >= 1 && (await p.locator('[data-testid=home]').count()) === 1, `${scripts} script resources`);
  check('ko: no console error, failed request or error status', problems.length === 0, problems.join(' | '));
  check('ko: every request on the same origin', offOrigin.length === 0, offOrigin.join(' '));
  await ctx.close();
}

// ── English first visit, quick trial, auto-balancing in a Web Worker ───────
{
  const { ctx, p, problems, offOrigin, workers } = await visit('en-US');
  await p.waitForSelector('[data-testid=home]');
  check('en: first visit shows the start screen in English', (await p.textContent('[data-testid=home]'))?.includes('Try it now'));
  await p.getByText('Try it now', { exact: true }).click();
  await p.getByText('Run auto-balancing', { exact: true }).click();
  await p.waitForFunction(() => /720/.test(document.body.textContent ?? '') && /89\.57/.test(document.body.textContent ?? ''), null, { timeout: 30000 });
  const body = (await p.textContent('body')) ?? '';
  check('trial: sorter 480 → 720 coins, first rebirth 89.57 s', body.includes('720') && body.includes('89.57') && body.includes('79.57'));
  await p.goto(BASE + '#workspace');
  await p.reload(); // a hash change alone does not reload the app
  await p.waitForSelector('[data-testid=workspace]');
  await p.click('[data-testid=nav-optimizer]');
  await p.click('[data-testid=opt-start]');
  await p.waitForSelector('[data-testid=outcome]', { timeout: 60000 });
  check('auto-balancing ran in a Web Worker', workers.length > 0 && workers.every((u) => u.startsWith(origin) || u.startsWith('blob:')), workers.join(' '));
  check('auto-balancing: recommends sorter 720', ((await p.textContent('main')) ?? '').includes('720'));
  check('en: no console error, failed request or error status', problems.length === 0, problems.join(' | '));
  check('en: every request on the same origin', offOrigin.length === 0, offOrigin.join(' '));
  await ctx.close();
}

// ── Third-party notices ─────────────────────────────────────────────────────
{
  const ctx = await browser.newContext();
  const r = await ctx.request.get(new URL('THIRD_PARTY_NOTICES.md', BASE).href);
  const text = await r.text();
  check('THIRD_PARTY_NOTICES.md served', r.status() === 200 && text.startsWith('# Third-party notices') && text.includes('### zustand'), `HTTP ${r.status()}, ${text.length} chars`);
  await ctx.close();
}

await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
