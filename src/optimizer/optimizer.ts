import { createRng, normalizeSeed, type EconomyModel } from '../engine/index.ts';
import { randomGenes, recordHistory, type AlgoContext } from './algo-context.ts';
import { runDifferentialEvolution } from './de.ts';
import { diagnoseCandidate, emptyDiagnostics } from './diagnostics.ts';
import { compareCandidates, evaluateModel } from './evaluate.ts';
import { detectConflicts, validateProblem } from './problem.ts';
import type {
  AlgorithmType,
  CandidateResult,
  GeneticSettings,
  HistoryPoint,
  ImprovementPoint,
  OptimizationProblem,
  OptimizationProgress,
  OptimizationResult,
  OptimizerSettings,
  Outcome,
  TerminationReason,
  VariableChange,
  VariableSpec,
} from './types.ts';
import { applyValues, buildDomain, readValue, variableLabel } from './variables.ts';

export const DEFAULT_GENETIC: GeneticSettings = {
  populationSize: 100,
  generations: 100,
  eliteCount: 2,
  tournamentSize: 3,
  crossoverRate: 0.9,
  patience: 20,
  avoidDuplicates: false,
};
/** Re-mutation attempts per child when avoidDuplicates is on. */
const MAX_DUPLICATE_RETRIES = 20;
export const DEFAULT_MAX_COMBINATIONS = 100_000;
export const DEFAULT_RANDOM_BUDGET = 2_000;
const TOP_N = 5;

export interface RunHooks {
  onProgress?: (p: OptimizationProgress) => void;
  /** Polled between evaluations; return true to stop (result is marked 'cancelled'). */
  shouldStop?: () => boolean;
  /** Clock in ms (injected so the optimizer has no platform dependency). */
  now?: () => number;
}

// ---------------------------------------------------------------------------
// Search space
// ---------------------------------------------------------------------------

export class SearchSpace {
  readonly specs: VariableSpec[];
  readonly domains: number[][];
  readonly originals: number[];
  readonly originalGenes: number[];
  readonly totalCombinations: number;
  readonly problem: OptimizationProblem;

  constructor(problem: OptimizationProblem) {
    this.problem = problem;
    // Disabled variables are excluded: their model values are never written.
    this.specs = problem.variables.filter((v) => v.enabled);
    this.originals = this.specs.map((v) => readValue(problem.baseModel, v.target));
    this.domains = this.specs.map((v, i) => buildDomain(v, this.originals[i]!));
    this.originalGenes = this.domains.map((d, i) => {
      const o = this.originals[i]!;
      const exact = d.indexOf(o);
      if (exact >= 0) return exact;
      // Original outside [min, max]: start from the nearest allowed value.
      let best = 0;
      for (let k = 1; k < d.length; k++) if (Math.abs(d[k]! - o) < Math.abs(d[best]! - o)) best = k;
      return best;
    });
    this.totalCombinations = this.domains.reduce((n, d) => n * d.length, 1);
  }

  values(genes: readonly number[]): number[] {
    return genes.map((g, i) => this.domains[i]![g]!);
  }

  model(genes: readonly number[]): EconomyModel {
    return applyValues(
      this.problem.baseModel,
      this.specs.map((s) => s.target),
      this.values(genes),
    );
  }

  change(genes: readonly number[]): { changeDistance: number; changedCount: number } {
    let changeDistance = 0;
    let changedCount = 0;
    genes.forEach((g, i) => {
      const v = this.domains[i]![g]!;
      const o = this.originals[i]!;
      if (v !== o) {
        changedCount++;
        const span = this.specs[i]!.max - this.specs[i]!.min;
        changeDistance += span > 0 ? Math.abs(v - o) / span : 1;
      }
    });
    return { changeDistance, changedCount };
  }
}

// ---------------------------------------------------------------------------
// Cached evaluator
// ---------------------------------------------------------------------------

class BudgetExhausted extends Error {}
class Cancelled extends Error {}

export class Evaluator {
  readonly cache = new Map<string, CandidateResult>();
  evaluations = 0;
  cacheHits = 0;
  /** Distinct candidates whose simulation failed or was cut off by the engine. */
  errorEvaluations = 0;
  best: CandidateResult | null = null;
  readonly improvements: ImprovementPoint[] = [];
  readonly space: SearchSpace;
  readonly maxEvaluations: number;
  readonly shouldStop: () => boolean;

  constructor(space: SearchSpace, maxEvaluations: number, shouldStop: () => boolean) {
    this.space = space;
    this.maxEvaluations = maxEvaluations;
    this.shouldStop = shouldStop;
  }

  /** Cached evaluation. Throws BudgetExhausted / Cancelled before a new simulation that is not allowed. */
  evaluate(genes: readonly number[]): CandidateResult {
    const key = genes.join(',');
    const hit = this.cache.get(key);
    if (hit) {
      this.cacheHits++;
      return hit;
    }
    if (this.shouldStop()) throw new Cancelled();
    if (this.evaluations >= this.maxEvaluations) throw new BudgetExhausted();
    const g = genes.slice();
    const model = this.space.model(g);
    const evaluation = evaluateModel(this.space.problem, model, this.space.change(g));
    const result: CandidateResult = { key, genes: g, values: this.space.values(g), evaluation };
    this.cache.set(key, result);
    this.evaluations++;
    if (evaluation.computationError) this.errorEvaluations++;
    if (!this.best || compareCandidates(result, this.best) < 0) {
      this.best = result;
      this.improvements.push({
        evaluations: this.evaluations,
        totalLoss: evaluation.totalLoss,
        requiredLoss: evaluation.requiredLoss,
        requiredSatisfied: evaluation.requiredSatisfied,
        allSatisfied: evaluation.allSatisfied,
      });
    }
    return result;
  }
}

// ---------------------------------------------------------------------------
// Algorithms
// ---------------------------------------------------------------------------

/** A. Exhaustive: odometer over every combination of every domain. */
function runExhaustive(ctx: AlgoContext): TerminationReason {
  const { space, ev } = ctx;
  const every = ctx.settings.progressEvery ?? 200;
  const n = space.domains.length;
  const genes = new Array<number>(n).fill(0);
  let done = 0;
  let step = 0;
  for (;;) {
    ev.evaluate(genes);
    done++;
    if (done % every === 0) {
      recordHistory(ctx, ++step);
      ctx.progress(step, done, space.totalCombinations);
    }
    let i = n - 1;
    while (i >= 0) {
      genes[i]!++;
      if (genes[i]! < space.domains[i]!.length) break;
      genes[i] = 0;
      i--;
    }
    if (i < 0) break;
  }
  recordHistory(ctx, ++step);
  ctx.progress(step, done, space.totalCombinations);
  return 'completed';
}

/** B. Random: uniform independent draws of every gene (original evaluated first). */
function runRandom(ctx: AlgoContext): TerminationReason {
  const { space, ev } = ctx;
  const every = ctx.settings.progressEvery ?? 200;
  const budget = ev.maxEvaluations;
  const maxDraws = Number.isFinite(budget) ? budget * 50 : Infinity;
  let draws = 0;
  let step = 0;
  let lastReported = 0;
  for (;;) {
    if (ev.evaluations >= space.totalCombinations) return 'space-exhausted';
    if (ev.evaluations >= budget) return 'budget-exhausted';
    if (draws >= maxDraws) return 'duplicate-limit';
    ev.evaluate(randomGenes(ctx));
    draws++;
    if (ev.evaluations - lastReported >= every) {
      lastReported = ev.evaluations;
      recordHistory(ctx, ++step);
      ctx.progress(step, ev.evaluations, Number.isFinite(budget) ? Math.min(budget, space.totalCombinations) : space.totalCombinations);
    }
  }
}

/** C. Genetic algorithm: elitism, tournament selection, uniform crossover, step/reset mutation. */
function runGenetic(ctx: AlgoContext): TerminationReason {
  const { space, ev, rng } = ctx;
  const gs: GeneticSettings = { ...DEFAULT_GENETIC, ...ctx.settings.genetic };
  const pop = Math.max(2, Math.floor(gs.populationSize));
  const elite = Math.min(pop, Math.max(0, Math.floor(gs.eliteCount)));
  const tsize = Math.max(1, Math.floor(gs.tournamentSize));
  const nVars = space.domains.length;
  const mutationRate = gs.mutationRate ?? (nVars > 0 ? 1 / nVars : 0);
  const planned = pop * (gs.generations + 1);

  const tournament = (ranked: CandidateResult[]): CandidateResult => {
    let best = ranked[Math.floor(rng() * ranked.length)]!;
    for (let k = 1; k < tsize; k++) {
      const c = ranked[Math.floor(rng() * ranked.length)]!;
      if (compareCandidates(c, best) < 0) best = c;
    }
    return best;
  };
  const mutate = (genes: number[]): void => {
    for (let i = 0; i < nVars; i++) {
      if (rng() >= mutationRate) continue;
      const size = space.domains[i]!.length;
      if (size <= 1) continue;
      if (rng() < 0.5) {
        genes[i] = Math.floor(rng() * size); // reset
      } else {
        const maxStep = Math.max(1, Math.round(size * 0.1));
        const delta = (1 + Math.floor(rng() * maxStep)) * (rng() < 0.5 ? -1 : 1);
        genes[i] = Math.min(size - 1, Math.max(0, genes[i]! + delta)); // stays on the grid
      }
    }
  };

  /** Changes exactly one gene that has more than one allowed value. */
  const forceMutate = (genes: number[]): void => {
    const free = space.domains.map((d, i) => (d.length > 1 ? i : -1)).filter((i) => i >= 0);
    if (free.length === 0) return;
    const i = free[Math.floor(rng() * free.length)]!;
    const size = space.domains[i]!.length;
    let v = Math.floor(rng() * (size - 1));
    if (v >= genes[i]!) v++; // a different value
    genes[i] = v;
  };

  // Generation 0: the original configuration + random individuals.
  let population: number[][] = [space.originalGenes.slice()];
  while (population.length < pop) population.push(randomGenes(ctx));
  let ranked = population.map((g) => ev.evaluate(g)).sort(compareCandidates);
  recordHistory(ctx, 0);
  ctx.progress(0, pop, planned);

  let bestSoFar = ranked[0]!;
  let stall = 0;
  for (let gen = 1; gen <= gs.generations; gen++) {
    const next: number[][] = ranked.slice(0, elite).map((c) => c.genes.slice());
    const nextKeys = new Set(next.map((g) => g.join(',')));
    while (next.length < pop) {
      const p1 = tournament(ranked);
      let child: number[];
      if (rng() < gs.crossoverRate) {
        const p2 = tournament(ranked);
        child = p1.genes.map((g, i) => (rng() < 0.5 ? g : p2.genes[i]!));
      } else {
        child = p1.genes.slice();
      }
      mutate(child);
      if (gs.avoidDuplicates) {
        // Duplicate elimination (cf. pymoo's default eliminate_duplicates): a child that
        // was already evaluated or is already in the next generation is re-mutated.
        let tries = 0;
        while ((ev.cache.has(child.join(',')) || nextKeys.has(child.join(','))) && tries < MAX_DUPLICATE_RETRIES) {
          forceMutate(child);
          tries++;
        }
        nextKeys.add(child.join(','));
      }
      next.push(child);
    }
    population = next;
    ranked = population.map((g) => ev.evaluate(g)).sort(compareCandidates);
    recordHistory(ctx, gen);
    ctx.progress(gen, pop * (gen + 1), planned);
    if (compareCandidates(ranked[0]!, bestSoFar) < 0) {
      bestSoFar = ranked[0]!;
      stall = 0;
    } else if (gs.patience > 0 && ++stall >= gs.patience) {
      return 'early-stop';
    }
  }
  return 'completed';
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function defaultNow(): number {
  const perf = (globalThis as { performance?: { now(): number } }).performance;
  return perf ? perf.now() : Date.now();
}

function emptyResult(
  algorithm: AlgorithmType,
  seed: number,
  reason: TerminationReason,
  extra: Partial<OptimizationResult>,
): OptimizationResult {
  return {
    algorithm,
    seed,
    terminationReason: reason,
    outcome: 'none',
    proven: false,
    issues: [],
    conflicts: [],
    variableIds: [],
    totalCombinations: 0,
    evaluations: 0,
    cacheHits: 0,
    candidateRequests: 0,
    errorEvaluations: 0,
    diagnostics: emptyDiagnostics(),
    improvements: [],
    elapsedMs: 0,
    original: null,
    best: null,
    bestModel: null,
    changes: [],
    top: [],
    history: [],
    ...extra,
  };
}

/**
 * Runs one optimisation synchronously. Deterministic for the same problem,
 * settings and seed (except elapsedMs). Never mutates the problem.
 */
export function runOptimization(
  problem: OptimizationProblem,
  settings: OptimizerSettings,
  hooks: RunHooks = {},
): OptimizationResult {
  const now = hooks.now ?? defaultNow;
  const t0 = now();
  const algorithm = settings.algorithm;
  const seed = normalizeSeed(settings.seed);

  const issues = validateProblem(problem);
  if (issues.length > 0) return emptyResult(algorithm, seed, 'invalid-problem', { issues });
  const conflicts = detectConflicts(problem);
  const space = new SearchSpace(problem);
  const variableIds = space.specs.map((s) => s.id);

  const maxCombinations = settings.maxCombinations ?? DEFAULT_MAX_COMBINATIONS;
  if (algorithm === 'exhaustive' && space.totalCombinations > maxCombinations) {
    return emptyResult(algorithm, seed, 'too-many-combinations', {
      conflicts,
      variableIds,
      totalCombinations: space.totalCombinations,
      issues: [
        {
          path: 'settings.maxCombinations',
          code: 'too-many-combinations',
          message: `Exhaustive search needs ${space.totalCombinations} evaluations; the limit is ${maxCombinations}. Narrow the ranges, enlarge steps, or use random/genetic search.`,
        },
      ],
    });
  }

  const budget = settings.maxEvaluations ?? (algorithm === 'random' ? DEFAULT_RANDOM_BUDGET : Infinity);
  const ev = new Evaluator(space, Math.max(1, budget), hooks.shouldStop ?? (() => false));
  const history: HistoryPoint[] = [];
  const ctx: AlgoContext = {
    space,
    ev,
    rng: createRng(seed),
    history,
    settings,
    progress: (iteration, doneWork, plannedWork) =>
      hooks.onProgress?.({
        algorithm,
        evaluations: ev.evaluations,
        cacheHits: ev.cacheHits,
        plannedWork,
        doneWork,
        iteration,
        best: ev.best,
      }),
  };

  let reason: TerminationReason;
  let original: CandidateResult | null = null;
  try {
    // The original configuration is always evaluated first (counts toward the budget).
    original = ev.evaluate(space.originalGenes);
    if (algorithm === 'exhaustive') reason = runExhaustive(ctx);
    else if (algorithm === 'random') reason = runRandom(ctx);
    else if (algorithm === 'genetic') reason = runGenetic(ctx);
    else reason = runDifferentialEvolution(ctx);
  } catch (e) {
    if (e instanceof BudgetExhausted) reason = 'budget-exhausted';
    else if (e instanceof Cancelled) reason = 'cancelled';
    else throw e;
    if (history.length === 0 || history[history.length - 1]!.evaluations !== ev.evaluations) {
      recordHistory(ctx, (history[history.length - 1]?.iteration ?? 0) + 1);
    }
  }

  const best = ev.best;
  // Proven only when every combination was evaluated (any algorithm) AND every
  // candidate could be computed: a failed candidate's true value is unknown.
  const spaceCovered = reason !== 'cancelled' && ev.evaluations === space.totalCombinations;
  const proven = spaceCovered && ev.errorEvaluations === 0;
  const top = [...ev.cache.values()].sort(compareCandidates).slice(0, TOP_N);
  const changes: VariableChange[] = best
    ? space.specs.map((s, i) => ({
        variableId: s.id,
        label: variableLabel(s.target),
        original: space.originals[i]!,
        recommended: best.values[i]!,
        changed: best.values[i] !== space.originals[i],
      }))
    : [];

  return {
    algorithm,
    seed,
    terminationReason: reason,
    outcome: classify(best, proven, spaceCovered, conflicts.length > 0),
    proven,
    issues: [],
    conflicts,
    variableIds,
    totalCombinations: space.totalCombinations,
    evaluations: ev.evaluations,
    cacheHits: ev.cacheHits,
    candidateRequests: ev.evaluations + ev.cacheHits,
    errorEvaluations: ev.errorEvaluations,
    diagnostics: best ? diagnoseCandidate(problem, space, best) : emptyDiagnostics(),
    improvements: ev.improvements,
    elapsedMs: now() - t0,
    original,
    best,
    bestModel: best ? space.model(best.genes) : null,
    changes,
    top,
    history,
  };
}

function classify(best: CandidateResult | null, proven: boolean, spaceCovered: boolean, hasConflicts: boolean): Outcome {
  if (hasConflicts) return 'infeasible-targets';
  if (!best) return 'none';
  const e = best.evaluation;
  if (proven) return e.requiredSatisfied ? 'optimal-in-space' : 'infeasible-in-space';
  // Whole space seen, but some candidates failed to compute: no proof either way.
  if (spaceCovered && !e.requiredSatisfied) return 'inconclusive';
  if (e.allSatisfied) return 'targets-met';
  if (e.requiredSatisfied) return 'best-found';
  return 'not-found';
}
