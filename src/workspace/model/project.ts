/**
 * P2 workspace project document. Pure data, JSON-serialisable, versioned.
 * Everything the workspace shows is derived from this document by the real
 * P0 engine (simulate) and the P1.5 optimizer (runOptimization).
 */
import { scrapInspiredExample, branchingExample, type EconomyModel, type StrategyConfig } from '../../engine/index.ts';
import {
  DEFAULT_DIFFERENTIAL,
  DEFAULT_GENETIC,
  DEFAULT_MAX_COMBINATIONS,
  type AlgorithmType,
  type DifferentialSettings,
  type GeneticSettings,
  type OptimizationProblem,
  type OptimizationResult,
  type OptimizerSettings,
  type Target,
  type VariableSpec,
} from '../../optimizer/index.ts';
import { FACILITY_NAMES, PLAYER_NAMES, PROJECT_NAMES, emptyBuiltinNames, projectNameKey, type BuiltinNames } from './builtinNames.ts';

export const PROJECT_KIND = 'yarong-balance-lab/project';
export const PROJECT_SCHEMA_VERSION = 1;

export type Lang = 'ko' | 'en';
export type PageId = 'projects' | 'economy' | 'players' | 'simulation' | 'optimizer' | 'compare';
export const PAGES: readonly PageId[] = ['projects', 'economy', 'players', 'simulation', 'optimizer', 'compare'];
export type TemplateId = 'blank' | 'scrap' | 'branching' | 'players';

export interface PlayerType {
  id: string;
  name: string;
  /** × relative to the economy's base income multiplier (effective = base × player). */
  incomeMultiplier: number;
  strategy: StrategyConfig;
  /** Engine PRNG seed (only the random strategy consumes it). */
  seed: number;
}

export interface OptimizerConfig {
  variables: VariableSpec[];
  targets: Target[];
  /** true (default): the algorithm is chosen from the search space size (see recommendAlgorithm). */
  autoAlgorithm: boolean;
  /** the algorithm used when autoAlgorithm is false */
  algorithm: AlgorithmType;
  seed: number;
  /** null = engine default (random 2000, others unlimited). */
  maxEvaluations: number | null;
  maxCombinations: number;
  genetic: GeneticSettings;
  differential: DifferentialSettings;
}

/** Inputs of a finished optimization run, frozen at start time. */
export interface RunSnapshot {
  model: EconomyModel;
  players: PlayerType[];
  variables: VariableSpec[];
  targets: Target[];
}

export interface StoredRun {
  startedAt: number;
  finishedAt: number;
  snapshot: RunSnapshot;
  problem: OptimizationProblem;
  settings: OptimizerSettings;
  result: OptimizationResult;
}

export interface UiState {
  page: PageId;
  selectedFacilityId: string | null;
  editorMode: 'node' | 'table';
  selectedPlayerId: string | null;
  /** Player shown in detail on the simulation page. */
  simPlayerId: string | null;
  showAdvanced: boolean;
  /** Candidate key selected on the comparison page (null = best). */
  compareKey: string | null;
  /** Simulation page: re-run automatically after edits. */
  simAuto: boolean;
  /** Simulation page: rebirth cycle shown in the timeline (0 = all). */
  simCycle: number;
  /** Displayed precision of seconds. */
  precision: 2 | 'full';
  /** Play results: one player's results, or players side by side (missing = individual). */
  simView?: 'individual' | 'compare';
  /** Players picked for the comparison (missing = all; unknown ids are ignored). */
  compareIds?: string[];
  /** Baseline player of the comparison (missing or unknown = the first picked). */
  compareBaseId?: string | null;
}

export interface ProjectDoc {
  kind: typeof PROJECT_KIND;
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  template: TemplateId;
  model: EconomyModel;
  /** Node editor positions by facility id. */
  layout: Record<string, { x: number; y: number }>;
  players: PlayerType[];
  optimizer: OptimizerConfig;
  run: StoredRun | null;
  ui: UiState;
  /** Names that are still the built-in sample names (shown in the current language). See builtinNames.ts. */
  builtinNames?: BuiltinNames;
  /** Set while the project name is still a template title (shown in the current language). */
  nameKey?: TemplateId | null;
  /** In-game currency unit shown after amounts ("gold", "💎"). Empty: the language's default unit. Never converted. */
  currencyUnit?: string;
  /**
   * How this project came into this browser's storage (P5.3). Missing on projects saved before P5.3: those are
   * treated as the user's own, so nothing the user made is ever hidden. Not read from imported files.
   */
  origin?: ProjectOrigin;
}

/** 'auto-sample': created by the app itself because storage was empty; every other value is a user action. */
export type ProjectOrigin = 'auto-sample' | 'created' | 'duplicated' | 'imported' | 'trial';

/** The undoable part of a project. */
export interface ProjectContent {
  model: EconomyModel;
  layout: ProjectDoc['layout'];
  players: PlayerType[];
  optimizer: OptimizerConfig;
  builtinNames?: BuiltinNames;
  currencyUnit?: string;
}

export function contentOf(p: ProjectDoc): ProjectContent {
  return { model: p.model, layout: p.layout, players: p.players, optimizer: p.optimizer, builtinNames: p.builtinNames, currencyUnit: p.currencyUnit };
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

let idCounter = 0;
export function newId(prefix: string): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}${idCounter.toString(36)}${rnd}`;
}

/** Smallest "prefix-n" id not in `taken`. Readable ids for facilities / players / variables. */
export function nextReadableId(prefix: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  for (let n = 1; ; n++) {
    const id = `${prefix}-${n}`;
    if (!set.has(id)) return id;
  }
}

// ---------------------------------------------------------------------------
// Defaults and templates
// ---------------------------------------------------------------------------

export function defaultOptimizer(): OptimizerConfig {
  return {
    variables: [],
    targets: [],
    autoAlgorithm: true,
    algorithm: 'exhaustive',
    seed: 1,
    maxEvaluations: null,
    maxCombinations: DEFAULT_MAX_COMBINATIONS,
    genetic: { ...DEFAULT_GENETIC },
    differential: { ...DEFAULT_DIFFERENTIAL },
  };
}

export function defaultUi(): UiState {
  return {
    page: 'economy',
    selectedFacilityId: null,
    editorMode: 'node',
    selectedPlayerId: null,
    simPlayerId: null,
    showAdvanced: false,
    compareKey: null,
    simAuto: true,
    simCycle: 1,
    precision: 2,
  };
}

/** A sample model with its facility names in `lang` (stored like that; shown in the current language while unchanged). */
function localiseModel(model: EconomyModel, lang: Lang, name: string): EconomyModel {
  const m = structuredClone(model);
  m.name = name;
  m.facilities = m.facilities.map((f) => ({ ...f, name: FACILITY_NAMES[f.id]?.[lang] ?? f.name }));
  return m;
}

/** Layered layout: column = prerequisite depth; tall columns wrap; columns snake across bands. Deterministic. */
export function autoLayout(model: EconomyModel): ProjectDoc['layout'] {
  const byId = new Map(model.facilities.map((f) => [f.id, f]));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const d = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0; // cycle (invalid model): stop
    visiting.add(id);
    const f = byId.get(id);
    let v = 0;
    for (const p of f?.prerequisites ?? []) if (byId.has(p.facilityId)) v = Math.max(v, d(p.facilityId) + 1);
    visiting.delete(id);
    depth.set(id, v);
    return v;
  };
  model.facilities.forEach((f) => d(f.id));
  const n = model.facilities.length;
  const maxRows = Math.max(2, Math.ceil(Math.sqrt(n)));
  const columns = new Map<number, string[]>();
  for (const f of model.facilities) {
    const k = depth.get(f.id) ?? 0;
    if (!columns.has(k)) columns.set(k, []);
    columns.get(k)!.push(f.id);
  }
  // Each depth layer becomes one or more columns; columns then snake across bands
  // (left→right, then right→left) so long chains stay compact, like the approved design.
  const cols: string[][] = [];
  for (const k of [...columns.keys()].sort((a, b) => a - b)) {
    const ids = columns.get(k)!;
    for (let i = 0; i < ids.length; i += maxRows) cols.push(ids.slice(i, i + maxRows));
  }
  const perBand = Math.max(2, Math.ceil(Math.sqrt(cols.length)));
  const layout: ProjectDoc['layout'] = {};
  let bandY = 0;
  for (let start = 0, band = 0; start < cols.length; start += perBand, band++) {
    const slice = cols.slice(start, start + perBand);
    const rows = Math.max(...slice.map((c) => c.length));
    slice.forEach((c, j) => {
      const x = (band % 2 === 0 ? j : perBand - 1 - j) * 360;
      c.forEach((id, i) => (layout[id] = { x, y: bandY + i * 150 }));
    });
    bandY += rows * 150 + 40;
  }
  return layout;
}

const T = {
  blank: PROJECT_NAMES.blank,
  scrap: PROJECT_NAMES.scrap,
  branching: PROJECT_NAMES.branching,
  players: PROJECT_NAMES.players,
  player: PLAYER_NAMES['regular']!,
  boosted: PLAYER_NAMES['boosted']!,
};

/** A project template. Its description is the dictionary key `template.note.<id>`. */
export interface TemplateInfo {
  id: TemplateId;
  title: Record<Lang, string>;
}

export const TEMPLATES: readonly TemplateInfo[] = [
  {
    id: 'scrap',
    title: T.scrap,
  },
  {
    id: 'branching',
    title: T.branching,
  },
  {
    id: 'players',
    title: T.players,
  },
  {
    id: 'blank',
    title: T.blank,
  },
];

function sorterVariable(): VariableSpec {
  return {
    id: 'v-1',
    target: { kind: 'facility', facilityId: 'sorter', field: 'baseCost' },
    enabled: true,
    min: 240,
    max: 960,
    step: 10,
    integer: true,
  };
}

export function createProject(template: TemplateId, lang: Lang, name?: string, now = Date.now()): ProjectDoc {
  const title = name ?? TEMPLATES.find((t) => t.id === template)!.title[lang];
  const builtinNames = emptyBuiltinNames();
  let model: EconomyModel;
  let players: PlayerType[];
  const optimizer = defaultOptimizer();
  const ordered = (plan = scrapInspiredExample.orderedPlan): StrategyConfig => ({ type: 'ordered', plan: plan.map((s) => ({ ...s })) });
  switch (template) {
    case 'scrap':
      model = localiseModel(scrapInspiredExample.model, lang, title);
      players = [{ id: 'player-1', name: T.player[lang], incomeMultiplier: 1, strategy: ordered(), seed: 1 }];
      optimizer.variables = [sorterVariable()];
      optimizer.targets = [
        {
          id: 't-1',
          scenarioId: 'player-1',
          metric: { kind: 'rebirthCumulativeTime', rebirth: 1 },
          type: 'equal',
          value: 89.5675936493,
          required: true,
          weight: 1,
          scale: 1,
        },
      ];
      break;
    case 'players':
      model = localiseModel(scrapInspiredExample.model, lang, title);
      players = [
        { id: 'player-1', name: T.player[lang], incomeMultiplier: 1, strategy: ordered(), seed: 1 },
        { id: 'player-2', name: T.boosted[lang], incomeMultiplier: 2, strategy: ordered(), seed: 1 },
      ];
      optimizer.variables = [sorterVariable()];
      optimizer.targets = [
        { id: 't-1', scenarioId: 'player-1', metric: { kind: 'rebirthCumulativeTime', rebirth: 1 }, type: 'atMost', value: 90, required: true, weight: 1, scale: 10 },
        { id: 't-2', scenarioId: 'player-2', metric: { kind: 'rebirthCumulativeTime', rebirth: 1 }, type: 'atLeast', value: 44, required: true, weight: 1, scale: 5 },
      ];
      break;
    case 'branching': {
      model = localiseModel(branchingExample.model, lang, title);
      const names = ['style-a', 'style-b', 'style-c', 'style-d'].map((k) => PLAYER_NAMES[k]![lang]);
      players = [
        { id: 'player-1', name: names[0]!, incomeMultiplier: 1, strategy: { type: 'cheapest' }, seed: 1 },
        { id: 'player-2', name: names[1]!, incomeMultiplier: 1, strategy: { type: 'efficiency' }, seed: 1 },
        { id: 'player-3', name: names[2]!, incomeMultiplier: 1, strategy: ordered(branchingExample.orderedPlan), seed: 1 },
        { id: 'player-4', name: names[3]!, incomeMultiplier: 1, strategy: { type: 'random' }, seed: 7 },
      ];
      break;
    }
    case 'blank':
    default:
      model = {
        schemaVersion: 1,
        id: 'model',
        name: title,
        description: '',
        base: { startingCurrency: 0, baseIncomePerSecond: 1, incomeMultiplier: 1, maxSimulationSeconds: 86_400, targetRebirths: 1 },
        facilities: [],
        rebirth: { firstCost: 1000, costGrowth: 1, bonusPerRebirth: 0.5, resetCurrency: true, resetFacilities: true },
      };
      players = [{ id: 'player-1', name: T.player[lang], incomeMultiplier: 1, strategy: { type: 'cheapest' }, seed: 1 }];
      break;
  }
  // remember which names are the built-in ones, so they follow the interface language until renamed
  for (const f of model.facilities) if (FACILITY_NAMES[f.id]?.[lang] === f.name) builtinNames.facilities[f.id] = f.id;
  for (const pl of players) {
    const key = Object.keys(PLAYER_NAMES).find((k) => PLAYER_NAMES[k]![lang] === pl.name);
    if (key) builtinNames.players[pl.id] = key;
  }
  const ui = defaultUi();
  ui.selectedFacilityId = model.facilities[1]?.id ?? model.facilities[0]?.id ?? null;
  ui.selectedPlayerId = players[0]!.id;
  ui.simPlayerId = players[0]!.id;
  return {
    kind: PROJECT_KIND,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: newId('p'),
    name: title,
    createdAt: now,
    updatedAt: now,
    template,
    model,
    layout: autoLayout(model),
    players,
    optimizer,
    run: null,
    ui,
    builtinNames,
    nameKey: projectNameKey(title, template) === template ? template : null,
  };
}

export function duplicateProject(p: ProjectDoc, name: string, now = Date.now()): ProjectDoc {
  const copy = structuredClone(p);
  copy.id = newId('p');
  copy.name = name;
  copy.model.name = name;
  copy.nameKey = projectNameKey(name);
  copy.createdAt = now;
  copy.updatedAt = now;
  // Run results belong to the project they were computed for (see the duplicate dialog hint).
  copy.run = null;
  copy.ui = { ...copy.ui, compareKey: null };
  return copy;
}

/** Deterministic JSON (sorted keys) for equality / staleness checks. */
export function canonical(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    }
    return v;
  });
}
