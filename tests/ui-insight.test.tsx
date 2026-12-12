// @vitest-environment jsdom
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { setBase, updateFacility } from '../src/workspace/model/edit.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function mount(lang: 'ko' | 'en', setup?: (s: WorkspaceStore) => void) {
  const store = new WorkspaceStore(new MemoryStorage(), { lang });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  act(() => {
    store.edit((c) => updateFacility(c, 'sorter', { baseCost: 640 }));
    setup?.(store);
    store.setPage('simulation');
  });
  return store;
}
const text = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/\s+/g, ' ').trim();
const sorterPrice = (s: WorkspaceStore) => s.current!.model.facilities.find((f) => f.id === 'sorter')!.baseCost;

describe('where was the longest wait (P3)', () => {
  it('Korean: one sentence first, with player and cycle, a link to the event log, and the calculation folded', async () => {
    await mount('ko');
    await waitFor(() => expect(text('insight-lead')).toContain('1회차에서 가장 오래 기다린 구간은 분류기 구매 전 26.67초입니다'));
    expect(text('insight-lead')).toContain('이 회차 86.23초 중 30.9%');
    expect(text('insight-context')).toBe('일반 플레이어 · 1회차');
    expect(text('insight-goal')).toContain('너무 길다는 뜻은 아닙니다');
    expect(text('insight-pay-summary')).toContain('구매 4건');
    expect(text('insight-pay-summary')).toContain('회수 가능 4');
    const details = screen.getByTestId('insight-details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).queryByTestId('payback-table')).toBeNull(); // drawn only when opened
    act(() => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(within(details).getByTestId('insight-calc').textContent).toContain('압축기(7.00초)부터 분류기(33.67초)까지');
    const table = within(details).getByTestId('payback-table');
    expect(table.textContent).toContain('분류기의 구매 조건'); // the compressor unlocks the sorter
    expect(table.textContent).toContain('예상 회수 시간');
    // the link highlights the sorter row of the event log
    fireEvent.click(screen.getByTestId('insight-jump'));
    const row = screen.getByTestId('timeline-table').querySelector('tr.flash');
    expect(row?.textContent).toContain('분류기');
  });

  it('shows how far over a max-wait goal the wait is', async () => {
    await mount('ko', (s) =>
      s.edit((c) => ({
        ...c,
        optimizer: { ...c.optimizer, targets: [{ id: 'w', scenarioId: c.players[0]!.id, metric: { kind: 'maxPurchaseWait' }, type: 'atMost', value: 20, required: false, weight: 1, scale: 1 }] },
      })),
    );
    await waitFor(() => expect(text('insight-goal')).toBe('최대 대기 목표 20.00초보다 6.67초 깁니다.'));
  });

  it('price what-if: 640 → 620 runs on a copy and leaves the project at 640', async () => {
    const store = await mount('ko');
    await waitFor(() => expect(screen.getByTestId('whatif-facility')).toHaveProperty('value', 'sorter'));
    expect((screen.getByTestId('whatif-price') as HTMLInputElement).value).toBe('640');
    fireEvent.change(screen.getByTestId('whatif-price'), { target: { value: '620' } });
    fireEvent.click(screen.getByTestId('whatif-run'));
    await waitFor(() => expect(screen.getByTestId('whatif-result')).toBeTruthy());
    expect(text('whatif-lead')).toBe('분류기 첫 구매 가격을 바꾸면(640원 → 620원) 첫 환생이 0.83초 빨라집니다.');
    expect(text('whatif-first')).toContain('86.23초');
    expect(text('whatif-first')).toContain('85.40초');
    expect(text('whatif-wait')).toContain('26.67초');
    expect(text('whatif-wait')).toContain('25.83초');
    expect(text('whatif-order')).toContain('순서 변화 없음');
    expect(text('whatif-original')).toContain('프로젝트의 분류기 가격: 640원');
    expect(sorterPrice(store)).toBe(640);
    // the analysis above still describes the project (640)
    expect(text('insight-lead')).toContain('26.67초');
    // a later change to the project clears the old test instead of showing it as current
    act(() => store.edit((c) => setBase(c, 'baseIncomePerSecond', 12)));
    await waitFor(() => expect(screen.getByTestId('whatif-cleared')).toBeTruthy());
    expect(screen.queryByTestId('whatif-result')).toBeNull();
  });

  it('English: plain wording, the player and the cycle', async () => {
    await mount('en');
    await waitFor(() => expect(text('insight-lead')).toContain('The longest wait in Cycle 1 was 26.67 s, before buying Sorter (30.9% of this cycle’s 86.23 s).'));
    expect(text('insight-context')).toBe('Regular player · Cycle 1');
    expect(screen.getByTestId('whatif-run').textContent).toBe('Check the effect');
  });

  it('a cycle that ended without its rebirth says so, and payback cannot be compared', async () => {
    await mount('ko', (s) => s.edit((c) => setBase(c, 'maxSimulationSeconds', 60)));
    await waitFor(() => expect(text('insight-lead')).toContain('환생 없이 끝난 이 회차 60.00초 중'));
    expect(text('insight-pay-summary')).toContain('다음 환생 없음');
  });
});
