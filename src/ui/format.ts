export function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined) return '—';
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e9 || a < 1e-3)) return v.toExponential(3);
  return v.toLocaleString(undefined, { maximumFractionDigits: digits });
}

/** Seconds → "1h 02m 03.4s" (always shows the raw seconds in a title). */
export function fmtTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return '—';
  if (!Number.isFinite(sec)) return String(sec);
  const s = Math.max(0, sec);
  if (s < 60) return `${s.toFixed(1)}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = r.toFixed(1).padStart(4, '0');
  return h > 0 ? `${h}h ${mm}m ${ss}s` : `${m}m ${ss}s`;
}
