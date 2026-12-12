// @vitest-environment jsdom
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { addPlayer, removePlayer, setBase, updateFacility, updatePlayer } from '../src/workspace/model/edit.ts';
import type { Lang, PageId } from '../src/workspace/model/project.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

/** "players" sample (regular ×1, pass ×2; same build order), sorter 640, opened on Play results → Compare players. */
async function mount(lang: Lang = 'ko', setup?: (s: WorkspaceStore) => void, page: PageId = 'simulation') {
  const store = new WorkspaceStore(new MemoryStorage(), { lang });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  act(() => {
    store.create('players', 'cmp');
    store.edit((c) => updateFacility(c, 'sorter', { baseCost: 640 }));
    setup?.(store);
    store.setPage(page);
  });
  return store;
}
const openCompare = (label: string) => fireEvent.click(within(screen.getByTestId('sim-view')).getByText(label));
const line = (id: string, pid = 'player-2') => within(screen.getByTestId(`compare-pair-${pid}`)).getByTestId(`compare-line-${id}`).textContent;

describe('play results → compare players (P3.3)', () => {
  it('Korean sentences come from the real results (×2: 43.12 s earlier, −50 %, 2×, same order)', async () => {
    const store = await mount('ko');
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-summary'));
    expect(store.current!.ui.simView).toBe('compare');
    expect(screen.queryByTestId('sim-player')).toBeNull(); // individual player switch hidden
    expect(line('first')).toBe('수익 2배 패스는 일반 플레이어보다 첫 환생에 43.12초 일찍 도달했습니다.');
    expect(line('goal')).toContain('목표 환생 3회까지 걸린 시간은 50% 짧았습니다');
    expect(line('goal')).toContain('목표 도달 속도 2배');
    expect(line('order')).toBe('두 플레이어는 같은 순서로 설비를 구매했습니다.');
    expect(line('cause')).toBe('두 플레이어는 수익 배율(1 → 2)만 다르고 구매 방식은 같습니다.');
    // metrics table: baseline tagged, deltas with formula results
    const first = screen.getByTestId('compare-row-first');
    expect(first.textContent).toContain('86.23');
    expect(first.textContent).toContain('43.12');
    expect(first.textContent).toContain('−43.12초 · −50% · 속도 2배');
    expect(screen.getByTestId('compare-row-purchaseWait').textContent).toContain('26.67');
    expect(screen.getByTestId('compare-row-purchaseWait').textContent).toContain('13.33');
    // gaps
    expect(screen.getByTestId('compare-gap-ratio').textContent).toContain('0.5배로 같습니다');
    expect(screen.getByTestId('compare-gap-cycles').querySelectorAll('tbody tr')).toHaveLength(3);
    expect(screen.queryByTestId('compare-gap-only')).toBeNull();
    // charts present
    expect(screen.getByTestId('compare-income')).toBeTruthy();
    expect(screen.getByTestId('compare-cycles')).toBeTruthy();
    expect(screen.getByTestId('compare-firstbuy')).toBeTruthy();
  });

  it('English sentences', async () => {
    await mount('en');
    openCompare('Compare players');
    await waitFor(() => screen.getByTestId('compare-summary'));
    expect(line('first')).toMatch(/reached the first rebirth 43\.12 s earlier than/);
    expect(line('goal')).toContain('was 50% shorter');
    expect(line('goal')).toContain('2× the speed');
    expect(line('order')).toBe('Both players bought facilities in the same order.');
  });

  it('baseline choice flips the direction (later / longer, 0.5× speed)', async () => {
    const store = await mount('ko');
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-summary'));
    fireEvent.change(screen.getByTestId('compare-base'), { target: { value: 'player-2' } });
    expect(store.current!.ui.compareBaseId).toBe('player-2');
    await waitFor(() => expect(line('first', 'player-1')).toBe('일반 플레이어는 수익 2배 패스보다 첫 환생에 43.12초 늦게 도달했습니다.'));
    expect(line('goal', 'player-1')).toContain('100% 길었습니다');
    expect(line('goal', 'player-1')).toContain('목표 도달 속도 0.5배');
  });

  it('selection: fewer than two picked asks for two; with one player it points to Players', async () => {
    const store = await mount('ko');
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-summary'));
    fireEvent.click(screen.getByTestId('compare-pick-player-2'));
    expect(store.current!.ui.compareIds).toEqual(['player-1']);
    expect(screen.getByTestId('compare-pick-two')).toBeTruthy();
    expect(screen.queryByTestId('compare-summary')).toBeNull();
    fireEvent.click(screen.getByTestId('compare-pick-player-2'));
    await waitFor(() => screen.getByTestId('compare-summary'));
    // delete a player: the comparison falls back to what is left and never shows a removed one
    act(() => store.edit((c) => removePlayer(c, 'player-2')!.content));
    await waitFor(() => screen.getByTestId('compare-need-players'));
    fireEvent.click(screen.getByTestId('compare-go-players'));
    expect(store.current!.ui.page).toBe('players');
  });

  it('a deleted baseline falls back to the first picked player; a new player is picked by default once added', async () => {
    const store = await mount('ko', (s) => s.edit((c) => addPlayer(c, 'ko').content));
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-summary'));
    fireEvent.change(screen.getByTestId('compare-base'), { target: { value: 'player-2' } });
    act(() => store.edit((c) => removePlayer(c, 'player-2')!.content));
    await waitFor(() => expect((screen.getByTestId('compare-base') as HTMLSelectElement).value).toBe('player-1'));
    expect(screen.getByTestId('compare-table').textContent).not.toContain('수익 2배 패스');
  });

  it('both multiplier and strategy differ: no cause is attributed; random buyer gets a single-seed note', async () => {
    await mount('ko', (s) => s.edit((c) => updatePlayer(c, 'player-2', { strategy: { type: 'random' }, seed: 5 })));
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-summary'));
    expect(line('cause')).toContain('수익 배율(1 → 2)과 구매 방식(정해진 순서대로 구매 → 무작위로 구매)이 모두 다릅니다');
    expect(line('cause')).toContain('어느 설정 때문인지는 이 결과만으로 구분할 수 없습니다');
    expect(screen.getByTestId('compare-random-player-2').textContent).toContain('시드 5');
  });

  it('only one reaches the goal: the other is "not reached", never 0 and never estimated', async () => {
    await mount('ko', (s) => s.edit((c) => setBase(c, 'maxSimulationSeconds', 100)));
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-summary'));
    expect(line('goal')).toMatch(/^수익 2배 패스는 목표 환생 3회에 .+ 만에 도달했지만, 일반 플레이어는 도달하지 못했습니다\(시간 초과, 환생 1회\)\.$/);
    const goal = screen.getByTestId('compare-row-goal');
    expect(goal.textContent).toContain('도달 못 함');
    expect(goal.textContent).toContain('비교 불가');
  });

  it('identical players say so', async () => {
    await mount('ko', (s) => s.edit((c) => updatePlayer(c, 'player-2', { incomeMultiplier: 1 })));
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-summary'));
    expect(line('identical')).toBe('두 플레이어의 결과는 모든 지표에서 같습니다.');
    expect(line('cause')).toBe('두 플레이어의 수익 배율과 구매 방식이 같습니다.');
  });

  it('a player with invalid settings is shown as an error, not as numbers', async () => {
    await mount('ko', (s) => s.edit((c) => updatePlayer(c, 'player-2', { incomeMultiplier: -1 })));
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-summary'));
    expect(line('error')).toContain('수익 2배 패스');
    expect(screen.getByTestId('compare-gaps').textContent).toContain('비교할 수 없습니다');
  });

  it('switching views keeps the project, the players and the manual result', async () => {
    const store = await mount('ko');
    const before = JSON.stringify([store.current!.model, store.current!.players]);
    await waitFor(() => screen.getByTestId('metric-first'));
    fireEvent.click(screen.getByTestId('sim-auto'));
    act(() => store.edit((c) => updateFacility(c, 'sorter', { baseCost: 720 })));
    await waitFor(() => expect(screen.getByTestId('sim-state').textContent).toContain('설정이 바뀌었습니다'));
    openCompare('플레이어 비교');
    await waitFor(() => screen.getByTestId('compare-stale'));
    // outdated manual result still compared (sorter 640 numbers)
    expect(screen.getByTestId('compare-row-first').textContent).toContain('86.23');
    // away and back: the manual result is still there
    act(() => store.setPage('players'));
    act(() => store.setPage('simulation'));
    await waitFor(() => expect(screen.getByTestId('compare-row-first').textContent).toContain('86.23'));
    openCompare('개별 결과');
    await waitFor(() => screen.getByTestId('metric-first'));
    expect(screen.getByTestId('metric-first').textContent).toContain('86.23');
    // nothing about the project changed except the edit we made
    const after = JSON.parse(JSON.stringify([store.current!.model, store.current!.players]));
    const b = JSON.parse(before);
    expect(after[1]).toEqual(b[1]);
    expect(after[0].facilities.find((f: { id: string }) => f.id === 'sorter').baseCost).toBe(720);
  });
});
