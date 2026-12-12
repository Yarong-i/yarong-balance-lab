/**
 * Number formatting for the workspace (Intl, in the interface language's locale). Display only: values are
 * rounded for the screen, never in the data. Missing values are never shown as 0.
 */
import type { Lang } from './model/project.ts';
import { localeOf } from './locale.ts';
import { DICTS } from './i18n.ts';

let LOCALE = 'en-US';
/** Called with the interface language before rendering (useT does it). */
export function setFormatLang(lang: Lang): void {
  LOCALE = localeOf(lang);
}
const nf = new Map<string, Intl.NumberFormat>();
function fmt(maxFrac: number, minFrac = 0): Intl.NumberFormat {
  const k = `${LOCALE}:${maxFrac}:${minFrac}`;
  let f = nf.get(k);
  if (!f) {
    // signDisplay "negative": a value that rounds to zero is shown as 0, never "-0" (P5.1)
    f = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: maxFrac, minimumFractionDigits: minFrac, signDisplay: 'negative' } as unknown as Intl.NumberFormatOptions);
    nf.set(k, f);
  }
  return f;
}

/** "480원", "480 coins", "480 gold": no space before a Korean unit, a space otherwise. */
export function withUnit(value: string, unit: string): string {
  return value + unitSuffix(unit);
}

/** The text that follows a number for `unit` (chart tooltips etc.): "원", " coins", "" for none. */
export function unitSuffix(unit: string): string {
  if (!unit) return '';
  return /^[\u3131-\uD79D]/.test(unit) ? unit : ` ${unit}`;
}

export type Precision = 2 | 'full';

/** 1,234.57 — or exponent notation for huge / tiny magnitudes. */
export function num(x: number | null | undefined, maxFrac = 2): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  if (!Number.isFinite(x)) return x > 0 ? '∞' : '−∞';
  const a = Math.abs(x);
  if (a !== 0 && (a >= 1e15 || a < 1e-6)) return x.toExponential(3);
  return fmt(maxFrac).format(x);
}

/** Seconds: 2 decimals (fixed) or full precision (up to 10 decimals). */
export function secs(x: number | null | undefined, lang: Lang, precision: Precision = 2): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  const unit = DICTS[lang].sec;
  if (!Number.isFinite(x)) return withUnit('∞', unit);
  const s = precision === 'full' ? fmt(10).format(x) : fmt(2, 2).format(x);
  return withUnit(s, unit);
}

/** Bare seconds value (no unit) for metric cards. */
export function secsValue(x: number | null | undefined, precision: Precision = 2): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  if (!Number.isFinite(x)) return '∞';
  return precision === 'full' ? fmt(10).format(x) : fmt(2, 2).format(x);
}

/** An amount with the project's currency unit (`t('unitC')`). The unit is a label only: never converted. */
export function money(x: number | null | undefined, unit: string): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  return withUnit(num(x), unit);
}

/** Negative numbers use the minus sign (−, U+2212) everywhere on screen, matching the hand-written differences. */
export function minus(s: string): string {
  return s.replace(/^-/, '\u2212');
}

export function pct(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  const s = fmt(2).format(x * 100);
  return `${x > 0 && /[1-9]/.test(s) ? '+' : ''}${minus(s)}%`;
}

export function signed(x: number | null | undefined, maxFrac = 2): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  const s = num(x, maxFrac);
  return `${x > 0 && /[1-9]/.test(s) ? '+' : ''}${minus(s)}`;
}

/** Relative change (after − before) / |before|; null when undefined. */
export function rate(before: number | null | undefined, after: number | null | undefined): number | null {
  if (before === null || before === undefined || after === null || after === undefined) return null;
  if (!Number.isFinite(before) || !Number.isFinite(after) || before === 0) return null;
  return (after - before) / Math.abs(before);
}

export function dateTime(ts: number, lang: Lang): string {
  return new Date(ts).toLocaleString(localeOf(lang), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function clock(ts: number, lang: Lang): string {
  return new Date(ts).toLocaleTimeString(localeOf(lang), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function duration(ms: number, lang: Lang): string {
  if (ms < 1000) return `${fmt(0).format(Math.round(ms))} ms`;
  return withUnit(fmt(1, 1).format(ms / 1000), DICTS[lang].sec);
}

/** A signed difference with its unit; times keep two decimals ("+10.00초"), other values are trimmed. */
export function signedDelta(d: number, unit: string, isTime: boolean): string {
  return isTime ? `${d >= 0 ? '+' : ''}${minus(secsValue(d, 2))}${unit}` : signed(d, 2);
}
