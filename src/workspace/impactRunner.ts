/**
 * Runs price-impact simulations in the simulation worker, one job per message, so progress can be shown and
 * the run can be stopped between jobs (stopping also terminates the worker, ending a long job at once).
 * Each run has its own channel: a stopped or replaced run can never deliver results to a newer one.
 */
import type { SimulationResult } from '../engine/index.ts';
import { SimChannel, type SimJob } from '../workers/simClient.ts';

export class StoppedError extends Error {
  constructor() {
    super('stopped');
  }
}

export interface ImpactRun {
  /** Resolves with results by job key in job order; rejects with StoppedError when stopped. */
  done: Promise<{ results: Map<string, SimulationResult>; elapsedMs: number }>;
  stop: () => void;
}

export function runJobs(jobs: SimJob[], onProgress: (done: number, total: number) => void): ImpactRun {
  const channel = new SimChannel();
  let stopped = false;
  let rejectStop: (e: Error) => void = () => {};
  const stopSignal = new Promise<never>((_, reject) => {
    rejectStop = reject;
  });
  stopSignal.catch(() => {});

  const work = (async () => {
    const t0 = performance.now();
    const results = new Map<string, SimulationResult>();
    for (let i = 0; i < jobs.length; i++) {
      if (stopped) throw new StoppedError();
      const batch = await Promise.race([channel.run([jobs[i]!]), stopSignal]);
      if (stopped) throw new StoppedError();
      results.set(jobs[i]!.key, batch.results[jobs[i]!.key]!);
      onProgress(i + 1, jobs.length);
      // let the page paint between jobs when the fallback (no Worker) runs synchronously
      if (typeof Worker === 'undefined') await new Promise((r) => setTimeout(r, 0));
    }
    channel.dispose();
    return { results, elapsedMs: performance.now() - t0 };
  })();

  return {
    done: work,
    stop: () => {
      if (stopped) return;
      stopped = true;
      channel.dispose();
      rejectStop(new StoppedError());
    },
  };
}
