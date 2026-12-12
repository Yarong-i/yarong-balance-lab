/**
 * Bridges the workspace document to the P0 engine and the P1.5 optimizer.
 * No formula lives here: models are handed to simulate() / runOptimization() unchanged,
 * apart from the per-player income multiplier (scenarioModel, as in the optimizer).
 */
import { simulate, type EconomyModel, type SimulationOptions, type SimulationResult } from '../../engine/index.ts';
import {
  applyValues,
  scenarioModel,
  SearchSpace,
  validateProblem,
  type CandidateResult,
  type OptimizationProblem,
  type OptimizationResult,
  type OptimizerSettings,
  type Scenario,
} from '../../optimizer/index.ts';
import { canonical, type OptimizerConfig, type PlayerType, type ProjectDoc, type RunSnapshot, type StoredRun } from './project.ts';

/** Effective player income multiplier = economy base multiplier × player multiplier. */
export function effectiveMultiplier(model: EconomyModel, p: PlayerType): number {
  return model.base.incomeMultiplier * p.incomeMultiplier;
}

export function playerScenario(model: EconomyModel, p: PlayerType): Scenario {
  return { id: p.id, name: p.name, strategy: p.strategy, incomeMultiplier: effectiveMultiplier(model, p), seed: p.seed };
}

/** Exactly what the simulation page sends to the engine for one player. */
export function playerSimInput(model: EconomyModel, p: PlayerType, recordMode: 'summary' | 'detailed' = 'detailed'): { model: EconomyModel; options: SimulationOptions } {
  return {
    model: scenarioModel(model, effectiveMultiplier(model, p)),
    options: { strategy: p.strategy, seed: p.seed, recordMode },
  };
}

export function simulatePlayer(model: EconomyModel, p: PlayerType, recordMode: 'summary' | 'detailed' = 'detailed'): SimulationResult {
  const input = playerSimInput(model, p, recordMode);
  return simulate(input.model, input.options);
}

export function buildProblem(model: EconomyModel, players: PlayerType[], opt: Pick<OptimizerConfig, 'variables' | 'targets'>): OptimizationProblem {
  return {
    baseModel: model,
    variables: opt.variables,
    scenarios: players.map((p) => playerScenario(model, p)),
    targets: opt.targets,
  };
}

/**
 * Settings for a run. With autoAlgorithm the recommended algorithm for `combinations` is used
 * (unknown size → the stored algorithm).
 */
export function buildSettings(opt: OptimizerConfig, combinations: number | null = null): OptimizerSettings {
  return {
    algorithm: effectiveAlgorithm(opt, combinations),
    seed: opt.seed,
    maxCombinations: opt.maxCombinations,
    ...(opt.maxEvaluations !== null ? { maxEvaluations: opt.maxEvaluations } : {}),
    genetic: { ...opt.genetic },
    differential: { ...opt.differential },
  };
}

/** The algorithm a run will use. */
export function effectiveAlgorithm(opt: OptimizerConfig, combinations: number | null): OptimizerConfig['algorithm'] {
  if (!opt.autoAlgorithm) return opt.algorithm;
  return recommendAlgorithm(combinations, opt.maxCombinations, opt.maxEvaluations)?.algorithm ?? opt.algorithm;
}

/** Combinations of the grid (incl. original values) or null when the problem is invalid. */
export function countCombinations(problem: OptimizationProblem): number | null {
  if (validateProblem(problem).length > 0) return null;
  try {
    return new SearchSpace(problem).totalCombinations;
  } catch {
    return null;
  }
}

export type AlgorithmAdvice = { algorithm: 'exhaustive' | 'differential' | 'genetic'; reason: 'small' | 'large' | 'tiny-budget' };

/** Recommendation from the benchmark study (docs/ALGORITHM_REVIEW.md §6). */
export function recommendAlgorithm(combinations: number | null, maxCombinations: number, budget: number | null): AlgorithmAdvice | null {
  if (combinations === null) return null;
  if (combinations <= maxCombinations) return { algorithm: 'exhaustive', reason: 'small' };
  if (budget !== null && budget < 1000) return { algorithm: 'genetic', reason: 'tiny-budget' };
  return { algorithm: 'differential', reason: 'large' };
}

// ---------------------------------------------------------------------------
// Runs: snapshot, staleness, candidates
// ---------------------------------------------------------------------------

export function snapshotOf(p: Pick<ProjectDoc, 'model' | 'players' | 'optimizer'>): RunSnapshot {
  return structuredClone({ model: p.model, players: p.players, variables: p.optimizer.variables, targets: p.optimizer.targets });
}

/** Player fields that change results (names do not). */
const playersKey = (ps: PlayerType[]) => canonical(ps.map(({ name: _n, ...rest }) => rest));

export type RunStatus = { kind: 'fresh' } | { kind: 'applied'; key: string } | { kind: 'stale'; modelChanged: boolean; setupChanged: boolean };

/** Is the stored run still about the current document? */
export function runStatus(p: Pick<ProjectDoc, 'model' | 'players' | 'optimizer'>, run: StoredRun): RunStatus {
  const s = run.snapshot;
  const setupSame =
    playersKey(p.players) === playersKey(s.players) &&
    canonical(p.optimizer.variables) === canonical(s.variables) &&
    canonical(p.optimizer.targets) === canonical(s.targets);
  const cur = canonical(p.model);
  if (cur === canonical(s.model)) return setupSame ? { kind: 'fresh' } : { kind: 'stale', modelChanged: false, setupChanged: true };
  if (setupSame) {
    for (const c of candidatesOf(run)) {
      if (canonical(candidateModel(run, c)) === cur) return { kind: 'applied', key: c.key };
    }
  }
  return { kind: 'stale', modelChanged: true, setupChanged: !setupSame };
}

/** Best + distinct top candidates (best first, no duplicates). */
export function candidatesOf(run: StoredRun): CandidateResult[] {
  const r = run.result;
  const list: CandidateResult[] = [];
  for (const c of [r.best, ...r.top]) if (c && !list.some((x) => x.key === c.key)) list.push(c);
  return list;
}

/** The model a candidate stands for, rebuilt from the run's own snapshot. */
export function candidateModel(run: StoredRun, c: CandidateResult): EconomyModel {
  const r: OptimizationResult = run.result;
  if (r.best && c.key === r.best.key && r.bestModel) return r.bestModel;
  const specs = r.variableIds.map((id) => run.problem.variables.find((v) => v.id === id)!);
  return applyValues(run.snapshot.model, specs.map((s) => s.target), c.values);
}
