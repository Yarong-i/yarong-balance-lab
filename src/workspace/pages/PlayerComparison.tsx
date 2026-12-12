/**
 * Play results → "Compare players" (P3.3): the players' engine results side by side against a chosen baseline.
 * Only facts from the results are described; nothing is judged as too big or fine, no cause is inferred when
 * several settings differ, and times that were not reached are never estimated or shown as 0.
 */
import { useState, type ReactNode } from 'react';
import type { EconomyModel, SimulationResult } from '../../engine/index.ts';
import { useStore, useT, type T } from '../context.tsx';
import type { DictKey } from '../i18n.ts';
import { withJosa } from '../locale.ts';
import type { PlayerType, ProjectDoc } from '../model/project.ts';
import { effectiveMultiplier } from '../model/problem.ts';
import { cycleGaps, cycleRatioSpread, facilityGaps, factsOf, identicalFacts, orderDiff, ratio, settingsDiff, type OrderItem, type PlayerFacts, type Ratio } from '../playerCompare.ts';
import { minus, num, pct, secs, signedDelta, unitSuffix, type Precision } from '../format.ts';
import { Btn, PanelHead, Seg } from '../ui/controls.tsx';
import { DASHES, DotRowsChart, GroupBarChart, IncomeChart, SERIES, SHAPES } from '../ui/charts.tsx';

/** Most rows / categories drawn in one chart or table (the rest is summarised). */
const MAX_CYCLES_CHART = 30;
const MAX_FACILITY_ROWS = 40;
const MAX_TABLE_ROWS = 300;
const MAX_MARKS = 200;

const close = (x: number, y: number) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));

/**
 * `run` is the model and players the shown results were computed from. When the results are outdated (settings
 * changed since), settings sentences and the goal count come from that run, never from the current project (P5.1).
 */
export function PlayerComparison(props: { project: ProjectDoc; results: Record<string, SimulationResult> | null; run: { model: EconomyModel; players: PlayerType[] } | null; stale: boolean; prec: Precision }) {
  const store = useStore();
  const { t, lang } = useT();
  const { project, results, prec } = props;
  const model = project.model;
  const runModel = props.run?.model ?? model;
  /** the player's settings as computed (current name) */
  const asRun = (p: PlayerType): PlayerType => ({ ...(props.run?.players.find((x) => x.id === p.id) ?? p), name: p.name });
  /** why a player has no result: not part of that run (added later) or excluded for invalid settings */
  const missing = (p: PlayerType) => (props.run && !props.run.players.some((x) => x.id === p.id) ? t('compare.notRun') : t('sim.playerInvalidShort'));
  const players = project.players;
  const [focus, setFocus] = useState<string | null>(null);

  if (players.length < 2)
    return (
      <div className="note" data-testid="compare-need-players">
        <p>{t('compare.needTwo')}</p>
        <Btn small icon="users" testId="compare-go-players" onClick={() => store.setPage('players')}>
          {t('page.players')}
        </Btn>
      </div>
    );

  const wanted = project.ui.compareIds ?? players.map((p) => p.id);
  const sel = players.filter((p) => wanted.includes(p.id));
  const base = sel.find((p) => p.id === project.ui.compareBaseId) ?? sel[0] ?? null;
  const others = sel.filter((p) => p !== base);
  const index = new Map(players.map((p, i) => [p.id, i]));
  const color = (p: PlayerType) => SERIES[index.get(p.id)! % SERIES.length]!;
  const dash = (p: PlayerType) => DASHES[index.get(p.id)! % DASHES.length]!;
  const shape = (p: PlayerType) => SHAPES[index.get(p.id)! % SHAPES.length]!;
  const facts = new Map(sel.map((p) => [p.id, results?.[p.id] ? factsOf(results[p.id]!) : null]));
  const s = (x: number | null) => secs(x, lang, prec);
  const sec = t('sec');

  const toggle = (id: string, on: boolean) => {
    const next = players.filter((p) => (p.id === id ? on : sel.includes(p))).map((p) => p.id);
    store.setUi({ compareIds: next });
  };

  const picker = (
    <section className="panel pad compare-picker" data-testid="compare-picker">
      <div className="compare-picker-row">
        <fieldset className="compare-pick">
          <legend className="label-line">{t('compare.pick')}</legend>
          {players.map((p) => (
            <label key={p.id} className="check">
              <input type="checkbox" checked={sel.includes(p)} data-testid={`compare-pick-${p.id}`} onChange={(e) => toggle(p.id, e.target.checked)} />
              <Marker color={color(p)} shape={shape(p)} />
              {p.name}
            </label>
          ))}
        </fieldset>
        <label className="label compare-base">
          <span className="label-line">{t('compare.base')}</span>
          <select value={base?.id ?? ''} data-testid="compare-base" disabled={sel.length < 2} onChange={(e) => store.setUi({ compareBaseId: e.target.value })}>
            {sel.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="small muted">{t('compare.formula')}</p>
    </section>
  );

  if (sel.length < 2 || !base)
    return (
      <div className="stack" data-testid="player-compare">
        {picker}
        <p className="note warn" data-testid="compare-pick-two">
          {t('compare.pickTwo')}
        </p>
      </div>
    );
  if (!results) return <div className="stack" data-testid="player-compare">{picker}</div>;

  const fb = facts.get(base.id) ?? null;
  const focusPlayer = others.find((p) => p.id === focus) ?? others[0]!;
  const valid = sel.filter((p) => facts.get(p.id) && !facts.get(p.id)!.error);

  // ── charts data (display only) ──────────────────────────────────────────
  const incomeSeries = valid.map((p) => {
    const r = results[p.id]!;
    const pts = r.incomeSeries ?? [];
    const end = r.summary.totalSeconds;
    // income is constant until the player's own run ends; never drawn past that point
    const last = pts[pts.length - 1];
    const points = last && last.time < end ? [...pts, { time: end, incomePerSecond: last.incomePerSecond }] : pts;
    return { key: p.id, name: p.name, points, color: color(p), dash: dash(p) };
  });
  const allMarks = valid.flatMap((p) => results[p.id]!.summary.rebirths.map((c) => ({ x: c.endTime, color: color(p), dash: dash(p) || '3 4' })));
  const marks = allMarks.length <= MAX_MARKS ? allMarks : [];
  const maxCycles = Math.max(0, ...valid.map((p) => facts.get(p.id)!.cycles.length));
  const cycleRows = Array.from({ length: Math.min(maxCycles, MAX_CYCLES_CHART) }, (_, i) => ({
    cycle: t('sim.cycleN', { n: i + 1 }),
    ...Object.fromEntries(valid.map((p) => [p.id, facts.get(p.id)!.cycles[i] ?? null])),
  }));
  const boughtIds = model.facilities.map((f) => f.id).filter((id) => valid.some((p) => facts.get(p.id)!.firstBuy[id] != null));
  const name = (id: string) => model.facilities.find((f) => f.id === id)?.name ?? id;
  const dotRows = boughtIds.slice(0, MAX_FACILITY_ROWS).map(name);

  return (
    <div className="stack" data-testid="player-compare">
      {picker}
      {props.stale && (
        <p className="note warn" data-testid="compare-stale">
          {t('insight.stale')}
        </p>
      )}
      <div className={`stack ${props.stale ? 'is-stale' : ''}`}>
        {/* summary */}
        <section className="panel" data-testid="compare-summary">
          <PanelHead title={t('compare.summary')} />
          <div className="insight-body compare-pairs">
            {others.map((p) => (
              <div key={p.id} className="compare-pair" data-testid={`compare-pair-${p.id}`}>
                <h3>
                  <Marker color={color(p)} shape={shape(p)} /> {t('compare.pairTitle', { b: p.name, a: base.name })}
                </h3>
                <ul>
                  {pairLines(t, lang, runModel, asRun(base), asRun(p), fb, facts.get(p.id) ?? null, s, missing).map((l, i) => (
                    <li key={i} data-testid={l.id ? `compare-line-${l.id}` : undefined}>
                      {l.text}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {sel
              .filter((p) => p.strategy.type === 'random')
              .map((p) => (
                <p key={p.id} className="small muted" data-testid={`compare-random-${p.id}`}>
                  {t('compare.random', { p: p.name, seed: p.seed })}
                </p>
              ))}
          </div>
        </section>

        {/* key results */}
        <section className="panel clip-children">
          <PanelHead title={t('compare.metrics')} />
          <div className="table-wrap">
            <table className="compare-table" data-testid="compare-table">
              <thead>
                <tr>
                  <th className="l" />
                  {sel.map((p) => (
                    <th key={p.id}>
                      <span className="row compare-head">
                        <Marker color={color(p)} shape={shape(p)} />
                        {p.name}
                        {p === base && <span className="tag gray">{t('compare.baseTag')}</span>}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metricRows(t, runModel.base.targetRebirths).map((m) => (
                  <tr key={m.key} data-testid={`compare-row-${m.key}`}>
                    <td className="l">{m.label}</td>
                    {sel.map((p) => {
                      const f = facts.get(p.id) ?? null;
                      if (!f || f.error)
                        return (
                          <td key={p.id}>
                            <span className="tag err">{f ? t(`reason.${f.endReason}` as DictKey) : missing(p)}</span>
                          </td>
                        );
                      const v = m.get(f);
                      const shown = v === null ? <span className="muted">{m.reach ? t('impact.notReached') : '—'}</span> : m.time ? s(v) : num(v, 0);
                      const bv = fb && !fb.error ? m.get(fb) : null;
                      return (
                        <td key={p.id}>
                          <div>{shown}</div>
                          {p !== base && fb && !fb.error && <div className="small muted compare-delta">{deltaText(t, ratio(bv, v), m.time, m.reach, sec)}</div>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* charts */}
        <section className="panel">
          <div className="panel-head">
            <h2>{t('compare.chart.income')}</h2>
          </div>
          <p className="panel-sub">{marks.length || !allMarks.length ? t('compare.chart.incomeNote') : t('compare.chart.incomeNoteNoMarks')}</p>
          <IncomeChart series={incomeSeries} marks={marks} xLabel={t('sim.time')} yLabel={t('unitCps')} unit={unitSuffix(t('unitCps'))} xUnit={unitSuffix(sec)} testId="compare-income" />
        </section>
        <div className="two result-tables">
          <section className="panel">
            <div className="panel-head">
              <h2>{t('compare.chart.cycles')}</h2>
            </div>
            <p className="panel-sub">{maxCycles > MAX_CYCLES_CHART ? t('compare.chart.cyclesMore', { n: MAX_CYCLES_CHART, total: maxCycles }) : t('compare.chart.cyclesNote')}</p>
            {cycleRows.length ? (
              <GroupBarChart data={cycleRows} category="cycle" bars={valid.map((p) => ({ key: p.id, name: p.name, color: color(p) }))} unit={unitSuffix(sec)} format={(v) => num(v, 1)} testId="compare-cycles" />
            ) : (
              <p className="pad muted">{t('sim.noRebirth')}</p>
            )}
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2>{t('compare.chart.firstBuy')}</h2>
            </div>
            <p className="panel-sub">{boughtIds.length > MAX_FACILITY_ROWS ? t('compare.chart.firstBuyMore', { n: MAX_FACILITY_ROWS, total: boughtIds.length }) : t('compare.chart.firstBuyNote')}</p>
            {dotRows.length ? (
              <DotRowsChart
                rows={dotRows}
                series={valid.map((p) => ({
                  key: p.id,
                  name: p.name,
                  color: color(p),
                  points: boughtIds
                    .slice(0, MAX_FACILITY_ROWS)
                    .filter((id) => facts.get(p.id)!.firstBuy[id] != null)
                    .map((id) => ({ row: name(id), x: facts.get(p.id)!.firstBuy[id]! })),
                }))}
                unit={unitSuffix(sec)}
                xLabel={t('sim.time')}
                testId="compare-firstbuy"
              />
            ) : (
              <p className="pad muted">{t('compare.noPurchases')}</p>
            )}
          </section>
        </div>

        {/* gaps */}
        <section className="panel clip-children" data-testid="compare-gaps">
          <div className="panel-head">
            <h2>{t('compare.gaps')}</h2>
            {others.length > 1 && (
              <Seg ariaLabel={t('compare.gapsWith')} value={focusPlayer.id} testId="compare-focus" options={others.map((p) => ({ value: p.id, label: p.name }))} onChange={setFocus} />
            )}
          </div>
          <Gaps t={t} lang={lang} model={model} a={base} b={focusPlayer} fa={fb} fb={facts.get(focusPlayer.id) ?? null} s={s} />
        </section>
      </div>
    </div>
  );
}

function Marker({ color, shape }: { color: string; shape: string }) {
  const d: Record<string, ReactNode> = {
    circle: <circle cx="6" cy="6" r="4.5" />,
    square: <rect x="1.5" y="1.5" width="9" height="9" />,
    triangle: <path d="M6 1 11 10.5H1Z" />,
    diamond: <path d="M6 .5 11.5 6 6 11.5.5 6Z" />,
    cross: <path d="M4.5 1h3v3.5H11v3H7.5V11h-3V7.5H1v-3h3.5Z" />,
    star: <path d="m6 .8 1.6 3.4 3.7.4-2.8 2.5.8 3.7L6 9 2.7 10.8l.8-3.7L.7 4.6l3.7-.4Z" />,
  };
  return (
    <svg className="marker" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill={color}>
      {d[shape] ?? d['circle']}
    </svg>
  );
}

interface MetricRow {
  key: string;
  label: string;
  time: boolean;
  /** a time to reach something: missing means "not reached", and base ÷ other is a speed */
  reach: boolean;
  get: (f: PlayerFacts) => number | null;
}
function metricRows(t: T, target: number): MetricRow[] {
  return [
    { key: 'first', label: t('sim.firstRebirth'), time: true, reach: true, get: (f) => f.firstRebirth },
    { key: 'goal', label: t('compare.m.goal', { n: target }), time: true, reach: true, get: (f) => f.goalTime },
    { key: 'purchaseWait', label: t('metric.maxPurchaseWait'), time: true, reach: false, get: (f) => f.maxPurchaseWait },
    { key: 'rebirthWait', label: t('metric.maxRebirthWait'), time: true, reach: false, get: (f) => f.maxRebirthWait },
    { key: 'purchases', label: t('sim.purchases'), time: false, reach: false, get: (f) => f.purchaseCount },
    { key: 'rebirths', label: t('compare.m.rebirths'), time: false, reach: false, get: (f) => f.rebirthCount },
  ];
}

/** "+10.00 s · −50% · 2× speed" against the baseline, or why it cannot be computed. */
function deltaText(t: T, r: Ratio, time: boolean, reach: boolean, sec: string): string {
  if (r.diff === null) return t('compare.notComparable');
  const d = time ? signedDelta(r.diff, unitSuffix(sec), true) : `${r.diff > 0 ? '+' : ''}${minus(num(r.diff, 0))}`;
  if (!time) return d;
  if (r.issue === 'zero') return `${d} · ${t('compare.zero')}`;
  return reach ? `${d} · ${pct(r.rate)} · ${t('compare.speed', { x: num(r.speed, 2) })}` : `${d} · ${pct(r.rate)}`;
}

const strategyName = (t: T, p: PlayerType) => t(`strategy.${p.strategy.type}` as DictKey);

function pairLines(
  t: T,
  lang: 'ko' | 'en',
  model: ProjectDoc['model'],
  a: PlayerType,
  b: PlayerType,
  fa: PlayerFacts | null,
  fb: PlayerFacts | null,
  s: (x: number | null) => string,
  missing: (p: PlayerType) => string,
): Array<{ text: string; id?: string }> {
  const lines: Array<{ text: string; id?: string }> = [];
  const ma = effectiveMultiplier(model, a);
  const mb = effectiveMultiplier(model, b);
  const sd = settingsDiff({ multiplier: ma, strategy: a.strategy, seed: a.seed }, { multiplier: mb, strategy: b.strategy, seed: b.seed });
  const mult = { ma: num(ma, 6), mb: num(mb, 6) };
  const strat = { sa: strategyName(t, a), sb: sd.strategy && a.strategy.type === b.strategy.type ? t('compare.planDiffers', { s: strategyName(t, b) }) : strategyName(t, b) };
  lines.push({
    id: 'cause',
    text: sd.multiplier && sd.strategy ? t('compare.cause.both', { ma: mult.ma, mb: mult.mb, sa: strat.sa, sb: strat.sb }) : sd.multiplier ? t('compare.cause.mult', mult) : sd.strategy ? t('compare.cause.strategy', strat) : sd.seed ? t('compare.cause.seed', { sa: a.seed, sb: b.seed }) : t('compare.cause.same'),
  });
  if (!fa || !fb || fa.error || fb.error) {
    for (const [p, f] of [
      [a, fa],
      [b, fb],
    ] as const)
      if (!f || f.error) lines.push({ id: 'error', text: t('compare.error', { p: p.name, reason: f ? t(`reason.${f.endReason}` as DictKey) : missing(p) }) });
    return lines;
  }
  if (identicalFacts(fa, fb)) {
    lines.push({ id: 'identical', text: t('compare.identical') });
    return lines;
  }
  const at = withJosa(a.name, 'topic', lang);
  const bt = withJosa(b.name, 'topic', lang);
  const aw = withJosa(a.name, 'with', lang);
  const reason = (f: PlayerFacts) => t(`reason.${f.endReason}` as DictKey);

  // first rebirth
  const first = ratio(fa.firstRebirth, fb.firstRebirth);
  if (first.diff !== null) {
    const d = first.diff;
    lines.push({
      id: 'first',
      text: close(fa.firstRebirth!, fb.firstRebirth!)
        ? t('compare.first.same', { bt, aw, t: s(fa.firstRebirth) })
        : t(d < 0 ? 'compare.first.earlier' : 'compare.first.later', { bt, a: a.name, d: s(Math.abs(d)) }),
    });
  } else if (fa.firstRebirth !== null) lines.push({ id: 'first', text: t('compare.first.onlyA', { bt, at, reason: reason(fb), t: s(fa.firstRebirth) }) });
  else if (fb.firstRebirth !== null) lines.push({ id: 'first', text: t('compare.first.onlyB', { bt, at, reason: reason(fa), t: s(fb.firstRebirth) }) });
  else lines.push({ id: 'first', text: t('compare.first.neither') });

  // rebirth goal
  const n = model.base.targetRebirths;
  const goal = ratio(fa.goalTime, fb.goalTime);
  if (goal.diff !== null) {
    if (close(fa.goalTime!, fb.goalTime!)) lines.push({ id: 'goal', text: t('compare.goal.same', { n, t: s(fa.goalTime) }) });
    else if (goal.issue === 'zero') lines.push({ id: 'goal', text: t('compare.goal.zero', { n, ta: s(fa.goalTime), tb: s(fb.goalTime) }) });
    else
      lines.push({
        id: 'goal',
        text: t(goal.diff < 0 ? 'compare.goal.shorter' : 'compare.goal.longer', { n, p: `${num(Math.abs(goal.rate!) * 100, 2)}%`, ta: s(fa.goalTime), tb: s(fb.goalTime), x: num(goal.speed, 2) }),
      });
  } else if (fa.goalTime !== null) lines.push({ id: 'goal', text: t('compare.goal.onlyA', { n, bt, at, reason: reason(fb), k: fb.rebirthCount, t: s(fa.goalTime) }) });
  else if (fb.goalTime !== null) lines.push({ id: 'goal', text: t('compare.goal.onlyB', { n, bt, at, reason: reason(fa), k: fa.rebirthCount, t: s(fb.goalTime) }) });
  else lines.push({ id: 'goal', text: t('compare.goal.neither', { n, a: a.name, b: b.name, ka: fa.rebirthCount, kb: fb.rebirthCount }) });

  // purchase order
  const o = orderDiff(fa.order, fb.order);
  lines.push({
    id: 'order',
    text:
      o.kind === 'same'
        ? o.length
          ? t('compare.order.same')
          : t('compare.order.none')
        : o.kind === 'diff'
          ? t('compare.order.diff', { n: o.index + 1 })
          : o.index === 0
            ? t('compare.order.onlyOne', { p: o.longer === 'a' ? a.name : b.name })
            : t('compare.order.prefix', { n: o.index, longer: o.longer === 'a' ? a.name : b.name }),
  });
  return lines;
}

function Gaps(props: { t: T; lang: 'ko' | 'en'; model: ProjectDoc['model']; a: PlayerType; b: PlayerType; fa: PlayerFacts | null; fb: PlayerFacts | null; s: (x: number | null) => string }) {
  const { t, model, a, b, fa, fb, s } = props;
  const sec = unitSuffix(t('sec'));
  if (!fa || !fb || fa.error || fb.error) return <p className="pad muted">{t('compare.gapsUnavailable')}</p>;
  const name = (id: string) => model.facilities.find((f) => f.id === id)?.name ?? id;
  const item = (x: OrderItem) => `${name(x.facilityId)}${x.level > 1 ? ` Lv ${x.level}` : ''}`;
  const o = orderDiff(fa.order, fb.order);
  const fg = facilityGaps(
    fa,
    fb,
    model.facilities.map((f) => f.id),
  );
  const cg = cycleGaps(fa, fb);
  const spread = cycleRatioSpread(cg);
  const x = (v: number | null) => (v === null ? '—' : t('compare.times', { x: num(v, 3) }));
  const head = (label: string) => (
    <thead>
      <tr>
        <th className="l">{label}</th>
        <th>{a.name}</th>
        <th>{b.name}</th>
        <th>{t('compare.col.diff')}</th>
        <th>{t('compare.col.ratio')}</th>
      </tr>
    </thead>
  );
  return (
    <div className="insight-body compare-gaps">
      <p data-testid="compare-gap-order">
        {o.kind === 'same'
          ? o.length
            ? t('compare.order.same')
            : t('compare.order.none')
          : o.kind === 'diff'
            ? t('compare.order.detail', { n: o.index + 1, cycle: o.a.cycle === o.b.cycle ? t('sim.cycleN', { n: o.a.cycle }) : `${t('sim.cycleN', { n: o.a.cycle })} / ${t('sim.cycleN', { n: o.b.cycle })}`, a: `${a.name}: ${item(o.a)}`, b: `${b.name}: ${item(o.b)}` })
            : o.index === 0
              ? t('compare.order.onlyOne', { p: o.longer === 'a' ? a.name : b.name })
              : t('compare.order.prefix', { n: o.index, longer: o.longer === 'a' ? a.name : b.name })}
      </p>

      <h3>{t('compare.gap.facilities')}</h3>
      {fg.largest && (
        <p data-testid="compare-gap-largest">
          {t('compare.gap.largest', { f: name(fg.largest.facilityId), d: signedDelta(fg.largest.diff, sec, true) })}
        </p>
      )}
      {fg.both.length > 0 && (
        <div className="table-wrap limit">
          <table data-testid="compare-gap-facilities">
            {head(t('economy.facility'))}
            <tbody>
              {fg.both.slice(0, MAX_TABLE_ROWS).map((g) => (
                <tr key={g.facilityId} className={fg.largest?.facilityId === g.facilityId ? 'highlight' : ''}>
                  <td className="l">{name(g.facilityId)}</td>
                  <td>{s(g.a)}</td>
                  <td>{s(g.b)}</td>
                  <td>{signedDelta(g.diff, sec, true)}</td>
                  <td>{x(g.ratio)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {fg.both.length > MAX_TABLE_ROWS && <p className="details">{t('compare.truncated', { n: MAX_TABLE_ROWS, total: fg.both.length })}</p>}
      {(fg.onlyA.length > 0 || fg.onlyB.length > 0) && (
        <div className="compare-only" data-testid="compare-gap-only">
          <h3>{t('compare.gap.onlyOne')}</h3>
          {fg.onlyA.length > 0 && <p>{t('compare.gap.onlyBy', { p: a.name, list: fg.onlyA.map(name).join(', ') })}</p>}
          {fg.onlyB.length > 0 && <p>{t('compare.gap.onlyBy', { p: b.name, list: fg.onlyB.map(name).join(', ') })}</p>}
        </div>
      )}

      <h3>{t('compare.gap.cycles')}</h3>
      {cg.length === 0 ? (
        <p className="muted">{t('sim.noRebirth')}</p>
      ) : (
        <>
          <div className="table-wrap limit">
            <table data-testid="compare-gap-cycles">
              {head(t('sim.cycle'))}
              <tbody>
                {cg.slice(0, MAX_TABLE_ROWS).map((g) => (
                  <tr key={g.cycle}>
                    <td className="l">{t('sim.cycleN', { n: g.cycle })}</td>
                    <td>{g.a === null ? <span className="muted">{t('impact.notReached')}</span> : s(g.a)}</td>
                    <td>{g.b === null ? <span className="muted">{t('impact.notReached')}</span> : s(g.b)}</td>
                    <td>{g.diff === null ? '—' : signedDelta(g.diff, sec, true)}</td>
                    <td>{g.ratio === null ? '—' : `${x(g.ratio)} (${pct(g.rate)})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cg.length > MAX_TABLE_ROWS && <p className="details">{t('compare.truncated', { n: MAX_TABLE_ROWS, total: cg.length })}</p>}
          {spread && (
            <p data-testid="compare-gap-ratio">
              {spread.constant
                ? spread.diffsDiffer
                  ? t('compare.gap.ratioConst', { r: num(spread.min, 3) })
                  : t('compare.gap.ratioSame', { r: num(spread.min, 3) })
                : t('compare.gap.ratioRange', { min: num(spread.min, 3), max: num(spread.max, 3) })}
            </p>
          )}
          <p className="small muted">{t('compare.gap.absRel')}</p>
        </>
      )}
    </div>
  );
}
