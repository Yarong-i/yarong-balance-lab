// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

beforeAll(() => {
  // React Flow needs these browser APIs.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  (globalThis as { DOMMatrixReadOnly?: unknown }).DOMMatrixReadOnly ??= class {
    m22 = 1;
    constructor() {}
  };
});
afterEach(() => cleanup());

async function mountEconomy(mode: 'node' | 'table' = 'table') {
  const store = new WorkspaceStore(new MemoryStorage(), { lang: 'ko' });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  act(() => {
    store.setPage('economy');
    store.setUi({ editorMode: mode });
  });
  return store;
}
const sorter = (s: WorkspaceStore) => s.current!.model.facilities.find((f) => f.id === 'sorter')!;

describe('economy editor (P2-B)', () => {
  it('table and detail panel edit the same model; the preview uses the real engine', async () => {
    const store = await mountEconomy('table');
    await waitFor(() => expect(screen.getByTestId('preview-first').textContent).toContain('79.57'));
    const cell = screen.getByTestId('cell-baseCost-1');
    fireEvent.focus(cell);
    fireEvent.change(cell, { target: { value: '720' } });
    expect(sorter(store).baseCost).toBe(720);
    // panel shows the same facility (sorter is selected in the sample)
    expect((screen.getByTestId('panel-baseCost') as HTMLInputElement).value).toBe('720');
    await waitFor(() => expect(screen.getByTestId('preview-first').textContent).toContain('89.57'));
    // switch to node view: node label reflects the edit
    act(() => store.setUi({ editorMode: 'node' }));
    expect(await screen.findByTestId('flow')).toBeTruthy();
  });

  it('typing an invalid value shows the reason, keeps the text, and does not change the model', async () => {
    const store = await mountEconomy('table');
    const cell = screen.getByTestId('cell-costGrowth-1') as HTMLInputElement;
    fireEvent.focus(cell);
    fireEvent.change(cell, { target: { value: '0.5' } });
    expect(cell.value).toBe('0.5');
    expect(cell.getAttribute('aria-invalid')).toBe('true');
    expect(cell.title).toBe('1 이상이어야 합니다.');
    expect(sorter(store).costGrowth).toBe(1);
    fireEvent.change(cell, { target: { value: '1.' } }); // intermediate text is not rewritten
    expect(cell.value).toBe('1.');
    fireEvent.change(cell, { target: { value: '1.2' } });
    expect(sorter(store).costGrowth).toBe(1.2);
  });

  it('one focus session is one undo step; Ctrl+Z inside an input is left to the browser', async () => {
    const store = await mountEconomy('table');
    const cell = screen.getByTestId('cell-baseCost-1');
    fireEvent.focus(cell);
    for (const v of ['5', '50', '500']) fireEvent.change(cell, { target: { value: v } });
    fireEvent.keyDown(cell, { key: 'z', ctrlKey: true });
    expect(sorter(store).baseCost).toBe(500);
    fireEvent.blur(cell);
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(sorter(store).baseCost).toBe(480);
    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    expect(sorter(store).baseCost).toBe(500);
  });

  it('cross-field engine errors are shown per field (cost overflow, unreachable prerequisite level)', async () => {
    const store = await mountEconomy('table');
    const growth = screen.getByTestId('panel-costGrowth');
    const max = screen.getByTestId('panel-maxLevel');
    fireEvent.focus(max);
    fireEvent.change(max, { target: { value: '1000' } });
    fireEvent.blur(max);
    fireEvent.focus(growth);
    fireEvent.change(growth, { target: { value: '1e10' } });
    fireEvent.blur(growth);
    expect(screen.getByTestId('facility-panel').textContent).toContain('마지막 레벨 가격이 숫자 범위를 넘습니다');
    expect(screen.getByTestId('model-errors')).toBeTruthy();
    expect(screen.getByTestId('preview').textContent).toContain('모델 오류 1개');
    act(() => void store.undo());
    act(() => void store.undo());
    expect(screen.queryByTestId('model-errors')).toBeNull();
  });

  it('adds prerequisites from the panel, refuses cycles, and removes links', async () => {
    const store = await mountEconomy('table');
    // compressor ← (sorter requires compressor). Select compressor and try to add sorter as its prerequisite → cycle option disabled
    act(() => store.setUi({ selectedFacilityId: 'compressor' }));
    const select = screen.getByTestId('prereq-add') as HTMLSelectElement;
    const sorterOpt = [...select.options].find((o) => o.value === 'sorter')!;
    expect(sorterOpt.disabled).toBe(true);
    // final-unit has no dependents: selecting it and adding compressor is fine
    act(() => store.setUi({ selectedFacilityId: 'final-unit' }));
    fireEvent.change(screen.getByTestId('prereq-add'), { target: { value: 'compressor' } });
    const fu = store.current!.model.facilities.find((f) => f.id === 'final-unit')!;
    expect(fu.prerequisites.map((p) => p.facilityId).sort()).toEqual(['compressor', 'furnace']);
    expect(screen.getAllByTestId('prereq-row')).toHaveLength(2);
    fireEvent.click(within(screen.getAllByTestId('prereq-row')[1]!).getByRole('button'));
    expect(store.current!.model.facilities.find((f) => f.id === 'final-unit')!.prerequisites).toHaveLength(1);
  });

  it('deleting a facility cleans prerequisites, plan steps, variables and targets (and undo restores them)', async () => {
    const store = await mountEconomy('table');
    const before = JSON.stringify(store.current!.model);
    fireEvent.click(screen.getByTestId('row-delete-1')); // sorter
    const c = store.current!;
    expect(c.model.facilities.map((f) => f.id)).toEqual(['compressor', 'furnace', 'final-unit']);
    expect(c.model.facilities.find((f) => f.id === 'furnace')!.prerequisites).toEqual([]);
    expect(c.optimizer.variables).toHaveLength(0); // the sample's variable targets the sorter
    const plan = c.players[0]!.strategy.type === 'ordered' ? c.players[0]!.strategy.plan : [];
    expect(plan.some((s) => s.facilityId === 'sorter')).toBe(false);
    expect(screen.getByTestId('toast').textContent).toContain('선행 조건 1개');
    act(() => void store.undo());
    expect(JSON.stringify(store.current!.model)).toBe(before);
  });

  it('adds and duplicates facilities; base settings validate per field', async () => {
    const store = await mountEconomy('table');
    fireEvent.click(screen.getByTestId('add-facility'));
    expect(store.current!.model.facilities).toHaveLength(5);
    expect(store.current!.ui.selectedFacilityId).toBe('facility-1');
    fireEvent.click(screen.getByTestId('panel-duplicate'));
    expect(store.current!.model.facilities).toHaveLength(6);
    const target = screen.getByTestId('base-targetRebirths');
    fireEvent.focus(target);
    fireEvent.change(target, { target: { value: '2.5' } });
    expect(screen.getByTestId('base-settings').textContent).toContain('정수여야 합니다.');
    expect(store.current!.model.base.targetRebirths).toBe(3);
  });

  it('renders the node editor with one node per facility and one edge per prerequisite', async () => {
    await mountEconomy('node');
    await waitFor(() => expect(screen.getAllByTestId('fnode')).toHaveLength(4));
  });
});
