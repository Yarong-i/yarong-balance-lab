/**
 * Yarong Balance Lab — P1 auto-balancing types.
 * Pure data; JSON-serialisable so problems/results can cross a Web Worker boundary.
 */
import type { EconomyModel, EndReason, StrategyConfig, ValidationIssue } from '../engine/index.ts';

// ---------------------------------------------------------------------------
// Variables
// ---------------------------------------------------------------------------

export type FacilityField = 'baseCost' | 'costGrowth' | 'incomePerLevel' | 'multiplierPerLevel';
export type RebirthField = 'firstCost' | 'costGrowth' | 'bonusPerRebirth';

/** Which model value a variable controls. */
export type VariableTarget =
  | { kind: 'baseIncome' }
  | { kind: 'facility'; facilityId: string; field: FacilityField }
  | { kind: 'rebirth'; field: RebirthField };

export interface VariableSpec {
  /** Unique id. */
  id: string;
  target: VariableTarget;
  /** false = the value is never changed (it keeps the original). */
  enabled: boolean;
  min: number;
  max: number;
  /** Grid spacing: allowed values are min, min+step, … ≤ max (plus the original value if in range). */
  step: number;
  /** true = only integer values (min and step must be integers). */
  integer: boolean;
}

// ---------------------------------------------------------------------------
// Scenarios and targets
// ---------------------------------------------------------------------------

/** One simulated player type. All scenarios share the candidate economy. */
export interface Scenario {
  id: string;
  name: string;
  strategy: StrategyConfig;
  /** Replaces base.incomeMultiplier for this scenario (player income multiplier). */
  incomeMultiplier?: number;
  seed?: number;
  /** Engine event cap for this scenario (default: engine default). Hitting it counts as a computation error. */
  maxEvents?: number;
}

export type MetricRef =
  /** Duration of the n-th rebirth cycle (s). */
  | { kind: 'rebirthCycleTime'; rebirth: number }
  /** Time from t = 0 to the n-th rebirth (s). */
  | { kind: 'rebirthCumulativeTime'; rebirth: number }
  /** First purchase time of a facility (s). */
  | { kind: 'facilityFirstPurchase'; facilityId: string }
  | { kind: 'maxPurchaseWait' }
  | { kind: 'maxRebirthWait' }
  | { kind: 'purchaseCount' }
  /** Total time until targetRebirths is completed (s). */
  | { kind: 'goalTime' };

export type TargetType = 'equal' | 'atLeast' | 'atMost' | 'range';

export interface Target {
  id: string;
  scenarioId: string;
  metric: MetricRef;
  type: TargetType;
  /** equal / atLeast / atMost. */
  value?: number;
  /** range. */
  min?: number;
  max?: number;
  /** equal only: accepted half-width (default 0). */
  tolerance?: number;
  required: boolean;
  /** > 0. */
  weight: number;
  /** > 0. Normalisation reference in the metric's unit: error = distance / scale. */
  scale: number;
}

export interface OptimizationProblem {
  baseModel: EconomyModel;
  variables: VariableSpec[];
  scenarios: Scenario[];
  targets: Target[];
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type AlgorithmType = 'exhaustive' | 'random' | 'genetic' | 'differential';

export interface GeneticSettings {
  populationSize: number;
  generations: number;
  eliteCount: number;
  tournamentSize: number;
  /** Probability that a child is produced by uniform crossover (else a copy of parent 1). */
  crossoverRate: number;
  /** Per-gene mutation probability. Default 1 / (number of enabled variables). */
  mutationRate?: number;
  /** Stop after this many generations without improvement of the best candidate. 0 = never. */
  patience: number;
  /** Re-mutate children that duplicate an evaluated candidate or a sibling (duplicate elimination). */
  avoidDuplicates: boolean;
}

/** Differential Evolution, DE/rand/1/bin (Storn & Price 1997) on continuous index positions. */
export interface DifferentialSettings {
  /** NP, ≥ 4. */
  populationSize: number;
  /** Mutation factor F (Storn & Price: 0.5 is a good first choice). */
  F: number;
  /** Crossover rate CR ∈ [0, 1]. */
  CR: number;
  generations: number;
  /** Stop after this many generations without improvement. 0 = never. */
  patience: number;
  /** Accept a trial that ties with its target (Storn & Price use strict improvement: false). */
  acceptEqual: boolean;
}

export interface OptimizerSettings {
  algorithm: AlgorithmType;
  seed?: number;
  /** Cap on real (non-cached) candidate evaluations. Default: random 2000, others unlimited. */
  maxEvaluations?: number;
  /** Exhaustive search refuses to run above this many combinations. Default 100,000. */
  maxCombinations?: number;
  genetic?: Partial<GeneticSettings>;
  differential?: Partial<DifferentialSettings>;
  /** Progress callback cadence in evaluations (random / exhaustive). Default 200. */
  progressEvery?: number;
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export type TargetStatus =
  /** Metric measured on a run that reached the goal. */
  | 'ok'
  /** Run reached the goal but the metric does not exist (e.g. facility never bought). */
  | 'missing'
  /** Run did not reach targetRebirths (time limit, no income …): metric not trusted. */
  | 'incomplete-run'
  /** Simulation failed or was cut off by the engine (invalid model, overflow, event cap, non-finite value). */
  | 'error';

export interface TargetResult {
  targetId: string;
  status: TargetStatus;
  value: number | null;
  /** Distance to the target interval in the metric's unit (null unless status 'ok'). */
  distance: number | null;
  normalizedError: number;
  satisfied: boolean;
}

export interface ScenarioRun {
  scenarioId: string;
  endReason: EndReason;
  rebirthCount: number;
  totalSeconds: number;
}

export interface Evaluation {
  targets: TargetResult[];
  scenarios: ScenarioRun[];
  requiredSatisfied: boolean;
  allSatisfied: boolean;
  /** Σ w e² / Σ w over required targets (0 when there are none). */
  requiredLoss: number;
  /** Σ w e² / Σ w over all targets. */
  totalLoss: number;
  /** Σ |value − original| / (max − min) over enabled variables. */
  changeDistance: number;
  changedCount: number;
  /** true when any scenario failed to compute (the true value of this candidate is unknown). */
  computationError: boolean;
}

export interface CandidateResult {
  key: string;
  /** Index into each enabled variable's domain. */
  genes: number[];
  /** Value per enabled variable (same order as `variableIds`). */
  values: number[];
  evaluation: Evaluation;
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

export type TerminationReason =
  | 'completed'
  | 'budget-exhausted'
  | 'early-stop'
  | 'space-exhausted'
  | 'duplicate-limit'
  | 'cancelled'
  | 'too-many-combinations'
  | 'invalid-problem';

export type Outcome =
  /** Every combination evaluated: best candidate in the whole search space (proven within the grid). */
  | 'optimal-in-space'
  /** Heuristic found a candidate meeting every target (minimal change not proven). */
  | 'targets-met'
  /** Heuristic: required targets met, some optional targets not. */
  | 'best-found'
  /** Heuristic: no candidate met the required targets. Feasibility unknown (search failure). */
  | 'not-found'
  /** Every combination evaluated and none meets the required targets. */
  | 'infeasible-in-space'
  /** Every combination evaluated, none meets the required targets, but some candidates could not be computed: no proof either way. */
  | 'inconclusive'
  /** Required targets contradict each other: impossible for ANY settings (detected before search). */
  | 'infeasible-targets'
  /** Nothing evaluated (blocked / invalid). */
  | 'none';

export interface TargetConflict {
  code: 'empty-interval' | 'metric-bound' | 'integer-gap' | 'cycle-exceeds-cumulative';
  targetIds: string[];
  message: string;
}

export interface VariableChange {
  variableId: string;
  label: string;
  original: number;
  recommended: number;
  changed: boolean;
}

export interface HistoryPoint {
  /** Generation (genetic) or progress step (others). */
  iteration: number;
  evaluations: number;
  bestTotalLoss: number;
  bestRequiredLoss: number;
  bestRequiredSatisfied: boolean;
}

export interface OptimizationProgress {
  algorithm: AlgorithmType;
  evaluations: number;
  cacheHits: number;
  /** Upper bound of the work if known (combinations / budget / pop × gens). */
  plannedWork: number | null;
  doneWork: number;
  iteration: number;
  best: CandidateResult | null;
}

/** Best-so-far improvement, recorded every time the best candidate changes. */
export interface ImprovementPoint {
  evaluations: number;
  totalLoss: number;
  requiredLoss: number;
  requiredSatisfied: boolean;
  allSatisfied: boolean;
}

/** Warnings about the recommended settings that the loss cannot see. */
export interface CandidateDiagnostics {
  /** Enabled variables whose recommended value sits on min or max: the range may be cutting the search off. */
  atBoundary: string[];
  /** Facilities that add income in the original but add nothing (flat 0, multiplier 1) in the recommendation. */
  inertFacilities: string[];
  /** Facilities never bought in a scenario that reached its goal. */
  neverPurchased: Array<{ scenarioId: string; facilityId: string }>;
  /** Facilities whose first purchase does not pay back before the scenario ends. */
  noPaybackBeforeGoal: Array<{ scenarioId: string; facilityId: string; paybackSeconds: number; totalSeconds: number }>;
}

export interface OptimizationResult {
  algorithm: AlgorithmType;
  seed: number;
  terminationReason: TerminationReason;
  outcome: Outcome;
  /** true only when every combination was evaluated without computation errors. Otherwise the best is a "searched best candidate". */
  proven: boolean;
  issues: ValidationIssue[];
  conflicts: TargetConflict[];
  /** Enabled variable ids, in gene order. */
  variableIds: string[];
  totalCombinations: number;
  /** Real simulations of distinct candidates. */
  evaluations: number;
  /** Requests answered from the cache (duplicate candidates). */
  cacheHits: number;
  /** evaluations + cacheHits. */
  candidateRequests: number;
  elapsedMs: number;
  original: CandidateResult | null;
  best: CandidateResult | null;
  /** Model with the best candidate applied (original model is never mutated). */
  bestModel: EconomyModel | null;
  changes: VariableChange[];
  /** Distinct candidates whose simulation failed (counted in evaluations). */
  errorEvaluations: number;
  diagnostics: CandidateDiagnostics;
  improvements: ImprovementPoint[];
  /** Up to 5 distinct best candidates, best first. */
  top: CandidateResult[];
  history: HistoryPoint[];
}
