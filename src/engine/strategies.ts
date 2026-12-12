import { isAvailable, type CompiledModel } from './compiled.ts';
import { facilityCost, incomePerSecond, rebirthCost } from './formulas.ts';
import type { StrategyConfig } from './types.ts';

/**
 * What the player wants to do next.
 *  - buy  : wait (if needed) until facility `index` is affordable, then buy one level.
 *  - save : buy nothing; accumulate currency for the next rebirth.
 *
 * Rebirth itself is NOT a strategy decision in P0: the simulator always
 * rebirths at the first instant the requirement is met (and before any
 * purchase that becomes affordable at the same instant).
 */
export type Decision = { kind: 'buy'; index: number } | { kind: 'save' };

export interface StrategyContext {
  readonly cm: CompiledModel;
  /** Current facility levels (read-only for strategies). */
  readonly levels: readonly number[];
  readonly currency: number;
  readonly income: number;
  readonly rebirthCount: number;
  readonly rng: () => number;
}

export interface Strategy {
  decide(ctx: StrategyContext): Decision;
  /** Deterministic, de-duplicated notes (e.g. a blocked plan step). */
  readonly warnings: ReadonlySet<string>;
}

const SAVE: Decision = { kind: 'save' };

// ---------------------------------------------------------------------------
// A. Cheapest-first (즉시 구매형)
// ---------------------------------------------------------------------------
/**
 * Among available facilities, target the one whose next level is cheapest.
 * Tie: lowest index in model.facilities. Nothing available → save.
 */
export function cheapestStrategy(): Strategy {
  return {
    warnings: new Set(),
    decide({ cm, levels }) {
      let best = -1;
      let bestCost = Infinity;
      const fs = cm.model.facilities;
      for (let i = 0; i < fs.length; i++) {
        if (!isAvailable(cm, levels, i)) continue;
        const cost = facilityCost(fs[i]!, levels[i]!);
        if (cost < bestCost) {
          bestCost = cost;
          best = i;
        }
      }
      return best >= 0 ? { kind: 'buy', index: best } : SAVE;
    },
  };
}

// ---------------------------------------------------------------------------
// B. Investment efficiency (투자 효율형)
// ---------------------------------------------------------------------------

/** Safety cap on the number of purchases in one evaluated bundle. */
const MAX_BUNDLE = 2_000;
/** A bundle must beat saving by this relative margin (avoids float flip-flop). */
const IMPROVEMENT_EPS = 1e-9;

/**
 * Estimated seconds to complete ALL remaining rebirths up to targetRebirths,
 * assuming no further purchases from this state. Rebirth resets are applied
 * as configured, so persistent facilities / kept currency are credited.
 */
export function estimateTimeToGoal(
  cm: CompiledModel,
  levels: readonly number[],
  currency: number,
  rebirthCount: number,
): number {
  const { model } = cm;
  const target = model.base.targetRebirths;
  let lv: readonly number[] = levels;
  let cur = currency;
  let t = 0;
  for (let k = rebirthCount; k < target; k++) {
    const need = rebirthCost(model.rebirth, k);
    if (cur < need) {
      const inc = incomePerSecond(model, lv, k);
      if (!(inc > 0)) return Infinity;
      t += (need - cur) / inc;
      cur = need;
    }
    if (model.rebirth.resetCurrency) cur = model.base.startingCurrency;
    else cur -= need;
    if (model.rebirth.resetFacilities && k + 1 < target) lv = new Array<number>(lv.length).fill(0);
  }
  return t;
}

/**
 * Purchases needed to take facility `target` to `levels[target] + 1`,
 * including every missing (transitive) prerequisite level, in dependency
 * order. null if impossible (not purchasable / above max level / too long).
 */
export function buildBundle(cm: CompiledModel, levels: readonly number[], target: number): number[] | null {
  const fs = cm.model.facilities;
  const need = levels.slice();
  const seq: number[] = [];
  const require = (j: number, level: number): boolean => {
    if (need[j]! >= level) return true;
    const f = fs[j]!;
    if (!f.purchasable || level > f.maxLevel) return false;
    for (const p of cm.prerequisites[j]!) if (!require(p.index, p.level)) return false;
    while (need[j]! < level) {
      seq.push(j);
      need[j]!++;
      if (seq.length > MAX_BUNDLE) return false;
    }
    return true;
  };
  return require(target, levels[target]! + 1) ? seq : null;
}

/**
 * Time-to-goal if the bundle is bought as early as possible and nothing else
 * after it. Infinity when a step can never be paid, or when the rebirth
 * requirement would be met first (rebirth has priority, so the purchase would
 * never happen in this cycle).
 */
function evaluateBundle(ctx: StrategyContext, bundle: readonly number[]): number {
  const { cm, rebirthCount } = ctx;
  const { model } = cm;
  const need = rebirthCost(model.rebirth, rebirthCount);
  const lv = ctx.levels.slice();
  let cur = ctx.currency;
  let inc = ctx.income;
  let t = 0;
  for (const idx of bundle) {
    const cost = facilityCost(model.facilities[idx]!, lv[idx]!);
    if (cur < cost) {
      if (cost >= need) return Infinity; // rebirth would fire before this purchase
      if (!(inc > 0)) return Infinity;
      const w = (cost - cur) / inc;
      t += w;
      cur = cost;
    }
    cur -= cost;
    lv[idx]!++;
    inc = incomePerSecond(model, lv, rebirthCount);
  }
  return t + estimateTimeToGoal(cm, lv, cur, rebirthCount);
}

/**
 * For every facility that can still gain a level, build its prerequisite
 * bundle and estimate the time to reach the goal if that bundle is bought
 * now. Pick the bundle with the smallest estimate; buy its FIRST purchase only
 * (then re-evaluate at the next event). If no bundle beats simply saving by a
 * relative margin of 1e-9, save.
 *
 * Tie order: smaller estimate → cheaper first purchase → lower index of the
 * first purchase → lower index of the target facility.
 *
 * This captures (1) the actual income gain of each purchase, (2) waiting time
 * until it is affordable, (3) payback before the rebirth (purchases that do not
 * pay for themselves before the goal lengthen the estimate and are skipped)
 * and (4) the value of unlocking a stronger facility. It is still a one-step
 * greedy heuristic, not a proven optimum.
 */
export function efficiencyStrategy(): Strategy {
  return {
    warnings: new Set(),
    decide(ctx) {
      const { cm, levels } = ctx;
      const fs = cm.model.facilities;
      const saveTime = estimateTimeToGoal(cm, levels, ctx.currency, ctx.rebirthCount);
      let bestTime = Infinity;
      let bestFirst = -1;
      let bestFirstCost = Infinity;
      for (let target = 0; target < fs.length; target++) {
        if (levels[target]! >= fs[target]!.maxLevel || !fs[target]!.purchasable) continue;
        const bundle = buildBundle(cm, levels, target);
        if (!bundle || bundle.length === 0) continue;
        const t = evaluateBundle(ctx, bundle);
        if (!Number.isFinite(t)) continue;
        const first = bundle[0]!;
        const firstCost = facilityCost(fs[first]!, levels[first]!);
        const better =
          t < bestTime ||
          (t === bestTime && (firstCost < bestFirstCost || (firstCost === bestFirstCost && first < bestFirst)));
        if (better) {
          bestTime = t;
          bestFirst = first;
          bestFirstCost = firstCost;
        }
      }
      if (bestFirst < 0) return SAVE;
      if (bestTime < saveTime * (1 - IMPROVEMENT_EPS) || !Number.isFinite(saveTime)) {
        return { kind: 'buy', index: bestFirst };
      }
      return SAVE;
    },
  };
}

// ---------------------------------------------------------------------------
// C. Ordered plan (지정 순서형)
// ---------------------------------------------------------------------------
/**
 * Walk the plan from the top; the first step whose facility is below the
 * step's level is the current step.
 *  - available → buy one level of it.
 *  - locked (prerequisites unmet) or maxed below the level → save, and emit
 *    the warning "plan-blocked:<facilityId>" (the plan never skips ahead).
 * All steps satisfied → save for rebirth.
 * After a facility-resetting rebirth, the plan naturally restarts from step 1.
 */
export function orderedStrategy(cm: CompiledModel, plan: ReadonlyArray<{ facilityId: string; level: number }>): Strategy {
  const steps = plan.map((s) => ({ index: cm.indexOf.get(s.facilityId)!, level: s.level }));
  const warnings = new Set<string>();
  return {
    warnings,
    decide({ levels }) {
      for (const s of steps) {
        if (levels[s.index]! >= s.level) continue;
        if (isAvailable(cm, levels, s.index)) return { kind: 'buy', index: s.index };
        warnings.add(`plan-blocked:${cm.model.facilities[s.index]!.id}`);
        return SAVE;
      }
      return SAVE;
    },
  };
}

// ---------------------------------------------------------------------------
// D. Random (무작위형, seeded — baseline / reproducibility check)
// ---------------------------------------------------------------------------
/** Uniformly pick one available facility with the seeded PRNG; none → save. */
export function randomStrategy(): Strategy {
  return {
    warnings: new Set(),
    decide({ cm, levels, rng }) {
      const candidates: number[] = [];
      for (let i = 0; i < cm.model.facilities.length; i++) if (isAvailable(cm, levels, i)) candidates.push(i);
      if (candidates.length === 0) return SAVE;
      return { kind: 'buy', index: candidates[Math.floor(rng() * candidates.length)]! };
    },
  };
}

export function createStrategy(cm: CompiledModel, config: StrategyConfig): Strategy {
  switch (config.type) {
    case 'cheapest':
      return cheapestStrategy();
    case 'efficiency':
      return efficiencyStrategy();
    case 'ordered':
      return orderedStrategy(cm, config.plan);
    case 'random':
      return randomStrategy();
  }
}
