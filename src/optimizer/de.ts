import { randomGenes, recordHistory, type AlgoContext } from './algo-context.ts';
import { compareCandidates } from './evaluate.ts';
import type { CandidateResult, DifferentialSettings, TerminationReason } from './types.ts';

/**
 * Defaults chosen on the TUNING problems only (T00-v2, T01-tune; seeds 1001–1010;
 * 24 combinations of NP ∈ {10, 20, 50}, F ∈ {0.5, 0.8}, CR ∈ {0.3, 0.9},
 * acceptEqual): see bench/tune.ts and docs/BENCHMARK_RESULTS.md §2. Both F and CR
 * lie in the ranges Storn & Price (1997) recommend as first tries.
 */
export const DEFAULT_DIFFERENTIAL: DifferentialSettings = {
  populationSize: 20,
  F: 0.8,
  CR: 0.9,
  generations: 1000,
  patience: 50,
  acceptEqual: true,
};

/**
 * C'. Differential Evolution, DE/rand/1/bin (Storn & Price 1997, J. Global
 * Optimization 11:341–359, §2), adapted to grid variables:
 *
 *  - Genotype: one continuous position x_j per variable on the INDEX scale of its
 *    domain, bounded to [−0.5, size_j − 0.5). Each position is rounded to the
 *    nearest index only when the candidate is evaluated; the population keeps the
 *    continuous values ("Baldwinian" repair in Tanabe 2024's terms). This is the
 *    approach of SciPy's `integrality` option (bounds widened by ±0.5, rounding
 *    before evaluation). Lampinen & Zelinka (1999) use truncation with bounds
 *    widened by +1 — equivalent up to a shift of 0.5.
 *  - Mutation: v = x_r1 + F·(x_r2 − x_r3), r1, r2, r3 distinct and ≠ i.
 *  - Binomial crossover: u_j = v_j if rand ≤ CR or j = j_rand, else x_j.
 *  - Bounds: a component leaving the box is re-drawn uniformly inside it
 *    (Lampinen & Zelinka 1999, random re-initialisation).
 *  - Selection: synchronous, one-to-one; the trial replaces its target if it is
 *    better (or equal, when acceptEqual — lets the search drift across the
 *    plateaus that rounding creates).
 *  - Generation 0 = the original configuration + the same random candidates
 *    that random search and the GA draw first (shared seeded stream).
 * Duplicate trials (same rounded candidate) are served by the cache.
 */
export function runDifferentialEvolution(ctx: AlgoContext): TerminationReason {
  const { space, ev, rng } = ctx;
  const s: DifferentialSettings = { ...DEFAULT_DIFFERENTIAL, ...ctx.settings.differential };
  const D = space.domains.length;
  const NP = Math.max(4, Math.floor(s.populationSize));
  const sizes = space.domains.map((d) => d.length);
  const lo = -0.5;
  const hi = sizes.map((n) => n - 0.5);
  const planned = NP * (s.generations + 1);

  const toGenes = (x: readonly number[]): number[] =>
    x.map((v, j) => Math.min(sizes[j]! - 1, Math.max(0, Math.round(v))));

  // Generation 0
  let pos: number[][] = [space.originalGenes.slice()];
  while (pos.length < NP) pos.push(randomGenes(ctx));
  let fit: CandidateResult[] = pos.map((x) => ev.evaluate(toGenes(x)));
  recordHistory(ctx, 0);
  ctx.progress(0, NP, planned);
  if (D === 0) return 'completed';

  let best = fit.reduce((a, b) => (compareCandidates(b, a) < 0 ? b : a));
  let stall = 0;
  for (let gen = 1; gen <= s.generations; gen++) {
    const nextPos: number[][] = new Array(NP);
    const nextFit: CandidateResult[] = new Array(NP);
    for (let i = 0; i < NP; i++) {
      let r1: number, r2: number, r3: number;
      do r1 = Math.floor(rng() * NP); while (r1 === i);
      do r2 = Math.floor(rng() * NP); while (r2 === i || r2 === r1);
      do r3 = Math.floor(rng() * NP); while (r3 === i || r3 === r1 || r3 === r2);
      const jrand = Math.floor(rng() * D);
      const x = pos[i]!;
      const u = new Array<number>(D);
      for (let j = 0; j < D; j++) {
        if (rng() <= s.CR || j === jrand) {
          let v = pos[r1]![j]! + s.F * (pos[r2]![j]! - pos[r3]![j]!);
          if (v < lo || v >= hi[j]!) v = lo + rng() * (hi[j]! - lo);
          u[j] = v;
        } else {
          u[j] = x[j]!;
        }
      }
      const trial = ev.evaluate(toGenes(u));
      const c = compareCandidates(trial, fit[i]!);
      if (c < 0 || (s.acceptEqual && c === 0)) {
        nextPos[i] = u;
        nextFit[i] = trial;
      } else {
        nextPos[i] = x;
        nextFit[i] = fit[i]!;
      }
    }
    pos = nextPos;
    fit = nextFit;
    recordHistory(ctx, gen);
    ctx.progress(gen, NP * (gen + 1), planned);
    const genBest = fit.reduce((a, b) => (compareCandidates(b, a) < 0 ? b : a));
    if (compareCandidates(genBest, best) < 0) {
      best = genBest;
      stall = 0;
    } else if (s.patience > 0 && ++stall >= s.patience) {
      return 'early-stop';
    }
  }
  return 'completed';
}
