import { simulate, type EconomyModel, type SimulationSummary } from '../engine/index.ts';
import { boundSlack, FLOAT_TOLERANCE, targetInterval } from './problem.ts';
import type {
  CandidateResult,
  Evaluation,
  MetricRef,
  OptimizationProblem,
  ScenarioRun,
  Target,
  TargetResult,
} from './types.ts';

/**
 * Normalised error of a measured metric is capped here so that any real
 * measurement always ranks better than a penalty below.
 */
export const OK_ERROR_CAP = 1e5;
/** Penalty (normalised error) when the run reached the goal but the metric does not exist. */
export const MISSING_ERROR = 1e6;
/** Penalty when the run did not reach the goal: 1e6 × (2 − progress), progress = rebirths / target ∈ [0, 1). */
export const INCOMPLETE_BASE = 1e6;
/** Penalty when the simulation failed (invalid model, overflow, NaN). */
export const ERROR_PENALTY = 3e6;
/** Distances within this relative float tolerance of the bound count as 0 (satisfied). Defined in problem.ts. */
export { FLOAT_TOLERANCE };

/**
 * End reasons that mean the ENGINE could not finish the computation, so the
 * candidate's true behaviour is unknown (as opposed to time-limit / no-income,
 * which are genuine properties of the economy).
 */
const COMPUTATION_ERRORS = new Set<string>(['invalid-config', 'numeric-overflow', 'event-limit']);

export function readMetric(summary: SimulationSummary, m: MetricRef): number | null {
  switch (m.kind) {
    case 'rebirthCycleTime':
      return summary.rebirths[m.rebirth - 1]?.durationSeconds ?? null;
    case 'rebirthCumulativeTime':
      return summary.rebirths[m.rebirth - 1]?.endTime ?? null;
    case 'facilityFirstPurchase':
      return summary.facilities.find((f) => f.facilityId === m.facilityId)?.firstPurchaseTime ?? null;
    case 'maxPurchaseWait':
      return summary.waits.maxPurchaseWaitSeconds;
    case 'maxRebirthWait':
      return summary.waits.maxRebirthWaitSeconds;
    case 'purchaseCount':
      return summary.purchaseCount;
    case 'goalTime':
      return summary.goalReached ? summary.totalSeconds : null;
  }
}

/** Distance from `value` to the target interval; 0 inside (with float tolerance). */
export function targetDistance(t: Target, value: number): number {
  const [lo, hi] = targetInterval(t);
  let d = 0;
  let bound = 0;
  if (value < lo) {
    d = lo - value;
    bound = lo;
  } else if (value > hi) {
    d = value - hi;
    bound = hi;
  }
  return d <= boundSlack(bound) ? 0 : d;
}

function weightedLoss(results: TargetResult[], targets: Target[]): number {
  let num = 0;
  let den = 0;
  results.forEach((r, i) => {
    const w = targets[i]!.weight;
    num += w * r.normalizedError * r.normalizedError;
    den += w;
  });
  return den > 0 ? num / den : 0;
}

export function scenarioModel(model: EconomyModel, incomeMultiplier: number | undefined): EconomyModel {
  return incomeMultiplier === undefined ? model : { ...model, base: { ...model.base, incomeMultiplier } };
}

/**
 * Evaluates one candidate model against all targets.
 *   normalizedError = distance / scale (capped at OK_ERROR_CAP) for status 'ok';
 *   penalties otherwise (never satisfied, always worse than any real measurement).
 *   loss = Σ w·e² / Σ w
 */
export function evaluateModel(
  problem: OptimizationProblem,
  model: EconomyModel,
  change: { changeDistance: number; changedCount: number },
): Evaluation {
  const used = new Set(problem.targets.map((t) => t.scenarioId));
  const summaries = new Map<string, SimulationSummary | null>();
  const scenarios: ScenarioRun[] = [];
  for (const s of problem.scenarios) {
    if (!used.has(s.id)) continue;
    let summary: SimulationSummary | null = null;
    try {
      const r = simulate(scenarioModel(model, s.incomeMultiplier), {
        strategy: s.strategy,
        seed: s.seed,
        recordMode: 'summary',
        ...(s.maxEvents !== undefined ? { maxEvents: s.maxEvents } : {}),
      });
      summary = r.summary;
    } catch {
      summary = null;
    }
    summaries.set(s.id, summary);
    scenarios.push({
      scenarioId: s.id,
      endReason: summary?.endReason ?? 'invalid-config',
      rebirthCount: summary?.rebirthCount ?? 0,
      totalSeconds: summary?.totalSeconds ?? 0,
    });
  }

  const targets: TargetResult[] = problem.targets.map((t) => {
    const s = summaries.get(t.scenarioId) ?? null;
    if (!s || COMPUTATION_ERRORS.has(s.endReason)) {
      return { targetId: t.id, status: 'error', value: null, distance: null, normalizedError: ERROR_PENALTY, satisfied: false };
    }
    if (!s.goalReached) {
      const progress = s.targetRebirths > 0 ? Math.min(1, s.rebirthCount / s.targetRebirths) : 0;
      return {
        targetId: t.id,
        status: 'incomplete-run',
        value: readMetric(s, t.metric),
        distance: null,
        normalizedError: INCOMPLETE_BASE * (2 - progress),
        satisfied: false,
      };
    }
    const value = readMetric(s, t.metric);
    if (value === null) {
      return { targetId: t.id, status: 'missing', value: null, distance: null, normalizedError: MISSING_ERROR, satisfied: false };
    }
    if (!Number.isFinite(value)) {
      return { targetId: t.id, status: 'error', value, distance: null, normalizedError: ERROR_PENALTY, satisfied: false };
    }
    const distance = targetDistance(t, value);
    return {
      targetId: t.id,
      status: 'ok',
      value,
      distance,
      normalizedError: Math.min(OK_ERROR_CAP, distance / t.scale),
      satisfied: distance === 0,
    };
  });

  const reqIdx = problem.targets.map((t, i) => (t.required ? i : -1)).filter((i) => i >= 0);
  const reqResults = reqIdx.map((i) => targets[i]!);
  const reqTargets = reqIdx.map((i) => problem.targets[i]!);
  return {
    targets,
    scenarios,
    requiredSatisfied: reqResults.every((r) => r.satisfied),
    allSatisfied: targets.every((r) => r.satisfied),
    requiredLoss: weightedLoss(reqResults, reqTargets),
    totalLoss: weightedLoss(targets, problem.targets),
    changeDistance: change.changeDistance,
    changedCount: change.changedCount,
    computationError: targets.some((r) => r.status === 'error') || scenarios.some((s) => COMPUTATION_ERRORS.has(s.endReason)),
  };
}

/**
 * Candidate order (negative = a is better):
 *   1. required targets all satisfied first
 *   2. if neither satisfies them: lower required-target loss
 *   3. lower total weighted loss
 *   4. smaller change from the original (normalised distance, then number of changed variables)
 *   5. candidate key (deterministic final tie-break)
 * When every target is met, losses are exactly 0, so step 4 picks the smallest change.
 * Losses are compared after rounding to LOSS_SIGNIFICANT_DIGITS significant
 * digits, so float noise in the last bits cannot override steps 4–5
 * (audit: such near-ties occur among real check-2 candidates).
 */
export const LOSS_SIGNIFICANT_DIGITS = 10;
export function quantizeLoss(x: number): number {
  return x === 0 || !Number.isFinite(x) ? x : Number(x.toPrecision(LOSS_SIGNIFICANT_DIGITS));
}

export function compareCandidates(a: CandidateResult, b: CandidateResult): number {
  const ea = a.evaluation;
  const eb = b.evaluation;
  if (ea.requiredSatisfied !== eb.requiredSatisfied) return ea.requiredSatisfied ? -1 : 1;
  if (!ea.requiredSatisfied) {
    const ra = quantizeLoss(ea.requiredLoss);
    const rb = quantizeLoss(eb.requiredLoss);
    if (ra !== rb) return ra - rb;
  }
  const ta = quantizeLoss(ea.totalLoss);
  const tb = quantizeLoss(eb.totalLoss);
  if (ta !== tb) return ta - tb;
  if (ea.changeDistance !== eb.changeDistance) return ea.changeDistance - eb.changeDistance;
  if (ea.changedCount !== eb.changedCount) return ea.changedCount - eb.changedCount;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}
