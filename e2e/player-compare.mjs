/**
 * Browser check of Play results → "Compare players" (P3.3).
 *
 *   npm run dev                      # in another terminal (http://127.0.0.1:5173)
 *   node e2e/player-compare.mjs
 *
 * - "Players" sample (regular ×1, pass ×2, same build order), sorter 640: the summary sentences with the real values
 *   (43.12 s earlier, 50 % shorter, 2× the speed, same order), the key results table, three charts with a legend,
 *   rebirth lines per player, each income line ending where its run ended, the gaps section, baseline switch.
 * - The view, the picked players and the baseline survive a reload; the players themselves are unchanged.
 * - Branching sample (4 buying styles, one random): no cause attributed when only the strategy differs, the random
 *   note, purchase order divergence, facilities bought by one player only, choosing the compared player.
 * - 200-facility stress model with two players: time to show the comparison.
 * - Korean and English at 1280×720, 1440×900, 1920×1080, nothing cut off (screenshots e2e/shots/compare-*.png).
 * Prints the sentences shown. Exits non-zero on any failed check or console error.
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
const text = async (p, sel) => ((await p.textContent(sel.startsWith('[') ? sel : `[data-testid=${sel}]`)) ?? '').replace(/\s+/g, ' ').trim();
const nav = async (p, id) => {
  await p.click(`[data-testid=nav-${id}]`);
  await p.waitForSelector('main h1');
};
const waitSaved = (p) => p.waitForFunction(() => /저장됨|Saved/.test(document.querySelector('[data-testid=save-state]')?.textContent ?? ''), null, { timeout: 10000 });
const lines = (p, pid) => p.$$eval(`[data-testid=compare-pair-${pid}] li`, (ls) => ls.map((l) => l.textContent.replace(/\s+/g, ' ').trim()));
async function setBaseCost(p, id, v) {
  await nav(p, 'economy');
  await p.locator(`.react-flow__node[data-id="${id}"]`).click();
  await p.fill('[data-testid=panel-baseCost]', String(v));
  await p.locator('[data-testid=panel-baseCost]').blur();
}
async function newProject(p, tpl) {
  await nav(p, 'projects');
  await p.click('[data-testid=new-project]');
  await p.click(`[data-testid=tpl-${tpl}]`);
  await p.click('[data-testid=new-create]');
}
async function overflowing(p) {
  return p.evaluate(() => {
    const out = [];
    const root = document.querySelector('[data-testid=player-compare]');
    const box = root.getBoundingClientRect();
    for (const el of root.querySelectorAll(':is(button, select, input, label, .tag, p, h2, h3, li, .seg, legend)')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('.table-wrap')) continue;
      const s = getComputedStyle(el);
      const cut = el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'auto' && s.overflowX !== 'scroll' && s.display !== 'inline';
      if (cut || r.right > box.right + 1 || r.left < box.left - 1) out.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 40)}" ${cut ? 'cut' : 'spills'}`);
    }
    for (const w of root.querySelectorAll('.table-wrap, .recharts-wrapper')) if (w.getBoundingClientRect().right > box.right + 1) out.push(`${w.className} spills`);
    // the view switch in the toolbar too
    const seg = document.querySelector('[data-testid=sim-view]');
    if (seg && seg.scrollWidth > seg.clientWidth + 1) out.push('view switch cut');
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

  // ── players sample, sorter 640 ────────────────────────────────────────────
  await newProject(p, 'players');
  await setBaseCost(p, 'sorter', 640);
  await waitSaved(p);
  await nav(p, 'players');
  const playersBefore = await text(p, 'player-list');
  await nav(p, 'simulation');
  await p.click('[data-testid=sim-view] >> text=플레이어 비교');
  await p.waitForSelector('[data-testid=compare-summary]');
  check('individual player switch hidden in compare view', (await p.locator('[data-testid=sim-player]').count()) === 0);
  const ko = await lines(p, 'player-2');
  ko.forEach((l) => say('요약', l));
  check('cause: only the multiplier differs', ko[0] === '두 플레이어는 수익 배율(1 → 2)만 다르고 구매 방식은 같습니다.');
  check('first rebirth sentence', ko.includes('수익 2배 패스는 일반 플레이어보다 첫 환생에 43.12초 일찍 도달했습니다.'));
  check('goal sentence: 50 % shorter, 2×', ko.some((l) => l.startsWith('목표 환생 3회까지 걸린 시간은 50% 짧았습니다(') && l.includes('목표 도달 속도 2배')));
  check('order sentence', ko.includes('두 플레이어는 같은 순서로 설비를 구매했습니다.'));
  for (const id of ['first', 'goal', 'purchaseWait', 'rebirthWait', 'purchases', 'rebirths']) say('표', await text(p, `compare-row-${id}`));
  check('table: first rebirth with diff · rate · speed', (await text(p, 'compare-row-first')).includes('86.23초43.12초−43.12초 · −50% · 속도 2배'));
  check('table: longest purchase wait 26.67 → 13.33', /26\.67초13\.33초/.test(await text(p, 'compare-row-purchaseWait')));
  // charts: legend, rebirth marks, lines ending where each run ended
  const chart = await p.evaluate(() => {
    const c = document.querySelector('[data-testid=compare-income]');
    const paths = [...c.querySelectorAll('.recharts-line path.recharts-line-curve')].map((x) => x.getBoundingClientRect());
    return {
      legend: c.querySelectorAll('.recharts-legend-item').length,
      marks: c.querySelectorAll('.recharts-reference-line').length,
      widths: paths.map((r) => Math.round(r.width)),
      dashes: [...c.querySelectorAll('.recharts-line path.recharts-line-curve')].map((x) => x.getAttribute('stroke-dasharray') || ''),
      bars: document.querySelectorAll('[data-testid=compare-cycles] .recharts-bar-rectangle').length,
      barLegend: document.querySelectorAll('[data-testid=compare-cycles] .recharts-legend-item').length,
      dots: document.querySelectorAll('[data-testid=compare-firstbuy] .recharts-scatter-symbol').length,
      dotLegend: document.querySelectorAll('[data-testid=compare-firstbuy] .recharts-legend-item').length,
    };
  });
  say('차트', JSON.stringify(chart));
  check('income chart: legend for 2, 3 rebirth lines per player, different line styles', chart.legend === 2 && chart.marks === 6 && chart.dashes[0] !== chart.dashes[1]);
  check('income chart: ×2 line ends at half the width (not extended past its end)', chart.widths.length === 2 && Math.abs(chart.widths[1] / chart.widths[0] - 0.5) < 0.03, chart.widths.join(' / '));
  check('cycle chart: 3 cycles × 2 players with legend', chart.bars === 6 && chart.barLegend === 2);
  check('first purchase chart: 4 facilities × 2 players with legend', chart.dots === 8 && chart.dotLegend === 2);
  say('차이', await text(p, 'compare-gap-order'));
  say('차이', await text(p, 'compare-gap-largest'));
  say('차이', await text(p, 'compare-gap-ratio'));
  check('gaps: constant ratio 0.5 per cycle', (await text(p, 'compare-gap-ratio')).includes('0.5배로 같습니다'));
  await p.screenshot({ path: `${OUT}compare-players.png`, fullPage: true });

  // baseline switch
  await p.selectOption('[data-testid=compare-base]', 'player-2');
  await p.waitForSelector('[data-testid=compare-pair-player-1]');
  const flip = await lines(p, 'player-1');
  flip.forEach((l) => say('기준 변경', l));
  check('baseline ×2: later / 100 % longer / 0.5×', flip.includes('일반 플레이어는 수익 2배 패스보다 첫 환생에 43.12초 늦게 도달했습니다.') && flip.some((l) => l.includes('100% 길었습니다') && l.includes('목표 도달 속도 0.5배')));
  await waitSaved(p);

  // reload: view, picks, baseline kept; players unchanged
  await p.reload();
  await p.waitForSelector('[data-testid=compare-summary]');
  check('after reload: compare view and baseline kept', (await p.inputValue('[data-testid=compare-base]')) === 'player-2');
  await p.selectOption('[data-testid=compare-base]', 'player-1');
  await nav(p, 'players');
  check('players unchanged', (await text(p, 'player-list')) === playersBefore);

  // languages × viewports
  await nav(p, 'simulation');
  await p.waitForSelector('[data-testid=compare-summary]');
  for (const lang of ['한국어', 'English']) {
    if (lang === 'English') {
      await p.click('[data-testid=lang] >> text=English');
      await p.waitForFunction(() => document.querySelector('[data-testid=compare-pair-player-2]')?.textContent?.includes('earlier'));
      const en = await lines(p, 'player-2');
      en.forEach((l) => say('English', l));
      check('english sentences', en.some((l) => /reached the first rebirth 43\.12 s earlier than/.test(l)) && en.some((l) => l.includes('was 50% shorter') && l.includes('2× the speed')) && en.includes('Both players bought facilities in the same order.'));
    }
    for (const [w, h] of [
      [1280, 720],
      [1440, 900],
      [1920, 1080],
    ]) {
      await p.setViewportSize({ width: w, height: h });
      await p.waitForTimeout(300);
      const bad = await overflowing(p);
      const pageOverflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      check(`${lang} ${w}×${h}: nothing cut off or spilling`, bad.length === 0 && !pageOverflow, bad.slice(0, 3).join(' | '));
      await p.screenshot({ path: `${OUT}compare-${lang === 'English' ? 'en' : 'ko'}-${w}x${h}.png`, fullPage: true });
    }
    await p.setViewportSize({ width: 1440, height: 900 });
  }
  await p.click('[data-testid=lang] >> text=한국어');

  // ── branching sample: four buying styles ──────────────────────────────────
  await newProject(p, 'branching');
  await nav(p, 'simulation');
  await p.click('[data-testid=sim-view] >> text=플레이어 비교');
  await p.waitForSelector('[data-testid=compare-summary]');
  for (const pid of ['player-2', 'player-3', 'player-4']) (await lines(p, pid)).forEach((l) => say(`분기형 ${pid}`, l));
  const b2 = await lines(p, 'player-2');
  check('branching: strategy-only difference stated, no cause claimed', b2[0].includes('구매 방식(') && b2[0].includes('만 다르고 수익 배율은 같습니다'));
  check('branching: random player gets the single-seed note', (await text(p, 'compare-random-player-4')).includes('시드 7'));
  say('분기형 차이', await text(p, 'compare-gap-order'));
  const only = (await p.locator('[data-testid=compare-gap-only]').count()) ? await text(p, 'compare-gap-only') : '(없음)';
  say('분기형 한쪽만 구매', only);
  await p.click('[data-testid=compare-focus] >> text=' + (await p.$$eval('[data-testid=compare-focus] button', (b) => b[2].textContent.trim())));
  say('분기형 차이 (플레이어 4)', await text(p, 'compare-gap-order'));
  check('branching: compared player switch works', (await p.locator('[data-testid=compare-gap-order]').count()) === 1);
  await p.screenshot({ path: `${OUT}compare-branching.png`, fullPage: true });
  // unpick down to one: asks for two
  for (const pid of ['player-2', 'player-3', 'player-4']) await p.click(`[data-testid=compare-pick-${pid}]`);
  check('one picked: asks for two', (await p.locator('[data-testid=compare-pick-two]').count()) === 1);

  // ── 200-facility stress model, two players ────────────────────────────────
  await nav(p, 'projects');
  await p.setInputFiles('[data-testid=import-file]', STRESS);
  await p.waitForSelector('[data-testid=dlg-import]');
  if (await p.locator('[data-testid=import-as-new]').count()) await p.click('[data-testid=import-as-new]');
  await p.click('[data-testid=import-go]');
  await nav(p, 'simulation');
  await p.click('[data-testid=sim-view] >> text=플레이어 비교');
  await p.waitForSelector('[data-testid=compare-need-players]');
  check('one player: points to Players', (await text(p, 'compare-need-players')).includes('2명 이상'));
  await p.click('[data-testid=compare-go-players]');
  await p.waitForSelector('[data-testid=player-duplicate]');
  await p.click('[data-testid=player-duplicate]');
  await p.fill('[data-testid=player-multiplier]', '2');
  await p.locator('[data-testid=player-multiplier]').blur();
  await waitSaved(p);
  const t0 = Date.now();
  await nav(p, 'simulation');
  await p.waitForSelector('[data-testid=compare-firstbuy] .recharts-scatter-symbol', { timeout: 60000 });
  const shown = Date.now() - t0;
  const dom = await p.evaluate(() => ({ nodes: document.querySelectorAll('*').length, svg: document.querySelectorAll('svg path, svg circle, svg rect').length }));
  say('측정', `설비 200개·플레이어 2명: 메뉴 클릭부터 비교 화면 표시까지 ${shown} ms (계산 포함) · DOM ${dom.nodes}개, SVG 도형 ${dom.svg}개`);
  const tr = [];
  for (let i = 0; i < 4; i++) {
    const c0 = Date.now();
    await p.click(`[data-testid=sim-precision] >> text=${i % 2 ? '소수 2자리' : '전체'}`);
    await p.waitForTimeout(0);
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    tr.push(Date.now() - c0);
  }
  say('측정', `소수 자리 전환 다시 그리기 ${tr.join(' / ')} ms`);
  check('200 facilities: compare view re-renders within 1000 ms', Math.max(...tr) < 1000, tr.join(','));
  for (const l of await lines(p, (await p.$$eval('[data-testid^=compare-pair-]', (x) => x[0].dataset.testid.replace('compare-pair-', ''))))) say('200개', l);
  await p.screenshot({ path: `${OUT}compare-stress.png`, fullPage: false });
  await ctx.close();
} catch (e) {
  failed++;
  console.log('FAIL  unexpected error:', e);
}
check('browser console: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
