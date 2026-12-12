import { describe, expect, it } from 'vitest';
import { scrapInspiredExample, serializeModel } from '../src/engine/index.ts';
import {
  applyValues,
  buildDomain,
  compareCandidates,
  detectConflicts,
  evaluateModel,
  OPTIMIZATION_PRESETS,
  runOptimization,
  targetDistance,
  V2_KNOWN,
  validateProblem,
  type CandidateResult,
  type Evaluation,
  type OptimizationProblem,
  type OptimizationResult,
  type Target,
} from '../src/optimizer/index.ts';

const preset = (id: string) => OPTIMIZATION_PRESETS.find((p) => p.id === id)!;
const V1 = preset('v1-single').problem;
const V2 = preset('v2-multi').problem;
const V3 = preset('v3-infeasible').problem;
const V4 = preset('v4-players').problem;
const base = scrapInspiredExample.model;
const noChange = { changeDistance: 0, changedCount: 0 };
const value = (r: OptimizationResult, id: string) => r.changes.find((c) => c.variableId === id)!.recommended;
const strip = (r: OptimizationResult) => ({ ...r, elapsedMs: 0 });

function target(over: Partial<Target>): Target {
  return {
    id: 't',
    scenarioId: 'ordered',
    metric: { kind: 'rebirthCumulativeTime', rebirth: 1 },
    type: 'atMost',
    value: 100,
    required: false,
    weight: 1,
    scale: 1,
    ...over,
  };
}
function problemWith(targets: Target[], over: Partial<OptimizationProblem> = {}): OptimizationProblem {
  return { ...V1, targets, ...over };
}

// ---------------------------------------------------------------------------
describe('evaluation function', () => {
  it('distance is 0 inside the interval and measured to the nearest bound outside', () => {
    const range = target({ type: 'range', min: 10, max: 20 });
    expect(targetDistance(range, 15)).toBe(0);
    expect(targetDistance(range, 10)).toBe(0);
    expect(targetDistance(range, 7)).toBe(3);
    expect(targetDistance(range, 26)).toBe(6);
    expect(targetDistance(target({ type: 'atLeast', value: 5 }), 2)).toBe(3);
    expect(targetDistance(target({ type: 'atMost', value: 5 }), 9)).toBe(4);
    expect(targetDistance(target({ type: 'equal', value: 5, tolerance: 1 }), 6.5)).toBe(0.5);
    expect(targetDistance(target({ type: 'equal', value: 5 }), 5 + 1e-12)).toBe(0); // float tolerance
  });

  it('normalised error = distance / scale; loss = Σ w e² / Σ w (literal check)', () => {
    // first rebirth of the unmodified sample = 79.567594 s
    const p = problemWith([
      target({ id: 'a', type: 'atMost', value: 69.567594, scale: 5, weight: 1 }), // distance ≈ 10 → e ≈ 2
      target({ id: 'b', type: 'atLeast', value: 89.567594, scale: 10, weight: 3 }), // distance ≈ 10 → e ≈ 1
    ]);
    const e = evaluateModel(p, base, noChange);
    expect(e.targets.map((t) => t.status)).toEqual(['ok', 'ok']);
    expect(e.targets[0]!.normalizedError).toBeCloseTo(2, 5);
    expect(e.targets[1]!.normalizedError).toBeCloseTo(1, 5);
    expect(e.totalLoss).toBeCloseTo((1 * 4 + 3 * 1) / 4, 5);
    expect(e.requiredLoss).toBe(0); // no required targets
    expect(e.allSatisfied).toBe(false);
  });

  it('a missing metric (facility never bought) is penalised and never satisfied', () => {
    const p = problemWith(
      [target({ metric: { kind: 'facilityFirstPurchase', facilityId: 'final-unit' }, type: 'atLeast', value: 0, required: true })],
      { scenarios: [{ id: 'ordered', name: 'x', strategy: { type: 'ordered', plan: [{ facilityId: 'compressor', level: 1 }] } }] },
    );
    const e = evaluateModel(p, base, noChange);
    expect(e.targets[0]).toMatchObject({ status: 'missing', satisfied: false });
    expect(e.requiredSatisfied).toBe(false);
    expect(e.totalLoss).toBeGreaterThanOrEqual(1e12);
  });

  it('an incomplete run (time limit) is penalised even if its metric would look perfect', () => {
    const short = { ...base, base: { ...base.base, maxSimulationSeconds: 100 } }; // 3rd rebirth needs 154 s
    const p = problemWith([target({ type: 'atMost', value: 1e9, required: true })]);
    const e = evaluateModel(p, short, noChange);
    expect(e.targets[0]).toMatchObject({ status: 'incomplete-run', satisfied: false });
    expect(e.targets[0]!.value).toBeCloseTo(79.567594, 5); // measured, but not trusted
    // more progress → smaller (but still huge) penalty
    const shorter = { ...base, base: { ...base.base, maxSimulationSeconds: 50 } };
    expect(evaluateModel(p, shorter, noChange).totalLoss).toBeGreaterThan(e.totalLoss);
    expect(e.totalLoss).toBeGreaterThan(1e12);
  });

  it('a failed simulation is the worst status', () => {
    const p = problemWith([target({ required: true })]);
    const broken = { ...base, facilities: base.facilities.map((f) => ({ ...f, multiplierPerLevel: 1e200 })) };
    const e = evaluateModel(p, broken, noChange);
    expect(e.targets[0]!.status).toBe('error');
    expect(e.targets[0]!.normalizedError).toBe(3e6);
  });

  it('real measurements are capped below every penalty', () => {
    const p = problemWith([target({ type: 'atMost', value: 0, scale: 1e-9 })]);
    const e = evaluateModel(p, base, noChange);
    expect(e.targets[0]!.status).toBe('ok');
    expect(e.targets[0]!.normalizedError).toBe(1e5);
  });

  it('candidate order: required met → required loss → total loss → change → key', () => {
    const ev = (o: Partial<Evaluation>): Evaluation => ({
      targets: [],
      scenarios: [],
      requiredSatisfied: false,
      allSatisfied: false,
      requiredLoss: 0,
      totalLoss: 0,
      changeDistance: 0,
      changedCount: 0,
      computationError: false,
      ...o,
    });
    const c = (key: string, o: Partial<Evaluation>): CandidateResult => ({ key, genes: [], values: [], evaluation: ev(o) });
    const list = [
      c('f', { requiredSatisfied: false, requiredLoss: 1, totalLoss: 0.1 }),
      c('e', { requiredSatisfied: false, requiredLoss: 0.5, totalLoss: 9 }),
      c('d', { requiredSatisfied: true, totalLoss: 2 }),
      c('c', { requiredSatisfied: true, allSatisfied: true, totalLoss: 0, changeDistance: 0.5, changedCount: 1 }),
      c('b', { requiredSatisfied: true, allSatisfied: true, totalLoss: 0, changeDistance: 0.2, changedCount: 2 }),
      c('a', { requiredSatisfied: true, allSatisfied: true, totalLoss: 0, changeDistance: 0.2, changedCount: 2 }),
    ];
    expect([...list].sort(compareCandidates).map((x) => x.key)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});

// ---------------------------------------------------------------------------
describe('variables', () => {
  it('domain follows min + k·step with float-clean values', () => {
    const d = buildDomain({ id: 'x', target: { kind: 'baseIncome' }, enabled: true, min: 1.2, max: 2.0, step: 0.1, integer: false }, 1.6);
    expect(d).toEqual([1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2]);
    expect(d).toContain(1.6);
  });

  it('includes an off-grid original that lies inside the range', () => {
    const d = buildDomain({ id: 'x', target: { kind: 'baseIncome' }, enabled: true, min: 0, max: 30, step: 10, integer: true }, 17);
    expect(d).toEqual([0, 10, 17, 20, 30]);
  });

  it('applyValues copies only what changes and never mutates the input', () => {
    const before = serializeModel(base);
    const m = applyValues(base, [{ kind: 'facility', facilityId: 'sorter', field: 'baseCost' }], [720]);
    expect(serializeModel(base)).toBe(before);
    expect(m.facilities[1]!.baseCost).toBe(720);
    const restored = { ...m, facilities: m.facilities.map((f) => (f.id === 'sorter' ? { ...f, baseCost: 480 } : f)) };
    expect(serializeModel(restored)).toBe(before);
  });
});

describe('problem validation and conflict detection', () => {
  it('reports bad variables, scenarios and targets', () => {
    const v = structuredClone(V1);
    const sorter = v.variables.find((x) => x.id === 'sorter.baseCost')!;
    sorter.min = 900;
    sorter.max = 100;
    v.variables.find((x) => x.id === 'compressor.costGrowth')!.enabled = true;
    v.variables.find((x) => x.id === 'compressor.costGrowth')!.min = 0.5;
    v.variables.find((x) => x.id === 'furnace.baseCost')!.enabled = true;
    v.variables.find((x) => x.id === 'furnace.baseCost')!.step = 0;
    v.targets.push(
      target({ id: 'bad1', scenarioId: 'nope' }),
      target({ id: 'bad2', metric: { kind: 'rebirthCycleTime', rebirth: 9 } }),
      target({ id: 'bad3', weight: 0, scale: 0 }),
      target({ id: 'bad4', type: 'range', min: 5, max: 1 }),
    );
    const codes = validateProblem(v).map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining(['min-above-max', 'below-engine-limit', 'out-of-range', 'unknown-scenario']),
    );
    expect(validateProblem(V1)).toEqual([]);
    expect(runOptimization(v, { algorithm: 'exhaustive' }).terminationReason).toBe('invalid-problem');
  });

  it('detects contradictory required targets on the same metric (check 3)', () => {
    const c = detectConflicts(V3);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ code: 'empty-interval', targetIds: ['fast', 'slow'] });
  });

  it('detects negative bounds, integer gaps and cycle > cumulative; ignores optional targets', () => {
    const c = detectConflicts(
      problemWith([
        target({ id: 'neg', type: 'atMost', value: -1, required: true }),
        target({ id: 'gap', metric: { kind: 'purchaseCount' }, type: 'range', min: 2.2, max: 2.8, required: true }),
        target({ id: 'cyc', metric: { kind: 'rebirthCycleTime', rebirth: 2 }, type: 'atLeast', value: 50, required: true }),
        target({ id: 'cum', metric: { kind: 'rebirthCumulativeTime', rebirth: 2 }, type: 'atMost', value: 40, required: true }),
        target({ id: 'opt1', type: 'atMost', value: 10 }),
        target({ id: 'opt2', type: 'atLeast', value: 90 }),
      ]),
    );
    expect(c.map((x) => x.code).sort()).toEqual(['cycle-exceeds-cumulative', 'integer-gap', 'metric-bound']);
  });
});

// ---------------------------------------------------------------------------
describe('check 1 — single variable, exhaustive', () => {
  const r = runOptimization(V1, { algorithm: 'exhaustive' });

  it('finds sorter cost 720 with zero loss and proves it within the grid', () => {
    expect(r.totalCombinations).toBe(73);
    expect(r.evaluations).toBe(73);
    expect(value(r, 'sorter.baseCost')).toBe(720);
    expect(r.best!.evaluation.totalLoss).toBe(0);
    expect(r.best!.evaluation.targets[0]!.value).toBeCloseTo(89.5675936493, 9);
    expect(r).toMatchObject({ proven: true, outcome: 'optimal-in-space', terminationReason: 'completed' });
    expect(r.original!.evaluation.targets[0]!.value).toBeCloseTo(79.5675936493, 9);
  });

  it('only the enabled value changes; the original model is preserved', () => {
    const expected = applyValues(base, [{ kind: 'facility', facilityId: 'sorter', field: 'baseCost' }], [720]);
    expect(serializeModel(r.bestModel!)).toBe(serializeModel(expected));
    expect(V1.baseModel.facilities[1]!.baseCost).toBe(480);
    expect(r.changes).toEqual([{ variableId: 'sorter.baseCost', label: 'sorter.baseCost', original: 480, recommended: 720, changed: true }]);
  });

  it('top candidates are distinct and ordered', () => {
    expect(r.top).toHaveLength(5);
    expect(new Set(r.top.map((c) => c.key)).size).toBe(5);
    for (let i = 1; i < r.top.length; i++) expect(compareCandidates(r.top[i - 1]!, r.top[i]!)).toBeLessThan(0);
    expect(r.top.slice(1, 3).map((c) => c.values[0]).sort()).toEqual([710, 730]);
  });
});

describe('check 2 — five variables', () => {
  const ex = runOptimization(V2, { algorithm: 'exhaustive' });

  it('exhaustive search reaches zero loss at the known setting', () => {
    expect(ex.totalCombinations).toBe(7 * 7 * 9 * 7 * 9);
    expect(ex.best!.evaluation.totalLoss).toBe(0);
    expect(ex.outcome).toBe('optimal-in-space');
    // Any zero-loss answer is accepted; the known one must be among them.
    const known = ex.changes.map((c) => V2_KNOWN[c.variableId as keyof typeof V2_KNOWN]);
    const zero = ex.top.filter((c) => c.evaluation.totalLoss === 0);
    expect(zero.some((c) => c.values.every((v, i) => v === known[i]))).toBe(true);
  });

  for (const algorithm of ['random', 'genetic', 'differential'] as const) {
    it(`${algorithm}: budget, grid and range respected; reproducible; labelled as searched best`, () => {
      const settings = { algorithm, seed: 11, maxEvaluations: 600, genetic: { generations: 1000, patience: 0 }, differential: { generations: 1000, patience: 0 } };
      const a = runOptimization(V2, settings);
      const b = runOptimization(V2, settings);
      expect(strip(a)).toEqual(strip(b));
      expect(a.evaluations).toBeLessThanOrEqual(600);
      expect(a.candidateRequests).toBe(a.evaluations + a.cacheHits);
      expect(a.proven).toBe(false);
      expect(a.outcome).not.toBe('optimal-in-space');
      const specs = V2.variables.filter((v) => v.enabled);
      for (const c of [...a.top, a.best!]) {
        c.values.forEach((v, i) => {
          const s = specs[i]!;
          expect(v).toBeGreaterThanOrEqual(s.min);
          expect(v).toBeLessThanOrEqual(s.max);
          const k = (v - s.min) / s.step;
          expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-9);
        });
      }
      expect(compareCandidates(a.best!, a.original!)).toBeLessThanOrEqual(0);
      // history: best never gets worse
      for (let i = 1; i < a.history.length; i++) {
        const p = a.history[i - 1]!;
        const q = a.history[i]!;
        if (p.bestRequiredSatisfied === q.bestRequiredSatisfied && !q.bestRequiredSatisfied) {
          expect(q.bestRequiredLoss).toBeLessThanOrEqual(p.bestRequiredLoss);
        }
      }
      const other = runOptimization(V2, { ...settings, seed: 12 });
      expect(other.top.map((c) => c.key)).not.toEqual(a.top.map((c) => c.key));
    });
  }

  it('genetic: original configuration is in the initial population', () => {
    const r = runOptimization(V2, { algorithm: 'genetic', maxEvaluations: 1, seed: 3 });
    expect(r.evaluations).toBe(1);
    expect(r.terminationReason).toBe('budget-exhausted');
    expect(r.best!.key).toBe(r.original!.key);
    expect(r.changes.every((c) => !c.changed)).toBe(true);
  });

  it('genetic: duplicate candidates are served from the cache and counted separately', () => {
    const r = runOptimization(V1, { algorithm: 'genetic', seed: 1, genetic: { generations: 30, patience: 0 } });
    expect(r.evaluations).toBe(73); // whole space, so nothing is simulated twice
    expect(r.cacheHits).toBe(100 * 31 - 73 + 1); // +1: original evaluated before generation 0
    expect(r.proven).toBe(true);
  });

  it('genetic: early stop after `patience` generations without improvement', () => {
    const r = runOptimization(V1, { algorithm: 'genetic', seed: 1, genetic: { patience: 3 } });
    expect(r.terminationReason).toBe('early-stop');
    expect(r.history.length).toBeLessThan(101);
  });
});

describe('limits, cancellation, infeasibility and player types', () => {
  it('exhaustive search is blocked above the combination limit, before any evaluation', () => {
    const r = runOptimization(V2, { algorithm: 'exhaustive', maxCombinations: 10_000 });
    expect(r.terminationReason).toBe('too-many-combinations');
    expect(r.totalCombinations).toBe(27_783);
    expect(r.evaluations).toBe(0);
    expect(r.issues[0]!.code).toBe('too-many-combinations');
  });

  it('cancellation stops the run and keeps the best so far, unproven', () => {
    let polls = 0;
    const r = runOptimization(V2, { algorithm: 'exhaustive' }, { shouldStop: () => ++polls > 50 });
    expect(r.terminationReason).toBe('cancelled');
    expect(r.evaluations).toBe(50);
    expect(r.proven).toBe(false);
    expect(r.best).not.toBeNull();
  });

  it('check 3 — impossible targets are never reported as met', () => {
    for (const algorithm of ['exhaustive', 'random', 'genetic', 'differential'] as const) {
      const r = runOptimization(V3, { algorithm, seed: 5 });
      expect(r.outcome).toBe('infeasible-targets');
      expect(r.conflicts[0]!.code).toBe('empty-interval');
      for (const c of [r.best!, ...r.top]) {
        expect(c.evaluation.requiredSatisfied).toBe(false);
        expect(c.evaluation.targets.every((t) => t.satisfied)).toBe(false);
      }
    }
  });

  it('check 4 — ×1 and ×2 players are simulated separately and judged together', () => {
    const r = runOptimization(V4, { algorithm: 'exhaustive' });
    expect(value(r, 'sorter.baseCost')).toBe(690);
    expect(r.outcome).toBe('optimal-in-space');
    const [casual, boosted] = r.best!.evaluation.targets;
    expect(casual!.value).toBeCloseTo(79.5675936493 + 210 / 24, 9);
    expect(boosted!.value).toBeCloseTo(casual!.value! / 2, 9);
    expect(r.best!.evaluation.scenarios.map((s) => s.scenarioId)).toEqual(['casual', 'boosted']);
    // Every qualifying cost 690–730 has zero loss; 740 does not.
    const zero = r.top.filter((c) => c.evaluation.totalLoss === 0).map((c) => c.values[0]);
    expect(zero).toEqual([690, 700, 710, 720, 730]);
    // Dropping the ×2 player changes the answer: the original already meets "×1 ≤ 90 s".
    const casualOnly = runOptimization({ ...V4, targets: V4.targets.slice(0, 1) }, { algorithm: 'exhaustive' });
    expect(value(casualOnly, 'sorter.baseCost')).toBe(480);
  });

  it('the problem object is never mutated by a run', () => {
    const before = JSON.stringify(V2);
    runOptimization(V2, { algorithm: 'genetic', seed: 2, maxEvaluations: 200 });
    expect(JSON.stringify(V2)).toBe(before);
  });
});
