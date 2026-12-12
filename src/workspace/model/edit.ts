/**
 * Pure editing operations on the undoable project content. Every function
 * returns a new object (inputs are never mutated) so history snapshots stay valid.
 */
import type { BaseSettings, EconomyModel, FacilityDef, PlanStep, RebirthSettings } from '../../engine/index.ts';
import { readValue, type Target, type VariableSpec, type VariableTarget } from '../../optimizer/index.ts';
import { autoLayout, nextReadableId, type Lang, type PlayerType, type ProjectContent } from './project.ts';
import { generatedName, withoutMarker } from './builtinNames.ts';

type Content = ProjectContent;

const withModel = (c: Content, model: EconomyModel): Content => ({ ...c, model });

// ---------------------------------------------------------------------------
// Base settings / rebirth
// ---------------------------------------------------------------------------

export function setBase<K extends keyof BaseSettings>(c: Content, key: K, value: BaseSettings[K]): Content {
  return withModel(c, { ...c.model, base: { ...c.model.base, [key]: value } });
}

export function setRebirth<K extends keyof RebirthSettings>(c: Content, key: K, value: RebirthSettings[K]): Content {
  return withModel(c, { ...c.model, rebirth: { ...c.model.rebirth, [key]: value } });
}

// ---------------------------------------------------------------------------
// Facilities
// ---------------------------------------------------------------------------

export function updateFacility(c: Content, id: string, patch: Partial<Omit<FacilityDef, 'id'>>): Content {
  const next = withModel(c, { ...c.model, facilities: c.model.facilities.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  // a renamed sample facility keeps the user's name in every language
  return 'name' in patch ? { ...next, builtinNames: withoutMarker(c.builtinNames, 'facilities', id) } : next;
}

/** In-game currency unit (trimmed, at most 12 characters). Empty = the language's default unit. */
export function setCurrencyUnit(c: Content, unit: string): Content {
  const u = unit.trim().slice(0, 12);
  return (c.currencyUnit ?? '') === u ? c : { ...c, currencyUnit: u };
}

export function newFacility(c: Content, lang: Lang): FacilityDef {
  const id = nextReadableId('facility', c.model.facilities.map((f) => f.id));
  const n = Number(id.split('-')[1]);
  return {
    id,
    name: generatedName('facility', lang, { n }),
    baseCost: 100,
    costGrowth: 1.15,
    maxLevel: 10,
    incomePerLevel: 1,
    multiplierPerLevel: 1,
    prerequisites: [],
    purchasable: true,
  };
}

export function addFacility(c: Content, f: FacilityDef, position?: { x: number; y: number }): Content {
  const pos = position ?? nextFreePosition(c);
  return { ...withModel(c, { ...c.model, facilities: [...c.model.facilities, f] }), layout: { ...c.layout, [f.id]: pos } };
}

function nextFreePosition(c: Content): { x: number; y: number } {
  const pts = Object.values(c.layout);
  if (pts.length === 0) return { x: 0, y: 0 };
  const maxX = Math.max(...pts.map((p) => p.x));
  const col = pts.filter((p) => p.x === maxX);
  return { x: maxX, y: Math.max(...col.map((p) => p.y)) + 150 };
}

export function duplicateFacility(c: Content, id: string, lang: Lang): { content: Content; newId: string | null } {
  const src = c.model.facilities.find((f) => f.id === id);
  if (!src) return { content: c, newId: null };
  const newId = nextReadableId(`${id}-copy`, c.model.facilities.map((f) => f.id));
  const copy: FacilityDef = {
    ...structuredClone(src),
    id: newId,
    name: generatedName('copy', lang, { name: src.name }),
  };
  const p = c.layout[id] ?? { x: 0, y: 0 };
  const idx = c.model.facilities.findIndex((f) => f.id === id);
  const facilities = [...c.model.facilities];
  facilities.splice(idx + 1, 0, copy);
  return {
    content: { ...withModel(c, { ...c.model, facilities }), layout: { ...c.layout, [newId]: { x: p.x + 40, y: p.y + 40 } } },
    newId,
  };
}

export interface RemovalReport {
  prerequisites: number;
  planSteps: number;
  variables: number;
  targets: number;
}

/** Removes a facility and every reference to it (prerequisites, ordered plans, variables, targets). */
export function removeFacility(c: Content, id: string): { content: Content; report: RemovalReport } {
  const report: RemovalReport = { prerequisites: 0, planSteps: 0, variables: 0, targets: 0 };
  const facilities = c.model.facilities
    .filter((f) => f.id !== id)
    .map((f) => {
      const pre = f.prerequisites.filter((p) => p.facilityId !== id);
      report.prerequisites += f.prerequisites.length - pre.length;
      return pre.length === f.prerequisites.length ? f : { ...f, prerequisites: pre };
    });
  const players = c.players.map((p) => {
    if (p.strategy.type !== 'ordered') return p;
    const plan = p.strategy.plan.filter((s) => s.facilityId !== id);
    report.planSteps += p.strategy.plan.length - plan.length;
    return plan.length === p.strategy.plan.length ? p : { ...p, strategy: { type: 'ordered' as const, plan } };
  });
  const variables = c.optimizer.variables.filter((v) => !(v.target.kind === 'facility' && v.target.facilityId === id));
  report.variables = c.optimizer.variables.length - variables.length;
  const targets = c.optimizer.targets.filter((t) => !(t.metric.kind === 'facilityFirstPurchase' && t.metric.facilityId === id));
  report.targets = c.optimizer.targets.length - targets.length;
  const layout = { ...c.layout };
  delete layout[id];
  return {
    content: { ...c, model: { ...c.model, facilities }, layout, players, optimizer: { ...c.optimizer, variables, targets } },
    report,
  };
}

export interface Link {
  /** the prerequisite facility */
  source: string;
  /** the facility that requires it */
  target: string;
}

export interface BulkRemovalReport extends RemovalReport {
  /** facilities removed */
  facilities: number;
  /** links removed explicitly (links attached to removed facilities, both directions, are counted in `prerequisites`) */
  links: number;
  /** names of the removed facilities, in model order */
  names: string[];
}

/**
 * Removes facilities and links in one step (one undo unit). Facility removal reuses `removeFacility`'s
 * reference clean-up; an explicit link removes only that prerequisite and keeps both facilities.
 */
export function removeElements(c: Content, facilityIds: readonly string[], links: readonly Link[]): { content: Content; report: BulkRemovalReport } {
  const drop = new Set(facilityIds.filter((id) => c.model.facilities.some((f) => f.id === id)));
  const report: BulkRemovalReport = { facilities: 0, links: 0, prerequisites: 0, planSteps: 0, variables: 0, targets: 0, names: [] };
  let cur = c;
  for (const l of links) {
    if (drop.has(l.source) || drop.has(l.target)) continue;
    const target = cur.model.facilities.find((f) => f.id === l.target);
    if (!target?.prerequisites.some((p) => p.facilityId === l.source)) continue;
    cur = removePrerequisite(cur, l.target, l.source);
    report.links++;
  }
  for (const f of c.model.facilities) {
    if (!drop.has(f.id)) continue;
    // links attached to the facility: its own prerequisites (still present) plus those of its dependents
    const own = cur.model.facilities.find((x) => x.id === f.id)?.prerequisites.length ?? 0;
    const r = removeFacility(cur, f.id);
    cur = r.content;
    report.facilities++;
    report.names.push(f.name || f.id);
    report.prerequisites += own + r.report.prerequisites;
    report.planSteps += r.report.planSteps;
    report.variables += r.report.variables;
    report.targets += r.report.targets;
  }
  return { content: cur, report };
}

/** Edge id used by the node editor: "source->target". */
export const linkId = (l: Link): string => `${l.source}->${l.target}`;
export function parseLinkId(id: string): Link | null {
  const i = id.indexOf('->');
  return i > 0 ? { source: id.slice(0, i), target: id.slice(i + 2) } : null;
}

/** Facilities that `id` requires, transitively. */
function requiredBy(model: EconomyModel, id: string): Set<string> {
  const byId = new Map(model.facilities.map((f) => [f.id, f]));
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const p of byId.get(cur)?.prerequisites ?? []) {
      if (!seen.has(p.facilityId)) {
        seen.add(p.facilityId);
        stack.push(p.facilityId);
      }
    }
  }
  return seen;
}

/** Would "`targetId` requires `sourceId`" create a cycle? (true also for self-links). */
export function wouldCreateCycle(model: EconomyModel, targetId: string, sourceId: string): boolean {
  if (targetId === sourceId) return true;
  return requiredBy(model, sourceId).has(targetId);
}

export type LinkResult = { ok: true; content: Content } | { ok: false; reason: 'self' | 'cycle' | 'exists' | 'unknown' };

/** Adds "`targetId` requires `sourceId` at `level`". Refuses cycles. */
export function addPrerequisite(c: Content, targetId: string, sourceId: string, level = 1): LinkResult {
  const target = c.model.facilities.find((f) => f.id === targetId);
  const source = c.model.facilities.find((f) => f.id === sourceId);
  if (!target || !source) return { ok: false, reason: 'unknown' };
  if (targetId === sourceId) return { ok: false, reason: 'self' };
  if (target.prerequisites.some((p) => p.facilityId === sourceId)) return { ok: false, reason: 'exists' };
  if (wouldCreateCycle(c.model, targetId, sourceId)) return { ok: false, reason: 'cycle' };
  const lvl = Math.min(Math.max(1, Math.trunc(level)), source.maxLevel);
  return { ok: true, content: updateFacility(c, targetId, { prerequisites: [...target.prerequisites, { facilityId: sourceId, level: lvl }] }) };
}

export function setPrerequisiteLevel(c: Content, targetId: string, sourceId: string, level: number): Content {
  const target = c.model.facilities.find((f) => f.id === targetId);
  if (!target) return c;
  return updateFacility(c, targetId, {
    prerequisites: target.prerequisites.map((p) => (p.facilityId === sourceId ? { ...p, level } : p)),
  });
}

export function removePrerequisite(c: Content, targetId: string, sourceId: string): Content {
  const target = c.model.facilities.find((f) => f.id === targetId);
  if (!target) return c;
  return updateFacility(c, targetId, { prerequisites: target.prerequisites.filter((p) => p.facilityId !== sourceId) });
}

export function moveNode(c: Content, id: string, pos: { x: number; y: number }): Content {
  return { ...c, layout: { ...c.layout, [id]: { x: Math.round(pos.x), y: Math.round(pos.y) } } };
}

export function relayout(c: Content): Content {
  return { ...c, layout: autoLayout(c.model) };
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

export function addPlayer(c: Content, lang: Lang): { content: Content; id: string } {
  const id = nextReadableId('player', c.players.map((p) => p.id));
  const n = c.players.length + 1;
  const player: PlayerType = {
    id,
    name: generatedName('player', lang, { n }),
    incomeMultiplier: 1,
    strategy: { type: 'cheapest' },
    seed: 1,
  };
  return { content: { ...c, players: [...c.players, player] }, id };
}

export function duplicatePlayer(c: Content, id: string, lang: Lang): { content: Content; id: string | null } {
  const src = c.players.find((p) => p.id === id);
  if (!src) return { content: c, id: null };
  const newId = nextReadableId('player', c.players.map((p) => p.id));
  const copy: PlayerType = { ...structuredClone(src), id: newId, name: generatedName('copy', lang, { name: src.name }) };
  return { content: { ...c, players: [...c.players, copy] }, id: newId };
}

export function updatePlayer(c: Content, id: string, patch: Partial<Omit<PlayerType, 'id'>>): Content {
  const next = { ...c, players: c.players.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
  return 'name' in patch ? { ...next, builtinNames: withoutMarker(c.builtinNames, 'players', id) } : next;
}

/** Removes a player and the optimization targets attached to it. The last player cannot be removed. */
export function removePlayer(c: Content, id: string): { content: Content; removedTargets: number } | null {
  if (c.players.length <= 1 || !c.players.some((p) => p.id === id)) return null;
  const targets = c.optimizer.targets.filter((t) => t.scenarioId !== id);
  return {
    content: { ...c, players: c.players.filter((p) => p.id !== id), optimizer: { ...c.optimizer, targets } },
    removedTargets: c.optimizer.targets.length - targets.length,
  };
}

export function setPlan(c: Content, playerId: string, plan: PlanStep[]): Content {
  return updatePlayer(c, playerId, { strategy: { type: 'ordered', plan } });
}

// ---------------------------------------------------------------------------
// Optimization variables / targets / settings
// ---------------------------------------------------------------------------

const niceStep = (x: number): number => {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
};

/** A sensible starting range around the current value. */
export function defaultVariable(model: EconomyModel, target: VariableTarget, id: string): VariableSpec {
  let v = 0;
  try {
    v = readValue(model, target);
  } catch {
    v = 0;
  }
  const field = target.kind === 'baseIncome' ? 'baseIncome' : target.field;
  // the range always contains the current value, so the run compares against the real setting (P5.1)
  const range = (min: number, max: number, step: number, integer: boolean): VariableSpec => ({
    id,
    target,
    enabled: true,
    min: Number.isFinite(v) ? Math.min(min, v) : min,
    max: Number.isFinite(v) ? Math.max(max, v) : max,
    step,
    integer: integer && Number.isInteger(v),
  });
  switch (field) {
    case 'costGrowth':
      return range(1, Math.max(2, Math.ceil(v * 1.5 * 10) / 10), 0.05, false);
    case 'multiplierPerLevel':
      return range(1, Math.max(2, Math.ceil(v * 1.5 * 10) / 10), 0.1, false);
    case 'bonusPerRebirth':
      return range(0, Math.max(2, Math.ceil(v * 2 * 10) / 10), 0.1, false);
    default: {
      // costs, incomes, base income: integer grid of ~40 values from ½× to 2×
      const step = Math.max(1, niceStep((v * 1.5) / 40));
      const lo = Math.max(field === 'incomePerLevel' ? 0 : step, Math.floor(v / 2 / step) * step);
      const hi = Math.max(lo + step, Math.ceil((v * 2) / step) * step);
      return range(lo, hi, step, Number.isInteger(step) && Number.isInteger(lo));
    }
  }
}

export function addVariable(c: Content, target: VariableTarget): Content {
  const id = nextReadableId('v', c.optimizer.variables.map((v) => v.id));
  return { ...c, optimizer: { ...c.optimizer, variables: [...c.optimizer.variables, defaultVariable(c.model, target, id)] } };
}

export function updateVariable(c: Content, id: string, patch: Partial<Omit<VariableSpec, 'id'>>): Content {
  return { ...c, optimizer: { ...c.optimizer, variables: c.optimizer.variables.map((v) => (v.id === id ? { ...v, ...patch } : v)) } };
}

export function removeVariable(c: Content, id: string): Content {
  return { ...c, optimizer: { ...c.optimizer, variables: c.optimizer.variables.filter((v) => v.id !== id) } };
}

export function addTarget(c: Content): Content {
  const id = nextReadableId('t', c.optimizer.targets.map((t) => t.id));
  const t: Target = {
    id,
    scenarioId: c.players[0]?.id ?? '',
    metric: { kind: 'rebirthCumulativeTime', rebirth: 1 },
    type: 'atMost',
    value: 100,
    required: true,
    weight: 1,
    scale: 10,
  };
  return { ...c, optimizer: { ...c.optimizer, targets: [...c.optimizer.targets, t] } };
}

export function updateTarget(c: Content, id: string, patch: Partial<Omit<Target, 'id'>>): Content {
  return { ...c, optimizer: { ...c.optimizer, targets: c.optimizer.targets.map((t) => (t.id === id ? { ...t, ...patch } : t)) } };
}

export function removeTarget(c: Content, id: string): Content {
  return { ...c, optimizer: { ...c.optimizer, targets: c.optimizer.targets.filter((t) => t.id !== id) } };
}

/** Choosing an algorithm explicitly switches automatic selection off (unless the patch says otherwise). */
export function setOptimizer(c: Content, patch: Partial<ProjectContent['optimizer']>): Content {
  const auto = patch.algorithm !== undefined && patch.autoAlgorithm === undefined ? { autoAlgorithm: false } : {};
  return { ...c, optimizer: { ...c.optimizer, ...auto, ...patch } };
}
