/**
 * One simulation worker per "channel" (preview, simulation page, comparison…).
 * A new request supersedes the previous one on the same channel: if the worker
 * is still busy it is terminated, so a slow model never blocks newer input.
 * Falls back to synchronous simulation where Worker is unavailable (SSR/tests).
 */
import { simulate, type SimulationResult } from '../engine/index.ts';
import type { SimJob, SimRequest, SimResponse } from './simulation.worker.ts';
import { trimResult } from './trim.ts';

export type { SimJob };
export type SimBatch = { results: Record<string, SimulationResult>; elapsedMs: number };

export class SimChannel {
  private worker: Worker | null = null;
  private busy = false;
  private runId = 0;
  private pending: { resolve: (b: SimBatch) => void; reject: (e: Error) => void } | null = null;

  run(jobs: SimJob[]): Promise<SimBatch> {
    const runId = ++this.runId;
    if (typeof Worker === 'undefined') {
      const t0 = Date.now();
      const results: Record<string, SimulationResult> = {};
      for (const j of jobs) results[j.key] = trimResult(simulate(j.model, j.options), j.trim);
      return Promise.resolve({ results, elapsedMs: Date.now() - t0 });
    }
    if (this.busy && this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.pending?.reject(new SupersededError());
      this.pending = null;
    }
    const w = (this.worker ??= this.spawn());
    this.busy = true;
    return new Promise<SimBatch>((resolve, reject) => {
      this.pending = { resolve, reject };
      w.postMessage({ runId, jobs } satisfies SimRequest);
    });
  }

  private spawn(): Worker {
    const w = new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<SimResponse>) => {
      const m = e.data;
      if (m.runId !== this.runId) return;
      this.busy = false;
      const p = this.pending;
      this.pending = null;
      if (!p) return;
      if (m.ok) p.resolve({ results: m.results, elapsedMs: m.elapsedMs });
      else p.reject(new Error(m.message));
    };
    w.onerror = (e) => {
      this.busy = false;
      this.pending?.reject(new Error(e.message || 'Simulation worker error'));
      this.pending = null;
      this.worker?.terminate();
      this.worker = null;
    };
    return w;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending = null;
    this.busy = false;
  }
}

export class SupersededError extends Error {
  constructor() {
    super('superseded');
  }
}
