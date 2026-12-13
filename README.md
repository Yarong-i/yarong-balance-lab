# Yarong Balance Lab

**Design your game economy. Simulate progression. Find better balance.**

A browser-based economy simulator and auto-balancing tool for idle, incremental, and tycoon games.

No installation. No account. Runs entirely in your browser.

**[Live Demo](https://yarong.kr/yarong-balance-lab/)** · [한국어 / English](README.ko.md) · [Report a Bug](https://github.com/Yarong-i/yarong-balance-lab/issues/new?template=bug_report.yml) · [Request a Feature](https://github.com/Yarong-i/yarong-balance-lab/issues/new?template=feature_request.yml) · [Technical Overview](docs/TECHNICAL_OVERVIEW.md)

> **Live demo:** <https://yarong.kr/yarong-balance-lab/> (GitHub Pages). There is no account and no server: every calculation runs in your browser, and projects are saved in that browser's own storage (IndexedDB). See [Your projects and saving](#your-projects-and-saving) before you rely on it for real work.

![Quick trial: the app finds the sorter price for a 90-second first rebirth, then opens it as a project](docs/assets/quick-trial-demo.gif)

*Quick trial in the production build: pick a goal, run auto-balancing, get a recommended price, start a project from it (24 s, real calculations).*

## Contents

- [Two real examples](#two-real-examples)
- [The problem](#the-problem)
- [Quick start](#quick-start)
- [Your projects and saving](#your-projects-and-saving)
- [Features](#features)
- [How auto-balancing works](#how-auto-balancing-works)
- [Algorithms and benchmarks](#algorithms-and-benchmarks)
- [What it supports, and its limits](#what-it-supports-and-its-limits)
- [Run locally](#run-locally)
- [Tests](#tests)
- [Tech stack](#tech-stack)
- [Contributing](#contributing)
- [How it was made, and use of AI](#how-it-was-made-and-use-of-ai)
- [Feedback and contact](#feedback-and-contact)

## Two real examples

### What if lowering a price actually makes progression slower?

In the **Branching Economy** sample, player **A · Impulse buyer** uses the buying style *Buy whenever affordable*. Its first rebirth takes 1,969.28 s. Changing only the first purchase price of the **Market Stall**:

| Market Stall price | First rebirth | Compared with the sample |
| --- | --- | --- |
| 15 coins (sample) | 1,969.28 s | — |
| 13.5 coins (10% lower) | 1,970.12 s | 0.83 s **later** |
| 16.5 coins (10% higher) | 1,964.67 s | 4.62 s **sooner** |

Why: each Market Stall level adds 1 coin/s and each Workshop level adds 12 coins/s. A cheaper stall becomes affordable more often, and this player buys whatever it can afford, so it keeps buying stalls and reaches Workshop levels later. From the 24th purchase on, the purchase order is different, and the player makes 112 purchases before the first rebirth instead of 111. At 16.5 coins the opposite happens: the first Workshop moves from the 22nd purchase to the 21st, and the run needs 110 purchases.

This result belongs to this sample and this buying style. With another buying style or other numbers, the direction can be different. *Play results → Which prices have the biggest impact?* finds cases like this: it marks the row with "Order changes", and *Details* shows where the order splits.

![Price impact analysis on the Branching Economy sample: lowering the Market Stall price by 10% makes the first rebirth 0.83 s later](docs/assets/price-impact.png)

### Quick trial: hit a 90-second first rebirth

The start screen offers a one-minute trial on the **Scrap Factory** sample (one regular player, income ×1, a fixed build order):

- Goal: first rebirth in 90 s, ±0.5 s
- One value may change: the Sorter's first purchase price, 240–960 coins in steps of 10, which gives **73 combinations**, all evaluated
- **3** prices meet the goal (720, 730 and 740 coins). The recommended one is the one that changes the current price the least.
- Result: Sorter **480 → 720 coins**, first rebirth **79.57 s → 89.57 s**

The trial uses the same simulation engine and the same auto-balancing code as the rest of the app; there is no separate formula. You can check the numbers independently: in this sample, each coin of the Sorter's price adds 1/24 s to the first rebirth (79.5675936493 + (price − 480) / 24 s), which the test suite verifies against direct simulations.

## The problem

In idle, incremental and tycoon games, the time between "I can buy the next thing" moments *is* the game. Those times come from many interacting numbers: prices, price growth, income per level, multipliers, unlock requirements and rebirth costs. Changing one number moves every later purchase, and different players buy in different orders.

Spreadsheets handle a single fixed purchase order well but get hard to maintain once the order depends on prices and on how a player buys. Yarong Balance Lab simulates the whole run purchase by purchase for each player type, shows where players wait, and can search for settings that meet timing goals you set.

## Quick start

1. Open the [live demo](https://yarong.kr/yarong-balance-lab/), or run it yourself (see [Run locally](#run-locally)). It starts on the start screen.
2. Click **Try it now** for the quick trial, or **New project** to start from a blank page or a sample (Scrap Factory, Branching Economy, Two Players).
3. **Game design**: add facilities and set prices, income and requirements in the diagram or the table.
4. **Players**: define player types (income multiplier, buying style).
5. **Play results**: see the time to each rebirth, where players waited longest, money flow and price impact, or compare players.
6. **Auto-balancing**: choose which values may change and the results you want, then click **Start auto-balancing**.
7. **Before & after**: compare the recommendation with the original, then apply it, undo it, or save it as a new project.

Projects are saved automatically in the browser. Use **My projects** to export a project as JSON or import one.

## Your projects and saving

- Projects are stored only in the browser you use (IndexedDB), on that device. Nothing is sent to a server, and another browser or device does not see them.
- Clearing this site's browser data (cookies and site data, private windows that close, some cleanup tools) can delete your projects.
- Export important projects as JSON from **My projects** and keep the file as a backup. You can import it again at any time.
- Saving is automatic. Before you close the tab, check that the indicator at the top reads **Saved**; while it reads *Saving…* the latest change is still being written.

## Features

| Screen | What you can do |
| --- | --- |
| Start screen | Quick trial, new project, import, recent projects with their real first-rebirth time |
| Game design | Facilities on a node diagram or a table; prices, price growth, max level, income per level, income multiplier per level, requirements (facility + level); undo and redo |
| Players | Several player types per project: income multiplier and buying style (buy whenever affordable, buy the most efficient, follow a build order, buy at random with a seed) |
| Play results | Time to each rebirth and to the goal, purchase timeline, longest waits, payback before rebirth, money flow, "what if the price were different?", price impact per facility, player comparison |
| Auto-balancing | Values to change (min, max, step), goals (equal with tolerance, at least, at most, range), must-meet or optional goals, automatic algorithm choice, progress and stop |
| Before & after | Original vs recommended values and results per player, up to five candidates, apply / undo apply / save as new project |
| Everywhere | English and Korean (chosen from the browser language, switchable), JSON export and import, auto-save |

The three samples are made-up economies for learning the tool. They do not reproduce the rules or numbers of any real game.

![Game design: the Branching Economy sample on the node diagram](docs/assets/economy-graph.png)

![Play results → Compare players: the Two Players sample](docs/assets/player-comparison.png)

![Auto-balancing settings for the Scrap Factory sample](docs/assets/auto-balancing.png)

![Before & after: Sorter 480 → 720 coins, first rebirth 79.57 s → 89.57 s](docs/assets/before-after.png)

## How auto-balancing works

1. **Values to change.** Each one has a minimum, a maximum and a step, which makes a grid. When the current value lies within the range it is added to the grid, so "change nothing" is a candidate.
2. **Goals.** A goal reads one result of one player: time to the n-th rebirth, the length of one rebirth cycle, time to a facility's first purchase, the longest wait between purchases, the longest wait before a rebirth, the total number of purchases, or the time to the goal. The condition is *equal to* (with a ± tolerance), *at least*, *at most* or *in a range*. Goals are either must-meet or optional and have a weight.
3. **Evaluation.** Every candidate is simulated for every player with the same engine as *Play results*. Each goal's distance from its accepted range is divided by its scale; candidates are scored by the weighted mean of squared errors.
4. **Ranking.** Candidates that meet every must-meet goal come first. Then the lower total error. Among equally good candidates, the one with the **smallest change** from the current values wins, then the one with fewer changed values.
5. **Result.** The app labels the result honestly: "every combination was calculated, this is the best setting" only when the whole grid was evaluated without calculation errors. Otherwise the result is "the best setting among the candidates tried". If must-meet goals cannot all hold together, the app says so before you run.

Floating-point rounding: a value within 1e-9 × max(1, |bound|) of a goal's bound counts as meeting it. The goal-conflict check uses the same rule, so the two never disagree.

## Algorithms and benchmarks

| Algorithm | When the app uses it |
| --- | --- |
| Exhaustive search | At most 100,000 combinations (default). Proves the best setting within the grid. |
| Differential evolution | More combinations than that, evaluation budget of 1,000 or more |
| Genetic algorithm | More combinations and a very small budget; also selectable |
| Random search | Selectable; used as a baseline in the benchmarks |

You can override the choice in *Advanced settings*. An English summary of the calculations, the algorithms, the benchmark and the references is in [docs/TECHNICAL_OVERVIEW.md](docs/TECHNICAL_OVERVIEW.md). The full benchmark design, the results (13 evaluation problems × 30 seeds) and the reasoning behind these defaults are in [docs/BENCHMARK_RESULTS.md](docs/BENCHMARK_RESULTS.md), [docs/ALGORITHM_REVIEW.md](docs/ALGORITHM_REVIEW.md) and [docs/BENCHMARK.md](docs/BENCHMARK.md) (these documents are written in Korean). In short: exhaustive search found the proven best setting on all 11 small problems within 0.5 s. On larger problems the heuristics return the best candidate they found, which is not proven to be the best.

## What it supports, and its limits

**Supported economy structure**

- One currency, a base income per second, and an income multiplier per player type
- Facilities: first purchase price with geometric price growth per level, max level, fixed income per level, an income multiplier per level that applies to all income (compounding), requirements on other facilities' levels, and whether a facility can be bought
- Rebirth: geometrically growing cost, an income bonus per rebirth, currency and facilities reset or kept, a target number of rebirths
- Starting currency (given again after a reset), a maximum play time
- Several player types in one project, each with a buying style

**How the simulation behaves**

- It is deterministic and continuous in time: currency grows continuously and the simulation jumps to the next purchase or rebirth. There are no frames or ticks, no reaction time and no offline time.
- Players follow rules, not people. *Buy the most efficient* is a heuristic. No buying style is guaranteed to be the fastest way to play, and none predicts how real people play.
- *Buy at random* uses one fixed seed per player, so each result is one random run, not an average or a distribution.
- A rebirth happens as soon as it is possible.
- Numbers are double-precision floating point. Limits: 500 facilities, level 1,000,000, 1,000,000 events; a run that hits a limit is shown as an error, not as a result.

**Auto-balancing**

- Proven best only when every combination of the grid was evaluated without calculation errors, and only within the ranges and steps you set.
- Heuristic algorithms return the best candidate found; when many settings are equally good, the smallest change is not guaranteed.

**Not supported**

- Several currencies, rebirth-only currencies or shops, several prestige layers
- Offline or idle rewards, time-limited boosts or events, ad rewards, random rewards
- Selling facilities, buying several levels at once, discount upgrades, multipliers that boost only one facility
- Price curves other than geometric, income curves that change with level
- Consumables, storage limits, production chains (materials → products), real travel or walking time, pets or companions
- Payments, except as a player's income multiplier
- Accounts, cloud sync or sharing: projects live in one browser's storage until you export them

The simulation is a model: it does not fully reproduce a real game's economy or how real players behave.

The tool has been checked against its own test suite and independent calculations. It has **not** yet been validated against a shipped game.

Tested on desktop Chrome at 1280×720 and larger.

## Run locally

Requirements: [Node.js](https://nodejs.org/) 22 or later (developed with 22.24.0).

```bash
npm ci
npm run dev      # http://localhost:5173
```

Production build:

```bash
npm run build    # type check + build into dist/
```

The build uses relative asset paths, so `dist/` can be served from any sub-path. To try it the way GitHub Pages would serve it (under `/yarong-balance-lab/`):

```bash
node e2e/serve-pages.mjs   # http://127.0.0.1:4173/yarong-balance-lab/
```

## Tests

```bash
npm run typecheck   # engine, app and tests
npm test            # unit and UI tests (Vitest, jsdom)
```

Browser end-to-end checks use the Chrome installed on your machine (set `CHROME=/path/to/chrome` if it is not in the default place) and a running app (`BASE=<url>`, default `http://127.0.0.1:5173/`):

```bash
npm run dev                     # in another terminal
node e2e/home.mjs               # start screen and quick trial
node e2e/verify.mjs             # every screen, KO/EN, reload, auto-balancing
node e2e/i18n.mjs               # language choice and English layout
node e2e/insight.mjs            # play result analysis
node e2e/impact.mjs             # price impact analysis
node e2e/player-compare.mjs     # player comparison
node e2e/node-editor.mjs        # diagram editing
node e2e/perf-sim.mjs           # 200-facility performance
node e2e/optimizer-cancel.mjs   # stopping auto-balancing
node e2e/save.mjs               # save and reload, 30 runs (RUNS=n to change)
node e2e/smoke.mjs              # quick check of a deployed site (HTTPS, assets, Web Worker, trial)
```

Screenshots go to `e2e/shots/` (not committed). [.github/workflows/ci.yml](.github/workflows/ci.yml) runs the type check, tests, build and the main browser checks on the sub-path build. On a push to `main`, the same build that passed those checks is deployed to GitHub Pages.

## Tech stack

- TypeScript, React 19, Vite
- Simulation engine and optimizer in plain TypeScript (no DOM or React), run in Web Workers
- Recharts for charts, React Flow (`@xyflow/react`) for the diagram
- IndexedDB for storage
- Vitest, jsdom and Testing Library for tests; `playwright-core` with system Chrome for browser checks

```text
src/engine/      simulation engine (plain TypeScript, no DOM)
src/optimizer/   auto-balancing: problem checks, scoring, the four algorithms
src/workers/     Web Worker clients (runs can be stopped)
src/workspace/   the app: pages, project model, storage, English and Korean text
tests/           Vitest unit and UI tests
e2e/             browser checks with system Chrome
bench/           algorithm benchmarks (npm run bench:study and others, see docs/BENCHMARK.md)
docs/            specifications and reports
```

The engine and the optimizer can be used from code without the app:

```ts
import { simulate, scrapInspiredExample } from './src/engine/index.ts';
import { runOptimization, OPTIMIZATION_PRESETS } from './src/optimizer/index.ts';

const run = simulate(scrapInspiredExample.model, { strategy: { type: 'efficiency' }, recordMode: 'summary', seed: 1 });
console.log(run.summary.endReason, run.summary.totalSeconds);

const best = runOptimization(OPTIMIZATION_PRESETS[0].problem, { algorithm: 'exhaustive' });
console.log(best.outcome, best.changes); // optimal-in-space, sorter.baseCost 480 → 720
```

Technical overview (English): [docs/TECHNICAL_OVERVIEW.md](docs/TECHNICAL_OVERVIEW.md). Specifications: [engine](docs/ENGINE_SPEC.md), [optimizer](docs/OPTIMIZER_SPEC.md), [workspace](docs/WORKSPACE.md), [pre-release audit](docs/RELEASE_AUDIT.md) (in Korean). Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Contributing

Bug reports, ideas and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. Contributions are accepted under the project's [MIT License](LICENSE).

## How it was made, and use of AI

Yarong Balance Lab is planned and directed by a solo developer in Korea. It started from the friction of designing a real game economy: checking how long players wait for each purchase meant rebuilding spreadsheets every time a price changed.

The author is responsible for the idea, the product direction, the requirements, usability reviews and judging every result. AI tools were used heavily:

- **ChatGPT** for design discussions, technical research and checking calculations
- **Claude Code** for writing the implementation and the automated tests

Most of the code was written by Claude Code under the author's direction and review; it was not all written by hand. Results are checked with automated tests, independent calculations and browser checks, but they have not yet been validated in a shipped game.

## Feedback and contact

- Questions, bugs and ideas: GitHub Issues in this repository (templates are provided)
- Email: yarong0821@gmail.com

## License

Yarong Balance Lab is released under the [MIT License](LICENSE). Copyright (c) 2026 Yarong.

The web app bundles third-party open-source packages under their own licenses (MIT, ISC and BSD-3-Clause). Their license texts and copyright notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), which is also published with the web app.
