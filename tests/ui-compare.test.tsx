// @vitest-environment jsdom
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { updateFacility } from '../src/workspace/model/edit.ts';
import { candidatesOf } from '../src/workspace/model/problem.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

const sorter = (s: WorkspaceStore) => s.current!.model.facilities.find((f) => f.id === 'sorter')!.baseCost;

async function mountWithRun() {
  const store = new WorkspaceStore(new MemoryStorage(), { lang: 'ko' });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  act(() => store.setPage('optimizer'));
  fireEvent.click(screen.getByTestId('opt-start'));
  await waitFor(() => expect(store.current!.run).toBeTruthy(), { timeout: 20000 });
  act(() => store.setPage('compare'));
  await screen.findByTestId('cmp-metrics', undefined, { timeout: 10000 });
  return store;
}

describe('compare page (P2-E)', () => {
  it('shows an empty state with a way to the optimizer when there is no run', async () => {
    const store = new WorkspaceStore(new MemoryStorage(), { lang: 'ko' });
    render(<Workspace store={store} />);
    await screen.findByTestId('workspace');
    await waitFor(() => expect(store.current).not.toBeNull());
    act(() => store.setPage('compare'));
    const empty = await screen.findByTestId('compare-empty');
    fireEvent.click(within(empty).getByRole('button'));
    expect(store.getState().page).toBe('optimizer');
  });

  it('compares the run-time original with the recommendation using real simulations', async () => {
    await mountWithRun();
    expect(screen.getByTestId('cmp-card-before').textContent).toContain('79.57');
    expect(screen.getByTestId('cmp-card-after').textContent).toContain('89.57');
    expect(screen.getByTestId('cmp-card-var').textContent).toContain('720');
    expect(screen.getByTestId('cmp-state').textContent).toBe('적용 전 미리보기');
    const vars = screen.getByTestId('cmp-vars').textContent!;
    expect(vars).toContain('480');
    expect(vars).toContain('+50%');
    const fac = screen.getByTestId('cmp-facilities').textContent!;
    expect(fac).toContain('27.00초');
    expect(fac).toContain('37.00초');
    expect(screen.getByTestId('cmp-metrics').textContent).toContain('+12.57%');
    expect(within(screen.getByTestId('cmp-targets')).getByText('충족')).toBeTruthy();
  });

  it('switches between top candidates (segment and table row)', async () => {
    const store = await mountWithRun();
    const cands = candidatesOf(store.current!.run!);
    expect(cands.length).toBeGreaterThan(1);
    fireEvent.click(within(screen.getByTestId('cmp-candidates')).getByText('#2'));
    expect(store.current!.ui.compareKey).toBe(cands[1]!.key);
    await waitFor(() => expect(screen.getByTestId('cmp-card-var').textContent).toContain(String(cands[1]!.values[0])));
    fireEvent.click(screen.getAllByTestId('cmp-top-row')[0]!);
    expect(store.current!.ui.compareKey).toBe(cands[0]!.key);
  });

  it('applies the recommendation, then undoes the apply back to the stored original', async () => {
    const store = await mountWithRun();
    fireEvent.click(screen.getByTestId('cmp-apply'));
    expect(sorter(store)).toBe(720);
    expect(screen.getByTestId('cmp-state').textContent).toBe('프로젝트에 적용됨');
    // the original stays preserved in the run
    expect(store.current!.run!.snapshot.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(480);
    fireEvent.click(screen.getByTestId('cmp-undo-apply'));
    expect(sorter(store)).toBe(480);
    expect(screen.getByTestId('cmp-state').textContent).toBe('적용 전 미리보기');
    // the apply is also a normal undoable edit
    fireEvent.click(screen.getByTestId('cmp-apply'));
    act(() => store.undo());
    expect(sorter(store)).toBe(480);
  });

  it('marks results stale after later edits and asks before applying', async () => {
    const store = await mountWithRun();
    act(() => store.edit((c) => updateFacility(c, 'furnace', { baseCost: 1800 })));
    expect(screen.getByTestId('cmp-stale')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cmp-apply'));
    expect(screen.getByTestId('dlg-apply-stale')).toBeTruthy();
    expect(sorter(store)).toBe(480); // nothing applied silently
    fireEvent.click(screen.getByTestId('apply-anyway'));
    expect(sorter(store)).toBe(720);
  });

  it('saves the candidate as a separate project and keeps the current one unchanged', async () => {
    const store = await mountWithRun();
    const id = store.current!.id;
    const n = store.getState().projects.length;
    fireEvent.click(screen.getByTestId('cmp-save-as'));
    expect(store.getState().projects.length).toBe(n + 1);
    expect(store.current!.id).toBe(id);
    expect(sorter(store)).toBe(480);
    const added = store.getState().projects.find((p) => p.id !== id)!;
    expect(added.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(720);
    expect(added.run).toBeNull();
  });
});
