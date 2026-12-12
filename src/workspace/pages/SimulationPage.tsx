/** Play results: engine results per player — whole run, per cycle, facilities, timeline, comparison. */
import { useEffect, useMemo, useState } from 'react';
import { validateOptions, type EconomyModel, type SimulationResult } from '../../engine/index.ts';
import { cycleOf, cyclesOf, type CycleEvent } from '../analysis.ts';
import { SimulationInsight, type WhatIfRequest } from './SimulationInsight.tsx';
import { ImpactPanel } from './ImpactPanel.tsx';
import { useProject, useStore, useT, type T } from '../context.tsx';
import type { DictKey } from '../i18n.ts';
import { canonical, type PlayerType, type ProjectDoc } from '../model/project.ts';
import { effectiveMultiplier, playerSimInput } from '../model/problem.ts';
import { issueDetail, issueText, modelIssues } from '../issues.ts';
import { duration, money, num, secs, secsValue, unitSuffix, type Precision } from '../format.ts';
import { useSimBatch } from '../useSim.ts';
import { Icon, STRATEGY_ICON } from '../ui/Icon.tsx';
import { Btn, Heading, Help, Metric, PanelHead, Seg, TechDetails } from '../ui/controls.tsx';
import { IncomeChart, SERIES, StepChart } from '../ui/charts.tsx';
import { FACILITY_ICONS } from './economy/FlowEditor.tsx';

const MAX_ROWS = 500;

/**
 * Manually started runs (auto-recalculation off), kept for this browser session by project, so leaving the page and
 * coming back shows the same result (marked outdated when the settings changed since). Never shared across projects.
 */
const manualRuns = new Map<string, RunSpec>();

interface RunSpec {
  key: string;
  model: EconomyModel;
  players: PlayerType[];
}

export function SimulationPage() {
  const store = useStore();
  const p = useProject();
  const { t, lang } = useT();
  const model = p.model;
  const issues = useMemo(() => modelIssues(model), [model]);
  const auto = p.ui.simAuto;
  const prec = p.ui.precision;

  const currentKey = issues.all.length === 0 ? canonical([model, p.players]) : null;
  const current: RunSpec | null = currentKey ? { key: currentKey, model, players: p.players } : null;
  const [, bump] = useState(0);
  const manual = manualRuns.get(p.id) ?? null;
  const setManual = (r: RunSpec | null) => {
    if (r) manualRuns.set(p.id, r);
    else manualRuns.delete(p.id);
    bump((n) => n + 1);
  };
  const spec = auto ? current : manual;
  const sim = useSimBatch(spec?.key ?? null, () =>
    spec!.players.filter((x) => validateOptions(spec!.model, x).length === 0).map((x) => ({ key: x.id, ...playerSimInput(spec!.model, x, 'detailed') })),
  );
  const results = sim.batch?.results ?? null;
  const outdated = results !== null && sim.key !== currentKey;
  const running = sim.status === 'running';

  const player = p.players.find((x) => x.id === p.ui.simPlayerId) ?? p.players[0]!;
  const playerIssues = validateOptions(model, player);
  const r = results?.[player.id] ?? null;

  return (
    <>
      <Heading title={t('page.simulation')} desc={t('sim.desc', { player: player.name, x: num(effectiveMultiplier(model, player), 6), strategy: t(`strategy.${player.strategy.type}` as DictKey) })}>
        <label className="check">
          <input
            type="checkbox"
            checked={auto}
            data-testid="sim-auto"
            onChange={(e) => {
              if (!e.target.checked) setManual(current);
              store.setUi({ simAuto: e.target.checked });
            }}
          />
          {t('sim.auto')}
        </label>
        <Btn
          icon="play"
          kind={auto ? 'secondary' : 'primary'}
          disabled={!current}
          testId="sim-run"
          onClick={() => {
            if (!auto && (!manual || manual.key !== currentKey)) setManual(current);
            else sim.rerun();
          }}
        >
          {t('sim.run')}
        </Btn>
      </Heading>

      <div className="toolbar between">
        <div className="row wrap-row">
          {p.players.length > 1 && (
            <Seg
              ariaLabel={t('sim.player')}
              value={player.id}
              testId="sim-player"
              options={p.players.map((x) => ({ value: x.id, label: x.name, icon: STRATEGY_ICON[x.strategy.type] }))}
              onChange={(v) => store.setUi({ simPlayerId: v, simCycle: 1 })}
            />
          )}
          <span data-testid="sim-state">
            {running ? (
              <span className="tag warn">{t('sim.running')}</span>
            ) : outdated ? (
              <span className="tag warn">{t('sim.outdated')}</span>
            ) : !results ? (
              <span className="tag gray">{t('sim.notRun')}</span>
            ) : sim.status === 'done' ? (
              <span className="tag ok">{t('sim.computed', { ms: duration(sim.batch.elapsedMs, lang) })}</span>
            ) : null}
          </span>
        </div>
        <div className="row">
          <span className="muted small">{t('sim.precision')}</span>
          <Seg<Precision>
            ariaLabel={t('sim.precision')}
            value={prec}
            testId="sim-precision"
            options={[
              { value: 2, label: t('sim.prec2') },
              { value: 'full', label: t('sim.precFull') },
            ]}
            onChange={(v) => store.setUi({ precision: v })}
          />
        </div>
      </div>

      <StatusLine
        t={t}
        lang={lang}
        invalidModel={issues.all.length > 0 ? issues.all.map((i) => issueText(i, t, model)) : null}
        details={[...issues.all, ...playerIssues].map(issueDetail)}
        playerIssue={playerIssues[0] ? issueText(playerIssues[0], t, model) : null}
        error={sim.status === 'error' ? sim.error : null}
        result={r}
        onEconomy={() => store.setPage('economy')}
      />

      {r && <PlayerResult project={p} player={player} result={r} prec={prec} stale={outdated} />}
      {results && p.players.length > 1 && <Comparison project={p} results={results} prec={prec} />}
    </>
  );
}

function StatusLine(props: { t: T; lang: 'ko' | 'en'; invalidModel: string[] | null; details: string[]; playerIssue: string | null; error: string | null; result: SimulationResult | null; onEconomy: () => void }) {
  const { t } = props;
  if (props.invalidModel)
    return (
      <div className="note err" data-testid="sim-status">
        <strong>{t('sim.modelInvalid')}</strong>
        <ul>
          {props.invalidModel.slice(0, 5).map((m, i) => (
            <li key={i}>{m}</li>
          ))}
        </ul>
        <TechDetails lines={props.details} />
        <Btn small icon="network" onClick={props.onEconomy}>
          {t('page.economy')}
        </Btn>
      </div>
    );
  if (props.playerIssue)
    return (
      <div className="note err" data-testid="sim-status">
        {t('sim.playerInvalid', { msg: props.playerIssue })}
        <TechDetails lines={props.details} />
      </div>
    );
  if (props.error)
    return (
      <div className="note err" data-testid="sim-status">
        {t('sim.error')}
        <TechDetails lines={[props.error]} />
      </div>
    );
  const reason = props.result?.summary.endReason;
  if (!reason || reason === 'goal-reached') return null;
  return (
    <div className="stack status-stack" data-testid="sim-status">
      {
        <p className={`note ${reason === 'time-limit' || reason === 'no-income' ? 'warn' : 'err'}`} data-testid="sim-reason">
          <strong>{t(`reason.${reason}` as DictKey)}</strong> — {t(`reason.desc.${reason}` as DictKey)}
        </p>
      }
    </div>
  );
}

function PlayerResult({ project, player, result: r, prec, stale }: { project: ProjectDoc; player: PlayerType; result: SimulationResult; prec: Precision; stale: boolean }) {
  const store = useStore();
  const { t, lang } = useT();
  const s = r.summary;
  const model = project.model;
  const names = new Map(model.facilities.map((f) => [f.id, f.name]));
  const iconOf = new Map(model.facilities.map((f, i) => [f.id, FACILITY_ICONS[i % FACILITY_ICONS.length]!]));
  const { events, byCycle, starts } = useMemo(() => cyclesOf(r), [r]);
  const cycleIds = [...byCycle.keys()].sort((a, b) => a - b);
  const cycle = project.ui.simCycle === 0 || byCycle.has(project.ui.simCycle) ? project.ui.simCycle : (cycleIds[0] ?? 0);
  const rows = cycle === 0 ? events : (byCycle.get(cycle) ?? []);
  const cycleStart = starts.get(cycle) ?? 0;
  const maxWait = rows.reduce((m, e) => Math.max(m, e.waitSeconds), 0);
  const first = s.rebirths[0];
  const goal = s.goalReached ? s.totalSeconds : null;
  const label = (e: CycleEvent) => (e.type === 'purchase' ? `${names.get(e.facilityId) ?? e.facilityId}${e.level > 1 ? ` Lv${e.level}` : ''}` : t('sim.rebirthEvent', { n: e.rebirthIndex }));
  const steps = cycle === 0 ? [] : [{ label: t('sim.start'), t: 0 }, ...rows.map((e) => ({ label: e.type === 'rebirth' ? t('sim.rebirthShort') : label(e), t: e.time - cycleStart }))];
  const incomplete = (c: number) => c > s.rebirthCount;
  // "Show in event log": the row of the event is scrolled into view, focused and briefly highlighted.
  const [flash, setFlash] = useState<number | null>(null);
  const [whatIf, setWhatIf] = useState<WhatIfRequest | null>(null);
  useEffect(() => {
    if (flash === null) return;
    const row = document.getElementById(`ev-${flash}`);
    row?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    row?.focus({ preventScroll: true });
    const timer = setTimeout(() => setFlash(null), 2400);
    return () => clearTimeout(timer);
  }, [flash]);
  const jump = (e: CycleEvent) => {
    // The whole-run log shows only the first MAX_ROWS events: open the event's own cycle when it is further down.
    if (cycle === 0 && rows.findIndex((x) => x.seq === e.seq) >= MAX_ROWS) store.setUi({ simCycle: cycleOf(e) });
    setFlash(e.seq);
  };

  return (
    <div className={`stack ${stale ? 'is-stale' : ''}`} data-testid="sim-result">
      <div className="stats">
        <Metric
          icon="clock"
          label={t('sim.goalN', { n: s.targetRebirths })}
          value={secsValue(goal, prec)}
          unit={t('sec')}
          detail={goal !== null ? t('sim.goalDetail', { n: s.rebirthCount }) : `${t(`reason.${s.endReason}` as DictKey)} · ${t('sim.reachedN', { n: s.rebirthCount, total: s.targetRebirths })}`}
          testId="metric-goal"
        />
        <Metric
          icon="flag"
          feature
          label={t('sim.firstRebirth')}
          value={secsValue(first?.endTime ?? null, prec)}
          unit={t('sec')}
          detail={first ? t('sim.cyclePurchases', { n: first.purchaseCount }) : t('sim.noRebirth')}
          testId="metric-first"
        />
        <Metric
          icon="clock"
          label={t('sim.maxWait')}
          value={secsValue(events.length ? Math.max(s.waits.maxPurchaseWaitSeconds, s.waits.maxRebirthWaitSeconds) : null, prec)}
          unit={t('sec')}
          detail={t('sim.maxWaitDetail', { p: secs(s.waits.maxPurchaseWaitSeconds, lang, prec), r: secs(s.waits.maxRebirthWaitSeconds, lang, prec) })}
          testId="metric-wait"
        />
      </div>
      <div className="four">
        <Metric compact icon="clock" label={t('sim.avgWait')} value={secsValue(events.length ? s.waits.averageWaitSeconds : null, prec)} unit={t('sec')} />
        <Metric compact icon="coin" label={t('money.earned')} value={num(s.totals.produced)} unit={t('unitC')} />
        <Metric compact icon="coin" label={t('money.final')} value={num(s.totals.finalCurrency)} unit={t('unitC')} />
        <Metric compact icon="box" label={t('sim.purchases')} value={num(s.purchaseCount, 0)} unit={t('unitCount')} />
      </div>

      <SimulationInsight
        project={project}
        player={player}
        result={r}
        cycle={cycle}
        cycleIds={cycleIds}
        stale={stale}
        prec={prec}
        onCycle={(v) => store.setUi({ simCycle: v })}
        onJump={jump}
        request={whatIf}
      />

      <ImpactPanel project={project} player={player} prec={prec} onDetail={(facilityId, price) => setWhatIf((w) => ({ facilityId, price, nonce: (w?.nonce ?? 0) + 1 }))} />

      <PanelHead title={t('sim.cycles')}>
        {cycleIds.length > 0 && (
          <Seg
            ariaLabel={t('sim.cycle')}
            value={cycle}
            testId="sim-cycle"
            options={[...cycleIds.map((c) => ({ value: c, label: incomplete(c) ? t('sim.incomplete', { n: c }) : t('sim.cycleN', { n: c }) })), { value: 0, label: t('sim.all') }]}
            onChange={(v) => store.setUi({ simCycle: v })}
          />
        )}
      </PanelHead>
      {cycle !== 0 && steps.length > 1 && (
        <section className="panel">
          <div className="panel-head">
            <h2>{t('sim.stepChart')}</h2>
            <span className="legend">
              <span className="new">{t('sim.cumCycle')}</span>
            </span>
          </div>
          <StepChart steps={steps} unit={unitSuffix(t('sec'))} xLabel={t('sim.cumCycle')} testId="step-chart" />
        </section>
      )}
      <section className="panel clip-children">
        <div className="panel-head">
          <h2>{t('sim.timeline')}</h2>
          <small>{t('sim.longest')}</small>
        </div>
        {rows.length === 0 ? (
          <p className="pad muted">{t('sim.noEvents')}</p>
        ) : (
          <div className="table-wrap limit">
            <table data-testid="timeline-table">
              <thead>
                <tr>
                  <th>{t('sim.event')}</th>
                  {cycle === 0 && <th>{t('sim.cycle')}</th>}
                  <th>{t('sim.wait')}</th>
                  <th>{cycle === 0 ? t('sim.time') : t('sim.cumCycle')}</th>
                  <th>{t('sim.incomeAfter')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, MAX_ROWS).map((e) => (
                  <tr key={e.seq} id={`ev-${e.seq}`} tabIndex={-1} data-testid={`ev-${e.seq}`} className={`${e.waitSeconds === maxWait && maxWait > 0 ? 'highlight' : ''} ${flash === e.seq ? 'flash' : ''}`}>
                    <td>
                      <span className="row">
                        {e.type === 'purchase' ? (
                          <span className="ic sm gray">
                            <Icon name={iconOf.get(e.facilityId) ?? 'box'} size={15} />
                          </span>
                        ) : (
                          <span className="ic sm">
                            <Icon name="flag" size={15} />
                          </span>
                        )}
                        {label(e)}
                      </span>
                    </td>
                    {cycle === 0 && <td>{e.type === 'purchase' ? e.rebirthCount + 1 : e.rebirthIndex}</td>}
                    <td>{secs(e.waitSeconds, lang, prec)}</td>
                    <td>{secs(cycle === 0 ? e.time : e.time - cycleStart, lang, prec)}</td>
                    <td>{e.type === 'rebirth' && project.model.rebirth.resetFacilities ? t('sim.reset') : `${num(e.incomeAfter)} ${t('unitCps')}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > MAX_ROWS && <p className="details">{t('sim.truncated', { n: MAX_ROWS, total: rows.length })}</p>}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>{t('sim.income')}</h2>
          <small>{t('sim.rebirthLines')}</small>
        </div>
        <IncomeChart
          testId="income-chart"
          series={[{ key: 'p', name: t('sim.incomeAxis'), points: r.incomeSeries ?? [], color: SERIES[0]! }]}
          rebirths={s.rebirths.map((c) => c.endTime)}
          xLabel={t('sim.time')}
          yLabel={t('unitCps')}
          unit={unitSuffix(t('unitCps'))}
          xUnit={unitSuffix(t('sec'))}
        />
      </section>

      <MoneyFlow totals={s.totals} reset={model.rebirth.resetCurrency} />

      <div className="two result-tables">
        <section className="panel clip-children">
          <PanelHead title={t('sim.cycles')} />
          {s.rebirths.length === 0 ? (
            <p className="pad muted">{t('sim.noRebirth')}</p>
          ) : (
            <div className="table-wrap limit">
              <table data-testid="cycle-table">
                <thead>
                  <tr>
                    <th>{t('sim.cycle')}</th>
                    <th>{t('sim.end')}</th>
                    <th>{t('sim.duration')}</th>
                    <th>{t('sim.purchases')}</th>
                    <th>{model.rebirth.resetCurrency ? t('sim.costThreshold') : t('sim.cost')}</th>
                    {model.rebirth.resetCurrency && <th>{t('money.lost')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {s.rebirths.map((c) => (
                    <tr key={c.index}>
                      <td>{t('sim.cycleN', { n: c.index })}</td>
                      <td>{secs(c.endTime, lang, prec)}</td>
                      <td>{secs(c.durationSeconds, lang, prec)}</td>
                      <td>{num(c.purchaseCount, 0)}</td>
                      <td>{money(c.cost, t('unitC'))}</td>
                      {model.rebirth.resetCurrency && <td>{money(c.currencyLost, t('unitC'))}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="panel clip-children">
          <PanelHead title={t('sim.facilities')} />
          <div className="table-wrap limit">
            <table data-testid="facility-results">
              <thead>
                <tr>
                  <th>{t('economy.facility')}</th>
                  <th>{t('sim.first')}</th>
                  <th>{t('sim.count')}</th>
                  <th>{t('sim.spentCol')}</th>
                </tr>
              </thead>
              <tbody>
                {s.facilities.map((f) => (
                  <tr key={f.facilityId}>
                    <td>{names.get(f.facilityId) ?? f.facilityId}</td>
                    <td className={f.firstPurchaseTime === null ? 'muted' : ''}>{f.firstPurchaseTime === null ? t('sim.never') : secs(f.firstPurchaseTime, lang, prec)}</td>
                    <td>{num(f.purchaseCount, 0)}</td>
                    <td>{money(f.totalSpent, t('unitC'))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

function Comparison({ project, results, prec }: { project: ProjectDoc; results: Record<string, SimulationResult>; prec: Precision }) {
  const { t, lang } = useT();
  const rows = project.players.map((pl, i) => ({ pl, r: results[pl.id] ?? null, color: SERIES[i % SERIES.length]! }));
  return (
    <div className="stack compare-block" data-testid="sim-compare">
      <PanelHead title={t('sim.compare')} />
      <section className="panel clip-children">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('sim.player')}</th>
                <th className="l">{t('players.strategy')}</th>
                <th>{t('players.multiplier')}</th>
                <th className="c">{t('sim.status')}</th>
                <th>{t('sim.firstRebirth')}</th>
                <th>{t('sim.goalTime')}</th>
                <th>{t('sim.maxWait')}</th>
                <th>{t('sim.purchases')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ pl, r, color }) => (
                <tr key={pl.id}>
                  <td>
                    <span className="row">
                      <span className="swatch" style={{ background: color }} />
                      {pl.name}
                    </span>
                  </td>
                  <td className="l">{t(`strategy.${pl.strategy.type}` as DictKey)}</td>
                  <td>×{num(effectiveMultiplier(project.model, pl), 6)}</td>
                  <td className="c">
                    {r ? (
                      <span className={`tag ${r.summary.goalReached ? 'ok' : r.summary.endReason === 'time-limit' || r.summary.endReason === 'no-income' ? 'warn' : 'err'}`}>
                        {t(`reason.${r.summary.endReason}` as DictKey)}
                      </span>
                    ) : (
                      <span className="tag err">{t('sim.playerInvalidShort')}</span>
                    )}
                  </td>
                  <td>{secs(r?.summary.rebirths[0]?.endTime ?? null, lang, prec)}</td>
                  <td>{secs(r?.summary.goalReached ? r.summary.totalSeconds : null, lang, prec)}</td>
                  <td>{secs(r && r.summary.eventCount > 0 ? Math.max(r.summary.waits.maxPurchaseWaitSeconds, r.summary.waits.maxRebirthWaitSeconds) : null, lang, prec)}</td>
                  <td>{r ? num(r.summary.purchaseCount, 0) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <PanelHead title={t('sim.compareChart')} />
        <IncomeChart
          testId="compare-chart"
          series={rows.filter((x) => x.r).map((x) => ({ key: x.pl.id, name: x.pl.name, points: x.r!.incomeSeries ?? [], color: x.color }))}
          xLabel={t('sim.time')}
          yLabel={t('unitCps')}
          unit={unitSuffix(t('unitCps'))}
          xUnit={unitSuffix(t('sec'))}
        />
      </section>
    </div>
  );
}

/** Where the money came from and where it went. Inflow (start + earned + re-granted) equals outflow (facilities + rebirths + wiped + final). */
function MoneyFlow({ totals: m, reset }: { totals: SimulationResult['summary']['totals']; reset: boolean }) {
  const { t } = useT();
  const inflow = m.startingCurrency + m.produced + m.grantedOnReset;
  const outflow = m.spentOnFacilities + m.spentOnRebirths + m.lostOnRebirth + m.finalCurrency;
  const balanced = Number.isFinite(m.conservationError) && m.conservationError <= 1e-9;
  const row = (label: string, v: number, testId: string, help?: string) => (
    <tr data-testid={testId}>
      <td className="l">
        <span className="label-line">
          {label}
          {help && <Help text={help} label={label} />}
        </span>
      </td>
      <td>{num(v)}</td>
    </tr>
  );
  return (
    <section className="panel clip-children" data-testid="money-flow">
      <PanelHead title={t('money.title')} />
      <p className="panel-sub">{reset ? t('money.resetNote') : t('money.payNote')}</p>
      <div className="two money-flow">
        <table>
          <thead>
            <tr>
              <th className="l">{t('money.in')}</th>
              <th>{t('unitC')}</th>
            </tr>
          </thead>
          <tbody>
            {row(t('money.start'), m.startingCurrency, 'money-start')}
            {row(t('money.earned'), m.produced, 'money-earned')}
            {row(t('money.granted'), m.grantedOnReset, 'money-granted', t('help.moneyGranted'))}
          </tbody>
          <tfoot>{row(t('money.total'), inflow, 'money-in-total')}</tfoot>
        </table>
        <table>
          <thead>
            <tr>
              <th className="l">{t('money.out')}</th>
              <th>{t('unitC')}</th>
            </tr>
          </thead>
          <tbody>
            {row(t('money.facilities'), m.spentOnFacilities, 'money-facilities')}
            {row(t('money.rebirths'), m.spentOnRebirths, 'money-rebirths')}
            {row(t('money.lost'), m.lostOnRebirth, 'money-lost', t('help.moneyLost'))}
            {row(t('money.final'), m.finalCurrency, 'money-final')}
          </tbody>
          <tfoot>{row(t('money.total'), outflow, 'money-out-total')}</tfoot>
        </table>
      </div>
      <p className={`panel-sub ${balanced ? '' : 'err'}`} data-testid="money-check">
        {balanced ? `✓ ${t('money.balanced')}` : t('money.unbalanced', { d: num(Math.abs(inflow - outflow)) })}
      </p>
    </section>
  );
}
