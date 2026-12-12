/**
 * P1.5 final comparison — EVALUATION problems only (never used for tuning).
 *  1. Same real-evaluation budget (100 / 1000 / 4000, capped at the space size), seeds 1–30.
 *  2. Same wall-clock budget (100 / 500 ms), seeds 1–30, on the four slowest problems.
 * Every arm gets the same seed; random search, GA and DE draw their initial
 * candidates (after the original) from the same seeded stream.
 * Run: npm run bench:study  [-- --json <path>]
 */
import { writeFileSync } from 'node:fs';
import { quantizeLoss, runOptimization, type CandidateResult, type OptimizationResult } from '../src/optimizer/index.ts';
import { benchProblems } from './problems.ts';
import {
  bestOf,
  budgetSettings,
  environment,
  exhaustiveReference,
  fmt,
  pct,
  record,
  signTest,
  summarise,
  type Arm,
  type Reference,
  type RunRecord,
} from './study-lib.ts';

const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);
const BUDGETS = [100, 1000, 4000];
const TIME_BUDGETS_MS = [100, 500];
const ARMS: Arm[] = [
  { label: 'random', settings: { algorithm: 'random' } },
  { label: 'GA (P1 default, pop 100)', settings: { algorithm: 'genetic' } },
  { label: 'GA (tuned, pop 20)', settings: { algorithm: 'genetic', genetic: { populationSize: 20 } } },
  { label: 'DE (tuned defaults)', settings: { algorithm: 'differential' } },
];
const jsonPath = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : undefined;

const problems = benchProblems().filter((p) => p.set === 'evaluation');
console.log(environment());
console.log(`Evaluation problems: ${problems.map((p) => p.id).join(', ')}`);
console.log(`Seeds ${SEEDS[0]}–${SEEDS.at(-1)} · budgets ${BUDGETS.join('/')} real evaluations (capped at the number of combinations)`);

// warm-up (JIT)
runOptimization(problems[0]!.problem, { algorithm: 'random', seed: 999, maxEvaluations: 300 });

// --- References ---------------------------------------------------------------
const refs = new Map<string, Reference>();
console.log('\n## References\n');
console.log('| problem | kind | combinations | reference | optimal loss | optima (same loss) | plateau share | exhaustive ms |');
console.log('| --- | --- | ---: | --- | ---: | ---: | ---: | ---: |');
for (const p of problems.filter((x) => x.size === 'small')) {
  const ref = exhaustiveReference(p.problem);
  refs.set(p.id, ref);
  console.log(`| ${p.id} | ${p.kind} | ${ref.totalCombinations} | proven (exhaustive) | ${fmt(ref.best.evaluation.totalLoss)} | ${ref.optimaCount} | ${pct(ref.plateauShare!)} | ${ref.exhaustiveMs!.toFixed(0)} |`);
}

// --- 1. Equal real-evaluation budget ---------------------------------------------
const runs: Array<{ rec: RunRecord; result: OptimizationResult }> = [];
for (const p of problems)
  for (const arm of ARMS)
    for (const budget of BUDGETS) {
      const cap = refs.get(p.id)?.totalCombinations ?? Infinity;
      const b = Math.min(budget, cap);
      for (const seed of SEEDS) {
        const result = runOptimization(p.problem, budgetSettings(arm, b, seed));
        runs.push({ rec: record(p, arm.label, b, seed, result, refs.get(p.id)?.best ?? null), result });
      }
    }
// Large problems: reference = best found over every run of every arm (NOT proven).
for (const p of problems.filter((x) => x.size === 'large')) {
  const mine = runs.filter((r) => r.rec.problem === p.id);
  const best: CandidateResult = bestOf(mine.map((r) => r.result));
  refs.set(p.id, { kind: 'found', best, totalCombinations: mine[0]!.result.totalCombinations });
  for (const r of mine) Object.assign(r.rec, record(p, r.rec.arm, r.rec.budget, r.rec.seed, r.result, best));
  console.log(
    `| ${p.id} | ${p.kind} | ${mine[0]!.result.totalCombinations.toExponential(2)} | found-best over ${mine.length} runs (not proven) | ${fmt(best.evaluation.totalLoss)} | — | — | — |`,
  );
}
const recs = runs.map((r) => r.rec);

console.log('\n## 1. Equal real-evaluation budget\n');
console.log(
  '| problem | budget | arm | optimum reached | exact recommendation | required met | median loss | worst loss | IQR | std | median first-hit evals | ERT | mean real evals | duplicate ratio | median ms | max ms |',
);
console.log('| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const p of problems)
  for (const budget of BUDGETS) {
    const b = Math.min(budget, refs.get(p.id)!.kind === 'proven' ? refs.get(p.id)!.totalCombinations : Infinity);
    if (budget !== BUDGETS[0] && b < budget && b === Math.min(BUDGETS[BUDGETS.indexOf(budget) - 1]!, b)) continue; // same cap printed already
    for (const arm of ARMS) {
      const s = summarise(recs.filter((r) => r.problem === p.id && r.arm === arm.label && r.budget === b));
      const exact = refs.get(p.id)!.kind === 'proven' ? pct(s.exactRate) : 'n/a';
      console.log(
        `| ${p.id} | ${b}${b < budget ? ' (cap)' : ''} | ${arm.label} | ${pct(s.reachRate)} | ${exact} | ${pct(s.reqRate)} | ${fmt(s.medianLoss)} | ${fmt(s.worstLoss)} | ${fmt(s.iqrLoss)} | ${fmt(s.stdLoss)} | ${fmt(s.medianFirstHit)} | ${fmt(s.ert)} | ${s.meanEvaluations.toFixed(0)} | ${pct(s.dupRatio)} | ${s.medianMs.toFixed(1)} | ${s.maxMs.toFixed(1)} |`,
      );
    }
  }

// Aggregate per budget (small = proven, large = found-best)
console.log('\n### Aggregate over problems (mean of per-problem rates)\n');
console.log('| size | budget | arm | optimum reached | required met | mean real evals | duplicate ratio |');
console.log('| --- | ---: | --- | ---: | ---: | ---: | ---: |');
for (const size of ['small', 'large'] as const)
  for (const budget of BUDGETS)
    for (const arm of ARMS) {
      const ps = problems.filter((p) => p.size === size);
      const per = ps.map((p) => {
        const b = Math.min(budget, refs.get(p.id)!.kind === 'proven' ? refs.get(p.id)!.totalCombinations : Infinity);
        return summarise(recs.filter((r) => r.problem === p.id && r.arm === arm.label && r.budget === b));
      });
      const m = (f: (s: (typeof per)[number]) => number) => per.reduce((a, s) => a + f(s), 0) / per.length;
      console.log(`| ${size} | ${budget} | ${arm.label} | ${pct(m((s) => s.reachRate))} | ${pct(m((s) => s.reqRate))} | ${m((s) => s.meanEvaluations).toFixed(0)} | ${pct(m((s) => s.dupRatio))} |`);
    }

// Paired comparison, same seed: DE vs each GA (better = required satisfied first, then quantised loss).
const better = (a: RunRecord, b: RunRecord): number =>
  a.requiredSatisfied !== b.requiredSatisfied ? (a.requiredSatisfied ? -1 : 1) : Math.sign(quantizeLoss(a.loss) - quantizeLoss(b.loss));
console.log('\n### Paired by seed: DE vs GA (wins / ties / losses for DE, exact two-sided sign test)\n');
console.log('| budget | opponent | DE wins | ties | DE losses | sign-test p |');
console.log('| ---: | --- | ---: | ---: | ---: | ---: |');
for (const budget of BUDGETS)
  for (const opp of ARMS.filter((a) => a.label !== 'DE (tuned defaults)')) {
    let w = 0;
    let t = 0;
    let l = 0;
    for (const p of problems) {
      const b = Math.min(budget, refs.get(p.id)!.kind === 'proven' ? refs.get(p.id)!.totalCombinations : Infinity);
      for (const seed of SEEDS) {
        const de = recs.find((r) => r.problem === p.id && r.arm === 'DE (tuned defaults)' && r.budget === b && r.seed === seed)!;
        const o = recs.find((r) => r.problem === p.id && r.arm === opp.label && r.budget === b && r.seed === seed)!;
        const c = better(de, o);
        if (c < 0) w++;
        else if (c > 0) l++;
        else t++;
      }
    }
    console.log(`| ${budget} | ${opp.label} | ${w} | ${t} | ${l} | ${signTest(w, l).toExponential(2)} |`);
  }

// --- 2. Equal wall-clock budget ---------------------------------------------------
const slow = ['B03-branching', 'B11-strategy', 'L01-scrap8', 'L02-rebirth7'];
const now = () => performance.now();
const timeRecs: RunRecord[] = [];
for (const id of slow) {
  const p = problems.find((x) => x.id === id)!;
  for (const ms of TIME_BUDGETS_MS)
    for (const arm of ARMS)
      for (const seed of SEEDS) {
        const t0 = now();
        const settings = { ...arm.settings, seed, maxEvaluations: 1e9 };
        // generation caps keep converged populations (cache hits never poll shouldStop) from spinning
        if (settings.algorithm === 'genetic') settings.genetic = { ...settings.genetic, patience: 0, generations: 20_000 };
        if (settings.algorithm === 'differential') settings.differential = { ...settings.differential, patience: 0, generations: 20_000 };
        const r = runOptimization(p.problem, settings, { shouldStop: () => now() - t0 > ms });
        timeRecs.push(record(p, arm.label, ms, seed, r, refs.get(id)!.best));
      }
}
console.log('\n## 2. Equal wall-clock budget\n');
console.log('| problem | time budget | arm | optimum reached | required met | median loss | worst loss | mean real evals | duplicate ratio | termination |');
console.log('| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
for (const id of slow)
  for (const ms of TIME_BUDGETS_MS)
    for (const arm of ARMS) {
      const rs = timeRecs.filter((r) => r.problem === id && r.budget === ms && r.arm === arm.label);
      const s = summarise(rs);
      console.log(
        `| ${id} | ${ms} ms | ${arm.label} | ${pct(s.reachRate)} | ${pct(s.reqRate)} | ${fmt(s.medianLoss)} | ${fmt(s.worstLoss)} | ${s.meanEvaluations.toFixed(0)} | ${pct(s.dupRatio)} | ${[...new Set(rs.map((r) => r.reason))].join(', ')} |`,
      );
    }

if (jsonPath) {
  writeFileSync(jsonPath, JSON.stringify({ environment: environment(), budgetRuns: recs, timeRuns: timeRecs }, null, 0));
  console.log(`\nraw records → ${jsonPath}`);
}
