/** Number formatting for the workspace. Missing values are never shown as 0. */
import type { Lang } from './model/project.ts';

const nf = new Map<string, Intl.NumberFormat>();
function fmt(maxFrac: number, minFrac = 0): Intl.NumberFormat {
  const k = `${maxFrac}:${minFrac}`;
  let f = nf.get(k);
  if (!f) {
    f = new Intl.NumberFormat('en-US', { maximumFractionDigits: maxFrac, minimumFractionDigits: minFrac });
    nf.set(k, f);
  }
  return f;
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
  const unit = lang === 'ko' ? '초' : ' s';
  if (!Number.isFinite(x)) return `∞${unit}`;
  const s = precision === 'full' ? fmt(10).format(x) : fmt(2, 2).format(x);
  return `${s}${unit}`;
}

/** Bare seconds value (no unit) for metric cards. */
export function secsValue(x: number | null | undefined, precision: Precision = 2): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  if (!Number.isFinite(x)) return '∞';
  return precision === 'full' ? fmt(10).format(x) : fmt(2, 2).format(x);
}

export function money(x: number | null | undefined, lang: Lang): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  return lang === 'ko' ? `${num(x)}원` : `${num(x)} C`;
}

export function pct(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  const s = fmt(2).format(x * 100);
  return `${x > 0 ? '+' : ''}${s}%`;
}

export function signed(x: number | null | undefined, maxFrac = 2): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  return `${x > 0 ? '+' : ''}${num(x, maxFrac)}`;
}

/** Relative change (after − before) / |before|; null when undefined. */
export function rate(before: number | null | undefined, after: number | null | undefined): number | null {
  if (before === null || before === undefined || after === null || after === undefined) return null;
  if (!Number.isFinite(before) || !Number.isFinite(after) || before === 0) return null;
  return (after - before) / Math.abs(before);
}

export function dateTime(ts: number, lang: Lang): string {
  return new Date(ts).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function clock(ts: number, lang: Lang): string {
  return new Date(ts).toLocaleTimeString(lang === 'ko' ? 'ko-KR' : 'en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function duration(ms: number, lang: Lang): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return lang === 'ko' ? `${s.toFixed(1)}초` : `${s.toFixed(1)} s`;
}

/** A signed difference with its unit; times keep two decimals ("+10.00초"), other values are trimmed. */
export function signedDelta(d: number, unit: string, isTime: boolean): string {
  return isTime ? `${d >= 0 ? '+' : ''}${secsValue(d, 2)}${unit}` : signed(d, 2);
}
