/**
 * P1.5 — Differential Evolution module and GA duplicate avoidance.
 * See docs/ALGORITHM_REVIEW.md §3–4.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIFFERENTIAL, OPTIMIZATION_PRESETS, runOptimization, type OptimizationProblem } from '../src/optimizer/index.ts';

const V1 = OPTIMIZATION_PRESETS.find((p) => p.id === 'v1-single')!.problem;
const V2 = OPTIMIZATION_PRESETS.find((p) => p.id === 'v2-multi')!.problem;

describe('differential evolution', () => {
  it('original configuration is in generation 0', () => {
    const r = runOptimization(V2, { algorithm: 'differential', maxEvaluations: 1, seed: 3 });
    expect(r.evaluations).toBe(1);
    expect(r.terminationReason).toBe('budget-exhausted');
    expect(r.best!.key).toBe(r.original!.key);
  });

  it('random, GA and DE start from the same initial candidates for the same seed', () => {
    // Original + the first 4 draws of the shared seeded stream (TOP_N = 5).
    const keys = (algorithm: 'random' | 'genetic' | 'differential') =>
      runOptimization(V2, { algorithm, seed: 21, maxEvaluations: 5 })
        .top.map((c) => c.key)
        .sort();
    const r = keys('random');
    expect(r).toHaveLength(5);
    expect(keys('genetic')).toEqual(r);
    expect(keys('differential')).toEqual(r);
  });

  it('every trial is rounded onto the grid; settings are clamped (NP ≥ 4)', () => {
    const r = runOptimization(V2, {
      algorithm: 'differential',
      seed: 4,
      maxEvaluations: 300,
      differential: { populationSize: 1, F: 0.9, CR: 0.1, generations: 200, patience: 0 },
    });
    expect(r.evaluations).toBeLessThanOrEqual(300);
    const specs = V2.variables.filter((v) => v.enabled);
    for (const c of r.top)
      c.values.forEach((v, i) => {
        const s = specs[i]!;
        expect(v).toBeGreaterThanOrEqual(s.min);
        expect(v).toBeLessThanOrEqual(s.max);
        expect(Math.abs((v - s.min) / s.step - Math.round((v - s.min) / s.step))).toBeLessThan(1e-9);
      });
    // NP clamped to 4 → history has generations + 1 points at most
    expect(r.history[0]!.evaluations).toBeLessThanOrEqual(4);
  });

  it('small space: reaches the proven optimum and is then labelled as such', () => {
    const ex = runOptimization(V1, { algorithm: 'exhaustive' });
    const de = runOptimization(V1, { algorithm: 'differential', seed: 1, differential: { generations: 200, patience: 0 } });
    expect(de.best!.key).toBe(ex.best!.key);
  });

  it('no enabled variables: evaluates only the original and stops', () => {
    const p: OptimizationProblem = { ...V1, variables: V1.variables.map((v) => ({ ...v, enabled: false })) };
    const r = runOptimization(p, { algorithm: 'differential', seed: 1 });
    expect(r.evaluations).toBe(1);
    expect(r.best!.key).toBe(r.original!.key);
  });

  it('defaults are documented values', () => {
    expect(DEFAULT_DIFFERENTIAL.F).toBeGreaterThan(0);
    expect(DEFAULT_DIFFERENTIAL.CR).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_DIFFERENTIAL.CR).toBeLessThanOrEqual(1);
    expect(DEFAULT_DIFFERENTIAL.populationSize).toBeGreaterThanOrEqual(4);
  });
});

describe('GA duplicate avoidance (option)', () => {
  it('reduces cache hits for the same number of generations and stays reproducible', () => {
    const run = (avoidDuplicates: boolean) =>
      runOptimization(V2, { algorithm: 'genetic', seed: 3, genetic: { generations: 30, patience: 0, avoidDuplicates } });
    const off = run(false);
    const on = run(true);
    expect(on.cacheHits).toBeLessThan(off.cacheHits);
    expect(on.evaluations).toBeGreaterThan(off.evaluations);
    expect({ ...run(true), elapsedMs: 0 }).toEqual({ ...on, elapsedMs: 0 });
  });

  it('default is off: P1 behaviour is unchanged', () => {
    const a = runOptimization(V2, { algorithm: 'genetic', seed: 3, maxEvaluations: 400 });
    const b = runOptimization(V2, { algorithm: 'genetic', seed: 3, maxEvaluations: 400, genetic: { avoidDuplicates: false } });
    expect({ ...a, elapsedMs: 0 }).toEqual({ ...b, elapsedMs: 0 });
  });
});
