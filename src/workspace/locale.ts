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

/** Korean particles that depend on whether the previous syllable ends in a consonant. */
const JOSA = { topic: ['은', '는'], subject: ['이', '가'], with: ['과', '와'] } as const;
/** Korean readings of digits and Latin letters that end in a consonant (일, 삼, 육, 칠, 팔, 십 / 엘, 엠, 엔, 알). */
const CLOSED = new Set(['0', '1', '3', '6', '7', '8', 'l', 'm', 'n', 'r']);

/**
 * A name with the right Korean particle ("일반 플레이어는", "수익 2배 패스는", "Bob은"), or the bare name in other
 * languages. Unknown endings get both forms ("은(는)").
 */
export function withJosa(name: string, kind: keyof typeof JOSA, lang: Lang): string {
  if (lang !== 'ko') return name;
  const [closed, open] = JOSA[kind];
  const ch = [...name.trim()].reverse().find((c) => /[\p{L}\p{N}]/u.test(c));
  if (!ch) return `${name}${closed}(${open})`;
  const code = ch.codePointAt(0)!;
  if (code >= 0xac00 && code <= 0xd7a3) return `${name}${(code - 0xac00) % 28 ? closed : open}`;
  if (/[0-9a-z]/i.test(ch)) return `${name}${CLOSED.has(ch.toLowerCase()) ? closed : open}`;
  return `${name}${closed}(${open})`;
}
