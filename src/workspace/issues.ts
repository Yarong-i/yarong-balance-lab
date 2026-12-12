/** Maps engine validation issues (paths like $.facilities[2].costGrowth) to fields and readable text. */
import { validateModel, type EconomyModel, type ValidationIssue } from '../engine/index.ts';
import type { T } from './context.tsx';
import { DICTS, type DictKey } from './i18n.ts';
import { num } from './format.ts';
import { targetLabel, varLabel } from './labels.ts';
import type { PlayerType } from './model/project.ts';
import type { Target, TargetConflict, VariableTarget } from '../optimizer/index.ts';

export interface ModelIssues {
  all: ValidationIssue[];
  /** issues by path, e.g. "$.base.targetRebirths", "$.facilities[0].baseCost", "$.facilities[1].prerequisites[0].level" */
  byPath: Map<string, ValidationIssue[]>;
  /** issues touching a facility (any path below it), by facility id; plus model-wide cycle issues mentioning it */
  byFacility: Map<string, ValidationIssue[]>;
}

export function modelIssues(model: EconomyModel): ModelIssues {
  const all = validateModel(model);
  const byPath = new Map<string, ValidationIssue[]>();
  const byFacility = new Map<string, ValidationIssue[]>();
  const push = (m: Map<string, ValidationIssue[]>, k: string, i: ValidationIssue) => m.set(k, [...(m.get(k) ?? []), i]);
  for (const i of all) {
    push(byPath, i.path, i);
    const m = /^\$\.facilities\[(\d+)\]/.exec(i.path);
    if (m) {
      const f = model.facilities[Number(m[1])];
      if (f) push(byFacility, f.id, i);
    } else if (i.code === 'circular-prerequisite') {
      for (const f of model.facilities) if (i.message.includes(`"${f.id}"`) || i.message.split(/[ :→.]+/).includes(f.id)) push(byFacility, f.id, i);
    }
  }
  return { all, byPath, byFacility };
}

/** The field an engine path points at, in words: "Sorter · Price multiplier", "Starting money", "Build order step 2". */
export function pathLabel(path: string, model: EconomyModel, t: T): string | null {
  const p = path.replace(/^\$\./, '');
  let m = /^base\.(\w+)$/.exec(p);
  if (m) return has(`b.${m[1]}`) ? t(`b.${m[1]}` as DictKey) : null;
  m = /^rebirth\.(\w+)$/.exec(p);
  if (m) return has(`r.${m[1]}`) ? t(`r.${m[1]}` as DictKey) : has(`b.${m[1]}`) ? t(`b.${m[1]}` as DictKey) : null;
  m = /^facilities\[(\d+)\](?:\.(\w+))?/.exec(p);
  if (m) {
    const fac = model.facilities[Number(m[1])];
    const name = fac && typeof fac.name === 'string' && fac.name ? fac.name : t('economy.facility');
    const field = m[2] && has(`f.${m[2]}`) ? t(`f.${m[2]}` as DictKey) : null;
    return field ? `${name} · ${field}` : name;
  }
  m = /^options\.strategy\.plan\[(\d+)\]/.exec(p);
  if (m) return t('err.planStep', { n: Number(m[1]) + 1 });
  if (/^options\.seed/.test(p)) return t('players.seed');
  if (/^options\.strategy/.test(p)) return t('players.strategy');
  return null;
}
const has = (k: string) => k in DICTS.en;

/**
 * An engine validation issue (model or player options) as a sentence that says what is wrong and how to fix it.
 * The engine's own text is kept for the "technical details" disclosure (see `issueDetail`).
 */
export function issueText(i: ValidationIssue, t: T, model: EconomyModel): string {
  const field = pathLabel(i.path, model, t) ?? i.path.replace(/^\$\./, '');
  switch (i.code) {
    case 'cost-overflow':
      return /rebirth/.test(i.path) ? t('err.rebirth-overflow') : t('err.cost-overflow');
    case 'unreachable-prerequisite': {
      const m = /maxLevel (\d+)/.exec(i.message);
      return t('err.unreachable-prerequisite', { max: m?.[1] ?? '?' });
    }
    case 'circular-prerequisite': {
      const names = new Map(model.facilities.map((f) => [f.id, f.name]));
      const detail = i.message
        .replace(/^Circular prerequisites: /, '')
        .replace(/\.$/, '')
        .split(' → ')
        .map((id) => names.get(id) ?? id)
        .join(' → ');
      return t('err.circular-prerequisite', { detail });
    }
    case 'unknown-prerequisite':
      return t('err.unknown-prerequisite');
    case 'self-prerequisite':
      return t('err.self-prerequisite');
    case 'not-finite-number':
      return t('err.field.number', { field });
    case 'not-integer':
      return t('err.field.integer', { field });
    case 'empty-string':
      return t('err.field.empty', { field });
    case 'out-of-range': {
      const lv = /^Level (\d+) exceeds maxLevel (\d+)/.exec(i.message);
      if (lv) return t('err.plan-level', { field, max: lv[2]! });
      const m = /must be (≥|>|≤) (-?[\d.e+]+)/.exec(i.message);
      if (m) {
        const v = num(Number(m[2]), 6);
        return t(m[1] === '≥' ? 'err.field.min' : m[1] === '>' ? 'err.field.exmin' : 'err.field.max', { field, v });
      }
      return t('err.field.range', { field });
    }
    case 'duplicate-id':
      return t('err.duplicate-id');
    case 'too-many': {
      const n = /At most (\d+)/.exec(i.message)?.[1] ?? '?';
      return /plan/.test(i.path) ? t('err.too-many-steps', { n }) : t('err.too-many-facilities', { n });
    }
    case 'unknown-facility':
      return t('err.plan-unknown', { field });
    case 'not-purchasable':
      return t('err.plan-not-purchasable', { field });
    default:
      // structural problems (wrong types, unsupported schema) only come from hand-edited files
      return t('err.structure', { field });
  }
}

/** The engine's original wording, for the "technical details" disclosure. */
export function issueDetail(i: ValidationIssue): string {
  return `${i.path} [${i.code}] ${i.message}`;
}

/** First issue text for a path, or null. */
export function fieldError(iss: ModelIssues, path: string, t: T, model: EconomyModel): string | null {
  const list = iss.byPath.get(path);
  return list && list.length ? issueText(list[0]!, t, model) : null;
}

/** Context for naming the rows that auto-balancing issues and conflicts refer to. */
export interface ProblemContext {
  model: EconomyModel;
  variables: Array<{ target: VariableTarget }>;
  targets: Target[];
  players: PlayerType[];
}

/** A plain-language auto-balancing setup issue: which row it is about, and what to do. */
export function problemIssue(i: ValidationIssue, ctx: ProblemContext, t: T): { label: string; text: string } {
  const vm = /^variables\[(\d+)\]/.exec(i.path);
  const tm = /^targets\[(\d+)\]/.exec(i.path);
  const sm = /^scenarios\[(\d+)\]/.exec(i.path);
  const v = vm ? ctx.variables[Number(vm[1])] : undefined;
  const tg = tm ? ctx.targets[Number(tm[1])] : undefined;
  const pl = sm ? ctx.players[Number(sm[1])] : undefined;
  const label = v ? varLabel(v.target, ctx.model, t) : tg ? targetLabel(tg, ctx.model, ctx.players, t) : pl ? pl.name : t('issue.general');
  const field = (key: DictKey) => t(key);
  let text: string;
  switch (i.code) {
    case 'min-above-max':
    case 'not-integer':
    case 'domain-too-large':
    case 'duplicate-target':
    case 'unknown-facility':
    case 'unknown-scenario':
      text = t(`issue.${i.code}`);
      break;
    case 'below-engine-limit': {
      const m = /must be (≥|>) (-?[\d.e+-]+)/.exec(i.message);
      text = m ? t('issue.below-engine-limit', { limit: t(m[1] === '>' ? 'issue.limit.above' : 'issue.limit.atLeast', { v: m[2]! }) }) : t('issue.generic');
      break;
    }
    case 'not-finite-number':
      text = t('issue.not-finite');
      break;
    case 'out-of-range':
      if (i.path.endsWith('.metric.rebirth')) text = t('issue.rebirth-range', { max: ctx.model.base.targetRebirths });
      else if (i.path.endsWith('.step')) text = t('issue.positive', { field: field('opt.var.step') });
      else if (i.path.endsWith('.weight')) text = t('issue.positive', { field: field('opt.t.weight') });
      else if (i.path.endsWith('.scale')) text = t('issue.positive', { field: field('opt.t.scale') });
      else if (i.path.endsWith('.tolerance')) text = t('issue.nonNegative', { field: field('opt.t.tol') });
      else text = t('issue.generic');
      break;
    default:
      text = t('issue.generic');
  }
  return { label, text };
}

/** A plain-language goal conflict naming the goals involved. */
export function conflictText(c: TargetConflict, ctx: ProblemContext, t: T): string {
  const labels = c.targetIds.map((id) => {
    const tg = ctx.targets.find((x) => x.id === id);
    return tg ? targetLabel(tg, ctx.model, ctx.players, t) : id;
  });
  return t(`conflict.${c.code}`, { labels: labels.join(', ') });
}
