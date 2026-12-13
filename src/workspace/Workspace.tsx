/** Workspace shell: fixed sidebar, top project path bar, page router, keyboard undo/redo. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useProject, useStore, useT, useToast, useWorkspace, WorkspaceProvider } from './context.tsx';
import { LANGS } from './locale.ts';
import type { DictKey } from './i18n.ts';
import type { PageId } from './model/project.ts';
import type { WorkspaceStore } from './store/workspaceStore.ts';
import { clock } from './format.ts';
import { Icon, type IconName } from './ui/Icon.tsx';
import { Seg } from './ui/controls.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { EconomyPage } from './pages/economy/EconomyPage.tsx';
import { PlayersPage } from './pages/PlayersPage.tsx';
import { SimulationPage } from './pages/SimulationPage.tsx';
import { OptimizerPage } from './pages/optimizer/OptimizerPage.tsx';
import { ComparePage } from './pages/ComparePage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { WORKSPACE_HASH } from './home.ts';

export interface PageDef {
  id: PageId;
  icon: IconName;
  group: 'workspace' | 'analysis';
  render: () => ReactNode;
}

/** Pages available in this build (filled in phase by phase). */
export const PAGE_DEFS: PageDef[] = [
  { id: 'projects', icon: 'folder', group: 'workspace', render: () => <ProjectsPage /> },
  { id: 'economy', icon: 'network', group: 'workspace', render: () => <EconomyPage /> },
  { id: 'players', icon: 'users', group: 'workspace', render: () => <PlayersPage /> },
  { id: 'simulation', icon: 'chart', group: 'analysis', render: () => <SimulationPage /> },
  { id: 'optimizer', icon: 'tune', group: 'analysis', render: () => <OptimizerPage /> },
  { id: 'compare', icon: 'compare', group: 'analysis', render: () => <ComparePage /> },
];

export function Workspace({ store }: { store: WorkspaceStore }) {
  const [ready, setReady] = useState(store.getState().ready);
  useEffect(() => {
    if (!store.getState().ready) void store.init().then(() => setReady(true));
    // Leaving or reloading: hand everything pending to storage now (the write starts synchronously, see
    // WorkspaceStore.flush). pagehide also covers pages that leave without beforeunload (mobile, bfcache).
    const onUnload = () => void store.flush();
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
    };
  }, [store]);
  return (
    <WorkspaceProvider store={store}>
      {ready || store.getState().ready ? <Root /> : <LoadingScreen />}
    </WorkspaceProvider>
  );
}

/** Start screen or workspace. Rendered only once storage has loaded, so the start screen never flips between layouts. */
function Root() {
  const ws = useWorkspace();
  useEffect(() => {
    document.documentElement.lang = ws.lang;
  }, [ws.lang]);
  useEffect(() => {
    // keep the view in the address (no new history entry), so a reload reopens the same view
    const hash = ws.view === 'workspace' ? WORKSPACE_HASH : '';
    if (location.hash !== hash && (hash || location.hash === WORKSPACE_HASH)) history.replaceState(history.state, '', location.pathname + location.search + hash);
  }, [ws.view]);
  return ws.view === 'home' ? <HomePage /> : <Shell />;
}

function Shell() {
  const store = useStore();
  const ws = useWorkspace();
  const { t } = useT();
  const toast = useToast();

  // Global undo / redo; native text editing keeps its own undo inside inputs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      const isUndo = k === 'z' && !e.shiftKey;
      const isRedo = k === 'y' || (k === 'z' && e.shiftKey);
      if (!isUndo && !isRedo) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      const ok = isUndo ? store.undo() : store.redo();
      if (ok) toast(t(isUndo ? 'toast.undone' : 'toast.redone'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store, toast, t]);

  const page = PAGE_DEFS.find((p) => p.id === ws.page) ?? PAGE_DEFS[0]!;
  return (
    <div className="shell" data-testid="workspace">
      <Sidebar active={page.id} />
      <main className="shell-main">
        <TopBar page={page.id} />
        <div className="wrap" key={`${ws.currentId}:${page.id}`}>
          {page.render()}
        </div>
      </main>
    </div>
  );
}

function Sidebar({ active }: { active: PageId }) {
  const store = useStore();
  const ws = useWorkspace();
  const { t } = useT();
  const groups: Array<{ id: PageDef['group']; label: DictKey }> = [
    { id: 'workspace', label: 'nav.workspace' },
    { id: 'analysis', label: 'nav.analysis' },
  ];
  return (
    <aside className="shell-aside">
      <button type="button" className="brand" onClick={() => store.setView('home')} title={t('home.back')} data-testid="go-home">
        <Icon name="logo" size={22} />
        Yarong Balance Lab
      </button>
      <ProjectSwitch />
      <nav className="nav" aria-label={t('nav.label')}>
        {groups.map((g) => (
          <div key={g.id}>
            <p className="cap">{t(g.label)}</p>
            {PAGE_DEFS.filter((p) => p.group === g.id).map((p) => (
              <button
                type="button"
                key={p.id}
                className={`btn ${p.id === active ? 'active' : ''}`}
                aria-current={p.id === active ? 'page' : undefined}
                data-testid={`nav-${p.id}`}
                onClick={() => store.setPage(p.id)}
              >
                <Icon name={p.icon} size={17} />
                {t(`page.${p.id}` as DictKey)}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="side-bottom">
        <div className="row between">
          <span className="cap">{t('language')}</span>
          <Seg
            ariaLabel={t('language')}
            value={ws.lang}
            testId="lang"
            options={LANGS.map((l) => ({ value: l.id, label: l.native }))}
            onChange={(v) => store.setLang(v)}
          />
        </div>
        <p className="field-hint">{t(ws.storageKind === 'indexeddb' ? 'save.storage' : 'save.memory')}</p>
      </div>
    </aside>
  );
}

function ProjectSwitch() {
  const store = useStore();
  const ws = useWorkspace();
  const p = useProject();
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="switch-wrap" ref={ref}>
      <button
        type="button"
        className="project-switch"
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid="project-switch"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="ic">
          <Icon name="box" size={18} />
        </span>
        <span className="grow">
          <strong className="clip">{p.name}</strong>
          <small>{t('projects.card', { f: p.model.facilities.length, p: p.players.length })}</small>
        </span>
        <Icon name={open ? 'up' : 'down'} size={15} />
      </button>
      {open && (
        <div className="menu" role="listbox" aria-label={t('page.projects')}>
          {ws.projects.map((x) => (
            <button
              type="button"
              role="option"
              aria-selected={x.id === p.id}
              key={x.id}
              className={x.id === p.id ? 'active' : ''}
              onClick={() => {
                store.select(x.id);
                setOpen(false);
              }}
            >
              <span className="clip">{x.name}</span>
              {x.id === p.id && <Icon name="check" size={14} />}
            </button>
          ))}
          <button
            type="button"
            className="menu-foot"
            onClick={() => {
              store.setPage('projects');
              setOpen(false);
            }}
          >
            <Icon name="folder" size={14} />
            {t('page.projects')}
          </button>
        </div>
      )}
    </div>
  );
}

function TopBar({ page }: { page: PageId }) {
  const store = useStore();
  const ws = useWorkspace();
  const p = useProject();
  const { t, lang } = useT();
  const { status, lastSavedAt, error } = ws.save;
  const saveText =
    status === 'saving'
      ? t('save.saving')
      : status === 'error'
        ? t('save.error')
        : lastSavedAt
          ? t('save.saved', { time: clock(lastSavedAt, lang) })
          : t('save.idle');
  return (
    <header className="bar">
      <div className="crumbs">
        <Icon name="folder" size={16} />
        <span className="clip">{p.name}</span>
        <span aria-hidden="true">/</span>
        <span>{t(`page.${page}` as DictKey)}</span>
      </div>
      <div className="row">
        <button type="button" className="btn icon" title={t('undo')} aria-label={t('undo')} disabled={!store.canUndo()} onClick={() => store.undo()} data-testid="undo">
          <Icon name="reset" size={16} />
        </button>
        <button type="button" className="btn icon" title={t('redo')} aria-label={t('redo')} disabled={!store.canRedo()} onClick={() => store.redo()} data-testid="redo">
          <Icon name="redo" size={16} />
        </button>
        <span className={`save-state ${status}`} data-testid="save-state" title={error ?? undefined} role="status">
          <span className="dot" />
          {saveText}
        </span>
        {status === 'error' && (
          <button type="button" className="btn small" onClick={() => void store.retrySave()} data-testid="save-retry">
            {t('save.retry')}
          </button>
        )}
      </div>
    </header>
  );
}

function LoadingScreen() {
  const { t } = useT();
  return (
    <div className="loading-screen" role="status">
      {t('brand')} · {t('loading')}
    </div>
  );
}
