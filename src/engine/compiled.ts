import type { EconomyModel } from './types.ts';

/** Index-based view of a validated model, built once per simulation for speed. */
export interface CompiledModel {
  readonly model: EconomyModel;
  readonly indexOf: ReadonlyMap<string, number>;
  /** prerequisites[i] = list of { index, level } that facility i requires. */
  readonly prerequisites: ReadonlyArray<ReadonlyArray<{ index: number; level: number }>>;
}

export function compileModel(model: EconomyModel): CompiledModel {
  const indexOf = new Map<string, number>();
  model.facilities.forEach((f, i) => indexOf.set(f.id, i));
  const prerequisites = model.facilities.map((f) =>
    f.prerequisites.map((p) => ({ index: indexOf.get(p.facilityId)!, level: p.level })),
  );
  return { model, indexOf, prerequisites };
}

/** All prerequisites of facility i are satisfied by `levels`. */
export function prerequisitesMet(cm: CompiledModel, levels: readonly number[], i: number): boolean {
  for (const p of cm.prerequisites[i]!) {
    if ((levels[p.index] ?? 0) < p.level) return false;
  }
  return true;
}

/** Facility i can be bought right now (ignoring price): purchasable, below max level, prerequisites met. */
export function isAvailable(cm: CompiledModel, levels: readonly number[], i: number): boolean {
  const f = cm.model.facilities[i]!;
  return f.purchasable && (levels[i] ?? 0) < f.maxLevel && prerequisitesMet(cm, levels, i);
}
