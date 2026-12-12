/**
 * Price impact (P3.2): every facility's first purchase price changed by the same percentage, one facility at a
 * time, each re-run by the real engine (simulate) on a copy of the model. Pure functions only — the runs
 * themselves happen in a worker (impactRunner.ts). Nothing here estimates a result with a formula.
 */
import { validateModel, type EconomyModel, type EndReason, type SimulationResult } from '../engine/index.ts';
import { compareTrial, withFirstPrice } from './analysis.ts';

export type ImpactDirection = 'down' | 'up';
/** What is compared: the time to the first rebirth (default) or to the rebirth goal. */
export type ImpactMetric = 'firstRebirth' | 'goal';

export interface ImpactSettings {
  direction: ImpactDirection;
  /** % of the current price, e.g. 10 = 10 %. */
  percent: number;
  metric: ImpactMetric;
}

export const DEFAULT_IMPACT: ImpactSettings = { direction: 'down', percent: 10, metric: 'firstRebirth' };
export const QUICK_PERCENTS = [5, 10, 20] as const;
/** Upper bound of a price increase (×11). */
export const MAX_UP_PERCENT = 1000;

/** Why a percentage cannot be used (null = valid). A decrease must stay above 0 %, so it is limited to < 100 %. */
export function percentError(direction: ImpactDirection, percent: number | null): 'not-number' | 'too-small' | 'down-too-big' | 'up-too-big' | null {
  if (percent === null || !Number.isFinite(percent)) return 'not-number';
  if (percent <= 0) return 'too-small';
  if (direction === 'down' && percent >= 100) return 'down-too-big';
  if (direction === 'up' && percent > MAX_UP_PERCENT) return 'up-too-big';
  return null;
}

/**
 * The tested price: price × (100 ∓ percent) / 100, kept unrounded (640 → 576, 70 → 63 exactly).
 * Display rounding never feeds back into this value.
 */
export function trialPrice(price: number, s: Pick<ImpactSettings, 'direction' | 'percent'>): number {
  return (price * (s.direction === 'down' ? 100 - s.percent : 100 + s.percent)) / 100;
}

/** The facilities that are tested: every purchasable one, in model order. */
export function impactFacilities(model: EconomyModel): string[] {
  return model.facilities.filter((f) => f.purchasable).map((f) => f.id);
}

export interface ImpactTrial {
  facilityId: string;
  basePrice: number;
  price: number;
  /** null when the tested price makes the model invalid (it is then not simulated). */
  model: EconomyModel | null;
  /** Validation messages for an invalid tested model. */
  issues: string[];
}

/** One copy of the model per facility, with only that facility's first purchase price changed. */
export function impactTrials(model: EconomyModel, s: ImpactSettings): ImpactTrial[] {
  return impactFacilities(model).map((id) => {
    const basePrice = model.facilities.find((f) => f.id === id)!.baseCost;
    const price = trialPrice(basePrice, s);
    const m = withFirstPrice(model, id, price);
    const issues = Number.isFinite(price) && price > 0 ? validateModel(m).map((i) => `${i.path} [${i.code}] ${i.message}`) : ['price must be a finite number > 0'];
    return { facilityId: id, basePrice, price, model: issues.length ? null : m, issues };
  });
}

/** Results that make a run unusable as a comparison. A time limit or no income is a result ("not reached"), not an error. */
export const ERROR_REASONS: readonly EndReason[] = ['invalid-config', 'numeric-overflow', 'event-limit'];

export function metricOf(r: SimulationResult, metric: ImpactMetric): number | null {
  if (metric === 'goal') return r.summary.goalReached ? r.summary.totalSeconds : null;
  return r.summary.rebirths[0]?.endTime ?? null;
}

export type ImpactKind =
  /** both reached; the time changed */
  | 'changed'
  /** both reached; the time is the same */
  | 'same'
  /** not bought with either price: the price never mattered */
  | 'never-bought'
  /** reached before the change, not after */
  | 'lost'
  /** not reached before the change, reached after */
  | 'gained'
  /** reached with neither price */
  | 'neither'
  /** the run with the tested price failed (invalid result, overflow, event limit) */
  | 'error'
  /** the tested price is not a valid price */
  | 'invalid';

export interface ImpactRow {
  facilityId: string;
  basePrice: number;
  price: number;
  /** compared time before / after (s), null when not reached */
  before: number | null;
  after: number | null;
  /** after − before (negative = sooner); null unless both reached */
  delta: number | null;
  /** delta ÷ before */
  rate: number | null;
  kind: ImpactKind;
  stopsBuying: boolean;
  startsBuying: boolean;
  orderChanged: boolean;
  /** end reason of the tested run when it is an error */
  errorReason: EndReason | null;
  issues: string[];
}

/** Two times are "the same" when they differ by floating-point noise only. */
function sameTime(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));
}

export function impactRow(base: SimulationResult, trial: ImpactTrial, result: SimulationResult | null, metric: ImpactMetric): ImpactRow {
  const before = metricOf(base, metric);
  const row: ImpactRow = {
    facilityId: trial.facilityId,
    basePrice: trial.basePrice,
    price: trial.price,
    before,
    after: null,
    delta: null,
    rate: null,
    kind: 'invalid',
    stopsBuying: false,
    startsBuying: false,
    orderChanged: false,
    errorReason: null,
    issues: trial.issues,
  };
  if (!trial.model) return row;
  if (!result || ERROR_REASONS.includes(result.summary.endReason)) return { ...row, kind: 'error', errorReason: result?.summary.endReason ?? null };
  const cmp = compareTrial(base, result, trial.facilityId);
  const after = metricOf(result, metric);
  const flags = { after, stopsBuying: cmp.stopsBuying, startsBuying: cmp.startsBuying, orderChanged: cmp.orderChanged };
  // "never bought" only when the result is also unchanged: a price can still matter without a purchase (the
  // efficiency strategy weighs it when planning the purchases it unlocks), and that real change is reported (P5.1)
  const neverBought = cmp.before.buyTime === null && cmp.after.buyTime === null;
  if (before !== null && after !== null) {
    const same = sameTime(before, after);
    const delta = same ? 0 : after - before;
    if (same && neverBought) return { ...row, ...flags, kind: 'never-bought' };
    return { ...row, ...flags, delta, rate: before > 0 ? delta / before : null, kind: same ? 'same' : 'changed' };
  }
  if (neverBought && before === null && after === null) return { ...row, ...flags, kind: 'never-bought' };
  return { ...row, ...flags, kind: before !== null ? 'lost' : after !== null ? 'gained' : 'neither' };
}

export interface ImpactReport {
  /** changed / same, by the size of the change (largest first; ties keep model order) */
  ranked: ImpactRow[];
  /** everything without a comparable time difference, in model order */
  other: ImpactRow[];
}

export function rankImpact(rows: ImpactRow[]): ImpactReport {
  const ranked = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.kind === 'changed' || r.kind === 'same')
    .sort((a, b) => Math.abs(b.r.delta!) - Math.abs(a.r.delta!) || a.i - b.i)
    .map(({ r }) => r);
  return { ranked, other: rows.filter((r) => r.kind !== 'changed' && r.kind !== 'same') };
}
