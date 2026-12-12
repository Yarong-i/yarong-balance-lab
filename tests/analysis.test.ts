/**
 * P3 play-result analysis, checked against the real engine and against hand calculations.
 *
 * Scrap Factory, regular player, ordered plan, cycle 1. Before the sorter the player earns 24 C/s
 * (10 base + compressor 5, ×1.6), and the compressor is bought at t = 7 s with nothing left over, so
 * the wait before the sorter is price ÷ 24: 640 → 26.6667 s, 620 → 25.8333 s. Everything after the
 * sorter is identical, so the first rebirth moves by the same 20 ÷ 24 = 0.8333 s.
 */
import { describe, expect, it } from 'vitest';
import { type EconomyModel } from '../src/engine/index.ts';
import type { Target } from '../src/optimizer/index.ts';
import { compareTrial, longestWait, paybackRows, spanOf, waitGoal, withFirstPrice } from '../src/workspace/analysis.ts';
import { createProject, type PlayerType } from '../src/workspace/model/project.ts';
import { simulatePlayer } from '../src/workspace/model/problem.ts';

const scrap = createProject('scrap', 'ko', 'x');
const regular = scrap.players[0]!;
const at = (price: number) => withFirstPrice(scrap.model, 'sorter', price);
const goal = (patch: Partial<Target>): Target => ({ id: 'g', scenarioId: regular.id, metric: { kind: 'maxPurchaseWait' }, type: 'atMost', value: 20, required: false, weight: 1, scale: 1, ...patch });

describe('longest wait (P3)', () => {
  it('scrap, sorter 640, cycle 1: the wait before the sorter is 26.6667 s of an 86.2343 s cycle', () => {
    const r = simulatePlayer(at(640), regular);
    const w = longestWait(spanOf(r, 1), [], regular.id)!;
    expect(w.event.type === 'purchase' && w.event.facilityId).toBe('sorter');
    expect(w.seconds).toBeCloseTo(640 / 24, 10);
    expect(w.previous?.type === 'purchase' && w.previous.facilityId).toBe('compressor');
    expect(w.spanSeconds).toBeCloseTo(86.2342603159685, 9);
    expect(w.share).toBeCloseTo(26.666666666666668 / 86.2342603159685, 12);
    expect(w.goal).toBeNull();
    expect(w.over).toBeNull();
  });

  it('reports how far over a max-wait goal it is, and only uses goals of the same player and kind', () => {
    const r = simulatePlayer(at(640), regular);
    const span = spanOf(r, 1);
    expect(longestWait(span, [goal({ value: 20 })], regular.id)!.over).toBeCloseTo(640 / 24 - 20, 10);
    expect(longestWait(span, [goal({ value: 30 })], regular.id)!.over).toBe(0);
    expect(longestWait(span, [goal({ type: 'range', min: 0, max: 25 })], regular.id)!.goal).toBe(25);
    expect(longestWait(span, [goal({ type: 'equal', value: 20, tolerance: 2 })], regular.id)!.goal).toBe(22);
    expect(longestWait(span, [goal({ type: 'atLeast', value: 5 })], regular.id)!.goal).toBeNull();
    expect(longestWait(span, [goal({ scenarioId: 'someone-else' })], regular.id)!.goal).toBeNull();
    expect(longestWait(span, [goal({ metric: { kind: 'maxRebirthWait' } })], regular.id)!.goal).toBeNull();
    expect(waitGoal([goal({ value: 20 }), goal({ value: 15 })], regular.id, 'purchase')).toBe(15);
  });

  it('later cycles are measured from their own start; the whole run is measured against the total time', () => {
    const r = simulatePlayer(at(640), regular);
    const c2 = spanOf(r, 2);
    expect(c2.start).toBeCloseTo(86.2342603159685, 9);
    // every wait starts at the previous event of the span, or at the span start when it is the first one
    for (const c of [1, 2, 3]) {
      const span = spanOf(r, c);
      const w = longestWait(span, [], regular.id)!;
      expect(w.event.time - w.seconds).toBeCloseTo(w.previous ? w.previous.time : span.start, 9);
      expect(w.spanSeconds).toBeCloseTo(r.summary.rebirths[c - 1]!.durationSeconds, 9);
    }
    const all = longestWait(spanOf(r, 0), [], regular.id)!;
    expect(all.spanSeconds).toBe(r.summary.totalSeconds);
    expect(all.seconds).toBe(Math.max(r.summary.waits.maxPurchaseWaitSeconds, r.summary.waits.maxRebirthWaitSeconds));
  });

  it('a cycle without its rebirth is marked incomplete and measured up to where the run stopped', () => {
    const m: EconomyModel = { ...scrap.model, base: { ...scrap.model.base, maxSimulationSeconds: 60 } };
    const r = simulatePlayer(m, regular);
    const span = spanOf(r, 1);
    expect(span.complete).toBe(false);
    expect(span.end).toBe(60);
    expect(longestWait(span, [], regular.id)!.spanSeconds).toBe(60);
  });
});

describe('payback before the next rebirth (P3)', () => {
  it('reuses the engine payback (price ÷ added income) and compares it with the time left in the cycle', () => {
    const r = simulatePlayer(at(640), regular);
    const rows = paybackRows(r, spanOf(r, 1), scrap.model);
    const sorter = rows.find((x) => x.event.facilityId === 'sorter')!;
    expect(sorter.gain).toBeCloseTo(89.6 - 24, 10);
    expect(sorter.payback).toBeCloseTo(640 / (89.6 - 24), 10);
    expect(sorter.payback).toBe(sorter.event.paybackSeconds);
    expect(sorter.left).toBeCloseTo(86.2342603159685 - 33.666666666666667, 9);
    expect(sorter.status).toBe('ok');
    expect(sorter.margin).toBeCloseTo(sorter.left! - sorter.payback!, 12);
    expect(rows.map((x) => x.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
  });

  it('names the facilities a purchase unlocks, and the ones it is a step toward', () => {
    const m = structuredClone(scrap.model);
    m.facilities.find((f) => f.id === 'furnace')!.prerequisites = [{ facilityId: 'sorter', level: 2 }];
    const r = simulatePlayer(at(640), regular);
    const rows = paybackRows(r, spanOf(r, 1), m);
    expect(rows.find((x) => x.event.facilityId === 'compressor')!.unlocks).toEqual([{ facilityId: 'sorter', level: 1 }]);
    const sorter = rows.find((x) => x.event.facilityId === 'sorter')!;
    expect(sorter.unlocks).toEqual([]);
    expect(sorter.toward).toEqual([{ facilityId: 'furnace', level: 2 }]);
    expect(rows.find((x) => x.event.facilityId === 'final-unit')!.unlocks).toEqual([]);
  });

  it('a purchase that adds no income is "no direct income", even when it is required for another facility', () => {
    const m = structuredClone(scrap.model);
    m.facilities.push({ id: 'permit', name: 'permit', baseCost: 50, costGrowth: 1, maxLevel: 1, incomePerLevel: 0, multiplierPerLevel: 1, prerequisites: [], purchasable: true });
    m.facilities.find((f) => f.id === 'sorter')!.prerequisites.push({ facilityId: 'permit', level: 1 });
    const pl: PlayerType = {
      ...regular,
      strategy: {
        type: 'ordered',
        plan: ['compressor', 'permit', 'sorter', 'furnace', 'final-unit'].map((facilityId) => ({ facilityId, level: 1 })),
      },
    };
    const r = simulatePlayer(m, pl);
    const permit = paybackRows(r, spanOf(r, 1), m).find((x) => x.event.facilityId === 'permit')!;
    expect(permit.gain).toBe(0);
    expect(permit.payback).toBeNull();
    expect(permit.status).toBe('no-gain');
    expect(permit.unlocks).toEqual([{ facilityId: 'sorter', level: 1 }]);
  });

  it('without a later rebirth there is nothing to compare with ("open")', () => {
    const m: EconomyModel = { ...scrap.model, base: { ...scrap.model.base, maxSimulationSeconds: 60 } };
    const r = simulatePlayer(m, regular);
    const rows = paybackRows(r, spanOf(r, 1), m);
    expect(rows.length).toBeGreaterThan(0);
    for (const x of rows) {
      expect(x.left).toBeNull();
      expect(x.status).toBe('open');
    }
  });

  it('a purchase whose payback is longer than the time left is "short"', () => {
    // Final assembly at 25,000: bought late in the cycle with little time left to earn it back.
    const m = structuredClone(scrap.model);
    m.facilities.find((f) => f.id === 'final-unit')!.baseCost = 25000;
    const r = simulatePlayer(m, regular);
    const fin = paybackRows(r, spanOf(r, 1), m).find((x) => x.event.facilityId === 'final-unit')!;
    expect(fin.payback! > fin.left!).toBe(true);
    expect(fin.status).toBe('short');
    expect(fin.margin! < 0).toBe(true);
  });
});

describe('price what-if (P3)', () => {
  it('scrap, sorter 640 → 620: wait 26.6667 → 25.8333 s, first rebirth 86.2343 → 85.4009 s (−20 ÷ 24)', () => {
    const base = simulatePlayer(at(640), regular);
    const trial = simulatePlayer(withFirstPrice(at(640), 'sorter', 620), regular);
    const c = compareTrial(base, trial, 'sorter');
    expect(c.before.waitBefore).toBeCloseTo(26.6667, 4);
    expect(c.after.waitBefore).toBeCloseTo(25.8333, 4);
    expect(c.before.firstRebirth).toBeCloseTo(86.2343, 4);
    expect(c.after.firstRebirth).toBeCloseTo(85.4009, 4);
    expect(c.firstRebirthDelta).toBeCloseTo(-20 / 24, 9);
    expect(c.after.buyTime! - c.before.buyTime!).toBeCloseTo(-20 / 24, 9);
    expect(c.orderChanged).toBe(false);
    expect(c.firstDifference).toBeNull();
    expect(c.stopsBuying || c.startsBuying).toBe(false);
  });

  it('runs on a copy: the original model keeps its price', () => {
    const m = at(640);
    const copy = withFirstPrice(m, 'sorter', 620);
    expect(m.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(640);
    expect(copy.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(620);
    expect(copy.facilities.find((f) => f.id === 'sorter')!.prerequisites).not.toBe(m.facilities.find((f) => f.id === 'sorter')!.prerequisites);
  });

  it('reports a changed purchase order, with the first purchase that differs', () => {
    const p = createProject('branching', 'ko', 'x');
    const pl: PlayerType = { ...p.players[0]!, strategy: { type: 'efficiency' } };
    const workshop = p.model.facilities.find((f) => f.id === 'workshop')!;
    const base = simulatePlayer(p.model, pl);
    const trial = simulatePlayer(withFirstPrice(p.model, 'workshop', workshop.baseCost * 2), pl);
    const c = compareTrial(base, trial, 'workshop');
    expect(c.orderChanged).toBe(true);
    expect(c.stopsBuying).toBe(false);
    const i = c.firstDifference!;
    expect(c.before.order.slice(0, i)).toEqual(c.after.order.slice(0, i));
    expect(c.before.order[i]).not.toEqual(c.after.order[i]);
  });

  it('reports when the facility is no longer bought (and the facilities behind it with it)', () => {
    const base = simulatePlayer(at(640), regular);
    const trial = simulatePlayer(withFirstPrice(at(640), 'sorter', 10_000_000), regular);
    const c = compareTrial(base, trial, 'sorter');
    expect(c.stopsBuying).toBe(true);
    expect(c.after.buyTime).toBeNull();
    expect(c.after.order.map((o) => o.facilityId)).toEqual(['compressor']);
    expect(c.orderChanged).toBe(true);
    expect(c.firstDifference).toBe(1);
    // the rebirth is still reached, just later (24 C/s for 30,000 C)
    expect(c.after.firstRebirth).toBeCloseTo(7 + 30000 / 24, 9);
  });
});
