/**
 * Public API of the Yarong Balance Lab optimizer (P1).
 * Pure TypeScript on top of the P0 engine: no DOM, no React — runs in a Web Worker or Node.
 */
export * from './types.ts';
export { validateProblem, detectConflicts, targetInterval, acceptedInterval, boundSlack, metricKey } from './problem.ts';
export {
  evaluateModel,
  compareCandidates,
  readMetric,
  targetDistance,
  scenarioModel,
  OK_ERROR_CAP,
  MISSING_ERROR,
  INCOMPLETE_BASE,
  ERROR_PENALTY,
  FLOAT_TOLERANCE,
  quantizeLoss,
  LOSS_SIGNIFICANT_DIGITS,
} from './evaluate.ts';
export { applyValues, buildDomain, readValue, variableLabel, MAX_DOMAIN_SIZE } from './variables.ts';
export {
  runOptimization,
  SearchSpace,
  DEFAULT_GENETIC,
  DEFAULT_MAX_COMBINATIONS,
  DEFAULT_RANDOM_BUDGET,
  type RunHooks,
} from './optimizer.ts';
export { DEFAULT_DIFFERENTIAL, runDifferentialEvolution } from './de.ts';
export { OPTIMIZATION_PRESETS, V2_KNOWN, type OptimizationPreset } from './presets.ts';
export { diagnoseCandidate } from './diagnostics.ts';
