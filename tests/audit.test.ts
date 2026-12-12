/**
 * P1.5 engine audit — reproduction tests written BEFORE the fixes.
 * Each block names the audited concern; see docs/ALGORITHM_REVIEW.md §2.
 */
import { describe, expect, it } from 'vitest';
import {
  compareCandidates,
  evaluateModel,
  OPTIMIZATION_PRESETS,
  runOptimization,
  SearchSpace,
  type CandidateResult,
  type OptimizationProblem,
} from '../src/optimizer/index.ts';
import { facility, model } from './helpers.ts';

const V2 = OPTIMIZATION_PRESETS.find((p) => p.id === 'v2-multi')!.problem;
const V4 = OPTIMIZATION_PRESETS.find((p) => p.id === 'v4-players')!.problem;

function candidate(problem: OptimizationProblem, genes: number[]): CandidateResult {
  const sp = new SearchSpace(problem);
  return { key: genes.join(','), genes, values: sp.values(genes), evaluation: evaluateModel(problem, sp.model(genes), sp.change(genes)) };
}

// A tiny economy whose income overflows for large multipliers.
function overflowProblem(): OptimizationProblem {
  const m = model({
    base: { targetRebirths: 1 },
    facilities: [facility('amp', { baseCost: 10, maxLevel: 3, incomePerLevel: 0, multiplierPerLevel: 2 })],
    rebirth: { firstCost: 1e6 },
  });
  return {
    baseModel: m,
    variables: [
      { id: 'amp.mult', target: { kind: 'facility', facilityId: 'amp', field: 'multiplierPerLevel' }, enabled: true, min: 1, max: 1e200, step: 5e199, integer: false },
    ],
    scenarios: [{ id: 's', name: 's', strategy: { type: 'cheapest' } }],
    targets: [{ id: 'fast', scenarioId: 's', metric: { kind: 'goalTime' }, type: 'atMost', value: 1e-6, required: true, weight: 1, scale: 1 }],
  };
}

describe('audit: floating-point noise must not override the smaller-change rule', () => {
  it('two check-2 candidates with mathematically equal loss: the smaller change wins', () => {
    // Found by scanning all 27,783 candidates: losses differ only in the last digits.
    const a = candidate(V2, [6, 5, 0, 2, 6]); // change 1.667
    const b = candidate(V2, [6, 3, 2, 2, 6]); // change 1.000
    const rel = Math.abs(a.evaluation.totalLoss - b.evaluation.totalLoss) / b.evaluation.totalLoss;
    expect(rel).toBeGreaterThan(0);
    expect(rel).toBeLessThan(1e-12);
    expect(b.evaluation.changeDistance).toBeLessThan(a.evaluation.changeDistance);
    expect(compareCandidates(b, a)).toBeLessThan(0);
  });
});

describe('audit: computation errors must not produce proven verdicts', () => {
  it('exhaustive search with overflowing candidates is not reported as proven infeasible', () => {
    const r = runOptimization(overflowProblem(), { algorithm: 'exhaustive' });
    expect(r.evaluations).toBe(r.totalCombinations);
    expect(r.errorEvaluations).toBeGreaterThan(0);
    expect(r.proven).toBe(false);
    expect(r.outcome).toBe('inconclusive');
  });

  it('a run stopped by the event cap is a computation error, not a slow economy', () => {
    const p: OptimizationProblem = { ...V4, scenarios: V4.scenarios.map((s) => ({ ...s, maxEvents: 3 })) };
    const e = evaluateModel(p, p.baseModel, { changeDistance: 0, changedCount: 0 });
    expect(e.scenarios[0]!.endReason).toBe('event-limit');
    expect(e.targets.every((t) => t.status === 'error')).toBe(true);
  });
});

describe('audit: scenarios are never mixed up', () => {
  it('opposite bounds on the same metric in DIFFERENT scenarios are not a conflict', () => {
    const r = runOptimization(V4, { algorithm: 'exhaustive' });
    expect(r.conflicts).toEqual([]);
    const [casual, boosted] = r.best!.evaluation.targets;
    expect(casual!.targetId).toBe('casual-first');
    expect(boosted!.targetId).toBe('boosted-first');
    expect(boosted!.value).toBeCloseTo(casual!.value! / 2, 9);
  });
});

describe('audit: reproducibility does not depend on observers', () => {
  it('progress callbacks, stop polling and a cloned problem give identical results', () => {
    const s = { algorithm: 'genetic' as const, seed: 9, maxEvaluations: 400 };
    const plain = runOptimization(V2, s);
    const observed = runOptimization(structuredClone(V2), s, { onProgress: () => undefined, shouldStop: () => false });
    expect({ ...observed, elapsedMs: 0 }).toEqual({ ...plain, elapsedMs: 0 });
  });
});

describe('audit: extreme candidates are flagged', () => {
  it('reports variables at a range boundary and facilities that add no income', () => {
    const p: OptimizationProblem = structuredClone(OPTIMIZATION_PRESETS[0]!.problem);
    const inc = p.variables.find((v) => v.id === 'compressor.incomePerLevel')!;
    Object.assign(inc, { enabled: true, min: 0, max: 10, step: 1 });
    const mul = p.variables.find((v) => v.id === 'compressor.multiplierPerLevel')!;
    Object.assign(mul, { enabled: true, min: 1, max: 2, step: 0.1 });
    // Force the degenerate corner: compressor contributes nothing.
    p.variables.find((v) => v.id === 'sorter.baseCost')!.enabled = false;
    p.targets = [{ id: 'slow', scenarioId: 'ordered', metric: { kind: 'rebirthCumulativeTime', rebirth: 1 }, type: 'atLeast', value: 200, required: true, weight: 1, scale: 10 }];
    const r = runOptimization(p, { algorithm: 'exhaustive' });
    expect(r.changes.map((c) => c.recommended)).toEqual([0, 1]);
    expect(r.diagnostics.atBoundary.sort()).toEqual(['compressor.incomePerLevel', 'compressor.multiplierPerLevel']);
    expect(r.diagnostics.inertFacilities).toEqual(['compressor']);
  });
});
