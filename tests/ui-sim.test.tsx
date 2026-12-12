// @vitest-environment jsdom
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { setBase, updateFacility } from '../src/workspace/model/edit.ts';
import type { PageId } from '../src/workspace/model/project.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function mount(page: PageId, setup?: (s: WorkspaceStore) => void) {
  const store = new WorkspaceStore(new MemoryStorage(), { lang: 'ko' });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  act(() => {
    setup?.(store);
    store.setPage(page);
  });
  return store;
}
const metric = (id: string) => screen.getByTestId(id).querySelector('strong')!.textContent;

describe('simulation page (P2-C)', () => {
  it('shows the real P0 results of the scrap sample, incl. full precision 79.5675936493 and 89.5675936493 at sorter 720', async () => {
    const store = await mount('simulation');
    await waitFor(() => expect(metric('metric-first')).toContain('79.57'));
    expect(metric('metric-goal')).toContain('154.37');
    expect(metric('metric-wait')).toContain('20.00');
    fireEvent.click(within(screen.getByTestId('sim-precision')).getByText('정밀'));
    await waitFor(() => expect(metric('metric-first')).toContain('79.5675936493'));
    act(() => store.edit((c) => updateFacility(c, 'sorter', { baseCost: 720 })));
    await waitFor(() => expect(metric('metric-first')).toContain('89.5675936493'));
    // timeline and tables come from the same result
    expect(screen.getByTestId('timeline-table').textContent).toContain('압축기');
    expect(screen.getAllByTestId('cycle-table')).toHaveLength(1);
  });

  it('distinguishes "time limit" from success and never shows 0 for a missing goal time', async () => {
    await mount('simulation', (s) => s.edit((c) => setBase(c, 'maxSimulationSeconds', 100)));
    await waitFor(() => expect(screen.getByTestId('sim-reason').textContent).toContain('시간 초과'));
    expect(metric('metric-goal')).toBe('—');
    expect(metric('metric-first')).toContain('79.57'); // the first rebirth still happened
  });

  it('distinguishes "not reached" (no income)', async () => {
    await mount('simulation', (s) => s.edit((c) => setBase(c, 'baseIncomePerSecond', 0)));
    await waitFor(() => expect(screen.getByTestId('sim-reason').textContent).toContain('수익 없음'));
    expect(metric('metric-first')).toBe('—');
  });

  it('with auto-run off, edits mark results outdated until "run" is pressed', async () => {
    const store = await mount('simulation');
    await waitFor(() => expect(metric('metric-first')).toContain('79.57'));
    fireEvent.click(screen.getByTestId('sim-auto'));
    act(() => store.edit((c) => updateFacility(c, 'sorter', { baseCost: 720 })));
    await waitFor(() => expect(screen.getByTestId('sim-state').textContent).toContain('설정이 바뀌었습니다'));
    expect(metric('metric-first')).toContain('79.57');
    fireEvent.click(screen.getByTestId('sim-run'));
    await waitFor(() => expect(metric('metric-first')).toContain('89.57'));
    expect(screen.getByTestId('sim-state').textContent).toContain('실제 P0 엔진 결과');
  });

  it('compares several players on one model (×2 income takes half the time)', async () => {
    await mount('simulation', (s) => {
      s.create('players', 'multi');
    });
    await waitFor(() => expect(screen.getByTestId('sim-compare').textContent).toContain('수익 2배 패스'));
    const rows = within(screen.getByTestId('sim-compare')).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]!.textContent).toContain('79.57');
    expect(rows[2]!.textContent).toContain('39.78');
  });
});

describe('players page (P2-C)', () => {
  it('adds, edits, duplicates and deletes players (with confirmation; the last one cannot be deleted)', async () => {
    const store = await mount('players');
    expect(screen.getByTestId('player-delete')).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByTestId('add-player'));
    expect(store.current!.players).toHaveLength(2);
    expect(screen.getAllByTestId('player-card')).toHaveLength(2);
    const mult = screen.getByTestId('player-multiplier');
    fireEvent.focus(mult);
    fireEvent.change(mult, { target: { value: '0' } });
    expect(screen.getByTestId('player-info').textContent).toContain('0보다 커야 합니다.');
    fireEvent.change(mult, { target: { value: '2' } });
    expect(store.current!.players[1]!.incomeMultiplier).toBe(2);
    fireEvent.change(screen.getByTestId('player-strategy'), { target: { value: 'random' } });
    expect(store.current!.players[1]!.strategy.type).toBe('random');
    expect(screen.getByTestId('player-seed')).toBeTruthy();
    expect(screen.getByTestId('strategy-panel').textContent).toContain('기준선 비교');
    fireEvent.click(screen.getByTestId('player-duplicate'));
    expect(store.current!.players).toHaveLength(3);
    fireEvent.click(screen.getByTestId('player-delete'));
    fireEvent.click(within(screen.getByTestId('dlg-player-delete')).getByTestId('player-delete-ok'));
    expect(store.current!.players).toHaveLength(2);
    // first-rebirth per card comes from the engine
    await waitFor(() => expect(screen.getAllByTestId('player-card')[0]!.textContent).toContain('79.57'));
  });

  it('edits the ordered plan on screen without JSON', async () => {
    const store = await mount('players');
    const plan = () => (store.current!.players[0]!.strategy as { plan: Array<{ facilityId: string; level: number }> }).plan;
    expect(screen.getAllByTestId('plan-step')).toHaveLength(4);
    expect(screen.getByTestId('plan-path').textContent).toBe('압축기 → 분류기 → 용광로 → 최종 설비 → 환생');
    fireEvent.click(screen.getByTestId('plan-remove-3'));
    expect(plan()).toHaveLength(3);
    fireEvent.click(screen.getByTestId('plan-add'));
    expect(plan()).toHaveLength(4);
    const steps = screen.getAllByTestId('plan-step');
    fireEvent.click(within(steps[1]!).getByTitle('위로'));
    expect(plan()[0]!.facilityId).toBe('sorter');
    // the blocked order is still a valid plan: sorter needs compressor, so the engine waits (shown on simulation)
    act(() => store.undo());
    expect(plan()[0]!.facilityId).toBe('compressor');
  });
});
