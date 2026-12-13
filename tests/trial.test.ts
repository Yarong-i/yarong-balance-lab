/**
 * Quick trial on the start screen (P5.2): results of the real optimizer on the scrap sample, checked against an
 * independent calculation that never touches the product code paths for the answer.
 *
 * Independent reference (docs/P3_2 analysis of the ordered plan): with every other value of the sample fixed, the
 * sorter's first-purchase price p moves the first rebirth linearly, 1/24 s per unit of price, through 480 → 79.5675936493 s.
 * The reference is cross-checked below by simulating three prices directly with the engine (not the optimizer).
 */
import { describe, expect, it } from 'vitest';
import { simulate } from '../src/engine/index.ts';
import { scrapInspiredExample } from '../src/engine/index.ts';
import { createProject } from '../src/workspace/model/project.ts';
import { runTrial, trialProject, trialStart, TRIAL_GOALS } from '../src/workspace/trial.ts';
import { hasOwnProjects, isUntouchedSample, recentProjects } from '../src/workspace/home.ts';

const BASE = 79.5675936493;
const firstRebirth = (p: number) => BASE + (p - 480) / 24;
const PRICES = Array.from({ length: 73 }, (_, i) => 240 + i * 10);

/** Independent answer: grid prices within goal ± 0.5, nearest to 480 first. */
function reference(goal: number) {
  const ok = PRICES.filter((p) => Math.abs(firstRebirth(p) - goal) <= 0.5 + 1e-9);
  const best = [...ok].sort((a, b) => Math.abs(a - 480) - Math.abs(b - 480))[0]!;
  return { total: PRICES.length, satisfying: ok.length, price: best, time: firstRebirth(best) };
}

describe('independent reference', () => {
  it('matches the engine at three prices (direct simulation, ordered plan)', () => {
    for (const p of [240, 480, 960]) {
      const m = structuredClone(scrapInspiredExample.model);
      m.facilities.find((f) => f.id === 'sorter')!.baseCost = p;
      const r = simulate(m, { strategy: { type: 'ordered', plan: scrapInspiredExample.orderedPlan }, seed: 1, recordMode: 'summary' });
      expect(r.summary.rebirths[0]!.endTime).toBeCloseTo(firstRebirth(p), 6);
    }
  });
});

describe('quick trial', () => {
  it('starts from the sample: sorter 480, first rebirth 79.5675936493 s, range 240–960 step 10', () => {
    const s = trialStart('ko');
    expect(s.price).toBe(480);
    expect(s.firstRebirth).toBeCloseTo(BASE, 8);
    expect([s.min, s.max, s.step]).toEqual([240, 960, 10]);
  });

  const expected: Record<number, { price: number; time: number }> = {
    80: { price: 480, time: 79.57 },
    85: { price: 600, time: 84.57 },
    90: { price: 720, time: 89.57 },
    95: { price: 840, time: 94.57 },
  };

  for (const goal of TRIAL_GOALS) {
    it(`goal ${goal} s: optimizer result equals the independent calculation`, () => {
      const t0 = performance.now();
      const r = runTrial(goal, 'ko');
      const ms = performance.now() - t0;
      const ref = reference(goal);
      expect(r.totalCombinations).toBe(73);
      expect(r.totalCombinations).toBe(ref.total);
      expect(r.satisfying).toBe(ref.satisfying);
      expect(r.satisfying).toBe(3);
      expect(r.recommendedPrice).toBe(ref.price);
      expect(r.recommendedPrice).toBe(expected[goal]!.price);
      expect(r.after).toBeCloseTo(ref.time, 6);
      expect(r.after!.toFixed(2)).toBe(expected[goal]!.time.toFixed(2));
      expect(r.before).toBeCloseTo(BASE, 8);
      expect(r.originalPrice).toBe(480);
      expect(r.met).toBe(true);
      expect(r.proven).toBe(true);
      expect(r.outcome).toBe('optimal-in-space');
      expect(r.alreadyMet).toBe(goal === 80);
      expect(r.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(ref.price);
      expect(ms).toBeLessThan(5000);
    });
  }

  it('builds a new project with the recommendation and the goal, without touching anything else', () => {
    const r = runTrial(90, 'en');
    const p = trialProject(r, 'en', 'Scrap factory · 90 s goal', 1000);
    const fresh = createProject('scrap', 'en', 'x', 1000);
    expect(p.id).not.toBe(fresh.id);
    expect(p.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(720);
    // only the sorter price differs from the sample model
    const diff = p.model.facilities.filter((f, i) => JSON.stringify(f) !== JSON.stringify(fresh.model.facilities[i]));
    expect(diff.map((f) => f.id)).toEqual(['sorter']);
    expect(p.optimizer.targets[0]).toMatchObject({ type: 'equal', value: 90, tolerance: 0.5, required: true });
    expect(p.optimizer.variables).toEqual(fresh.optimizer.variables);
    expect(p.run).toBeNull();
    expect(p.origin).toBe('trial');
    expect(isUntouchedSample(p)).toBe(false);
  });
});

describe('start screen decisions', () => {
  it('the auto-created sample is not the user’s own project; edited, renamed, run or other projects are', () => {
    const auto = (lang: 'ko' | 'en', name?: string) => ({ ...createProject('scrap', lang, name, 5), origin: 'auto-sample' as const });
    const s = auto('ko');
    expect(isUntouchedSample(s)).toBe(true);
    expect(isUntouchedSample(auto('en'))).toBe(true);
    // P5.3: the same content made by the user (or with no recorded origin, saved before P5.3) is the user's own
    expect(isUntouchedSample({ ...s, origin: 'created' })).toBe(false);
    expect(isUntouchedSample({ ...s, origin: 'imported' })).toBe(false);
    expect(isUntouchedSample({ ...s, origin: undefined })).toBe(false);
    expect(hasOwnProjects([{ ...s, origin: 'created' }])).toBe(true);
    expect(hasOwnProjects([s])).toBe(false);
    expect(hasOwnProjects([])).toBe(false);
    expect(hasOwnProjects([s, createProject('blank', 'ko', undefined, 6)])).toBe(true);
    expect(isUntouchedSample({ ...s, updatedAt: 9 })).toBe(false);
    expect(isUntouchedSample({ ...s, nameKey: null, name: 'Mine' })).toBe(false);
    expect(isUntouchedSample(auto('ko', 'Mine'))).toBe(false);
    expect(isUntouchedSample({ ...createProject('players', 'ko', undefined, 5), origin: 'auto-sample' })).toBe(false);
    const edited = structuredClone(s);
    edited.model.facilities[0]!.baseCost += 1;
    expect(isUntouchedSample(edited)).toBe(false);
  });

  it('recent projects: last modified first', () => {
    const a = { ...createProject('blank', 'ko', 'a', 1), updatedAt: 50 };
    const b = { ...createProject('blank', 'ko', 'b', 2), updatedAt: 70 };
    const c = { ...createProject('blank', 'ko', 'c', 3), updatedAt: 60 };
    expect(recentProjects([a, b, c]).map((p) => p.name)).toEqual(['b', 'c', 'a']);
  });
});
