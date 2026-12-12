/// <reference lib="webworker" />
/**
 * Runs the optimizer off the UI thread. One run per worker: the UI cancels a
 * run by terminating the worker, which stops it immediately even mid-search.
 * Every message carries the runId so stale messages can be ignored.
 */
import { runOptimization, type OptimizationProblem, type OptimizerSettings } from '../optimizer/index.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const PROGRESS_INTERVAL_MS = 100;

ctx.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type !== 'start') return;
  const { runId } = msg;
  const post = (m: WorkerResponse) => ctx.postMessage(m);
  let last = 0;
  try {
    const result = runOptimization(msg.problem as OptimizationProblem, msg.settings as OptimizerSettings, {
      now: () => performance.now(),
      onProgress: (progress) => {
        const t = performance.now();
        if (t - last < PROGRESS_INTERVAL_MS) return;
        last = t;
        post({ type: 'progress', runId, progress });
      },
    });
    post({ type: 'done', runId, result });
  } catch (err) {
    post({ type: 'error', runId, message: err instanceof Error ? err.message : String(err) });
  }
};
