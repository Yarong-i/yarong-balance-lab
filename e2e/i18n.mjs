/**
 * Browser verification of languages (P2.3).
 *
 *   npm run dev                      # in another terminal (http://127.0.0.1:5173)
 *   node e2e/i18n.mjs
 *
 * - First visit in Korean, English, Japanese and French browsers (fresh storage each): Korean → ko, others → en.
 * - A language picked in the switcher survives a reload.
 * - Full English flow: create a project from a template, rename a facility, run auto-balancing, compare, apply,
 *   export JSON and import it again — custom names kept, built-in names translated, ids and results unchanged.
 * - The same results in both languages.
 * - At 1280×720, 1440×900 and 1920×1080 in English: no text spills out of buttons, inputs, selects, tags or
 *   table cells, no horizontal page overflow; screenshots in e2e/shots/i18n-*.png.
 * Exits non-zero on any failed check or browser console error.
 */
import { mkdirSync, readFileSync } from 'node:fs';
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

const browser = await chromium.launch({ executablePath: CHROME });
async function open(locale, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await p.goto(BASE + '#workspace');
  await p.waitForSelector('[data-testid=workspace]');
  return { ctx, p };
}

/** Elements whose text is cut off or spills out of their box (intentional ellipsis `.clip` excluded). */
async function overflowing(p) {
  return p.evaluate(() => {
    const out = [];
    const sel = 'main button, main .btn, main select, main input, main label, main .tag, main th, main td, main .seg button, main .kv, main h2, aside button';
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('.clip, .react-flow__node, .recharts-wrapper, .table-wrap')) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || el.type === 'file') continue;
      const cut = el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'auto' && s.overflowX !== 'scroll';
      const parent = el.parentElement?.getBoundingClientRect();
      const spills = parent && (r.right > parent.right + 1 || r.left < parent.left - 1) && getComputedStyle(el.parentElement).overflowX === 'visible';
      if (cut || spills) out.push(`${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''} "${(el.textContent || el.value || '').trim().slice(0, 40)}" ${cut ? 'cut' : 'spills'}`);
    }
    return out;
  });
}

try {
  // ── first visit by browser language ─────────────────────────────────────
  for (const [locale, want] of [
    ['ko-KR', 'ko'],
    ['en-US', 'en'],
    ['ja-JP', 'en'],
    ['fr-FR', 'en'],
  ]) {
    const { ctx, p } = await open(locale);
    const lang = await p.evaluate(() => document.documentElement.lang);
    const nav = (await text(p, 'nav-optimizer')) || '';
    check(`first visit ${locale} → ${want}`, lang === want && (want === 'ko' ? nav.includes('자동 밸런싱') : nav.includes('Auto-balancing')), `${lang} · ${nav}`);
    await ctx.close();
  }

  // ── manual choice survives reload ───────────────────────────────────────
  {
    const { ctx, p } = await open('ja-JP');
    await p.click('[data-testid=lang] >> text=한국어');
    await waitSaved(p);
    await p.reload();
    await p.waitForSelector('[data-testid=workspace]');
    check('manual choice (한국어 in a Japanese browser) survives a reload', (await p.evaluate(() => document.documentElement.lang)) === 'ko' && (await text(p, 'nav-optimizer')).includes('자동 밸런싱'));
    await ctx.close();
  }

  // ── full English flow ───────────────────────────────────────────────────
  const { ctx, p } = await open('en-US');
  await nav(p, 'projects');
  await p.click('[data-testid=new-project]');
  await p.click('[data-testid=tpl-scrap]');
  await p.click('[data-testid=new-create]');
  await nav(p, 'economy');
  await waitText(p, 'preview-first', '79.57');
  const nodes = async () => (await p.locator('[data-testid=fnode] strong').allTextContents()).join(' | ');
  check('english: sample facility names in English', /Compactor.*Sorter.*Furnace.*Final Assembly/.test(await nodes()), await nodes());
  check('english: project name in English', (await text(p, 'project-switch')).includes('Scrap Factory'), await text(p, 'project-switch'));
  check('english: money in coins, not won or dollars', (await text(p, 'facility-panel')).includes('coins') && !/원|\$/.test(await text(p, 'facility-panel')));
  // rename the Furnace
  await p.locator('.react-flow__node[data-id="furnace"]').click();
  await p.fill('[data-testid=panel-name]', 'Smelter');
  await p.locator('[data-testid=panel-name]').blur();
  check('english: custom facility name shown', /(^| \| )Smelter( \| |$)/.test(await nodes()) && (await p.inputValue('[data-testid=panel-name]')) === 'Smelter', await nodes());
  // results in English and in Korean are the same numbers
  await nav(p, 'simulation');
  await waitText(p, 'metric-first', '79.57');
  const firstEn = await text(p, 'metric-first');
  const goalEn = await text(p, 'metric-goal');
  await p.click('[data-testid=lang] >> text=한국어');
  await waitText(p, 'metric-first', '79.57');
  const firstKo = await text(p, 'metric-first');
  const goalKo = await text(p, 'metric-goal');
  const nums = (s) => ['79.57', '154.37'].filter((n) => s.includes(n)).join();
  check('same results in both languages', nums(firstEn + goalEn) === '79.57,154.37' && nums(firstKo + goalKo) === '79.57,154.37', `${nums(firstEn)} / ${nums(goalEn)}`);
  await nav(p, 'economy');
  check('korean: custom name kept, built-in names translated', /압축기.*분류기.*Smelter.*최종 설비/.test(await nodes()), await nodes());
  await p.click('[data-testid=lang] >> text=English');
  // auto-balancing → compare → apply
  await nav(p, 'optimizer');
  check('english: recommended method shown in plain words', (await text(p, 'algo-in-use')).includes('Try every combination'), await text(p, 'algo-in-use'));
  await p.click('[data-testid=opt-start]');
  await p.waitForSelector('[data-testid=outcome]', { timeout: 60000 });
  check('english: outcome sentence', (await text(p, 'outcome')).startsWith('Every combination in range was calculated'), await text(p, 'outcome'));
  check('english: recommendation is Sorter 720', (await text(p, 'card-var')).includes('720') && (await text(p, 'card-var')).includes('Sorter'), await text(p, 'card-var'));
  await nav(p, 'compare');
  await p.waitForSelector('[data-testid=cmp-metrics]');
  await p.click('[data-testid=cmp-apply]');
  check('english: recommendation applied', (await text(p, 'cmp-state')) === 'Applied to project');
  await nav(p, 'economy');
  await waitText(p, 'preview-first', '89.57');
  check('english: applied model keeps custom and translated names', /Compactor.*Sorter.*Smelter/.test(await nodes()), await nodes());
  // export, then import as a new project
  await nav(p, 'projects');
  const card = p.locator('[data-testid=project-card]').last();
  await card.click();
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=export]')]);
  const file = await dl.path();
  const json = JSON.parse(readFileSync(file, 'utf8'));
  check('export: stored names and built-in markers', json.model.facilities.find((f) => f.id === 'furnace').name === 'Smelter' && json.builtinNames.facilities.sorter === 'sorter' && !('furnace' in json.builtinNames.facilities), `furnace=${json.model.facilities.find((f) => f.id === 'furnace')?.name} markers=${JSON.stringify(json.builtinNames)}`);
  await p.setInputFiles('[data-testid=import-file]', file);
  await p.waitForSelector('[data-testid=dlg-import]');
  if (await p.locator('[data-testid=import-as-new]').count()) await p.click('[data-testid=import-as-new]');
  await p.click('[data-testid=import-go]');
  await nav(p, 'economy');
  await waitText(p, 'preview-first', '89.57');
  check('re-import: names, ids and results kept', /Compactor.*Sorter.*Smelter/.test(await nodes()), await nodes());
  await p.click('[data-testid=lang] >> text=한국어');
  check('re-import in Korean: built-in names translated, custom name kept', /압축기.*분류기.*Smelter/.test(await nodes()), await nodes());
  await p.click('[data-testid=lang] >> text=English');

  // ── layout in English at three resolutions ──────────────────────────────
  if (!(await p.locator('[data-testid=advanced]').count())) {
    await nav(p, 'optimizer');
    await p.click('[data-testid=advanced-toggle]');
  }
  for (const [w, h] of VIEWPORTS) {
    await p.setViewportSize({ width: w, height: h });
    for (const id of PAGES) {
      await nav(p, id);
      await p.waitForTimeout(id === 'economy' ? 600 : 300);
      const pageOverflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      const bad = await overflowing(p);
      check(`english ${w}×${h} ${id}: no text cut off or spilling, no page overflow`, !pageOverflow && bad.length === 0, bad.slice(0, 4).join(' | '));
      await p.screenshot({ path: `${OUT}i18n-${w}x${h}-${id}.png`, fullPage: true });
    }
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
