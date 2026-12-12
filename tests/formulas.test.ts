import { describe, expect, it } from 'vitest';
import {
  compileModel,
  facilityCost,
  facilityMultiplier,
  incomePerSecond,
  isAvailable,
  prerequisitesMet,
  rebirthCost,
  rebirthMultiplier,
  timeToAfford,
} from '../src/engine/index.ts';
import { facility, model } from './helpers.ts';

describe('base income', () => {
  it('with no facilities equals baseIncome × playerMultiplier', () => {
    const m = model({ base: { baseIncomePerSecond: 7, incomeMultiplier: 1.5 }, facilities: [facility('a')] });
    expect(incomePerSecond(m, [0], 0)).toBe(10.5);
  });

  it('adds flat production per level before multipliers', () => {
    const m = model({
      base: { baseIncomePerSecond: 10, incomeMultiplier: 2 },
      facilities: [facility('a', { incomePerLevel: 5, maxLevel: 10 }), facility('b', { incomePerLevel: 3, maxLevel: 10 })],
    });
    // (10 + 5×2 + 3×4) × 2 = 64
    expect(incomePerSecond(m, [2, 4], 0)).toBe(64);
  });
});

describe('purchase cost', () => {
  it('cost(level) = baseCost × growth^currentLevel', () => {
    const f = { baseCost: 70, costGrowth: 1.6 };
    expect(facilityCost(f, 0)).toBe(70);
    expect(facilityCost(f, 1)).toBeCloseTo(112, 10);
    expect(facilityCost(f, 3)).toBeCloseTo(70 * 1.6 ** 3, 10);
  });

  it('rebirth cost = firstCost × growth^completed', () => {
    const r = model({ rebirth: { firstCost: 1000, costGrowth: 2 } }).rebirth;
    expect([0, 1, 2].map((n) => rebirthCost(r, n))).toEqual([1000, 2000, 4000]);
  });

  it('timeToAfford follows (cost − currency) / income', () => {
    expect(timeToAfford(100, 200, 10)).toBe(10);
    expect(timeToAfford(250, 200, 10)).toBe(0);
    expect(timeToAfford(0, 200, 0)).toBe(Infinity);
  });
});

describe('compound multipliers', () => {
  it('multiplier compounds per level and across facilities', () => {
    expect(facilityMultiplier({ multiplierPerLevel: 1.1 }, 3)).toBeCloseTo(1.331, 12);
    const m = model({
      base: { baseIncomePerSecond: 100 },
      facilities: [
        facility('x', { incomePerLevel: 0, multiplierPerLevel: 1.1, maxLevel: 10 }),
        facility('y', { incomePerLevel: 0, multiplierPerLevel: 2, maxLevel: 10 }),
      ],
    });
    // 100 × 1.1^3 × 2^2
    expect(incomePerSecond(m, [3, 2], 0)).toBeCloseTo(100 * 1.331 * 4, 9);
  });

  it('rebirth multiplier is additive: 1 + n × bonus', () => {
    const r = model({ rebirth: { bonusPerRebirth: 0.8 } }).rebirth;
    expect(rebirthMultiplier(r, 0)).toBe(1);
    expect(rebirthMultiplier(r, 3)).toBeCloseTo(3.4, 12);
    const m = model({ base: { baseIncomePerSecond: 10 }, rebirth: { bonusPerRebirth: 0.8 } });
    expect(incomePerSecond(m, [0], 2)).toBeCloseTo(26, 12);
  });
});

describe('prerequisites', () => {
  const m = model({
    facilities: [
      facility('a', { maxLevel: 5 }),
      facility('b', { prerequisites: [{ facilityId: 'a', level: 2 }] }),
      facility('c', { prerequisites: [{ facilityId: 'a', level: 1 }, { facilityId: 'b', level: 1 }] }),
      facility('d', { purchasable: false }),
    ],
  });
  const cm = compileModel(m);

  it('locks until the required level is reached', () => {
    expect(prerequisitesMet(cm, [1, 0, 0, 0], 1)).toBe(false);
    expect(prerequisitesMet(cm, [2, 0, 0, 0], 1)).toBe(true);
  });

  it('requires every prerequisite', () => {
    expect(isAvailable(cm, [5, 0, 0, 0], 2)).toBe(false);
    expect(isAvailable(cm, [5, 1, 0, 0], 2)).toBe(true);
  });

  it('respects maxLevel and the purchasable flag', () => {
    expect(isAvailable(cm, [5, 0, 0, 0], 0)).toBe(false);
    expect(isAvailable(cm, [0, 0, 0, 0], 3)).toBe(false);
  });
});

describe('flat income and multipliers applied together (literal values)', () => {
  const m = model({
    base: { baseIncomePerSecond: 10 },
    facilities: [
      facility('a', { incomePerLevel: 5, multiplierPerLevel: 1.6 }),
      facility('b', { incomePerLevel: 20, multiplierPerLevel: 1.6 }),
      facility('c', { incomePerLevel: 60, multiplierPerLevel: 1.6 }),
      facility('d', { incomePerLevel: 150, multiplierPerLevel: 1.5 }),
    ],
    rebirth: { bonusPerRebirth: 0.8 },
  });
  it('10 → 24 → 89.6 → 389.12 → 1505.28', () => {
    const steps = [[0, 0, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0], [1, 1, 1, 0], [1, 1, 1, 1]];
    const expected = [10, 24, 89.6, 389.12, 1505.28];
    steps.forEach((lv, i) => expect(incomePerSecond(m, lv, 0)).toBeCloseTo(expected[i]!, 9));
  });
  it('with 2 rebirths (×2.6): 1505.28 × 2.6 = 3913.728', () => {
    expect(incomePerSecond(m, [1, 1, 1, 1], 2)).toBeCloseTo(3913.728, 9);
  });
});
