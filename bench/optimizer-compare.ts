/**
 * Random search vs genetic algorithm on verification problem 2 with the SAME
 * budget of real (non-cached) evaluations, over 20 seeds. Exhaustive search
 * provides the reference optimum.
 * Run: npm run bench:opt
 */
import { OPTIMIZATION_PRESETS, runOptimization, type OptimizationResult, type OptimizerSettings } from '../src/optimizer/index.ts';

const problem = OPTIMIZATION_PRESETS.find((p) => p.id === 'v2-multi')!.problem;
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const BUDGETS = [500, 1000, 2000, 4000];

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const fmt = (x: number) => (x === 0 ? '0' : x < 1e-3 || x >= 1e4 ? x.toExponential(2) : x.toFixed(4));

const ref = runOptimization(problem, { algorithm: 'exhaustive' });
const refBest = ref.best!;
const zeroLossInTop = ref.top.filter((c) => c.evaluation.totalLoss === 0).length;
console.log(`Node ${process.version} · ${process.platform}/${process.arch}`);
console.log(
  `Reference (exhaustive): ${ref.totalCombinations} combinations, ${ref.evaluations} evaluations, ${ref.elapsedMs.toFixed(0)} ms, ` +
    `best loss ${refBest.evaluation.totalLoss}, zero-loss candidates in top 5: ${zeroLossInTop}, ` +
    `2nd best loss ${fmt(ref.top[1]!.evaluation.totalLoss)}`,
);
console.log('');
console.log('| budget | algorithm | optimum reached | median loss | worst loss | mean evaluations | median ms | max ms | duplicate ratio | termination |');
console.log('| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');

function row(label: string, budget: number | string, runs: OptimizationResult[]): void {
  const losses = runs.map((r) => r.best!.evaluation.totalLoss);
  const reached = runs.filter((r) => r.best!.evaluation.requiredSatisfied && r.best!.evaluation.totalLoss <= refBest.evaluation.totalLoss).length;
  const ms = runs.map((r) => r.elapsedMs);
  const dup = runs.reduce((a, r) => a + r.cacheHits, 0) / runs.reduce((a, r) => a + r.candidateRequests, 0);
  const evals = runs.reduce((a, r) => a + r.evaluations, 0) / runs.length;
  const reasons = [...new Set(runs.map((r) => r.terminationReason))].join(', ');
  console.log(
    `| ${budget} | ${label} | ${reached}/${runs.length} (${((100 * reached) / runs.length).toFixed(0)}%) | ${fmt(median(losses))} | ${fmt(Math.max(...losses))} | ${evals.toFixed(0)} | ${median(ms).toFixed(1)} | ${Math.max(...ms).toFixed(1)} | ${(100 * dup).toFixed(1)}% | ${reasons} |`,
  );
}

// warm-up
runOptimization(problem, { algorithm: 'random', seed: 99, maxEvaluations: 500 });
runOptimization(problem, { algorithm: 'genetic', seed: 99, maxEvaluations: 500 });

for (const budget of BUDGETS) {
  const settings: Record<string, OptimizerSettings> = {
    random: { algorithm: 'random', maxEvaluations: budget },
    // Unlimited generations and no early stop: the run ends exactly at the shared budget.
    genetic: { algorithm: 'genetic', maxEvaluations: budget, genetic: { generations: 100_000, patience: 0 } },
  };
  for (const [label, s] of Object.entries(settings)) {
    row(label, budget, SEEDS.map((seed) => runOptimization(problem, { ...s, seed })));
  }
}

// Default GA settings (pop 100, 100 generations, patience 20, no budget) for reference.
row('genetic (defaults, no budget)', '—', SEEDS.map((seed) => runOptimization(problem, { algorithm: 'genetic', seed })));
