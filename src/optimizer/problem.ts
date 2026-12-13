import { validateModel, validateOptions, type ValidationIssue } from '../engine/index.ts';
import type { MetricRef, OptimizationProblem, Target, TargetConflict } from './types.ts';
import { domainSizeEstimate, engineLowerBound, MAX_DOMAIN_SIZE, readValue, targetKey } from './variables.ts';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function metricKey(m: MetricRef): string {
  switch (m.kind) {
    case 'rebirthCycleTime':
    case 'rebirthCumulativeTime':
      return `${m.kind}:${m.rebirth}`;
    case 'facilityFirstPurchase':
      return `${m.kind}:${m.facilityId}`;
    default:
      return m.kind;
  }
}

/**
 * One numeric policy for "does a value meet a target": a value within FLOAT_TOLERANCE × max(1, |bound|) outside a
 * bound counts as meeting it (absorbs floating-point rounding of simulated times). Used by the candidate evaluation
 * (targetDistance) and by the conflict check below, so the two can never disagree.
 */
export const FLOAT_TOLERANCE = 1e-9;

/** How far outside `bound` a value may be and still count as meeting it. */
export function boundSlack(bound: number): number {
  return FLOAT_TOLERANCE * Math.max(1, Math.abs(bound));
}

/** The values a target accepts after the float tolerance: [lo − slack, hi + slack] (infinite bounds stay infinite). */
export function acceptedInterval(t: Target): [number, number] {
  const [lo, hi] = targetInterval(t);
  return [Number.isFinite(lo) ? lo - boundSlack(lo) : lo, Number.isFinite(hi) ? hi + boundSlack(hi) : hi];
}

/** Accepted interval [lo, hi] of a target (lo may be −∞, hi may be +∞). */
export function targetInterval(t: Target): [number, number] {
  switch (t.type) {
    case 'equal': {
      const tol = t.tolerance ?? 0;
      return [t.value! - tol, t.value! + tol];
    }
    case 'atLeast':
      return [t.value!, Infinity];
    case 'atMost':
      return [-Infinity, t.value!];
    case 'range':
      return [t.min!, t.max!];
  }
}

/** Structural and semantic validation of a problem. Empty array = runnable. */
export function validateProblem(p: OptimizationProblem): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, code: string, message: string) => issues.push({ path, code, message });

  const modelIssues = validateModel(p.baseModel);
  if (modelIssues.length > 0) return modelIssues.map((i) => ({ ...i, path: `baseModel${i.path.slice(1)}` }));
  const model = p.baseModel;
  const facilityIds = new Set(model.facilities.map((f) => f.id));

  // --- variables -------------------------------------------------------------
  const varIds = new Set<string>();
  const targetKeys = new Set<string>();
  p.variables.forEach((v, i) => {
    const path = `variables[${i}]`;
    if (!v.id) add(`${path}.id`, 'empty-id', 'Variable id must not be empty.');
    else if (varIds.has(v.id)) add(`${path}.id`, 'duplicate-id', `Duplicate variable id "${v.id}".`);
    varIds.add(v.id);
    if (v.target.kind === 'facility' && !facilityIds.has(v.target.facilityId)) {
      add(`${path}.target.facilityId`, 'unknown-facility', `Unknown facility "${v.target.facilityId}".`);
      return;
    }
    const tk = targetKey(v.target);
    if (targetKeys.has(tk)) add(`${path}.target`, 'duplicate-target', `Two variables control ${tk}.`);
    targetKeys.add(tk);
    if (!v.enabled) return;
    if (!isNum(v.min) || !isNum(v.max) || !isNum(v.step)) {
      add(path, 'not-finite-number', 'min, max and step must be finite numbers.');
      return;
    }
    if (v.min > v.max) add(path, 'min-above-max', `min (${v.min}) is above max (${v.max}).`);
    if (!(v.step > 0)) add(`${path}.step`, 'out-of-range', 'step must be > 0.');
    if (v.integer && (!Number.isInteger(v.min) || !Number.isInteger(v.step))) {
      add(path, 'not-integer', 'Integer variables need integer min and step.');
    }
    const lb = engineLowerBound(v.target);
    if (v.min < lb.min || (lb.exclusive && v.min === lb.min)) {
      add(`${path}.min`, 'below-engine-limit', `${tk} must be ${lb.exclusive ? '>' : '≥'} ${lb.min}; min is ${v.min}.`);
    }
    if (v.step > 0 && v.min <= v.max && domainSizeEstimate(v) > MAX_DOMAIN_SIZE) {
      add(path, 'domain-too-large', `More than ${MAX_DOMAIN_SIZE} values; increase step.`);
    }
    void readValue(model, v.target);
  });

  // --- scenarios -------------------------------------------------------------
  const scenarioIds = new Set<string>();
  if (p.scenarios.length === 0) add('scenarios', 'empty', 'At least one scenario is required.');
  p.scenarios.forEach((s, i) => {
    const path = `scenarios[${i}]`;
    if (!s.id) add(`${path}.id`, 'empty-id', 'Scenario id must not be empty.');
    else if (scenarioIds.has(s.id)) add(`${path}.id`, 'duplicate-id', `Duplicate scenario id "${s.id}".`);
    scenarioIds.add(s.id);
    if (s.maxEvents !== undefined && !(Number.isInteger(s.maxEvents) && s.maxEvents >= 1)) {
      add(`${path}.maxEvents`, 'out-of-range', 'maxEvents must be an integer ≥ 1.');
    }
    if (s.incomeMultiplier !== undefined && !(isNum(s.incomeMultiplier) && s.incomeMultiplier > 0)) {
      add(`${path}.incomeMultiplier`, 'out-of-range', 'incomeMultiplier must be > 0.');
    }
    for (const iss of validateOptions(model, { strategy: s.strategy, seed: s.seed })) {
      add(`${path}.${iss.path.replace(/^options\./, '')}`, iss.code, iss.message);
    }
  });

  // --- targets ---------------------------------------------------------------
  const targetIds = new Set<string>();
  if (p.targets.length === 0) add('targets', 'empty', 'At least one target is required.');
  p.targets.forEach((t, i) => {
    const path = `targets[${i}]`;
    if (!t.id) add(`${path}.id`, 'empty-id', 'Target id must not be empty.');
    else if (targetIds.has(t.id)) add(`${path}.id`, 'duplicate-id', `Duplicate target id "${t.id}".`);
    targetIds.add(t.id);
    if (!scenarioIds.has(t.scenarioId)) add(`${path}.scenarioId`, 'unknown-scenario', `Unknown scenario "${t.scenarioId}".`);
    const m = t.metric;
    if (m.kind === 'rebirthCycleTime' || m.kind === 'rebirthCumulativeTime') {
      if (!Number.isInteger(m.rebirth) || m.rebirth < 1 || m.rebirth > model.base.targetRebirths) {
        add(`${path}.metric.rebirth`, 'out-of-range', `rebirth must be an integer in 1..${model.base.targetRebirths}.`);
      }
    } else if (m.kind === 'facilityFirstPurchase') {
      if (!facilityIds.has(m.facilityId)) add(`${path}.metric.facilityId`, 'unknown-facility', `Unknown facility "${m.facilityId}".`);
    } else if (!['maxPurchaseWait', 'maxRebirthWait', 'purchaseCount', 'goalTime'].includes(m.kind)) {
      add(`${path}.metric.kind`, 'invalid-enum', `Unknown metric "${(m as { kind: string }).kind}".`);
    }
    if (t.type === 'range') {
      if (!isNum(t.min) || !isNum(t.max)) add(path, 'not-finite-number', 'range needs finite min and max.');
      else if (t.min > t.max) add(path, 'min-above-max', `min (${t.min}) is above max (${t.max}).`);
    } else if (t.type === 'equal' || t.type === 'atLeast' || t.type === 'atMost') {
      if (!isNum(t.value)) add(`${path}.value`, 'not-finite-number', 'value must be a finite number.');
      if (t.type === 'equal' && t.tolerance !== undefined && !(isNum(t.tolerance) && t.tolerance >= 0)) {
        add(`${path}.tolerance`, 'out-of-range', 'tolerance must be ≥ 0.');
      }
    } else {
      add(`${path}.type`, 'invalid-enum', 'type must be equal, atLeast, atMost or range.');
    }
    if (!(isNum(t.weight) && t.weight > 0)) add(`${path}.weight`, 'out-of-range', 'weight must be > 0.');
    if (!(isNum(t.scale) && t.scale > 0)) add(`${path}.scale`, 'out-of-range', 'scale (normalisation reference) must be > 0.');
  });
  return issues;
}

/**
 * Detects REQUIRED targets that no settings can satisfy at the same time:
 *  - empty-interval: same scenario + same metric, intervals do not overlap
 *  - metric-bound: interval lies entirely below 0 (all metrics are ≥ 0)
 *  - integer-gap: purchaseCount interval contains no integer
 *  - cycle-exceeds-cumulative: cycle n must be ≤ cumulative n of the same scenario
 */
export function detectConflicts(p: OptimizationProblem): TargetConflict[] {
  const out: TargetConflict[] = [];
  const req = p.targets.filter((t) => t.required);
  const groups = new Map<string, Target[]>();
  for (const t of req) {
    const k = `${t.scenarioId}|${metricKey(t.metric)}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
    const [lo, hi] = acceptedInterval(t);
    if (hi < 0) out.push({ code: 'metric-bound', targetIds: [t.id], message: `"${t.id}" requires a negative value; metrics are never negative.` });
    if (t.metric.kind === 'purchaseCount' && Math.ceil(lo) > Math.floor(hi)) {
      out.push({ code: 'integer-gap', targetIds: [t.id], message: `"${t.id}" admits no integer purchase count.` });
    }
  }
  for (const ts of groups.values()) {
    if (ts.length < 2) continue;
    let lo = -Infinity;
    let hi = Infinity;
    for (const t of ts) {
      const [a, b] = acceptedInterval(t);
      lo = Math.max(lo, a);
      hi = Math.min(hi, b);
    }
    if (lo > hi) {
      out.push({
        code: 'empty-interval',
        targetIds: ts.map((t) => t.id),
        message: `Required targets ${ts.map((t) => `"${t.id}"`).join(', ')} on the same metric cannot hold together (need ≥ ${Math.max(...ts.map((t) => targetInterval(t)[0]))} and ≤ ${Math.min(...ts.map((t) => targetInterval(t)[1]))}).`,
      });
    }
  }
  for (const c of req) {
    if (c.metric.kind !== 'rebirthCycleTime') continue;
    const n = c.metric.rebirth;
    for (const k of req) {
      if (k.scenarioId !== c.scenarioId || k.metric.kind !== 'rebirthCumulativeTime' || k.metric.rebirth !== n) continue;
      if (acceptedInterval(c)[0] > acceptedInterval(k)[1]) {
        out.push({
          code: 'cycle-exceeds-cumulative',
          targetIds: [c.id, k.id],
          message: `"${c.id}" needs cycle ${n} longer than "${k.id}" allows for the cumulative time to rebirth ${n}.`,
        });
      }
    }
  }
  return out;
}
