/**
 * Supported interface languages. To add a language: add it to `Lang` (model/project.ts), add a row here,
 * add its dictionary to i18n.ts (the key/placeholder check in tests/i18n.test.ts lists anything missing),
 * and add its names to model/builtinNames.ts.
 */
import type { Lang } from './model/project.ts';

export interface LangInfo {
  id: Lang;
  /** The language's own name, shown in the switcher regardless of the current language. */
  native: string;
  /** BCP 47 locale for numbers, dates and times. */
  locale: string;
}

export const LANGS: readonly LangInfo[] = [
  { id: 'ko', native: '한국어', locale: 'ko-KR' },
  { id: 'en', native: 'English', locale: 'en-US' },
];

/** Used when the browser's preferred language is not supported. */
export const FALLBACK_LANG: Lang = 'en';

export function localeOf(lang: Lang): string {
  return LANGS.find((l) => l.id === lang)?.locale ?? 'en-US';
}

/**
 * The language to start with on a first visit: the browser's preferred (first) language when it is
 * supported, otherwise English. "ko", "ko-KR" → ko; "en-GB", "ja-JP", "fr" → en.
 */
export function detectLang(preferred: readonly (string | undefined | null)[]): Lang {
  const first = preferred.find((x): x is string => typeof x === 'string' && x.trim() !== '');
  if (!first) return FALLBACK_LANG;
  const base = first.trim().toLowerCase().split(/[-_]/)[0];
  return LANGS.find((l) => l.id === base)?.id ?? FALLBACK_LANG;
}

/** The browser's language preferences, most preferred first. */
export function browserLanguages(): string[] {
  if (typeof navigator === 'undefined') return [];
  const list = Array.isArray(navigator.languages) ? [...navigator.languages] : [];
  return list.length ? list : navigator.language ? [navigator.language] : [];
}
