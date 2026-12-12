/**
 * Yarong Balance Lab — economy model & simulation types.
 *
 * Units (used everywhere in the engine):
 *   - C   : one unit of the single in-game currency ("재화").
 *   - s   : simulated seconds (game time, not wall-clock time).
 *   - C/s : currency produced per second.
 *   - ×   : dimensionless multiplier / growth factor.
 *
 * The model (designer input) is plain JSON-serializable data and is never
 * mutated by the engine. Simulation results are separate objects that only
 * reference the model by id.
 */

export const MODEL_SCHEMA_VERSION = 1;

/** "Facility `facilityId` must be at least `level` before this one can be bought." */
export interface PrerequisiteDef {
  facilityId: string;
  /** Required level (integer, ≥ 1). */
  level: number;
}

export interface FacilityDef {
  /** Unique, non-empty identifier. */
  id: string;
  /** Display name. */
  name: string;
  /** C. Price of the first level (level 0 → 1). Must be > 0. */
  baseCost: number;
  /** ×. Price growth per owned level: cost(level) = baseCost × costGrowth^level. Must be ≥ 1. */
  costGrowth: number;
  /** Highest reachable level (integer, ≥ 1). */
  maxLevel: number;
  /** C/s. Flat production added per owned level (≥ 0). */
  incomePerLevel: number;
  /** ×. Income multiplier per owned level, compounded: total = multiplierPerLevel^level. 1 = no effect. Must be > 0. */
  multiplierPerLevel: number;
  /** All must be satisfied before ANY level of this facility can be bought. */
  prerequisites: PrerequisiteDef[];
  /** false = never buyable (e.g. disabled content). */
  purchasable: boolean;
}

export interface BaseSettings {
  /** C. Currency at t = 0 and the amount granted after a currency-resetting rebirth. ≥ 0. */
  startingCurrency: number;
  /** C/s. Production with no facilities. ≥ 0. */
  baseIncomePerSecond: number;
  /** ×. Player income multiplier (e.g. a global buff). > 0. */
  incomeMultiplier: number;
  /** s. Simulation horizon. > 0. */
  maxSimulationSeconds: number;
  /** Goal: number of rebirths to complete (integer, ≥ 1). */
  targetRebirths: number;
}

export interface RebirthSettings {
  /** C. Currency required for the first rebirth. > 0. */
  firstCost: number;
  /** ×. Requirement growth per completed rebirth: cost(n) = firstCost × costGrowth^n. ≥ 1. */
  costGrowth: number;
  /** ×. Additive income bonus per rebirth: rebirthMultiplier = 1 + rebirthCount × bonusPerRebirth. ≥ 0. */
  bonusPerRebirth: number;
  /** true: all held currency is forfeited and replaced by startingCurrency. false: the rebirth cost is paid, the rest is kept. */
  resetCurrency: boolean;
  /** true: every facility level returns to 0 on rebirth. */
  resetFacilities: boolean;
}

export interface EconomyModel {
  schemaVersion: typeof MODEL_SCHEMA_VERSION;
  id: string;
  name: string;
  description: string;
  base: BaseSettings;
  facilities: FacilityDef[];
  rebirth: RebirthSettings;
}

// ---------------------------------------------------------------------------
// Player strategies (simulation options, not part of the economy model)
// ---------------------------------------------------------------------------

/** Buy `facilityId` until it reaches `level`. */
export interface PlanStep {
  facilityId: string;
  level: number;
}

export type StrategyConfig =
  | { type: 'cheapest' }
  | { type: 'efficiency' }
  | { type: 'ordered'; plan: PlanStep[] }
  | { type: 'random' };

export type StrategyType = StrategyConfig['type'];

export type RecordMode = 'detailed' | 'summary';

export interface SimulationOptions {
  strategy: StrategyConfig;
  /** uint32 seed for the engine PRNG (only the 'random' strategy consumes it in P0). Default 1. */
  seed?: number;
  /** 'summary' skips timeline / income series for speed. Default 'summary'. */
  recordMode?: RecordMode;
  /** Safety cap on processed purchase + rebirth events. Default 1,000,000. */
  maxEvents?: number;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface ValidationIssue {
  /** JSON-path-like location, e.g. "facilities[2].costGrowth". */
  path: string;
  /** Stable machine-readable code (UI may translate it). */
  code: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export type EndReason =
  /** targetRebirths completed. */
  | 'goal-reached'
  /** maxSimulationSeconds reached before the goal. */
  | 'time-limit'
  /** Income is 0 and nothing the strategy wants is affordable: time cannot advance meaningfully. */
  | 'no-income'
  /** maxEvents processed (runaway loop guard). */
  | 'event-limit'
  /** A currency / income / cost value became non-finite. */
  | 'numeric-overflow'
  /** Model or options failed validation; nothing was simulated. */
  | 'invalid-config';

export interface PurchaseEvent {
  type: 'purchase';
  seq: number;
  /** s. */
  time: number;
  facilityId: string;
  /** Level after the purchase. */
  level: number;
  /** C. */
  cost: number;
  /** s since the previous event (or t = 0). */
  waitSeconds: number;
  currencyAfter: number;
  incomeBefore: number;
  incomeAfter: number;
  /** s. cost ÷ (incomeAfter − incomeBefore); null when the purchase adds no income. */
  paybackSeconds: number | null;
  rebirthCount: number;
}

export interface RebirthEvent {
  type: 'rebirth';
  seq: number;
  time: number;
  /** Rebirth count after this rebirth (1-based). */
  rebirthIndex: number;
  /** C. Requirement that was met. */
  cost: number;
  currencyBefore: number;
  /** C forfeited by a currency reset (0 when resetCurrency is false). */
  currencyLost: number;
  currencyAfter: number;
  waitSeconds: number;
  incomeBefore: number;
  incomeAfter: number;
  /** s from the previous rebirth (or t = 0) to this one. */
  cycleSeconds: number;
}

export interface EndEvent {
  type: 'end';
  seq: number;
  time: number;
  reason: EndReason;
}

export type TimelineEvent = PurchaseEvent | RebirthEvent | EndEvent;

export interface IncomePoint {
  time: number;
  incomePerSecond: number;
}

export interface FacilityStats {
  facilityId: string;
  /** Total levels bought over the whole run (across rebirths). */
  purchaseCount: number;
  firstPurchaseTime: number | null;
  totalSpent: number;
  /** Payback (s) of the very first purchase. */
  firstPaybackSeconds: number | null;
  /** Mean payback (s) over purchases that increased income. */
  averagePaybackSeconds: number | null;
}

export interface RebirthCycle {
  /** 1-based rebirth number. */
  index: number;
  startTime: number;
  endTime: number;
  durationSeconds: number;
  purchaseCount: number;
  cost: number;
  currencyLost: number;
}

export interface CurrencyTotals {
  startingCurrency: number;
  /** C produced by income over time. */
  produced: number;
  spentOnFacilities: number;
  /** C paid for rebirths when resetCurrency is false. */
  spentOnRebirths: number;
  /** C forfeited by currency-resetting rebirths. */
  lostOnRebirth: number;
  /** C re-granted (startingCurrency) after each currency-resetting rebirth. */
  grantedOnReset: number;
  finalCurrency: number;
  /**
   * |(start + produced + granted) − (spentFacilities + spentRebirths + lost + final)|
   * divided by max(1, start + produced + granted). Should be ~1e-15.
   */
  conservationError: number;
}

export interface SimulationSummary {
  goalReached: boolean;
  endReason: EndReason;
  totalSeconds: number;
  rebirthCount: number;
  targetRebirths: number;
  rebirths: RebirthCycle[];
  facilities: FacilityStats[];
  totals: CurrencyTotals;
  waits: {
    maxPurchaseWaitSeconds: number;
    maxRebirthWaitSeconds: number;
    /** Mean waitSeconds over all purchase + rebirth events (0 if none). */
    averageWaitSeconds: number;
  };
  income: { initial: number; final: number; peak: number };
  purchaseCount: number;
  eventCount: number;
  warnings: string[];
}

export interface SimulationResult {
  engineVersion: string;
  recordMode: RecordMode;
  /** Reference to the input, not a copy of it. */
  input: { modelId: string; strategy: StrategyType; seed: number };
  issues: ValidationIssue[];
  summary: SimulationSummary;
  /** Only in 'detailed' mode. */
  timeline: TimelineEvent[] | null;
  /** Only in 'detailed' mode. One point at t = 0 and after every event. */
  incomeSeries: IncomePoint[] | null;
}
