import type { EconomyModel, ValidationIssue } from './types.ts';
import { validateModel } from './validation.ts';

export type ParseResult =
  | { ok: true; model: EconomyModel; issues: [] }
  | { ok: false; model: null; issues: ValidationIssue[] };

/**
 * Serialises a model to JSON with a fixed key order, so the same model always
 * produces byte-identical text (useful for diffs, hashing and caching).
 */
export function serializeModel(model: EconomyModel): string {
  const ordered: EconomyModel = {
    schemaVersion: model.schemaVersion,
    id: model.id,
    name: model.name,
    description: model.description,
    base: {
      startingCurrency: model.base.startingCurrency,
      baseIncomePerSecond: model.base.baseIncomePerSecond,
      incomeMultiplier: model.base.incomeMultiplier,
      maxSimulationSeconds: model.base.maxSimulationSeconds,
      targetRebirths: model.base.targetRebirths,
    },
    facilities: model.facilities.map((f) => ({
      id: f.id,
      name: f.name,
      baseCost: f.baseCost,
      costGrowth: f.costGrowth,
      maxLevel: f.maxLevel,
      incomePerLevel: f.incomePerLevel,
      multiplierPerLevel: f.multiplierPerLevel,
      prerequisites: f.prerequisites.map((p) => ({ facilityId: p.facilityId, level: p.level })),
      purchasable: f.purchasable,
    })),
    rebirth: {
      firstCost: model.rebirth.firstCost,
      costGrowth: model.rebirth.costGrowth,
      bonusPerRebirth: model.rebirth.bonusPerRebirth,
      resetCurrency: model.rebirth.resetCurrency,
      resetFacilities: model.rebirth.resetFacilities,
    },
  };
  return JSON.stringify(ordered, null, 2);
}

/** Parses and fully validates JSON text. Never throws. */
export function parseModel(json: string): ParseResult {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (e) {
    return {
      ok: false,
      model: null,
      issues: [{ path: '$', code: 'invalid-json', message: `Invalid JSON: ${(e as Error).message}` }],
    };
  }
  const issues = validateModel(value);
  if (issues.length > 0) return { ok: false, model: null, issues };
  // Re-serialise to drop unknown keys and detach from the parsed object.
  return { ok: true, model: JSON.parse(serializeModel(value as EconomyModel)) as EconomyModel, issues: [] };
}

/** Deep copy through the canonical JSON form. */
export function cloneModel(model: EconomyModel): EconomyModel {
  return JSON.parse(serializeModel(model)) as EconomyModel;
}
