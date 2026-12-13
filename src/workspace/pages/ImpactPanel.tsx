/**
 * "Which prices have the biggest impact?" (P3.2): each facility's first purchase price changed by the same
 * percentage on its own, re-run by the engine in the worker, ranked by the size of the change.
 * Runs only when the button is pressed; never edits the project.
 */
import { useEffect, useRef, useState } from 'react';
import type { EndReason, SimulationResult } from '../../engine/index.ts';
import { useT } from '../context.tsx';
import type { DictKey } from '../i18n.ts';
import { canonical, type PlayerType, type ProjectDoc } from '../model/project.ts';
import { playerSimInput } from '../model/problem.ts';
import {
  DEFAULT_IMPACT,
  ERROR_REASONS,
  MAX_UP_PERCENT,
  QUICK_PERCENTS,
  impactRow,
  impactTrials,
  metricOf,
  percentError,
  rankImpact,
  type ImpactDirection,
  type ImpactMetric,
  type ImpactRow,
  type ImpactSettings,
} from '../impact.ts';
import { runJobs, StoppedError, type ImpactRun } from '../impactRunner.ts';
import { duration, money, num, pct, secs, type Precision } from '../format.ts';
import { Btn, Seg, TechDetails } from '../ui/controls.tsx';

interface ImpactResult {
  /** model + player the analysis ran on */
  baseKey: string;
  settings: ImpactSettings;
  rows: ImpactRow[];
  baseFirst: number | null;
  baseError: EndReason | null;
  elapsedMs: number;
  runs: number;
}

/** Finished analyses for this browser session, by project and player (never mixed across projects). */
const impactCache = new Map<string, ImpactResult>();
const cacheKey = (projectId: string, playerId: string) => `${projectId}\u0000${playerId}`;

type RunState = { kind: 'idle' } | { kind: 'running'; done: number; total: number } | { kind: 'stopped' } | { kind: 'error'; message: string };

export function ImpactPanel(props: { project: ProjectDoc; player: PlayerType; prec: Precision; onDetail: (facilityId: string, price: number, metric: ImpactMetric) => void }) {
  const { t, lang } = useT();
  const { project, player, prec } = props;
  const model = project.model;
  const key = cacheKey(project.id, player.id);
  const [direction, setDirection] = useState<ImpactDirection>(() => impactCache.get(key)?.settings.direction ?? DEFAULT_IMPACT.direction);
  const [percentText, setPercentText] = useState(() => String(impactCache.get(key)?.settings.percent ?? DEFAULT_IMPACT.percent));
  const [metric, setMetric] = useState<ImpactMetric>(() => impactCache.get(key)?.settings.metric ?? DEFAULT_IMPACT.metric);
  const [, setVersion] = useState(0);
  const [state, setState] = useState<RunState>({ kind: 'idle' });
  const run = useRef<{ token: number; handle: ImpactRun } | null>(null);
  const tokens = useRef(0);

  // a run belongs to the project and player it started on
  useEffect(() => {
    setState({ kind: 'idle' });
    return () => {
      run.current?.handle.stop();
      run.current = null;
    };
  }, [key]);

  const percent = percentText.trim() === '' ? null : Number(percentText.trim());
  const pErr = percentError(direction, percent);
  const settings: ImpactSettings = { direction, percent: percent ?? 0, metric };
  const result = impactCache.get(key) ?? null;
  const baseKey = canonical([model, player]);
  const stale = result !== null && result.baseKey !== baseKey;
  const settingsChanged = result !== null && (result.settings.direction !== direction || result.settings.percent !== percent || result.settings.metric !== metric);
  const running = state.kind === 'running';
  const s = (x: number | null) => secs(x, lang, prec);
  const nameOf = (id: string) => model.facilities.find((f) => f.id === id)?.name ?? id;
  const unit = t('unitC');
  const target = model.base.targetRebirths;
  const metricLabel = (m: ImpactMetric) => (m === 'goal' ? t('impact.metric.goal', { n: target }) : t('impact.metric.firstRebirth'));
  const metricNoun = (m: ImpactMetric) => (m === 'goal' ? t('impact.m.goal', { n: target }) : t('impact.m.firstRebirth'));
  const changeLabel = (x: ImpactSettings) => t(x.direction === 'down' ? 'impact.change.down' : 'impact.change.up', { p: `${num(x.percent, 2)}%` });

  const start = () => {
    if (pErr || running) return;
    run.current?.handle.stop();
    const token = ++tokens.current;
    const trials = impactTrials(model, settings);
    const base = playerSimInput(model, player, 'detailed');
    const jobs = [
      { key: 'base', ...base, trim: 'impact' as const },
      ...trials.filter((x) => x.model).map((x) => ({ key: x.facilityId, ...playerSimInput(x.model!, player, 'detailed'), trim: 'impact' as const })),
    ];
    const frozen = { settings: { ...settings }, baseKey, key };
    setState({ kind: 'running', done: 0, total: jobs.length });
    const handle = runJobs(jobs, (done, total) => {
      if (run.current?.token === token) setState({ kind: 'running', done, total });
    });
    run.current = { token, handle };
    handle.done.then(
      ({ results, elapsedMs }) => {
        if (run.current?.token !== token) return; // a newer run (or a stop) owns the panel now
        run.current = null;
        const baseResult = results.get('base')!;
        const baseError = ERROR_REASONS.includes(baseResult.summary.endReason) ? baseResult.summary.endReason : null;
        impactCache.set(frozen.key, {
          baseKey: frozen.baseKey,
          settings: frozen.settings,
          rows: baseError ? [] : trials.map((x) => impactRow(baseResult, x, (results.get(x.facilityId) as SimulationResult | undefined) ?? null, frozen.settings.metric)),
          baseFirst: metricOf(baseResult, frozen.settings.metric),
          baseError,
          elapsedMs,
          runs: jobs.length,
        });
        setState({ kind: 'idle' });
        setVersion((v) => v + 1);
      },
      (e: unknown) => {
        if (run.current?.token !== token) return;
        run.current = null;
        setState(e instanceof StoppedError ? { kind: 'stopped' } : { kind: 'error', message: e instanceof Error ? e.message : String(e) });
      },
    );
  };
  const stop = () => {
    if (!run.current) return;
    const h = run.current.handle;
    run.current = null;
    h.stop();
    setState({ kind: 'stopped' });
  };

  const report = result && !result.baseError ? rankImpact(result.rows) : null;
  const top = report?.ranked.find((r) => r.kind === 'changed') ?? null;
  const maxAbs = report ? Math.max(0, ...report.ranked.map((r) => Math.abs(r.delta ?? 0))) : 0;

  let lead: string | null = null;
  if (result && report) {
    const m = metricNoun(result.settings.metric);
    const p = `${num(result.settings.percent, 2)}%`;
    // "nothing changed" only when nothing did: rows that became (un)reachable or failed are not "no change"
    const otherOnly = !top && report.other.some((r) => r.kind === 'lost' || r.kind === 'gained' || r.kind === 'error');
    lead = top
      ? t(`impact.lead.${result.settings.direction}.${top.delta! < 0 ? 'faster' : 'slower'}` as DictKey, { f: nameOf(top.facilityId), p, m, d: s(Math.abs(top.delta!)) })
      : otherOnly
        ? t(`impact.lead.${result.settings.direction}.otherOnly` as DictKey, { p, m })
        : t(`impact.lead.${result.settings.direction}.none` as DictKey, { p, m });
  }

  const flags = (r: ImpactRow) => (
    <>
      {r.orderChanged && <span className="tag warn">{t('impact.flag.order')}</span>}
      {r.stopsBuying && <span className="tag warn">{t('impact.flag.stops')}</span>}
      {r.startsBuying && <span className="tag">{t('impact.flag.starts')}</span>}
    </>
  );
  const detailBtn = (r: ImpactRow) =>
    // an outdated result's tested price belongs to the old base price: no what-if from it
    r.kind === 'invalid' || stale || !result ? null : (
      <button type="button" className="link-btn" data-testid={`impact-detail-${r.facilityId}`} aria-label={t('impact.detailFor', { f: nameOf(r.facilityId) })} onClick={() => props.onDetail(r.facilityId, r.price, result.settings.metric)}>
        {t('impact.detail')}
      </button>
    );

  if (!model.facilities.some((f) => f.purchasable)) return null;

  return (
    <section className="panel impact" data-testid="impact">
      <div className="panel-head">
        <h2>{t('impact.title')}</h2>
        <span className="tag gray" data-testid="impact-context">
          {player.name} · {t(`strategy.${player.strategy.type}` as DictKey)}
        </span>
      </div>
      <div className="insight-body">
        <p className="small muted">{t('impact.desc')}</p>
        <div className="impact-form">
          <div className="label">
            <span className="label-line">{t('impact.direction')}</span>
            <Seg<ImpactDirection>
              ariaLabel={t('impact.direction')}
              value={direction}
              testId="impact-direction"
              options={[
                { value: 'down', label: t('impact.down') },
                { value: 'up', label: t('impact.up') },
              ]}
              onChange={setDirection}
            />
          </div>
          <div className="label">
            <span className="label-line">{t('impact.percent')}</span>
            <span className="row">
              <Seg<number>
                ariaLabel={t('impact.quick')}
                value={QUICK_PERCENTS.includes(percent as (typeof QUICK_PERCENTS)[number]) ? percent! : -1}
                testId="impact-quick"
                options={QUICK_PERCENTS.map((q) => ({ value: q, label: `${q}%` }))}
                onChange={(v) => setPercentText(String(v))}
              />
              <span className="unit impact-percent">
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={percentText}
                  aria-label={t('impact.percentInput')}
                  aria-invalid={pErr ? true : undefined}
                  className={pErr ? 'invalid' : ''}
                  data-testid="impact-percent"
                  onChange={(e) => setPercentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') start();
                  }}
                />
                <small>%</small>
              </span>
            </span>
          </div>
          <label className="label">
            <span className="label-line">{t('impact.metric')}</span>
            <select value={metric} data-testid="impact-metric" onChange={(e) => setMetric(e.target.value as ImpactMetric)}>
              <option value="firstRebirth">{metricLabel('firstRebirth')}</option>
              <option value="goal">{metricLabel('goal')}</option>
            </select>
          </label>
          {running ? (
            <Btn kind="danger" icon="stop" testId="impact-stop" onClick={stop}>
              {t('impact.stop')}
            </Btn>
          ) : (
            <Btn icon="play" kind="primary" testId="impact-run" disabled={pErr !== null} onClick={start}>
              {t('impact.run')}
            </Btn>
          )}
        </div>
        {pErr && (
          <p className="field-error" data-testid="impact-percent-error">
            {t(`impact.err.${pErr}` as DictKey, { max: MAX_UP_PERCENT })}
          </p>
        )}
        {player.strategy.type === 'random' && (
          <p className="note" data-testid="impact-random">
            {t('impact.random', { seed: player.seed })}
          </p>
        )}
        {state.kind === 'running' && (
          <div className="impact-progress" data-testid="impact-progress" role="status">
            <progress max={state.total} value={state.done} aria-label={t('impact.run')} />
            <span className="small muted">{t('impact.progress', { done: state.done, total: state.total })}</span>
          </div>
        )}
        {state.kind === 'stopped' && (
          <p className="note warn" data-testid="impact-stopped">
            {t('impact.stopped')}
          </p>
        )}
        {state.kind === 'error' && (
          <div className="note err" data-testid="impact-error">
            {t('impact.error')}
            <TechDetails lines={[state.message]} />
          </div>
        )}

        {result && (
          <div className="impact-result" data-testid="impact-result">
            {stale && (
              <p className="note warn" data-testid="impact-stale">
                {t('impact.stale')}
              </p>
            )}
            {!stale && settingsChanged && !running && (
              <p className="note" data-testid="impact-settings-changed">
                {t('impact.settingsChanged', { change: changeLabel(result.settings) })}
              </p>
            )}
            <div className={`stack ${stale ? 'is-stale' : ''}`}>
            {result.baseError ? (
              <p className="note err" data-testid="impact-base-error">
                {t('impact.baseError', { reason: t(`reason.${result.baseError}` as DictKey) })}
              </p>
            ) : (
              <>
                <p className="insight-lead" data-testid="impact-lead">
                  {lead}
                </p>
                <p className="small muted" data-testid="impact-note">
                  {t('impact.note')} {t('impact.noteSym')}
                </p>
                <p className="small muted" data-testid="impact-meta">
                  {t('impact.meta', {
                    change: changeLabel(result.settings),
                    metric: metricLabel(result.settings.metric),
                    before: result.baseFirst === null ? t('impact.notReached') : s(result.baseFirst),
                    n: result.runs,
                    ms: duration(result.elapsedMs, lang),
                  })}
                </p>
                {report!.ranked.length > 0 && (
                  <div className="table-wrap">
                    <table data-testid="impact-table" className="impact-table">
                      <thead>
                        <tr>
                          <th className="l">{t('economy.facility')}</th>
                          <th>{t('impact.col.basePrice')}</th>
                          <th>{t('impact.col.price')}</th>
                          <th>{t('impact.col.before')}</th>
                          <th>{t('impact.col.after')}</th>
                          <th>{t('impact.col.delta')}</th>
                          <th>{t('impact.col.rate')}</th>
                          <th className="c impact-bar-head">
                            <span className="impact-legend" aria-hidden="true">
                              <span className="faster">← {t('impact.legend.faster')}</span>
                              <span className="slower">{t('impact.legend.slower')} →</span>
                            </span>
                            <span className="sr-only">{t('impact.col.bar')}</span>
                          </th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {report!.ranked.map((r) => {
                          const dir = r.delta! < 0 ? 'faster' : r.delta! > 0 ? 'slower' : 'same';
                          const w = maxAbs > 0 ? (Math.abs(r.delta!) / maxAbs) * 50 : 0;
                          return (
                            <tr key={r.facilityId} data-testid={`impact-row-${r.facilityId}`} data-kind={r.kind} data-dir={dir}>
                              <td className="l">
                                <div className="impact-name">
                                  <strong>{nameOf(r.facilityId)}</strong>
                                  {flags(r)}
                                </div>
                              </td>
                              <td>{money(r.basePrice, unit)}</td>
                              <td>{money(r.price, unit)}</td>
                              <td>{s(r.before)}</td>
                              <td>{s(r.after)}</td>
                              <td className={`impact-delta ${dir}`}>
                                {dir === 'same' ? t('impact.same') : t(dir === 'faster' ? 'impact.sooner' : 'impact.later', { d: s(Math.abs(r.delta!)) })}
                              </td>
                              <td className={`impact-delta ${dir}`}>{dir === 'same' ? '0%' : pct(r.rate)}</td>
                              <td className="impact-bar-cell">
                                <div className="impact-bar" title={dir === 'same' ? t('impact.same') : t(dir === 'faster' ? 'impact.sooner' : 'impact.later', { d: s(Math.abs(r.delta!)) })}>
                                  <span className="axis" />
                                  {w > 0 && <span className={`impact-fill ${dir}`} style={dir === 'faster' ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }} />}
                                </div>
                              </td>
                              <td className="c">{detailBtn(r)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {report!.other.length > 0 && (
                  <div className="impact-other" data-testid="impact-other">
                    <h3>{t('impact.other')}</h3>
                    <ul>
                      {report!.other.map((r) => (
                        <li key={r.facilityId} data-testid={`impact-other-${r.facilityId}`} data-kind={r.kind}>
                          <div className="impact-name">
                            <strong>{nameOf(r.facilityId)}</strong>
                            <span className="muted small">
                              {money(r.basePrice, unit)} → {money(r.price, unit)}
                            </span>
                            {flags(r)}
                          </div>
                          <span>
                            {t(`impact.kind.${r.kind}` as DictKey, {
                              m: metricNoun(result.settings.metric),
                              reason: r.errorReason ? t(`reason.${r.errorReason}` as DictKey) : '',
                              before: s(r.before),
                              after: s(r.after),
                            })}
                          </span>
                          {detailBtn(r)}
                          {r.kind === 'invalid' && <TechDetails lines={r.issues} />}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
