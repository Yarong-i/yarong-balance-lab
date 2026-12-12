/** React bindings: store context, translations, toast. */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DICTS, fill, type Dict, type DictKey } from './i18n.ts';
import type { Lang, ProjectDoc } from './model/project.ts';
import type { WorkspaceState, WorkspaceStore } from './store/workspaceStore.ts';
import { OptimizerRunner, type RunnerState } from './store/optimizerRunner.ts';
import { localizeDoc } from './model/builtinNames.ts';
import { setFormatLang } from './format.ts';

interface Ctx {
  store: WorkspaceStore;
  runner: OptimizerRunner;
  toast: (msg: string, kind?: 'info' | 'err', action?: ToastAction) => void;
}

/** A button inside the toast, e.g. "Undo" right after a deletion. */
export interface ToastAction {
  label: string;
  run: () => void;
  testId?: string;
  /** Re-checked on every store change; when false the button is disabled (e.g. other edits followed the deletion). */
  available?: () => boolean;
}

type ToastState = { msg: string; kind: 'info' | 'err'; id: number; action?: ToastAction };

const WsContext = createContext<Ctx | null>(null);

export function WorkspaceProvider({ store, children }: { store: WorkspaceStore; children: ReactNode }) {
  const [toastState, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback((msg: string, kind: 'info' | 'err' = 'info', action?: ToastAction) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ msg, kind, id: Date.now(), action });
    timer.current = setTimeout(() => setToast(null), action ? 7000 : kind === 'err' ? 5000 : 3200);
  }, []);
  const runner = useMemo(() => new OptimizerRunner(store), [store]);
  useEffect(() => () => runner.dispose(), [runner]);
  const value = useMemo(() => ({ store, runner, toast }), [store, runner, toast]);
  return (
    <WsContext.Provider value={value}>
      {children}
      {toastState && <ToastView key={toastState.id} toast={toastState} onDone={() => setToast(null)} />}
    </WsContext.Provider>
  );
}

/** The toast; re-renders on store changes so an action can turn unavailable while it is shown. */
function ToastView({ toast: ts, onDone }: { toast: ToastState; onDone: () => void }) {
  useWorkspace();
  const { t } = useT();
  const reasonId = useId();
  const a = ts.action;
  const ok = !a?.available || a.available();
  return (
    <div className={`toast ${ts.kind === 'err' ? 'err' : ''}`} role="status" data-testid="toast">
      <span className="toast-text">
        {ts.msg}
        {/* visible text (not only a tooltip), so touch and keyboard users see why the button is inactive */}
        {a && !ok && (
          <small className="toast-reason" id={reasonId} data-testid="toast-reason">
            {t('toast.undoUnavailable')}
          </small>
        )}
      </span>
      {a && (
        <button
          type="button"
          className="toast-action"
          data-testid={a.testId ?? 'toast-action'}
          aria-disabled={!ok}
          aria-describedby={ok ? undefined : reasonId}
          onClick={() => {
            if (!ok) return;
            a.run();
            onDone();
          }}
        >
          {a.label}
        </button>
      )}
    </div>
  );
}

function useCtx(): Ctx {
  const c = useContext(WsContext);
  if (!c) throw new Error('WorkspaceProvider missing');
  return c;
}

export function useStore(): WorkspaceStore {
  return useCtx().store;
}

export function useRunner(): { runner: OptimizerRunner; state: RunnerState } {
  const { runner } = useCtx();
  const state = useSyncExternalStore(runner.subscribe, runner.getState, runner.getState);
  return { runner, state };
}

export function useToast() {
  return useCtx().toast;
}

/** Workspace state with built-in sample names shown in the current language (stored data is untouched). */
export function useWorkspace(): WorkspaceState {
  const store = useStore();
  const s = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return localizeState(s);
}

const stateCache = new WeakMap<WorkspaceState, WorkspaceState>();
function localizeState(s: WorkspaceState): WorkspaceState {
  let out = stateCache.get(s);
  if (!out) {
    const projects = s.projects.map((p) => localizeDoc(p, s.lang));
    out = projects.every((p, i) => p === s.projects[i]) ? s : { ...s, projects };
    stateCache.set(s, out);
  }
  return out;
}

/** The dictionary for a language, with the project's own currency unit when it has one. */
const dictCache = new Map<string, Dict>();
function dictFor(lang: Lang, unit: string): Dict {
  const k = `${lang}|${unit}`;
  let d = dictCache.get(k);
  if (!d) {
    const base = DICTS[lang];
    d = unit ? { ...base, unitC: unit, unitCps: `${unit}/${base.sec}` } : base;
    dictCache.set(k, d);
  }
  return d;
}

/** The current project (re-renders on every change of it). */
export function useProject(): ProjectDoc {
  const s = useWorkspace();
  const p = s.projects.find((x) => x.id === s.currentId);
  if (!p) throw new Error('no current project');
  return p;
}

export type T = (key: DictKey, vars?: Record<string, string | number>) => string;

/**
 * Translations for the current language. `{unit}` / `{unitPs}` in any string are the project's currency unit
 * (and per second). Numbers are formatted for the language (see format.ts).
 */
export function useT(): { t: T; lang: Lang; d: Dict } {
  const store = useStore();
  const s = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const lang = s.lang;
  const unit = (s.projects.find((p) => p.id === s.currentId)?.currencyUnit ?? '').trim();
  const d = dictFor(lang, unit);
  setFormatLang(lang);
  const t = useCallback<T>((key, vars) => fill(d[key], { unit: d.unitC, unitPs: d.unitCps, ...vars }), [d]);
  return { t, lang, d };
}
