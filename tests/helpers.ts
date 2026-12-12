import type { EconomyModel, FacilityDef } from '../src/engine/index.ts';

export function facility(id: string, overrides: Partial<FacilityDef> = {}): FacilityDef {
  return {
    id,
    name: id,
    baseCost: 100,
    costGrowth: 1,
    maxLevel: 1,
    incomePerLevel: 10,
    multiplierPerLevel: 1,
    prerequisites: [],
    purchasable: true,
    ...overrides,
  };
}

export function model(overrides: {
  base?: Partial<EconomyModel['base']>;
  rebirth?: Partial<EconomyModel['rebirth']>;
  facilities?: FacilityDef[];
  id?: string;
} = {}): EconomyModel {
  return {
    schemaVersion: 1,
    id: overrides.id ?? 'test-model',
    name: 'Test',
    description: '',
    base: {
      startingCurrency: 0,
      baseIncomePerSecond: 10,
      incomeMultiplier: 1,
      maxSimulationSeconds: 100_000,
      targetRebirths: 1,
      ...overrides.base,
    },
    facilities: overrides.facilities ?? [facility('a')],
    rebirth: {
      firstCost: 1_000,
      costGrowth: 1,
      bonusPerRebirth: 1,
      resetCurrency: true,
      resetFacilities: true,
      ...overrides.rebirth,
    },
  };
}
