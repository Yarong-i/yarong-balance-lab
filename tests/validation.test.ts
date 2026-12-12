import { describe, expect, it } from 'vitest';
import {
  EXAMPLES,
  parseModel,
  serializeModel,
  simulate,
  validateModel,
  validateOptions,
} from '../src/engine/index.ts';
import { facility, model } from './helpers.ts';

const codes = (v: unknown) => validateModel(v).map((i) => i.code);

describe('model validation', () => {
  it('accepts every bundled example', () => {
    for (const ex of EXAMPLES) {
      expect(validateModel(ex.model)).toEqual([]);
      expect(validateOptions(ex.model, { strategy: { type: 'ordered', plan: ex.orderedPlan } })).toEqual([]);
    }
  });

  it('detects circular prerequisites', () => {
    const m = model({
      facilities: [
        facility('a', { prerequisites: [{ facilityId: 'c', level: 1 }] }),
        facility('b', { prerequisites: [{ facilityId: 'a', level: 1 }] }),
        facility('c', { prerequisites: [{ facilityId: 'b', level: 1 }] }),
      ],
    });
    const issues = validateModel(m);
    expect(issues.map((i) => i.code)).toEqual(['circular-prerequisite']);
    expect(issues[0]!.message).toContain('a → c → b → a');
  });

  it('detects self, unknown and unreachable prerequisites', () => {
    const m = model({
      facilities: [
        facility('a', { prerequisites: [{ facilityId: 'a', level: 1 }] }),
        facility('b', { prerequisites: [{ facilityId: 'ghost', level: 1 }] }),
        facility('c', { prerequisites: [{ facilityId: 'a', level: 5 }] }),
      ],
    });
    expect(codes(m)).toEqual(['self-prerequisite', 'unknown-prerequisite', 'unreachable-prerequisite']);
  });

  it('detects duplicate ids', () => {
    expect(codes(model({ facilities: [facility('a'), facility('a')] }))).toEqual(['duplicate-id']);
  });

  it('rejects bad numbers', () => {
    const m = model({
      base: { baseIncomePerSecond: -1, maxSimulationSeconds: 0, targetRebirths: 1.5 },
      facilities: [facility('a', { baseCost: NaN, costGrowth: 0.9, maxLevel: 0, multiplierPerLevel: 0 })],
      rebirth: { firstCost: Infinity },
    });
    const issues = validateModel(m);
    const paths = issues.map((i) => i.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        '$.base.baseIncomePerSecond',
        '$.base.maxSimulationSeconds',
        '$.base.targetRebirths',
        '$.facilities[0].baseCost',
        '$.facilities[0].costGrowth',
        '$.facilities[0].maxLevel',
        '$.facilities[0].multiplierPerLevel',
        '$.rebirth.firstCost',
      ]),
    );
  });

  it('rejects costs that overflow the number range', () => {
    const m = model({ facilities: [facility('a', { baseCost: 1e300, costGrowth: 10, maxLevel: 100 })] });
    expect(codes(m)).toEqual(['cost-overflow']);
    const r = model({ base: { targetRebirths: 1000 }, rebirth: { firstCost: 1e300, costGrowth: 10 } });
    expect(codes(r)).toEqual(['cost-overflow']);
  });

  it('rejects non-objects and wrong types', () => {
    expect(codes(null)).toEqual(['not-object']);
    expect(codes({ ...model(), facilities: 'nope' })).toContain('not-array');
    expect(codes({ ...model(), schemaVersion: 99 })).toContain('unsupported-schema');
    expect(codes({ ...model(), rebirth: { ...model().rebirth, resetCurrency: 'yes' } })).toContain('not-boolean');
  });

  it('invalid models are reported by simulate() instead of throwing', () => {
    const m = model({ facilities: [facility('a', { prerequisites: [{ facilityId: 'a', level: 1 }] })] });
    const r = simulate(m, { strategy: { type: 'cheapest' } });
    expect(r.summary.endReason).toBe('invalid-config');
    expect(r.issues.length).toBeGreaterThan(0);
  });
});

describe('option validation', () => {
  const m = model({ facilities: [facility('a', { maxLevel: 3 }), facility('off', { purchasable: false })] });
  it('rejects unknown plan facilities, levels above max and unpurchasable steps', () => {
    const issues = validateOptions(m, {
      strategy: {
        type: 'ordered',
        plan: [
          { facilityId: 'nope', level: 1 },
          { facilityId: 'a', level: 4 },
          { facilityId: 'off', level: 1 },
        ],
      },
    });
    expect(issues.map((i) => i.code)).toEqual(['unknown-facility', 'out-of-range', 'not-purchasable']);
  });
  it('rejects unknown strategies, bad seeds and bad maxEvents', () => {
    expect(validateOptions(m, { strategy: { type: 'magic' } }).map((i) => i.code)).toEqual(['invalid-enum']);
    expect(validateOptions(m, { strategy: { type: 'random' }, seed: -1 }).map((i) => i.code)).toEqual(['out-of-range']);
    expect(validateOptions(m, { strategy: { type: 'random' }, maxEvents: 0 }).map((i) => i.code)).toEqual(['out-of-range']);
  });
});

describe('JSON serialisation', () => {
  it('round-trips every example losslessly', () => {
    for (const ex of EXAMPLES) {
      const json = serializeModel(ex.model);
      const parsed = parseModel(json);
      expect(parsed.ok).toBe(true);
      expect(parsed.model).toEqual(ex.model);
      expect(serializeModel(parsed.model!)).toBe(json);
    }
  });

  it('a restored model produces the identical simulation result', () => {
    const ex = EXAMPLES[1]!;
    const restored = parseModel(serializeModel(ex.model)).model!;
    const opts = { strategy: { type: 'efficiency' as const }, recordMode: 'detailed' as const };
    expect(JSON.stringify(simulate(restored, opts))).toBe(JSON.stringify(simulate(ex.model, opts)));
  });

  it('drops unknown keys and reports invalid JSON', () => {
    const withExtra = JSON.stringify({ ...EXAMPLES[0]!.model, extra: 1 });
    expect(parseModel(withExtra).model).not.toHaveProperty('extra');
    const bad = parseModel('{ not json');
    expect(bad.ok).toBe(false);
    expect(bad.issues[0]!.code).toBe('invalid-json');
  });
});
