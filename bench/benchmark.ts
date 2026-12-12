/**
 * Summary-mode throughput benchmark.
 * Run: npm run bench   (plain Node 22, no bundler — proves the engine has no DOM dependency)
 */
import { EXAMPLES, simulate, type SimulationOptions, type StrategyConfig } from '../src/engine/index.ts';

const RUNS = [100, 1_000, 10_000];

function strategies(plan: Extract<StrategyConfig, { type: 'ordered' }>['plan']): StrategyConfig[] {
  return [{ type: 'cheapest' }, { type: 'efficiency' }, { type: 'ordered', plan }];
}

// Warm-up so JIT compilation does not distort the first measurement.
for (const ex of EXAMPLES) for (const s of strategies(ex.orderedPlan)) for (let i = 0; i < 200; i++) simulate(ex.model, { strategy: s });

console.log(`Node ${process.version} · ${process.platform}/${process.arch}`);
console.log('example | strategy | events/run | runs | total ms | ms/run');
console.log('--- | --- | ---: | ---: | ---: | ---:');
for (const ex of EXAMPLES) {
  for (const strategy of strategies(ex.orderedPlan)) {
    const opts: SimulationOptions = { strategy, recordMode: 'summary' };
    const events = simulate(ex.model, opts).summary.eventCount;
    for (const n of RUNS) {
      let sink = 0;
      const t0 = performance.now();
      for (let i = 0; i < n; i++) sink += simulate(ex.model, opts).summary.totalSeconds;
      const ms = performance.now() - t0;
      if (!Number.isFinite(sink)) throw new Error('unexpected');
      console.log(`${ex.id} | ${strategy.type} | ${events} | ${n} | ${ms.toFixed(1)} | ${(ms / n).toFixed(4)}`);
    }
  }
}

// Detailed vs summary cost on the heaviest case.
const heavy = EXAMPLES[1]!;
for (const mode of ['summary', 'detailed'] as const) {
  const t0 = performance.now();
  for (let i = 0; i < 1_000; i++) simulate(heavy.model, { strategy: { type: 'cheapest' }, recordMode: mode });
  console.log(`mode=${mode} ${heavy.id}/cheapest ×1000: ${(performance.now() - t0).toFixed(1)} ms`);
}
