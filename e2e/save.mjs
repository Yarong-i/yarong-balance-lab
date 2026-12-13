/**
 * Save and reload, repeated (P5.3.1).
 *
 *   npm run build && node e2e/serve-pages.mjs     # in another terminal
 *   BASE=http://127.0.0.1:4173/yarong-balance-lab/ node e2e/save.mjs
 *   RUNS=30 (default)   THROTTLE=8 (optional: Chrome CPU slowdown, a slow machine)
 *
 * Background: "apply recommendation → reload" once lost the applied model in verify. The indicator kept the
 * previous "Saved" for the save debounce, and the write was only started from beforeunload. Each run uses a
 * fresh browser profile and checks:
 *   A. apply → in the first frame that shows the applied state the indicator is not a "Saved" for older data
 *      → at the moment it shows "Saved", IndexedDB already holds the applied model → reload → applied state and
 *      model restored. Must hold every time.
 *   B. apply → undo at once → "Saved" → reload: the original model is restored.
 *   C. five quick price edits → "Saved" → reload: the last price is restored.
 *   D. apply → reload immediately, while the indicator says "Saving…". Not a guarantee (the page may unload
 *      before the write completes); counted and reported, and the restored project must be either the old or the
 *      new state, never a mix.
 * Exits non-zero if A, B or C fail once, if D ever restores a mixed state, or on any browser error.
 */
import { chromium } from 'playwright-core';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const CHROME = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const RUNS = Number(process.env.RUNS ?? 30);
const THROTTLE = Number(process.env.THROTTLE ?? 0);

const saveText = (p) => p.textContent('[data-testid=save-state]').then((s) => (s ?? '').trim());
const waitSaved = (p) => p.waitForFunction(() => /^Saved/.test(document.querySelector('[data-testid=save-state]')?.textContent?.trim() ?? ''), null, { timeout: 20000 });
/** In the page: the current project's sorter price as stored in IndexedDB right now (read-only, own connection). */
const READER = () => {
  window.__storedSorter = () =>
    new Promise((resolve, reject) => {
      const open = indexedDB.open('yarong-balance-lab');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(['projects', 'meta'], 'readonly');
        const m = tx.objectStore('meta').get('workspace');
        m.onsuccess = () => {
          const g = tx.objectStore('projects').get(m.result.currentId);
          g.onsuccess = () => {
            db.close();
            resolve(g.result.model.facilities.find((x) => x.id === 'sorter').baseCost);
          };
        };
      };
    });
};
const stored = async (p) => ({ sorter: await p.evaluate(() => window.__storedSorter()) });

const errors = [];
const failures = [];
const count = { A: 0, B: 0, C: 0, D: 0, Dkept: 0, Dlost: 0 };
const browser = await chromium.launch({ executablePath: CHROME });

async function fresh() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  await ctx.addInitScript(READER);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  if (THROTTLE) await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  await p.goto(BASE + '#workspace');
  await p.waitForSelector('[data-testid=workspace]');
  await waitSaved(p);
  return { ctx, p };
}
async function recommend(p) {
  await p.click('[data-testid=nav-optimizer]');
  await p.click('[data-testid=opt-start]');
  await p.waitForSelector('[data-testid=outcome]', { timeout: 60000 });
  await p.click('[data-testid=nav-compare]');
  await p.waitForSelector('[data-testid=cmp-apply]');
  await waitSaved(p);
}
async function reloaded(p) {
  await p.reload();
  await p.waitForSelector('[data-testid=workspace]');
  await p.waitForSelector('[data-testid=cmp-metrics], main h1');
  const state = (await p.locator('[data-testid=cmp-state]').count()) ? ((await p.textContent('[data-testid=cmp-state]')) ?? '').trim() : '';
  return { state, ...(await stored(p)) };
}
let okRun = true;
const fail = (run, name, detail) => {
  okRun = false;
  failures.push(`run ${run} ${name}: ${detail}`);
};

/** A, then B and C on the same page. */
async function scenarioABC(run) {
  const { ctx, p } = await fresh();
  okRun = true;
  await recommend(p);
  // The first frame that shows the applied state: what does the indicator say in that same frame, and what is
  // in IndexedDB at that moment? "Saved" there is only allowed if the applied model is already stored.
  await p.evaluate(() => {
    window.__atApply = null;
    const ob = new MutationObserver(() => {
      if (window.__atApply || !/Applied to project/.test(document.querySelector('[data-testid=cmp-state]')?.textContent ?? '')) return;
      window.__atApply = { save: document.querySelector('[data-testid=save-state]')?.textContent?.trim() ?? '', sorter: window.__storedSorter() };
      ob.disconnect();
    });
    ob.observe(document, { subtree: true, childList: true, characterData: true });
  });
  await p.click('[data-testid=cmp-apply]');
  await p.waitForFunction(() => window.__atApply);
  const first = await p.evaluate(async () => ({ save: window.__atApply.save, sorter: await window.__atApply.sorter }));
  if (/^Saved/.test(first.save) && first.sorter !== 720) fail(run, 'A', `first frame with the applied state shows "${first.save}" while IndexedDB has sorter ${first.sorter}`);
  await waitSaved(p);
  const atSaved = await stored(p);
  if (atSaved.sorter !== 720) fail(run, 'A', `"Saved" shown but IndexedDB has sorter ${atSaved.sorter}`);
  const r = await reloaded(p);
  if (r.state !== 'Applied to project' || r.sorter !== 720) fail(run, 'A', `after reload: "${r.state}", sorter ${r.sorter}`);
  if (okRun) count.A++;
  if (r.state !== 'Applied to project') {
    fail(run, 'B/C', 'skipped (A lost the applied state)');
    await ctx.close();
    return;
  }

  // B. undo apply, apply again and undo at once, then reload after "Saved"
  await p.click('[data-testid=cmp-undo-apply]');
  await p.click('[data-testid=cmp-apply]');
  await p.click('[data-testid=undo]');
  await waitSaved(p);
  const b = await reloaded(p);
  if (b.sorter !== 480 || b.state === 'Applied to project') fail(run, 'B', `after apply+undo and reload: "${b.state}", sorter ${b.sorter}`);
  else count.B++;

  // C. quick edits of the sorter price
  await p.click('[data-testid=nav-economy]');
  await p.waitForSelector('[data-testid=panel-baseCost]');
  for (const v of [500, 510, 520, 530, 541]) {
    await p.locator('[data-testid=panel-baseCost]').fill(String(v));
    await p.locator('[data-testid=panel-baseCost]').blur();
  }
  await waitSaved(p);
  const c = await reloaded(p);
  if (c.sorter !== 541) fail(run, 'C', `after quick edits and reload: sorter ${c.sorter}`);
  else count.C++;
  await ctx.close();
}

/** D. apply → reload at once (while "Saving…"). Reported, not required: see the header. */
async function scenarioD(run) {
  const { ctx, p } = await fresh();
  await recommend(p);
  await p.click('[data-testid=cmp-apply]');
  const during = await saveText(p);
  const r = await reloaded(p);
  const applied = r.state === 'Applied to project';
  if (applied !== (r.sorter === 720)) fail(run, 'D', `mixed state after reload: "${r.state}", sorter ${r.sorter}`);
  else count.D++;
  if (applied) count.Dkept++;
  else count.Dlost++;
  if (run === 1) console.log(`      D: indicator at reload time "${during}"`);
  await ctx.close();
}

for (let run = 1; run <= RUNS; run++) {
  await scenarioABC(run);
  await scenarioD(run);
  process.stdout.write(`run ${run}/${RUNS}${failures.length ? ` (${failures.length} failure(s))` : ''}\r`);
}
await browser.close();

console.log(`\nBASE ${BASE}${THROTTLE ? ` · CPU ×${THROTTLE} slower` : ''} · ${RUNS} runs`);
console.log(`${count.A === RUNS ? 'PASS' : 'FAIL'}  A. apply → no stale "Saved" → "Saved" means stored → reload: ${count.A}/${RUNS}`);
console.log(`${count.B === RUNS ? 'PASS' : 'FAIL'}  B. apply → undo at once → "Saved" → reload: ${count.B}/${RUNS}`);
console.log(`${count.C === RUNS ? 'PASS' : 'FAIL'}  C. five quick edits → "Saved" → reload: ${count.C}/${RUNS}`);
console.log(`${count.D === RUNS ? 'PASS' : 'FAIL'}  D. apply → reload at once: consistent ${count.D}/${RUNS} (change kept ${count.Dkept}, not yet written ${count.Dlost})`);
for (const f of failures) console.log('  ' + f);
for (const e of errors) console.log('  browser error: ' + e);
process.exit(failures.length || errors.length ? 1 : 0);
