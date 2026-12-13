// @vitest-environment jsdom
/**
 * P5.1 release audit: regression tests for the display and calculation issues found in the review.
 * Each case reproduces a situation that used to show the user a wrong conclusion.
 */
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { simulate, type EconomyModel, type SimulationOptions } from '../src/engine/index.ts';
import { runOptimization, type OptimizationProblem } from '../src/optimizer/index.ts';
import { otherWaitGoal, type Span } from '../src/workspace/analysis.ts';
import { impactRow, impactTrials } from '../src/workspace/impact.ts';
import { DICTS, fill } from '../src/workspace/i18n.ts';
import { num, pct, signed, signedDelta } from '../src/workspace/format.ts';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { WorkspaceProvider } from '../src/workspace/context.tsx';
import { addPlayer, defaultVariable, updatePlayer } from '../src/workspace/model/edit.ts';
import type { StoredRun } from '../src/workspace/model/project.ts';
import { outsideVariable } from '../src/workspace/pages/optimizer/OptimizerPage.tsx';
import { ResultPanel } from '../src/workspace/pages/optimizer/ResultPanel.tsx';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function ready(lang: 'ko' | 'en' = 'ko') {
  const store = new WorkspaceStore(new MemoryStorage(), { lang });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  return store;
}
const text = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/\s+/g, ' ').trim();

describe('price impact', () => {
  it('a facility never bought is "no effect" only when the time is really unchanged (fuzzed models)', () => {
    let seed = 1;
    const R = () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed / 2147483648);
    let neverBought = 0;
    let changedWithoutPurchase = 0;
    for (let it = 0; it < 4000; it++) {
      const n = 3 + Math.floor(R() * 2);
      const facilities = Array.from({ length: n }, (_, i) => ({
        id: `f${i}`,
        name: `f${i}`,
        baseCost: Math.round(5 + R() * 400),
        costGrowth: 1 + R(),
        maxLevel: 1 + Math.floor(R() * 5),
        incomePerLevel: Math.round(R() * 20),
        multiplierPerLevel: R() < 0.3 ? 1.5 : 1,
        prerequisites: i > 0 && R() < 0.5 ? [{ facilityId: `f${Math.floor(R() * i)}`, level: 1 + Math.floor(R() * 2) }] : [],
        purchasable: true,
      }));
      const model = {
        schemaVersion: 1,
        id: 'm',
        name: 'm',
        description: '',
        base: { startingCurrency: 0, baseIncomePerSecond: 1 + R() * 5, incomeMultiplier: 1, maxSimulationSeconds: 5000, targetRebirths: 2 },
        facilities,
        rebirth: { firstCost: Math.round(100 + R() * 2000), costGrowth: 2, bonusPerRebirth: 0.5, resetCurrency: true, resetFacilities: true },
      } as EconomyModel;
      const opts: SimulationOptions = { strategy: { type: (['efficiency', 'cheapest', 'random'] as const)[it % 3]! }, seed: 7, recordMode: 'detailed' };
      let base;
      try {
        base = simulate(model, opts);
      } catch {
        continue;
      }
      for (const direction of ['down', 'up'] as const) {
        const s = { direction, percent: 20, metric: 'firstRebirth' as const };
        for (const tr of impactTrials(model, s)) {
          if (!tr.model) continue;
          const r = simulate(tr.model, opts);
          const row = impactRow(base, tr, r, s.metric);
          const a = base.summary.rebirths[0]?.endTime ?? null;
          const b = r.summary.rebirths[0]?.endTime ?? null;
          if (row.kind === 'never-bought') {
            neverBought++;
            expect(a === null ? b : Math.abs(b! - a)).toBe(a === null ? null : 0); // really the same result
          }
          const boughtNeither = !r.timeline!.some((e) => e.type === 'purchase' && e.facilityId === tr.facilityId) && !base.timeline!.some((e) => e.type === 'purchase' && e.facilityId === tr.facilityId);
          if (boughtNeither && row.kind === 'changed') changedWithoutPurchase++;
        }
      }
    }
    expect(neverBought).toBeGreaterThan(0);
    expect(changedWithoutPurchase).toBeGreaterThan(0); // the case that used to be hidden as "no effect"
  });

  it('headline does not say "nothing changed" when a lower price makes the rebirth reachable', async () => {
    const store = await ready('ko');
    act(() => {
      store.edit((c) => ({
        ...c,
        model: {
          ...c.model,
          base: { ...c.model.base, startingCurrency: 0, baseIncomePerSecond: 1, incomeMultiplier: 1, maxSimulationSeconds: 95, targetRebirths: 1 },
          facilities: [{ id: 'a', name: '노점', baseCost: 50, costGrowth: 2, maxLevel: 1, incomePerLevel: 2, multiplierPerLevel: 1, prerequisites: [], purchasable: true }],
          rebirth: { firstCost: 150, costGrowth: 2, bonusPerRebirth: 0, resetCurrency: true, resetFacilities: true },
        },
        players: [{ ...c.players[0]!, strategy: { type: 'cheapest' }, incomeMultiplier: 1 }],
      }));
      store.setPage('simulation');
    });
    await screen.findByTestId('impact');
    fireEvent.change(screen.getByTestId('impact-percent'), { target: { value: '20' } });
    fireEvent.click(screen.getByTestId('impact-run'));
    await screen.findByTestId('impact-result');
    expect(text('impact-lead')).toBe('가격을 20% 낮춰 첫 환생 시간이 달라진 설비는 없지만, 첫 환생 도달 여부가 바뀌거나 계산을 마치지 못한 설비가 있습니다. 아래 목록을 확인하세요.');
    expect(text('impact-lead')).not.toContain('달라지지 않았습니다');
  });
});

describe('longest wait: both kinds of max-wait goal are checked', () => {
  const span = {
    cycle: 1,
    start: 0,
    end: 50,
    complete: true,
    events: [
      { type: 'purchase', seq: 0, time: 30, facilityId: 'a', level: 1, cost: 1, waitSeconds: 30, currencyAfter: 0, incomeBefore: 1, incomeAfter: 2, paybackSeconds: 1, rebirthCount: 0 },
      { type: 'rebirth', seq: 1, time: 50, rebirthIndex: 1, cost: 1, currencyBefore: 0, currencyLost: 0, currencyAfter: 0, waitSeconds: 20, incomeBefore: 1, incomeAfter: 1, cycleSeconds: 50 },
    ],
  } as unknown as Span;
  const targets = [
    { id: 'x', scenarioId: 'p', metric: { kind: 'maxPurchaseWait' }, type: 'atMost', value: 40, required: true, weight: 1, scale: 1 },
    { id: 'y', scenarioId: 'p', metric: { kind: 'maxRebirthWait' }, type: 'atMost', value: 10, required: true, weight: 1, scale: 1 },
  ] as never;
  it('a purchase wait is longest, but the rebirth wait goal is exceeded and reported', () => {
    expect(otherWaitGoal(span, targets, 'p', 'purchase')).toEqual({ kind: 'rebirth', seconds: 20, goal: 10, over: 10 });
    expect(otherWaitGoal(span, [], 'p', 'purchase')).toBeNull();
  });
});

describe('auto-balancing: the "original" is always the real setting', () => {
  it('default ranges contain the current value (0.5 income, 2.5 price, 0.9 multiplier)', () => {
    const model = {
      schemaVersion: 1,
      id: 'm',
      name: 'm',
      description: '',
      base: { startingCurrency: 0, baseIncomePerSecond: 0.5, incomeMultiplier: 1, maxSimulationSeconds: 100, targetRebirths: 1 },
      facilities: [{ id: 'a', name: 'a', baseCost: 2.5, costGrowth: 1.2, maxLevel: 3, incomePerLevel: 1, multiplierPerLevel: 0.9, prerequisites: [], purchasable: true }],
      rebirth: { firstCost: 100, costGrowth: 2, bonusPerRebirth: 0.5, resetCurrency: true, resetFacilities: true },
    } as EconomyModel;
    for (const target of [{ kind: 'baseIncome' as const }, { kind: 'facility' as const, facilityId: 'a', field: 'baseCost' as const }, { kind: 'facility' as const, facilityId: 'a', field: 'multiplierPerLevel' as const }]) {
      const v = defaultVariable(model, target, 'v');
      expect(outsideVariable({ model, optimizer: { variables: [v] } as never })).toBeNull();
    }
  });

  it('a variable whose current value lies outside its range blocks the run with the reason', async () => {
    const store = await ready('ko');
    act(() => {
      store.edit((c) => ({ ...c, optimizer: { ...c.optimizer, variables: c.optimizer.variables.map((v) => ({ ...v, min: 500, max: 900 })) } }));
      store.setPage('optimizer');
    });
    await screen.findByTestId('opt-start');
    expect((screen.getByTestId('opt-start') as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain('지금 값(480)이 바꿀 범위(500~900) 밖이거나 간격에 맞지 않습니다');
  });

  it('without must-meet goals the verdict says so (every candidate may miss every goal)', () => {
    const model = {
      schemaVersion: 1,
      id: 'm',
      name: 'm',
      description: '',
      base: { startingCurrency: 0, baseIncomePerSecond: 1, incomeMultiplier: 1, maxSimulationSeconds: 1, targetRebirths: 1 },
      facilities: [],
      rebirth: { firstCost: 1000, costGrowth: 1, bonusPerRebirth: 0, resetCurrency: true, resetFacilities: true },
    } as EconomyModel;
    const problem = {
      baseModel: model,
      variables: [{ id: 'v', target: { kind: 'baseIncome' }, enabled: true, min: 1, max: 5, step: 1, integer: false }],
      scenarios: [{ id: 's', name: 's', strategy: { type: 'cheapest' } }],
      targets: [{ id: 't', scenarioId: 's', metric: { kind: 'goalTime' }, type: 'atMost', value: 10, required: false, weight: 1, scale: 1 }],
    } as OptimizationProblem;
    const result = runOptimization(problem, { algorithm: 'exhaustive', seed: 1 });
    const run = { startedAt: 0, finishedAt: 1, snapshot: { model, players: [{ id: 's', name: 's', strategy: { type: 'cheapest' }, incomeMultiplier: 1, seed: 1 }], variables: problem.variables, targets: problem.targets }, problem, settings: {}, result } as unknown as StoredRun;
    render(
      <WorkspaceProvider store={new WorkspaceStore(new MemoryStorage(), { lang: 'ko' })}>
        <ResultPanel run={run} />
      </WorkspaceProvider>,
    );
    expect(text('outcome-no-required')).toContain('필수 목표가 없습니다');
    // P5.2: the tag itself is neutral (no "best setting" verdict without a must-meet goal)
    expect(result.outcome).toBe('optimal-in-space');
    expect(text('outcome')).toBe('모든 조합 중 목표에 가장 가까운 설정');
    expect(screen.getByTestId('outcome').className).toContain('gray');
  });
});

describe('player comparison with an outdated manual result', () => {
  it('a player added after the run is "not calculated yet"; settings are described as computed', async () => {
    const store = await ready('ko');
    act(() => {
      store.create('players', 'x');
      store.setPage('simulation');
    });
    await waitFor(() => screen.getByTestId('metric-first'));
    fireEvent.click(screen.getByTestId('sim-auto')); // manual: keeps this result
    act(() => {
      store.edit((c) => updatePlayer(c, 'player-2', { incomeMultiplier: 3 }));
      store.edit((c) => addPlayer(c, 'ko').content);
      store.setUi({ simView: 'compare' });
    });
    await waitFor(() => screen.getByTestId('compare-stale'));
    expect(screen.getByTestId('compare-pair-player-2').querySelector('[data-testid=compare-line-cause]')!.textContent).toBe('두 플레이어는 수익 배율(1 → 2)만 다르고 구매 방식은 같습니다.'); // ×2 as computed, not ×3
    const added = store.current!.players[2]!;
    expect(screen.getByTestId(`compare-pair-${added.id}`).textContent).toContain('아직 계산 안 함');
  });
});

describe('formatting never shows a sign or "first" wrongly', () => {
  it('values that round to zero carry no sign', () => {
    expect(pct(-1e-6)).toBe('0%');
    expect(pct(1e-6)).toBe('0%');
    expect(pct(-0.5)).toBe('−50%');
    expect(num(-0.004)).toBe('0');
    expect(signed(-0.001)).toBe('0');
    expect(signedDelta(-0.001, 's', true)).toBe('0.00s');
  });
  it('Korean "1번째" reads "첫 번째"; other ordinals unchanged; English untouched', () => {
    expect(fill(DICTS.ko['compare.order.diff'], { n: 1 })).toBe('두 플레이어의 구매 순서는 첫 번째 구매부터 달라졌습니다.');
    expect(fill(DICTS.ko['compare.order.diff'], { n: 4 })).toBe('두 플레이어의 구매 순서는 4번째 구매부터 달라졌습니다.');
    expect(fill(DICTS.ko['compare.order.diff'], { n: 11 })).toBe('두 플레이어의 구매 순서는 11번째 구매부터 달라졌습니다.');
    expect(fill(DICTS.ko['compare.order.diff'], { n: 21 })).toBe('두 플레이어의 구매 순서는 21번째 구매부터 달라졌습니다.');
    expect(fill(DICTS.en['compare.order.diff'], { n: 1 })).toBe('The purchase order diverged at purchase #1.');
  });
});

describe('price impact by goal rebirth → details (P5.2)', () => {
  it('"Details" compares the same goal-rebirth time the impact table compared', async () => {
    const store = await ready('ko');
    act(() => {
      store.edit((c) => ({ ...c, model: { ...c.model, base: { ...c.model.base, targetRebirths: 3 } } }));
      store.setPage('simulation');
    });
    await screen.findByTestId('impact');
    fireEvent.change(screen.getByTestId('impact-metric'), { target: { value: 'goal' } });
    fireEvent.click(screen.getByTestId('impact-run'));
    await screen.findByTestId('impact-result');
    fireEvent.click(screen.getByTestId('impact-detail-sorter'));
    await screen.findByTestId('whatif-result');

    // independent: the engine directly, the price 10 % lower, time to the 3rd rebirth
    const p = store.current!;
    const pl = p.players[0]!;
    const sim = (m: EconomyModel) => simulate(m, { strategy: pl.strategy, seed: pl.seed, recordMode: 'summary' } as SimulationOptions);
    const lower = structuredClone(p.model);
    lower.facilities.find((f) => f.id === 'sorter')!.baseCost = 432;
    const a = sim(p.model).summary;
    const b = sim(lower).summary;
    expect(a.goalReached && b.goalReached).toBe(true);
    const d = (a.totalSeconds - b.totalSeconds).toFixed(2);
    expect(text('whatif-lead')).toBe(`분류기 첫 구매 가격을 바꾸면(480원 → 432원) 3번째 환생이 ${d}초 빨라집니다.`);
    expect(text('whatif-goal')).toContain('3번째 환생까지');
    expect(text('whatif-goal')).toContain(`${a.totalSeconds.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}초`);
    // the first-rebirth row is still there, below
    expect(screen.getByTestId('whatif-first')).toBeTruthy();
  });

  it('with the first-rebirth metric the details stay on the first rebirth', async () => {
    const store = await ready('ko');
    act(() => store.setPage('simulation'));
    await screen.findByTestId('impact');
    fireEvent.click(screen.getByTestId('impact-run'));
    await screen.findByTestId('impact-result');
    fireEvent.click(screen.getByTestId('impact-detail-sorter'));
    await screen.findByTestId('whatif-result');
    expect(screen.queryByTestId('whatif-goal')).toBeNull();
    expect(text('whatif-lead')).toBe('분류기 첫 구매 가격을 바꾸면(480원 → 432원) 첫 환생이 2.00초 빨라집니다.');
  });
});

/**
 * Known floating-point limits (investigated in P5.2, intentionally NOT changed: the fix would change calculation rules).
 * These tests pin the current behaviour so a future fix is noticed and docs/RELEASE_AUDIT.md (L-5, L-6) is updated.
 */
describe('floating-point limits (L-5 documented and unchanged; L-6 fixed in P5.3)', () => {
  it('L-5: an event that lands exactly on a typed time limit can count as past it (0.1 + 0.2 > 0.3)', () => {
    const m = {
      schemaVersion: 1,
      id: 'm',
      name: 'm',
      description: '',
      base: { startingCurrency: 0, baseIncomePerSecond: 1, incomeMultiplier: 1, maxSimulationSeconds: 0.3, targetRebirths: 1 },
      facilities: [{ id: 'a', name: 'a', baseCost: 0.1, costGrowth: 1, maxLevel: 1, incomePerLevel: 0, multiplierPerLevel: 1, prerequisites: [], purchasable: true }],
      rebirth: { firstCost: 0.2, costGrowth: 1, bonusPerRebirth: 0, resetCurrency: true, resetFacilities: true },
    } as unknown as EconomyModel;
    const opts = { strategy: { type: 'cheapest' }, seed: 1, recordMode: 'summary' } as SimulationOptions;
    expect(simulate(m, opts).summary.endReason).toBe('time-limit');
    m.base.maxSimulationSeconds = 0.1 + 0.2; // one unit in the last place more
    expect(simulate(m, opts).summary.endReason).toBe('goal-reached');
  });

  it('L-5 range: a limit equal to a time the engine reported never flips (sample models, every player, 1–10 rebirths)', async () => {
    const { createProject } = await import('../src/workspace/model/project.ts');
    const { playerSimInput } = await import('../src/workspace/model/problem.ts');
    let n = 0;
    for (const tpl of ['scrap', 'branching', 'players'] as const) {
      const p = createProject(tpl, 'ko', undefined, 0);
      for (const pl of p.players)
        for (const k of [1, 2, 3, 5, 10]) {
          const model = structuredClone(p.model);
          model.base.targetRebirths = k;
          const inp = playerSimInput(model, pl, 'summary');
          const free = simulate(inp.model, inp.options);
          if (!free.summary.goalReached) continue;
          inp.model.base.maxSimulationSeconds = free.summary.totalSeconds;
          expect(simulate(inp.model, inp.options).summary.endReason).toBe('goal-reached');
          n++;
        }
    }
    expect(n).toBeGreaterThan(20);
  });

  it('L-6 (fixed in P5.3): conflict check and candidate evaluation use one tolerance, so they never disagree', async () => {
    const { createProject } = await import('../src/workspace/model/project.ts');
    const { detectConflicts, targetDistance, acceptedInterval } = await import('../src/optimizer/index.ts');
    const base = createProject('scrap', 'ko', undefined, 0);
    const v = 79.5675936493;
    const problem = (gap: number) =>
      ({
        baseModel: base.model,
        variables: [{ id: 'v', target: { kind: 'facility', facilityId: 'sorter', field: 'baseCost' }, enabled: true, min: 240, max: 960, step: 10, integer: true }],
        scenarios: [{ id: 'player-1', name: 'p', strategy: base.players[0]!.strategy, incomeMultiplier: 1, seed: 1 }],
        targets: [
          { id: 'lo', scenarioId: 'player-1', metric: { kind: 'rebirthCumulativeTime', rebirth: 1 }, type: 'atMost', value: v, required: true, weight: 1, scale: 1 },
          { id: 'hi', scenarioId: 'player-1', metric: { kind: 'rebirthCumulativeTime', rebirth: 1 }, type: 'atLeast', value: v + gap, required: true, weight: 1, scale: 1 },
        ],
      }) as OptimizationProblem;
    // reproduction of the P5.2 case: bounds 2e-8 s apart used to be "conflicting" while the best candidate met both
    const near = runOptimization(problem(2e-8), { algorithm: 'exhaustive', seed: 1 });
    expect(detectConflicts(problem(2e-8))).toEqual([]);
    expect(near.best!.evaluation.requiredSatisfied).toBe(true);
    expect(near.outcome).toBe('optimal-in-space');
    // the two tolerances together leave room (≈1.6e-7 s here), but no grid price lands in it: "no candidate in range", still consistent
    const gapOnly = runOptimization(problem(1e-7), { algorithm: 'exhaustive', seed: 1 });
    expect(detectConflicts(problem(1e-7))).toEqual([]);
    expect(gapOnly.best!.evaluation.requiredSatisfied).toBe(false);
    expect(gapOnly.outcome).toBe('infeasible-in-space');
    // beyond both tolerances: a real conflict, and no candidate meets both
    const far = runOptimization(problem(1e-6), { algorithm: 'exhaustive', seed: 1 });
    expect(far.outcome).toBe('infeasible-targets');
    expect(far.best!.evaluation.requiredSatisfied).toBe(false);
    // property: whenever the conflict check says "conflict", no value is accepted by both targets
    for (const gap of [0, 1e-12, 1e-9, 5e-8, 1.5e-7, 1.6e-7, 2e-7, 1e-3]) {
      const p = problem(gap);
      const [a, b] = p.targets.map((t) => acceptedInterval(t));
      const lo = Math.max(a![0], b![0]);
      const hi = Math.min(a![1], b![1]);
      const conflict = detectConflicts(p).length > 0;
      expect(conflict).toBe(lo > hi);
      if (!conflict) for (const x of [(lo + hi) / 2, lo + (hi - lo) * 0.25, lo + (hi - lo) * 0.75]) expect(p.targets.every((t) => targetDistance(t, x) === 0)).toBe(true);
    }
  });

  it('L-6 regression: ordinary goals keep their verdicts (equal bounds, clear conflicts, normal ranges)', async () => {
    const { detectConflicts } = await import('../src/optimizer/index.ts');
    const t = (id: string, type: 'atMost' | 'atLeast', value: number) => ({ id, scenarioId: 's', metric: { kind: 'goalTime' }, type, value, required: true, weight: 1, scale: 1 });
    const p = (...targets: ReturnType<typeof t>[]) => ({ targets }) as unknown as OptimizationProblem;
    expect(detectConflicts(p(t('a', 'atMost', 50), t('b', 'atLeast', 50)))).toEqual([]);
    expect(detectConflicts(p(t('a', 'atMost', 50), t('b', 'atLeast', 50.001))).map((c) => c.code)).toEqual(['empty-interval']);
    expect(detectConflicts(p(t('a', 'atMost', 40), t('b', 'atLeast', 60))).map((c) => c.code)).toEqual(['empty-interval']);
    expect(detectConflicts(p(t('a', 'atMost', 60), t('b', 'atLeast', 40)))).toEqual([]);
    expect(detectConflicts(p(t('a', 'atMost', -1))).map((c) => c.code)).toEqual(['metric-bound']);
    expect(detectConflicts(p(t('a', 'atMost', -1e-12)))).toEqual([]); // −0 within rounding is still reachable by 0
  });
});
