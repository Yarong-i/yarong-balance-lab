/**
 * Browser check of "Which prices have the biggest impact?" (P3.2).
 *
 *   npm run dev                      # in another terminal (http://127.0.0.1:5173)
 *   node e2e/impact.mjs
 *
 * - Scrap sample with the sorter at 640: 10 % lower → sorter 2.67 s > furnace 1.95 s > final 1.31 s > compressor 0.70 s,
 *   the example sentence, "Details" opens the what-if with 576, the project stays at 640.
 * - Branching sample (player A): purchase order changes, a cheaper stall delays the first rebirth.
 * - Time limit 86.3 s with prices 10 % higher: "reached before, not after" outside the ranking.
 * - 200-facility stress model (e2e/fixtures/stress-200.json): progress, stop, the page keeps painting, timing.
 * - Auto-recalculation off: the result survives a visit to another menu.
 * - Korean and English at 1280×720, 1440×900, 1920×1080, nothing cut off (screenshots e2e/shots/impact-*.png).
 * Prints the sentences and timings shown. Exits non-zero on any failed check or console error.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const CHROME = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
const STRESS = fileURLToPath(new URL('./fixtures/stress-200.json', import.meta.url));
mkdirSync(OUT, { recursive: true });

let failed = 0;
const errors = [];
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const say = (label, s) => console.log(`  [${label}] ${s}`);
const text = async (p, id) => ((await p.textContent(`[data-testid=${id}]`)) ?? '').replace(/\s+/g, ' ').trim();
const nav = async (p, id) => {
  await p.click(`[data-testid=nav-${id}]`);
  await p.waitForSelector('main h1');
};
const waitText = (p, id, s, timeout = 20000) =>
  p.waitForFunction(([id, s]) => document.querySelector(`[data-testid=${id}]`)?.textContent?.includes(s), [id, s], { timeout });
const waitSaved = (p) => p.waitForFunction(() => /저장됨|Saved/.test(document.querySelector('[data-testid=save-state]')?.textContent ?? ''), null, { timeout: 10000 });
const rowIds = (p) => p.$$eval('[data-testid=impact-table] tbody tr', (rs) => rs.map((r) => r.dataset.testid.replace('impact-row-', '')));
async function analyse(p, timeout = 30000) {
  const t0 = Date.now();
  await p.click('[data-testid=impact-run]');
  await p.waitForFunction(() => !document.querySelector('[data-testid=impact-stop]') && document.querySelector('[data-testid=impact-result]'), null, { timeout });
  return Date.now() - t0;
}
async function setBaseCost(p, id, v) {
  await nav(p, 'economy');
  await p.locator(`.react-flow__node[data-id="${id}"]`).click();
  await p.fill('[data-testid=panel-baseCost]', String(v));
  await p.locator('[data-testid=panel-baseCost]').blur();
}
async function overflowing(p) {
  return p.evaluate(() => {
    const out = [];
    const box = document.querySelector('[data-testid=impact]').getBoundingClientRect();
    for (const el of document.querySelectorAll('[data-testid=impact] :is(button, select, input, label, .tag, p, h2, h3, li, .seg)')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('.table-wrap')) continue;
      const s = getComputedStyle(el);
      const cut = el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'auto' && s.overflowX !== 'scroll' && s.display !== 'inline';
      if (cut || r.right > box.right + 1 || r.left < box.left - 1) out.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 40)}" ${cut ? 'cut' : 'spills'}`);
    }
    for (const w of document.querySelectorAll('[data-testid=impact] .table-wrap')) if (w.getBoundingClientRect().right > box.right + 1) out.push('table-wrap spills');
    return out;
  });
}

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await p.goto(BASE + '#workspace');
  await p.waitForSelector('[data-testid=workspace]');

  // ── scrap, sorter 640, 10 % lower ─────────────────────────────────────────
  await setBaseCost(p, 'sorter', 640);
  await waitText(p, 'preview-first', '86.23');
  await waitSaved(p);
  await nav(p, 'simulation');
  await p.waitForSelector('[data-testid=impact]');
  check('placed right after "Where was the longest wait?"', await p.evaluate(() => document.querySelector('[data-testid=insight]')?.nextElementSibling?.getAttribute('data-testid') === 'impact'));
  check('defaults: lower prices, 10 %, first rebirth; not run yet', (await p.inputValue('[data-testid=impact-percent]')) === '10' && (await p.inputValue('[data-testid=impact-metric]')) === 'firstRebirth' && (await p.locator('[data-testid=impact-result]').count()) === 0);
  const ms = await analyse(p);
  const lead = await text(p, 'impact-lead');
  console.log('');
  say('화면 문장', lead);
  say('화면 문장', await text(p, 'impact-note'));
  say('화면 문장', await text(p, 'impact-meta'));
  for (const id of await rowIds(p)) say('행', await text(p, `impact-row-${id}`));
  console.log('');
  check('example sentence', lead === '분류기 가격을 10% 낮추면 첫 환생이 2.67초 빨라집니다. 시험한 설비 중 첫 환생 시간에 가장 큰 영향을 줬습니다.', lead);
  check('ranking sorter > furnace > final > compressor', (await rowIds(p)).join() === 'sorter,furnace,final-unit,compressor', (await rowIds(p)).join());
  const rowsText = await Promise.all(['sorter', 'furnace', 'final-unit', 'compressor'].map((id) => text(p, `impact-row-${id}`)));
  check('values 2.67 / 1.95 / 1.31 / 0.70 s sooner', ['2.67초 빨라짐', '1.95초 빨라짐', '1.31초 빨라짐', '0.70초 빨라짐'].every((s, i) => rowsText[i].includes(s)), rowsText.join(' | '));
  check('prices 576 / 1,575 / 4,590 / 63', ['576원', '1,575원', '4,590원', '63원'].every((s, i) => rowsText[i].includes(s)));
  check('bars: longest for the sorter, all on the "sooner" side', await p.evaluate(() => {
    const w = [...document.querySelectorAll('[data-testid=impact-table] .impact-fill')].map((b) => [b.classList.contains('faster'), b.getBoundingClientRect().width]);
    return w.length === 4 && w.every(([f]) => f) && w[0][1] > w[1][1] && w[1][1] > w[2][1] && w[2][1] > w[3][1];
  }));
  say('측정', `스크랩 예제 5회 계산: 버튼부터 결과까지 ${ms} ms`);

  // ── details → what-if, project untouched ────────────────────────────────────
  await p.click('[data-testid=impact-detail-sorter]');
  await p.waitForSelector('[data-testid=whatif-result]');
  await p.waitForTimeout(600);
  const wl = await text(p, 'whatif-lead');
  say('자세히', wl);
  say('자세히', await text(p, 'whatif-order'));
  check('"자세히" fills the what-if with the sorter at 576 and shows it', wl === '분류기 첫 구매 가격을 바꾸면(640원 → 576원) 첫 환생이 2.67초 빨라집니다.' && (await p.inputValue('[data-testid=whatif-price]')) === '576' && (await p.evaluate(() => { const r = document.querySelector('[data-testid=whatif]').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })), wl);
  check('project price still 640', (await text(p, 'whatif-original')).includes('분류기 가격: 640원'));
  await p.screenshot({ path: `${OUT}impact-detail.png` });

  // ── layout, Korean and English ─────────────────────────────────────────────
  for (const lang of ['한국어', 'English']) {
    if (lang === 'English') {
      await p.click('[data-testid=lang] >> text=English');
      await analyse(p);
      say('English', await text(p, 'impact-lead'));
      check('english sentence', (await text(p, 'impact-lead')).startsWith('Lowering Sorter’s price by 10% makes the first rebirth 2.67 s sooner'));
    }
    for (const [w, h] of [
      [1280, 720],
      [1440, 900],
      [1920, 1080],
    ]) {
      await p.setViewportSize({ width: w, height: h });
      await p.waitForTimeout(250);
      const bad = await overflowing(p);
      const pageOverflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      check(`${lang} ${w}×${h}: nothing cut off or spilling`, bad.length === 0 && !pageOverflow, bad.slice(0, 3).join(' | '));
      await p.locator('[data-testid=impact]').screenshot({ path: `${OUT}impact-${lang === 'English' ? 'en' : 'ko'}-${w}x${h}.png` });
    }
    await p.setViewportSize({ width: 1440, height: 900 });
  }
  await p.click('[data-testid=lang] >> text=한국어');

  // ── time limit 86.3 s, 10 % higher: reached before, not after ─────────────
  await nav(p, 'economy');
  await p.fill('[data-testid=base-maxSimulationSeconds]', '86.3');
  await p.locator('[data-testid=base-maxSimulationSeconds]').blur();
  await nav(p, 'simulation');
  await p.waitForSelector('[data-testid=impact-stale]');
  check('after an edit: marked as from before the change', (await text(p, 'impact-stale')).includes('설정을 바꾸기 전'));
  await p.click('[data-testid=impact-direction] >> text=가격 인상');
  await analyse(p);
  const other = await text(p, 'impact-other');
  say('예외', other);
  check('time limit: every raise is "not reached", outside the ranking, never 0 s', (await p.locator('[data-testid=impact-table]').count()) === 0 && other.includes('지금은 첫 환생까지 86.23초 걸리지만, 이 가격에서는 첫 환생에 도달하지 못합니다.') && !/0\.00초 (빨라짐|늦어짐)/.test(other));
  await p.screenshot({ path: `${OUT}impact-lost.png`, fullPage: false });
  await nav(p, 'economy');
  await p.fill('[data-testid=base-maxSimulationSeconds]', '86400');
  await p.locator('[data-testid=base-maxSimulationSeconds]').blur();
  await waitSaved(p);

  // ── auto-recalculation off: result survives another menu ──────────────────
  await nav(p, 'simulation');
  await waitText(p, 'metric-first', '86.23');
  await p.click('[data-testid=sim-auto]');
  await nav(p, 'players');
  await nav(p, 'simulation');
  await waitText(p, 'metric-first', '86.23');
  check('auto off: the result is still there after visiting another menu', (await p.locator('[data-testid=sim-result]').count()) === 1);
  await p.click('[data-testid=sim-auto]');

  // ── branching sample: order changes ───────────────────────────────────────
  await nav(p, 'projects');
  await p.click('[data-testid=new-project]');
  await p.click('[data-testid=tpl-branching]');
  await p.click('[data-testid=new-create]');
  await nav(p, 'simulation');
  await p.waitForSelector('[data-testid=impact]');
  check('another project: no analysis carried over', (await p.locator('[data-testid=impact-result]').count()) === 0);
  await analyse(p);
  say('분기형', await text(p, 'impact-lead'));
  for (const id of await rowIds(p)) say('분기형 행', await text(p, `impact-row-${id}`));
  check('branching: order changes flagged, cheaper stall delays the first rebirth', (await text(p, 'impact-row-stall')).includes('구매 순서 바뀜') && (await p.getAttribute('[data-testid=impact-row-stall]', 'data-dir')) === 'slower');
  await p.screenshot({ path: `${OUT}impact-branching.png`, fullPage: false });
  await p.click('[data-testid=impact-detail-stall]');
  await p.waitForSelector('[data-testid=whatif-diff]');
  say('분기형 자세히', await text(p, 'whatif-diff'));

  // ── 200 facilities: progress, stop, responsiveness, timing ────────────────
  await nav(p, 'projects');
  await p.click('[data-testid=import-btn]').catch(() => {});
  await p.setInputFiles('[data-testid=import-file]', STRESS);
  await p.waitForSelector('[data-testid=dlg-import]');
  if (await p.locator('[data-testid=import-as-new]').count()) await p.click('[data-testid=import-as-new]');
  await p.click('[data-testid=import-go]');
  await nav(p, 'simulation');
  await p.waitForSelector('[data-testid=impact]');
  // start, watch the page paint, stop half way
  await p.evaluate(() => {
    window.__gaps = [];
    let last = performance.now();
    const tick = (t) => {
      window.__gaps.push(t - last);
      last = t;
      if (!window.__stopRaf) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await p.click('[data-testid=impact-run]');
  await p.waitForSelector('[data-testid=impact-progress]');
  await p.waitForFunction(() => document.querySelector('[data-testid=impact-progress] progress')?.value >= 20, null, { timeout: 60000 });
  const prog = await text(p, 'impact-progress');
  await p.click('[data-testid=impact-stop]');
  await p.waitForSelector('[data-testid=impact-stopped]');
  await p.waitForTimeout(1500);
  check('200 facilities: progress shown, stop works, no late results', prog.includes('/201') && (await p.locator('[data-testid=impact-result]').count()) === 0, prog);
  // full run with timing
  const t0 = Date.now();
  await p.click('[data-testid=impact-run]');
  const clicksDuring = [];
  while (await p.locator('[data-testid=impact-stop]').count()) {
    // the panel still answers input while it runs: type a percentage and wait until it is on screen
    const c0 = Date.now();
    const v = String(11 + clicksDuring.length);
    await p.fill('[data-testid=impact-percent]', v).catch(() => {});
    await p.waitForFunction((v) => document.querySelector('[data-testid=impact-percent]')?.value === v, v).catch(() => {});
    clicksDuring.push(Date.now() - c0);
    await p.waitForTimeout(300);
  }
  await p.fill('[data-testid=impact-percent]', '10');
  await p.waitForSelector('[data-testid=impact-result]', { timeout: 120000 });
  const total = Date.now() - t0;
  const gaps = await p.evaluate(() => {
    window.__stopRaf = true;
    const g = window.__gaps.slice(5).sort((a, b) => b - a);
    return { max: g[0], p95: g[Math.floor(g.length * 0.05)], frames: g.length };
  });
  say('측정', `설비 200개(계산 201회): 버튼부터 결과까지 ${total} ms · 화면 표시 ${await text(p, 'impact-meta')}`);
  say('측정', `계산 중 화면 프레임 간격 최대 ${gaps.max.toFixed(0)} ms, 상위 5% ${gaps.p95.toFixed(0)} ms (프레임 ${gaps.frames}개) · 계산 중 입력 응답 최대 ${Math.max(...clicksDuring)} ms (${clicksDuring.length}회)`);
  check('200 facilities: finished with 200 rows', (await p.locator('[data-testid=impact-table] tbody tr').count()) + (await p.locator('[data-testid=impact-other] li').count()) === 200);
  check('page kept painting during the run (max frame gap < 250 ms)', gaps.max < 250, `${gaps.max.toFixed(0)} ms`);
  check('page answered input during the run (< 250 ms)', clicksDuring.length > 0 && Math.max(...clicksDuring) < 250, clicksDuring.join(','));
  await p.screenshot({ path: `${OUT}impact-stress.png`, fullPage: false });
  await ctx.close();
} catch (e) {
  failed++;
  console.log('FAIL  unexpected error:', e);
}
check('browser console: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
