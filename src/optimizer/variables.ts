import type { EconomyModel } from '../engine/index.ts';
import type { VariableSpec, VariableTarget } from './types.ts';

/** Largest number of grid values allowed for one variable. */
export const MAX_DOMAIN_SIZE = 1_000_000;

/** Decimal places needed to print `x` exactly-ish (for float-clean grid values). */
function decimals(x: number): number {
  if (Number.isInteger(x)) return 0;
  const s = x.toExponential(12); // e.g. "1.000000000000e-1"
  const [mant, expPart] = s.split('e');
  const exp = Number(expPart);
  const frac = mant!.replace('.', '').replace(/0+$/, '');
  return Math.max(0, frac.length - 1 - exp);
}

export function readValue(model: EconomyModel, target: VariableTarget): number {
  switch (target.kind) {
    case 'baseIncome':
      return model.base.baseIncomePerSecond;
    case 'rebirth':
      return model.rebirth[target.field];
    case 'facility': {
      const f = model.facilities.find((x) => x.id === target.facilityId);
      if (!f) throw new Error(`Unknown facility ${target.facilityId}`);
      return f[target.field];
    }
  }
}

export function variableLabel(target: VariableTarget): string {
  switch (target.kind) {
    case 'baseIncome':
      return 'base.baseIncomePerSecond';
    case 'rebirth':
      return `rebirth.${target.field}`;
    case 'facility':
      return `${target.facilityId}.${target.field}`;
  }
}

/** Stable identity of the model path a variable writes to. */
export function targetKey(target: VariableTarget): string {
  return variableLabel(target);
}

/**
 * Allowed values of a variable, ascending:
 *   { min + k·step | k = 0,1,… and ≤ max }  ∪  { original, if min ≤ original ≤ max }
 * Grid values are rounded to the precision of min/step so 1.2 + 4·0.1 is exactly 1.6.
 */
export function buildDomain(spec: VariableSpec, original: number): number[] {
  const d = Math.max(decimals(spec.min), decimals(spec.step));
  const factor = 10 ** Math.min(d, 12);
  const n = Math.floor((spec.max - spec.min) / spec.step + 1e-9);
  const values = new Set<number>();
  for (let k = 0; k <= n; k++) {
    let v = spec.min + k * spec.step;
    v = Math.round(v * factor) / factor;
    if (v > spec.max + 1e-12) break;
    values.add(spec.integer ? Math.round(v) : v);
  }
  if (original >= spec.min && original <= spec.max && (!spec.integer || Number.isInteger(original))) values.add(original);
  return [...values].sort((a, b) => a - b);
}

export function domainSizeEstimate(spec: VariableSpec): number {
  return Math.floor((spec.max - spec.min) / spec.step + 1e-9) + 2;
}

/**
 * Returns a NEW model with the values written to the given targets. Only the
 * objects on modified paths are copied; the input model is never mutated.
 */
export function applyValues(
  model: EconomyModel,
  targets: readonly VariableTarget[],
  values: readonly number[],
): EconomyModel {
  const base = { ...model.base };
  const rebirth = { ...model.rebirth };
  let facilities = model.facilities;
  let facilitiesCopied = false;
  targets.forEach((t, i) => {
    const v = values[i]!;
    if (t.kind === 'baseIncome') base.baseIncomePerSecond = v;
    else if (t.kind === 'rebirth') rebirth[t.field] = v;
    else {
      if (!facilitiesCopied) {
        facilities = model.facilities.map((f) => ({ ...f }));
        facilitiesCopied = true;
      }
      const f = facilities.find((x) => x.id === t.facilityId)!;
      f[t.field] = v;
    }
  });
  return { ...model, base, rebirth, facilities };
}

/** Engine rule each target must respect (mirrors validateModel). */
export function engineLowerBound(target: VariableTarget): { min: number; exclusive: boolean } {
  switch (target.kind) {
    case 'baseIncome':
      return { min: 0, exclusive: false };
    case 'rebirth':
      if (target.field === 'firstCost') return { min: 0, exclusive: true };
      if (target.field === 'costGrowth') return { min: 1, exclusive: false };
      return { min: 0, exclusive: false };
    case 'facility':
      if (target.field === 'baseCost' || target.field === 'multiplierPerLevel') return { min: 0, exclusive: true };
      if (target.field === 'costGrowth') return { min: 1, exclusive: false };
      return { min: 0, exclusive: false };
  }
}
