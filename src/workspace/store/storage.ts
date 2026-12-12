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

export interface ProjectStorage {
  readonly kind: 'indexeddb' | 'memory';
  loadAll(): Promise<{ projects: ProjectDoc[]; meta: WorkspaceMeta | null }>;
  putProject(p: ProjectDoc): Promise<void>;
  deleteProject(id: string): Promise<void>;
  putMeta(meta: WorkspaceMeta): Promise<void>;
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

  private db(): Promise<IDBDatabase> {
    this.dbp ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, DB_VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      open.onsuccess = () => resolve(open.result);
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

  async putProject(p: ProjectDoc): Promise<void> {
    const db = await this.db();
    const tx = db.transaction('projects', 'readwrite');
    tx.objectStore('projects').put(p);
    await done(tx);
  }

  async deleteProject(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction('projects', 'readwrite');
    tx.objectStore('projects').delete(id);
    await done(tx);
  }

  async putMeta(meta: WorkspaceMeta): Promise<void> {
    const db = await this.db();
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(meta, 'workspace');
    await done(tx);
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
  async putProject(p: ProjectDoc) {
    if (this.failWrites) throw new Error('write failed (simulated)');
    this.writes++;
    this.projects.set(p.id, structuredClone(p));
  }
  async deleteProject(id: string) {
    if (this.failWrites) throw new Error('write failed (simulated)');
    this.writes++;
    this.projects.delete(id);
  }
  async putMeta(meta: WorkspaceMeta) {
    if (this.failWrites) throw new Error('write failed (simulated)');
    this.meta = { ...meta };
  }
}

export function defaultStorage(): ProjectStorage {
  return typeof indexedDB !== 'undefined' ? new IndexedDbStorage() : new MemoryStorage();
}
