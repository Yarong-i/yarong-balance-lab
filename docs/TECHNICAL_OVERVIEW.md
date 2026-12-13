# Technical overview

This is the English summary of how Yarong Balance Lab calculates. The detailed specifications and reports are in Korean:
[ENGINE_SPEC.md](ENGINE_SPEC.md) (simulation rules), [OPTIMIZER_SPEC.md](OPTIMIZER_SPEC.md) (auto-balancing rules),
[BENCHMARK_RESULTS.md](BENCHMARK_RESULTS.md) (benchmark design and full tables), [ALGORITHM_REVIEW.md](ALGORITHM_REVIEW.md)
(review of the optimizer and the reasons for its defaults) and [REFERENCES.md](REFERENCES.md) (literature review).
Where this summary and those documents differ, the code and its tests are the reference.

- Simulation engine: `src/engine/` (engine version 0.1.0, model `schemaVersion: 1`)
- Auto-balancing: `src/optimizer/`
- Both are plain TypeScript with no DOM, React or Node dependency (enforced by `tsconfig.engine.json`), and run in Web Workers in the app.

## 1. The economy model

One currency. Units: C (currency), s (simulated seconds, not wall-clock time), C/s. All numbers are IEEE-754 doubles.

```text
base       startingCurrency, baseIncomePerSecond, incomeMultiplier (player), maxSimulationSeconds, targetRebirths
facilities baseCost, costGrowth (≥ 1), maxLevel, incomePerLevel, multiplierPerLevel (> 0),
           prerequisites [{ facilityId, level }], purchasable
rebirth    firstCost, costGrowth, bonusPerRebirth, resetCurrency, resetFacilities
```

Formulas (level = current level; n = rebirths completed so far):

```text
price of the next level   = baseCost × costGrowth ^ level
income per second         = (baseIncomePerSecond + Σ incomePerLevel_i × level_i)
                          × Π multiplierPerLevel_i ^ level_i          (every multiplier applies to all income)
                          × (1 + n × bonusPerRebirth)                   (rebirth bonus is additive)
                          × incomeMultiplier                            (the player type)
rebirth cost              = firstCost × rebirthCostGrowth ^ n
time until affordable     = max(0, cost − currency) / income            (∞ when income is 0)
```

A facility can be bought when it is purchasable, below its max level, and every prerequisite facility has reached the
required level. One level is bought at a time. A rebirth happens **as soon as** the currency reaches the rebirth cost;
it either wipes the currency and grants `startingCurrency` again, or pays the cost and keeps the rest, and it may reset
all facility levels. The rebirth count and its bonus always stay.

## 2. Event-driven simulation

Income is constant between events, so the engine never steps through ticks or frames. It jumps from one event to the next:

```text
loop
  stop if the target rebirth count is reached, values are not finite, or the event limit (1,000,000) is hit
  rebirth now if currency ≥ rebirth cost
  ask the buying style what to buy next (or to save)
  tRebirth = time until the rebirth is affordable; tBuy = time until the chosen level is affordable
  next = min(tRebirth, tBuy); stop with "no income" if next = ∞, with "time limit" past maxSimulationSeconds
  advance time by next (currency += income × next); on a tie the rebirth goes first
```

Consequences:

- Results are exact up to floating-point rounding and do not depend on a frame rate.
- The engine contains no `Date`, `Math.random` or global state. The same model, options and seed give byte-identical JSON results (tested).
- Money is conserved: `start + produced + re-granted = spent on facilities + spent on rebirths + wiped on rebirth + final`;
  the relative error is about 1e-15 in the samples, and the app shows this balance under *Play results*.
- Validation reports bad input (ranges, duplicate ids, missing or circular prerequisites, overflow of the last price)
  instead of throwing. Limits: 500 facilities, level 1,000,000, 1,000,000 events.

## 3. The four buying styles

All four are rules, not optimal play and not models of real people. Rebirth timing is never a choice (see §1).

| Style (app name) | Engine name | Rule |
| --- | --- | --- |
| Buy whenever affordable | `cheapest` | Target the cheapest next level among the facilities that can be bought; wait for it and buy it. Ties: the facility listed first. |
| Buy the most efficient | `efficiency` | For every facility, build the bundle of purchases needed to raise it one level (missing prerequisites included). Estimate the time to finish all remaining rebirths if that bundle were bought and nothing else, and compare with saving only. Buy the first item of the best bundle if it beats saving; re-evaluate at every event. A one-step greedy heuristic: in the Branching Economy sample the fixed build order is faster. |
| Follow a build order | `ordered` | A list of "facility X up to level L" steps. Work on the first unmet step; if it is locked by a prerequisite, save (never skip). After a facility reset the plan starts again from the top. |
| Buy at random | `random` | Pick uniformly among the facilities that can be bought, with a seeded generator (Mulberry32). Each player has one fixed seed, so a result is one random run, not an average. |

## 4. Auto-balancing

### The problem

- **Variables**: values that may change (base income; per facility: first price, price growth, income per level, multiplier per level; rebirth: first cost, cost growth, bonus). Each has min, max and step. Its allowed values are `{ min + k·step ≤ max }` plus the current value when it lies inside the range. Candidates are arrays of indices into these grids, so no algorithm can produce an off-grid value.
- **Players** (scenarios): the same candidate economy is simulated once per player type.
- **Goals**: one result of one player — time to the n-th rebirth, length of rebirth cycle n, first purchase of a facility, longest wait between purchases, longest wait before a rebirth, total purchases, or time to the goal. Each goal accepts an interval:

| Condition | Accepted interval |
| --- | --- |
| Equal to | [value − tolerance, value + tolerance] |
| At least | [value, ∞) |
| At most | (−∞, value] |
| In a range | [min, max] |

### How a candidate is scored

```text
distance        = 0 inside the accepted interval, else the distance to the nearest bound
normalized e    = min(distance / scale, 1e5)          (scale > 0 is set per goal, in the result's unit)
loss            = Σ weight × e² / Σ weight
required loss   = the same over must-meet goals only
```

- A goal is met when its distance is 0. Floating-point rule: a value within `1e-9 × max(1, |bound|)` of a bound counts as inside.
  Since P5.3 the pre-run conflict check uses the same widened intervals, so "these goals conflict" and "this candidate meets them" can never both appear.
- Untrustworthy runs can never look good: a missing metric scores 1e6, a run that did not reach the target rebirths
  scores `1e6 × (2 − progress)` for all of that player's goals, and a calculation error (invalid model, overflow, event limit) scores 3e6 — all worse than any real measurement (capped at 1e5).
- **Ranking** (`compareCandidates`): meets every must-meet goal → lower required loss → lower total loss (both rounded to
  10 significant digits, so last-bit rounding cannot override the next rule) → smallest change from the current values
  (`Σ |value − original| / (max − min)`) → fewer changed values → candidate key. Among candidates that meet every goal
  (loss 0) this picks the one closest to the current design.
- **Conflicts**: before running, must-meet goals are checked for intervals on the same result that cannot overlap, intervals that are entirely negative,
  purchase-count intervals that contain no integer, and a cycle length that must exceed the total time up to that rebirth.

### The four algorithms

Every algorithm evaluates the current settings first, and identical candidates are answered from a cache without spending evaluation budget.

| Algorithm | Engine name | How it searches | When the app uses it |
| --- | --- | --- | --- |
| Exhaustive search | `exhaustive` | Every combination in odometer order; refuses to start above `maxCombinations` (default 100,000). | Default whenever the grid has at most 100,000 combinations. |
| Differential evolution | `differential` | DE/rand/1/bin (Storn & Price 1997) on continuous positions along each variable's index axis, rounded to the nearest grid index only for evaluation (the population stays continuous, as in SciPy's `integrality`). NP 20, F 0.8, CR 0.9, ties accepted, stop after 50 generations without improvement. Defaults chosen on tuning problems only. | Default above 100,000 combinations. |
| Genetic algorithm | `genetic` | Population 100, elitism 2, tournament 3, uniform crossover 0.9, mutation 1/(number of variables) (half random redraw, half a step of up to 10% of the grid), stop after 20 generations without improvement. | Default above 100,000 combinations when the evaluation budget is below 1,000. |
| Random search | `random` | Independent uniform draws per variable (seeded), default budget 2,000. | Only when chosen by hand; used as the benchmark baseline. |

Any of them can be chosen by hand under *Advanced settings*.

### What "proven" means

A result is reported as proven ("every combination was calculated — this is the best setting") only when **every
combination of the grid was evaluated and none of them hit a calculation error** (and the run was not stopped).
This can happen with any algorithm when the grid is small, but in practice it means exhaustive search. The proof covers only
the grid you defined: values between steps, outside the ranges, or in variables you did not enable are not considered,
and the result is only as good as the model of the game (§6). Heuristic results are labelled "the best setting among
the candidates tried". When many candidates meet all goals, a heuristic may return one that is not the smallest change.

## 5. Benchmark on synthetic problems

Design (following the COCO methodology: performance measured in real evaluations, runs that never reach the target count in the denominator, tuning problems kept separate from evaluation problems):

- **15 synthetic problems** built with this engine: 2 for tuning, 13 for evaluation (11 small with up to 14,400 combinations, 2 large with 1.18 × 10¹⁰ and 4.82 × 10¹¹).
  Most are made by simulating a known setting and asking for its results back (`equal` goals, scale = 1% of the value), so a zero-loss answer exists.
  Special cases include several equally good answers, an optimum at the edge of the range, a wide flat region (903 zero-loss answers), conflicting optional goals, and results that depend on the buying style.
- For the small problems the reference answer is **proven by exhaustive search** (no calculation errors, 36–494 ms each).
  For the large problems it is the best candidate found in all runs of the study; it is **not proven** optimal.
- Equal real-evaluation budgets of 100, 1,000 and 4,000; seeds 1–30; the same initial random candidates for all algorithms;
  4,680 runs in total.

Share of runs that reached the reference answer (small problems, 11 × 30 runs per cell):

| Budget | Random | GA (population 100) | GA (population 20) | DE (defaults) |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 12% | 12% | 20% | 15% |
| 1,000 | 29% | 78% | 80% | 94% |
| 4,000 | 58% | 91% | 90% | 97% |

Findings, with their limits:

1. For grids up to 100,000 combinations, exhaustive search was the most reliable: it returned the proven best setting for all 11 small problems in under 0.5 s, while the best heuristic reached 97% at a budget of 4,000. This is why the app uses it by default.
2. At budgets of 1,000 and above, DE was the best heuristic on the small problems (paired comparison against GA with population 100: 108 wins, 36 losses, sign test p = 1.5e-9 at 1,000). Against GA with population 20 there was no difference at 1,000 (p = 0.93) and an advantage at 4,000 (p = 1.1e-4).
3. At a budget of 100, GA with population 20 was best; DE barely gets past its initial population.
4. On the two large problems no algorithm reliably reached zero loss (DE once in 30 runs on one problem); all large-problem results are "best found".
5. Random search was last at every budget.

Limits: the 15 problems are synthetic and made with this project's own engine; there is no evidence that they represent real game economies.
Hyperparameters were tuned on 2 problems with 10 seeds, and differences among the top settings were not significant.
Times were measured in single-threaded Node and differ in browser workers. The full tables, per-problem results and a wall-clock comparison are in [BENCHMARK_RESULTS.md](BENCHMARK_RESULTS.md).

### Reproducing

```bash
npm ci
npm test               # unit and regression tests, including the optimizer
npm run bench          # engine speed on the samples (summary mode)
npm run bench:opt      # P1 comparison: random search vs genetic algorithm, 20 seeds
npm run bench:tune     # hyperparameter tuning on the tuning problems only, seeds 1001–1010 (about 1 minute)
npm run bench:study    # final comparison on the evaluation problems, seeds 1–30 (about 13 minutes)
```

All runs are deterministic: the same command gives the same losses and evaluation counts; only the time columns depend on the machine.
Problem definitions are in `bench/problems.ts`, metrics in `bench/study-lib.ts`.

## 6. Related work and references

The literature review (in Korean, with the level of access to each source stated) is in [REFERENCES.md](REFERENCES.md). The main sources:

- F. Rupp, M. Eberhardinger, K. Eckert. *GEEvo: Game Economy Generation and Balancing with Evolutionary Algorithms.* IEEE CEC 2024. [arXiv:2404.18574](https://arxiv.org/abs/2404.18574) — the closest academic work found: evolutionary balancing of graph-based (Machinations-style) economies.
- R. Storn, K. Price. *Differential Evolution – A Simple and Efficient Heuristic for Global Optimization over Continuous Spaces.* Journal of Global Optimization 11:341–359, 1997.
- R. Tanabe. *Benchmarking Parameter Control Methods in Differential Evolution for Mixed-Integer Black-Box Optimization.* GECCO 2024. [arXiv:2404.03303](https://arxiv.org/abs/2404.03303) — compares integer-handling repair in DE and notes the plateaus that rounding creates, observed here as DE stopping with unused budget.
- J. Lampinen, I. Zelinka. MENDEL'99, pp. 71–76 — integer variables in DE handled only at evaluation time, with a continuous population.
- SciPy [`differential_evolution`](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.differential_evolution.html) (`integrality` handling).
- N. Hansen et al. *COCO: A Platform for Comparing Continuous Optimizers in a Black-Box Setting.* [arXiv:1603.08785](https://arxiv.org/abs/1603.08785), and *COCO: Performance Assessment*, [arXiv:1605.03560](https://arxiv.org/abs/1605.03560) — benchmark methodology (ERT, runs that never reach the target counted).
- K. Deb. *An efficient constraint handling method for genetic algorithms.* Computer Methods in Applied Mechanics and Engineering 186(2–4):311–338, 2000. [doi:10.1016/S0045-7825(99)00389-8](https://doi.org/10.1016/S0045-7825(99)00389-8) — feasible-first ranking, the idea behind "must-meet goals first".
- K. Deb, A. Pratap, S. Agarwal, T. Meyarivan. *A Fast and Elitist Multiobjective Genetic Algorithm: NSGA-II.* IEEE Transactions on Evolutionary Computation 6(2):182–197, 2002 — reviewed; multi-objective search was postponed ([ALGORITHM_REVIEW.md](ALGORITHM_REVIEW.md) §5).
- V. Volz, G. Rudolph, B. Naujoks. *Demonstrating the Feasibility of Automatic Game Balancing.* [arXiv:1603.03795](https://arxiv.org/abs/1603.03795).
- M. Morosan, R. Poli. *Automated Game Balancing in Ms PacMan and StarCraft Using Evolutionary Algorithms.* EvoApplications 2017 — penalizes moving away from the original settings, as the smallest-change rule here does (only as a tie-breaker in this project).
- D. Hernandez, C. Gbadamosi, J. Goodman, J. A. Walker. *Metagame Autobalancing for Competitive Multiplayer Games.* [arXiv:2006.04419](https://arxiv.org/abs/2006.04419).
- J. Togelius, G. N. Yannakakis, K. O. Stanley, C. Browne. *Search-based Procedural Content Generation: A Taxonomy and Survey.* IEEE TCIAIG 2011.
- A. Pecorella. *The Math of Idle Games* (Kongregate developer blog, 2016–2017; not peer-reviewed) — the same family of price and production formulas as this engine.

No peer-reviewed paper on automatically balancing idle or incremental game economies was found in this review. No code from these sources is used in the project.

## 7. Limits

- **Not yet validated against a real game.** The engine is checked by unit tests, hand calculations, money-conservation
  checks and independent recalculation of the sample cases; it has not been compared with telemetry or play data from a shipped game.
- The model covers one currency and the structure in §1. Many common mechanics are missing (several currencies, offline
  rewards, timed boosts, bulk buying, per-facility multipliers, production chains and more; see the README).
- Buying styles are simple rules. They do not predict how people play, and none is guaranteed to be the fastest.
- *Buy at random* uses one seed per player, so its results are single runs, not distributions.
- Proven results are proven only within the grid, and only for the model as entered.
- Benchmark conclusions come from synthetic problems made with this engine (§5).
