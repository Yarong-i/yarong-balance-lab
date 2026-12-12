/** React bindings: store context, translations, toast. */
import { createContext, useCallback, useContext, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DICTS, fill, type Dict, type DictKey } from './i18n.ts';
import type { Lang, ProjectDoc } from './model/project.ts';
import type { WorkspaceState, WorkspaceStore } from './store/workspaceStore.ts';

interface Ctx {
  store: WorkspaceStore;
  toast: (msg: string, kind?: 'info' | 'err') => void;
}

const WsContext = createContext<Ctx | null>(null);

export function WorkspaceProvider({ store, children }: { store: WorkspaceStore; children: ReactNode }) {
  const [toastState, setToast] = useState<{ msg: string; kind: 'info' | 'err'; id: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback((msg: string, kind: 'info' | 'err' = 'info') => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ msg, kind, id: Date.now() });
    timer.current = setTimeout(() => setToast(null), kind === 'err' ? 5000 : 3200);
  }, []);
  const value = useMemo(() => ({ store, toast }), [store, toast]);
  return (
    <WsContext.Provider value={value}>
      {children}
      {toastState && (
        <div className={`toast ${toastState.kind === 'err' ? 'err' : ''}`} role="status" data-testid="toast" key={toastState.id}>
          {toastState.msg}
        </div>
      )}
    </WsContext.Provider>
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

export function useToast() {
  return useCtx().toast;
}

export function useWorkspace(): WorkspaceState {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

/** The current project (re-renders on every change of it). */
export function useProject(): ProjectDoc {
  const s = useWorkspace();
  const p = s.projects.find((x) => x.id === s.currentId);
  if (!p) throw new Error('no current project');
  return p;
}

export type T = (key: DictKey, vars?: Record<string, string | number>) => string;

export function useT(): { t: T; lang: Lang; d: Dict } {
  const { lang } = useWorkspace();
  const d = DICTS[lang];
  const t = useCallback<T>((key, vars) => fill(d[key], vars), [d]);
  return { t, lang, d };
}
