/**
 * Play-result analysis (P3): the longest wait, whether purchases could earn back their price before the
 * next rebirth, and a one-price what-if. Pure functions over engine results — nothing here re-implements
 * the simulation; numbers come straight from the timeline (waitSeconds, paybackSeconds, times).
 */
import { cloneModel, type EconomyModel, type PurchaseEvent, type RebirthEvent, type SimulationResult } from '../engine/index.ts';
import type { Target } from '../optimizer/index.ts';

export type CycleEvent = PurchaseEvent | RebirthEvent;

/** 1-based rebirth cycle an event belongs to (a rebirth closes its cycle). */
export function cycleOf(e: CycleEvent): number {
  return e.type === 'purchase' ? e.rebirthCount + 1 : e.rebirthIndex;
}

/** Purchase and rebirth events grouped by cycle, and the start time of every cycle. */
export function cyclesOf(r: SimulationResult) {
  const events = (r.timeline ?? []).filter((e): e is CycleEvent => e.type !== 'end');
  const byCycle = new Map<number, CycleEvent[]>();
  for (const e of events) {
    const c = cycleOf(e);
    const list = byCycle.get(c);
    if (list) list.push(e);
    else byCycle.set(c, [e]);
  }
  const starts = new Map<number, number>([[1, 0]]);
  for (const c of r.summary.rebirths) starts.set(c.index + 1, c.endTime);
  return { events, byCycle, starts };
}

/** The part of a run being analysed: one cycle, or the whole run (cycle 0). */
export interface Span {
  cycle: number;
  start: number;
  /** The rebirth that closes the cycle; for the whole run, the end of the run. */
  end: number;
  /** false when the cycle (or run) stopped before its rebirth (goal) was reached. */
  complete: boolean;
  events: CycleEvent[];
}

export function spanOf(r: SimulationResult, cycle: number): Span {
  const { events, byCycle, starts } = cyclesOf(r);
  if (cycle === 0) return { cycle, start: 0, end: r.summary.totalSeconds, complete: r.summary.goalReached, events };
  const list = byCycle.get(cycle) ?? [];
  const rebirth = list.find((e): e is RebirthEvent => e.type === 'rebirth');
  return { cycle, start: starts.get(cycle) ?? 0, end: rebirth ? rebirth.time : r.summary.totalSeconds, complete: rebirth !== undefined, events: list };
}

export interface LongestWait {
  /** The purchase or rebirth that ended the wait. */
  event: CycleEvent;
  /** The event the wait started from; null = start of the span (cycle start or t = 0). */
  previous: CycleEvent | null;
  seconds: number;
  /** seconds ÷ span length (null when the span has no length). */
  share: number | null;
  spanSeconds: number;
  /** Upper bound from the player's max-wait goal, if one is set. */
  goal: number | null;
  /** seconds − goal when over the goal, else 0; null without a goal. */
  over: number | null;
}

/**
 * The longest gap from one event to the next purchase or rebirth inside the span (first one on ties).
 * Only waits that end in a purchase or rebirth count; time left over when a run stops is not a wait.
 */
export function longestWait(span: Span, targets: readonly Target[], playerId: string): LongestWait | null {
  let best = -1;
  for (let i = 0; i < span.events.length; i++) if (best < 0 || span.events[i]!.waitSeconds > span.events[best]!.waitSeconds) best = i;
  if (best < 0) return null;
  const event = span.events[best]!;
  // In a single cycle the first event's wait starts at the cycle start (the rebirth before it belongs to the previous cycle).
  const previous = best > 0 ? span.events[best - 1]! : null;
  const spanSeconds = span.end - span.start;
  const goal = waitGoal(targets, playerId, event.type);
  return {
    event,
    previous,
    seconds: event.waitSeconds,
    share: spanSeconds > 0 ? event.waitSeconds / spanSeconds : null,
    spanSeconds,
    goal,
    over: goal === null ? null : Math.max(0, event.waitSeconds - goal),
  };
}

/**
 * The other kind of wait (the one that was not the longest) checked against its own goal, so a rebirth-wait goal is
 * still reported when a purchase wait happened to be longer (P5.1). null without such a goal or such a wait.
 */
export function otherWaitGoal(span: Span, targets: readonly Target[], playerId: string, longest: CycleEvent['type']): { kind: CycleEvent['type']; seconds: number; goal: number; over: number } | null {
  const kind: CycleEvent['type'] = longest === 'purchase' ? 'rebirth' : 'purchase';
  const goal = waitGoal(targets, playerId, kind);
  if (goal === null) return null;
  let seconds = -1;
  for (const e of span.events) if (e.type === kind && e.waitSeconds > seconds) seconds = e.waitSeconds;
  return seconds < 0 ? null : { kind, seconds, goal, over: Math.max(0, seconds - goal) };
}

/**
 * The player's max-wait goal for this kind of wait, from the auto-balancing goals ("Longest wait between
 * purchases" / "Longest wait before a rebirth"). Uses the upper bound: ≤ value, range max, or = value ± tolerance.
 * null when no such goal is set (a long wait is then reported without judging it).
 */
export function waitGoal(targets: readonly Target[], playerId: string, kind: CycleEvent['type']): number | null {
  const metric = kind === 'purchase' ? 'maxPurchaseWait' : 'maxRebirthWait';
  let bound: number | null = null;
  for (const g of targets) {
    if (g.scenarioId !== playerId || g.metric.kind !== metric) continue;
    const upper = g.type === 'atMost' ? g.value : g.type === 'range' ? g.max : g.type === 'equal' && g.value !== undefined ? g.value + (g.tolerance ?? 0) : undefined;
    if (upper !== undefined && Number.isFinite(upper)) bound = bound === null ? upper : Math.min(bound, upper);
  }
  return bound;
}

export type PaybackStatus =
  /** estimated payback ≤ time left until the next rebirth */
  | 'ok'
  /** the next rebirth came before the estimated payback */
  | 'short'
  /** the purchase added no income (payback undefined) */
  | 'no-gain'
  /** no later rebirth was observed, so there is nothing to compare with */
  | 'open';

export interface PaybackRow {
  event: PurchaseEvent;
  /** C/s added by the purchase (incomeAfter − incomeBefore). */
  gain: number;
  /** Engine estimate: cost ÷ gain, assuming the added income stays as it is right after the purchase. */
  payback: number | null;
  /** s from the purchase to the rebirth that ends its cycle (null when that rebirth never happened). */
  left: number | null;
  /** left − payback (≥ 0: time to spare, < 0: short). */
  margin: number | null;
  status: PaybackStatus;
  /** Facilities whose requirement this exact purchase satisfies ("needs this facility at Lv n"). */
  unlocks: Array<{ facilityId: string; level: number }>;
  /** Facilities that need a higher level of this facility. */
  toward: Array<{ facilityId: string; level: number }>;
}

/** Each purchase in the span compared with the time left until its cycle's rebirth. */
export function paybackRows(r: SimulationResult, span: Span, model: EconomyModel): PaybackRow[] {
  const rebirthAt = new Map<number, number>();
  for (const c of r.summary.rebirths) rebirthAt.set(c.index, c.endTime);
  const rows: PaybackRow[] = [];
  for (const e of span.events) {
    if (e.type !== 'purchase') continue;
    const end = rebirthAt.get(e.rebirthCount + 1);
    const left = end === undefined ? null : end - e.time;
    const payback = e.paybackSeconds;
    const status: PaybackStatus = payback === null ? 'no-gain' : left === null ? 'open' : payback <= left + 1e-9 ? 'ok' : 'short';
    const unlocks: PaybackRow['unlocks'] = [];
    const toward: PaybackRow['toward'] = [];
    for (const f of model.facilities)
      for (const q of f.prerequisites) {
        if (q.facilityId !== e.facilityId) continue;
        if (q.level === e.level) unlocks.push({ facilityId: f.id, level: q.level });
        else if (q.level > e.level) toward.push({ facilityId: f.id, level: q.level });
      }
    rows.push({
      event: e,
      gain: e.incomeAfter - e.incomeBefore,
      payback,
      left,
      margin: payback !== null && left !== null ? left - payback : null,
      status,
      unlocks,
      toward,
    });
  }
  return rows;
}

/** A copy of the model with one facility's first purchase price changed; the original is untouched. */
export function withFirstPrice(model: EconomyModel, facilityId: string, price: number): EconomyModel {
  const m = cloneModel(model);
  const f = m.facilities.find((x) => x.id === facilityId);
  if (f) f.baseCost = price;
  return m;
}

export interface TrialSide {
  /** s to the first rebirth (null: never reached). */
  firstRebirth: number | null;
  /** s of the facility's first purchase (null: never bought). */
  buyTime: number | null;
  /** waitSeconds of that first purchase. */
  waitBefore: number | null;
  /** Purchases in cycle 1 as facility ids with levels, in order. */
  order: Array<{ facilityId: string; level: number }>;
}

export function trialSide(r: SimulationResult, facilityId: string): TrialSide {
  const purchases = (r.timeline ?? []).filter((e): e is PurchaseEvent => e.type === 'purchase');
  const firstBuy = purchases.find((e) => e.facilityId === facilityId);
  return {
    firstRebirth: r.summary.rebirths[0]?.endTime ?? null,
    buyTime: firstBuy?.time ?? null,
    waitBefore: firstBuy?.waitSeconds ?? null,
    order: purchases.filter((e) => e.rebirthCount === 0).map((e) => ({ facilityId: e.facilityId, level: e.level })),
  };
}

export interface TrialComparison {
  before: TrialSide;
  after: TrialSide;
  /** after − before for the first rebirth (null unless both reached it). */
  firstRebirthDelta: number | null;
  orderChanged: boolean;
  /** 0-based position of the first cycle-1 purchase that differs (null when the order is the same). */
  firstDifference: number | null;
  /** bought before the change, never after */
  stopsBuying: boolean;
  /** never bought before the change, bought after */
  startsBuying: boolean;
}

export function compareTrial(base: SimulationResult, trial: SimulationResult, facilityId: string): TrialComparison {
  const before = trialSide(base, facilityId);
  const after = trialSide(trial, facilityId);
  const same = (i: number) => before.order[i]?.facilityId === after.order[i]?.facilityId && before.order[i]?.level === after.order[i]?.level;
  let firstDifference: number | null = null;
  for (let i = 0; i < Math.max(before.order.length, after.order.length); i++)
    if (!same(i)) {
      firstDifference = i;
      break;
    }
  return {
    before,
    after,
    firstRebirthDelta: before.firstRebirth !== null && after.firstRebirth !== null ? after.firstRebirth - before.firstRebirth : null,
    orderChanged: firstDifference !== null,
    firstDifference,
    stopsBuying: before.buyTime !== null && after.buyTime === null,
    startsBuying: before.buyTime === null && after.buyTime !== null,
  };
}
