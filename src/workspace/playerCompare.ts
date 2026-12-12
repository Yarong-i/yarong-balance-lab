/**
 * Player comparison (P3.3): facts read from each player's engine result and their differences from a baseline.
 * Pure functions; nothing is estimated — a time that was not reached stays null and every ratio that would divide
 * by zero is reported as not computable instead of being replaced by 0.
 *
 *   difference = player − baseline
 *   change (%) = (player ÷ baseline − 1) × 100
 *   speed (×)  = baseline ÷ player          (100 s → 50 s: −50 %, 2× the speed to the same goal)
 */
import type { EndReason, SimulationResult, StrategyConfig } from '../engine/index.ts';
import { ERROR_REASONS } from './impact.ts';

export interface OrderItem {
  cycle: number;
  facilityId: string;
  level: number;
}

export interface PlayerFacts {
  /** the run did not finish normally (invalid result, overflow, event limit): its numbers are not compared */
  error: boolean;
  endReason: EndReason;
  goalReached: boolean;
  targetRebirths: number;
  rebirthCount: number;
  firstRebirth: number | null;
  /** time to the rebirth goal; null when not reached */
  goalTime: number | null;
  /** end of the run (goal, time limit, no income …) */
  endTime: number;
  /** durations of completed cycles, by cycle number (1-based) */
  cycles: number[];
  /** null when there was no purchase / no rebirth (not 0) */
  maxPurchaseWait: number | null;
  maxRebirthWait: number | null;
  purchaseCount: number;
  /** first purchase time by facility id; null = never bought */
  firstBuy: Record<string, number | null>;
  order: OrderItem[];
}

export function factsOf(r: SimulationResult): PlayerFacts {
  const s = r.summary;
  const order: OrderItem[] = [];
  for (const e of r.timeline ?? []) if (e.type === 'purchase') order.push({ cycle: e.rebirthCount + 1, facilityId: e.facilityId, level: e.level });
  return {
    error: ERROR_REASONS.includes(s.endReason),
    endReason: s.endReason,
    goalReached: s.goalReached,
    targetRebirths: s.targetRebirths,
    rebirthCount: s.rebirthCount,
    firstRebirth: s.rebirths[0]?.endTime ?? null,
    goalTime: s.goalReached ? s.totalSeconds : null,
    endTime: s.totalSeconds,
    cycles: s.rebirths.map((c) => c.durationSeconds),
    maxPurchaseWait: s.purchaseCount > 0 ? s.waits.maxPurchaseWaitSeconds : null,
    maxRebirthWait: s.rebirthCount > 0 ? s.waits.maxRebirthWaitSeconds : null,
    purchaseCount: s.purchaseCount,
    firstBuy: Object.fromEntries(s.facilities.map((f) => [f.facilityId, f.firstPurchaseTime])),
    order,
  };
}

export interface Ratio {
  /** player − baseline (null when either is missing) */
  diff: number | null;
  /** player ÷ baseline − 1 (fraction; null when not computable) */
  rate: number | null;
  /** baseline ÷ player (null when not computable) */
  speed: number | null;
  /** why rate/speed are missing: a value is missing, or a time is 0 */
  issue: 'missing' | 'zero' | null;
}

export function ratio(base: number | null, other: number | null): Ratio {
  if (base === null || other === null || !Number.isFinite(base) || !Number.isFinite(other)) return { diff: null, rate: null, speed: null, issue: 'missing' };
  const diff = other - base;
  if (base === 0 || other === 0) return { diff, rate: null, speed: null, issue: 'zero' };
  return { diff, rate: other / base - 1, speed: base / other, issue: null };
}

export type OrderDiff =
  | { kind: 'same'; length: number }
  /** first differing purchase (0-based index); a/b are what each bought there */
  | { kind: 'diff'; index: number; a: OrderItem; b: OrderItem }
  /** identical for `index` purchases, then only one player bought more */
  | { kind: 'prefix'; index: number; longer: 'a' | 'b' };

/** Purchase sequences over the whole run, compared item by item (cycle, facility, level). */
export function orderDiff(a: readonly OrderItem[], b: readonly OrderItem[]): OrderDiff {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.cycle !== y.cycle || x.facilityId !== y.facilityId || x.level !== y.level) return { kind: 'diff', index: i, a: x, b: y };
  }
  if (a.length === b.length) return { kind: 'same', length: n };
  return { kind: 'prefix', index: n, longer: a.length > b.length ? 'a' : 'b' };
}

export interface FacilityGap {
  facilityId: string;
  a: number;
  b: number;
  /** b − a */
  diff: number;
  /** b ÷ a (null when a is 0) */
  ratio: number | null;
}

export interface FacilityGaps {
  /** facilities both players bought, in model order */
  both: FacilityGap[];
  onlyA: string[];
  onlyB: string[];
  /** among `both`, the largest |b − a| (first on ties; null when none differ) */
  largest: FacilityGap | null;
}

export function facilityGaps(a: PlayerFacts, b: PlayerFacts, facilityIds: readonly string[]): FacilityGaps {
  const both: FacilityGap[] = [];
  const onlyA: string[] = [];
  const onlyB: string[] = [];
  for (const id of facilityIds) {
    const x = a.firstBuy[id] ?? null;
    const y = b.firstBuy[id] ?? null;
    if (x !== null && y !== null) both.push({ facilityId: id, a: x, b: y, diff: y - x, ratio: x > 0 ? y / x : null });
    else if (x !== null) onlyA.push(id);
    else if (y !== null) onlyB.push(id);
  }
  let largest: FacilityGap | null = null;
  for (const g of both) if (g.diff !== 0 && (largest === null || Math.abs(g.diff) > Math.abs(largest.diff))) largest = g;
  return { both, onlyA, onlyB, largest };
}

export interface CycleGap {
  cycle: number;
  /** duration of the completed cycle, null when that player did not complete it */
  a: number | null;
  b: number | null;
  diff: number | null;
  /** b ÷ a */
  ratio: number | null;
  /** b ÷ a − 1 */
  rate: number | null;
}

export function cycleGaps(a: PlayerFacts, b: PlayerFacts): CycleGap[] {
  const n = Math.max(a.cycles.length, b.cycles.length);
  return Array.from({ length: n }, (_, i) => {
    const x = a.cycles[i] ?? null;
    const y = b.cycles[i] ?? null;
    const r = ratio(x, y);
    return { cycle: i + 1, a: x, b: y, diff: r.diff, ratio: r.rate === null ? null : r.rate + 1, rate: r.rate };
  });
}

/** Ratio of the cycles both completed: constant (one value), or its range; null when there is none. */
export function cycleRatioSpread(gaps: readonly CycleGap[]): { min: number; max: number; constant: boolean; diffsDiffer: boolean } | null {
  const both = gaps.filter((g) => g.ratio !== null);
  if (!both.length) return null;
  const rs = both.map((g) => g.ratio!);
  const min = Math.min(...rs);
  const max = Math.max(...rs);
  const ds = both.map((g) => g.diff!);
  const close = (x: number, y: number) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  return { min, max, constant: close(min, max), diffsDiffer: !close(Math.min(...ds), Math.max(...ds)) };
}

/** Same numbers everywhere (times compared exactly up to float noise). */
export function identicalFacts(a: PlayerFacts, b: PlayerFacts): boolean {
  const same = (x: number | null, y: number | null) => (x === null || y === null ? x === y : Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x)));
  return (
    a.error === b.error &&
    a.endReason === b.endReason &&
    a.rebirthCount === b.rebirthCount &&
    same(a.firstRebirth, b.firstRebirth) &&
    same(a.goalTime, b.goalTime) &&
    same(a.endTime, b.endTime) &&
    a.cycles.length === b.cycles.length &&
    a.cycles.every((c, i) => same(c, b.cycles[i]!)) &&
    same(a.maxPurchaseWait, b.maxPurchaseWait) &&
    same(a.maxRebirthWait, b.maxRebirthWait) &&
    a.purchaseCount === b.purchaseCount &&
    orderDiff(a.order, b.order).kind === 'same'
  );
}

export interface SettingsDiff {
  multiplier: boolean;
  strategy: boolean;
  /** only meaningful when both buy at random */
  seed: boolean;
}

/** Which player settings differ (facts only; never which one "caused" a difference). */
export function settingsDiff(a: { multiplier: number; strategy: StrategyConfig; seed: number }, b: { multiplier: number; strategy: StrategyConfig; seed: number }): SettingsDiff {
  const random = a.strategy.type === 'random' && b.strategy.type === 'random';
  return {
    multiplier: a.multiplier !== b.multiplier,
    strategy: JSON.stringify(a.strategy) !== JSON.stringify(b.strategy),
    seed: random && a.seed !== b.seed,
  };
}
