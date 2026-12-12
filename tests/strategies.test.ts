import { describe, expect, it } from 'vitest';
import { branchingExample, simulate, type PurchaseEvent, type SimulationResult } from '../src/engine/index.ts';
import { facility, model } from './helpers.ts';

const order = (r: SimulationResult): string[] =>
  r.timeline!.filter((e): e is PurchaseEvent => e.type === 'purchase').map((e) => `${e.facilityId}${e.level}`);

describe('A. cheapest-first', () => {
  it('buys the cheapest available facility first', () => {
    const m = model({
      facilities: [facility('a', { baseCost: 100 }), facility('b', { baseCost: 50 }), facility('c', { baseCost: 75 })],
      rebirth: { firstCost: 10_000 },
    });
    const r = simulate(m, { strategy: { type: 'cheapest' }, recordMode: 'detailed' });
    expect(order(r)).toEqual(['b1', 'c1', 'a1']);
  });

  it('breaks cost ties by model order', () => {
    const m = model({
      facilities: [facility('x', { baseCost: 60 }), facility('y', { baseCost: 60 })],
      rebirth: { firstCost: 10_000 },
    });
    const r = simulate(m, { strategy: { type: 'cheapest' }, recordMode: 'detailed' });
    expect(order(r)).toEqual(['x1', 'y1']);
  });

  it('buys even when the purchase delays the rebirth', () => {
    const m = model({ facilities: [facility('weak', { baseCost: 900, incomePerLevel: 1 })], rebirth: { firstCost: 1000 } });
    const r = simulate(m, { strategy: { type: 'cheapest' } });
    expect(r.summary.purchaseCount).toBe(1);
    expect(r.summary.totalSeconds).toBeCloseTo(90 + 1000 / 11, 9);
  });
});

describe('B. efficiency', () => {
  it('skips a purchase that does not pay back before the rebirth', () => {
    const m = model({ facilities: [facility('weak', { baseCost: 900, incomePerLevel: 1 })], rebirth: { firstCost: 1000 } });
    const r = simulate(m, { strategy: { type: 'efficiency' } });
    expect(r.summary.purchaseCount).toBe(0);
    expect(r.summary.totalSeconds).toBe(100);
  });

  it('buys a purchase that shortens the time to the goal', () => {
    // save: 1000/10 = 100 s; buy: 10 + 1000/20 = 60 s
    const m = model({ facilities: [facility('good', { baseCost: 100, incomePerLevel: 10 })], rebirth: { firstCost: 1000 } });
    const r = simulate(m, { strategy: { type: 'efficiency' } });
    expect(r.summary.purchaseCount).toBe(1);
    expect(r.summary.totalSeconds).toBe(60);
  });

  it('prefers the better return among affordable options', () => {
    const m = model({
      facilities: [
        facility('cheap-weak', { baseCost: 50, incomePerLevel: 1 }),
        facility('pricey-strong', { baseCost: 200, incomePerLevel: 40 }),
      ],
      rebirth: { firstCost: 5000 },
    });
    const r = simulate(m, { strategy: { type: 'efficiency' }, recordMode: 'detailed' });
    expect(order(r)[0]).toBe('pricey-strong1');
  });

  it('values a worthless gate facility for what it unlocks', () => {
    const m = model({
      facilities: [
        facility('gate', { baseCost: 10, incomePerLevel: 0 }),
        facility('boss', { baseCost: 100, incomePerLevel: 1000, prerequisites: [{ facilityId: 'gate', level: 1 }] }),
      ],
      rebirth: { firstCost: 100_000 },
    });
    const r = simulate(m, { strategy: { type: 'efficiency' }, recordMode: 'detailed' });
    expect(order(r)).toEqual(['gate1', 'boss1']);
  });

  it('is not assumed optimal: a designer plan can beat it on the branching sample', () => {
    const b = simulate(branchingExample.model, { strategy: { type: 'efficiency' } });
    const c = simulate(branchingExample.model, { strategy: { type: 'ordered', plan: branchingExample.orderedPlan } });
    expect(b.summary.goalReached && c.summary.goalReached).toBe(true);
    expect(c.summary.totalSeconds).toBeLessThan(b.summary.totalSeconds);
  });
});

describe('C. ordered plan', () => {
  const m = model({
    facilities: [
      facility('a', { baseCost: 10, maxLevel: 5, costGrowth: 1.5 }),
      facility('b', { baseCost: 20 }),
      facility('c', { baseCost: 5 }),
    ],
    rebirth: { firstCost: 5000 },
  });

  it('follows the given order and levels, then saves', () => {
    const r = simulate(m, {
      strategy: { type: 'ordered', plan: [{ facilityId: 'b', level: 1 }, { facilityId: 'a', level: 3 }] },
      recordMode: 'detailed',
    });
    expect(order(r)).toEqual(['b1', 'a1', 'a2', 'a3']);
    expect(r.summary.facilities.find((f) => f.facilityId === 'c')!.purchaseCount).toBe(0);
    expect(r.summary.goalReached).toBe(true);
  });

  it('an empty plan just saves for the rebirth', () => {
    const r = simulate(m, { strategy: { type: 'ordered', plan: [] } });
    expect(r.summary.purchaseCount).toBe(0);
    expect(r.summary.totalSeconds).toBe(500);
  });

  it('a step blocked by prerequisites does not skip ahead and is reported', () => {
    const gated = model({
      facilities: [facility('a'), facility('b', { prerequisites: [{ facilityId: 'a', level: 1 }] }), facility('c', { baseCost: 5 })],
    });
    const r = simulate(gated, {
      strategy: { type: 'ordered', plan: [{ facilityId: 'b', level: 1 }, { facilityId: 'c', level: 1 }] },
    });
    expect(r.summary.purchaseCount).toBe(0);
    expect(r.summary.warnings).toEqual(['plan-blocked:b']);
  });
});

describe('D. random (seeded)', () => {
  it('same seed reproduces, different seeds can diverge', () => {
    const run = (seed: number) =>
      simulate(branchingExample.model, { strategy: { type: 'random' }, seed, recordMode: 'detailed' });
    expect(order(run(3))).toEqual(order(run(3)));
    const distinct = new Set([1, 2, 3, 4, 5].map((s) => run(s).summary.totalSeconds));
    expect(distinct.size).toBeGreaterThan(1);
  });
});

describe('strategies produce different outcomes on the branching sample', () => {
  it('A, B and C reach the goal with different total times', () => {
    const times = [
      { type: 'cheapest' as const },
      { type: 'efficiency' as const },
      { type: 'ordered' as const, plan: branchingExample.orderedPlan },
    ].map((strategy) => simulate(branchingExample.model, { strategy }).summary);
    expect(times.every((s) => s.goalReached)).toBe(true);
    expect(new Set(times.map((s) => s.totalSeconds.toFixed(3))).size).toBe(3);
  });
});
