import { scrapInspiredExample, simulate, type EconomyModel } from '../engine/index.ts';
import { readMetric, scenarioModel } from './evaluate.ts';
import type { MetricRef, OptimizationProblem, Scenario, Target, VariableSpec } from './types.ts';
import { applyValues } from './variables.ts';

/**
 * Independent verification problems. All use the P0 scrap-inspired sample and
 * the ordered strategy (compressor → sorter → furnace → final unit).
 */
export interface OptimizationPreset {
  id: string;
  title: { ko: string; en: string };
  note: { ko: string; en: string };
  problem: OptimizationProblem;
  /** Expected answer, when known by hand. */
  expected?: Record<string, number>;
}

const base = scrapInspiredExample.model;
const ordered: Scenario = { id: 'ordered', name: 'Ordered plan ×1', strategy: { type: 'ordered', plan: scrapInspiredExample.orderedPlan } };

const fixed = (id: string, target: VariableSpec['target'], min: number, max: number, step: number, integer = false): VariableSpec => ({
  id,
  target,
  enabled: false,
  min,
  max,
  step,
  integer,
});

/** Every variable kind the brief lists, all disabled; presets enable a subset. */
function allVariables(model: EconomyModel): VariableSpec[] {
  const vars: VariableSpec[] = [fixed('baseIncome', { kind: 'baseIncome' }, 1, 50, 1, true)];
  for (const f of model.facilities) {
    vars.push(
      fixed(`${f.id}.baseCost`, { kind: 'facility', facilityId: f.id, field: 'baseCost' }, Math.max(10, Math.round(f.baseCost / 2)), f.baseCost * 2, 10, true),
      fixed(`${f.id}.costGrowth`, { kind: 'facility', facilityId: f.id, field: 'costGrowth' }, 1, 2, 0.05),
      fixed(`${f.id}.incomePerLevel`, { kind: 'facility', facilityId: f.id, field: 'incomePerLevel' }, 0, f.incomePerLevel * 2, 1, true),
      fixed(`${f.id}.multiplierPerLevel`, { kind: 'facility', facilityId: f.id, field: 'multiplierPerLevel' }, 1, 2, 0.1),
    );
  }
  vars.push(
    fixed('rebirth.firstCost', { kind: 'rebirth', field: 'firstCost' }, 10_000, 60_000, 1_000, true),
    fixed('rebirth.costGrowth', { kind: 'rebirth', field: 'costGrowth' }, 1, 3, 0.1),
    fixed('rebirth.bonusPerRebirth', { kind: 'rebirth', field: 'bonusPerRebirth' }, 0, 2, 0.1),
  );
  return vars;
}

function enable(vars: VariableSpec[], id: string, range: Pick<VariableSpec, 'min' | 'max' | 'step' | 'integer'>): void {
  const v = vars.find((x) => x.id === id);
  if (!v) throw new Error(`no variable ${id}`);
  Object.assign(v, range, { enabled: true });
}

// --- Verification 1: single variable ---------------------------------------
function verification1(): OptimizationPreset {
  const variables = allVariables(base);
  enable(variables, 'sorter.baseCost', { min: 240, max: 960, step: 10, integer: true });
  return {
    id: 'v1-single',
    title: { ko: '검증 1 — 단일 변수 (분류기 가격)', en: 'Check 1 — single variable (sorter cost)' },
    note: {
      ko: '분류기 최초 가격만 240~960(단위 10)에서 변경합니다. 첫 환생 목표는 89.5675936493초입니다. 480 → 720으로 올리면 직전 생산량이 초당 24이므로 첫 환생이 정확히 10초 늦어지고, 기대 정답은 720입니다.',
      en: 'Only the sorter base cost may change (240–960, step 10). Target: first rebirth at 89.5675936493 s. 480 → 720 adds exactly 10 s at 24 C/s, so the expected answer is 720.',
    },
    problem: {
      baseModel: base,
      variables,
      scenarios: [ordered],
      targets: [
        {
          id: 'first-rebirth',
          scenarioId: 'ordered',
          metric: { kind: 'rebirthCumulativeTime', rebirth: 1 },
          type: 'equal',
          value: 89.5675936493,
          required: true,
          weight: 1,
          scale: 1,
        },
      ],
    },
    expected: { 'sorter.baseCost': 720 },
  };
}

// --- Verification 2: multi-variable, targets generated from a known setting -
export const V2_KNOWN = {
  'sorter.baseCost': 720,
  'furnace.baseCost': 1250,
  'compressor.multiplierPerLevel': 1.8,
  'final-unit.multiplierPerLevel': 1.4,
  'rebirth.bonusPerRebirth': 1.0,
} as const;

function verification2(): OptimizationPreset {
  const variables = allVariables(base);
  enable(variables, 'sorter.baseCost', { min: 240, max: 960, step: 120, integer: true });
  enable(variables, 'furnace.baseCost', { min: 1000, max: 2500, step: 250, integer: true });
  enable(variables, 'compressor.multiplierPerLevel', { min: 1.2, max: 2.0, step: 0.1, integer: false });
  enable(variables, 'final-unit.multiplierPerLevel', { min: 1.2, max: 1.8, step: 0.1, integer: false });
  enable(variables, 'rebirth.bonusPerRebirth', { min: 0.4, max: 1.2, step: 0.1, integer: false });

  // Generate target values by simulating the known setting.
  const ids = Object.keys(V2_KNOWN) as Array<keyof typeof V2_KNOWN>;
  const known = applyValues(
    base,
    ids.map((id) => variables.find((v) => v.id === id)!.target),
    ids.map((id) => V2_KNOWN[id]),
  );
  const summary = simulate(scenarioModel(known, ordered.incomeMultiplier), { strategy: ordered.strategy }).summary;
  const metrics: Array<[string, MetricRef]> = [
    ['cycle-1', { kind: 'rebirthCycleTime', rebirth: 1 }],
    ['cycle-2', { kind: 'rebirthCycleTime', rebirth: 2 }],
    ['cycle-3', { kind: 'rebirthCycleTime', rebirth: 3 }],
    ['furnace-first', { kind: 'facilityFirstPurchase', facilityId: 'furnace' }],
  ];
  const targets: Target[] = metrics.map(([id, metric]) => ({
    id,
    scenarioId: 'ordered',
    metric,
    type: 'equal',
    value: readMetric(summary, metric)!,
    required: true,
    weight: 1,
    scale: 1,
  }));
  return {
    id: 'v2-multi',
    title: { ko: '검증 2 — 다중 변수 (5개, 27,783 조합)', en: 'Check 2 — five variables (27,783 combinations)' },
    note: {
      ko: '분류기·용광로 가격, 압축기·최종 설비 수익 배율, 환생 보너스를 동시에 변경합니다. 목표값(1~3회차 소요 시간, 용광로 최초 구매 시점)은 알려진 설정(720 / 1250 / ×1.8 / ×1.4 / +100%)을 시뮬레이션해 만들었으므로 손실 0인 정답이 최소 하나 있습니다.',
      en: 'Sorter/furnace cost, compressor/final multipliers and rebirth bonus change together. Targets (cycle 1–3 times, furnace first purchase) were generated from a known setting (720 / 1250 / ×1.8 / ×1.4 / +100%), so at least one zero-loss answer exists.',
    },
    problem: { baseModel: base, variables, scenarios: [ordered], targets },
    expected: { ...V2_KNOWN },
  };
}

// --- Verification 3: impossible targets ------------------------------------
function verification3(): OptimizationPreset {
  const variables = allVariables(base);
  enable(variables, 'sorter.baseCost', { min: 240, max: 960, step: 10, integer: true });
  const metric: MetricRef = { kind: 'rebirthCumulativeTime', rebirth: 1 };
  return {
    id: 'v3-infeasible',
    title: { ko: '검증 3 — 충족 불가능한 목표', en: 'Check 3 — impossible targets' },
    note: {
      ko: '같은 첫 환생 시간에 "50초 이하"와 "100초 이상"을 동시에 필수 목표로 둡니다. 실행 전에 충돌로 검출되어야 하며, 어떤 후보도 둘 다 충족했다고 표시되면 안 됩니다.',
      en: 'The same first-rebirth time must be ≤ 50 s and ≥ 100 s (both required). This must be detected up front and no candidate may be shown as meeting both.',
    },
    problem: {
      baseModel: base,
      variables,
      scenarios: [ordered],
      targets: [
        { id: 'fast', scenarioId: 'ordered', metric, type: 'atMost', value: 50, required: true, weight: 1, scale: 10 },
        { id: 'slow', scenarioId: 'ordered', metric, type: 'atLeast', value: 100, required: true, weight: 1, scale: 10 },
      ],
    },
  };
}

// --- Verification 4: two player types evaluated together --------------------
function verification4(): OptimizationPreset {
  const variables = allVariables(base);
  enable(variables, 'sorter.baseCost', { min: 240, max: 960, step: 10, integer: true });
  const metric: MetricRef = { kind: 'rebirthCumulativeTime', rebirth: 1 };
  return {
    id: 'v4-players',
    title: { ko: '검증 4 — 플레이어 유형 동시 평가 (×1, ×2)', en: 'Check 4 — two player types (×1, ×2)' },
    note: {
      ko: '같은 경제 설정을 수익 배율 1배 사용자와 2배 사용자로 각각 시뮬레이션합니다. 목표는 1배 사용자의 첫 환생 90초 이하, 2배 사용자의 첫 환생 44초 이상입니다. 첫 환생 시간은 79.5676 + (가격 − 480)/24이고 2배 사용자는 그 절반이므로, 분류기 가격 690~730이 정답이며 변경이 가장 작은 690이 추천되어야 합니다.',
      en: 'The same economy is simulated for a ×1 and a ×2 income player. Targets: ×1 first rebirth ≤ 90 s, ×2 first rebirth ≥ 44 s. First rebirth = 79.5676 + (cost − 480)/24 and ×2 is half of that, so sorter cost 690–730 qualifies; 690 (smallest change) should be recommended.',
    },
    problem: {
      baseModel: base,
      variables,
      scenarios: [
        { ...ordered, id: 'casual', name: 'Player ×1', incomeMultiplier: 1 },
        { ...ordered, id: 'boosted', name: 'Player ×2', incomeMultiplier: 2 },
      ],
      targets: [
        { id: 'casual-first', scenarioId: 'casual', metric, type: 'atMost', value: 90, required: true, weight: 1, scale: 10 },
        { id: 'boosted-first', scenarioId: 'boosted', metric, type: 'atLeast', value: 44, required: true, weight: 1, scale: 5 },
      ],
    },
    expected: { 'sorter.baseCost': 690 },
  };
}

export const OPTIMIZATION_PRESETS: readonly OptimizationPreset[] = [verification1(), verification2(), verification3(), verification4()];
