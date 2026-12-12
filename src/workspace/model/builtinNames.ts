/**
 * Built-in (sample) names in every language.
 *
 * Stored names are never rewritten by a language switch. Instead a project remembers which of its names are
 * still the built-in ones (`builtinNames`, `nameKey`); those are shown in the current language, everything
 * else exactly as stored. Renaming something removes its marker, so a name the user typed is never replaced.
 * Ids, prerequisites, plans, targets and run results never change.
 */
import type { EconomyModel } from '../../engine/index.ts';
import type { Lang, PlayerType, ProjectDoc, StoredRun, TemplateId } from './project.ts';

export interface BuiltinName {
  ko: string;
  en: string;
  /** Older spellings recognised when marking projects saved before P2.3. */
  aliases?: readonly string[];
}

/** Which names of a project are still the built-in ones: facility id → key, player id → key. */
export interface BuiltinNames {
  facilities: Record<string, string>;
  players: Record<string, string>;
}

/** Sample facilities, by facility id. */
export const FACILITY_NAMES: Record<string, BuiltinName> = {
  compressor: { ko: '압축기', en: 'Compactor', aliases: ['Compressor', '압축기 / Compressor'] },
  sorter: { ko: '분류기', en: 'Sorter', aliases: ['분류기 / Sorter'] },
  furnace: { ko: '용광로', en: 'Furnace', aliases: ['용광로 / Furnace'] },
  'final-unit': { ko: '최종 설비', en: 'Final Assembly', aliases: ['Final unit', '최종 설비 / Final unit'] },
  stall: { ko: '노점', en: 'Market Stall', aliases: ['Stall', '노점 / Stall'] },
  workshop: { ko: '공방', en: 'Workshop', aliases: ['공방 / Workshop'] },
  factory: { ko: '공장', en: 'Factory', aliases: ['공장 / Factory'] },
  logistics: { ko: '물류센터', en: 'Logistics Hub', aliases: ['Logistics hub', '물류센터 / Logistics hub'] },
};

/** Sample players, by key. */
export const PLAYER_NAMES: Record<string, BuiltinName> = {
  regular: { ko: '일반 플레이어', en: 'Regular player' },
  boosted: { ko: '수익 2배 패스', en: '2× income pass' },
  'style-a': { ko: 'A 즉시 구매형', en: 'A · Impulse buyer', aliases: ['A Cheapest'] },
  'style-b': { ko: 'B 투자 효율형', en: 'B · Efficiency planner', aliases: ['B Efficiency'] },
  'style-c': { ko: 'C 지정 순서형', en: 'C · Follows a build order', aliases: ['C Ordered'] },
  'style-d': { ko: 'D 무작위형', en: 'D · Random buyer', aliases: ['D Random'] },
};

/** Project titles of the templates. */
export const PROJECT_NAMES: Record<TemplateId, BuiltinName> = {
  scrap: { ko: '폐품 공장 참고 예제', en: 'Scrap Factory (sample)', aliases: ['Scrap factory sample'] },
  branching: { ko: '분기형 경제 예제', en: 'Branching Economy (sample)', aliases: ['Branching economy sample'] },
  players: { ko: '복수 플레이어 예제', en: 'Two Players (sample)', aliases: ['Multi-player sample'] },
  blank: { ko: '새 프로젝트', en: 'New project' },
};

/** Names given to things the user adds ({n}: number, {name}: original name). */
export const GENERATED_NAMES = {
  facility: { ko: '설비 {n}', en: 'Facility {n}' },
  player: { ko: '플레이어 {n}', en: 'Player {n}' },
  copy: { ko: '{name} 사본', en: '{name} (copy)' },
} as const;

export function generatedName(kind: keyof typeof GENERATED_NAMES, lang: Lang, vars: { n?: number; name?: string }): string {
  return GENERATED_NAMES[kind][lang].replace('{n}', String(vars.n ?? '')).replace('{name}', vars.name ?? '');
}

/** Name of an imported bare engine model without a name. */
export const IMPORTED_MODEL_NAME: BuiltinName = { ko: '가져온 모델', en: 'Imported model' };

const matches = (n: BuiltinName, name: string) => name === n.ko || name === n.en || (n.aliases?.includes(name) ?? false);

export function emptyBuiltinNames(): BuiltinNames {
  return { facilities: {}, players: {} };
}

/** Key of the template whose title `name` is (in any language), or null. */
export function projectNameKey(name: string, template?: TemplateId): TemplateId | null {
  if (template && matches(PROJECT_NAMES[template], name)) return template;
  for (const [k, n] of Object.entries(PROJECT_NAMES)) if (matches(n, name)) return k as TemplateId;
  return null;
}

/**
 * Markers for a project saved before P2.3 (or a file without them): a name counts as built-in only when it is
 * exactly a built-in spelling (facilities also need the sample's facility id). Edited names stay as they are.
 */
export function deriveBuiltinNames(model: EconomyModel, players: readonly PlayerType[]): BuiltinNames {
  const out = emptyBuiltinNames();
  for (const f of model.facilities) {
    const n = FACILITY_NAMES[f.id];
    if (n && matches(n, f.name)) out.facilities[f.id] = f.id;
  }
  for (const p of players) {
    const key = Object.keys(PLAYER_NAMES).find((k) => matches(PLAYER_NAMES[k]!, p.name));
    if (key) out.players[p.id] = key;
  }
  return out;
}

/** Keeps only well-formed markers that point at known built-in names. */
export function parseBuiltinNames(raw: unknown): BuiltinNames | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const pick = (v: unknown, table: Record<string, BuiltinName>) => {
    const o: Record<string, string> = {};
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) for (const [id, key] of Object.entries(v)) if (typeof key === 'string' && table[key]) o[id] = key;
    return o;
  };
  return { facilities: pick(r['facilities'], FACILITY_NAMES), players: pick(r['players'], PLAYER_NAMES) };
}

export function withoutMarker(names: BuiltinNames | undefined, kind: keyof BuiltinNames, id: string): BuiltinNames | undefined {
  if (!names || !(id in names[kind])) return names;
  const next = { ...names[kind] };
  delete next[id];
  return { ...names, [kind]: next };
}

// ---------------------------------------------------------------------------
// Display: the same document with built-in names in the current language
// ---------------------------------------------------------------------------

function localModel(m: EconomyModel, names: BuiltinNames, lang: Lang, projectName: string | null): EconomyModel {
  let changed = false;
  const facilities = m.facilities.map((f) => {
    const key = names.facilities[f.id];
    const n = key ? FACILITY_NAMES[key]?.[lang] : undefined;
    if (!n || n === f.name) return f;
    changed = true;
    return { ...f, name: n };
  });
  const name = projectName ?? m.name;
  if (!changed && name === m.name) return m;
  return { ...m, name, facilities };
}

function localPlayers(players: PlayerType[], names: BuiltinNames, lang: Lang): PlayerType[] {
  let changed = false;
  const out = players.map((p) => {
    const key = names.players[p.id];
    const n = key ? PLAYER_NAMES[key]?.[lang] : undefined;
    if (!n || n === p.name) return p;
    changed = true;
    return { ...p, name: n };
  });
  return changed ? out : players;
}

// Identity-stable caches, so memoised work keyed on p.model / p.players (simulations etc.) is not redone.
const modelCache = new WeakMap<EconomyModel, Map<string, EconomyModel>>();
const playerCache = new WeakMap<PlayerType[], Map<string, PlayerType[]>>();
const runCache = new WeakMap<StoredRun, Map<string, StoredRun>>();
const docCache = new WeakMap<ProjectDoc, { lang: Lang; doc: ProjectDoc }>();

function cached<K extends object, V>(cache: WeakMap<K, Map<string, V>>, k: K, key: string, make: () => V): V {
  let m = cache.get(k);
  if (!m) cache.set(k, (m = new Map()));
  let v = m.get(key);
  if (v === undefined) m.set(key, (v = make()));
  return v;
}

/** The project as shown in `lang`. Returns the same object when nothing changes. Never stored. */
export function localizeDoc(p: ProjectDoc, lang: Lang): ProjectDoc {
  const names = p.builtinNames;
  const projectName = p.nameKey ? PROJECT_NAMES[p.nameKey][lang] : null;
  const hasNames = !!names && (Object.keys(names.facilities).length > 0 || Object.keys(names.players).length > 0);
  if (!hasNames && (projectName === null || projectName === p.name)) return p;
  const hit = docCache.get(p);
  if (hit && hit.lang === lang) return hit.doc;
  const n = names ?? emptyBuiltinNames();
  const sig = `${lang}|${projectName ?? ''}|${JSON.stringify(n)}`;
  const model = cached(modelCache, p.model, sig, () => localModel(p.model, n, lang, projectName));
  const players = cached(playerCache, p.players, sig, () => localPlayers(p.players, n, lang));
  const run = p.run
    ? cached(runCache, p.run, sig, () => {
        const r = p.run!;
        const sm = localModel(r.snapshot.model, n, lang, projectName);
        const sp = localPlayers(r.snapshot.players, n, lang);
        return sm === r.snapshot.model && sp === r.snapshot.players ? r : { ...r, snapshot: { ...r.snapshot, model: sm, players: sp } };
      })
    : null;
  const doc: ProjectDoc = { ...p, name: projectName ?? p.name, model, players, run };
  docCache.set(p, { lang, doc });
  return doc;
}
