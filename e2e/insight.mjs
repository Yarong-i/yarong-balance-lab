/**
 * Browser check of "Where was the longest wait?" (P3).
 *
 *   npm run dev                      # in another terminal (http://127.0.0.1:5173)
 *   node e2e/insight.mjs
 *
 * Scrap Factory sample, regular player, ordered plan, sorter at 640:
 * - the analysis sentence (sorter, 26.67 s, 30.9% of the 86.23 s cycle) with player and cycle shown;
 * - "Show in event log" scrolls to and highlights the sorter row;
 * - the calculation and payback table are folded until opened;
 * - price what-if 640 → 620: first rebirth 86.23 → 85.40 s, wait 26.67 → 25.83 s;
 * - the project keeps 640 (game design panel, after a reload too);
 * - with auto-recalculation off, an edit marks the analysis as from before the change and clears the test;
 * - English wording; no text cut off at 1280×720, 1440×900, 1920×1080 (screenshots e2e/shots/insight-*.png).
 * Prints the Korean sentences as shown. Exits non-zero on any failed check or console error.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const CHROME = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
mkdirSync(OUT, { recursive: true });

let failed = 0;
const errors = [];
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const text = async (p, id) => ((await p.textContent(`[data-testid=${id}]`)) ?? '').replace(/\s+/g, ' ').trim();
const nav = async (p, id) => {
  await p.click(`[data-testid=nav-${id}]`);
  await p.waitForSelector('main h1');
};
const waitText = (p, id, s, timeout = 20000) =>
  p.waitForFunction(([id, s]) => document.querySelector(`[data-testid=${id}]`)?.textContent?.includes(s), [id, s], { timeout });
const waitSaved = (p) => p.waitForFunction(() => /저장됨|Saved/.test(document.querySelector('[data-testid=save-state]')?.textContent ?? ''), null, { timeout: 10000 });

async function overflowing(p) {
  return p.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('[data-testid=insight] :is(button, select, input, label, .tag, th, td, p, h2, h3, summary)')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('.table-wrap')) continue;
      const s = getComputedStyle(el);
      const cut = el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'auto' && s.overflowX !== 'scroll' && s.display !== 'inline';
      const box = el.closest('[data-testid=insight]').getBoundingClientRect();
      const spills = r.right > box.right + 1 || r.left < box.left - 1;
      if (cut || spills) out.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 40)}" ${cut ? 'cut' : 'spills'}`);
    }
    const tables = [...document.querySelectorAll('[data-testid=insight] .table-wrap')].filter((w) => w.getBoundingClientRect().right > w.closest('[data-testid=insight]').getBoundingClientRect().right + 1);
    if (tables.length) out.push('table-wrap spills');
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

  // sorter 480 → 640 in the game design panel
  await nav(p, 'economy');
  await p.locator('.react-flow__node[data-id="sorter"]').click();
  await p.fill('[data-testid=panel-baseCost]', '640');
  await p.locator('[data-testid=panel-baseCost]').blur();
  await waitText(p, 'preview-first', '86.23');
  await waitSaved(p);

  // the analysis
  await nav(p, 'simulation');
  await waitText(p, 'insight-lead', '26.67');
  const lead = await text(p, 'insight-lead');
  const goal = await text(p, 'insight-goal');
  const pay = await text(p, 'insight-pay-summary');
  console.log(`\n  [화면 문장] ${lead}\n  [화면 문장] ${goal}\n  [화면 문장] ${pay}\n`);
  check('sentence: sorter, 26.67 s, 30.9% of 86.23 s', lead.includes('1회차에서 가장 오래 기다린 구간은 분류기 구매 전 26.67초입니다') && lead.includes('이 회차 86.23초 중 30.9%'), lead);
  check('player and cycle shown', (await text(p, 'insight-context')) === '일반 플레이어 · 1회차', await text(p, 'insight-context'));
  check('no "too slow" verdict without a goal', goal.includes('너무 길다는 뜻은 아닙니다'));
  check('placed right under the summary cards', await p.evaluate(() => document.querySelector('[data-testid=sim-result] .four')?.nextElementSibling?.getAttribute('data-testid') === 'insight'));
  check('calculation folded by default', !(await p.locator('[data-testid=insight-details]').evaluate((d) => d.open)));

  // jump to the event log
  await p.click('[data-testid=insight-jump]');
  await p.waitForSelector('tr.flash');
  await p.waitForTimeout(700);
  const flash = await p.evaluate(() => {
    const row = document.querySelector('tr.flash');
    const r = row.getBoundingClientRect();
    return { text: row.textContent, visible: r.top >= 0 && r.bottom <= innerHeight, focused: document.activeElement === row };
  });
  check('"진행 기록에서 보기" scrolls to and highlights the sorter row', flash.text.includes('분류기') && flash.visible && flash.focused, JSON.stringify(flash));
  await p.screenshot({ path: `${OUT}insight-jump.png` });

  // details
  await p.click('[data-testid=insight-details] > summary');
  const calc = await text(p, 'insight-calc');
  console.log(`  [계산] ${calc}`);
  check('calculation: 7.00 s → 33.67 s', calc.includes('압축기(7.00초)부터 분류기(33.67초)까지: 33.67초 − 7.00초 = 26.67초'), calc);
  const sorterRow = await p.evaluate(() => [...document.querySelectorAll('[data-testid=payback-table] tbody tr')].find((r) => r.cells[0].textContent === '분류기')?.textContent ?? '');
  console.log(`  [회수] ${sorterRow.replace(/\s+/g, ' ')}`);
  check('payback row for the sorter (9.76 s, 52.57 s left, unlocks Furnace)', /9\.76초/.test(sorterRow) && /52\.57초/.test(sorterRow) && sorterRow.includes('용광로의 구매 조건'), sorterRow);

  // what-if 640 → 620
  check('what-if defaults to the sorter at 640', (await p.inputValue('[data-testid=whatif-facility]')) === 'sorter' && (await p.inputValue('[data-testid=whatif-price]')) === '640');
  await p.fill('[data-testid=whatif-price]', '620');
  await p.click('[data-testid=whatif-run]');
  await p.waitForSelector('[data-testid=whatif-result]');
  const wl = await text(p, 'whatif-lead');
  console.log(`\n  [가격 시험] ${wl}\n  [가격 시험] ${await text(p, 'whatif-first')}\n  [가격 시험] ${await text(p, 'whatif-buy')}\n  [가격 시험] ${await text(p, 'whatif-wait')}\n  [가격 시험] ${await text(p, 'whatif-order')}\n  [가격 시험] ${await text(p, 'whatif-original')}\n`);
  check('what-if sentence', wl === '분류기 첫 구매 가격을 바꾸면(640원 → 620원) 첫 환생이 0.83초 빨라집니다.', wl);
  check('first rebirth 86.23 → 85.40', /86\.23초.*85\.40초.*−0\.83초/.test(await text(p, 'whatif-first')), await text(p, 'whatif-first'));
  check('wait before the sorter 26.67 → 25.83', /26\.67초.*25\.83초/.test(await text(p, 'whatif-wait')));
  check('order unchanged', (await text(p, 'whatif-order')).includes('순서 변화 없음'));
  check('project still 640', (await text(p, 'whatif-original')).includes('프로젝트의 분류기 가격: 640원'));
  await p.screenshot({ path: `${OUT}insight-whatif-ko.png`, fullPage: true });

  // the project keeps 640, also after a reload
  await nav(p, 'economy');
  await p.locator('.react-flow__node[data-id="sorter"]').click();
  check('game design: sorter still 640', (await p.inputValue('[data-testid=panel-baseCost]')) === '640');
  await p.reload();
  await p.waitForSelector('[data-testid=workspace]');
  await nav(p, 'economy');
  await p.locator('.react-flow__node[data-id="sorter"]').click();
  check('after reload: sorter still 640', (await p.inputValue('[data-testid=panel-baseCost]')) === '640');

  // stale: an edit (sorter 480), recalculated; then auto-run off and undo (back to 640) while on the page
  await nav(p, 'economy');
  await p.locator('.react-flow__node[data-id="sorter"]').click();
  await p.fill('[data-testid=panel-baseCost]', '480');
  await p.locator('[data-testid=panel-baseCost]').blur();
  await nav(p, 'simulation');
  await waitText(p, 'insight-lead', '20.00');
  await p.fill('[data-testid=whatif-price]', '700');
  await p.click('[data-testid=whatif-run]');
  await p.waitForSelector('[data-testid=whatif-result]');
  await p.click('[data-testid=sim-auto]');
  await p.click('[data-testid=undo]');
  await p.waitForSelector('[data-testid=insight-stale]');
  check('after an edit (auto-run off): analysis marked as from before the change', (await text(p, 'insight-stale')).includes('설정을 바꾸기 전'));
  check('after an edit: the old price test is cleared', (await p.locator('[data-testid=whatif-result]').count()) === 0 && (await p.locator('[data-testid=whatif-cleared]').count()) === 1);
  await p.click('[data-testid=sim-run]');
  await waitText(p, 'insight-lead', '26.67');
  check('recalculated: new analysis without the stale note', (await p.locator('[data-testid=insight-stale]').count()) === 0, await text(p, 'insight-lead'));
  await p.click('[data-testid=sim-auto]');

  // English and layout
  for (const lang of ['English', '한국어']) {
    await p.click(`[data-testid=lang] >> text=${lang}`);
    await nav(p, 'simulation');
    await waitText(p, 'insight-lead', '26.67');
    if (lang === 'English') {
      const en = await text(p, 'insight-lead');
      console.log(`  [English] ${en}`);
      check('english sentence', en.includes('The longest wait in Cycle 1 was 26.67 s, before buying Sorter (30.9% of this cycle’s 86.23 s).'), en);
    }
    await p.click('[data-testid=insight-details] > summary');
    await p.fill('[data-testid=whatif-price]', '620');
    await p.click('[data-testid=whatif-run]');
    await p.waitForSelector('[data-testid=whatif-result]');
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
      await p.locator('[data-testid=insight]').screenshot({ path: `${OUT}insight-${lang === 'English' ? 'en' : 'ko'}-${w}x${h}.png` });
    }
    await p.setViewportSize({ width: 1440, height: 900 });
  }
  await ctx.close();
} catch (e) {
  failed++;
  console.log('FAIL  unexpected error:', e);
}
check('browser console: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
