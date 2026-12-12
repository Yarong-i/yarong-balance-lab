/**
 * P1.5 hyper-parameter tuning — TUNING problems only (T00-v2, T01-tune), seeds 1001–1010.
 * The evaluation problems (B01–B11, L01–L02) are never touched here.
 * Run: npm run bench:tune
 */
import { runOptimization } from '../src/optimizer/index.ts';
import { benchProblems } from './problems.ts';
import { budgetSettings, environment, exhaustiveReference, fmt, pct, record, summarise, type Arm, type RunRecord } from './study-lib.ts';

const SEEDS = Array.from({ length: 10 }, (_, i) => 1001 + i);
const BUDGETS = [1000, 4000];
const problems = benchProblems().filter((p) => p.set === 'tuning');

const arms: Arm[] = [];
for (const populationSize of [20, 50, 100])
  for (const avoidDuplicates of [false, true])
    arms.push({ label: `GA pop${populationSize}${avoidDuplicates ? ' dedup' : ''}`, settings: { algorithm: 'genetic', genetic: { populationSize, avoidDuplicates } } });
for (const populationSize of [10, 20, 50])
  for (const F of [0.5, 0.8])
    for (const CR of [0.3, 0.9])
      for (const acceptEqual of [false, true])
        arms.push({
          label: `DE NP${populationSize} F${F} CR${CR}${acceptEqual ? ' eq' : ''}`,
          settings: { algorithm: 'differential', differential: { populationSize, F, CR, acceptEqual } },
        });

console.log(environment());
console.log(`Tuning problems: ${problems.map((p) => p.id).join(', ')} · seeds ${SEEDS[0]}–${SEEDS.at(-1)} · budgets ${BUDGETS.join('/')}`);
const refs = new Map(problems.map((p) => [p.id, exhaustiveReference(p.problem)]));

const all: RunRecord[] = [];
for (const arm of arms)
  for (const p of problems)
    for (const budget of BUDGETS) {
      const b = Math.min(budget, refs.get(p.id)!.totalCombinations);
      for (const seed of SEEDS) all.push(record(p, arm.label, b, seed, runOptimization(p.problem, budgetSettings(arm, b, seed)), refs.get(p.id)!.best));
    }

// Score = mean reach rate over (problem × budget); tie-break: mean of median loss ranks.
console.log('');
console.log('| arm | ' + problems.flatMap((p) => BUDGETS.map((b) => `${p.id} @${b} reach / median loss`)).join(' | ') + ' | mean reach |');
console.log('| --- | ' + problems.flatMap(() => BUDGETS.map(() => '---:')).join(' | ') + ' | ---: |');
const scored = arms.map((arm) => {
  const cells: string[] = [];
  let reach = 0;
  for (const p of problems)
    for (const budget of BUDGETS) {
      const s = summarise(all.filter((r) => r.arm === arm.label && r.problem === p.id && r.budget === Math.min(budget, refs.get(p.id)!.totalCombinations)));
      cells.push(`${pct(s.reachRate)} / ${fmt(s.medianLoss)}`);
      reach += s.reachRate;
    }
  return { arm, cells, reach: reach / (problems.length * BUDGETS.length) };
});
for (const s of scored) console.log(`| ${s.arm.label} | ${s.cells.join(' | ')} | ${pct(s.reach)} |`);

for (const family of ['GA', 'DE']) {
  const best = scored.filter((s) => s.arm.label.startsWith(family)).sort((a, b) => b.reach - a.reach)[0]!;
  console.log(`\nBest ${family}: ${best.arm.label} (mean reach ${pct(best.reach)}) → ${JSON.stringify(best.arm.settings)}`);
}
