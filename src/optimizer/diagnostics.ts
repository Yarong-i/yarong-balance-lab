import { simulate } from '../engine/index.ts';
import { scenarioModel } from './evaluate.ts';
import type { SearchSpace } from './optimizer.ts';
import type { CandidateDiagnostics, CandidateResult, OptimizationProblem } from './types.ts';

export function emptyDiagnostics(): CandidateDiagnostics {
  return { atBoundary: [], inertFacilities: [], neverPurchased: [], noPaybackBeforeGoal: [] };
}

/**
 * Checks the recommended settings for signs of a "good score, broken economy"
 * candidate that the loss function cannot see. Purely informational: it never
 * changes the ranking.
 */
export function diagnoseCandidate(problem: OptimizationProblem, space: SearchSpace, best: CandidateResult): CandidateDiagnostics {
  const d = emptyDiagnostics();
  space.specs.forEach((s, i) => {
    const domain = space.domains[i]!;
    if (domain.length < 2) return;
    const v = best.values[i]!;
    if (v === domain[0] || v === domain[domain.length - 1]) d.atBoundary.push(s.id);
  });

  const model = space.model(best.genes);
  const inert = (inc: number, mul: number) => inc === 0 && mul === 1;
  model.facilities.forEach((f, i) => {
    const o = problem.baseModel.facilities[i]!;
    if (inert(f.incomePerLevel, f.multiplierPerLevel) && !inert(o.incomePerLevel, o.multiplierPerLevel)) d.inertFacilities.push(f.id);
  });

  const used = new Set(problem.targets.map((t) => t.scenarioId));
  for (const s of problem.scenarios) {
    if (!used.has(s.id)) continue;
    const r = simulate(scenarioModel(model, s.incomeMultiplier), {
      strategy: s.strategy,
      seed: s.seed,
      recordMode: 'summary',
      ...(s.maxEvents !== undefined ? { maxEvents: s.maxEvents } : {}),
    }).summary;
    if (!r.goalReached) continue;
    for (const f of r.facilities) {
      if (f.purchaseCount === 0) d.neverPurchased.push({ scenarioId: s.id, facilityId: f.facilityId });
      else if (f.firstPaybackSeconds !== null && f.firstPurchaseTime !== null && f.firstPurchaseTime + f.firstPaybackSeconds > r.totalSeconds) {
        d.noPaybackBeforeGoal.push({ scenarioId: s.id, facilityId: f.facilityId, paybackSeconds: f.firstPaybackSeconds, totalSeconds: r.totalSeconds });
      }
    }
  }
  return d;
}
