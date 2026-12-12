/**
 * P3.3 player comparison, checked against expectations computed without the engine.
 *
 * Scrap sample, sorter 640, ordered plan, target 3 rebirths. Player A ×1, player B ×2.
 *   A first rebirth 86.23426031597 s, longest wait between purchases 26.6666666667 s (640 ÷ 24).
 *   Each rebirth adds +0.8 to the income bonus and the plan repeats from zero money, so every cycle is the first
 *   one divided by the bonus: cycle 2 = first ÷ 1.8, cycle 3 = first ÷ 2.6.
 *   Doubling income halves every wait: B = A ÷ 2 everywhere (43.117130157985 s, 13.3333333333 s, ...),
 *   so time to the goal is −50 % and the speed to the goal is 2×; the purchase order is identical.
 */
import { describe, expect, it } from 'vitest';
import { simulate, type EconomyModel, type IncomePoint } from '../src/engine/index.ts';
import { withFirstPrice } from '../src/workspace/analysis.ts';
import { withJosa } from '../src/workspace/locale.ts';
import { exportProject, importJson } from '../src/workspace/model/io.ts';
import { createProject, type PlayerType } from '../src/workspace/model/project.ts';
import { effectiveMultiplier, playerSimInput, simulatePlayer } from '../src/workspace/model/problem.ts';
import { cycleGaps, cycleRatioSpread, facilityGaps, factsOf, identicalFacts, orderDiff, ratio, settingsDiff, type PlayerFacts } from '../src/workspace/playerCompare.ts';
import { reduceLine, reduceSteps } from '../src/workspace/ui/chartData.ts';

const scrap = createProject('scrap', 'ko', 'x');
const A: PlayerType = { ...scrap.players[0]!, id: 'a', incomeMultiplier: 1 };
const B: PlayerType = { ...A, id: 'b', incomeMultiplier: 2 };
const m640: EconomyModel = { ...withFirstPrice(scrap.model, 'sorter', 640), base: { ...scrap.model.base, targetRebirths: 3 } };
const facts = (model: EconomyModel, p: PlayerType) => factsOf(simulatePlayer(model, p));
const close = (x: number | null, y: number, digits = 9) => expect(x).toBeCloseTo(y, digits);

const FIRST = 86.23426031597;

describe('scrap sample, sorter 640: ×1 vs ×2 (independent expectations)', () => {
  const a = facts(m640, A);
  const b = facts(m640, B);

  it('player A: first rebirth, longest wait, cycles first, first/1.8, first/2.6', () => {
    expect(a.error).toBe(false);
    expect(a.goalReached).toBe(true);
    close(a.firstRebirth, FIRST);
    close(a.maxPurchaseWait, 26.6666666667);
    expect(a.cycles).toHaveLength(3);
    close(a.cycles[0]!, FIRST);
    close(a.cycles[1]!, FIRST / 1.8);
    close(a.cycles[2]!, FIRST / 2.6);
    close(a.goalTime, FIRST * (1 + 1 / 1.8 + 1 / 2.6));
  });

  it('player B: every time is A ÷ 2', () => {
    close(b.firstRebirth, 43.117130157985);
    close(b.maxPurchaseWait, 13.3333333333);
    b.cycles.forEach((c, i) => close(c, a.cycles[i]! / 2));
  });

  it('goal: −50 % time, 2× speed; first rebirth 43.12 s earlier; same order', () => {
    const g = ratio(a.goalTime, b.goalTime);
    close(g.rate, -0.5);
    close(g.speed, 2);
    expect(g.issue).toBeNull();
    const f = ratio(a.firstRebirth, b.firstRebirth);
    close(f.diff, -43.117130157985);
    expect(orderDiff(a.order, b.order)).toEqual({ kind: 'same', length: a.purchaseCount });
    expect(identicalFacts(a, b)).toBe(false);
  });

  it('per cycle: constant ratio 0.5, differences in seconds differ (absolute ≠ relative)', () => {
    const cg = cycleGaps(a, b);
    expect(cg.map((g) => g.cycle)).toEqual([1, 2, 3]);
    cg.forEach((g) => close(g.ratio, 0.5));
    const sp = cycleRatioSpread(cg)!;
    expect(sp.constant).toBe(true);
    expect(sp.diffsDiffer).toBe(true);
    // the first cycle has the largest gap in seconds, yet the same relative gap as the others
    expect(Math.abs(cg[0]!.diff!)).toBeGreaterThan(Math.abs(cg[2]!.diff!));
  });

  it('first purchases: every facility bought by both, B at half the time; largest gap is the latest one', () => {
    const fg = facilityGaps(a, b, m640.facilities.map((f) => f.id));
    expect(fg.onlyA).toEqual([]);
    expect(fg.onlyB).toEqual([]);
    for (const g of fg.both) if (g.a > 0) close(g.ratio, 0.5);
    const latest = fg.both.reduce((x, y) => (y.a > x.a ? y : x));
    expect(fg.largest?.facilityId).toBe(latest.facilityId);
  });

  it('settings: only the multiplier differs', () => {
    expect(settingsDiff({ multiplier: 1, strategy: A.strategy, seed: 1 }, { multiplier: 2, strategy: B.strategy, seed: 1 })).toEqual({ multiplier: true, strategy: false, seed: false });
  });
});

describe('branching sample: two kinds of difference', () => {
  const br = createProject('branching', 'ko', 'x');
  const [cheap, eff] = br.players as [PlayerType, PlayerType];
  const set = (p: PlayerType) => ({ multiplier: effectiveMultiplier(br.model, p), strategy: p.strategy, seed: p.seed });

  it('same multiplier, different strategy: only the strategy is reported as different, and results differ', () => {
    expect(settingsDiff(set(cheap), set(eff))).toEqual({ multiplier: false, strategy: true, seed: false });
    const a = facts(br.model, cheap);
    const b = facts(br.model, eff);
    expect(identicalFacts(a, b)).toBe(false);
    const o = orderDiff(a.order, b.order);
    expect(o.kind).not.toBe('same');
    // engine values are compared as they are; the ratio follows the formula exactly
    const g = ratio(a.firstRebirth, b.firstRebirth);
    close(g.diff, b.firstRebirth! - a.firstRebirth!);
    close(g.speed, a.firstRebirth! / b.firstRebirth!);
  });

  it('same strategy, different multiplier: only the multiplier differs and ×2 reaches the first rebirth sooner', () => {
    const fast: PlayerType = { ...cheap, id: 'fast', incomeMultiplier: 2 };
    expect(settingsDiff(set(cheap), set(fast))).toEqual({ multiplier: true, strategy: false, seed: false });
    const a = facts(br.model, cheap);
    const b = facts(br.model, fast);
    expect(b.firstRebirth!).toBeLessThan(a.firstRebirth!);
    expect(ratio(a.goalTime, b.goalTime).rate!).toBeLessThan(0);
  });

  it('random buyers: the seed is a difference only when both buy at random', () => {
    const rnd = br.players[3]!;
    expect(settingsDiff(set(rnd), { ...set(rnd), seed: 99 })).toEqual({ multiplier: false, strategy: false, seed: true });
    expect(settingsDiff(set(cheap), { ...set(cheap), seed: 99 }).seed).toBe(false);
  });

  it('different strategy object with the same type (another build order) counts as a strategy difference', () => {
    const plan = br.players[2]!;
    const other: PlayerType = { ...plan, strategy: { type: 'ordered', plan: [] } };
    expect(settingsDiff(set(plan), set(other)).strategy).toBe(true);
  });
});

describe('exceptions: nothing is estimated and 0 never stands in for a missing value', () => {
  it('ratio: missing values and zero times', () => {
    expect(ratio(null, 10)).toEqual({ diff: null, rate: null, speed: null, issue: 'missing' });
    expect(ratio(10, null).issue).toBe('missing');
    expect(ratio(0, 10)).toEqual({ diff: 10, rate: null, speed: null, issue: 'zero' });
    expect(ratio(10, 0)).toEqual({ diff: -10, rate: null, speed: null, issue: 'zero' });
    expect(ratio(0, 0)).toEqual({ diff: 0, rate: null, speed: null, issue: 'zero' });
    const r = ratio(100, 50);
    expect(r.rate).toBeCloseTo(-0.5, 12);
    expect(r.speed).toBeCloseTo(2, 12);
  });

  it('only one reaches the goal (time limit): the other goal time stays null, no ratio', () => {
    const lim = { ...m640, base: { ...m640.base, maxSimulationSeconds: 100 } };
    const a = facts(lim, A);
    const b = facts(lim, B);
    expect(a.endReason).toBe('time-limit');
    expect(a.goalTime).toBeNull();
    close(a.firstRebirth, FIRST); // still happened
    expect(a.rebirthCount).toBe(1);
    expect(b.goalReached).toBe(true);
    expect(ratio(a.goalTime, b.goalTime).issue).toBe('missing');
    // cycles only player B completed have no ratio
    const cg = cycleGaps(a, b);
    expect(cg[1]).toMatchObject({ a: null, diff: null, ratio: null });
  });

  it('neither reaches a rebirth: first rebirth missing for A, cycles compared only where both completed', () => {
    const lim = { ...m640, base: { ...m640.base, maxSimulationSeconds: 40 } };
    const a = facts(lim, A);
    const b = facts(lim, B);
    expect(a.firstRebirth).toBeNull();
    expect(b.firstRebirth).toBeNull();
    expect(a.maxRebirthWait).toBeNull();
    expect(cycleRatioSpread(cycleGaps(a, b))).toBeNull();
  });

  it('no income: no purchases, no waits (null, not 0), nothing in the order', () => {
    const dead = { ...m640, base: { ...m640.base, baseIncomePerSecond: 0 } };
    const a = facts(dead, A);
    expect(a.endReason).toBe('no-income');
    expect(a.error).toBe(false);
    expect(a.maxPurchaseWait).toBeNull();
    expect(a.firstRebirth).toBeNull();
    expect(orderDiff(a.order, facts(dead, B).order)).toEqual({ kind: 'same', length: 0 });
  });

  it('goal reached at 0 s: times are 0, ratios are not computed', () => {
    const blank = createProject('blank', 'ko', 'x');
    const model: EconomyModel = { ...blank.model, base: { ...blank.model.base, startingCurrency: 1000, targetRebirths: 1 } };
    const p = blank.players[0]!;
    const a = facts(model, p);
    const b = facts(model, { ...p, id: 'q', incomeMultiplier: 3 });
    expect(a.goalTime).toBe(0);
    expect(b.goalTime).toBe(0);
    expect(ratio(a.goalTime, b.goalTime)).toMatchObject({ diff: 0, issue: 'zero', rate: null, speed: null });
    expect(identicalFacts(a, b)).toBe(true);
  });

  it('event limit is an error result: marked, not compared', () => {
    const input = playerSimInput(m640, A);
    const r = simulate(input.model, { ...input.options, maxEvents: 3 });
    const f = factsOf(r);
    expect(f.endReason).toBe('event-limit');
    expect(f.error).toBe(true);
  });

  it('a facility bought by only one player is listed apart, never with a 0 time', () => {
    const base: PlayerFacts = facts(m640, A);
    const other: PlayerFacts = { ...base, firstBuy: { ...base.firstBuy, 'final-unit': null } };
    const fg = facilityGaps(base, other, m640.facilities.map((f) => f.id));
    expect(fg.onlyA).toEqual(['final-unit']);
    expect(fg.both.some((g) => g.facilityId === 'final-unit')).toBe(false);
    expect(facilityGaps(other, base, m640.facilities.map((f) => f.id)).onlyB).toEqual(['final-unit']);
  });

  it('identical players: same facts; rebirth counts that differ are not identical', () => {
    const a = facts(m640, A);
    expect(identicalFacts(a, facts(m640, { ...A, id: 'copy', name: 'copy' }))).toBe(true);
    expect(identicalFacts(a, { ...a, rebirthCount: 2 })).toBe(false);
  });

  it('purchase order: first difference (1-based in the UI), prefix, only one bought', () => {
    const x = (facilityId: string) => ({ cycle: 1, facilityId, level: 1 });
    expect(orderDiff([x('a'), x('b'), x('c'), x('d')], [x('a'), x('b'), x('c'), x('e')])).toMatchObject({ kind: 'diff', index: 3 });
    expect(orderDiff([x('a'), x('b')], [x('a')])).toEqual({ kind: 'prefix', index: 1, longer: 'a' });
    expect(orderDiff([], [x('a')])).toEqual({ kind: 'prefix', index: 0, longer: 'b' });
    // the same facility in another cycle is a difference
    expect(orderDiff([x('a')], [{ cycle: 2, facilityId: 'a', level: 1 }]).kind).toBe('diff');
  });

  it('cycle ratio range when the ratios differ', () => {
    const base = facts(m640, A);
    const sp = cycleRatioSpread(cycleGaps(base, { ...base, cycles: [base.cycles[0]! / 2, base.cycles[1]!, base.cycles[2]! * 1.5] }))!;
    expect(sp.constant).toBe(false);
    expect(sp.min).toBeCloseTo(0.5, 12);
    expect(sp.max).toBeCloseTo(1.5, 12);
  });
});

describe('Korean particles after player names', () => {
  it('chooses by the last syllable, digits and letters; bare in English', () => {
    expect(withJosa('일반 플레이어', 'topic', 'ko')).toBe('일반 플레이어는');
    expect(withJosa('수익 2배 패스', 'topic', 'ko')).toBe('수익 2배 패스는');
    expect(withJosa('과금 유저', 'with', 'ko')).toBe('과금 유저와');
    expect(withJosa('빠른 손', 'topic', 'ko')).toBe('빠른 손은');
    expect(withJosa('빠른 손', 'with', 'ko')).toBe('빠른 손과');
    expect(withJosa('Player 1', 'topic', 'ko')).toBe('Player 1은');
    expect(withJosa('Player 2', 'topic', 'ko')).toBe('Player 2는');
    expect(withJosa('★', 'topic', 'ko')).toBe('★은(는)');
    expect(withJosa('Regular', 'topic', 'en')).toBe('Regular');
  });
});

describe('chart data reduction keeps real points only', () => {
  // saw-tooth income: rises, then drops at a rebirth, many times
  const pts: IncomePoint[] = [];
  for (let c = 0; c < 20; c++) for (let i = 0; i < 400; i++) pts.push({ time: c * 400 + i, incomePerSecond: 1 + i + (c === 7 && i === 123 ? 5000 : 0) });

  it('reduceSteps: subset of the originals, first/last, both sides of every drop, spikes kept', () => {
    const out = reduceSteps(pts, 100);
    expect(out.length).toBeLessThan(pts.length / 4);
    expect(out[0]).toBe(pts[0]);
    expect(out[out.length - 1]).toBe(pts[pts.length - 1]);
    const set = new Set(out);
    for (const p of out) expect(pts).toContain(p);
    for (let i = 1; i < pts.length; i++)
      if (pts[i]!.incomePerSecond < pts[i - 1]!.incomePerSecond) {
        expect(set.has(pts[i - 1]!)).toBe(true);
        expect(set.has(pts[i]!)).toBe(true);
      }
    expect(Math.max(...out.map((p) => p.incomePerSecond))).toBe(Math.max(...pts.map((p) => p.incomePerSecond)));
    // order preserved
    for (let i = 1; i < out.length; i++) expect(out[i]!.time).toBeGreaterThan(out[i - 1]!.time);
  });

  it('reduceSteps: small series are returned untouched', () => {
    const small = pts.slice(0, 50);
    expect(reduceSteps(small)).toBe(small);
  });

  it('reduceLine: keeps first, last and the longest wait', () => {
    const steps = Array.from({ length: 2000 }, (_, i) => ({ t: i + (i >= 1500 ? 900 : 0) }));
    const out = reduceLine(steps, 240);
    expect(out.length).toBeLessThanOrEqual(240 + 60);
    expect(out[0]).toBe(steps[0]);
    expect(out[out.length - 1]).toBe(steps[1999]);
    expect(out).toContain(steps[1499]);
    expect(out).toContain(steps[1500]);
  });
});

describe('comparison settings are saved with the project', () => {
  it('view, picked players and baseline survive export → import; unknown values are dropped', () => {
    const p = createProject('players', 'ko', 'x');
    p.ui = { ...p.ui, simView: 'compare', compareIds: ['player-2', 'player-1'], compareBaseId: 'player-2' };
    const back = importJson(exportProject(p), 'ko');
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.project.ui.simView).toBe('compare');
    expect(back.project.ui.compareIds).toEqual(['player-2', 'player-1']);
    expect(back.project.ui.compareBaseId).toBe('player-2');
    const bad = JSON.parse(exportProject(p));
    bad.ui.simView = 'weird';
    bad.ui.compareIds = [1, 2];
    const b2 = importJson(JSON.stringify(bad), 'ko');
    expect(b2.ok && b2.project.ui.simView).toBeUndefined();
    expect(b2.ok && b2.project.ui.compareIds).toBeUndefined();
    // players themselves untouched
    expect(back.project.players).toEqual(p.players);
  });
});
