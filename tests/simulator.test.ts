import { describe, expect, it } from 'vitest';
import {
  EXAMPLES,
  simulate,
  type PurchaseEvent,
  type RebirthEvent,
  type SimulationOptions,
  type StrategyConfig,
} from '../src/engine/index.ts';
import { facility, model } from './helpers.ts';

const cheapest: SimulationOptions = { strategy: { type: 'cheapest' }, recordMode: 'detailed' };

function purchases(r: ReturnType<typeof simulate>): PurchaseEvent[] {
  return r.timeline!.filter((e): e is PurchaseEvent => e.type === 'purchase');
}
function rebirths(r: ReturnType<typeof simulate>): RebirthEvent[] {
  return r.timeline!.filter((e): e is RebirthEvent => e.type === 'rebirth');
}

describe('event-driven time jumps (hand-calculated)', () => {
  it('currency 100, income 10, cost 200 → purchase exactly at t = 10', () => {
    const m = model({
      base: { startingCurrency: 100, baseIncomePerSecond: 10 },
      facilities: [facility('a', { baseCost: 200, incomePerLevel: 10 })],
      rebirth: { firstCost: 1000 },
    });
    const r = simulate(m, cheapest);
    const [p] = purchases(r);
    expect(p!.time).toBe(10);
    expect(p!.incomeAfter).toBe(20);
    expect(p!.paybackSeconds).toBe(20); // 200 / (20 − 10)
    // then 0 → 1000 at 20 C/s = 50 s
    expect(rebirths(r)[0]!.time).toBe(60);
    const t = r.summary.totals;
    expect(t.produced).toBe(10 * 10 + 20 * 50);
    expect(t.spentOnFacilities).toBe(200);
    expect(t.lostOnRebirth).toBe(1000);
    expect(t.grantedOnReset).toBe(100);
    expect(t.finalCurrency).toBe(100);
    expect(r.summary.endReason).toBe('goal-reached');
    expect(r.summary.goalReached).toBe(true);
    expect(r.summary.totalSeconds).toBe(60);
  });

  it('only processes events, not ticks', () => {
    const m = model({ base: { maxSimulationSeconds: 1e9 }, rebirth: { firstCost: 1e8 } });
    const r = simulate(m, cheapest);
    // 1 purchase + 1 rebirth regardless of the ~5e6 s simulated
    expect(r.summary.eventCount).toBe(2);
    expect(r.timeline).toHaveLength(3);
  });
});

describe('simultaneous events', () => {
  it('rebirth wins when a purchase and the rebirth become affordable at the same instant', () => {
    const m = model({
      base: { targetRebirths: 2 },
      facilities: [facility('a', { baseCost: 1000 })],
      rebirth: { firstCost: 1000, bonusPerRebirth: 1 },
    });
    const r = simulate(m, cheapest);
    expect(r.summary.purchaseCount).toBe(0);
    expect(rebirths(r).map((e) => e.time)).toEqual([100, 150]);
  });

  it('rebirth happens immediately when already affordable at t = 0', () => {
    const m = model({ base: { startingCurrency: 5000 }, rebirth: { firstCost: 1000 } });
    const r = simulate(m, cheapest);
    expect(r.summary.purchaseCount).toBe(0);
    expect(r.summary.totalSeconds).toBe(0);
    expect(r.summary.endReason).toBe('goal-reached');
  });
});

describe('rebirth reset and permanent bonus', () => {
  it('resets currency and levels, keeps rebirth count and bonus', () => {
    const m = model({
      base: { startingCurrency: 50, targetRebirths: 2 },
      facilities: [facility('a', { baseCost: 100, incomePerLevel: 10 })],
      rebirth: { firstCost: 1000, bonusPerRebirth: 0.5 },
    });
    const r = simulate(m, cheapest);
    const p = purchases(r);
    const rb = rebirths(r);
    expect(p.map((e) => e.time)[0]).toBe(5);
    expect(rb[0]!.time).toBe(55);
    expect(rb[0]!.currencyLost).toBe(1000);
    expect(rb[0]!.currencyAfter).toBe(50);
    expect(rb[0]!.incomeAfter).toBe(15); // levels reset, ×1.5
    expect(p[1]!.time).toBeCloseTo(55 + 50 / 15, 9);
    expect(p[1]!.level).toBe(1); // bought again from level 0
    expect(rb[1]!.time).toBeCloseTo(55 + 50 / 15 + 1000 / 30, 9);
    expect(r.summary.rebirths.map((c) => c.durationSeconds)[0]).toBe(55);
    expect(r.summary.totals.grantedOnReset).toBe(100);
    expect(r.summary.facilities[0]!.purchaseCount).toBe(2);
  });

  it('resetCurrency=false pays the cost; resetFacilities=false keeps levels', () => {
    const m = model({
      base: { targetRebirths: 2 },
      facilities: [facility('a', { baseCost: 100, incomePerLevel: 10 })],
      rebirth: { firstCost: 300, costGrowth: 2, bonusPerRebirth: 0, resetCurrency: false, resetFacilities: false },
    });
    const r = simulate(m, cheapest);
    expect(rebirths(r).map((e) => e.time)).toEqual([25, 55]);
    expect(r.summary.totals.spentOnRebirths).toBe(900);
    expect(r.summary.totals.lostOnRebirth).toBe(0);
    expect(r.summary.facilities[0]!.purchaseCount).toBe(1);
    expect(r.summary.income.final).toBe(20);
  });
});

describe('termination handling', () => {
  it('unreachable goal stops at the time limit', () => {
    const m = model({ base: { maxSimulationSeconds: 1000 }, rebirth: { firstCost: 1e12 } });
    const r = simulate(m, cheapest);
    expect(r.summary.endReason).toBe('time-limit');
    expect(r.summary.goalReached).toBe(false);
    expect(r.summary.totalSeconds).toBe(1000);
    expect(r.summary.totals.produced).toBe(10 * 10 + 20 * 990);
    expect(r.timeline!.at(-1)).toMatchObject({ type: 'end', reason: 'time-limit', time: 1000 });
  });

  it('zero income ends with no-income instead of looping', () => {
    const m = model({ base: { baseIncomePerSecond: 0 } });
    const r = simulate(m, cheapest);
    expect(r.summary.endReason).toBe('no-income');
    expect(r.summary.totalSeconds).toBe(0);
  });

  it('zero income after spending the starting currency on a non-producing facility', () => {
    const m = model({
      base: { startingCurrency: 100, baseIncomePerSecond: 0 },
      facilities: [facility('a', { baseCost: 100, incomePerLevel: 0 })],
    });
    const r = simulate(m, cheapest);
    expect(r.summary.purchaseCount).toBe(1);
    expect(r.summary.endReason).toBe('no-income');
  });

  it('event cap stops runaway runs', () => {
    const m = model({ facilities: [facility('a', { baseCost: 1, maxLevel: 1_000_000, incomePerLevel: 0 })], rebirth: { firstCost: 1e15 } });
    const r = simulate(m, { strategy: { type: 'cheapest' }, maxEvents: 50 });
    expect(r.summary.endReason).toBe('event-limit');
    expect(r.summary.eventCount).toBe(50);
  });

  it('income overflow ends with numeric-overflow', () => {
    const m = model({
      facilities: [facility('a', { baseCost: 1, maxLevel: 3, incomePerLevel: 0, multiplierPerLevel: 1e200 })],
      rebirth: { firstCost: 1e300 },
    });
    const r = simulate(m, cheapest);
    expect(r.summary.endReason).toBe('numeric-overflow');
    expect(r.summary.goalReached).toBe(false);
  });
});

// ---------------------------------------------------------------------------
const allStrategies = (plan: Extract<StrategyConfig, { type: 'ordered' }>['plan']): StrategyConfig[] => [
  { type: 'cheapest' },
  { type: 'efficiency' },
  { type: 'ordered', plan },
  { type: 'random' },
];

describe('reproducibility and record modes', () => {
  for (const ex of EXAMPLES) {
    for (const strategy of allStrategies(ex.orderedPlan)) {
      it(`${ex.id} / ${strategy.type}: same input + seed → identical result`, () => {
        const a = simulate(ex.model, { strategy, seed: 42, recordMode: 'detailed' });
        const b = simulate(ex.model, { strategy, seed: 42, recordMode: 'detailed' });
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      });

      it(`${ex.id} / ${strategy.type}: detailed and summary modes agree`, () => {
        const d = simulate(ex.model, { strategy, seed: 7, recordMode: 'detailed' });
        const s = simulate(ex.model, { strategy, seed: 7, recordMode: 'summary' });
        expect(s.summary).toEqual(d.summary);
        expect(s.timeline).toBeNull();
        expect(s.incomeSeries).toBeNull();
        // the timeline is consistent with the summary
        expect(d.timeline!.filter((e) => e.type === 'purchase')).toHaveLength(d.summary.purchaseCount);
        expect(d.timeline!.filter((e) => e.type === 'rebirth')).toHaveLength(d.summary.rebirthCount);
      });

      it(`${ex.id} / ${strategy.type}: currency is conserved`, () => {
        const r = simulate(ex.model, { strategy, recordMode: 'summary' });
        const t = r.summary.totals;
        expect(t.conservationError).toBeLessThan(1e-9);
        const inflow = t.startingCurrency + t.produced + t.grantedOnReset;
        const outflow = t.spentOnFacilities + t.spentOnRebirths + t.lostOnRebirth + t.finalCurrency;
        expect(outflow).toBeCloseTo(inflow, 6);
      });
    }
  }

  it('the engine does not mutate the input model', () => {
    const ex = EXAMPLES[1]!;
    const before = JSON.stringify(ex.model);
    simulate(ex.model, { strategy: { type: 'efficiency' }, recordMode: 'detailed' });
    expect(JSON.stringify(ex.model)).toBe(before);
  });

  it('the income series matches the timeline', () => {
    const r = simulate(EXAMPLES[0]!.model, cheapest);
    const evts = r.timeline!.filter((e) => e.type !== 'end') as Array<PurchaseEvent | RebirthEvent>;
    expect(r.incomeSeries).toHaveLength(evts.length + 1);
    evts.forEach((e, i) => expect(r.incomeSeries![i + 1]).toEqual({ time: e.time, incomePerSecond: e.incomeAfter }));
  });
});

/**
 * Regression test with values computed independently of the engine (by hand
 * from the spec formulas; cycle 1 also matches an external independent check).
 * All expectations are literal numbers: nothing is derived from engine code or
 * from the example data, so a wrong example configuration fails here.
 *
 * income = (10 + Σ flat) × Π multiplier × (1 + 0.8 × rebirths)
 *   cycle 1: 10 → 24 → 89.6 → 389.12 → 1505.28
 *   times  : 7 → 27 → 46.53125 → 59.637747 → 79.567594 (rebirth)
 */
describe('independent check: scrap-inspired sample (flat income + compounding multipliers)', () => {
  const ex = EXAMPLES.find((e) => e.id === 'scrap-inspired')!;

  it('example data carries the brief values (flat +5/+20/+60/+150, ×1.6/×1.6/×1.6/×1.5)', () => {
    const f = ex.model.facilities;
    expect(f.map((x) => x.baseCost)).toEqual([70, 480, 1750, 5100]);
    expect(f.map((x) => x.incomePerLevel)).toEqual([5, 20, 60, 150]);
    expect(f.map((x) => x.multiplierPerLevel)).toEqual([1.6, 1.6, 1.6, 1.5]);
    expect(f.map((x) => x.maxLevel)).toEqual([1, 1, 1, 1]);
    expect(ex.model.base.baseIncomePerSecond).toBe(10);
    expect(ex.model.rebirth).toMatchObject({ firstCost: 30000, costGrowth: 1, bonusPerRebirth: 0.8 });
  });

  const cycles = [
    { incomes: [24, 89.6, 389.12, 1505.28], times: [7, 27, 46.53125, 59.637747, 79.567594] },
    { incomes: [43.2, 161.28, 700.416, 2709.504], times: [3.888889, 15, 25.850694, 33.132082, 44.204219] },
    { incomes: [62.4, 232.96, 1011.712, 3913.728], times: [2.692308, 10.384615, 17.896635, 22.937595, 30.602921] },
  ];

  for (const type of ['cheapest', 'efficiency', 'ordered'] as const) {
    it(`${type}: income after each purchase and cumulative times match`, () => {
      const strategy = type === 'ordered' ? { type, plan: ex.orderedPlan } : { type };
      const r = simulate(ex.model, { strategy, recordMode: 'detailed' });
      const p = purchases(r);
      const rb = rebirths(r);
      expect(p).toHaveLength(12);
      expect(r.timeline!.find((e) => e.type === 'purchase')!).toMatchObject({ incomeBefore: 10 });
      cycles.forEach((c, k) => {
        const start = k === 0 ? 0 : rb[k - 1]!.time;
        const cp = p.slice(k * 4, k * 4 + 4);
        expect(cp.map((e) => e.facilityId)).toEqual(['compressor', 'sorter', 'furnace', 'final-unit']);
        cp.forEach((e, i) => {
          expect(e.incomeAfter).toBeCloseTo(c.incomes[i]!, 9);
          expect(e.time - start).toBeCloseTo(c.times[i]!, 5);
        });
        expect(rb[k]!.time - start).toBeCloseTo(c.times[4]!, 5);
        expect(r.summary.rebirths[k]!.durationSeconds).toBeCloseTo(c.times[4]!, 5);
      });
      expect(r.summary.totalSeconds).toBeCloseTo(154.374733, 5);
      expect(r.summary.goalReached).toBe(true);
      expect(r.summary.income.peak).toBeCloseTo(3913.728, 9);
    });
  }
});
