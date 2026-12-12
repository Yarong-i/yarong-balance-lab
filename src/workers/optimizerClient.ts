import type { OptimizationProblem, OptimizationProgress, OptimizationResult, OptimizerSettings } from '../optimizer/index.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

export interface RunCallbacks {
  onProgress: (p: OptimizationProgress) => void;
  onDone: (r: OptimizationResult) => void;
  onError: (message: string) => void;
}

/**
 * Owns at most one worker. start() always terminates the previous worker, so a
 * new run can never receive messages from an older one; messages whose runId
 * is not the current run are dropped as a second guard.
 */
export class OptimizerClient {
  private worker: Worker | null = null;
  private runId = 0;

  start(problem: OptimizationProblem, settings: OptimizerSettings, cb: RunCallbacks): number {
    this.stop();
    const runId = ++this.runId;
    const worker = new Worker(new URL('./optimizer.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      if (m.runId !== this.runId) return;
      if (m.type === 'progress') cb.onProgress(m.progress);
      else if (m.type === 'done') {
        cb.onDone(m.result);
        this.dispose(worker);
      } else {
        cb.onError(m.message);
        this.dispose(worker);
      }
    };
    worker.onerror = (e) => {
      if (runId !== this.runId) return;
      cb.onError(e.message || 'Worker error');
      this.dispose(worker);
    };
    const req: WorkerRequest = { type: 'start', runId, problem, settings };
    worker.postMessage(req);
    return runId;
  }

  /** Cancels the current run immediately (terminates the worker). */
  stop(): void {
    this.runId++;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private dispose(w: Worker): void {
    if (this.worker === w) {
      w.terminate();
      this.worker = null;
    }
  }
}
