/**
 * Start screen. First visit (no project of the user's own yet): quick trial, new project, import.
 * Returning: recent projects first, then the same actions. Every number comes from the engine or the optimizer.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useStore, useT, useToast, useWorkspace } from '../context.tsx';
import { DICTS } from '../i18n.ts';
import { LANGS } from '../locale.ts';
import { importJson, type ImportResult } from '../model/io.ts';
import { canonical, type ProjectDoc } from '../model/project.ts';
import { playerSimInput } from '../model/problem.ts';
import { dateTime, money, num, secs } from '../format.ts';
import { useSimBatch } from '../useSim.ts';
import { hasOwnProjects, HOME_RECENT_MAX, recentProjects } from '../home.ts';
import { runTrial, trialProject, trialStart, TRIAL_DEFAULT_GOAL, TRIAL_GOALS, type TrialResult } from '../trial.ts';
import { Icon } from '../ui/Icon.tsx';
import { Seg } from '../ui/controls.tsx';
import { ImportDialog, NewProjectDialog } from './ProjectsPage.tsx';

type DialogState = { kind: 'new' } | { kind: 'import'; result: ImportResult; fileName: string } | { kind: 'trial' } | null;

export function HomePage() {
  const store = useStore();
  const ws = useWorkspace();
  const { t, lang } = useT();
  const [dlg, setDlg] = useState<DialogState>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const own = hasOwnProjects(ws.projects);
  const start = useMemo(() => trialStart(lang), [lang]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    setDlg({ kind: 'import', result: importJson(text, lang), fileName: f.name });
    if (fileRef.current) fileRef.current.value = '';
  };
  const openWorkspace = (p: ProjectDoc) => store.open(p.id);

  const hero = (
    <section className={`home-hero ${own ? 'compact' : ''}`} data-testid="home-hero">
      <TrialArt goal={TRIAL_DEFAULT_GOAL} />
      <div className="home-hero-body">
        <div className="home-tag">
          <Icon name="play" size={18} />
          {t('home.trial.tag')}
        </div>
        {own ? (
          <h2>{t('home.trial.titleB', { goal: TRIAL_DEFAULT_GOAL })}</h2>
        ) : (
          <h2>
            {t('home.trial.titleA', { now: secs(start.firstRebirth, lang) })}
            <br />
            {t('home.trial.titleA2', { goal: TRIAL_DEFAULT_GOAL })}
          </h2>
        )}
        <p>{t('home.trial.desc')}</p>
        <button type="button" className="home-btn primary" onClick={() => setDlg({ kind: 'trial' })} data-testid="trial-open">
          {t('home.trial.go')}
          <Icon name="arrow" size={20} />
        </button>
      </div>
    </section>
  );

  return (
    <div className="home" data-testid="home" data-variant={own ? 'returning' : 'first'}>
      <header className="home-head">
        <div className="home-brand">
          <BrandCube />
          Yarong Balance Lab
        </div>
        <Seg ariaLabel={t('language')} value={ws.lang} testId="lang" options={LANGS.map((l) => ({ value: l.id, label: l.native }))} onChange={(v) => store.setLang(v)} />
      </header>
      <main className="home-main">
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="import-file"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        {own ? (
          <>
            <div className="home-row">
              <h1>{t('home.mine')}</h1>
              <div className="home-row gap">
                <button type="button" className="home-btn" onClick={() => fileRef.current?.click()} data-testid="import-btn">
                  <Icon name="tray" size={20} />
                  {t('home.import.short')}
                </button>
                <button type="button" className="home-btn primary" onClick={() => setDlg({ kind: 'new' })} data-testid="new-project">
                  <Icon name="plus" size={20} />
                  {t('projects.new')}
                </button>
              </div>
            </div>
            <RecentList projects={ws.projects} onOpen={openWorkspace} />
            {hero}
          </>
        ) : (
          <>
            <h1>{t('home.title')}</h1>
            <p className="home-lead">{t('home.lead')}</p>
            {hero}
            <div className="home-grid">
              <button type="button" className="home-tile" onClick={() => setDlg({ kind: 'new' })} data-testid="new-project">
                <span className="home-ico">
                  <Icon name="plus" size={21} />
                </span>
                <span>
                  {t('home.new.title')}
                  <small>{t('home.new.desc')}</small>
                </span>
                <span className="home-end">
                  <Icon name="arrow" size={21} />
                </span>
              </button>
              <button type="button" className="home-tile" onClick={() => fileRef.current?.click()} data-testid="import-btn">
                <span className="home-ico">
                  <Icon name="tray" size={21} />
                </span>
                <span>
                  {t('home.import.title')}
                  <small>{t('home.import.desc')}</small>
                </span>
                <span className="home-end">
                  <Icon name="arrow" size={21} />
                </span>
              </button>
            </div>
          </>
        )}
        <footer className="home-foot">
          <Icon name="save" size={16} />
          {t('home.foot')}
        </footer>
      </main>

      {dlg?.kind === 'new' && <NewProjectDialog onClose={() => setDlg(null)} onCreated={openWorkspace} />}
      {dlg?.kind === 'import' && <ImportDialog result={dlg.result} fileName={dlg.fileName} onClose={() => setDlg(null)} onImported={openWorkspace} />}
      {dlg?.kind === 'trial' && <TrialDialog onClose={() => setDlg(null)} />}
    </div>
  );
}

/** Recent projects with their real first-rebirth time and rebirth steps (engine, in a worker). */
function RecentList({ projects, onOpen }: { projects: ProjectDoc[]; onOpen: (p: ProjectDoc) => void }) {
  const store = useStore();
  const { t, lang } = useT();
  const recent = useMemo(() => recentProjects(projects), [projects]);
  const shown = recent.slice(0, HOME_RECENT_MAX);
  const simKey = useMemo(() => canonical(shown.map((p) => [p.id, p.model, p.players[0]])), [shown]);
  const sims = useSimBatch(simKey, () => shown.filter((p) => p.players[0]).map((p) => ({ key: p.id, ...playerSimInput(p.model, p.players[0]!, 'summary') })));

  return (
    <section className="home-panel" data-testid="home-recent">
      <div className="home-row">
        <h2>{t('home.recent')}</h2>
        <small>{t('home.count', { n: projects.length })}</small>
      </div>
      {shown.map((p) => {
        const r = sims.batch?.results[p.id];
        const ends = r ? r.summary.rebirths.map((x) => x.endTime) : null;
        const first = ends?.[0] ?? null;
        return (
          <div className="home-item" key={p.id} data-testid="home-project">
            <div className="home-ico">
              <Icon name={p.template === 'blank' ? 'folder' : 'box'} size={21} />
            </div>
            <div className="home-item-name">
              <strong className="clip" data-testid="home-project-name">
                {p.name}
              </strong>
              <small>
                {t('projects.card', { f: p.model.facilities.length, p: p.players.length })} · {t('projects.modified', { time: dateTime(p.updatedAt, lang) })}
              </small>
            </div>
            <MiniSteps ends={ends} />
            <div className="home-item-metric">
              <small>{t('projects.firstRebirth')}</small>
              <strong data-testid="home-project-first">{r ? (first !== null ? secs(first, lang) : t('home.noRebirth')) : '—'}</strong>
            </div>
            <button type="button" className="home-btn" onClick={() => onOpen(p)} data-testid="home-open" aria-label={t('home.openNamed', { name: p.name })}>
              {t('home.open')}
              <Icon name="arrow" size={20} />
            </button>
          </div>
        );
      })}
      {recent.length > HOME_RECENT_MAX && (
        <button type="button" className="home-link" onClick={() => store.open(store.getState().currentId ?? recent[0]!.id, 'projects')} data-testid="home-all">
          {t('home.all', { n: projects.length })}
          <Icon name="arrow" size={16} />
        </button>
      )}
    </section>
  );
}

/** Rebirths reached over time: one step per rebirth at its real end time. */
function MiniSteps({ ends }: { ends: number[] | null }) {
  const { t } = useT();
  if (!ends || ends.length === 0) return <div className="home-mini" aria-hidden="true" />;
  const W = 180;
  const H = 50;
  const total = ends[ends.length - 1]!;
  const x = (s: number) => 2 + (total > 0 ? (s / total) * (W - 4) : W - 4);
  const y = (k: number) => H - 3 - ((H - 6) * k) / ends.length;
  let d = `M2 ${y(0)}`;
  ends.forEach((e, i) => {
    d += `H${x(e).toFixed(1)}V${y(i + 1).toFixed(1)}`;
  });
  return (
    <svg className="home-mini" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t('home.chart', { n: ends.length })} data-testid="home-mini">
      <path d={d} fill="none" stroke="var(--home-accent)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

type TrialStep = { step: 1 } | { step: 2; result: TrialResult };

/** The two-step quick trial. Nothing is stored unless the user starts a project from the result. */
function TrialDialog({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const { t, lang } = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [goal, setGoal] = useState<number>(TRIAL_DEFAULT_GOAL);
  const [state, setState] = useState<TrialStep>({ step: 1 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const start = useMemo(() => trialStart(lang), [lang]);
  const unit = DICTS[lang].unitC;
  const sec = DICTS[lang].sec;

  useEffect(() => {
    alive.current = true;
    const d = ref.current;
    if (d && !d.open) d.showModal?.();
    return () => {
      alive.current = false;
    };
  }, []);

  const run = () => {
    setBusy(true);
    setError(null);
    // let the button show "calculating" before the synchronous run
    setTimeout(() => {
      if (!alive.current) return;
      try {
        const result = runTrial(goal, lang);
        setState({ step: 2, result });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    }, 20);
  };

  const startProject = (r: TrialResult) => {
    const p = store.addProject(trialProject(r, lang, t('trial.projectName', { goal: r.goal })));
    toast(t('projects.createdToast', { name: p.name }));
    onClose();
    store.open(p.id, 'simulation');
  };

  const step = state.step;
  return (
    <dialog
      ref={ref}
      className="home-dlg"
      aria-labelledby={titleId}
      data-testid="dlg-trial"
      data-step={step}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="home-row">
        <span className="home-tag">{t('trial.tag', { step })}</span>
        <button type="button" className="home-btn" onClick={onClose} data-testid="trial-close">
          {t('close')}
        </button>
      </div>
      {state.step === 1 ? (
        <>
          <h2 id={titleId}>{t('trial.q')}</h2>
          <p>{t('trial.now', { price: money(start.price, unit), time: secs(start.firstRebirth, lang) })}</p>
          <label className="home-row line">
            {t('trial.goal')}
            <span className="home-row gap-s">
              <select value={goal} onChange={(e) => setGoal(Number(e.target.value))} data-testid="trial-goal" disabled={busy}>
                {TRIAL_GOALS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
              {sec}
            </span>
          </label>
          <div className="home-row line">
            {t('trial.tol')}
            <b>{t('trial.tolValue', { tol: 0.5 })}</b>
          </div>
          <div className="home-row line">
            {t('trial.range')}
            <b>{t('trial.rangeValue', { min: money(start.min, unit), max: money(start.max, unit), step: money(start.step, unit) })}</b>
          </div>
          {error && (
            <p className="home-err" role="alert">
              {t('trial.error', { msg: error })}
            </p>
          )}
          <button type="button" className="home-btn primary wide" onClick={run} disabled={busy} data-testid="trial-run">
            {busy ? t('trial.running') : t('trial.run')}
            {!busy && <Icon name="arrow" size={20} />}
          </button>
        </>
      ) : (
        <TrialOutcome r={state.result} titleId={titleId} onAgain={() => setState({ step: 1 })} onStart={() => startProject(state.result)} />
      )}
    </dialog>
  );
}

function TrialOutcome({ r, titleId, onAgain, onStart }: { r: TrialResult; titleId: string; onAgain: () => void; onStart: () => void }) {
  const { t, lang } = useT();
  const unit = DICTS[lang].unitC;
  const lo = num(r.goal - r.tolerance, 2);
  const hi = num(r.goal + r.tolerance, 2);
  const head = !r.met ? t('trial.missed') : r.alreadyMet ? t('trial.already') : t('trial.met');
  const why = !r.met
    ? t('trial.whyMissed', { total: r.totalCombinations, goal: r.goal, tol: r.tolerance })
    : r.alreadyMet
      ? t('trial.whyAlready', { total: r.totalCombinations, n: r.satisfying, goal: r.goal, tol: r.tolerance, price: money(r.originalPrice, unit) })
      : t('trial.why', { total: r.totalCombinations, n: r.satisfying, goal: r.goal, tol: r.tolerance });
  return (
    <>
      <h2 id={titleId} className={r.met ? 'mint' : 'warn'} data-testid="trial-head">
        {head}
      </h2>
      <p data-testid="trial-why">{why}</p>
      <div className="home-row line">
        {t('trial.row.price')}
        <b data-testid="trial-price">
          {money(r.originalPrice, unit)} → {money(r.recommendedPrice, unit)}
        </b>
      </div>
      <div className="home-row line">
        {t('trial.row.time')}
        <b data-testid="trial-time">
          {secs(r.before, lang)} → {secs(r.after, lang)}
        </b>
      </div>
      <div className="home-row line">
        {t('trial.row.range')}
        <b className={r.met ? 'mint' : 'warn'} data-testid="trial-range">
          {r.met ? t('trial.rangeOk', { lo, hi }) : t('trial.rangeNo', { lo, hi })}
        </b>
      </div>
      <div className="home-actions">
        <button type="button" className="home-btn" onClick={onAgain} data-testid="trial-again">
          {t('trial.again')}
        </button>
        <button type="button" className="home-btn primary" onClick={onStart} data-testid="trial-start">
          {t('trial.start')}
          <Icon name="arrow" size={20} />
        </button>
      </div>
    </>
  );
}

/** The brand mark of the approved start-screen design. */
function BrandCube() {
  return (
    <svg viewBox="0 0 36 36" fill="none" stroke="#bba5ff" strokeWidth="2.3" strokeLinejoin="round" aria-hidden="true" className="home-cube">
      <path d="M18 2 33 10 18 18 3 10Z" fill="#574888" />
      <path d="M3 10V26L18 34 33 26V10M18 18V34M10.5 6 25.5 14V22" />
    </svg>
  );
}

/** Decorative isometric bars climbing to the goal (illustration only: no data). */
function TrialArt({ goal }: { goal: number }) {
  const { t } = useT();
  const pid = useId().replace(/:/g, '');
  const cube = (x: number, y: number, h: number, c: string) => (
    <g key={x} transform={`translate(${x} ${y})`} stroke="#dfd5ff55">
      <path fill={c} d={`M-39 0L0 20 39 0V-${h}L0 -${h + 20} -39 -${h}Z`} />
      <path fill="#07072c55" d={`M0 20V-${h - 20}L39 -${h}V0Z`} />
      <path fill="#ffffff40" d={`M-39 -${h}L0 -${h + 20} 39 -${h} 0 -${h - 20}Z`} />
    </g>
  );
  const heights = [32, 67, 111, 165];
  const colors = ['#61549c', '#8067c8', '#a387fa', '#77d5bc'];
  return (
    <svg className="home-art" viewBox="0 0 530 330" aria-hidden="true">
      <defs>
        <pattern id={pid} width="70" height="36" patternUnits="userSpaceOnUse">
          <path d="M0 18 35 0 70 18 35 36Z" stroke="#b8a1ff24" fill="none" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${pid})`} />
      <path d="M49 207H137V168H226V122H315V63H407" fill="none" stroke="#8ee8d1" strokeWidth="3" />
      <g fill="#8ee8d1">
        <circle cx="49" cy="207" r="5" />
        <circle cx="407" cy="63" r="6" />
        <circle cx="407" cy="63" r="14" fillOpacity=".15" />
      </g>
      {heights.map((h, i) => cube(100 + i * 94, 267 - i * 3, h, colors[i]!))}
      <text x="397" y="41" fontSize="17" fontWeight="bold" fill="#92ebd4" textAnchor="middle">
        {t('home.art.goal', { goal })}
      </text>
    </svg>
  );
}
