/**
 * P5.3.1 save pipeline. Background: in verify E2E, "apply recommendation → reload" lost the applied model in
 * 1 of 11 runs. Cause (traced in a production build): after a change the indicator kept showing the previous
 * "Saved" for the 300 ms debounce, so "Saved" could belong to older data; the test reloaded on it, and the
 * only write of the new data was started from beforeunload after a render and did not finish before unload.
 *
 * `GatedStorage` holds every write until the test releases it, oldest first — the order IndexedDB guarantees
 * for readwrite transactions on the same stores. Data is copied when `write` is called, as IndexedDB does.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as E from '../src/workspace/model/edit.ts';
import type { ProjectDoc } from '../src/workspace/model/project.ts';
import { IndexedDbStorage, MemoryStorage, type ProjectStorage, type SaveBatch, type WorkspaceMeta } from '../src/workspace/store/storage.ts';
import { SAVE_DEBOUNCE_MS, WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

class GatedStorage implements ProjectStorage {
  readonly kind = 'memory' as const;
  projects = new Map<string, ProjectDoc>();
  meta: WorkspaceMeta | null = null;
  queue: { batch: SaveBatch; settle: (fail?: Error) => void }[] = [];
  async loadAll() {
    return { projects: [...this.projects.values()].map((p) => structuredClone(p)), meta: this.meta && { ...this.meta } };
  }
  write(batch: SaveBatch): Promise<void> {
    const copy = structuredClone(batch);
    return new Promise((resolve, reject) => {
      this.queue.push({
        batch: copy,
        settle: (fail) => {
          if (fail) return reject(fail);
          for (const id of copy.deletes) this.projects.delete(id);
          for (const p of copy.projects) this.projects.set(p.id, p);
          if (copy.meta) this.meta = copy.meta;
          resolve();
        },
      });
    });
  }
  /** Completes (or fails) the oldest write still waiting, then lets promise callbacks run. */
  async next(fail?: Error) {
    const w = this.queue.shift();
    if (!w) throw new Error('no write waiting');
    w.settle(fail);
    await settle();
  }
  async drain() {
    while (this.queue.length) await this.next();
  }
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const income = (s: WorkspaceStore) => s.current!.model.base.baseIncomePerSecond;
const storedIncome = (st: GatedStorage | MemoryStorage, id: string) => st.projects.get(id)!.model.base.baseIncomePerSecond;
const status = (s: WorkspaceStore) => s.getState().save.status;

async function ready(storage: ProjectStorage) {
  const s = new WorkspaceStore(storage);
  await s.init();
  const done = s.flush();
  if (storage instanceof GatedStorage) await storage.drain();
  await done;
  return s;
}

afterEach(() => vi.useRealTimers());

describe('save status always speaks for the latest data', () => {
  it('reproduction: right after a change the status is "saving", not the previous "saved"', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    expect(status(s)).toBe('saved');
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 55)); // e.g. "Apply recommendation"
    // before P5.3.1 this stayed 'saved' for the 300 ms debounce: a reload "after Saved" could lose the change
    expect(status(s)).toBe('saving');
    expect(storedIncome(st, s.current!.id)).not.toBe(55);
    const f = s.flush();
    expect(status(s)).toBe('saving');
    await st.next();
    await f;
    expect(status(s)).toBe('saved');
    expect(storedIncome(st, s.current!.id)).toBe(55);
  });

  it('a write that finishes after newer changes does not report "saved"', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    const id = s.current!.id;
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 1));
    const first = s.flush(); // write #1 (value 1) in flight
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 2)); // newer change while #1 is being written
    await st.next(); // #1 completes
    expect(storedIncome(st, id)).toBe(1);
    expect(status(s)).toBe('saving'); // #1 is done, but it is not the latest data
    const second = s.flush();
    await st.next();
    await Promise.all([first, second]);
    expect(status(s)).toBe('saved');
    expect(storedIncome(st, id)).toBe(2);
  });

  it('when "saved" is shown, storage holds exactly the data on screen (many interleavings)', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    const id = s.current!.id;
    let checks = 0;
    s.subscribe(() => {
      if (status(s) === 'saved') {
        checks++;
        expect(storedIncome(st, id)).toBe(income(s));
      }
    });
    for (let i = 1; i <= 40; i++) {
      s.edit((c) => E.setBase(c, 'baseIncomePerSecond', i));
      if (i % 3 === 0) void s.flush();
      if (i % 4 === 0 && st.queue.length) await st.next();
      if (i % 7 === 0) await st.drain();
    }
    const f = s.flush();
    await st.drain();
    await f;
    expect(status(s)).toBe('saved');
    expect(storedIncome(st, id)).toBe(40);
    expect(checks).toBeGreaterThan(0);
  });
});

describe('save requests', () => {
  it('the write is handed to storage synchronously, before anything else runs (beforeunload / pagehide)', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 9));
    void s.flush(); // not awaited, as in the unload handler
    expect(st.queue).toHaveLength(1);
    expect(st.queue[0]!.batch.projects[0]!.model.base.baseIncomePerSecond).toBe(9);
    await st.drain();
  });

  it('each write is a snapshot: later changes never leak into an earlier write', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 3));
    void s.flush();
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 4));
    expect(st.queue[0]!.batch.projects[0]!.model.base.baseIncomePerSecond).toBe(3);
    void s.flush();
    expect(st.queue[1]!.batch.projects[0]!.model.base.baseIncomePerSecond).toBe(4);
    await st.drain();
    expect(storedIncome(st, s.current!.id)).toBe(4); // applied in order: the older write never wins
  });

  it('every caller of flush waits for all writes started so far (no early return while another is in flight)', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 5));
    let aDone = false;
    let bDone = false;
    void s.flush().then(() => (aDone = true));
    void s.flush().then(() => (bDone = true)); // nothing new pending: must still wait for the write in flight
    await settle();
    expect(aDone || bDone).toBe(false);
    await st.next();
    expect(aDone && bDone).toBe(true);
  });

  it('rapid successive changes: one write after the debounce, "saving" all along, the last value stored', async () => {
    vi.useFakeTimers();
    const st = new MemoryStorage();
    const s = new WorkspaceStore(st);
    await s.init();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(status(s)).toBe('saved');
    const before = st.writes;
    for (let i = 0; i < 30; i++) {
      s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 100 + i));
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS / 3);
      expect(status(s)).toBe('saving');
    }
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(st.writes - before).toBe(1);
    expect(status(s)).toBe('saved');
    expect(storedIncome(st, s.current!.id)).toBe(129);
  });

  it('a slow disk: "saving" for as long as the write takes, whatever the time', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 6));
    const f = s.flush();
    await new Promise((r) => setTimeout(r, 50));
    expect(status(s)).toBe('saving');
    await st.next();
    await f;
    expect(status(s)).toBe('saved');
  });
});

describe('save scenarios', () => {
  it('apply then undo at once: the stored model is the original', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    const id = s.current!.id;
    const original = income(s);
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 720));
    void s.flush(); // the applied model is being written…
    s.undo(); // …and undone before it lands
    const f = s.flush();
    await st.drain();
    await f;
    expect(storedIncome(st, id)).toBe(original);
    expect(status(s)).toBe('saved');
  });

  it('switching projects while a write is in flight: both projects and the current choice are stored', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    const a = s.current!.id;
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 11));
    void s.flush();
    const b = s.create('blank', 'B').id;
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 22));
    s.select(a);
    const f = s.flush();
    await st.drain();
    await f;
    expect(storedIncome(st, a)).toBe(11);
    expect(storedIncome(st, b)).toBe(22);
    expect(st.meta!.currentId).toBe(a);
  });

  it('duplicate and delete while a write is in flight: the deleted project does not come back', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    const a = s.current!.id;
    const b = s.create('blank', 'B').id;
    void s.flush(); // B is being written
    const c = s.duplicate(b, 'C')!.id;
    s.remove(b); // deleted before its write has landed
    const f = s.flush();
    await st.drain();
    await f;
    expect([...st.projects.keys()].sort()).toEqual([a, c].sort());
    const s2 = new WorkspaceStore(st);
    await s2.init();
    expect(s2.getState().projects.map((p) => p.id).sort()).toEqual([a, c].sort());
  });

  it('a failed write: error shown, data kept, never "saved" until the data is really written; retry writes the latest', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    const id = s.current!.id;
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 31));
    const f = s.flush();
    await st.next(new Error('disk full'));
    await f;
    expect(status(s)).toBe('error');
    expect(st.queue).toHaveLength(0); // no automatic retry
    expect(storedIncome(st, id)).not.toBe(31);
    const r = s.retrySave();
    await st.next();
    await r;
    expect(status(s)).toBe('saved');
    expect(storedIncome(st, id)).toBe(31);
  });

  it('an older write failing after a newer one was started keeps the error (the newer one is not the whole story)', async () => {
    const st = new GatedStorage();
    const s = await ready(st);
    const a = s.current!.id;
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 41));
    void s.flush(); // #1: project A
    s.setLang(s.getState().lang === 'ko' ? 'en' : 'ko');
    void s.flush(); // #2: settings only
    await st.next(new Error('disk full')); // #1 fails
    await st.next(); // #2 succeeds
    expect(status(s)).toBe('error');
    expect(storedIncome(st, a)).not.toBe(41);
    const r = s.retrySave();
    await st.drain();
    await r;
    expect(status(s)).toBe('saved');
    expect(storedIncome(st, a)).toBe(41);
  });

  it('a change after a failure tries again with the current data', async () => {
    vi.useFakeTimers();
    const st = new MemoryStorage();
    const s = new WorkspaceStore(st);
    await s.init();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    st.failWrites = true;
    s.edit((c) => E.setBase(c, 'baseIncomePerSecond', 51));
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(status(s)).toBe('error');
    st.failWrites = false;
    s.edit((c) => E.setBase(c, 'startingCurrency', 7));
    expect(status(s)).toBe('saving');
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(status(s)).toBe('saved');
    const stored = st.projects.get(s.current!.id)!.model.base;
    expect([stored.baseIncomePerSecond, stored.startingCurrency]).toEqual([51, 7]);
  });
});

describe('IndexedDB storage', () => {
  it('writes in call order, all of a batch or none of it, and resolves only on transaction complete', async () => {
    const db = new IndexedDbStorage();
    await db.loadAll();
    const s = new WorkspaceStore(db);
    await s.init();
    await s.flush();
    const base = s.current!;
    const doc = (income: number): ProjectDoc => ({ ...base, model: { ...base.model, base: { ...base.model.base, baseIncomePerSecond: income } } });
    // two batches issued back to back: the later one wins
    let completed = 0;
    const w1 = db.write({ deletes: [], projects: [doc(1)], meta: null }).then(() => completed++);
    const w2 = db.write({ deletes: [], projects: [doc(2)], meta: null }).then(() => completed++);
    expect(completed).toBe(0);
    await Promise.all([w1, w2]);
    expect((await db.loadAll()).projects.find((p) => p.id === base.id)!.model.base.baseIncomePerSecond).toBe(2);
    // a batch that cannot be stored (a function cannot be cloned) is rejected and changes nothing,
    // not even the deletion that came before the failing put
    const bad = { ...doc(3), model: { ...doc(3).model, oops: () => 0 } } as unknown as ProjectDoc;
    await expect(db.write({ deletes: [base.id], projects: [bad], meta: null })).rejects.toBeTruthy();
    expect((await db.loadAll()).projects.find((p) => p.id === base.id)?.model.base.baseIncomePerSecond).toBe(2);
  });
});
