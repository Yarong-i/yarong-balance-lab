import type { EconomyModel, FacilityDef, RebirthSettings } from './types.ts';

/**
 * Price (C) of the NEXT level of a facility whose current level is `currentLevel`.
 *   cost(level) = baseCost × costGrowth ^ currentLevel
 * Level 0 → first purchase costs exactly baseCost.
 */
export function facilityCost(
  facility: Pick<FacilityDef, 'baseCost' | 'costGrowth'>,
  currentLevel: number,
): number {
  return facility.baseCost * Math.pow(facility.costGrowth, currentLevel);
}

/** Compounded income multiplier (×) contributed by a facility: multiplierPerLevel ^ level. */
export function facilityMultiplier(
  facility: Pick<FacilityDef, 'multiplierPerLevel'>,
  level: number,
): number {
  return Math.pow(facility.multiplierPerLevel, level);
}

/** Requirement (C) for the next rebirth after `completedRebirths` rebirths: firstCost × costGrowth ^ n. */
export function rebirthCost(rebirth: RebirthSettings, completedRebirths: number): number {
  return rebirth.firstCost * Math.pow(rebirth.costGrowth, completedRebirths);
}

/** Permanent additive rebirth multiplier (×): 1 + rebirthCount × bonusPerRebirth. */
export function rebirthMultiplier(rebirth: RebirthSettings, rebirthCount: number): number {
  return 1 + rebirthCount * rebirth.bonusPerRebirth;
}

/**
 * Income (C/s):
 *   (baseIncome + Σ incomePerLevel_i × level_i)
 *   × Π multiplierPerLevel_i ^ level_i
 *   × (1 + rebirthCount × bonusPerRebirth)
 *   × playerIncomeMultiplier
 *
 * `levels[i]` is the level of `model.facilities[i]`.
 */
export function incomePerSecond(
  model: EconomyModel,
  levels: readonly number[],
  rebirthCount: number,
): number {
  let additive = model.base.baseIncomePerSecond;
  let multiplier = 1;
  const facilities = model.facilities;
  for (let i = 0; i < facilities.length; i++) {
    const level = levels[i] ?? 0;
    if (level === 0) continue;
    const f = facilities[i]!;
    additive += f.incomePerLevel * level;
    if (f.multiplierPerLevel !== 1) multiplier *= Math.pow(f.multiplierPerLevel, level);
  }
  return (
    additive *
    multiplier *
    rebirthMultiplier(model.rebirth, rebirthCount) *
    model.base.incomeMultiplier
  );
}

/**
 * Seconds until `currency` reaches `cost` at constant `income`.
 * 0 if already affordable; Infinity if income ≤ 0 and not affordable.
 */
export function timeToAfford(currency: number, cost: number, income: number): number {
  if (currency >= cost) return 0;
  if (!(income > 0)) return Infinity;
  return (cost - currency) / income;
}
