import type { Evaluator, SearchSpace } from './optimizer.ts';
import type { HistoryPoint, OptimizerSettings } from './types.ts';

/** State shared by every search algorithm during one run. */
export interface AlgoContext {
  space: SearchSpace;
  ev: Evaluator;
  rng: () => number;
  history: HistoryPoint[];
  progress: (iteration: number, doneWork: number, plannedWork: number | null) => void;
  settings: OptimizerSettings;
}

export function recordHistory(ctx: AlgoContext, iteration: number): void {
  const b = ctx.ev.best;
  if (!b) return;
  ctx.history.push({
    iteration,
    evaluations: ctx.ev.evaluations,
    bestTotalLoss: b.evaluation.totalLoss,
    bestRequiredLoss: b.evaluation.requiredLoss,
    bestRequiredSatisfied: b.evaluation.requiredSatisfied,
  });
}

/**
 * One uniformly random candidate. Random search, GA and DE all draw their
 * initial random candidates through this function in the same order, so with
 * the same seed their first (n − 1) random candidates are identical.
 */
export function randomGenes(ctx: AlgoContext): number[] {
  return ctx.space.domains.map((d) => Math.floor(ctx.rng() * d.length));
}
