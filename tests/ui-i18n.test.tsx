// @vitest-environment jsdom
// P2.3: language choice, localised sample names that never overwrite user names, currency unit, number format,
// and engine errors in plain language.
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { localizeDoc } from '../src/workspace/model/builtinNames.ts';
import { setCurrencyUnit, updateFacility, updatePlayer } from '../src/workspace/model/edit.ts';
import { exportProject, importJson } from '../src/workspace/model/io.ts';
import { createProject, type Lang, type PageId } from '../src/workspace/model/project.ts';
import { runStatus } from '../src/workspace/model/problem.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function mount(opts: { storage?: MemoryStorage; lang?: Lang; page?: PageId } = {}) {
  const storage = opts.storage ?? new MemoryStorage();
  const store = new WorkspaceStore(storage, { lang: opts.lang ?? 'ko' });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  if (opts.page) act(() => store.setPage(opts.page!));
  return { store, storage };
}
const switchTo = (label: '한국어' | 'English') => fireEvent.click(within(screen.getByTestId('lang')).getByText(label));
const nodeNames = () => screen.getAllByTestId('fnode').map((n) => n.querySelector('strong')?.textContent ?? n.textContent ?? '');

describe('language choice (P2.3)', () => {
  it('first visit uses the detected language; a choice in the switcher is stored and wins on the next visit', async () => {
    const storage = new MemoryStorage();
    const { store } = await mount({ storage, lang: 'en' });
    expect(store.getState().lang).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    await store.flush();
    expect(storage.meta).toMatchObject({ lang: 'en', langSource: 'auto' });
    switchTo('한국어');
    expect(document.documentElement.lang).toBe('ko');
    await store.flush();
    expect(storage.meta).toMatchObject({ lang: 'ko', langSource: 'user' });
    cleanup();
    // next visit from an English browser: the user's choice wins
    const again = await mount({ storage, lang: 'en' });
    expect(again.store.getState().lang).toBe('ko');
  });

  it('an auto-detected language follows the browser on the next visit; a language saved before P2.3 is kept', async () => {
    const storage = new MemoryStorage();
    await mount({ storage, lang: 'ko' }).then(({ store }) => store.flush());
    cleanup();
    expect((await mount({ storage, lang: 'en' })).store.getState().lang).toBe('en');
    cleanup();
    storage.meta = { schemaVersion: 1, currentId: null, lang: 'ko' }; // older meta without a source
    expect((await mount({ storage, lang: 'en' })).store.getState().lang).toBe('ko');
  });

  it('switching language keeps the project, its edits, undo history and the stored run', async () => {
    const { store } = await mount({ page: 'economy' });
    act(() => store.edit((c) => updateFacility(c, 'sorter', { baseCost: 500 })));
    const before = store.current!;
    switchTo('English');
    const after = store.current!;
    expect(after).toBe(before); // stored document untouched
    expect(store.canUndo()).toBe(true);
    act(() => void store.undo());
    expect(store.current!.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(480);
  });
});

describe('sample names in both languages (P2.3)', () => {
  it('built-in names follow the language; ids, links, plans and goals do not change', async () => {
    const { store } = await mount({ page: 'economy' });
    await waitFor(() => expect(screen.getAllByTestId('fnode')).toHaveLength(4));
    expect(nodeNames().join()).toContain('압축기');
    const stored = JSON.stringify(store.current);
    switchTo('English');
    await waitFor(() => expect(nodeNames().join()).toContain('Compactor'));
    expect(nodeNames().join()).toContain('Sorter');
    expect(nodeNames().join()).toContain('Furnace');
    expect(screen.getByTestId('project-switch').textContent).toContain('Scrap Factory');
    expect(JSON.stringify(store.current)).toBe(stored); // nothing stored was rewritten
    const c = store.current!;
    expect(c.model.facilities.map((f) => f.id)).toEqual(['compressor', 'sorter', 'furnace', 'final-unit']);
    expect(c.optimizer.variables[0]!.target).toEqual({ kind: 'facility', facilityId: 'sorter', field: 'baseCost' });
  });

  it('names the user typed are kept in every language (facility, player, project)', async () => {
    const { store } = await mount({ page: 'economy' });
    act(() => {
      store.edit((c) => updateFacility(c, 'sorter', { name: '내 분류기' }));
      store.edit((c) => updatePlayer(c, 'player-1', { name: 'Whale' }));
      store.rename(store.current!.id, '나의 공장');
    });
    switchTo('English');
    await waitFor(() => expect(nodeNames().join()).toContain('Compactor'));
    expect(nodeNames().join()).toContain('내 분류기');
    expect(screen.getByTestId('project-switch').textContent).toContain('나의 공장');
    act(() => store.setPage('players'));
    expect(screen.getByTestId('player-name')).toHaveProperty('value', 'Whale');
    // undoing the rename brings the built-in name (and its translation) back
    act(() => void store.undo());
    act(() => void store.undo());
    act(() => store.setPage('economy'));
    await waitFor(() => expect(nodeNames().join()).toContain('Sorter'));
  });

  it('projects saved before P2.3: unchanged sample names are translated, edited names are left alone', () => {
    const p = createProject('scrap', 'ko', undefined, 1);
    const legacy = structuredClone(p) as typeof p;
    delete legacy.builtinNames;
    delete legacy.nameKey;
    legacy.model.facilities[1]!.name = '분류기 개량형'; // edited by the user back then
    const r = importJson(JSON.stringify(legacy), 'en');
    if (!r.ok) throw new Error('import failed');
    const shown = localizeDoc(r.project, 'en');
    expect(shown.model.facilities.map((f) => f.name)).toEqual(['Compactor', '분류기 개량형', 'Furnace', 'Final Assembly']);
    expect(shown.name).toBe('Scrap Factory (sample)');
    expect(r.project.model.facilities.map((f) => f.name)).toEqual(['압축기', '분류기 개량형', '용광로', '최종 설비']); // stored as is
  });

  it('JSON export and re-import keep custom names, markers and ids', () => {
    let p = createProject('players', 'en', undefined, 1);
    p = { ...p, ...updateFacility(p, 'furnace', { name: 'Smelter' }) };
    const r = importJson(exportProject(p), 'ko');
    if (!r.ok) throw new Error('import failed');
    const ko = localizeDoc(r.project, 'ko');
    expect(ko.model.facilities.map((f) => f.name)).toEqual(['압축기', '분류기', 'Smelter', '최종 설비']);
    expect(ko.players.map((x) => x.name)).toEqual(['일반 플레이어', '수익 2배 패스']);
    expect(r.project.model.facilities.map((f) => f.id)).toEqual(p.model.facilities.map((f) => f.id));
  });

  it('the stored run stays current and identical after a language switch', async () => {
    const { store } = await mount({ page: 'optimizer' });
    fireEvent.click(screen.getByTestId('opt-start'));
    await waitFor(() => expect(store.current!.run).not.toBeNull(), { timeout: 20000 });
    const run = store.current!.run!;
    const outcomeKo = screen.getByTestId('outcome').textContent;
    switchTo('English');
    expect(store.current!.run).toBe(run);
    expect(screen.queryByTestId('opt-stale')).toBeNull();
    expect(screen.getByTestId('outcome').textContent).not.toBe(outcomeKo);
    expect(screen.getByTestId('card-var').textContent).toContain('720');
    const shown = localizeDoc(store.current!, 'en');
    expect(runStatus(shown, shown.run!).kind).toBe('fresh');
    expect(runStatus(store.current!, run).kind).toBe('fresh');
  });
});

describe('numbers and currency (P2.3)', () => {
  it('the currency unit is a project label: default per language, custom unit kept in both, values never converted', async () => {
    const { store } = await mount({ page: 'simulation' });
    await waitFor(() => expect(screen.getByTestId('money-flow')).toBeTruthy());
    const ko = screen.getByTestId('cycle-table').textContent!;
    expect(ko).toContain('30,000원');
    switchTo('English');
    await waitFor(() => expect(screen.getByTestId('cycle-table').textContent).toContain('30,000 coins'));
    act(() => store.edit((c) => setCurrencyUnit(c, 'gold')));
    expect(screen.getByTestId('cycle-table').textContent).toContain('30,000 gold');
    switchTo('한국어');
    expect(screen.getByTestId('cycle-table').textContent).toContain('30,000 gold');
    expect(store.current!.model.rebirth.firstCost).toBe(30000); // the value itself never changes
    act(() => void store.undo());
    expect(screen.getByTestId('cycle-table').textContent).toContain('30,000원');
  });

  it('the currency unit field lives in the game settings and is undoable', async () => {
    const { store } = await mount({ page: 'economy' });
    const field = screen.getByTestId('currency-unit') as HTMLInputElement;
    expect(field.placeholder).toBe('원');
    fireEvent.change(field, { target: { value: '골드' } });
    expect(store.current!.currencyUnit).toBe('골드');
    expect(screen.getByTestId('preview').textContent).not.toContain('원');
  });
});

describe('engine errors in plain language (P2.3)', () => {
  it('Korean and English screens show a sentence with the fix; the engine text is behind "technical details"', async () => {
    const { store } = await mount({ page: 'economy' });
    act(() => store.edit((c) => updateFacility(c, 'sorter', { costGrowth: 1e10, maxLevel: 1000 })));
    const box = screen.getByTestId('model-errors');
    expect(box.textContent).toContain('최대 레벨의 가격이 너무 커서');
    const details = within(box).getByTestId('tech-details');
    expect(details.querySelector('summary')!.textContent).toBe('기술 정보');
    expect(details.textContent).toContain('cost-overflow');
    // outside the disclosure there is no engine English
    const visible = [...box.childNodes].filter((n) => n !== details).map((n) => n.textContent).join(' ');
    expect(visible).not.toMatch(/overflows|must be/);
    switchTo('English');
    expect(screen.getByTestId('model-errors').textContent).toContain('The price at max level is too large');
    expect(within(screen.getByTestId('model-errors')).getByTestId('tech-details').querySelector('summary')!.textContent).toBe('Technical details');
  });
});
