// @vitest-environment jsdom
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { addTarget, setOptimizer, updateFacility, updateTarget } from '../src/workspace/model/edit.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function mount(setup?: (s: WorkspaceStore) => void) {
  const store = new WorkspaceStore(new MemoryStorage(), { lang: 'ko' });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  act(() => {
    setup?.(store);
    store.setPage('optimizer');
  });
  return store;
}
async function runAndWait(store: WorkspaceStore) {
  const before = store.current!.run?.finishedAt ?? -1;
  fireEvent.click(screen.getByTestId('opt-start'));
  await waitFor(() => expect(store.current!.run && store.current!.run.finishedAt !== before).toBe(true), { timeout: 20000 });
}

describe('auto-balancing page (P2-D)', () => {
  it('shows combinations and the recommended algorithm before running; exhaustive proves sorter 720', async () => {
    const store = await mount();
    expect(screen.getByTestId('combos').textContent).toBe('73');
    expect(screen.getByTestId('recommend').textContent).toContain('완전 탐색');
    await runAndWait(store);
    expect(screen.getByTestId('outcome').textContent).toBe('탐색 공간 내 최적해 확인');
    expect(screen.getByTestId('card-var').textContent).toContain('720');
    expect(screen.getByTestId('card-after').textContent).toContain('89.57');
    expect(within(screen.getByTestId('target-results')).getByText('충족')).toBeTruthy();
    expect(screen.getAllByTestId('top-candidates')).toHaveLength(1);
    // the original model is preserved in the stored run
    expect(store.current!.run!.snapshot.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(480);
    expect(store.current!.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(480);
  });

  for (const algo of ['random', 'genetic', 'differential'] as const) {
    it(`runs ${algo} on the real engine (proof only when the whole space was evaluated)`, async () => {
      const store = await mount((s) => s.edit((c) => setOptimizer(c, { algorithm: algo, seed: 3 })));
      await runAndWait(store);
      const r = store.current!.run!.result;
      expect(r.algorithm).toBe(algo);
      expect(r.changes[0]!.recommended).toBe(720);
      const outcome = screen.getByTestId('outcome').textContent!;
      // in a 73-point space a heuristic may evaluate everything; then (and only then) it is a proof
      expect(outcome).toBe(r.proven ? '탐색 공간 내 최적해 확인' : '탐색된 최선의 후보 · 모든 목표 충족');
      expect(r.proven).toBe(r.evaluations === r.totalCombinations && r.errorEvaluations === 0);
    });
  }

  it('a heuristic in a large space reports "best candidate found", not a proven optimum', async () => {
    const store = await mount((s) =>
      s.edit((c) => {
        const n = setOptimizer(c, { algorithm: 'differential', seed: 5, maxEvaluations: 300 });
        return { ...n, optimizer: { ...n.optimizer, variables: n.optimizer.variables.map((v) => ({ ...v, step: 1 })) } };
      }),
    );
    fireEvent.change(screen.getByTestId('var-add'), { target: { value: 'f:furnace:baseCost' } });
    await runAndWait(store);
    const r = store.current!.run!.result;
    expect(r.totalCombinations).toBeGreaterThan(300);
    expect(r.proven).toBe(false);
    expect(screen.getByTestId('outcome').textContent).not.toBe('탐색 공간 내 최적해 확인');
  });

  it('cancels a run and can run again', async () => {
    const store = await mount();
    fireEvent.click(screen.getByTestId('opt-start'));
    fireEvent.click(screen.getByTestId('opt-stop'));
    expect(screen.getByTestId('opt-progress').textContent).toContain('중단했습니다');
    await new Promise((r) => setTimeout(r, 20));
    expect(store.current!.run).toBeNull();
    await runAndWait(store);
    expect(screen.getByTestId('outcome').textContent).toBe('탐색 공간 내 최적해 확인');
  });

  it('marks the stored result stale after later edits (never silently overwritten)', async () => {
    const store = await mount();
    await runAndWait(store);
    expect(screen.queryByTestId('opt-stale')).toBeNull();
    act(() => store.edit((c) => updateFacility(c, 'compressor', { baseCost: 71 })));
    expect(screen.getByTestId('opt-stale').textContent).toContain('실행 후 경제 모델이 바뀌었습니다');
    expect(screen.getByTestId('outcome').textContent).toBe('탐색 공간 내 최적해 확인');
  });

  it('reports "no solution in the space" when no value in range meets the required target', async () => {
    const store = await mount((s) => s.edit((c) => updateTarget(c, 't-1', { value: 300 })));
    await runAndWait(store);
    expect(screen.getByTestId('outcome').textContent).toBe('탐색 공간 내 해 없음');
    expect(within(screen.getByTestId('target-results')).getByText('미충족')).toBeTruthy();
  });

  it('detects conflicting required targets before running and reports them', async () => {
    const store = await mount((s) =>
      s.edit((c) => {
        let n = addTarget(c);
        const id = n.optimizer.targets[1]!.id;
        n = updateTarget(n, id, { type: 'atMost', value: 50, metric: { kind: 'rebirthCumulativeTime', rebirth: 1 } });
        return updateTarget(n, 't-1', { type: 'atLeast', value: 60 });
      }),
    );
    expect(screen.getByTestId('opt-conflicts')).toBeTruthy();
    await runAndWait(store);
    expect(screen.getByTestId('outcome').textContent).toBe('목표 충돌 · 어떤 설정으로도 불가능');
  });

  it('locking every variable blocks the run with a reason; variables can be added and removed', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('var-enabled-0'));
    expect(screen.getByTestId('opt-start')).toHaveProperty('disabled', true);
    expect(screen.getByTestId('run-panel').textContent).toContain('변경을 허용한 변수가 없습니다');
    fireEvent.change(screen.getByTestId('var-add'), { target: { value: 'f:furnace:baseCost' } });
    expect(screen.getAllByTestId('var-row')).toHaveLength(2);
    expect(screen.getByTestId('opt-start')).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByTestId('var-remove-1'));
    expect(screen.getAllByTestId('var-row')).toHaveLength(1);
  });

  it('the multi-player sample finds sorter 690 for ×1 and ×2 players together', async () => {
    const store = await mount((s) => s.create('players', 'multi'));
    await runAndWait(store);
    expect(store.current!.run!.result.changes[0]!.recommended).toBe(690);
    expect(screen.getByTestId('outcome').textContent).toBe('탐색 공간 내 최적해 확인');
  });
});
