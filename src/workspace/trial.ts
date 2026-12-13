/**
 * Quick trial on the start screen: "how much should the sorter cost for a first rebirth of T seconds?"
 *
 * No formula lives here. The model, the player and the price range are the scrap-factory sample exactly as a new
 * project gets them (createProject), the first-rebirth time comes from the engine (simulatePlayer) and the
 * recommendation from the auto-balancing optimizer (runOptimization, exhaustive search over every price).
 * Nothing is stored: the store is only touched when the user asks for a project (trialProject + store.addProject).
 */
import { applyValues, evaluateModel, runOptimization, SearchSpace, type OptimizationProblem, type Outcome, type Target, type VariableSpec } from '../optimizer/index.ts';
import { buildProblem, simulatePlayer } from './model/problem.ts';
import { createProject, type Lang, type ProjectDoc } from './model/project.ts';

/** Goals offered in the trial (seconds to the first rebirth). */
export const TRIAL_GOALS = [80, 85, 90, 95] as const;
export type TrialGoal = (typeof TRIAL_GOALS)[number];
export const TRIAL_DEFAULT_GOAL: TrialGoal = 90;
/** Accepted half-width around the goal, in seconds. */
export const TRIAL_TOLERANCE = 0.5;

interface TrialSetup {
  base: ProjectDoc;
  variable: VariableSpec;
  target: Omit<Target, 'value' | 'tolerance'>;
}

/** The sample's model, its regular player and its sorter-price variable (240–960, step 10). */
function setup(lang: Lang): TrialSetup {
  const base = createProject('scrap', lang, undefined, 0);
  const variable = base.optimizer.variables.find((v) => v.target.kind === 'facility' && v.target.facilityId === 'sorter' && v.target.field === 'baseCost');
  const target = base.optimizer.targets.find((t) => t.metric.kind === 'rebirthCumulativeTime' && t.metric.rebirth === 1);
  if (!variable || !target) throw new Error('scrap sample without its sorter variable or first-rebirth goal');
  return { base, variable, target };
}

function problemFor(s: TrialSetup, goal: number): OptimizationProblem {
  const target: Target = { ...s.target, type: 'equal', value: goal, tolerance: TRIAL_TOLERANCE, required: true };
  return buildProblem(s.base.model, s.base.players.slice(0, 1), { variables: [s.variable], targets: [target] });
}

export interface TrialStart {
  /** Current sorter price in the sample. */
  price: number;
  /** First-rebirth time of the sample's regular player, from the engine (null if it never rebirths). */
  firstRebirth: number | null;
  min: number;
  max: number;
  step: number;
}

/** What the first step of the trial shows. */
export function trialStart(lang: Lang): TrialStart {
  const s = setup(lang);
  const sorter = s.base.model.facilities.find((f) => f.id === 'sorter')!;
  const sim = simulatePlayer(s.base.model, s.base.players[0]!, 'summary');
  return { price: sorter.baseCost, firstRebirth: sim.summary.rebirths[0]?.endTime ?? null, min: s.variable.min, max: s.variable.max, step: s.variable.step };
}

export interface TrialResult {
  goal: number;
  tolerance: number;
  /** Every price on the grid (the optimizer's own count). */
  totalCombinations: number;
  /** Prices whose first rebirth lands in goal ± tolerance (each evaluated with the optimizer's own rules). */
  satisfying: number;
  originalPrice: number;
  recommendedPrice: number;
  before: number | null;
  after: number | null;
  /** The recommendation meets the goal range. */
  met: boolean;
  /** The current price already meets the goal: nothing to change. */
  alreadyMet: boolean;
  outcome: Outcome;
  /** Every price was evaluated (the recommendation is the best in the whole range). */
  proven: boolean;
  /** The model with the recommendation applied (as the optimizer returned it). */
  model: ProjectDoc['model'];
}

/** Runs the auto-balancing optimizer on the sample for one goal. Synchronous; about 150 small simulations. */
export function runTrial(goal: number, lang: Lang): TrialResult {
  const s = setup(lang);
  const problem = problemFor(s, goal);
  const result = runOptimization(problem, {
    algorithm: 'exhaustive',
    seed: s.base.optimizer.seed,
    maxCombinations: s.base.optimizer.maxCombinations,
  });
  const best = result.best;
  const original = result.original;
  if (!best || !original || !result.bestModel) throw new Error(`trial run ended without a candidate (${result.terminationReason})`);

  // How many prices meet the goal: every grid value, judged by the optimizer's evaluation (same simulation and tolerance).
  const space = new SearchSpace(problem);
  let satisfying = 0;
  for (let g = 0; g < space.domains[0]!.length; g++) {
    const ev = evaluateModel(problem, space.model([g]), space.change([g]));
    if (ev.requiredSatisfied && !ev.computationError) satisfying++;
  }

  const recommendedPrice = best.values[0]!;
  const originalPrice = space.originals[0]!;
  return {
    goal,
    tolerance: TRIAL_TOLERANCE,
    totalCombinations: result.totalCombinations,
    satisfying,
    originalPrice,
    recommendedPrice,
    before: original.evaluation.targets[0]?.value ?? null,
    after: best.evaluation.targets[0]?.value ?? null,
    met: best.evaluation.requiredSatisfied,
    alreadyMet: original.evaluation.requiredSatisfied && recommendedPrice === originalPrice,
    outcome: result.outcome,
    proven: result.proven,
    model: result.bestModel,
  };
}

/**
 * A new, independent project from a trial result: the scrap sample with the recommended sorter price applied and its
 * first-rebirth goal set to the trial goal. Never stored here (see WorkspaceStore.addProject).
 */
export function trialProject(r: TrialResult, lang: Lang, name: string, now = Date.now()): ProjectDoc {
  const p = createProject('scrap', lang, name, now);
  const s = setup(lang);
  const model = applyValues(p.model, [s.variable.target], [r.recommendedPrice]);
  const targets = p.optimizer.targets.map((t) => (t.id === s.target.id ? { ...t, type: 'equal' as const, value: r.goal, tolerance: r.tolerance } : t));
  return { ...p, model, optimizer: { ...p.optimizer, targets }, origin: 'trial' };
}
