/**
 * P1.5 benchmark problem suite (docs/BENCHMARK_RESULTS.md §1).
 *
 * Every problem is built the same way: a known ("planted") setting is simulated and
 * its metrics become the targets, so at least one zero-loss candidate exists.
 * Exceptions are marked: `conflict` and `flat` use designer-style targets instead.
 *
 *  - set 'tuning'     : used ONLY to choose GA / DE hyper-parameters.
 *  - set 'evaluation' : used ONLY for the final comparison (never seen during tuning).
 *  - size 'small'     : ≤ 100,000 combinations → exhaustive reference = proven optimum.
 *  - size 'large'     : too big to enumerate → reference = best found over all runs
 *                       (zero loss is reachable by construction, minimal change is NOT proven).
 */
import { simulate, type EconomyModel, type FacilityDef, type StrategyConfig } from '../src/engine/index.ts';
import {
  applyValues,
  OPTIMIZATION_PRESETS,
  readMetric,
  scenarioModel,
  type MetricRef,
  type OptimizationProblem,
  type Scenario,
  type Target,
  type VariableSpec,
  type VariableTarget,
} from '../src/optimizer/index.ts';

export interface BenchProblem {
  id: string;
  kind: string;
  set: 'tuning' | 'evaluation';
  size: 'small' | 'large';
  note: string;
  problem: OptimizationProblem;
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function fac(id: string, o: Partial<FacilityDef> = {}): FacilityDef {
  return {
    id,
    name: id,
    baseCost: 100,
    costGrowth: 1,
    maxLevel: 1,
    incomePerLevel: 0,
    multiplierPerLevel: 1,
    prerequisites: [],
    purchasable: true,
    ...o,
  };
}

function mdl(id: string, facilities: FacilityDef[], o: { base?: Partial<EconomyModel['base']>; rebirth?: Partial<EconomyModel['rebirth']> } = {}): EconomyModel {
  return {
    schemaVersion: 1,
    id,
    name: id,
    description: 'benchmark',
    base: { startingCurrency: 0, baseIncomePerSecond: 5, incomeMultiplier: 1, maxSimulationSeconds: 1e6, targetRebirths: 1, ...o.base },
    facilities,
    rebirth: { firstCost: 10_000, costGrowth: 1, bonusPerRebirth: 0.5, resetCurrency: true, resetFacilities: true, ...o.rebirth },
  };
}

type Range = [min: number, max: number, step: number, integer?: boolean];
const f = (facilityId: string, field: 'baseCost' | 'costGrowth' | 'incomePerLevel' | 'multiplierPerLevel'): VariableTarget => ({ kind: 'facility', facilityId, field });
const rb = (field: 'firstCost' | 'costGrowth' | 'bonusPerRebirth'): VariableTarget => ({ kind: 'rebirth', field });

function vars(spec: Array<[string, VariableTarget, Range]>): VariableSpec[] {
  return spec.map(([id, target, [min, max, step, integer]]) => ({ id, target, enabled: true, min, max, step, integer: integer ?? false }));
}

const sc = (id: string, strategy: StrategyConfig, incomeMultiplier?: number): Scenario => ({ id, name: id, strategy, incomeMultiplier });

interface TargetSpec {
  id: string;
  scenarioId: string;
  metric: MetricRef;
  required?: boolean;
  weight?: number;
  /** Relative scale: scale = rel × planted value (default 0.01 → 1 % deviation = error 1). */
  rel?: number;
}

/** Simulate the planted values and turn the listed metrics into `equal` targets. */
function planted(baseModel: EconomyModel, variables: VariableSpec[], scenarios: Scenario[], known: number[], specs: TargetSpec[]): OptimizationProblem {
  const m = applyValues(baseModel, variables.map((v) => v.target), known);
  const targets: Target[] = specs.map((t) => {
    const s = scenarios.find((x) => x.id === t.scenarioId)!;
    const sim = simulate(scenarioModel(m, s.incomeMultiplier), { strategy: s.strategy, seed: s.seed });
    if (sim.summary.endReason !== 'goal-reached') throw new Error(`planted setting does not reach the goal (${t.id}: ${sim.summary.endReason})`);
    const value = readMetric(sim.summary, t.metric);
    if (value === null) throw new Error(`planted metric missing: ${t.id}`);
    return {
      id: t.id,
      scenarioId: t.scenarioId,
      metric: t.metric,
      type: 'equal',
      value,
      required: t.required ?? true,
      weight: t.weight ?? 1,
      scale: Math.max(1e-6, Math.abs(value) * (t.rel ?? 0.01)),
    };
  });
  return { baseModel, variables, scenarios, targets };
}

const cheapest: StrategyConfig = { type: 'cheapest' };
const efficiency: StrategyConfig = { type: 'efficiency' };
const goal: MetricRef = { kind: 'goalTime' };
const cyc = (n: number): MetricRef => ({ kind: 'rebirthCycleTime', rebirth: n });
const first = (facilityId: string): MetricRef => ({ kind: 'facilityFirstPurchase', facilityId });

// ---------------------------------------------------------------------------
// Problems
// ---------------------------------------------------------------------------

/** 1. Linear growth: flat income per level, cost growth 1 (no exponential terms). */
function linear(): BenchProblem {
  const model = mdl('linear', [fac('a', { baseCost: 50, maxLevel: 10, incomePerLevel: 3 }), fac('b', { baseCost: 300, maxLevel: 10, incomePerLevel: 12 })], {
    rebirth: { firstCost: 8000 },
  });
  const v = vars([
    ['baseIncome', { kind: 'baseIncome' }, [1, 20, 1, true]],
    ['a.income', f('a', 'incomePerLevel'), [1, 20, 1, true]],
    ['b.income', f('b', 'incomePerLevel'), [5, 40, 1, true]],
  ]);
  const s = [sc('p', cheapest)];
  return {
    id: 'B01-linear',
    kind: 'linear growth',
    set: 'evaluation',
    size: 'small',
    note: '3 integer variables, costGrowth 1; planted (7, 4, 18).',
    problem: planted(model, v, s, [7, 4, 18], [
      { id: 'goal', scenarioId: 'p', metric: goal },
      { id: 'b-first', scenarioId: 'p', metric: first('b') },
    ]),
  };
}

/** 2. Exponential cost: many levels with geometric prices; the growth rates are the variables. */
function expCost(): BenchProblem {
  const model = mdl('exp', [
    fac('miner', { baseCost: 15, costGrowth: 1.15, maxLevel: 40, incomePerLevel: 1 }),
    fac('drill', { baseCost: 200, costGrowth: 1.15, maxLevel: 30, incomePerLevel: 9 }),
    fac('plant', { baseCost: 2500, costGrowth: 1.15, maxLevel: 20, incomePerLevel: 60 }),
  ], { base: { baseIncomePerSecond: 2 }, rebirth: { firstCost: 1e5 } });
  const v = vars([
    ['miner.growth', f('miner', 'costGrowth'), [1.05, 1.5, 0.025]],
    ['drill.growth', f('drill', 'costGrowth'), [1.05, 1.5, 0.025]],
    ['plant.growth', f('plant', 'costGrowth'), [1.05, 1.5, 0.025]],
  ]);
  const s = [sc('p', cheapest)];
  return {
    id: 'B02-expcost',
    kind: 'exponential cost',
    set: 'evaluation',
    size: 'small',
    note: 'cost = base × g^level for 3 tiers, g ∈ [1.05, 1.5]; planted (1.125, 1.2, 1.3).',
    problem: planted(model, v, s, [1.125, 1.2, 1.3], [
      { id: 'goal', scenarioId: 'p', metric: goal },
      { id: 'purchases', scenarioId: 'p', metric: { kind: 'purchaseCount' } },
    ]),
  };
}

/** 3. Branching purchases: four independent branches, the efficiency strategy chooses among them. */
function branching(): BenchProblem {
  const model = mdl('branch', [
    fac('n', { baseCost: 100, costGrowth: 1.3, maxLevel: 8, incomePerLevel: 4 }),
    fac('e', { baseCost: 120, costGrowth: 1.3, maxLevel: 8, incomePerLevel: 5 }),
    fac('s', { baseCost: 400, costGrowth: 1.3, maxLevel: 8, incomePerLevel: 14 }),
    fac('w', { baseCost: 900, costGrowth: 1.3, maxLevel: 8, incomePerLevel: 30 }),
  ], { rebirth: { firstCost: 30_000 } });
  const v = vars([
    ['n.cost', f('n', 'baseCost'), [50, 500, 50, true]],
    ['e.cost', f('e', 'baseCost'), [50, 500, 50, true]],
    ['s.cost', f('s', 'baseCost'), [200, 2000, 200, true]],
    ['w.cost', f('w', 'baseCost'), [500, 5000, 500, true]],
  ]);
  const s = [sc('p', efficiency)];
  return {
    id: 'B03-branching',
    kind: 'branching purchases',
    set: 'evaluation',
    size: 'small',
    note: '4 parallel branches, efficiency strategy; order of purchases depends on all prices.',
    problem: planted(model, v, s, [150, 250, 600, 2000], [
      { id: 'goal', scenarioId: 'p', metric: goal },
      { id: 's-first', scenarioId: 'p', metric: first('s') },
      { id: 'w-first', scenarioId: 'p', metric: first('w') },
    ]),
  };
}

/** 4. Complex prerequisites: a DAG (a → b, a → c, b+c → d, d → e). */
function prereq(): BenchProblem {
  const model = mdl('prereq', [
    fac('a', { baseCost: 50, costGrowth: 1.2, maxLevel: 5, incomePerLevel: 3 }),
    fac('b', { baseCost: 300, costGrowth: 1.2, maxLevel: 5, incomePerLevel: 10, prerequisites: [{ facilityId: 'a', level: 3 }] }),
    fac('c', { baseCost: 400, costGrowth: 1.2, maxLevel: 5, incomePerLevel: 12, prerequisites: [{ facilityId: 'a', level: 5 }] }),
    fac('d', { baseCost: 2000, costGrowth: 1.2, maxLevel: 3, multiplierPerLevel: 1.5, prerequisites: [{ facilityId: 'b', level: 2 }, { facilityId: 'c', level: 2 }] }),
    fac('e', { baseCost: 6000, costGrowth: 1, maxLevel: 1, incomePerLevel: 100, prerequisites: [{ facilityId: 'd', level: 3 }] }),
  ], { rebirth: { firstCost: 40_000 } });
  const v = vars([
    ['b.cost', f('b', 'baseCost'), [100, 1000, 100, true]],
    ['c.cost', f('c', 'baseCost'), [100, 1000, 100, true]],
    ['d.mult', f('d', 'multiplierPerLevel'), [1.1, 2.0, 0.1]],
    ['e.cost', f('e', 'baseCost'), [2000, 12000, 1000, true]],
  ]);
  const s = [sc('p', cheapest)];
  return {
    id: 'B04-prereq',
    kind: 'complex prerequisites',
    set: 'evaluation',
    size: 'small',
    note: 'DAG a→b, a→c, (b,c)→d, d→e; targets on deep unlock times.',
    problem: planted(model, v, s, [500, 700, 1.4, 8000], [
      { id: 'd-first', scenarioId: 'p', metric: first('d') },
      { id: 'e-first', scenarioId: 'p', metric: first('e') },
      { id: 'goal', scenarioId: 'p', metric: goal },
    ]),
  };
}

/** 5. Rebirth bonus accumulation: five rebirths, the bonus compounds into later cycles. */
function rebirth(): BenchProblem {
  const model = mdl('rebirth', [
    fac('x', { baseCost: 40, costGrowth: 1.25, maxLevel: 10, incomePerLevel: 4 }),
    fac('y', { baseCost: 500, costGrowth: 1.25, maxLevel: 10, incomePerLevel: 25 }),
  ], { base: { targetRebirths: 5 }, rebirth: { firstCost: 5000, costGrowth: 2, bonusPerRebirth: 0.5 } });
  const v = vars([
    ['rb.first', rb('firstCost'), [2000, 20000, 1000, true]],
    ['rb.growth', rb('costGrowth'), [1, 3, 0.1]],
    ['rb.bonus', rb('bonusPerRebirth'), [0, 2, 0.1]],
  ]);
  const s = [sc('p', cheapest)];
  return {
    id: 'B05-rebirth',
    kind: 'rebirth bonus accumulation',
    set: 'evaluation',
    size: 'small',
    note: '5 rebirths; cycles 1, 3, 5 depend on first cost × growth^n and 1 + n × bonus.',
    problem: planted(model, v, s, [8000, 1.8, 0.7], [
      { id: 'cycle1', scenarioId: 'p', metric: cyc(1) },
      { id: 'cycle3', scenarioId: 'p', metric: cyc(3) },
      { id: 'cycle5', scenarioId: 'p', metric: cyc(5) },
    ]),
  };
}

/** 6. Free and paying users together: ×1 and ×3 income players on the same economy. */
function players(): BenchProblem {
  const model = mdl('players', [
    fac('a', { baseCost: 60, costGrowth: 1.2, maxLevel: 10, incomePerLevel: 3 }),
    fac('b', { baseCost: 700, costGrowth: 1.2, maxLevel: 10, incomePerLevel: 20 }),
    fac('c', { baseCost: 5000, costGrowth: 1.2, maxLevel: 5, multiplierPerLevel: 1.3 }),
  ], { base: { targetRebirths: 2 }, rebirth: { firstCost: 30_000, costGrowth: 1.5 } });
  const v = vars([
    ['b.cost', f('b', 'baseCost'), [200, 2000, 100, true]],
    ['c.mult', f('c', 'multiplierPerLevel'), [1.0, 2.0, 0.05]],
    ['rb.first', rb('firstCost'), [10_000, 60_000, 5000, true]],
  ]);
  const s = [sc('free', cheapest, 1), sc('paid', cheapest, 3)];
  return {
    id: 'B06-players',
    kind: 'free + paying users',
    set: 'evaluation',
    size: 'small',
    note: 'same economy, ×1 and ×3 players; targets in both scenarios.',
    problem: planted(model, v, s, [900, 1.35, 25_000], [
      { id: 'free-goal', scenarioId: 'free', metric: goal },
      { id: 'free-c', scenarioId: 'free', metric: first('c') },
      { id: 'paid-cycle1', scenarioId: 'paid', metric: cyc(1) },
    ]),
  };
}

/** 7. Multiple optima: two multipliers bought together at t = 0; only their product matters. */
function multiOpt(): BenchProblem {
  const model = mdl('multi', [
    fac('p', { baseCost: 200, maxLevel: 1, multiplierPerLevel: 1 }),
    fac('q', { baseCost: 200, maxLevel: 1, multiplierPerLevel: 1 }),
    fac('r', { baseCost: 1500, maxLevel: 1, incomePerLevel: 40, prerequisites: [{ facilityId: 'p', level: 1 }, { facilityId: 'q', level: 1 }] }),
  ], { base: { startingCurrency: 400, baseIncomePerSecond: 10 }, rebirth: { firstCost: 12_000 } });
  const v = vars([
    ['p.mult', f('p', 'multiplierPerLevel'), [1.0, 2.0, 0.1]],
    ['q.mult', f('q', 'multiplierPerLevel'), [1.0, 2.0, 0.1]],
    ['r.cost', f('r', 'baseCost'), [500, 3000, 100, true]],
  ]);
  const s = [sc('p', { type: 'ordered', plan: [{ facilityId: 'p', level: 1 }, { facilityId: 'q', level: 1 }, { facilityId: 'r', level: 1 }] })];
  return {
    id: 'B07-multiopt',
    kind: 'multiple optima',
    set: 'evaluation',
    size: 'small',
    note: 'p and q bought at t = 0, income ∝ p.mult × q.mult: (1.0, 1.8), (1.2, 1.5), (1.5, 1.2), (1.8, 1.0) all hit the targets exactly.',
    problem: planted(model, v, s, [1.2, 1.5, 1500], [
      { id: 'goal', scenarioId: 'p', metric: goal },
      { id: 'r-first', scenarioId: 'p', metric: first('r') },
    ]),
  };
}

/** 8. Optimum on the range boundary: the planted setting sits on max of two variables. */
function boundary(): BenchProblem {
  const model = mdl('boundary', [
    fac('a', { baseCost: 80, costGrowth: 1.2, maxLevel: 8, incomePerLevel: 5 }),
    fac('b', { baseCost: 900, costGrowth: 1.2, maxLevel: 8, incomePerLevel: 30 }),
  ], { base: { targetRebirths: 2 }, rebirth: { firstCost: 20_000, costGrowth: 1.5 } });
  const v = vars([
    ['a.growth', f('a', 'costGrowth'), [1.0, 1.4, 0.02]],
    ['b.income', f('b', 'incomePerLevel'), [10, 50, 2, true]],
    ['rb.bonus', rb('bonusPerRebirth'), [0, 1, 0.05]],
  ]);
  const s = [sc('p', cheapest)];
  return {
    id: 'B08-boundary',
    kind: 'optimum at range boundary',
    set: 'evaluation',
    size: 'small',
    note: 'planted (1.4, 50, 0.3): two of three variables at their max.',
    problem: planted(model, v, s, [1.4, 50, 0.3], [
      { id: 'cycle1', scenarioId: 'p', metric: cyc(1) },
      { id: 'cycle2', scenarioId: 'p', metric: cyc(2) },
      { id: 'b-first', scenarioId: 'p', metric: first('b') },
    ]),
  };
}

/** 9. Wide flat region: a loose `range` target is met by a large plateau; the smallest change must win. */
function flat(): BenchProblem {
  const model = mdl('flat', [
    fac('a', { baseCost: 50, costGrowth: 1.15, maxLevel: 15, incomePerLevel: 2 }),
    fac('b', { baseCost: 600, costGrowth: 1.15, maxLevel: 10, incomePerLevel: 15 }),
    fac('c', { baseCost: 4000, costGrowth: 1.15, maxLevel: 5, multiplierPerLevel: 1.2 }),
  ], { base: { baseIncomePerSecond: 2 }, rebirth: { firstCost: 50_000 } });
  const v = vars([
    ['a.cost', f('a', 'baseCost'), [10, 200, 10, true]],
    ['b.cost', f('b', 'baseCost'), [100, 2000, 100, true]],
    ['c.mult', f('c', 'multiplierPerLevel'), [1.0, 2.0, 0.05]],
  ]);
  const s = [sc('p', cheapest)];
  return {
    id: 'B09-flat',
    kind: 'wide flat region',
    set: 'evaluation',
    size: 'small',
    note: 'goal time in [0.55, 0.8] × original (required): many zero-loss candidates, decided by the smallest change.',
    problem: (() => {
      const g = readMetric(simulate(model, { strategy: cheapest }).summary, goal)!;
      return {
        baseModel: model,
        variables: v,
        scenarios: s,
        targets: [{ id: 'goal-band', scenarioId: 'p', metric: goal, type: 'range', min: 0.55 * g, max: 0.8 * g, required: true, weight: 1, scale: 0.05 * g }],
      } satisfies OptimizationProblem;
    })(),
  };
}

/** 10. Conflicting targets: optional targets that pull in opposite directions (no zero-loss point). */
function conflict(): BenchProblem {
  const model = mdl('conflict', [
    fac('a', { baseCost: 60, costGrowth: 1.2, maxLevel: 10, incomePerLevel: 3 }),
    fac('b', { baseCost: 800, costGrowth: 1.2, maxLevel: 10, incomePerLevel: 25 }),
  ], { rebirth: { firstCost: 25_000 } });
  const v = vars([
    ['a.income', f('a', 'incomePerLevel'), [1, 10, 1, true]],
    ['b.cost', f('b', 'baseCost'), [200, 2000, 100, true]],
    ['b.income', f('b', 'incomePerLevel'), [5, 50, 5, true]],
  ]);
  const s = [sc('p', cheapest)];
  const g = simulate(model, { strategy: cheapest }).summary;
  const goal0 = readMetric(g, goal)!;
  const b0 = readMetric(g, first('b'))!;
  return {
    id: 'B10-conflict',
    kind: 'conflicting targets',
    set: 'evaluation',
    size: 'small',
    note: '"finish 40 % faster" vs "unlock b 50 % later" (both optional, weights 2:1); optimum is a compromise.',
    problem: {
      baseModel: model,
      variables: v,
      scenarios: s,
      targets: [
        { id: 'fast', scenarioId: 'p', metric: goal, type: 'atMost', value: 0.6 * goal0, required: false, weight: 2, scale: 0.05 * goal0 },
        { id: 'late-b', scenarioId: 'p', metric: first('b'), type: 'atLeast', value: 1.5 * b0, required: false, weight: 1, scale: 0.05 * b0 },
      ],
    },
  };
}

/** 11. Strategy-dependent results: cheapest-first and efficiency players disagree on what matters. */
function strategy(): BenchProblem {
  const model = mdl('strategy', [
    fac('cheap', { baseCost: 30, costGrowth: 1.3, maxLevel: 12, incomePerLevel: 1 }),
    fac('mid', { baseCost: 400, costGrowth: 1.2, maxLevel: 8, incomePerLevel: 18 }),
    fac('boost', { baseCost: 2500, costGrowth: 1.5, maxLevel: 4, multiplierPerLevel: 1.5 }),
  ], { rebirth: { firstCost: 40_000 } });
  const v = vars([
    ['cheap.income', f('cheap', 'incomePerLevel'), [1, 8, 1, true]],
    ['mid.cost', f('mid', 'baseCost'), [100, 1500, 100, true]],
    ['boost.mult', f('boost', 'multiplierPerLevel'), [1.1, 2.0, 0.1]],
    ['boost.cost', f('boost', 'baseCost'), [1000, 5000, 500, true]],
  ]);
  const s = [sc('cheapest', cheapest), sc('efficient', efficiency)];
  return {
    id: 'B11-strategy',
    kind: 'strategy-dependent results',
    set: 'evaluation',
    size: 'small',
    note: 'same economy, cheapest vs efficiency strategy; targets in both.',
    problem: planted(model, v, s, [3, 600, 1.6, 2000], [
      { id: 'cheap-goal', scenarioId: 'cheapest', metric: goal },
      { id: 'eff-goal', scenarioId: 'efficient', metric: goal },
      { id: 'eff-boost', scenarioId: 'efficient', metric: first('boost') },
    ]),
  };
}

/** L1. Large: the scrap-inspired sample with 8 variables (≈10^8 combinations). */
function large8(): BenchProblem {
  const base = OPTIMIZATION_PRESETS[0]!.problem.baseModel;
  const ordered = OPTIMIZATION_PRESETS[0]!.problem.scenarios[0]!;
  const v = vars([
    ['sorter.cost', f('sorter', 'baseCost'), [240, 960, 40, true]],
    ['furnace.cost', f('furnace', 'baseCost'), [1000, 2500, 100, true]],
    ['final.cost', f('final-unit', 'baseCost'), [2500, 7500, 250, true]],
    ['compressor.mult', f('compressor', 'multiplierPerLevel'), [1.2, 2.0, 0.05]],
    ['sorter.mult', f('sorter', 'multiplierPerLevel'), [1.2, 2.0, 0.05]],
    ['final.mult', f('final-unit', 'multiplierPerLevel'), [1.2, 1.8, 0.05]],
    ['rb.first', rb('firstCost'), [10_000, 60_000, 2000, true]],
    ['rb.bonus', rb('bonusPerRebirth'), [0.4, 1.2, 0.05]],
  ]);
  return {
    id: 'L01-scrap8',
    kind: 'large: 8 variables',
    set: 'evaluation',
    size: 'large',
    note: 'scrap-inspired sample, 8 variables; zero loss reachable by construction, optimum not proven.',
    problem: planted(base, v, [ordered], [720, 1300, 4500, 1.75, 1.5, 1.45, 34_000, 0.9], [
      { id: 'cycle1', scenarioId: 'ordered', metric: cyc(1) },
      { id: 'cycle2', scenarioId: 'ordered', metric: cyc(2) },
      { id: 'cycle3', scenarioId: 'ordered', metric: cyc(3) },
      { id: 'furnace', scenarioId: 'ordered', metric: first('furnace') },
      { id: 'final', scenarioId: 'ordered', metric: first('final-unit') },
    ]),
  };
}

/** L2. Large: rebirth economy with two player types, 7 variables (≈10^9 combinations). */
function large7(): BenchProblem {
  const model = mdl('large7', [
    fac('a', { baseCost: 40, costGrowth: 1.2, maxLevel: 15, incomePerLevel: 3 }),
    fac('b', { baseCost: 500, costGrowth: 1.2, maxLevel: 12, incomePerLevel: 20 }),
    fac('c', { baseCost: 4000, costGrowth: 1.3, maxLevel: 5, multiplierPerLevel: 1.3, prerequisites: [{ facilityId: 'b', level: 3 }] }),
  ], { base: { targetRebirths: 4 }, rebirth: { firstCost: 20_000, costGrowth: 1.6, bonusPerRebirth: 0.5 } });
  const v = vars([
    ['a.growth', f('a', 'costGrowth'), [1.05, 1.5, 0.01]],
    ['b.cost', f('b', 'baseCost'), [100, 2000, 50, true]],
    ['b.income', f('b', 'incomePerLevel'), [5, 60, 1, true]],
    ['c.mult', f('c', 'multiplierPerLevel'), [1.0, 2.0, 0.02]],
    ['rb.first', rb('firstCost'), [5_000, 60_000, 1000, true]],
    ['rb.growth', rb('costGrowth'), [1.0, 3.0, 0.05]],
    ['rb.bonus', rb('bonusPerRebirth'), [0, 2, 0.05]],
  ]);
  const s = [sc('free', cheapest, 1), sc('paid', efficiency, 2)];
  return {
    id: 'L02-rebirth7',
    kind: 'large: 7 variables, 2 players',
    set: 'evaluation',
    size: 'large',
    note: 'rebirth economy, ×1 cheapest + ×2 efficiency players; zero loss reachable, optimum not proven.',
    problem: planted(model, v, s, [1.18, 650, 24, 1.36, 22_000, 1.7, 0.65], [
      { id: 'free-c1', scenarioId: 'free', metric: cyc(1) },
      { id: 'free-c4', scenarioId: 'free', metric: cyc(4) },
      { id: 'paid-goal', scenarioId: 'paid', metric: goal },
      { id: 'paid-c', scenarioId: 'paid', metric: first('c') },
    ]),
  };
}

/** T1. Tuning-only: a 4-variable planted problem on a different economy. */
function tuning1(): BenchProblem {
  const model = mdl('tune', [
    fac('k', { baseCost: 25, costGrowth: 1.18, maxLevel: 12, incomePerLevel: 2 }),
    fac('l', { baseCost: 350, costGrowth: 1.18, maxLevel: 10, incomePerLevel: 16 }),
    fac('m', { baseCost: 3000, costGrowth: 1.4, maxLevel: 4, multiplierPerLevel: 1.4 }),
  ], { base: { targetRebirths: 3 }, rebirth: { firstCost: 15_000, costGrowth: 1.5, bonusPerRebirth: 0.6 } });
  const v = vars([
    ['l.cost', f('l', 'baseCost'), [150, 1050, 100, true]],
    ['m.mult', f('m', 'multiplierPerLevel'), [1.0, 2.0, 0.05]],
    ['rb.growth', rb('costGrowth'), [1.0, 2.5, 0.1]],
    ['rb.bonus', rb('bonusPerRebirth'), [0, 1.5, 0.1]],
  ]);
  const s = [sc('p', cheapest)];
  return {
    id: 'T01-tune',
    kind: 'tuning: mixed',
    set: 'tuning',
    size: 'small',
    note: 'tuning only; planted (450, 1.5, 1.7, 0.8).',
    problem: planted(model, v, s, [450, 1.5, 1.7, 0.8], [
      { id: 'cycle1', scenarioId: 'p', metric: cyc(1) },
      { id: 'cycle3', scenarioId: 'p', metric: cyc(3) },
      { id: 'm-first', scenarioId: 'p', metric: first('m') },
    ]),
  };
}

export function benchProblems(): BenchProblem[] {
  const v2 = OPTIMIZATION_PRESETS.find((p) => p.id === 'v2-multi')!;
  return [
    { id: 'T00-v2', kind: 'tuning: preset check 2', set: 'tuning', size: 'small', note: 'P1 verification problem 2 (27,783 combinations).', problem: v2.problem },
    tuning1(),
    linear(),
    expCost(),
    branching(),
    prereq(),
    rebirth(),
    players(),
    multiOpt(),
    boundary(),
    flat(),
    conflict(),
    strategy(),
    large8(),
    large7(),
  ];
}
