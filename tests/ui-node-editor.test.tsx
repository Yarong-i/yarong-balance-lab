// @vitest-environment jsdom
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { updateFacility } from '../src/workspace/model/edit.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function mountNodes() {
  const store = new WorkspaceStore(new MemoryStorage(), { lang: 'ko' });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  act(() => {
    store.setPage('economy');
    store.setUi({ editorMode: 'node', selectedFacilityId: null });
  });
  await waitFor(() => expect(screen.getAllByTestId('fnode')).toHaveLength(4));
  return store;
}
const rfNode = (id: string) => document.querySelector(`.react-flow__node[data-id="${id}"]`) as HTMLElement;
const ids = (s: WorkspaceStore) => s.current!.model.facilities.map((f) => f.id);
const key = (k: string, target: Element | Document = document.body) => fireEvent.keyDown(target, { key: k });

describe('node editor deletion and selection (P2.1)', () => {
  it('Delete removes the selected facility; the toast shows the impact and its Undo restores everything', async () => {
    const store = await mountNodes();
    const before = JSON.stringify({ m: store.current!.model, l: store.current!.layout, p: store.current!.players, o: store.current!.optimizer });
    fireEvent.click(rfNode('sorter'));
    expect(screen.getByTestId('facility-panel')).toBeTruthy();
    expect(screen.getByTestId('panel-delete-impact').textContent).toContain('구매 조건 2개');
    key('Delete');
    expect(ids(store)).toEqual(['compressor', 'furnace', 'final-unit']);
    expect(screen.getByTestId('toast').textContent).toContain('구매 조건 2개, 구매 순서 1개, 바꿀 값 1개');
    fireEvent.click(screen.getByTestId('toast-undo'));
    const c = store.current!;
    expect(JSON.stringify({ m: c.model, l: c.layout, p: c.players, o: c.optimizer })).toBe(before);
  });

  it('Backspace also deletes; Ctrl+Z / Ctrl+Y undo and redo it', async () => {
    const store = await mountNodes();
    fireEvent.click(rfNode('final-unit'));
    key('Backspace');
    expect(ids(store)).not.toContain('final-unit');
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(ids(store)).toContain('final-unit');
    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    expect(ids(store)).not.toContain('final-unit');
  });

  it('Delete / Backspace inside a text field only edit text', async () => {
    const store = await mountNodes();
    fireEvent.click(rfNode('sorter'));
    const name = screen.getByTestId('panel-name');
    name.focus();
    key('Backspace', name);
    key('Delete', name);
    expect(ids(store)).toHaveLength(4);
  });

  it('the panel trash button and the right-click menu delete a facility', async () => {
    const store = await mountNodes();
    fireEvent.click(rfNode('furnace'));
    fireEvent.click(screen.getByTestId('panel-delete'));
    expect(ids(store)).not.toContain('furnace');
    act(() => void store.undo());
    fireEvent.contextMenu(rfNode('compressor'));
    const menu = screen.getByTestId('ctx-menu');
    expect(within(menu).getByText('설비 삭제')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ctx-delete'));
    expect(ids(store)).not.toContain('compressor');
    expect(screen.queryByTestId('ctx-menu')).toBeNull();
  });

  it('Esc closes the menu and clears the selection; a click on empty space clears it too', async () => {
    await mountNodes();
    fireEvent.contextMenu(rfNode('sorter'));
    expect(screen.getByTestId('ctx-menu')).toBeTruthy();
    key('Escape');
    expect(screen.queryByTestId('ctx-menu')).toBeNull();
    expect(screen.getByTestId('facility-panel-empty')).toBeTruthy();
    fireEvent.click(rfNode('sorter'));
    expect(screen.getByTestId('facility-panel')).toBeTruthy();
    fireEvent.click(document.querySelector('.react-flow__pane')!);
    expect(screen.getByTestId('facility-panel-empty')).toBeTruthy();
  });

  it('Shift+click selects several facilities; a bulk delete is one undo step', async () => {
    const store = await mountNodes();
    const before = JSON.stringify(store.current!.model);
    fireEvent.click(rfNode('compressor'));
    fireEvent.click(rfNode('final-unit'), { shiftKey: true });
    expect(screen.getByTestId('multi-count').textContent).toBe('설비 2개 · 연결 0개 선택됨');
    expect(screen.getByTestId('flow-selection')).toBeTruthy();
    fireEvent.click(rfNode('final-unit'), { shiftKey: true }); // toggles off
    expect(screen.queryByTestId('multi-panel')).toBeNull();
    fireEvent.click(rfNode('final-unit'), { shiftKey: true });
    fireEvent.click(screen.getByTestId('multi-delete'));
    expect(ids(store)).toEqual(['sorter', 'furnace']);
    expect(screen.getByTestId('toast').textContent).toContain('설비 2개, 연결 0개 삭제');
    act(() => void store.undo());
    expect(JSON.stringify(store.current!.model)).toBe(before);
  });

  it('removing one prerequisite in the panel keeps both facilities', async () => {
    const store = await mountNodes();
    fireEvent.click(rfNode('furnace'));
    fireEvent.click(screen.getByTestId('prereq-remove'));
    expect(ids(store)).toHaveLength(4);
    expect(store.current!.model.facilities.find((f) => f.id === 'furnace')!.prerequisites).toEqual([]);
    expect(screen.getByTestId('toast').textContent).toContain('두 설비는 유지됩니다');
  });

  it('the toast Undo does nothing once another change followed the deletion', async () => {
    const store = await mountNodes();
    fireEvent.click(rfNode('final-unit'));
    key('Delete');
    act(() => store.edit((c) => updateFacility(c, 'compressor', { baseCost: 99 })));
    fireEvent.click(screen.getByTestId('toast-undo'));
    expect(ids(store)).not.toContain('final-unit');
    expect(store.current!.model.facilities[0]!.baseCost).toBe(99);
  });
});
