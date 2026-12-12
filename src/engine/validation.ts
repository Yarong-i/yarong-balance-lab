import { facilityCost, rebirthCost } from './formulas.ts';
import {
  MODEL_SCHEMA_VERSION,
  type EconomyModel,
  type ValidationIssue,
} from './types.ts';

/** Upper bounds that keep runs finite and numbers far from overflow. */
export const LIMITS = {
  maxFacilities: 500,
  maxLevel: 1_000_000,
  maxTargetRebirths: 100_000,
  maxPlanSteps: 10_000,
  maxEvents: 50_000_000,
} as const;

type Rec = Record<string, unknown>;

function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

class Checker {
  readonly issues: ValidationIssue[] = [];

  add(path: string, code: string, message: string): void {
    this.issues.push({ path, code, message });
  }

  /** Finite number check with optional bounds. Returns the number or null. */
  num(
    obj: Rec,
    key: string,
    path: string,
    rule: { min?: number; exclusiveMin?: number; max?: number; integer?: boolean },
  ): number | null {
    const v = obj[key];
    const p = `${path}.${key}`;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.add(p, 'not-finite-number', `${p} must be a finite number.`);
      return null;
    }
    if (rule.integer && !Number.isInteger(v)) {
      this.add(p, 'not-integer', `${p} must be an integer.`);
      return null;
    }
    if (rule.min !== undefined && v < rule.min) {
      this.add(p, 'out-of-range', `${p} must be ≥ ${rule.min} (got ${v}).`);
      return null;
    }
    if (rule.exclusiveMin !== undefined && v <= rule.exclusiveMin) {
      this.add(p, 'out-of-range', `${p} must be > ${rule.exclusiveMin} (got ${v}).`);
      return null;
    }
    if (rule.max !== undefined && v > rule.max) {
      this.add(p, 'out-of-range', `${p} must be ≤ ${rule.max} (got ${v}).`);
      return null;
    }
    return v;
  }

  str(obj: Rec, key: string, path: string, nonEmpty: boolean): string | null {
    const v = obj[key];
    const p = `${path}.${key}`;
    if (typeof v !== 'string') {
      this.add(p, 'not-string', `${p} must be a string.`);
      return null;
    }
    if (nonEmpty && v.trim() === '') {
      this.add(p, 'empty-string', `${p} must not be empty.`);
      return null;
    }
    return v;
  }

  bool(obj: Rec, key: string, path: string): boolean | null {
    const v = obj[key];
    if (typeof v !== 'boolean') {
      this.add(`${path}.${key}`, 'not-boolean', `${path}.${key} must be true or false.`);
      return null;
    }
    return v;
  }

  record(obj: Rec, key: string, path: string): Rec | null {
    const v = obj[key];
    if (!isRecord(v)) {
      this.add(`${path}.${key}`, 'not-object', `${path}.${key} must be an object.`);
      return null;
    }
    return v;
  }
}

/**
 * Validates an untrusted value as an EconomyModel: structure, types, ranges,
 * duplicate ids, unknown / self / circular prerequisites and cost overflow.
 * An empty array means the value can safely be used as an EconomyModel.
 */
export function validateModel(input: unknown): ValidationIssue[] {
  const c = new Checker();
  const root = '$';
  if (!isRecord(input)) {
    c.add(root, 'not-object', 'Model must be a JSON object.');
    return c.issues;
  }
  if (input['schemaVersion'] !== MODEL_SCHEMA_VERSION) {
    c.add(`${root}.schemaVersion`, 'unsupported-schema', `schemaVersion must be ${MODEL_SCHEMA_VERSION}.`);
  }
  c.str(input, 'id', root, true);
  c.str(input, 'name', root, false);
  c.str(input, 'description', root, false);

  // --- base -----------------------------------------------------------------
  const base = c.record(input, 'base', root);
  if (base) {
    const p = `${root}.base`;
    c.num(base, 'startingCurrency', p, { min: 0 });
    c.num(base, 'baseIncomePerSecond', p, { min: 0 });
    c.num(base, 'incomeMultiplier', p, { exclusiveMin: 0 });
    c.num(base, 'maxSimulationSeconds', p, { exclusiveMin: 0 });
    c.num(base, 'targetRebirths', p, { integer: true, min: 1, max: LIMITS.maxTargetRebirths });
  }

  // --- rebirth --------------------------------------------------------------
  const rebirth = c.record(input, 'rebirth', root);
  if (rebirth) {
    const p = `${root}.rebirth`;
    c.num(rebirth, 'firstCost', p, { exclusiveMin: 0 });
    c.num(rebirth, 'costGrowth', p, { min: 1 });
    c.num(rebirth, 'bonusPerRebirth', p, { min: 0 });
    c.bool(rebirth, 'resetCurrency', p);
    c.bool(rebirth, 'resetFacilities', p);
  }

  // --- facilities -----------------------------------------------------------
  const facilities = input['facilities'];
  const ids = new Map<string, number>();
  const prereqEdges: Array<Array<{ id: string; level: number; path: string }>> = [];
  const maxLevels: Array<number | null> = [];
  if (!Array.isArray(facilities)) {
    c.add(`${root}.facilities`, 'not-array', 'facilities must be an array.');
  } else {
    if (facilities.length > LIMITS.maxFacilities) {
      c.add(`${root}.facilities`, 'too-many', `At most ${LIMITS.maxFacilities} facilities are supported.`);
    }
    facilities.forEach((f: unknown, i) => {
      const p = `${root}.facilities[${i}]`;
      prereqEdges.push([]);
      maxLevels.push(null);
      if (!isRecord(f)) {
        c.add(p, 'not-object', `${p} must be an object.`);
        return;
      }
      const id = c.str(f, 'id', p, true);
      if (id !== null) {
        if (ids.has(id)) c.add(`${p}.id`, 'duplicate-id', `Duplicate facility id "${id}".`);
        else ids.set(id, i);
      }
      c.str(f, 'name', p, false);
      const baseCost = c.num(f, 'baseCost', p, { exclusiveMin: 0 });
      const costGrowth = c.num(f, 'costGrowth', p, { min: 1 });
      const maxLevel = c.num(f, 'maxLevel', p, { integer: true, min: 1, max: LIMITS.maxLevel });
      maxLevels[i] = maxLevel;
      c.num(f, 'incomePerLevel', p, { min: 0 });
      c.num(f, 'multiplierPerLevel', p, { exclusiveMin: 0 });
      c.bool(f, 'purchasable', p);
      if (baseCost !== null && costGrowth !== null && maxLevel !== null) {
        if (!Number.isFinite(facilityCost({ baseCost, costGrowth }, maxLevel - 1))) {
          c.add(
            `${p}.costGrowth`,
            'cost-overflow',
            `Cost of the last level overflows the number range (baseCost × costGrowth^(maxLevel−1)).`,
          );
        }
      }
      const pre = f['prerequisites'];
      if (!Array.isArray(pre)) {
        c.add(`${p}.prerequisites`, 'not-array', `${p}.prerequisites must be an array.`);
        return;
      }
      pre.forEach((r: unknown, j) => {
        const rp = `${p}.prerequisites[${j}]`;
        if (!isRecord(r)) {
          c.add(rp, 'not-object', `${rp} must be an object.`);
          return;
        }
        const rid = c.str(r, 'facilityId', rp, true);
        const level = c.num(r, 'level', rp, { integer: true, min: 1 });
        if (rid !== null && level !== null) prereqEdges[i]!.push({ id: rid, level, path: rp });
      });
    });

    // Prerequisite references (needs the full id map).
    prereqEdges.forEach((edges, i) => {
      for (const e of edges) {
        const target = ids.get(e.id);
        if (target === undefined) {
          c.add(`${e.path}.facilityId`, 'unknown-prerequisite', `Unknown prerequisite facility "${e.id}".`);
        } else if (target === i) {
          c.add(`${e.path}.facilityId`, 'self-prerequisite', `A facility cannot require itself.`);
        } else {
          const ml = maxLevels[target];
          if (ml !== null && ml !== undefined && e.level > ml) {
            c.add(
              `${e.path}.level`,
              'unreachable-prerequisite',
              `Required level ${e.level} exceeds maxLevel ${ml} of "${e.id}".`,
            );
          }
        }
      }
    });

    // Cycle detection (iterative-safe DFS with colours; graph ≤ 500 nodes).
    const n = facilities.length;
    const colour = new Array<number>(n).fill(0); // 0 white, 1 grey, 2 black
    const stack: number[] = [];
    const reported = new Set<string>();
    const visit = (u: number): void => {
      colour[u] = 1;
      stack.push(u);
      for (const e of prereqEdges[u] ?? []) {
        const v = ids.get(e.id);
        if (v === undefined || v === u) continue;
        if (colour[v] === 1) {
          const cycle = stack.slice(stack.indexOf(v)).map((k) => {
            const f = facilities[k] as Rec;
            return String(f['id']);
          });
          const key = [...cycle].sort().join('|');
          if (!reported.has(key)) {
            reported.add(key);
            c.add(
              `${root}.facilities`,
              'circular-prerequisite',
              `Circular prerequisites: ${[...cycle, cycle[0]].join(' → ')}.`,
            );
          }
        } else if (colour[v] === 0) {
          visit(v);
        }
      }
      stack.pop();
      colour[u] = 2;
    };
    for (let i = 0; i < n; i++) if (colour[i] === 0) visit(i);
  }

  // Rebirth requirement must stay finite up to the goal.
  if (base && rebirth && c.issues.length === 0) {
    const r = rebirth as unknown as EconomyModel['rebirth'];
    const target = base['targetRebirths'] as number;
    if (!Number.isFinite(rebirthCost(r, target - 1))) {
      c.add(`${root}.rebirth.costGrowth`, 'cost-overflow', 'Rebirth cost overflows before the target rebirth count.');
    }
  }
  return c.issues;
}

/** Validates simulation options against an already-valid model. */
export function validateOptions(model: EconomyModel, options: unknown): ValidationIssue[] {
  const c = new Checker();
  const root = 'options';
  if (!isRecord(options)) {
    c.add(root, 'not-object', 'options must be an object.');
    return c.issues;
  }
  if (options['seed'] !== undefined) {
    c.num(options, 'seed', root, { integer: true, min: 0, max: 0xffffffff });
  }
  if (options['recordMode'] !== undefined && options['recordMode'] !== 'detailed' && options['recordMode'] !== 'summary') {
    c.add(`${root}.recordMode`, 'invalid-enum', "recordMode must be 'detailed' or 'summary'.");
  }
  if (options['maxEvents'] !== undefined) {
    c.num(options, 'maxEvents', root, { integer: true, min: 1, max: LIMITS.maxEvents });
  }
  const s = options['strategy'];
  if (!isRecord(s)) {
    c.add(`${root}.strategy`, 'not-object', 'strategy must be an object.');
    return c.issues;
  }
  const type = s['type'];
  if (type !== 'cheapest' && type !== 'efficiency' && type !== 'ordered' && type !== 'random') {
    c.add(`${root}.strategy.type`, 'invalid-enum', "strategy.type must be 'cheapest', 'efficiency', 'ordered' or 'random'.");
    return c.issues;
  }
  if (type === 'ordered') {
    const plan = s['plan'];
    if (!Array.isArray(plan)) {
      c.add(`${root}.strategy.plan`, 'not-array', 'strategy.plan must be an array.');
      return c.issues;
    }
    if (plan.length > LIMITS.maxPlanSteps) {
      c.add(`${root}.strategy.plan`, 'too-many', `At most ${LIMITS.maxPlanSteps} plan steps are supported.`);
    }
    const byId = new Map(model.facilities.map((f) => [f.id, f]));
    plan.forEach((step: unknown, i) => {
      const p = `${root}.strategy.plan[${i}]`;
      if (!isRecord(step)) {
        c.add(p, 'not-object', `${p} must be an object.`);
        return;
      }
      const id = c.str(step, 'facilityId', p, true);
      const level = c.num(step, 'level', p, { integer: true, min: 1 });
      if (id === null) return;
      const f = byId.get(id);
      if (!f) {
        c.add(`${p}.facilityId`, 'unknown-facility', `Unknown facility "${id}".`);
        return;
      }
      if (!f.purchasable) c.add(`${p}.facilityId`, 'not-purchasable', `Facility "${id}" is not purchasable.`);
      if (level !== null && level > f.maxLevel) {
        c.add(`${p}.level`, 'out-of-range', `Level ${level} exceeds maxLevel ${f.maxLevel} of "${id}".`);
      }
    });
  }
  return c.issues;
}
