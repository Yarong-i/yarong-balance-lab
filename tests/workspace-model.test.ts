/**
 * P2 workspace logic: project templates, editing operations, history, problem
 * building, run staleness, import/export and the auto-saving store.
 */
import { describe, expect, it } from 'vitest';
import { validateModel, validateOptions } from '../src/engine/index.ts';
import { runOptimization } from '../src/optimizer/index.ts';
import * as E from '../src/workspace/model/edit.ts';
import { commit, createHistory, redo, undo } from '../src/workspace/model/history.ts';
import { exportProject, importJson } from '../src/workspace/model/io.ts';
import { buildProblem, buildSettings, candidateModel, candidatesOf, countCombinations, recommendAlgorithm, runStatus, simulatePlayer, snapshotOf } from '../src/workspace/model/problem.ts';
import { contentOf, createProject, TEMPLATES, type ProjectDoc, type StoredRun } from '../src/workspace/model/project.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

const firstRebirth = (p: ProjectDoc, model = p.model) => simulatePlayer(model, p.players[0]!).summary.rebirths[0]!.endTime;

function runOf(p: ProjectDoc): StoredRun {
  const problem = buildProblem(p.model, p.players, p.optimizer);
  const settings = buildSettings(p.optimizer);
  return { startedAt: 0, finishedAt: 1, snapshot: snapshotOf(p), problem, settings, result: runOptimization(problem, settings) };
}

describe('templates', () => {
  for (const t of TEMPLATES) {
    for (const lang of ['ko', 'en'] as const) {
      it(`${t.id} (${lang}) is a valid model with valid players`, () => {
        const p = createProject(t.id, lang);
        expect(validateModel(p.model)).toEqual([]);
        for (const pl of p.players) expect(validateOptions(p.model, { strategy: pl.strategy, seed: pl.seed })).toEqual([]);
        expect(Object.keys(p.layout).sort()).toEqual(p.model.facilities.map((f) => f.id).sort());
      });
    }
  }

  it('scrap sample reproduces the independent check values through the real engine', () => {
    const p = createProject('scrap', 'ko');
    expect(p.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(480);
    expect(firstRebirth(p)).toBeCloseTo(79.5675936493, 9);
    const c = E.updateFacility(contentOf(p), 'sorter', { baseCost: 720 });
    expect(firstRebirth(p, c.model)).toBeCloseTo(89.5675936493, 9);
  });

  it('scrap sample optimization finds 720 (exhaustive, proven)', () => {
    const r = runOf(createProject('scrap', 'ko')).result;
    expect(r.outcome).toBe('optimal-in-space');
    expect(r.best!.values).toEqual([720]);
  });

  it('multi-player sample optimization finds 690 and simulates ×2 at half the time', () => {
    const p = createProject('players', 'en');
    const r = runOf(p).result;
    expect(r.outcome).toBe('optimal-in-space');
    expect(r.best!.values).toEqual([690]);
    const t1 = simulatePlayer(p.model, p.players[0]!).summary.rebirths[0]!.endTime;
    const t2 = simulatePlayer(p.model, p.players[1]!).summary.rebirths[0]!.endTime;
    expect(t2).toBeCloseTo(t1 / 2, 9);
  });

  it('player multiplier is relative to the economy base multiplier', () => {
    const p = createProject('players', 'ko');
    const c = E.setBase(contentOf(p), 'incomeMultiplier', 2);
    const base2 = simulatePlayer(c.model, p.players[0]!).summary.rebirths[0]!.endTime; // 2 × 1
    const pl2 = simulatePlayer(p.model, p.players[1]!).summary.rebirths[0]!.endTime; // 1 × 2
    expect(base2).toBeCloseTo(pl2, 9);
  });
});

describe('editing operations', () => {
  it('removing a facility cleans prerequisites, plans, variables and targets', () => {
    const p = createProject('scrap', 'ko');
    let c = contentOf(p);
    c = E.addTarget(c);
    c = E.updateTarget(c, 't-2', { metric: { kind: 'facilityFirstPurchase', facilityId: 'sorter' } });
    const { content, report } = E.removeFacility(c, 'sorter');
    expect(report).toEqual({ prerequisites: 1, planSteps: 1, variables: 1, targets: 1 });
    expect(content.model.facilities.map((f) => f.id)).toEqual(['compressor', 'furnace', 'final-unit']);
    expect(content.layout['sorter']).toBeUndefined();
    expect(validateModel(content.model)).toEqual([]);
    expect(validateOptions(content.model, { strategy: content.players[0]!.strategy })).toEqual([]);
    expect(c.model.facilities).toHaveLength(4); // input untouched
  });

  it('prerequisite links refuse cycles, self links and duplicates', () => {
    const c = contentOf(createProject('scrap', 'ko')); // compressor ← sorter ← furnace ← final-unit
    expect(E.addPrerequisite(c, 'compressor', 'final-unit')).toEqual({ ok: false, reason: 'cycle' });
    expect(E.addPrerequisite(c, 'sorter', 'sorter')).toEqual({ ok: false, reason: 'self' });
    expect(E.addPrerequisite(c, 'sorter', 'compressor')).toEqual({ ok: false, reason: 'exists' });
    const ok = E.addPrerequisite(c, 'final-unit', 'compressor', 1);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(validateModel(ok.content.model)).toEqual([]);
    const r = E.removePrerequisite(c, 'sorter', 'compressor');
    expect(r.model.facilities[1]!.prerequisites).toEqual([]);
    expect(E.setPrerequisiteLevel(c, 'sorter', 'compressor', 1).model.facilities[1]!.prerequisites[0]!.level).toBe(1);
  });

  it('add / duplicate facility keeps ids unique and positions stored', () => {
    let c = contentOf(createProject('blank', 'ko'));
    c = E.addFacility(c, E.newFacility(c, 'ko'));
    c = E.addFacility(c, E.newFacility(c, 'ko'));
    const d = E.duplicateFacility(c, 'facility-1', 'ko');
    const ids = d.content.model.facilities.map((f) => f.id);
    expect(new Set(ids).size).toBe(3);
    expect(Object.keys(d.content.layout)).toHaveLength(3);
    expect(validateModel(d.content.model)).toEqual([]);
  });

  it('players: removing one drops its targets; the last player cannot be removed', () => {
    const c = contentOf(createProject('players', 'ko'));
    const r = E.removePlayer(c, 'player-2')!;
    expect(r.removedTargets).toBe(1);
    expect(r.content.optimizer.targets.map((t) => t.scenarioId)).toEqual(['player-1']);
    expect(E.removePlayer(r.content, 'player-1')).toBeNull();
    const a = E.addPlayer(c, 'en');
    expect(a.content.players).toHaveLength(3);
  });

  it('default variable range contains the current value', () => {
    const p = createProject('branching', 'ko');
    for (const field of ['baseCost', 'costGrowth', 'incomePerLevel', 'multiplierPerLevel'] as const) {
      const f = p.model.facilities[2]!;
      const v = E.defaultVariable(p.model, { kind: 'facility', facilityId: f.id, field }, 'v');
      expect(v.min).toBeLessThanOrEqual(f[field]);
      expect(v.max).toBeGreaterThanOrEqual(f[field]);
      expect(v.step).toBeGreaterThan(0);
    }
  });
});

describe('history', () => {
  it('merges edits with the same key, undo / redo restore exact states', () => {
    let h = createHistory(1);
    h = commit(h, 2, 'a');
    h = commit(h, 3, 'a'); // merged with previous
    h = commit(h, 4, 'b');
    expect(h.past).toEqual([1, 3]);
    h = undo(h);
    expect(h.present).toBe(3);
    h = undo(h);
    expect(h.present).toBe(1);
    h = redo(h);
    expect(h.present).toBe(3);
    h = commit(h, 9);
    expect(h.future).toEqual([]);
  });
});

describe('problem building and runs', () => {
  it('counts combinations and recommends an algorithm', () => {
    const p = createProject('scrap', 'ko');
    const n = countCombinations(buildProblem(p.model, p.players, p.optimizer));
    expect(n).toBe(73);
    expect(recommendAlgorithm(n, 100_000, null)?.algorithm).toBe('exhaustive');
    expect(recommendAlgorithm(1e9, 100_000, null)?.algorithm).toBe('differential');
    expect(recommendAlgorithm(1e9, 100_000, 300)?.algorithm).toBe('genetic');
  });

  it('run status: fresh → applied → stale; candidate models rebuilt from the snapshot', () => {
    const p = createProject('scrap', 'ko');
    const run = runOf(p);
    expect(runStatus(p, run).kind).toBe('fresh');
    const cands = candidatesOf(run);
    expect(cands[0]!.key).toBe(run.result.best!.key);
    const second = candidateModel(run, cands[1]!);
    expect(second.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(cands[1]!.values[0]);
    const applied = { ...p, model: candidateModel(run, cands[0]!) };
    expect(runStatus(applied, run)).toEqual({ kind: 'applied', key: cands[0]!.key });
    const edited = { ...applied, model: { ...applied.model, base: { ...applied.model.base, baseIncomePerSecond: 11 } } };
    expect(runStatus(edited, run)).toMatchObject({ kind: 'stale', modelChanged: true });
    const renamed = { ...p, players: [{ ...p.players[0]!, name: 'x' }] };
    expect(runStatus(renamed, run).kind).toBe('fresh');
    const target = E.updateTarget(contentOf(p), 't-1', { value: 80 });
    expect(runStatus({ ...p, ...target }, run)).toMatchObject({ kind: 'stale', setupChanged: true, modelChanged: false });
  });
});

describe('import / export', () => {
  it('round trip keeps the project', () => {
    const p = createProject('players', 'ko');
    p.run = runOf(p);
    const r = importJson(exportProject(p), 'ko');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.id).toBe(p.id);
    expect(r.project.model).toEqual(p.model);
    expect(r.project.players).toEqual(p.players);
    expect(r.project.optimizer).toEqual(p.optimizer);
    expect(r.project.run!.result.best!.values).toEqual([690]);
  });

  it('rejects broken JSON, foreign JSON, newer versions and invalid models', () => {
    expect(importJson('{', 'ko')).toMatchObject({ ok: false, error: { code: 'invalid-json' } });
    expect(importJson('{"a":1}', 'ko')).toMatchObject({ ok: false, error: { code: 'not-a-project' } });
    const p = createProject('scrap', 'ko');
    expect(importJson(JSON.stringify({ ...p, schemaVersion: 99 }), 'ko')).toMatchObject({ ok: false, error: { code: 'newer-version', version: 99 } });
    const bad = structuredClone(p);
    bad.model.facilities[0]!.costGrowth = 0.5;
    const r = importJson(JSON.stringify(bad), 'ko');
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid-model' } });
    const badPlayers = { ...p, players: [] };
    expect(importJson(JSON.stringify(badPlayers), 'ko')).toMatchObject({ ok: false, error: { code: 'invalid-players' } });
    const badPlan = structuredClone(p);
    badPlan.players[0]!.strategy = { type: 'ordered', plan: [{ facilityId: 'nope', level: 1 }] };
    expect(importJson(JSON.stringify(badPlan), 'ko')).toMatchObject({ ok: false, error: { code: 'invalid-players' } });
  });

  it('accepts a bare P0 engine model', () => {
    const p = createProject('branching', 'en');
    const r = importJson(JSON.stringify(p.model), 'en');
    expect(r).toMatchObject({ ok: true, source: 'model' });
  });
});

describe('workspace store (auto-save, reload, isolation)', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('first run creates and selects the scrap sample, and saves it', async () => {
    const storage = new MemoryStorage();
    const s = new WorkspaceStore(storage);
    await s.init();
    expect(s.getState().projects).toHaveLength(1);
    expect(s.current!.template).toBe('scrap');
    await s.flush();
    expect(storage.projects.size).toBe(1);
    expect(storage.meta!.currentId).toBe(s.current!.id);
  });

  it('create, rename, duplicate, edit, delete — then reload restores the same state', async () => {
    const storage = new MemoryStorage();
    let t = 1000;
    const s = new WorkspaceStore(storage, { now: () => ++t });
    await s.init();
    const a = s.current!;
    const b = s.create('branching', 'B');
    s.rename(b.id, 'B renamed');
    const c = s.duplicate(b.id, 'C')!;
    s.edit((x) => E.setBase(x, 'baseIncomePerSecond', 42));
    expect(s.current!.id).toBe(c.id);
    expect(s.current!.model.base.baseIncomePerSecond).toBe(42);
    expect(s.getState().projects.find((p) => p.id === b.id)!.model.base.baseIncomePerSecond).toBe(2); // isolated
    s.setPage('simulation');
    s.remove(a.id);
    await s.flush();
    expect(s.getState().save.status).toBe('saved');

    const s2 = new WorkspaceStore(storage);
    await s2.init();
    const st = s2.getState();
    expect(st.projects.map((p) => p.name)).toEqual(['B renamed', 'C']);
    expect(st.currentId).toBe(c.id);
    expect(st.page).toBe('simulation');
    expect(s2.current!.model.base.baseIncomePerSecond).toBe(42);
    expect(s2.current!.updatedAt).toBeGreaterThan(s2.current!.createdAt);
  });

  it('deleting the last project leaves a fresh sample', async () => {
    const s = new WorkspaceStore(new MemoryStorage());
    await s.init();
    s.remove(s.current!.id);
    expect(s.getState().projects).toHaveLength(1);
  });

  it('undo / redo per project; history of one project never affects another', async () => {
    const s = new WorkspaceStore(new MemoryStorage());
    await s.init();
    const a = s.current!.id;
    s.edit((x) => E.setBase(x, 'baseIncomePerSecond', 11), 'field:base:1');
    s.edit((x) => E.setBase(x, 'baseIncomePerSecond', 12), 'field:base:1'); // same focus session
    s.sealHistory();
    s.edit((x) => E.setBase(x, 'startingCurrency', 5), 'field:start:2');
    const b = s.create('blank', 'other').id;
    expect(s.canUndo()).toBe(false);
    s.select(a);
    expect(s.undo()).toBe(true);
    expect(s.current!.model.base.startingCurrency).toBe(0);
    expect(s.current!.model.base.baseIncomePerSecond).toBe(12);
    expect(s.undo()).toBe(true);
    expect(s.current!.model.base.baseIncomePerSecond).toBe(10);
    expect(s.redo()).toBe(true);
    expect(s.current!.model.base.baseIncomePerSecond).toBe(12);
    s.select(b);
    expect(s.canRedo()).toBe(false);
  });

  it('a failed save keeps the data in memory, reports the error and retries', async () => {
    const storage = new MemoryStorage();
    const s = new WorkspaceStore(storage);
    await s.init();
    await s.flush();
    storage.failWrites = true;
    s.edit((x) => E.setBase(x, 'baseIncomePerSecond', 77));
    await s.flush();
    expect(s.getState().save.status).toBe('error');
    expect(s.current!.model.base.baseIncomePerSecond).toBe(77);
    expect([...storage.projects.values()][0]!.model.base.baseIncomePerSecond).toBe(10); // stored copy intact
    storage.failWrites = false;
    await s.retrySave();
    expect(s.getState().save.status).toBe('saved');
    expect([...storage.projects.values()][0]!.model.base.baseIncomePerSecond).toBe(77);
    await tick();
  });

  it('import: same id needs overwrite, otherwise becomes a new project', async () => {
    const s = new WorkspaceStore(new MemoryStorage());
    await s.init();
    const orig = s.current!;
    const r = importJson(exportProject({ ...orig, name: 'edited elsewhere' }), 'ko');
    if (!r.ok) throw new Error('import failed');
    expect(s.hasProject(r.project.id)).toBe(true);
    const asNew = s.importProject(r.project, 'new');
    expect(asNew.id).not.toBe(orig.id);
    expect(s.getState().projects).toHaveLength(2);
    s.importProject(r.project, 'overwrite');
    expect(s.getState().projects).toHaveLength(2);
    expect(s.getState().projects.find((p) => p.id === orig.id)!.name).toBe('edited elsewhere');
  });
});
