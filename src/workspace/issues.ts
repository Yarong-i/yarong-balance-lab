/** Maps engine validation issues (paths like $.facilities[2].costGrowth) to fields and readable text. */
import { validateModel, type EconomyModel, type ValidationIssue } from '../engine/index.ts';
import type { T } from './context.tsx';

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
