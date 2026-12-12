/**
 * Shrinks a detailed simulation result to what the price-impact comparison reads, before it leaves the worker:
 * every purchase of cycle 1 (order), the first purchase of each facility (purchase time, wait before it) and the
 * first rebirth. Summary and per-cycle data stay as they are; the income series is dropped.
 * The simulation itself is unchanged — this only avoids copying tens of thousands of events per run.
 */
import type { SimulationResult } from '../engine/index.ts';

export type Trim = 'impact';

export function trimResult(r: SimulationResult, trim: Trim | undefined): SimulationResult {
  if (trim !== 'impact' || !r.timeline) return r;
  const seen = new Set<string>();
  const timeline = r.timeline.filter((e) => {
    if (e.type === 'rebirth') return e.rebirthIndex === 1;
    if (e.type !== 'purchase') return false;
    const first = !seen.has(e.facilityId);
    seen.add(e.facilityId);
    return first || e.rebirthCount === 0;
  });
  return { ...r, timeline, incomeSeries: [] };
}
