/** Maps engine validation issues (paths like $.facilities[2].costGrowth) to fields and readable text. */
import { validateModel, type EconomyModel, type ValidationIssue } from '../engine/index.ts';
import type { T } from './context.tsx';
import type { DictKey } from './i18n.ts';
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

export function issueText(i: ValidationIssue, t: T, model: EconomyModel): string {
  switch (i.code) {
    case 'cost-overflow':
      return t('err.cost-overflow');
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
    default:
      return t('err.other', { path: i.path.replace(/^\$\./, ''), message: i.message });
  }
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
      text = m ? t('issue.below-engine-limit', { limit: t(m[1] === '>' ? 'issue.limit.above' : 'issue.limit.atLeast', { v: m[2]! }) }) : t('issue.generic', { detail: i.message });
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
      else text = t('issue.generic', { detail: i.message });
      break;
    default:
      text = t('issue.generic', { detail: i.message });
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
