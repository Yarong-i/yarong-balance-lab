import type { EconomyModel, PlanStep } from './types.ts';

/**
 * Example scenarios. These are data only: the engine has no knowledge of
 * them. Every number below is a hypothetical value chosen for demonstration.
 */
export interface ExampleScenario {
  id: string;
  title: { ko: string; en: string };
  note: { ko: string; en: string };
  model: EconomyModel;
  /** Default plan for the 'ordered' strategy. */
  orderedPlan: PlanStep[];
}

const HOUR = 3600;

/**
 * Hypothetical model that borrows only part of the *structure* of a scrap-
 * factory-style idle game (a linear chain of one-time machines and a fixed
 * rebirth requirement). Not a reproduction of any real game's rules.
 * Flat incomes were not specified in the brief and are invented here; the brief's ×1.6/×1.5 are income multipliers.
 */
export const scrapInspiredExample: ExampleScenario = {
  id: 'scrap-inspired',
  title: {
    ko: '폐품 공장 구조 참고 가상 예제',
    en: 'Scrap-factory-inspired sample (hypothetical)',
  },
  note: {
    ko: '폐품 공장의 일부 구조(순차 해금되는 1회성 설비, 고정 환생 비용)만 참고한 가상 모델입니다. 실제 게임의 규칙이나 수치를 재현한 것이 아니며, 설비별 고정 생산량(+5/+20/+60/+150)은 임의로 정한 값입니다. 수익 배율 ×1.6/×1.6/×1.6/×1.5는 레벨마다 복리로 적용됩니다. 최대 레벨이 1이라 가격 증가 배율은 결과에 영향이 없으므로 1로 둡니다.',
    en: 'A hypothetical model that borrows only part of a scrap-factory structure (one-time machines unlocked in sequence, fixed rebirth cost). It does not reproduce any real game. Flat incomes (+5/+20/+60/+150) were invented for this sample; income multipliers ×1.6/×1.6/×1.6/×1.5 compound per level. Max level is 1, so cost growth has no effect and is set to 1.',
  },
  model: {
    schemaVersion: 1,
    id: 'scrap-inspired',
    name: 'Scrap-factory-inspired sample (hypothetical)',
    description: 'Hypothetical sample. Linear one-time facility chain (flat income + compounding multipliers), flat rebirth requirement, +80% income per rebirth.',
    base: {
      startingCurrency: 0,
      baseIncomePerSecond: 10,
      incomeMultiplier: 1,
      maxSimulationSeconds: 24 * HOUR,
      targetRebirths: 3,
    },
    facilities: [
      {
        id: 'compressor',
        name: '압축기 / Compressor',
        baseCost: 70,
        costGrowth: 1,
        maxLevel: 1,
        incomePerLevel: 5,
        multiplierPerLevel: 1.6,
        prerequisites: [],
        purchasable: true,
      },
      {
        id: 'sorter',
        name: '분류기 / Sorter',
        baseCost: 480,
        costGrowth: 1,
        maxLevel: 1,
        incomePerLevel: 20,
        multiplierPerLevel: 1.6,
        prerequisites: [{ facilityId: 'compressor', level: 1 }],
        purchasable: true,
      },
      {
        id: 'furnace',
        name: '용광로 / Furnace',
        baseCost: 1750,
        costGrowth: 1,
        maxLevel: 1,
        incomePerLevel: 60,
        multiplierPerLevel: 1.6,
        prerequisites: [{ facilityId: 'sorter', level: 1 }],
        purchasable: true,
      },
      {
        id: 'final-unit',
        name: '최종 설비 / Final unit',
        baseCost: 5100,
        costGrowth: 1,
        maxLevel: 1,
        incomePerLevel: 150,
        multiplierPerLevel: 1.5,
        prerequisites: [{ facilityId: 'furnace', level: 1 }],
        purchasable: true,
      },
    ],
    rebirth: {
      firstCost: 30_000,
      costGrowth: 1,
      bonusPerRebirth: 0.8,
      resetCurrency: true,
      resetFacilities: true,
    },
  },
  orderedPlan: [
    { facilityId: 'compressor', level: 1 },
    { facilityId: 'sorter', level: 1 },
    { facilityId: 'furnace', level: 1 },
    { facilityId: 'final-unit', level: 1 },
  ],
};

/**
 * Branching model designed so that the strategies make visibly different
 * choices: a cheap linear upgrade with weak scaling, a mid-tier producer, a
 * compounding multiplier gated behind a prerequisite, and an expensive
 * one-time doubler that is only worth it early in a cycle.
 */
export const branchingExample: ExampleScenario = {
  id: 'branching-tycoon',
  title: {
    ko: '분기형 가상 타이쿤',
    en: 'Branching tycoon (hypothetical)',
  },
  note: {
    ko: '값싼 노점(선형), 중급 공방, 선행 조건이 있는 복리 배율 공장, 비싼 1회성 물류센터(×2)로 구성된 가상 모델입니다. 구매 전략에 따라 구매 순서와 환생 시간이 달라지도록 설계했습니다. 지정 순서형의 기본 계획은 "노점 20 → 공방 10 → 공장 3 → 물류센터 → 공장 6"입니다.',
    en: 'Hypothetical model with a cheap linear stall, a mid-tier workshop, a compounding factory gated by a prerequisite and an expensive one-time ×2 logistics hub. Built so the strategies diverge. Default ordered plan: stall 20 → workshop 10 → factory 3 → logistics hub → factory 6.',
  },
  model: {
    schemaVersion: 1,
    id: 'branching-tycoon',
    name: 'Branching tycoon (hypothetical)',
    description: 'Hypothetical sample designed so that purchase strategies lead to different outcomes.',
    base: {
      startingCurrency: 0,
      baseIncomePerSecond: 2,
      incomeMultiplier: 1,
      maxSimulationSeconds: 7 * 24 * HOUR,
      targetRebirths: 3,
    },
    facilities: [
      {
        id: 'stall',
        name: '노점 / Stall',
        baseCost: 15,
        costGrowth: 1.15,
        maxLevel: 100,
        incomePerLevel: 1,
        multiplierPerLevel: 1,
        prerequisites: [],
        purchasable: true,
      },
      {
        id: 'workshop',
        name: '공방 / Workshop',
        baseCost: 250,
        costGrowth: 1.25,
        maxLevel: 25,
        incomePerLevel: 12,
        multiplierPerLevel: 1,
        prerequisites: [],
        purchasable: true,
      },
      {
        id: 'factory',
        name: '공장 / Factory',
        baseCost: 4_000,
        costGrowth: 1.6,
        maxLevel: 10,
        incomePerLevel: 0,
        multiplierPerLevel: 1.3,
        prerequisites: [{ facilityId: 'workshop', level: 5 }],
        purchasable: true,
      },
      {
        id: 'logistics',
        name: '물류센터 / Logistics hub',
        baseCost: 60_000,
        costGrowth: 1,
        maxLevel: 1,
        incomePerLevel: 0,
        multiplierPerLevel: 2,
        prerequisites: [{ facilityId: 'stall', level: 20 }],
        purchasable: true,
      },
    ],
    rebirth: {
      firstCost: 500_000,
      costGrowth: 2.5,
      bonusPerRebirth: 0.5,
      resetCurrency: true,
      resetFacilities: true,
    },
  },
  orderedPlan: [
    { facilityId: 'stall', level: 20 },
    { facilityId: 'workshop', level: 10 },
    { facilityId: 'factory', level: 3 },
    { facilityId: 'logistics', level: 1 },
    { facilityId: 'factory', level: 6 },
  ],
};

export const EXAMPLES: readonly ExampleScenario[] = [scrapInspiredExample, branchingExample];
