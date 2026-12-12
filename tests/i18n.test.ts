// P2.3: translation checks — every language has every key, the same placeholders, no leftovers,
// no unused keys, and no user-facing text hard-coded outside the dictionary.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DICTS, fill } from '../src/workspace/i18n.ts';
import { LANGS, detectLang } from '../src/workspace/locale.ts';
import { FACILITY_NAMES, GENERATED_NAMES, IMPORTED_MODEL_NAME, PLAYER_NAMES, PROJECT_NAMES } from '../src/workspace/model/builtinNames.ts';
import { TEMPLATES } from '../src/workspace/model/project.ts';

const SRC = join(__dirname, '..', 'src', 'workspace');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : /\.tsx?$/.test(n) ? [join(dir, n)] : []));
const sources = files(SRC).map((f) => ({ f, text: readFileSync(f, 'utf8') }));
const ko = DICTS.ko as Record<string, string>;
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
/** Supplied to every string by useT (the project's currency unit); a language may use either form. */
const IMPLICIT = new Set(['unit', 'unitPs']);
const explicit = (s: string) => [...new Set(placeholders(s).filter((p) => !IMPLICIT.has(p!)))].join();
/** Intentionally empty values. */
const EMPTY_OK = new Set(['state.desc.none', 'unitCount']);

describe('dictionaries', () => {
  it('every supported language has a dictionary with exactly the Korean keys', () => {
    for (const l of LANGS) {
      const d = DICTS[l.id] as Record<string, string>;
      expect(d, l.id).toBeTruthy();
      const missing = Object.keys(ko).filter((k) => !(k in d));
      const extra = Object.keys(d).filter((k) => !(k in ko));
      expect({ lang: l.id, missing, extra }).toEqual({ lang: l.id, missing: [], extra: [] });
    }
  });

  it('every key uses the same placeholders in every language', () => {
    const bad: string[] = [];
    for (const l of LANGS) {
      const d = DICTS[l.id] as Record<string, string>;
      for (const k of Object.keys(ko)) if (explicit(ko[k]!) !== explicit(d[k]!)) bad.push(`${l.id}:${k} ${explicit(ko[k]!)} ≠ ${explicit(d[k]!)}`);
    }
    expect(bad).toEqual([]);
  });

  it('no empty or untranslated values; English has no Korean text', () => {
    const bad: string[] = [];
    for (const l of LANGS) {
      const d = DICTS[l.id] as Record<string, string>;
      for (const [k, v] of Object.entries(d)) {
        if (!v.trim() && !EMPTY_OK.has(k)) bad.push(`${l.id}:${k} empty`);
        if (l.id !== 'ko' && /[ㄱ-ㆎ가-힣]/.test(v)) bad.push(`${l.id}:${k} has Korean`);
        if (/\{\s|\s\}|\{\{|\}\}/.test(v)) bad.push(`${l.id}:${k} malformed placeholder`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('every placeholder a call site passes exists in the string (call sites checked by the compiler for keys)', () => {
    // literal calls t('key', { a: …, b: … }) — the names passed must all appear in the string
    const bad: string[] = [];
    const re = /\bt\('([\w.-]+)',\s*\{([^{}]*)\}\)/g;
    for (const { f, text } of sources) {
      for (const m of text.matchAll(re)) {
        const key = m[1]!;
        if (!(key in ko)) continue;
        // top-level names only: drop nested call arguments first
        let args = m[2]!;
        for (let k = 0; k < 5; k++) args = args.replace(/\([^()]*\)/g, '');
        const passed = [...args.matchAll(/(?:^|,)\s*(\w+)\s*(?=:|,|$)/g)].map((x) => x[1]!);
        const need = new Set<string>(placeholders(ko[key]!).filter((x): x is string => !!x));
        for (const p of passed) if (!need.has(p)) bad.push(`${f.replace(SRC, '')}: ${key} gets {${p}} it doesn’t use`);
        for (const p of need) if (!IMPLICIT.has(p) && !passed.includes(p)) bad.push(`${f.replace(SRC, '')}: ${key} needs {${p}}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('fill leaves unknown placeholders visible instead of printing "undefined"', () => {
    expect(fill('a {x} b', {})).toBe('a {x} b');
  });

  it('has no unused keys', () => {
    const all = sources.map((s) => s.text).join('\n');
    // keys built at runtime: t(`state.${x}`), t(`algo.desc.${x}` …), `${bf.group === 'base' ? 'b' : 'r'}.${key}`, field help keys, …
    const prefixes = new Set<string>(['b.', 'r.', 'f.', 'help.']);
    for (const m of all.matchAll(/`([a-z][\w.-]*\.)\$\{/g)) prefixes.add(m[1]!);
    const unused = Object.keys(ko).filter((k) => {
      if (all.includes(`'${k}'`) || all.includes(`"${k}"`)) return false;
      return ![...prefixes].some((p) => k.startsWith(p));
    });
    expect(unused).toEqual([]);
  });
});

describe('hard-coded text', () => {
  // data files that hold translations by design
  const EXEMPT = /[\\/](i18n|locale|builtinNames)\.ts$/;
  const strip = (line: string) => line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/\/\*.*?\*\//g, '');

  it('no Korean text outside the dictionaries', () => {
    const bad: string[] = [];
    for (const { f, text } of sources) {
      if (EXEMPT.test(f)) continue;
      text.split('\n').forEach((l, i) => {
        if (/[ㄱ-ㆎ가-힣]/.test(strip(l))) bad.push(`${f.replace(SRC, '')}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it('no English words written directly in JSX text or text attributes', () => {
    const bad: string[] = [];
    for (const { f, text } of sources.filter((s) => s.f.endsWith('.tsx'))) {
      text.split('\n').forEach((l, i) => {
        const c = strip(l);
        if (/>\s*[A-Za-z][A-Za-z ,.'!?:-]{2,}\s*</.test(c) || /\b(title|placeholder|aria-label|alt|label|ariaLabel)="[^"]*[A-Za-z]{3,}[^"]*"/.test(c)) bad.push(`${f.replace(SRC, '')}:${i + 1} ${c.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });
});

describe('built-in names and templates', () => {
  it('every built-in name and template title exists in every language', () => {
    const tables = { ...FACILITY_NAMES, ...PLAYER_NAMES, ...PROJECT_NAMES, ...GENERATED_NAMES, imported: IMPORTED_MODEL_NAME };
    for (const [k, n] of Object.entries(tables)) for (const l of LANGS) expect((n as Record<string, string>)[l.id]?.trim(), `${k}.${l.id}`).toBeTruthy();
    for (const tpl of TEMPLATES) {
      for (const l of LANGS) expect(tpl.title[l.id]).toBeTruthy();
      expect(`template.note.${tpl.id}` in ko).toBe(true);
    }
  });
});

describe('language detection', () => {
  it('Korean browsers start in Korean, every other language in English', () => {
    expect(detectLang(['ko-KR', 'en-US'])).toBe('ko');
    expect(detectLang(['ko'])).toBe('ko');
    expect(detectLang(['en-US'])).toBe('en');
    expect(detectLang(['en-GB', 'ko-KR'])).toBe('en'); // the first (preferred) language decides
    expect(detectLang(['ja-JP', 'ko-KR'])).toBe('en');
    expect(detectLang(['zh-CN'])).toBe('en');
    expect(detectLang(['fr'])).toBe('en');
    expect(detectLang([])).toBe('en');
    expect(detectLang([undefined, ''])).toBe('en');
  });
});
