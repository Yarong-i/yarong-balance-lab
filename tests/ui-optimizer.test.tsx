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
    // P2.2: the recommended algorithm is used by default, named in plain words with its reason
    expect(store.current!.optimizer.autoAlgorithm).toBe(true);
    expect(screen.getByTestId('algo-in-use').textContent).toBe('계산 방식: 모든 조합 계산');
    expect(screen.getByTestId('recommend').textContent).toContain('모든 조합을 계산합니다');
    expect(screen.queryByTestId('algorithm')).toBeNull(); // the algorithm picker lives under advanced settings
    await runAndWait(store);
    expect(store.current!.run!.result.algorithm).toBe('exhaustive');
    expect(screen.getByTestId('outcome').textContent).toBe('설정한 범위의 모든 조합을 계산해 가장 좋은 설정을 찾았습니다.');
    expect(screen.getByTestId('card-var').textContent).toContain('720');
    expect(screen.getByTestId('card-after').textContent).toContain('89.57');
    expect(within(screen.getByTestId('target-results')).getByText('만족')).toBeTruthy();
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
      expect(outcome).toBe(r.proven ? '설정한 범위의 모든 조합을 계산해 가장 좋은 설정을 찾았습니다.' : '이번에 계산한 후보 중 가장 좋은 설정입니다 · 모든 목표 만족');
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
    expect(screen.getByTestId('outcome').textContent).not.toBe('설정한 범위의 모든 조합을 계산해 가장 좋은 설정을 찾았습니다.');
  });

  it('cancels a run and can run again', async () => {
    const store = await mount();
    fireEvent.click(screen.getByTestId('opt-start'));
    fireEvent.click(screen.getByTestId('opt-stop'));
    expect(screen.getByTestId('opt-progress').textContent).toContain('중단했습니다');
    await new Promise((r) => setTimeout(r, 20));
    expect(store.current!.run).toBeNull();
    await runAndWait(store);
    expect(screen.getByTestId('outcome').textContent).toBe('설정한 범위의 모든 조합을 계산해 가장 좋은 설정을 찾았습니다.');
  });

  it('marks the stored result stale after later edits (never silently overwritten)', async () => {
    const store = await mount();
    await runAndWait(store);
    expect(screen.queryByTestId('opt-stale')).toBeNull();
    act(() => store.edit((c) => updateFacility(c, 'compressor', { baseCost: 71 })));
    expect(screen.getByTestId('opt-stale').textContent).toContain('실행 후 게임 설계가 바뀌었습니다');
    expect(screen.getByTestId('outcome').textContent).toBe('설정한 범위의 모든 조합을 계산해 가장 좋은 설정을 찾았습니다.');
  });

  it('reports "no solution in the space" when no value in range meets the required target', async () => {
    const store = await mount((s) => s.edit((c) => updateTarget(c, 't-1', { value: 300 })));
    await runAndWait(store);
    expect(screen.getByTestId('outcome').textContent).toBe('설정한 범위와 변경 단위에서는 모든 필수 목표를 만족하는 조합이 없습니다.');
    expect(within(screen.getByTestId('target-results')).getByText('미달')).toBeTruthy();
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
    // P2.2: conflicts name the goals in plain words and say how to fix them (no raw ids)
    const conflictText = screen.getByTestId('opt-conflicts').textContent!;
    expect(conflictText).toContain('범위가 겹치지 않습니다');
    expect(conflictText).toContain('목표값을 조정하세요');
    expect(conflictText).not.toContain('t-1');
    await runAndWait(store);
    expect(screen.getByTestId('outcome').textContent).toBe('동시에 만족할 수 없는 목표가 있습니다.');
  });

  it('locking every variable blocks the run with a reason; variables can be added and removed', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('var-enabled-0'));
    expect(screen.getByTestId('opt-start')).toHaveProperty('disabled', true);
    expect(screen.getByTestId('run-panel').textContent).toContain('바꿀 값이 없습니다');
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
    expect(screen.getByTestId('outcome').textContent).toBe('설정한 범위의 모든 조합을 계산해 가장 좋은 설정을 찾았습니다.');
  });
});
