/**
 * Persistence adapters. The workspace only talks to `ProjectStorage`;
 * IndexedDB in the browser, an in-memory map in tests.
 */
import type { Lang, PageId, ProjectDoc } from '../model/project.ts';

export const WORKSPACE_SCHEMA_VERSION = 1;

export interface WorkspaceMeta {
  schemaVersion: number;
  currentId: string | null;
  lang: Lang;
  /** 'user': chosen in the switcher (always wins). 'auto': detected from the browser (re-detected on load).
   *  Missing in files written before P2.3: the stored language is kept as the user's setting. */
  langSource?: LangSource;
  page?: PageId;
}

export type LangSource = 'user' | 'auto';

/** Everything one save writes: deletions, then projects, then the workspace settings. */
export interface SaveBatch {
  deletes: string[];
  projects: ProjectDoc[];
  meta: WorkspaceMeta | null;
}

export interface ProjectStorage {
  readonly kind: 'indexeddb' | 'memory';
  loadAll(): Promise<{ projects: ProjectDoc[]; meta: WorkspaceMeta | null }>;
  /**
   * Writes one batch atomically (all of it or none). Contract the workspace relies on (P5.3.1):
   * - the data is copied when `write` is called, so later changes in memory never leak into this write;
   * - batches take effect in the order `write` was called, so an older batch never overwrites a newer one;
   * - the promise resolves only when the batch is durable for the next page load (IndexedDB: transaction
   *   `complete`, not the individual request's `success`) and rejects if it was not written.
   */
  write(batch: SaveBatch): Promise<void>;
}

const DB_NAME = 'yarong-balance-lab';
const DB_VERSION = 1;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IndexedDbStorage implements ProjectStorage {
  readonly kind = 'indexeddb' as const;
  private dbp: Promise<IDBDatabase> | null = null;
  /** The open connection once known, so a write can start its transaction in the same task (see `write`). */
  private handle: IDBDatabase | null = null;

  private db(): Promise<IDBDatabase> {
    this.dbp ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, DB_VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      open.onsuccess = () => {
        const db = open.result;
        // a connection closed by the browser (or by an upgrade in another tab) is never reused: the next
        // write opens a new one instead of failing forever
        const forget = () => {
          if (this.handle === db) this.handle = null;
          this.dbp = null;
        };
        db.onclose = forget;
        db.onversionchange = () => {
          forget();
          db.close();
        };
        this.handle = db;
        resolve(db);
      };
      open.onerror = () => reject(open.error ?? new Error('Cannot open IndexedDB'));
      open.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'));
    });
    return this.dbp;
  }

  async loadAll(): Promise<{ projects: ProjectDoc[]; meta: WorkspaceMeta | null }> {
    const db = await this.db();
    const tx = db.transaction(['projects', 'meta'], 'readonly');
    const [projects, meta] = await Promise.all([
      req(tx.objectStore('projects').getAll() as IDBRequest<ProjectDoc[]>),
      req(tx.objectStore('meta').get('workspace') as IDBRequest<WorkspaceMeta | undefined>),
    ]);
    return { projects, meta: meta ?? null };
  }

  /**
   * One readwrite transaction over both stores. When the connection is already open (always, after
   * `loadAll`) the transaction and its requests are created synchronously inside this call: a save started
   * from `beforeunload` is then queued in IndexedDB before the page can unload, instead of after the next
   * render. IndexedDB runs readwrite transactions on the same stores in creation order, which gives the
   * ordering promised by `ProjectStorage.write`; `put` clones its value immediately.
   */
  write(batch: SaveBatch): Promise<void> {
    const run = (db: IDBDatabase): Promise<void> => {
      const tx = db.transaction(['projects', 'meta'], 'readwrite');
      const completed = done(tx);
      try {
        const projects = tx.objectStore('projects');
        for (const id of batch.deletes) projects.delete(id);
        for (const p of batch.projects) projects.put(p);
        if (batch.meta) tx.objectStore('meta').put(batch.meta, 'workspace');
      } catch (e) {
        // e.g. a value that cannot be cloned: write none of the batch, not the part before the failure
        completed.catch(() => {});
        tx.abort();
        throw e;
      }
      return completed;
    };
    if (this.handle) {
      try {
        return run(this.handle);
      } catch (e) {
        return Promise.reject(e);
      }
    }
    return this.db().then(run);
  }
}

/** In-memory storage (tests, or browsers without IndexedDB). `failWrites` simulates a broken disk. */
export class MemoryStorage implements ProjectStorage {
  readonly kind = 'memory' as const;
  projects = new Map<string, ProjectDoc>();
  meta: WorkspaceMeta | null = null;
  failWrites = false;
  writes = 0;

  async loadAll() {
    return { projects: [...this.projects.values()].map((p) => structuredClone(p)), meta: this.meta ? { ...this.meta } : null };
  }
  /** Copies the batch at call time and applies it at once (in call order). */
  write(batch: SaveBatch): Promise<void> {
    if (this.failWrites) return Promise.reject(new Error('write failed (simulated)'));
    const copy = structuredClone(batch);
    for (const id of copy.deletes) this.projects.delete(id);
    for (const p of copy.projects) this.projects.set(p.id, p);
    if (copy.meta) this.meta = copy.meta;
    this.writes += copy.deletes.length + copy.projects.length;
    return Promise.resolve();
  }
}

export function defaultStorage(): ProjectStorage {
  return typeof indexedDB !== 'undefined' ? new IndexedDbStorage() : new MemoryStorage();
}
