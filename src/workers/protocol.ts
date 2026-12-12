import type {
  OptimizationProblem,
  OptimizationProgress,
  OptimizationResult,
  OptimizerSettings,
} from '../optimizer/index.ts';

export type WorkerRequest = { type: 'start'; runId: number; problem: OptimizationProblem; settings: OptimizerSettings };

export type WorkerResponse =
  | { type: 'progress'; runId: number; progress: OptimizationProgress }
  | { type: 'done'; runId: number; result: OptimizationResult }
  | { type: 'error'; runId: number; message: string };
