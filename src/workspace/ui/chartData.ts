/**
 * Display-only reduction of chart data (P3.3). Engine results are never changed: these functions pick a subset
 * of the real points to draw, so every point on screen is an actual engine value at its actual time.
 *
 * Income is constant between events, so a step series can be thinned per time bucket (≈ one per pixel column)
 * by keeping, in each bucket, its first and last point and its lowest and highest point. Consecutive kept points
 * from neighbouring buckets are neighbours in the original series, so nothing is moved across a bucket edge; only
 * detail narrower than a bucket is merged, and its extremes stay visible. Always kept: the first and last point,
 * and both sides of every fall in income (a rebirth reset: the value just before and just after).
 */
import type { IncomePoint } from '../../engine/index.ts';

/** Points drawn per series at most ≈ 4 × buckets + rebirth points. */
export const STEP_BUCKETS = 400;

export function reduceSteps(points: readonly IncomePoint[], buckets = STEP_BUCKETS): IncomePoint[] {
  const n = points.length;
  if (n <= buckets * 4) return points as IncomePoint[];
  const t0 = points[0]!.time;
  const span = points[n - 1]!.time - t0;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  let bucket = -1;
  let first = 0;
  let last = 0;
  let lo = 0;
  let hi = 0;
  const flush = () => {
    if (bucket < 0) return;
    keep[first] = keep[last] = keep[lo] = keep[hi] = 1;
  };
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    if (i > 0 && p.incomePerSecond < points[i - 1]!.incomePerSecond) keep[i - 1] = keep[i] = 1;
    const b = span > 0 ? Math.min(buckets - 1, Math.floor(((p.time - t0) / span) * buckets)) : 0;
    if (b !== bucket) {
      flush();
      bucket = b;
      first = last = lo = hi = i;
      continue;
    }
    last = i;
    if (p.incomePerSecond < points[lo]!.incomePerSecond) lo = i;
    if (p.incomePerSecond > points[hi]!.incomePerSecond) hi = i;
  }
  flush();
  const out: IncomePoint[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i]!);
  return out;
}

/**
 * Thins a rising line of cumulative times (time to each step of a cycle) to at most ≈ `max` points: the first and
 * last step, evenly spaced steps, and both ends of the largest jumps (the longest waits). Values are untouched.
 */
export function reduceLine<T extends { t: number }>(steps: readonly T[], max = 240): T[] {
  const n = steps.length;
  if (n <= max) return steps as T[];
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const even = Math.floor(max * 0.75);
  for (let i = 0; i < even; i++) keep[Math.round((i * (n - 1)) / (even - 1))] = 1;
  const jumps = Array.from({ length: n - 1 }, (_, i) => i + 1).sort((a, b) => steps[b]!.t - steps[b - 1]!.t - (steps[a]!.t - steps[a - 1]!.t) || a - b);
  for (const i of jumps.slice(0, Math.floor(max * 0.125))) keep[i - 1] = keep[i] = 1;
  const out: T[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(steps[i]!);
  return out;
}
