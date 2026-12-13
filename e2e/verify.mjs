/**
 * End-to-end browser verification of the workspace (P2).
 *
 *   npm run dev                      # in another terminal (http://127.0.0.1:5173)
 *   node e2e/verify.mjs              # or: BASE=http://… CHROME=/path/to/chrome node e2e/verify.mjs
 *
 * Drives a real Chrome through every menu in Korean and English, checks the engine values on screen
 * (sorter 480 → first rebirth 79.5675936493 s, sorter 720 → 89.5675936493 s), runs all four optimizer
 * algorithms, cancels and re-runs, applies and restores a recommendation, checks persistence across a
 * reload, and writes screenshots at 1280×720, 1440×900 and 1920×1080 to e2e/shots/.
 * P2.2: menu terms in both languages, help bubbles stay inside the window at every resolution,
 * the recommended algorithm is used by default, and the money flow balances.
 * Exits non-zero on any failed check or browser console error.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const CHROME = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
mkdirSync(OUT, { recursive: true });

const PAGES = ['projects', 'economy', 'players', 'simulation', 'optimizer', 'compare'];
const VIEWPORTS = [
  [1280, 720],
  [1440, 900],
  [1920, 1080],
];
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
/** Turns the automatic algorithm choice off (opening advanced settings first) so one can be picked by hand. */
async function manualAlgorithm(p) {
  if (!(await p.locator('[data-testid=advanced]').count())) await p.click('[data-testid=advanced-toggle]');
  if (await p.locator('[data-testid=auto-algorithm]').isChecked()) await p.click('[data-testid=auto-algorithm]');
}
/** Hovers every help icon on the page and checks the bubble lies fully inside the window. */
async function checkHelpBubbles(p, label) {
  const icons = p.locator('main [data-testid=help]');
  const n = await icons.count();
  let bad = '';
  let seen = 0;
  for (let i = 0; i < n; i++) {
    const icon = icons.nth(i);
    if (!(await icon.isVisible())) continue;
    await icon.scrollIntoViewIfNeeded();
    await icon.hover();
    const tip = p.locator('[data-testid=help-tip]');
    await tip.waitFor({ state: 'visible', timeout: 2000 });
    await p.waitForTimeout(30);
    const r = await tip.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: window.innerWidth, h: window.innerHeight, text: el.textContent };
    });
    seen++;
    if (r.l < 0 || r.t < 0 || r.r > r.w || r.b > r.h || !r.text) bad += ` #${i} [${Math.round(r.l)},${Math.round(r.t)},${Math.round(r.r)},${Math.round(r.b)}]`;
    await p.mouse.move(2, 2);
    await tip.waitFor({ state: 'detached', timeout: 2000 });
  }
  check(`help ${label}: ${seen} bubble(s) inside the window`, bad === '', bad);
}
const MENU_KO = ['내 프로젝트', '게임 설계', '플레이어 설정', '플레이 결과', '자동 밸런싱', '변경 전후 비교'];
const MENU_EN = ['My projects', 'Game design', 'Players', 'Play results', 'Auto-balancing', 'Before & after'];
async function menuLabels(p) {
  const out = [];
  for (const id of PAGES) out.push(((await p.textContent(`[data-testid=nav-${id}]`)) ?? '').replace(/\s+/g, ' ').trim());
  return out;
}

async function runOptimizer(p) {
  await p.click('[data-testid=opt-start]');
  await p.waitForSelector('[data-testid=opt-stop]', { state: 'detached', timeout: 120000 });
  await p.waitForSelector('[data-testid=outcome]');
}

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
const p = await ctx.newPage();
p.on('pageerror', (e) => errors.push(String(e)));
p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

try {
  // ── projects ─────────────────────────────────────────────────────────────
  await p.goto(BASE + '#workspace');
  await p.waitForSelector('[data-testid=workspace]');
  await nav(p, 'projects');
  const menuKo = await menuLabels(p);
  check('terms: Korean menu names', MENU_KO.every((m, i) => menuKo[i]?.includes(m)), menuKo.join(' / '));
  check('projects: sample project listed', (await p.locator('[data-testid=project-card]').count()) >= 1);
  await waitText(p, 'project-card', '79.57');
  check('projects: card shows the computed first rebirth', (await text(p, 'project-card')).includes('79.57'));

  // ── economy (preview from the real engine) ───────────────────────────────
  await nav(p, 'economy');
  await waitText(p, 'preview-first', '79.57');
  check('economy: sorter 480 → preview 79.57 s', (await text(p, 'preview-first')).includes('79.57'));
  check('economy: 4 facility nodes', (await p.locator('[data-testid=fnode]').count()) === 4);

  // ── simulation (full precision on screen) ────────────────────────────────
  await nav(p, 'simulation');
  await p.click('[data-testid=sim-precision] button:nth-child(2)');
  await waitText(p, 'metric-first', '79.5675936493');
  check('simulation: first rebirth 79.5675936493 s (sorter 480)', (await text(p, 'metric-first')).includes('79.5675936493'), await text(p, 'metric-first'));

  await nav(p, 'economy');
  await p.locator('[data-testid=panel-baseCost]').fill('720');
  await p.locator('[data-testid=panel-baseCost]').blur();
  await waitText(p, 'preview-first', '89.57');
  await nav(p, 'simulation');
  await waitText(p, 'metric-first', '89.5675936493');
  check('simulation: first rebirth 89.5675936493 s (sorter 720)', (await text(p, 'metric-first')).includes('89.5675936493'), await text(p, 'metric-first'));
  await p.click('[data-testid=undo]');
  await waitText(p, 'metric-first', '79.5675936493');
  check('undo restores sorter 480', (await text(p, 'metric-first')).includes('79.5675936493'));
  await p.click('[data-testid=sim-precision] button:nth-child(1)');
  // money flow: money in = money out + money left; with a money reset, the rebirth cost is never "paid"
  await p.waitForSelector('[data-testid=money-flow]');
  const cell = async (id) => Number(((await p.locator(`[data-testid=${id}] td`).nth(1).textContent()) ?? '').replace(/,/g, ''));
  const mf = {};
  for (const k of ['start', 'earned', 'granted', 'facilities', 'rebirths', 'lost', 'final', 'in-total', 'out-total']) mf[k] = await cell(`money-${k}`);
  console.log('      money flow:', JSON.stringify(mf));
  check(
    'money flow: start + earned + re-granted = facilities + rebirths + wiped + final',
    Math.abs(mf.start + mf.earned + mf.granted - (mf.facilities + mf.rebirths + mf.lost + mf.final)) < 1e-6 && mf['in-total'] === mf['out-total'],
  );
  check('money flow: reset game shows 0 paid for rebirths and the wiped money', mf.rebirths === 0 && mf.lost > 0 && (await text(p, 'money-check')).includes('일치'));

  // ── players ──────────────────────────────────────────────────────────────
  await nav(p, 'players');
  check('players: page renders', (await p.locator('main h1').textContent())?.includes('플레이어'));

  // ── optimizer: all four algorithms on the real engine ────────────────────
  await nav(p, 'optimizer');
  check('optimizer: recommended algorithm by default, picker kept in advanced settings', (await text(p, 'algo-in-use')).includes('모든 조합 계산') && (await p.locator('[data-testid=algorithm]').count()) === 0, await text(p, 'algo-in-use'));
  await manualAlgorithm(p);
  for (const algo of ['random', 'genetic', 'differential', 'exhaustive']) {
    await p.selectOption('[data-testid=algorithm]', algo);
    await runOptimizer(p);
    const v = await text(p, 'card-var');
    check(`optimizer: ${algo} recommends sorter 720`, v.includes('720'), `${await text(p, 'outcome')} · ${v}`);
  }
  check('optimizer: exhaustive proves the optimum in the space', (await text(p, 'outcome')) === '설정한 범위의 모든 조합을 계산해 가장 좋은 설정을 찾았습니다.');
  await p.click('[data-testid=auto-algorithm]');
  check('optimizer: automatic choice can be turned back on', await p.locator('[data-testid=auto-algorithm]').isChecked());

  // ── compare: apply, persistence across reload, undo apply ────────────────
  await nav(p, 'compare');
  await p.waitForSelector('[data-testid=cmp-metrics]');
  check('compare: original 79.57 vs recommendation 89.57', (await text(p, 'cmp-card-before')).includes('79.57') && (await text(p, 'cmp-card-after')).includes('89.57'));
  check('compare: facility first-purchase times re-simulated', (await text(p, 'cmp-facilities')).includes('37.00'));
  await p.click('[data-testid=cmp-apply]');
  check('compare: applied', (await text(p, 'cmp-state')) === '프로젝트에 적용됨');
  await waitSaved(p);
  await p.reload();
  await p.waitForSelector('[data-testid=workspace]');
  await p.waitForSelector('[data-testid=cmp-state]');
  check('reload: page, run and applied model persisted', (await text(p, 'cmp-state')) === '프로젝트에 적용됨');
  await nav(p, 'economy');
  await waitText(p, 'preview-first', '89.57');
  check('reload: economy uses the applied 720 model', (await text(p, 'preview-first')).includes('89.57'));
  await nav(p, 'compare');
  await p.click('[data-testid=cmp-undo-apply]');
  check('compare: undo apply', (await text(p, 'cmp-state')) === '적용 전 미리보기');
  await nav(p, 'economy');
  await waitText(p, 'preview-first', '79.57');
  check('compare: original model restored (79.57)', (await text(p, 'preview-first')).includes('79.57'));

  // ── screenshots at three resolutions (Korean, with a run present) ────────
  for (const [w, h] of VIEWPORTS) {
    await p.setViewportSize({ width: w, height: h });
    for (const id of PAGES) {
      await nav(p, id);
      await p.waitForTimeout(id === 'economy' ? 600 : 300);
      if (id === 'compare') await p.waitForSelector('[data-testid=cmp-metrics]');
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      check(`layout ${w}×${h} ${id}: no horizontal overflow`, !overflow);
      await p.screenshot({ path: `${OUT}${w}x${h}-${id}.png` });
      await checkHelpBubbles(p, `${w}×${h} ${id}`);
    }
  }
  await p.setViewportSize({ width: 1440, height: 900 });

  // ── cancel and run again ─────────────────────────────────────────────────
  await nav(p, 'optimizer');
  await manualAlgorithm(p);
  await p.selectOption('[data-testid=algorithm]', 'random');
  await p.fill('[data-testid=budget]', '400000');
  await p.locator('[data-testid=budget]').blur();
  await p.fill('[data-testid=var-max-0]', '900000');
  await p.fill('[data-testid=var-step-0]', '1');
  await p.locator('[data-testid=var-step-0]').blur();
  await p.click('[data-testid=opt-start]');
  // wait until evaluations are counting; the stop must then be handled at once (see e2e/optimizer-cancel.mjs)
  await p.waitForFunction(() => Number((document.querySelector('[data-testid=opt-evals]')?.textContent ?? '').replace(/[^0-9]/g, '')) > 0);
  const evals = await text(p, 'opt-evals');
  await p.click('[data-testid=opt-stop]');
  await p.waitForSelector('[data-testid=opt-cancelled]', { timeout: 1000 }).catch(() => {});
  check('optimizer: progress updates while running, then cancels', evals !== '' && (await text(p, 'opt-progress')).includes('중단'), evals);
  await p.fill('[data-testid=budget]', '3000');
  await p.locator('[data-testid=budget]').blur();
  await runOptimizer(p);
  check('optimizer: runs again after cancelling (honest verdict in a 900k space with 3,000 evaluations)', (await text(p, 'outcome')).length > 0, await text(p, 'outcome'));

  // ── English: every menu ──────────────────────────────────────────────────
  await p.click('[data-testid=lang] >> text=English');
  const menuEn = await menuLabels(p);
  check('terms: English menu names', MENU_EN.every((m, i) => menuEn[i]?.includes(m)), menuEn.join(' / '));
  for (const id of PAGES) {
    await nav(p, id);
    const h1 = (await p.locator('main h1').textContent()) ?? '';
    check(`english: ${id} heading "${h1}"`, h1.length > 0 && !/[가-힣]/.test(h1));
    await p.screenshot({ path: `${OUT}en-${id}.png` });
    if (id === 'optimizer' || id === 'simulation') await checkHelpBubbles(p, `english ${id}`);
  }
  const enMain = (await p.textContent('main')) ?? '';
  check('english: no internal terms (P0/P1/Worker/IndexedDB) on screen', !/\bP0\b|\bP1|Worker|IndexedDB/.test(enMain));
  await p.click('[data-testid=lang] >> text=한국어');
} catch (e) {
  failed++;
  console.log('FAIL  unexpected error:', e);
  await p.screenshot({ path: `${OUT}failure.png` }).catch(() => {});
}

check('browser console: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
