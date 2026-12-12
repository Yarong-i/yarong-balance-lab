/**
 * Public API of the Yarong Balance Lab engine.
 * Pure TypeScript: no DOM, no React, no Node APIs — safe for Web Workers.
 */
export * from './types.ts';
export * from './formulas.ts';
export { createRng, normalizeSeed } from './rng.ts';
export { validateModel, validateOptions, LIMITS } from './validation.ts';
export { serializeModel, parseModel, cloneModel, type ParseResult } from './serialization.ts';
export { compileModel, isAvailable, prerequisitesMet, type CompiledModel } from './compiled.ts';
export {
  createStrategy,
  cheapestStrategy,
  efficiencyStrategy,
  orderedStrategy,
  randomStrategy,
  estimateTimeToGoal,
  buildBundle,
  type Strategy,
  type StrategyContext,
  type Decision,
} from './strategies.ts';
export { simulate, ENGINE_VERSION, DEFAULT_MAX_EVENTS } from './simulator.ts';
export { EXAMPLES, scrapInspiredExample, branchingExample, type ExampleScenario } from './examples.ts';
