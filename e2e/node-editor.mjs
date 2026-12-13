/**
 * Browser verification of the node editor's selection and deletion (P2.1).
 *
 *   npm run dev             # in another terminal
 *   node e2e/node-editor.mjs   # BASE=… CHROME=… optional, as in e2e/verify.mjs
 *
 * Exits non-zero on any failed check or browser console error. Screenshots go to e2e/shots/.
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

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
const p = await ctx.newPage();
p.on('pageerror', (e) => errors.push(String(e)));
p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const E1 = 'compressor->sorter';
const E2 = 'sorter->furnace';
const nodeCount = () => p.locator('[data-testid=fnode]').count();
const edgeCount = () => p.locator('.react-flow__edge').count();
const node = (name) => p.locator('[data-testid=fnode]', { hasText: name });
const toast = async () => ((await p.textContent('[data-testid=toast]').catch(() => '')) ?? '').trim();
const chip = (id) => p.locator(`[data-testid=edge-chip][data-edge="${id}"]`);
const xVisible = () => p.locator('[data-testid=edge-x]').isVisible().catch(() => false);
/** A point on a link's path, in page coordinates (fraction 0..1 along the path). */
async function pointOn(id, frac) {
  return p.evaluate(
    ([id, frac]) => {
      const g = document.querySelector(`.react-flow__edge[data-id="${id}"]`);
      const path = g.querySelector('path.react-flow__edge-interaction') ?? g.querySelector('path');
      const pt = path.getPointAtLength(path.getTotalLength() * frac);
      const m = path.getScreenCTM();
      return { x: pt.x * m.a + pt.y * m.c + m.e, y: pt.x * m.b + pt.y * m.d + m.f };
    },
    [id, frac],
  );
}
/** On-screen width of a link's click area. */
const hitWidth = (id) =>
  p.evaluate((id) => {
    const path = document.querySelector(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-interaction`);
    return Number(path.getAttribute('stroke-width')) * path.getScreenCTM().a;
  }, id);
const settle = () => p.waitForTimeout(160);
const press = async (k) => {
  await p.keyboard.press(k);
  await settle();
};
const click = async (sel, opts) => {
  await p.click(sel, opts);
  await settle();
};
const mclick = async (x, y, opts) => {
  await p.mouse.click(x, y, opts);
  await settle();
};
const nclick = async (name, opts) => {
  await node(name).click(opts);
  await settle();
};
const idle = async () => {
  await p.mouse.move(5, 5);
  await p.waitForTimeout(450);
};
const firstPreview = () => p.waitForFunction(() => /\d/.test(document.querySelector('[data-testid=preview-first]')?.textContent ?? ''));

try {
  await p.goto(BASE + '#workspace');
  await p.waitForSelector('[data-testid=workspace]');
  await click('[data-testid=nav-economy]');
  await p.waitForSelector('[data-testid=fnode]');
  await p.waitForTimeout(500);
  const before = { nodes: await nodeCount(), edges: await edgeCount() };
  check('start: 4 facilities, 3 links', before.nodes === 4 && before.edges === 3);
  const sorterPos = await p.evaluate(() => JSON.stringify(document.querySelector('.react-flow__node[data-id=sorter]').style.transform));

  // ── link: hover × and travel to it ───────────────────────────────────────
  const a = await pointOn(E1, 0.22);
  await p.mouse.move(a.x, a.y);
  await p.waitForTimeout(120);
  check('link hover shows ×', await xVisible());
  check('link hover highlights the link', (await p.locator(`.react-flow__edge[data-id="${E1}"] path.link-active`).count()) === 1);
  await p.screenshot({ path: `${OUT}p21-hover.png` });
  // travel from the line to the × in small steps, including a detour off the line; × must never disappear
  const xb = await p.locator('[data-testid=edge-x]').boundingBox();
  const target = { x: xb.x + xb.width / 2, y: xb.y + xb.height / 2 };
  const detour = { x: (a.x + target.x) / 2, y: (a.y + target.y) / 2 - 18 };
  let lost = 0;
  for (const [from, to] of [
    [a, detour],
    [detour, target],
  ])
    for (let i = 1; i <= 15; i++) {
      await p.mouse.move(from.x + ((to.x - from.x) * i) / 15, from.y + ((to.y - from.y) * i) / 15);
      await p.waitForTimeout(16);
      if (!(await xVisible())) lost++;
    }
  check('× stays visible while moving to it (30 steps, with a detour off the line)', lost === 0, `lost ${lost}`);
  await click('[data-testid=edge-x]');
  check('× removes only that link', (await edgeCount()) === 2 && (await nodeCount()) === 4, await toast());
  check('unlink toast with undo', (await toast()).includes('연결 해제') && (await p.locator('[data-testid=toast-undo]').isVisible()));
  await click('[data-testid=toast-undo]');
  check('toast undo restores the link', (await edgeCount()) === 3);
  await idle();

  // ── link: click to select, Delete; Ctrl+Z / Ctrl+Y ───────────────────────
  const b = await pointOn(E2, 0.25);
  await mclick(b.x, b.y);
  check('link click selects it', await chip(E2).evaluate((el) => el.classList.contains('selected')));
  check('edge panel opens', await p.locator('[data-testid=edge-panel]').isVisible());
  await press('Delete');
  check('Delete removes the selected link, facilities stay', (await edgeCount()) === 2 && (await nodeCount()) === 4);
  await press('Control+z');
  check('Ctrl+Z restores the link', (await edgeCount()) === 3);
  await press('Control+y');
  check('Ctrl+Y removes it again', (await edgeCount()) === 2);
  await press('Control+z');
  await idle();

  // ── link: right-click menu ───────────────────────────────────────────────
  const c = await pointOn(E2, 0.3);
  await mclick(c.x, c.y, { button: 'right' });
  check('link right-click menu', await p.locator('[data-testid=ctx-unlink]').isVisible());
  await p.screenshot({ path: `${OUT}p21-edge-menu.png` });
  await click('[data-testid=ctx-unlink]');
  check('menu "연결 해제" removes the link', (await edgeCount()) === 2 && (await nodeCount()) === 4);
  await press('Control+z');
  await idle();

  // ── node: select, Backspace, exact restore ───────────────────────────────
  await nclick('분류기');
  check('node click selects (outline + background)', (await node('분류기').getAttribute('aria-selected')) === 'true');
  const selBg = await node('분류기').evaluate((el) => getComputedStyle(el).backgroundColor);
  const otherBg = await node('압축기').evaluate((el) => getComputedStyle(el).backgroundColor);
  check('selected node background differs', selBg !== otherBg, `${selBg} vs ${otherBg}`);
  check('panel shows impact before deleting', ((await p.textContent('[data-testid=panel-delete-impact]')) ?? '').includes('바꿀 값 1개'));
  await p.screenshot({ path: `${OUT}p21-node-selected.png` });
  await press('Backspace');
  const msg = await toast();
  check('Backspace deletes the facility and its links', (await nodeCount()) === 3 && (await edgeCount()) === 1);
  check('toast shows the cleaned-up counts', msg.includes('구매 조건 2개') && msg.includes('구매 순서 1개') && msg.includes('바꿀 값 1개'), msg);
  await press('Control+z');
  await p.waitForTimeout(200);
  const restoredPos = await p.evaluate(() => JSON.stringify(document.querySelector('.react-flow__node[data-id=sorter]').style.transform));
  check('undo restores facility, position and links', (await nodeCount()) === 4 && (await edgeCount()) === 3 && restoredPos === sorterPos, restoredPos);
  await nclick('분류기');
  check('undo restores the values (base cost 480)', (await p.locator('[data-testid=panel-baseCost]').inputValue()) === '480');
  await firstPreview();
  check('preview back to 79.57', ((await p.textContent('[data-testid=preview-first]')) ?? '').includes('79.57'));

  // ── node: right-click menu, panel delete button ──────────────────────────
  await nclick('용광로', { button: 'right' });
  check('node right-click menu', await p.locator('[data-testid=ctx-delete]').isVisible());
  await p.screenshot({ path: `${OUT}p21-node-menu.png` });
  await click('[data-testid=ctx-delete]');
  check('menu "설비 삭제" deletes the facility', (await nodeCount()) === 3);
  await press('Control+z');
  await nclick('최종 설비');
  await click('[data-testid=panel-delete]');
  check('panel trash button deletes the facility', (await nodeCount()) === 3);
  await press('Control+z');

  // ── prerequisite list: remove one ────────────────────────────────────────
  await nclick('용광로');
  await click('[data-testid=prereq-remove]');
  check('prerequisite × in the panel removes only that link', (await edgeCount()) === 2 && (await nodeCount()) === 4);
  await press('Control+z');
  await idle();

  // ── Esc and empty-space click ────────────────────────────────────────────
  await nclick('압축기', { button: 'right' });
  await press('Escape');
  check('Esc closes the menu and clears the selection', !(await p.locator('[data-testid=ctx-menu]').isVisible()) && (await node('압축기').getAttribute('aria-selected')) === 'false');
  await nclick('압축기');
  const box = await p.locator('[data-testid=flow]').boundingBox();
  await mclick(box.x + box.width - 60, box.y + 40);
  check('empty-space click clears the selection', (await node('압축기').getAttribute('aria-selected')) === 'false');

  // ── Shift multi-selection, one undo step ─────────────────────────────────
  await nclick('압축기');
  await nclick('최종 설비', { modifiers: ['Shift'] });
  const d = await pointOn(E2, 0.25);
  await p.keyboard.down('Shift');
  await mclick(d.x, d.y);
  await p.keyboard.up('Shift');
  check('Shift+click builds a multi-selection', ((await p.textContent('[data-testid=flow-selection]')) ?? '').includes('설비 2개 · 연결 1개'));
  check('multi panel shows impact', await p.locator('[data-testid=multi-delete-impact]').isVisible());
  await p.screenshot({ path: `${OUT}p21-multi.png` });
  await press('Delete');
  check('bulk delete', (await nodeCount()) === 2 && (await edgeCount()) === 0, await toast());
  await press('Control+z');
  check('one Ctrl+Z restores the whole bulk delete', (await nodeCount()) === 4 && (await edgeCount()) === 3);
  await idle();

  // ── text inputs keep Delete / Backspace ──────────────────────────────────
  await nclick('분류기');
  const name = p.locator('[data-testid=panel-name]');
  await name.click();
  await press('End');
  await press('Backspace');
  check('Backspace in an input edits text only', (await name.inputValue()) === '분류' && (await nodeCount()) === 4);
  await press('Delete');
  check('Delete in an input edits text only', (await nodeCount()) === 4);
  await name.press('Control+z').catch(() => {});
  await name.fill('분류기');
  await name.blur();

  // ── zoomed in and out ────────────────────────────────────────────────────
  for (const [label, clicks, sel] of [
    ['zoomed in', 3, '.react-flow__controls-zoomin'],
    ['zoomed out', 6, '.react-flow__controls-zoomout'],
  ]) {
    await click('[data-testid=fit-view]');
    await p.waitForTimeout(300);
    for (let i = 0; i < clicks; i++) await click(sel);
    await p.waitForTimeout(350);
    const zoom = await p.evaluate(() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a);
    const w = await hitWidth(E2);
    check(`${label} (zoom ${zoom.toFixed(2)}): click area ≥ 20px on screen`, w >= 20, `${w.toFixed(1)}px`);
    const q = await pointOn(E2, 0.3);
    await mclick(q.x + 8, q.y + 6); // a few px off the line
    check(`${label}: click near the line selects it`, await chip(E2).evaluate((el) => el.classList.contains('selected')));
    await press('Delete');
    check(`${label}: Delete removes it`, (await edgeCount()) === 2);
    await press('Control+z');
    await idle();
    const h = await pointOn(E2, 0.3);
    await p.mouse.move(h.x, h.y);
    await p.waitForTimeout(100);
    const xb2 = await p.locator('[data-testid=edge-x]').boundingBox();
    let lost2 = 0;
    for (let i = 1; i <= 12; i++) {
      await p.mouse.move(h.x + ((xb2.x + xb2.width / 2 - h.x) * i) / 12, h.y + ((xb2.y + xb2.height / 2 - h.y) * i) / 12);
      if (!(await xVisible())) lost2++;
    }
    await p.screenshot({ path: `${OUT}p21-${label.replace(' ', '-')}.png` });
    await mclick(xb2.x + xb2.width / 2, xb2.y + xb2.height / 2);
    check(`${label}: × reachable (${xb2.width.toFixed(0)}px) and removes the link`, lost2 === 0 && (await edgeCount()) === 2, `lost ${lost2}`);
    await press('Control+z');
    await idle();
  }
  check('end state intact', (await nodeCount()) === 4 && (await edgeCount()) === 3);
} catch (e) {
  failed++;
  console.log('FAIL  unexpected error:', e);
  await p.screenshot({ path: `${OUT}p21-failure.png` }).catch(() => {});
}

check('browser console: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
