/**
 * Runs one auto-balancing job at a time in a Web Worker and keeps running while the user
 * moves between pages. The finished result is stored on the project it was started for,
 * together with a snapshot of the inputs (the original model is preserved).
 * Where Worker is unavailable (tests), the optimizer runs on a timer with shouldStop.
 */
import { runOptimization, type OptimizationProgress, type OptimizationResult } from '../../optimizer/index.ts';
import { OptimizerClient } from '../../workers/optimizerClient.ts';
import type { ProjectDoc, StoredRun } from '../model/project.ts';
import { buildProblem, buildSettings, countCombinations, snapshotOf } from '../model/problem.ts';
import type { WorkspaceStore } from './workspaceStore.ts';

export type RunnerState =
  | { status: 'idle' }
  | { status: 'running'; projectId: string; startedAt: number; progress: OptimizationProgress | null }
  | { status: 'cancelled'; projectId: string; startedAt: number; endedAt: number; progress: OptimizationProgress | null }
  | { status: 'error'; projectId: string; message: string }
  | { status: 'done'; projectId: string; result: OptimizationResult };

export class OptimizerRunner {
  private state: RunnerState = { status: 'idle' };
  private listeners = new Set<() => void>();
  private client: OptimizerClient | null = null;
  private stopFlag = false;
  private token = 0;
  private readonly store: WorkspaceStore;
  private readonly now: () => number;

  constructor(store: WorkspaceStore, now: () => number = () => Date.now()) {
    this.store = store;
    this.now = now;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.state;
  private set(s: RunnerState) {
    this.state = s;
    for (const l of this.listeners) l();
  }

  get busy(): boolean {
    return this.state.status === 'running';
  }

  start(shown: ProjectDoc): void {
    // the stored document, not the language-localised view the page shows (run inputs are frozen as stored)
    const p = this.store.getState().projects.find((x) => x.id === shown.id) ?? shown;
    this.stop(false);
    const token = ++this.token;
    const snapshot = snapshotOf(p);
    const problem = buildProblem(snapshot.model, snapshot.players, { variables: snapshot.variables, targets: snapshot.targets });
    const settings = buildSettings(p.optimizer, countCombinations(problem));
    const startedAt = this.now();
    const projectId = p.id;
    this.set({ status: 'running', projectId, startedAt, progress: null });

    const done = (result: OptimizationResult) => {
      if (token !== this.token) return;
      if (result.terminationReason === 'cancelled') {
        this.set({ status: 'cancelled', projectId, startedAt, endedAt: this.now(), progress: this.lastProgress() });
        return;
      }
      const run: StoredRun = { startedAt, finishedAt: this.now(), snapshot, problem, settings, result };
      this.store.setRun(projectId, run);
      this.set({ status: 'done', projectId, result });
    };
    const fail = (message: string) => {
      if (token === this.token) this.set({ status: 'error', projectId, message });
    };
    const progress = (pr: OptimizationProgress) => {
      if (token === this.token && this.state.status === 'running') this.set({ ...this.state, progress: pr });
    };

    if (typeof Worker === 'undefined') {
      this.stopFlag = false;
      setTimeout(() => {
        if (token !== this.token) return;
        try {
          done(runOptimization(problem, settings, { onProgress: progress, shouldStop: () => this.stopFlag }));
        } catch (e) {
          fail(e instanceof Error ? e.message : String(e));
        }
      }, 0);
      return;
    }
    this.client = new OptimizerClient();
    this.client.start(problem, settings, { onProgress: progress, onDone: done, onError: fail });
  }

  private lastProgress(): OptimizationProgress | null {
    return this.state.status === 'running' ? this.state.progress : null;
  }

  /** Cancels the running job immediately. */
  stop(report = true): void {
    this.stopFlag = true;
    if (this.state.status !== 'running') return;
    const s = this.state;
    this.token++;
    this.client?.stop();
    this.client = null;
    if (report) this.set({ status: 'cancelled', projectId: s.projectId, startedAt: s.startedAt, endedAt: this.now(), progress: s.progress });
  }

  dispose(): void {
    this.token++;
    this.client?.stop();
    this.client = null;
  }
}
