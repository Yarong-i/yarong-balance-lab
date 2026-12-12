/**
 * Project JSON export / import. Import is all-or-nothing: the file is parsed and
 * fully validated before anything is written, so a bad file can never damage
 * stored projects.
 */
import { validateModel, validateOptions, type EconomyModel, type ValidationIssue } from '../../engine/index.ts';
import {
  autoLayout,
  defaultOptimizer,
  defaultUi,
  newId,
  PAGES,
  PROJECT_KIND,
  PROJECT_SCHEMA_VERSION,
  type Lang,
  type OptimizerConfig,
  type PlayerType,
  type ProjectDoc,
} from './project.ts';
import { IMPORTED_MODEL_NAME, PLAYER_NAMES, PROJECT_NAMES, deriveBuiltinNames, parseBuiltinNames, projectNameKey } from './builtinNames.ts';

export function exportProject(p: ProjectDoc): string {
  return JSON.stringify(p, null, 2);
}

export function exportFileName(p: ProjectDoc): string {
  const safe = p.name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'project';
  return `${safe}.yarong.json`;
}

export type ImportError =
  | { code: 'invalid-json'; detail: string }
  | { code: 'not-a-project' }
  | { code: 'newer-version'; version: number }
  | { code: 'invalid-model'; issues: ValidationIssue[] }
  | { code: 'invalid-players'; detail: string }
  | { code: 'invalid-optimizer'; detail: string };

export type ImportResult = { ok: true; project: ProjectDoc; source: 'project' | 'model'; droppedRun: boolean } | { ok: false; error: ImportError };

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkPlayers(model: EconomyModel, raw: unknown): { players: PlayerType[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'players must be a non-empty array' };
  const ids = new Set<string>();
  const players: PlayerType[] = [];
  for (const [i, p] of raw.entries()) {
    if (!isRec(p)) return { error: `players[${i}] is not an object` };
    if (typeof p['id'] !== 'string' || p['id'] === '' || ids.has(p['id'])) return { error: `players[${i}].id is missing or duplicated` };
    if (typeof p['name'] !== 'string') return { error: `players[${i}].name must be a string` };
    if (!finite(p['incomeMultiplier']) || p['incomeMultiplier'] <= 0) return { error: `players[${i}].incomeMultiplier must be > 0` };
    const seed = p['seed'] === undefined ? 1 : p['seed'];
    const issues = validateOptions(model, { strategy: p['strategy'], seed });
    if (issues.length) return { error: `players[${i}]: ${issues[0]!.path} ${issues[0]!.message}` };
    ids.add(p['id']);
    players.push({ id: p['id'], name: p['name'], incomeMultiplier: p['incomeMultiplier'], strategy: structuredClone(p['strategy']) as PlayerType['strategy'], seed: seed as number });
  }
  return { players };
}

function checkOptimizer(raw: unknown): { optimizer: OptimizerConfig } | { error: string } {
  const d = defaultOptimizer();
  if (raw === undefined) return { optimizer: d };
  if (!isRec(raw)) return { error: 'optimizer must be an object' };
  if (!Array.isArray(raw['variables']) || !Array.isArray(raw['targets'])) return { error: 'optimizer.variables and optimizer.targets must be arrays' };
  const algo = raw['algorithm'];
  if (algo !== undefined && !['exhaustive', 'random', 'genetic', 'differential'].includes(algo as string)) return { error: 'optimizer.algorithm is unknown' };
  const num = (k: string, fallback: number) => (finite(raw[k]) ? (raw[k] as number) : fallback);
  return {
    optimizer: {
      variables: structuredClone(raw['variables']) as OptimizerConfig['variables'],
      targets: structuredClone(raw['targets']) as OptimizerConfig['targets'],
      autoAlgorithm: typeof raw['autoAlgorithm'] === 'boolean' ? raw['autoAlgorithm'] : d.autoAlgorithm,
      algorithm: (algo as OptimizerConfig['algorithm']) ?? d.algorithm,
      seed: num('seed', d.seed),
      maxEvaluations: raw['maxEvaluations'] === null || raw['maxEvaluations'] === undefined ? null : num('maxEvaluations', 0) || null,
      maxCombinations: num('maxCombinations', d.maxCombinations),
      genetic: { ...d.genetic, ...(isRec(raw['genetic']) ? (raw['genetic'] as object) : {}) },
      differential: { ...d.differential, ...(isRec(raw['differential']) ? (raw['differential'] as object) : {}) },
    },
  };
}

/**
 * Accepts a workspace project file or a bare P0 economy model JSON.
 * Returns a NEW project object (ids kept for projects so conflicts can be detected).
 */
export function importJson(text: string, lang: Lang, now = Date.now()): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: { code: 'invalid-json', detail: e instanceof Error ? e.message : String(e) } };
  }
  if (!isRec(data)) return { ok: false, error: { code: 'not-a-project' } };

  // Bare engine model (P0 serialisation)?
  if (data['kind'] === undefined && 'facilities' in data && 'base' in data) {
    const issues = validateModel(data);
    if (issues.length) return { ok: false, error: { code: 'invalid-model', issues } };
    const model = structuredClone(data) as unknown as EconomyModel;
    const ui = defaultUi();
    ui.selectedFacilityId = model.facilities[0]?.id ?? null;
    ui.selectedPlayerId = ui.simPlayerId = 'player-1';
    return {
      ok: true,
      source: 'model',
      droppedRun: false,
      project: {
        kind: PROJECT_KIND,
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id: newId('p'),
        name: model.name || IMPORTED_MODEL_NAME[lang],
        createdAt: now,
        updatedAt: now,
        template: 'blank',
        model,
        layout: autoLayout(model),
        players: [{ id: 'player-1', name: PLAYER_NAMES['regular']![lang], incomeMultiplier: 1, strategy: { type: 'cheapest' }, seed: 1 }],
        optimizer: defaultOptimizer(),
        run: null,
        ui,
        builtinNames: { facilities: {}, players: { 'player-1': 'regular' } },
        nameKey: null,
      },
    };
  }

  if (data['kind'] !== PROJECT_KIND) return { ok: false, error: { code: 'not-a-project' } };
  const version = data['schemaVersion'];
  if (!finite(version) || !Number.isInteger(version) || version < 1) return { ok: false, error: { code: 'not-a-project' } };
  if (version > PROJECT_SCHEMA_VERSION) return { ok: false, error: { code: 'newer-version', version } };
  // (version 1 is the only one so far; future migrations go here, oldest first.)

  const issues = validateModel(data['model']);
  if (issues.length) return { ok: false, error: { code: 'invalid-model', issues } };
  const model = structuredClone(data['model']) as EconomyModel;
  const pl = checkPlayers(model, data['players']);
  if ('error' in pl) return { ok: false, error: { code: 'invalid-players', detail: pl.error } };
  const op = checkOptimizer(data['optimizer']);
  if ('error' in op) return { ok: false, error: { code: 'invalid-optimizer', detail: op.error } };

  const layout = autoLayout(model);
  if (isRec(data['layout'])) {
    for (const [k, v] of Object.entries(data['layout'])) {
      if (layout[k] && isRec(v) && finite(v['x']) && finite(v['y'])) layout[k] = { x: v['x'], y: v['y'] };
    }
  }
  // built-in name markers: kept from the file, or derived from exact built-in spellings for older files
  const builtinNames = parseBuiltinNames(data['builtinNames']) ?? deriveBuiltinNames(model, pl.players);
  const name = typeof data['name'] === 'string' && data['name'].trim() ? data['name'] : model.name || 'Imported';
  const rawKey = data['nameKey'];
  const nameKey = rawKey === null ? null : typeof rawKey === 'string' && rawKey in PROJECT_NAMES && projectNameKey(name, rawKey as never) === rawKey ? (rawKey as ProjectDoc['template']) : projectNameKey(name);
  const currencyUnit = typeof data['currencyUnit'] === 'string' ? data['currencyUnit'].trim().slice(0, 12) : '';
  const ui = defaultUi();
  if (isRec(data['ui'])) {
    const u = data['ui'];
    if (PAGES.includes(u['page'] as never)) ui.page = u['page'] as ProjectDoc['ui']['page'];
    if (u['editorMode'] === 'table') ui.editorMode = 'table';
    if (typeof u['showAdvanced'] === 'boolean') ui.showAdvanced = u['showAdvanced'];
    if (typeof u['simAuto'] === 'boolean') ui.simAuto = u['simAuto'];
    if (Number.isInteger(u['simCycle']) && (u['simCycle'] as number) >= 0) ui.simCycle = u['simCycle'] as number;
    if (u['precision'] === 'full') ui.precision = 'full';
    if (u['simView'] === 'compare') ui.simView = 'compare';
    if (Array.isArray(u['compareIds']) && u['compareIds'].every((x) => typeof x === 'string')) ui.compareIds = [...(u['compareIds'] as string[])];
    if (typeof u['compareBaseId'] === 'string') ui.compareBaseId = u['compareBaseId'];
  }
  ui.selectedFacilityId = model.facilities[0]?.id ?? null;
  ui.selectedPlayerId = ui.simPlayerId = pl.players[0]!.id;

  // A stored run is kept only if it is structurally complete; otherwise dropped (not trusted).
  const run = data['run'];
  const runOk =
    isRec(run) && isRec(run['snapshot']) && isRec(run['result']) && isRec(run['problem']) && validateModel((run['snapshot'] as Record<string, unknown>)['model']).length === 0;

  return {
    ok: true,
    source: 'project',
    droppedRun: run != null && !runOk,
    project: {
      kind: PROJECT_KIND,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id: typeof data['id'] === 'string' && data['id'] ? data['id'] : newId('p'),
      name,
      createdAt: finite(data['createdAt']) ? data['createdAt'] : now,
      updatedAt: now,
      template: 'blank',
      model,
      layout,
      players: pl.players,
      optimizer: op.optimizer,
      run: runOk ? (structuredClone(run) as unknown as ProjectDoc['run']) : null,
      ui,
      builtinNames,
      nameKey,
      currencyUnit,
    },
  };
}
