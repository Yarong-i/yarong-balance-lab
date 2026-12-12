/**
 * Shared helpers for bench/tune.ts and bench/study.ts (P1.5).
 * Metric definitions follow docs/BENCHMARK_RESULTS.md §1.3.
 */
import {
  compareCandidates,
  evaluateModel,
  quantizeLoss,
  runOptimization,
  SearchSpace,
  type CandidateResult,
  type OptimizationProblem,
  type OptimizationResult,
  type OptimizerSettings,
} from '../src/optimizer/index.ts';
import type { BenchProblem } from './problems.ts';

export interface Reference {
  /** 'proven' = exhaustive optimum; 'found' = best over all benchmark runs (large problems). */
  kind: 'proven' | 'found';
  best: CandidateResult;
  totalCombinations: number;
  /** small only: candidates with the optimal (quantised) loss, and the share of the space on the most common loss value. */
  optimaCount?: number;
  plateauShare?: number;
  exhaustiveMs?: number;
}

/** Exhaustive reference + landscape statistics for a small problem. */
export function exhaustiveReference(p: OptimizationProblem): Reference {
  const r = runOptimization(p, { algorithm: 'exhaustive' });
  if (!r.best || !r.proven) throw new Error(`no proven reference (${r.terminationReason}, ${r.outcome})`);
  // landscape scan (separate pass so the timing above is the optimiser's)
  const sp = new SearchSpace(p);
  const counts = new Map<number, number>();
  let optima = 0;
  const bestLoss = quantizeLoss(r.best.evaluation.totalLoss);
  const genes = new Array<number>(sp.domains.length).fill(0);
  for (;;) {
    const e = evaluateModel(p, sp.model(genes), sp.change(genes));
    const q = quantizeLoss(e.totalLoss);
    counts.set(q, (counts.get(q) ?? 0) + 1);
    if (e.requiredSatisfied === r.best.evaluation.requiredSatisfied && q === bestLoss) optima++;
    let i = genes.length - 1;
    while (i >= 0) {
      genes[i]!++;
      if (genes[i]! < sp.domains[i]!.length) break;
      genes[i] = 0;
      i--;
    }
    if (i < 0) break;
  }
  return {
    kind: 'proven',
    best: r.best,
    totalCombinations: r.totalCombinations,
    optimaCount: optima,
    plateauShare: Math.max(...counts.values()) / r.totalCombinations,
    exhaustiveMs: r.elapsedMs,
  };
}

/** "Reached the optimal loss": required targets as good as the reference and total loss ≤ reference (quantised). */
export function reachesLoss(c: CandidateResult | null, ref: CandidateResult): boolean {
  if (!c) return false;
  const a = c.evaluation;
  const b = ref.evaluation;
  if (b.requiredSatisfied && !a.requiredSatisfied) return false;
  if (!b.requiredSatisfied && quantizeLoss(a.requiredLoss) > quantizeLoss(b.requiredLoss)) return false;
  return quantizeLoss(a.totalLoss) <= quantizeLoss(b.totalLoss);
}

/** Evaluations until the best-so-far first reached the reference loss (null = never). */
export function firstHit(r: OptimizationResult, ref: CandidateResult): number | null {
  for (const p of r.improvements) {
    const ok =
      (p.requiredSatisfied || !ref.evaluation.requiredSatisfied) &&
      quantizeLoss(p.totalLoss) <= quantizeLoss(ref.evaluation.totalLoss) &&
      (p.requiredSatisfied || quantizeLoss(p.requiredLoss) <= quantizeLoss(ref.evaluation.requiredLoss));
    if (ok) return p.evaluations;
  }
  return null;
}

export const median = (xs: number[]): number => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
export const quantile = (xs: number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
};
export const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
export const std = (xs: number[]): number => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
};
export const fmt = (x: number): string =>
  !Number.isFinite(x) ? '—' : x === 0 ? '0' : Math.abs(x) < 1e-3 || Math.abs(x) >= 1e4 ? x.toExponential(2) : x.toFixed(3);

/** Two-sided exact sign test p-value (ties dropped). */
export function signTest(wins: number, losses: number): number {
  const n = wins + losses;
  if (n === 0) return 1;
  const k = Math.min(wins, losses);
  let p = 0;
  let c = 1; // C(n, 0)
  for (let i = 0; i <= k; i++) {
    p += c;
    c = (c * (n - i)) / (i + 1);
  }
  return Math.min(1, (2 * p) / 2 ** n);
}

export interface Arm {
  label: string;
  settings: Omit<OptimizerSettings, 'seed' | 'maxEvaluations'>;
}

/** A run that ends on the real-evaluation budget: generation caps are set high, early stop off. */
export function budgetSettings(arm: Arm, budget: number, seed: number): OptimizerSettings {
  const s: OptimizerSettings = { ...arm.settings, seed, maxEvaluations: budget };
  // Generation cap = 10 × (budget / population): bounds wall-clock when a converged population
  // only produces cached duplicates; such runs end with fewer real evaluations (reported).
  if (s.algorithm === 'genetic') {
    const pop = s.genetic?.populationSize ?? 100;
    s.genetic = { ...s.genetic, patience: 0, generations: Math.ceil((10 * budget) / pop) };
  }
  if (s.algorithm === 'differential') {
    const np = s.differential?.populationSize ?? 20;
    s.differential = { ...s.differential, patience: 0, generations: Math.ceil((10 * budget) / np) };
  }
  return s;
}

export interface RunRecord {
  problem: string;
  arm: string;
  budget: number;
  seed: number;
  loss: number;
  requiredSatisfied: boolean;
  reached: boolean;
  exactKey: boolean;
  firstHit: number | null;
  evaluations: number;
  cacheHits: number;
  requests: number;
  ms: number;
  reason: string;
}

export function record(p: BenchProblem, arm: string, budget: number, seed: number, r: OptimizationResult, ref: CandidateResult | null): RunRecord {
  return {
    problem: p.id,
    arm,
    budget,
    seed,
    loss: r.best!.evaluation.totalLoss,
    requiredSatisfied: r.best!.evaluation.requiredSatisfied,
    reached: ref ? reachesLoss(r.best, ref) : false,
    exactKey: ref ? r.best!.key === ref.key : false,
    firstHit: ref ? firstHit(r, ref) : null,
    evaluations: r.evaluations,
    cacheHits: r.cacheHits,
    requests: r.candidateRequests,
    ms: r.elapsedMs,
    reason: r.terminationReason,
  };
}

export function bestOf(results: OptimizationResult[]): CandidateResult {
  return results.map((r) => r.best!).reduce((a, b) => (compareCandidates(b, a) < 0 ? b : a));
}

export interface Summary {
  n: number;
  reachRate: number;
  exactRate: number;
  reqRate: number;
  medianLoss: number;
  worstLoss: number;
  iqrLoss: number;
  stdLoss: number;
  medianFirstHit: number;
  /** COCO-style expected running time: Σ evaluations (all runs) / #successes. */
  ert: number;
  meanEvaluations: number;
  dupRatio: number;
  medianMs: number;
  maxMs: number;
}

export function summarise(rs: RunRecord[]): Summary {
  const losses = rs.map((r) => r.loss);
  const succ = rs.filter((r) => r.firstHit !== null);
  return {
    n: rs.length,
    reachRate: rs.filter((r) => r.reached).length / rs.length,
    exactRate: rs.filter((r) => r.exactKey).length / rs.length,
    reqRate: rs.filter((r) => r.requiredSatisfied).length / rs.length,
    medianLoss: median(losses),
    worstLoss: Math.max(...losses),
    iqrLoss: quantile(losses, 0.75) - quantile(losses, 0.25),
    stdLoss: std(losses),
    medianFirstHit: median(succ.map((r) => r.firstHit!)),
    ert: succ.length ? rs.reduce((a, r) => a + (r.firstHit ?? r.evaluations), 0) / succ.length : Infinity,
    meanEvaluations: mean(rs.map((r) => r.evaluations)),
    dupRatio: rs.reduce((a, r) => a + r.cacheHits, 0) / rs.reduce((a, r) => a + r.requests, 0),
    medianMs: median(rs.map((r) => r.ms)),
    maxMs: Math.max(...rs.map((r) => r.ms)),
  };
}

export const pct = (x: number): string => `${(100 * x).toFixed(0)}%`;

export function environment(): string {
  return `Node ${process.version} · ${process.platform}/${process.arch} · ${new Date().toISOString()}`;
}
