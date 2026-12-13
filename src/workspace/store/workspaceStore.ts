/**
 * Workspace store: projects, the current project, per-project undo history and
 * auto-save. Framework-free (React subscribes through useSyncExternalStore).
 *
 * Each project keeps its own document, history, run result and UI state, so
 * switching projects never mixes data.
 */
import { canRedo, canUndo, commit, createHistory, redo, undo, type History } from '../model/history.ts';
import {
  contentOf,
  createProject,
  defaultUi,
  duplicateProject,
  newId,
  type Lang,
  type PageId,
  type ProjectContent,
  type ProjectDoc,
  type ProjectOrigin,
  type StoredRun,
  type TemplateId,
  type UiState,
} from '../model/project.ts';
import { WORKSPACE_SCHEMA_VERSION, type LangSource, type ProjectStorage } from './storage.ts';
import { FALLBACK_LANG } from '../locale.ts';
import { deriveBuiltinNames, projectNameKey } from '../model/builtinNames.ts';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface WorkspaceState {
  ready: boolean;
  loadError: string | null;
  lang: Lang;
  /** Where `lang` came from: chosen by the user, or detected from the browser. */
  langSource: LangSource;
  projects: ProjectDoc[];
  currentId: string | null;
  page: PageId;
  save: { status: SaveStatus; lastSavedAt: number | null; error: string | null };
  storageKind: ProjectStorage['kind'];
  /** Bumped on every history change so undo/redo buttons re-render. */
  historyTick: number;
  /** Start screen or workspace (not stored: every visit begins where the app was built to start). */
  view: WorkspaceView;
}

export type WorkspaceView = 'home' | 'workspace';

export const SAVE_DEBOUNCE_MS = 300;

export class WorkspaceStore {
  private state: WorkspaceState;
  private listeners = new Set<() => void>();
  private histories = new Map<string, History<ProjectContent>>();
  private dirty = new Set<string>();
  private deleted = new Set<string>();
  private metaDirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  readonly storage: ProjectStorage;
  private readonly now: () => number;

  /** `lang`: the language detected from the browser, used unless the user has chosen one before. */
  constructor(storage: ProjectStorage, opts: { lang?: Lang; now?: () => number; view?: WorkspaceView } = {}) {
    this.storage = storage;
    this.now = opts.now ?? (() => Date.now());
    this.state = {
      ready: false,
      loadError: null,
      lang: opts.lang ?? FALLBACK_LANG,
      langSource: 'auto',
      projects: [],
      currentId: null,
      page: 'economy',
      save: { status: 'idle', lastSavedAt: null, error: null },
      storageKind: storage.kind,
      historyTick: 0,
      view: opts.view ?? 'workspace',
    };
  }

  // --- subscription --------------------------------------------------------
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): WorkspaceState => this.state;
  private set(patch: Partial<WorkspaceState>): void {
    // A change to anything that is stored shows "saving" in the same update, so no reader ever sees new
    // data next to a "saved" that belongs to older data (every such change also schedules a write).
    const stored = 'projects' in patch || 'currentId' in patch || 'lang' in patch || 'langSource' in patch || 'page' in patch;
    if (stored && this.state.ready && !patch.save && this.state.save.status !== 'saving') {
      patch = { ...patch, save: { ...this.state.save, status: 'saving', error: null } };
    }
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  get current(): ProjectDoc | null {
    return this.state.projects.find((p) => p.id === this.state.currentId) ?? null;
  }

  // --- lifecycle -------------------------------------------------------------
  /** Loads stored projects; on first run creates the scrap-factory sample and selects it. */
  async init(): Promise<void> {
    try {
      const { projects, meta } = await this.storage.loadAll();
      // A language the user chose wins; an auto-detected one is detected again (the browser may have changed);
      // a stored language without a source predates P2.3 and is kept as the user's setting.
      const keepStored = !!meta?.lang && meta.langSource !== 'auto';
      const lang = keepStored ? meta!.lang : this.state.lang;
      const langSource: LangSource = keepStored ? 'user' : 'auto';
      let list = projects
        .filter((p) => p && typeof p.id === 'string')
        // projects saved before P2.3 get built-in name markers (names themselves are left exactly as stored)
        .map((p): ProjectDoc => ({
          ...p,
          ui: { ...defaultUi(), ...p.ui },
          builtinNames: p.builtinNames ?? deriveBuiltinNames(p.model, p.players),
          nameKey: p.nameKey === undefined ? projectNameKey(p.name, p.template) : p.nameKey,
        }))
        .sort((a, b) => a.createdAt - b.createdAt);
      let currentId = meta?.currentId && list.some((p) => p.id === meta.currentId) ? meta.currentId : (list[0]?.id ?? null);
      if (list.length === 0) {
        const p: ProjectDoc = { ...createProject('scrap', lang, undefined, this.now()), origin: 'auto-sample' };
        list = [p];
        currentId = p.id;
        this.dirty.add(p.id);
        this.metaDirty = true;
      }
      const cur = list.find((p) => p.id === currentId)!;
      this.set({ ready: true, lang, langSource, projects: list, currentId, page: cur.ui.page ?? meta?.page ?? 'economy' });
      if (this.dirty.size || this.metaDirty) this.schedule();
    } catch (e) {
      // Storage unusable: keep working in memory with the sample, and say so.
      const p: ProjectDoc = { ...createProject('scrap', this.state.lang, undefined, this.now()), origin: 'auto-sample' };
      this.set({
        ready: true,
        loadError: e instanceof Error ? e.message : String(e),
        projects: [p],
        currentId: p.id,
        save: { status: 'error', lastSavedAt: null, error: e instanceof Error ? e.message : String(e) },
      });
    }
  }

  // --- persistence -------------------------------------------------------------
  //
  // Save pipeline (P5.3.1). A change marks what it touched (`dirty`, `deleted`, `metaDirty`), shows
  // "Saving…" at once and starts a short debounce. `flush` takes a snapshot of everything marked and hands
  // it to `storage.write` as one atomic batch in the same task (so a flush from `beforeunload` reaches
  // IndexedDB before the page can unload). Writes are numbered; storage applies them in that order, so an
  // older write never lands after a newer one. "Saved" is shown only when the newest write has completed
  // and nothing changed since — the indicator always speaks for the latest data. A failed write puts its
  // part back as pending and shows the error until the user retries or changes something (no automatic retry).

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, SAVE_DEBOUNCE_MS);
    if (this.state.save.status !== 'saving') this.set({ save: { ...this.state.save, status: 'saving', error: null } });
  }

  private hasPending(): boolean {
    return this.dirty.size > 0 || this.deleted.size > 0 || this.metaDirty;
  }

  /** Number of the last write handed to storage, and writes still in flight. */
  private writeSeq = 0;
  private inFlight = new Set<Promise<void>>();
  /** A write failed and its data has not been written since. */
  private failed = false;

  /**
   * Writes everything pending now. Resolves when every write started so far, this one included, has
   * finished (on failure too: status = error, data kept as pending).
   */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.hasPending()) this.startWrite();
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  private startWrite(): void {
    const ids = [...this.dirty];
    const deletes = [...this.deleted];
    const withMeta = this.metaDirty;
    this.dirty.clear();
    this.deleted.clear();
    this.metaDirty = false;
    const projects = ids.map((id) => this.state.projects.find((x) => x.id === id)).filter((p): p is ProjectDoc => !!p);
    const meta = withMeta
      ? { schemaVersion: WORKSPACE_SCHEMA_VERSION, currentId: this.state.currentId, lang: this.state.lang, langSource: this.state.langSource, page: this.state.page }
      : null;
    const seq = ++this.writeSeq;
    this.failed = false;
    let written: Promise<void>;
    try {
      written = this.storage.write({ deletes, projects, meta }); // storage copies the batch now
    } catch (e) {
      written = Promise.reject(e);
    }
    const tracked: Promise<void> = written.then(
      () => {
        this.inFlight.delete(tracked);
        // an older write finishing says nothing about newer data; neither does one followed by changes
        if (seq !== this.writeSeq || this.failed || this.hasPending() || this.timer) return;
        this.set({ save: { status: 'saved', lastSavedAt: this.now(), error: null } });
      },
      (e: unknown) => {
        this.inFlight.delete(tracked);
        // keep the data pending; the next change or "Retry" writes the current state again
        ids.forEach((id) => {
          if (this.hasProject(id)) this.dirty.add(id);
        });
        deletes.forEach((id) => {
          if (!this.hasProject(id)) this.deleted.add(id);
        });
        if (withMeta) this.metaDirty = true;
        this.failed = true;
        this.set({ save: { ...this.state.save, status: 'error', error: e instanceof Error ? e.message : String(e) } });
      },
    );
    this.inFlight.add(tracked);
    if (this.state.save.status !== 'saving') this.set({ save: { ...this.state.save, status: 'saving', error: null } });
  }

  retrySave(): Promise<void> {
    return this.flush();
  }

  private touchMeta(): void {
    this.metaDirty = true;
    this.schedule();
  }

  private replaceProject(p: ProjectDoc): void {
    this.set({ projects: this.state.projects.map((x) => (x.id === p.id ? p : x)) });
    this.dirty.add(p.id);
    this.schedule();
  }

  // --- workspace actions ---------------------------------------------------------
  /** The user's explicit choice: stored and preferred over the browser language from now on. Projects and runs are untouched. */
  setLang(lang: Lang): void {
    this.set({ lang, langSource: 'user' });
    this.touchMeta();
  }

  setView(view: WorkspaceView): void {
    if (view !== this.state.view) this.set({ view });
  }

  /** Opens a project in the workspace (from the start screen). */
  open(id: string, page?: PageId): void {
    if (!this.hasProject(id)) return;
    if (id !== this.state.currentId) this.select(id);
    if (page && page !== this.state.page) this.setPage(page);
    this.setView('workspace');
  }

  setPage(page: PageId): void {
    const cur = this.current;
    this.set({ page });
    if (cur) this.replaceProject({ ...cur, ui: { ...cur.ui, page } });
    this.touchMeta();
  }

  select(id: string): void {
    const p = this.state.projects.find((x) => x.id === id);
    if (!p) return;
    // Switching projects keeps the page the user is on (each project still restores its own selection etc.).
    this.set({ currentId: id });
    if (p.ui.page !== this.state.page) this.replaceProject({ ...p, ui: { ...p.ui, page: this.state.page } });
    this.touchMeta();
  }

  create(template: TemplateId, name: string): ProjectDoc {
    const p: ProjectDoc = { ...createProject(template, this.state.lang, name, this.now()), origin: 'created' };
    p.ui.page = this.state.page;
    this.set({ projects: [...this.state.projects, p], currentId: p.id });
    this.dirty.add(p.id);
    this.touchMeta();
    return p;
  }

  /** Adds a finished, new project (e.g. made from the quick trial) and selects it. Never replaces an existing one. */
  addProject(doc: ProjectDoc): ProjectDoc {
    const p: ProjectDoc = { ...doc, id: this.state.projects.some((x) => x.id === doc.id) ? newId('p') : doc.id, origin: doc.origin ?? 'created' };
    p.ui = { ...p.ui, page: this.state.page };
    this.set({ projects: [...this.state.projects, p], currentId: p.id });
    this.dirty.add(p.id);
    this.touchMeta();
    return p;
  }

  duplicate(id: string, name: string): ProjectDoc | null {
    const src = this.state.projects.find((x) => x.id === id);
    if (!src) return null;
    const p: ProjectDoc = { ...duplicateProject(src, name, this.now()), origin: 'duplicated' };
    p.ui = { ...p.ui, page: this.state.page };
    this.set({ projects: [...this.state.projects, p], currentId: p.id });
    this.dirty.add(p.id);
    this.touchMeta();
    return p;
  }

  rename(id: string, name: string): void {
    const p = this.state.projects.find((x) => x.id === id);
    const trimmed = name.trim();
    if (!p || !trimmed) return;
    // a name the user typed is kept as typed in every language
    this.replaceProject({ ...p, name: trimmed, nameKey: null, model: { ...p.model, name: trimmed }, updatedAt: this.now() });
  }

  /** Deletes a project. If it was the last one, a fresh sample takes its place. */
  remove(id: string): void {
    if (!this.state.projects.some((x) => x.id === id)) return;
    let projects = this.state.projects.filter((x) => x.id !== id);
    this.histories.delete(id);
    this.dirty.delete(id);
    this.deleted.add(id);
    if (projects.length === 0) {
      const p: ProjectDoc = { ...createProject('scrap', this.state.lang, undefined, this.now()), origin: 'auto-sample' };
      projects = [p];
      this.dirty.add(p.id);
    }
    const currentId = this.state.currentId === id ? projects[projects.length - 1]!.id : this.state.currentId;
    this.set({ projects, currentId });
    this.touchMeta();
  }

  /** Adds an imported project. `overwrite` replaces the project with the same id (caller confirmed). */
  importProject(p: ProjectDoc, mode: 'new' | 'overwrite', origin: ProjectOrigin = 'imported'): ProjectDoc {
    let doc: ProjectDoc = { ...p, origin };
    if (mode === 'new' && this.state.projects.some((x) => x.id === p.id)) doc = { ...duplicateProject(p, p.name, this.now()), run: p.run, ui: p.ui, origin };
    const exists = this.state.projects.some((x) => x.id === doc.id);
    const projects = exists ? this.state.projects.map((x) => (x.id === doc.id ? doc : x)) : [...this.state.projects, doc];
    this.histories.delete(doc.id);
    doc = { ...doc, ui: { ...doc.ui, page: this.state.page } };
    const list = projects.map((x) => (x.id === doc.id ? doc : x));
    this.set({ projects: list, currentId: doc.id });
    this.dirty.add(doc.id);
    this.touchMeta();
    return doc;
  }

  hasProject(id: string): boolean {
    return this.state.projects.some((x) => x.id === id);
  }

  // --- current project editing ------------------------------------------------------
  private history(p: ProjectDoc): History<ProjectContent> {
    let h = this.histories.get(p.id);
    if (!h) {
      h = createHistory(contentOf(p));
      this.histories.set(p.id, h);
    }
    return h;
  }

  /** Applies an undoable edit to the current project. Same `mergeKey` in a row = one undo step. */
  edit(fn: (c: ProjectContent) => ProjectContent, mergeKey: string | null = null): void {
    const p = this.current;
    if (!p) return;
    const h = this.history(p);
    const next = fn(h.present);
    if (next === h.present) return;
    const nh = commit(h, next, mergeKey);
    this.histories.set(p.id, nh);
    this.replaceProject({ ...p, ...nh.present, updatedAt: this.now() });
    this.set({ historyTick: this.state.historyTick + 1 });
  }

  /** Ends merging so the next edit starts a new undo step (e.g. input blur). */
  sealHistory(): void {
    const p = this.current;
    if (!p) return;
    const h = this.histories.get(p.id);
    if (h && h.mergeKey !== null) this.histories.set(p.id, { ...h, mergeKey: null });
  }

  undo(): boolean {
    return this.step(undo);
  }
  redo(): boolean {
    return this.step(redo);
  }
  private step(f: (h: History<ProjectContent>) => History<ProjectContent>): boolean {
    const p = this.current;
    if (!p) return false;
    const h = this.history(p);
    const nh = f(h);
    if (nh === h) return false;
    this.histories.set(p.id, nh);
    this.replaceProject({ ...p, ...nh.present, updatedAt: this.now() });
    this.set({ historyTick: this.state.historyTick + 1 });
    return true;
  }
  canUndo(): boolean {
    const p = this.current;
    return p ? canUndo(this.history(p)) : false;
  }
  canRedo(): boolean {
    const p = this.current;
    return p ? canRedo(this.history(p)) : false;
  }

  /** UI state of the current project (persisted, not undoable, does not change "last modified"). */
  setUi(patch: Partial<UiState>): void {
    const p = this.current;
    if (!p) return;
    this.replaceProject({ ...p, ui: { ...p.ui, ...patch } });
  }

  /** Stores a finished optimization run on a project (by id: the user may have switched projects). */
  setRun(projectId: string, run: StoredRun | null): void {
    const p = this.state.projects.find((x) => x.id === projectId);
    if (!p) return;
    this.replaceProject({ ...p, run, ui: { ...p.ui, compareKey: null } });
  }
}
