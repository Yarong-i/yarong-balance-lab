/// <reference lib="webworker" />
/**
 * Runs P0 engine simulations off the UI thread. A request is a batch of
 * (model, options) jobs; the reply carries every SimulationResult unchanged.
 */
import { simulate, type EconomyModel, type SimulationOptions, type SimulationResult } from '../engine/index.ts';
import { trimResult, type Trim } from './trim.ts';

export interface SimJob {
  key: string;
  model: EconomyModel;
  options: SimulationOptions;
  /** Send back only the parts a caller reads (see trim.ts); default: the full result. */
  trim?: Trim;
}
export type SimRequest = { runId: number; jobs: SimJob[] };
export type SimResponse =
  | { runId: number; ok: true; results: Record<string, SimulationResult>; elapsedMs: number }
  | { runId: number; ok: false; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<SimRequest>) => {
  const { runId, jobs } = e.data;
  const t0 = performance.now();
  try {
    const results: Record<string, SimulationResult> = {};
    for (const j of jobs) results[j.key] = trimResult(simulate(j.model, j.options), j.trim);
    ctx.postMessage({ runId, ok: true, results, elapsedMs: performance.now() - t0 } satisfies SimResponse);
  } catch (err) {
    ctx.postMessage({ runId, ok: false, message: err instanceof Error ? err.message : String(err) } satisfies SimResponse);
  }
};
