/**
 * "Where was the longest wait?" (P3): the one sentence that matters first, the calculation on demand,
 * payback before the next rebirth, and a one-price what-if run on a copy of the model.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SimulationResult } from '../../engine/index.ts';
import { useT } from '../context.tsx';
import type { DictKey } from '../i18n.ts';
import { canonical, type PlayerType, type ProjectDoc } from '../model/project.ts';
import { playerSimInput } from '../model/problem.ts';
import { compareTrial, longestWait, otherWaitGoal, paybackRows, spanOf, withFirstPrice, type CycleEvent, type PaybackRow } from '../analysis.ts';
import { money, num, secs, type Precision } from '../format.ts';
import { useSimBatch } from '../useSim.ts';
import { ERROR_REASONS, metricOf, type ImpactMetric } from '../impact.ts';
import { Btn, NumberField, Seg, TechDetails } from '../ui/controls.tsx';

/** Rows of the payback table drawn at most (the counts above always use every purchase). */
const MAX_PAY_ROWS = 500;

/** Purchases shown per order line in the what-if result. */
const ORDER_SHOWN = 8;

/** Sent by "Details" in the price-impact table; nonce makes a repeated request run again. */
export interface WhatIfRequest {
  facilityId: string;
  price: number;
  nonce: number;
  /** The time the price-impact table compared (missing = first rebirth). The detail compares the same time. */
  metric?: ImpactMetric;
}

interface TrialSpec {
  key: string;
  /** model + player the trial was started from; the result is shown only while they are unchanged */
  baseKey: string;
  facilityId: string;
  price: number;
  originalPrice: number;
  /** 'goal' when opened from a price-impact table that compared the time to the goal rebirth. */
  metric: ImpactMetric;
}

export function SimulationInsight(props: {
  project: ProjectDoc;
  player: PlayerType;
  result: SimulationResult;
  cycle: number;
  cycleIds: number[];
  stale: boolean;
  prec: Precision;
  onCycle: (c: number) => void;
  onJump: (e: CycleEvent) => void;
  /** A facility and price sent from the price-impact table: shown and checked here. */
  request?: WhatIfRequest | null;
}) {
  const { t, lang } = useT();
  const { project, player, result: r, cycle, prec } = props;
  const model = project.model;
  const names = new Map(model.facilities.map((f) => [f.id, f.name]));
  const nameOf = (id: string) => names.get(id) ?? id;
  const span = useMemo(() => spanOf(r, cycle), [r, cycle]);
  const wait = useMemo(() => longestWait(span, project.optimizer.targets, player.id), [span, project.optimizer.targets, player.id]);
  const other = useMemo(() => (wait ? otherWaitGoal(span, project.optimizer.targets, player.id, wait.event.type) : null), [wait, span, project.optimizer.targets, player.id]);
  const rows = useMemo(() => paybackRows(r, span, model), [r, span, model]);
  const s = (x: number | null) => secs(x, lang, prec);
  const eventLabel = (e: CycleEvent) => (e.type === 'purchase' ? `${nameOf(e.facilityId)}${e.level > 1 ? ` Lv ${e.level}` : ''}` : t('sim.rebirthEvent', { n: e.rebirthIndex }));
  const scope = cycle === 0 ? t('insight.scope.all') : t('sim.cycleN', { n: cycle });
  const incomplete = (c: number) => c > r.summary.rebirthCount;

  let lead: string;
  if (!wait) lead = t('insight.none', { scope });
  else {
    const share = t(cycle === 0 ? 'insight.share.all' : span.complete ? 'insight.share.cycle' : 'insight.share.open', {
      share: wait.share === null ? '—' : `${num(wait.share * 100, 1)}%`,
      len: s(wait.spanSeconds),
    });
    lead =
      wait.event.type === 'purchase'
        ? t('insight.lead.purchase', { scope, what: eventLabel(wait.event), s: s(wait.seconds), share })
        : t('insight.lead.rebirth', { scope, n: wait.event.rebirthIndex, s: s(wait.seconds), share });
  }
  const goalLine = !wait
    ? null
    : [
        wait.goal === null
          ? other
            ? null
            : t('insight.goal.none')
          : wait.over! > 0
            ? t('insight.goal.over', { goal: s(wait.goal), d: s(wait.over) })
            : t('insight.goal.ok', { goal: s(wait.goal) }),
        other &&
          (other.over > 0
            ? t(other.kind === 'purchase' ? 'insight.goal.other.purchase.over' : 'insight.goal.other.rebirth.over', { s: s(other.seconds), goal: s(other.goal), d: s(other.over) })
            : t(other.kind === 'purchase' ? 'insight.goal.other.purchase.ok' : 'insight.goal.other.rebirth.ok', { s: s(other.seconds), goal: s(other.goal) })),
      ]
        .filter(Boolean)
        .join(' ');
  const from = wait ? (wait.previous ? eventLabel(wait.previous) : cycle <= 1 ? t('sim.start') : t('insight.cycleStart')) : '';
  const fromTime = wait ? (wait.previous ? wait.previous.time : span.start) : 0;
  const rel = (x: number) => (cycle === 0 ? x : x - span.start);
  const count = (st: PaybackRow['status']) => rows.filter((x) => x.status === st).length;
  // the calculation is drawn only while it is open (long cycles have thousands of purchases)
  const [open, setOpen] = useState(false);

  return (
    <section className="panel insight" data-testid="insight">
      <div className="panel-head">
        <h2>{t('insight.title')}</h2>
        <div className="row wrap-row">
          <span className="tag gray" data-testid="insight-context">
            {player.name} · {scope}
          </span>
          {props.cycleIds.length > 1 && (
            <Seg
              ariaLabel={t('sim.cycle')}
              value={cycle}
              testId="insight-cycle"
              options={[...props.cycleIds.map((c) => ({ value: c, label: incomplete(c) ? t('sim.incomplete', { n: c }) : t('sim.cycleN', { n: c }) })), { value: 0, label: t('sim.all') }]}
              onChange={props.onCycle}
            />
          )}
        </div>
      </div>
      <div className="insight-body">
        {props.stale && (
          <p className="note warn" data-testid="insight-stale">
            {t('insight.stale')}
          </p>
        )}
        <p className="insight-lead" data-testid="insight-lead">
          {lead}{' '}
          {wait && (
            <button type="button" className="link-btn" data-testid="insight-jump" onClick={() => props.onJump(wait.event)}>
              {t('insight.jump')}
            </button>
          )}
        </p>
        {goalLine && (
          <p className={`insight-goal ${wait?.over ? 'over' : ''}`} data-testid="insight-goal">
            {goalLine}
          </p>
        )}
        {rows.length > 0 && (
          <p className="insight-chips" data-testid="insight-pay-summary">
            <span className="chip-title">{t('insight.pay.title')}</span>
            <span className="tag gray">{t('insight.pay.n', { n: rows.length })}</span>
            {count('ok') > 0 && <span className="tag ok">{t('insight.pay.ok', { n: count('ok') })}</span>}
            {count('short') > 0 && <span className="tag warn">{t('insight.pay.short', { n: count('short') })}</span>}
            {count('no-gain') > 0 && <span className="tag gray">{t('insight.pay.gain', { n: count('no-gain') })}</span>}
            {count('open') > 0 && <span className="tag gray">{t('insight.pay.open', { n: count('open') })}</span>}
          </p>
        )}

        <details className="insight-details" data-testid="insight-details" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
          <summary>{t('insight.details')}</summary>
          {open && (
            <>
          {wait && (
            <div className="insight-calc" data-testid="insight-calc">
              <h3>{t('insight.calc.wait')}</h3>
              <p>{t('insight.calc.from', { from, a: s(rel(fromTime)), what: eventLabel(wait.event), b: s(rel(wait.event.time)), s: s(wait.seconds) })}</p>
              {wait.share !== null && <p>{t('insight.calc.share', { s: s(wait.seconds), len: s(wait.spanSeconds), share: `${num(wait.share * 100, 2)}%` })}</p>}
            </div>
          )}
          <h3>{t('insight.pay.title')}</h3>
          {rows.length === 0 ? (
            <p className="muted">{t('insight.pay.none')}</p>
          ) : (
            <div className="table-wrap">
              {rows.length > MAX_PAY_ROWS && (
                <p className="note warn" data-testid="payback-truncated">
                  {t('insight.pay.truncated', { n: MAX_PAY_ROWS, total: rows.length })}
                </p>
              )}
              <table data-testid="payback-table">
                <thead>
                  <tr>
                    <th className="l">{t('insight.col.buy')}</th>
                    {cycle === 0 && <th>{t('sim.cycle')}</th>}
                    <th>{t('insight.col.gain')}</th>
                    <th>{t('insight.col.payback')}</th>
                    <th>{t('insight.col.left')}</th>
                    <th className="l">{t('insight.col.verdict')}</th>
                    <th className="l">{t('insight.col.role')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, MAX_PAY_ROWS).map((x) => (
                    <tr key={x.event.seq} data-status={x.status}>
                      <td className="l">{eventLabel(x.event)}</td>
                      {cycle === 0 && <td>{x.event.rebirthCount + 1}</td>}
                      <td>
                        +{num(x.gain)} {t('unitCps')}
                      </td>
                      <td>{s(x.payback)}</td>
                      <td>{s(x.left)}</td>
                      <td className="l">
                        <span className={`tag ${x.status === 'ok' ? 'ok' : x.status === 'short' ? 'warn' : 'gray'}`}>
                          {x.status === 'ok'
                            ? t('insight.v.ok', { d: s(x.margin) })
                            : x.status === 'short'
                              ? t('insight.v.short', { d: s(-(x.margin ?? 0)) })
                              : x.status === 'no-gain'
                                ? t('insight.v.gain')
                                : t('insight.v.open')}
                        </span>
                      </td>
                      <td className="l">
                        {x.unlocks.length > 0 && <div>{t('insight.role.unlocks', { list: x.unlocks.map((u) => nameOf(u.facilityId)).join(', ') })}</div>}
                        {x.toward.length > 0 && <div>{t('insight.role.toward', { list: x.toward.map((u) => `${nameOf(u.facilityId)} (Lv ${u.level})`).join(', ') })}</div>}
                        {x.unlocks.length === 0 && x.toward.length === 0 && <span className="muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="small muted">{t('insight.pay.note')}</p>
          {!model.rebirth.resetFacilities && <p className="small muted">{t('insight.pay.keep')}</p>}
            </>
          )}
        </details>

        <WhatIf project={project} player={player} defaultFacility={wait?.event.type === 'purchase' ? wait.event.facilityId : null} prec={prec} request={props.request ?? null} />
      </div>
    </section>
  );
}

function WhatIf({ project, player, defaultFacility, prec, request }: { project: ProjectDoc; player: PlayerType; defaultFacility: string | null; prec: Precision; request: WhatIfRequest | null }) {
  const { t, lang } = useT();
  const model = project.model;
  const buyable = model.facilities.filter((f) => f.purchasable);
  const [picked, setPicked] = useState<string | null>(null);
  const facilityId = picked && model.facilities.some((f) => f.id === picked) ? picked : (defaultFacility ?? buyable[0]?.id ?? null);
  const facility = model.facilities.find((f) => f.id === facilityId) ?? null;
  const [prices, setPrices] = useState<Record<string, number | null>>({});
  const price = facilityId !== null && facilityId in prices ? prices[facilityId]! : (facility?.baseCost ?? null);
  const [spec, setSpec] = useState<TrialSpec | null>(null);
  const baseKey = canonical([model, player]);
  const box = useRef<HTMLDivElement>(null);

  // A request from the price-impact table: pick the facility, fill in the tested price, run it and bring it into view.
  useEffect(() => {
    if (!request) return;
    const f = model.facilities.find((x) => x.id === request.facilityId);
    if (!f) return;
    setPicked(f.id);
    setPrices((m) => ({ ...m, [f.id]: request.price }));
    // with one goal rebirth, "goal" and "first rebirth" are the same time
    const metric: ImpactMetric = request.metric === 'goal' && model.base.targetRebirths > 1 ? 'goal' : 'firstRebirth';
    setSpec({ key: canonical([baseKey, f.id, request.price, request.nonce]), baseKey, facilityId: f.id, price: request.price, originalPrice: f.baseCost, metric });
    box.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);

  const sim = useSimBatch(
    spec?.key ?? null,
    () => {
      const base = playerSimInput(model, player, 'detailed');
      const trial = playerSimInput(withFirstPrice(model, spec!.facilityId, spec!.price), player, 'detailed');
      return [
        { key: 'base', ...base },
        { key: 'trial', ...trial },
      ];
    },
    0,
  );
  const fresh = spec !== null && spec.baseKey === baseKey;
  const done = fresh && sim.status === 'done' && sim.key === spec.key;
  const base = done ? sim.batch.results['base'] : undefined;
  const trial = done ? sim.batch.results['trial'] : undefined;
  const cmp = base && trial ? compareTrial(base, trial, spec!.facilityId) : null;
  const failed = done && (!base || !trial || ERROR_REASONS.includes(trial.summary.endReason) || ERROR_REASONS.includes(base.summary.endReason));
  const s = (x: number | null) => secs(x, lang, prec);
  const nameOf = (id: string) => model.facilities.find((f) => f.id === id)?.name ?? id;
  const unit = t('unitC');

  if (!facility) return null;
  const run = () => {
    if (price === null || !(price > 0)) return;
    setSpec({ key: canonical([baseKey, facility.id, price]), baseKey, facilityId: facility.id, price, originalPrice: facility.baseCost, metric: 'firstRebirth' });
  };

  let lead: string | null = null;
  const goalN = model.base.targetRebirths;
  const byGoal = spec?.metric === 'goal' && base && trial ? { before: metricOf(base, 'goal'), after: metricOf(trial, 'goal') } : null;
  if (cmp && spec && byGoal) {
    const vars = { f: nameOf(spec.facilityId), a: money(spec.originalPrice, unit), b: money(spec.price, unit), n: goalN };
    const { before, after } = byGoal;
    lead =
      before !== null && after !== null
        ? Math.abs(after - before) < 1e-9
          ? t('whatif.goal.same', vars)
          : t(after < before ? 'whatif.goal.faster' : 'whatif.goal.slower', { ...vars, d: s(Math.abs(after - before)) })
        : before !== null
          ? t('whatif.goal.lost', vars)
          : after !== null
            ? t('whatif.goal.gained', vars)
            : t('whatif.goal.neither', vars);
  } else if (cmp && spec) {
    const vars = { f: nameOf(spec.facilityId), a: money(spec.originalPrice, unit), b: money(spec.price, unit) };
    const before = cmp.before.firstRebirth;
    const after = cmp.after.firstRebirth;
    const d = cmp.firstRebirthDelta;
    lead =
      d !== null
        ? Math.abs(d) < 1e-9
          ? t('whatif.lead.same', vars)
          : t(d < 0 ? 'whatif.lead.faster' : 'whatif.lead.slower', { ...vars, d: s(Math.abs(d)) })
        : before !== null
          ? t('whatif.lead.lost', vars)
          : after !== null
            ? t('whatif.lead.gained', vars)
            : t('whatif.lead.neither', vars);
  }
  const step = (x: { facilityId: string; level: number }) => `${nameOf(x.facilityId)}${x.level > 1 ? ` Lv ${x.level}` : ''}`;
  /** Cycle-1 purchase order, shortened around the first difference so long runs stay readable. */
  const order = (o: Array<{ facilityId: string; level: number }>, from = 0) => {
    if (!o.length) return t('whatif.noPurchase');
    const start = Math.max(0, from - 2);
    const shown = o.slice(start, start + ORDER_SHOWN).map(step);
    return `${start > 0 ? '… → ' : ''}${shown.join(' → ')}${start + ORDER_SHOWN < o.length ? ` → … (${num(o.length, 0)})` : ''}`;
  };
  const delta = (a: number | null, b: number | null) => (a !== null && b !== null ? `${b - a > 0 ? '+' : b - a < 0 ? '−' : '±'}${s(Math.abs(b - a))}` : '—');

  return (
    <div className="whatif" data-testid="whatif" ref={box}>
      <h3>{t('whatif.title')}</h3>
      <p className="small muted">{t('whatif.desc')}</p>
      <div className="whatif-form">
        <label className="label">
          <span className="label-line">{t('whatif.facility')}</span>
          <select
            value={facility.id}
            data-testid="whatif-facility"
            onChange={(e) => {
              setPicked(e.target.value);
            }}
          >
            {buyable.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <NumberField
          label={t('f.baseCost')}
          unit={unit}
          value={price}
          rule={{ exclusiveMin: 0 }}
          testId="whatif-price"
          onCommit={(v) => setPrices((m) => ({ ...m, [facility.id]: v }))}
        />
        <Btn icon="play" kind="primary" testId="whatif-run" disabled={price === null || !(price > 0) || (spec !== null && sim.status === 'running' && fresh)} onClick={run}>
          {t('whatif.run')}
        </Btn>
      </div>
      <p className="small muted" data-testid="whatif-original">
        {t('whatif.notApplied', { f: facility.name, p: money(facility.baseCost, unit) })}
      </p>

      {spec && !fresh && (
        <p className="note warn" data-testid="whatif-cleared">
          {t('whatif.cleared')}
        </p>
      )}
      {fresh && sim.status === 'running' && <p className="muted">{t('sim.running')}</p>}
      {fresh && (sim.status === 'error' || failed) && (
        <div className="note err" data-testid="whatif-error">
          {t('whatif.error')}
          <TechDetails lines={[sim.status === 'error' ? sim.error : (trial?.summary.endReason ?? '')]} />
        </div>
      )}
      {cmp && spec && !failed && (
        <div className="whatif-result" data-testid="whatif-result">
          <p className="insight-lead" data-testid="whatif-lead">
            {lead}
          </p>
          <div className="table-wrap">
            <table data-testid="whatif-table">
              <thead>
                <tr>
                  <th className="l" />
                  <th>{t('whatif.col.before', { p: money(spec.originalPrice, unit) })}</th>
                  <th>{t('whatif.col.after', { p: money(spec.price, unit) })}</th>
                  <th>{t('cmp.change')}</th>
                </tr>
              </thead>
              <tbody>
                {byGoal && (
                  <tr data-testid="whatif-goal">
                    <td className="l">{t('whatif.row.goal', { n: goalN })}</td>
                    <td>{byGoal.before === null ? t('whatif.notReached') : s(byGoal.before)}</td>
                    <td>{byGoal.after === null ? t('whatif.notReached') : s(byGoal.after)}</td>
                    <td>{delta(byGoal.before, byGoal.after)}</td>
                  </tr>
                )}
                <tr data-testid="whatif-first">
                  <td className="l">{t('sim.firstRebirth')}</td>
                  <td>{s(cmp.before.firstRebirth)}</td>
                  <td>{s(cmp.after.firstRebirth)}</td>
                  <td>{delta(cmp.before.firstRebirth, cmp.after.firstRebirth)}</td>
                </tr>
                <tr data-testid="whatif-buy">
                  <td className="l">{t('whatif.row.buy', { f: nameOf(spec.facilityId) })}</td>
                  <td>{cmp.before.buyTime === null ? t('sim.never') : s(cmp.before.buyTime)}</td>
                  <td>{cmp.after.buyTime === null ? t('sim.never') : s(cmp.after.buyTime)}</td>
                  <td>{delta(cmp.before.buyTime, cmp.after.buyTime)}</td>
                </tr>
                <tr data-testid="whatif-wait">
                  <td className="l">{t('whatif.row.wait', { f: nameOf(spec.facilityId) })}</td>
                  <td>{s(cmp.before.waitBefore)}</td>
                  <td>{s(cmp.after.waitBefore)}</td>
                  <td>{delta(cmp.before.waitBefore, cmp.after.waitBefore)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="whatif-order" data-testid="whatif-order">
            <span className="muted small">{t('whatif.row.order')}</span>
            {cmp.orderChanged ? (
              <>
                <span data-testid="whatif-diff">
                  {t('whatif.firstDiff', {
                    n: cmp.firstDifference! + 1,
                    a: cmp.before.order[cmp.firstDifference!] ? step(cmp.before.order[cmp.firstDifference!]!) : t('whatif.noPurchase'),
                    b: cmp.after.order[cmp.firstDifference!] ? step(cmp.after.order[cmp.firstDifference!]!) : t('whatif.noPurchase'),
                  })}
                </span>
                <span>
                  {t('whatif.col.before', { p: money(spec.originalPrice, unit) })}: {order(cmp.before.order, cmp.firstDifference!)}
                </span>
                <span>
                  {t('whatif.col.after', { p: money(spec.price, unit) })}: {order(cmp.after.order, cmp.firstDifference!)}
                </span>
              </>
            ) : (
              <span>
                {order(cmp.after.order)} · {t('whatif.orderSame')}
              </span>
            )}
          </div>
          {cmp.orderChanged && (
            <p className="note warn" data-testid="whatif-order-changed">
              {t('whatif.orderChanged')}
            </p>
          )}
          {cmp.stopsBuying && (
            <p className="note warn" data-testid="whatif-stops">
              {t('whatif.stops', { f: nameOf(spec.facilityId) })}
            </p>
          )}
          {cmp.startsBuying && (
            <p className="note" data-testid="whatif-starts">
              {t('whatif.starts', { f: nameOf(spec.facilityId) })}
            </p>
          )}
          {trial && !trial.summary.goalReached && trial.summary.endReason !== 'goal-reached' && (
            <p className="small muted">{t('whatif.endReason', { reason: t(`reason.${trial.summary.endReason}` as DictKey) })}</p>
          )}
        </div>
      )}
    </div>
  );
}
