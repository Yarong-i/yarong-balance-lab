/** Field rules mirrored from engine/validation.ts (the engine stays the authority: its issues are shown too). */
import { LIMITS } from '../../../engine/index.ts';
import type { NumRule } from '../../ui/controls.tsx';

export type FacilityNumKey = 'baseCost' | 'costGrowth' | 'maxLevel' | 'incomePerLevel' | 'multiplierPerLevel';

export const FACILITY_FIELDS: Array<{ key: FacilityNumKey; rule: NumRule; unit: 'C' | 'Cps' | 'X' | '' }> = [
  { key: 'baseCost', rule: { exclusiveMin: 0 }, unit: 'C' },
  { key: 'costGrowth', rule: { min: 1 }, unit: 'X' },
  { key: 'maxLevel', rule: { integer: true, min: 1, max: LIMITS.maxLevel }, unit: '' },
  { key: 'incomePerLevel', rule: { min: 0 }, unit: 'Cps' },
  { key: 'multiplierPerLevel', rule: { exclusiveMin: 0 }, unit: 'X' },
];

export const PREREQ_LEVEL_RULE: NumRule = { integer: true, min: 1 };

export type BaseField =
  | { group: 'base'; key: 'startingCurrency' | 'baseIncomePerSecond' | 'incomeMultiplier' | 'maxSimulationSeconds' | 'targetRebirths'; rule: NumRule; unit: 'C' | 'Cps' | 'X' | 's' | ''; help: string }
  | { group: 'rebirth'; key: 'firstCost' | 'costGrowth' | 'bonusPerRebirth'; rule: NumRule; unit: 'C' | 'X' | ''; help: string };

export const BASE_FIELDS: BaseField[] = [
  { group: 'base', key: 'baseIncomePerSecond', rule: { min: 0 }, unit: 'Cps', help: 'help.baseIncomePerSecond' },
  { group: 'base', key: 'startingCurrency', rule: { min: 0 }, unit: 'C', help: 'help.startingCurrency' },
  { group: 'base', key: 'incomeMultiplier', rule: { exclusiveMin: 0 }, unit: 'X', help: 'help.incomeMultiplier' },
  { group: 'base', key: 'maxSimulationSeconds', rule: { exclusiveMin: 0 }, unit: 's', help: 'help.maxSimulationSeconds' },
  { group: 'rebirth', key: 'firstCost', rule: { exclusiveMin: 0 }, unit: 'C', help: 'help.firstCost' },
  { group: 'rebirth', key: 'costGrowth', rule: { min: 1 }, unit: 'X', help: 'help.rebirthCostGrowth' },
  { group: 'rebirth', key: 'bonusPerRebirth', rule: { min: 0 }, unit: '', help: 'help.bonusPerRebirth' },
  { group: 'base', key: 'targetRebirths', rule: { integer: true, min: 1, max: LIMITS.maxTargetRebirths }, unit: '', help: 'help.targetRebirths' },
];
