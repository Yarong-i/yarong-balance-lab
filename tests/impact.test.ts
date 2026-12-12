/**
 * P3.2 price impact, checked against expectations computed without the engine.
 *
 * Scrap Factory, sorter 640, regular player, ordered plan, first rebirth 86.23426031597 s. Each first purchase
 * price lowered by 10 % on its own. Under the ordered plan every purchase is bought the moment it becomes
 * affordable with nothing left over, so a cheaper price only shortens the wait for that purchase:
 *   compressor  70 →   63   7   ÷ 10     (income before it)  = 0.7 s
 *   sorter     640 →  576   64  ÷ 24                        = 2.6666666667 s
 *   furnace   1750 → 1575   175 ÷ 89.6                      = 1.953125 s
 *   final     5100 → 4590   510 ÷ 389.12                    ≈ 1.31065 s
 * Ranking by size: sorter > furnace > final > compressor.
 */
import { describe, expect, it } from 'vitest';
import { simulate, type EconomyModel, type SimulationResult } from '../src/engine/index.ts';
import { withFirstPrice } from '../src/workspace/analysis.ts';
import { impactRow, impactTrials, percentError, rankImpact, trialPrice, type ImpactRow, type ImpactSettings } from '../src/workspace/impact.ts';
import { createProject, type PlayerType } from '../src/workspace/model/project.ts';
import { trimResult } from '../src/workers/trim.ts';
import { playerSimInput, simulatePlayer } from '../src/workspace/model/problem.ts';

const scrap = createProject('scrap', 'ko', 'x');
const regular = scrap.players[0]!;
const model640 = withFirstPrice(scrap.model, 'sorter', 640);
const DOWN10: ImpactSettings = { direction: 'down', percent: 10, metric: 'firstRebirth' };

/** What the panel does: base run plus one run per facility, each through simulate(). */
function analyse(model: EconomyModel, player: PlayerType, s: ImpactSettings): ImpactRow[] {
  const base = simulatePlayer(model, player);
  return impactTrials(model, s).map((tr) => {
    const input = tr.model ? playerSimInput(tr.model, player) : null;
    return impactRow(base, tr, input ? simulate(input.model, input.options) : null, s.metric);
  });
}
const byId = (rows: ImpactRow[]) => new Map(rows.map((r) => [r.facilityId, r]));

describe('price impact: scrap sample, sorter 640, 10 % lower (independent expectations)', () => {
  const rows = analyse(model640, regular, DOWN10);
  const m = byId(rows);
  const BASE = 86.23426031597;

  it('tests every facility once, with the exact tested prices', () => {
    expect(rows.map((r) => [r.facilityId, r.basePrice, r.price])).toEqual([
      ['compressor', 70, 63],
      ['sorter', 640, 576],
      ['furnace', 1750, 1575],
      ['final-unit', 5100, 4590],
    ]);
  });

  it('first rebirth before 86.23426031597 s for every row', () => {
    for (const r of rows) expect(r.before).toBeCloseTo(BASE, 10);
  });

  it('each saving equals price cut ÷ income before the purchase', () => {
    expect(m.get('compressor')!.delta).toBeCloseTo(-7 / 10, 9);
    expect(m.get('sorter')!.delta).toBeCloseTo(-64 / 24, 9);
    expect(m.get('furnace')!.delta).toBeCloseTo(-175 / 89.6, 9);
    expect(m.get('final-unit')!.delta).toBeCloseTo(-510 / 389.12, 9);
    expect(m.get('final-unit')!.delta).toBeCloseTo(-1.31065, 5);
    for (const r of rows) {
      expect(r.kind).toBe('changed');
      expect(r.after).toBeCloseTo(BASE + r.delta!, 9);
      expect(r.rate).toBeCloseTo(r.delta! / r.before!, 12);
      expect(r.orderChanged || r.stopsBuying || r.startsBuying).toBe(false);
    }
  });

  it('ranks sorter > furnace > final assembly > compressor', () => {
    const { ranked, other } = rankImpact(rows);
    expect(ranked.map((r) => r.facilityId)).toEqual(['sorter', 'furnace', 'final-unit', 'compressor']);
    expect(other).toEqual([]);
  });

  it('each run changes only its own facility; the original model is untouched', () => {
    const before = JSON.stringify(model640);
    const trials = impactTrials(model640, DOWN10);
    for (const tr of trials) {
      tr.model!.facilities.forEach((f, i) => {
        const o = model640.facilities[i]!;
        expect(f.baseCost).toBe(f.id === tr.facilityId ? tr.price : o.baseCost);
        expect({ ...f, baseCost: 0 }).toEqual({ ...o, baseCost: 0 });
      });
      expect(tr.model!.base).toEqual(model640.base);
      expect(tr.model!.rebirth).toEqual(model640.rebirth);
    }
    expect(JSON.stringify(model640)).toBe(before);
  });
});

describe('price impact: settings', () => {
  it('validates the percentage', () => {
    expect(percentError('down', 10)).toBeNull();
    expect(percentError('down', 99.5)).toBeNull();
    expect(percentError('down', 100)).toBe('down-too-big');
    expect(percentError('up', 100)).toBeNull();
    expect(percentError('up', 1000)).toBeNull();
    expect(percentError('up', 1001)).toBe('up-too-big');
    expect(percentError('down', 0)).toBe('too-small');
    expect(percentError('up', -5)).toBe('too-small');
    expect(percentError('down', null)).toBe('not-number');
    expect(percentError('down', Number.NaN)).toBe('not-number');
  });

  it('keeps tested prices unrounded', () => {
    expect(trialPrice(640, { direction: 'down', percent: 10 })).toBe(576);
    expect(trialPrice(70, { direction: 'down', percent: 10 })).toBe(63);
    expect(trialPrice(5100, { direction: 'down', percent: 10 })).toBe(4590);
    expect(trialPrice(640, { direction: 'up', percent: 12.5 })).toBe(720);
    expect(trialPrice(333, { direction: 'down', percent: 5 })).toBe(316.35);
    expect(trialPrice(1, { direction: 'down', percent: 33 })).toBe(0.67);
  });

  it('a tested price that breaks the model is reported as invalid and not simulated', () => {
    // cost of the last level = baseCost × 2^1022 ≈ 4.5e307; 1000 % higher overflows the number range
    const m: EconomyModel = structuredClone(scrap.model);
    m.facilities.push({ id: 'big', name: 'big', baseCost: 1, costGrowth: 2, maxLevel: 1023, incomePerLevel: 1, multiplierPerLevel: 1, prerequisites: [], purchasable: true });
    const trial = impactTrials(m, { direction: 'up', percent: 1000, metric: 'firstRebirth' }).find((x) => x.facilityId === 'big')!;
    expect(trial.model).toBeNull();
    expect(trial.issues.join()).toContain('overflow');
    const row = impactRow(simulatePlayer(m, regular), trial, null, 'firstRebirth');
    expect(row.kind).toBe('invalid');
    expect(row.delta).toBeNull();
    expect(rankImpact([row]).other).toEqual([row]);
  });

  it('price increases are calculated, not mirrored: in the branching sample a cheaper stall even delays the first rebirth', () => {
    const p = createProject('branching', 'ko', 'x');
    const a = p.players[0]!; // buys whenever affordable
    const down = byId(analyse(p.model, a, { direction: 'down', percent: 10, metric: 'firstRebirth' })).get('stall')!;
    const up = byId(analyse(p.model, a, { direction: 'up', percent: 10, metric: 'firstRebirth' })).get('stall')!;
    expect(down.delta! > 0).toBe(true); // lower price, later rebirth
    expect(up.delta! < 0).toBe(true); // higher price, sooner rebirth
    expect(Math.abs(down.delta! + up.delta!)).toBeGreaterThan(1); // not symmetric
    expect(down.orderChanged && up.orderChanged).toBe(true);
  });
});

describe('price impact: trimmed worker results', () => {
  it('give exactly the same rows as full results (scrap, branching with every player, a time limit)', () => {
    const cases: Array<[EconomyModel, PlayerType]> = [[model640, regular]];
    const b = createProject('branching', 'ko', 'x');
    for (const pl of b.players) cases.push([b.model, pl]);
    cases.push([{ ...model640, base: { ...model640.base, maxSimulationSeconds: 86.3 } }, regular]);
    for (const [model, pl] of cases)
      for (const s of [DOWN10, { ...DOWN10, direction: 'up' as const }, { ...DOWN10, metric: 'goal' as const }]) {
        const full = simulatePlayer(model, pl);
        const trimmedBase = trimResult(full, 'impact');
        for (const tr of impactTrials(model, s)) {
          const r = simulatePlayer(tr.model!, pl);
          expect(impactRow(trimmedBase, tr, trimResult(r, 'impact'), s.metric)).toEqual(impactRow(full, tr, r, s.metric));
        }
        expect(trimmedBase.incomeSeries).toEqual([]);
        expect(trimmedBase.timeline!.length).toBeLessThanOrEqual(full.timeline!.length);
      }
  });

  it('leaves results without the trim option untouched', () => {
    const r = simulatePlayer(model640, regular);
    expect(trimResult(r, undefined)).toBe(r);
  });
});

describe('price impact: cases without a plain time difference', () => {
  /** Scrap + an extra facility "statue" at the end of the plan. */
  function withStatue(price: number, rebirthGrowth = 1) {
    const m: EconomyModel = structuredClone(model640);
    m.facilities.push({ id: 'statue', name: 'statue', baseCost: price, costGrowth: 1, maxLevel: 1, incomePerLevel: 100, multiplierPerLevel: 1, prerequisites: [], purchasable: true });
    m.rebirth.costGrowth = rebirthGrowth;
    const plan = regular.strategy.type === 'ordered' ? regular.strategy.plan : [];
    const pl: PlayerType = { ...regular, strategy: { type: 'ordered', plan: [...plan, { facilityId: 'statue', level: 1 }] } };
    return { m, pl };
  }

  it('no change: a facility first bought after the first rebirth does not move it', () => {
    // rebirth costs 30,000 then 60,000; the statue (40,000) is only affordable before the second one
    const { m, pl } = withStatue(40000, 2);
    const first = byId(analyse(m, pl, DOWN10)).get('statue')!;
    expect(first.kind).toBe('same');
    expect(first.delta).toBe(0);
    expect(first.rate).toBe(0);
    const goal = byId(analyse(m, pl, { ...DOWN10, metric: 'goal' })).get('statue')!;
    expect(goal.kind).toBe('changed'); // the rebirth goal does move
    expect(goal.delta! < 0).toBe(true);
  });

  it('never bought: a facility outside the plan', () => {
    const m: EconomyModel = structuredClone(model640);
    m.facilities.push({ id: 'idle', name: 'idle', baseCost: 100, costGrowth: 1, maxLevel: 1, incomePerLevel: 1, multiplierPerLevel: 1, prerequisites: [], purchasable: true });
    const r = byId(analyse(m, regular, DOWN10)).get('idle')!;
    expect(r.kind).toBe('never-bought');
    expect(rankImpact([r]).ranked).toEqual([]);
  });

  it('now bought / no longer bought around the rebirth cost', () => {
    // 33,000 is above the 30,000 rebirth: never bought; 10 % lower (29,700) is bought before the rebirth
    const a = withStatue(33000);
    const starts = byId(analyse(a.m, a.pl, DOWN10)).get('statue')!;
    expect(starts.startsBuying).toBe(true);
    expect(starts.kind).toBe('changed');
    expect(starts.orderChanged).toBe(true);
    // 29,000 is bought; 10 % higher (31,900) no longer is
    const b = withStatue(29000);
    const stops = byId(analyse(b.m, b.pl, { ...DOWN10, direction: 'up' })).get('statue')!;
    expect(stops.stopsBuying).toBe(true);
    expect(stops.orderChanged).toBe(true);
  });

  it('reached → not reached, not reached → reached, and neither (time limit)', () => {
    const limit = (s: number): EconomyModel => ({ ...model640, base: { ...model640.base, maxSimulationSeconds: s } });
    // 86.3 s: reached now (86.23 s); the sorter 10 % higher needs 88.90 s
    const lost = byId(analyse(limit(86.3), regular, { ...DOWN10, direction: 'up' })).get('sorter')!;
    expect(lost.kind).toBe('lost');
    expect(lost.after).toBeNull();
    expect(lost.delta).toBeNull();
    // 86.0 s: not reached now; the sorter 10 % lower needs 83.57 s
    const gained = byId(analyse(limit(86), regular, DOWN10)).get('sorter')!;
    expect(gained.kind).toBe('gained');
    expect(gained.before).toBeNull();
    expect(gained.after).toBeCloseTo(86.23426031597 - 64 / 24, 9);
    expect(gained.delta).toBeNull();
    const neither = byId(analyse(limit(50), regular, DOWN10)).get('sorter')!;
    expect(neither.kind).toBe('neither');
    const { ranked, other } = rankImpact([lost, gained, neither]);
    expect(ranked).toEqual([]);
    expect(other.map((r) => r.kind)).toEqual(['lost', 'gained', 'neither']);
  });

  it('a run that hits the event limit (or another engine error) is an error, never a 0 s difference', () => {
    const base = simulatePlayer(model640, regular);
    const trial = impactTrials(model640, DOWN10)[1]!;
    for (const endReason of ['event-limit', 'numeric-overflow', 'invalid-config'] as const) {
      const failed = { ...base, summary: { ...base.summary, endReason, goalReached: false } } as SimulationResult;
      const r = impactRow(base, trial, failed, 'firstRebirth');
      expect(r.kind).toBe('error');
      expect(r.errorReason).toBe(endReason);
      expect(r.delta).toBeNull();
    }
    expect(impactRow(base, trial, null, 'firstRebirth').kind).toBe('error');
  });

  it('a random buyer uses the same seed in every run (results are repeatable)', () => {
    const p = createProject('branching', 'ko', 'x');
    const rnd: PlayerType = { ...p.players[0]!, strategy: { type: 'random' }, seed: 7 };
    const a = analyse(p.model, rnd, DOWN10);
    const b = analyse(p.model, rnd, DOWN10);
    expect(a).toEqual(b);
  });
});
