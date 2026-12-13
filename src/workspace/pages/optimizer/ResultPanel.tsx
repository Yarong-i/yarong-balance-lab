/** Finished run: verdict (all P1.5 outcomes), per-target status, changes, top 5, loss chart, diagnostics. */
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { CandidateResult, Outcome, TargetResult } from '../../../optimizer/index.ts';
import { useT, type T } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import type { StoredRun } from '../../model/project.ts';
import { candidatesOf } from '../../model/problem.ts';
import { conflictText, problemIssue } from '../../issues.ts';
import { conditionText, metricLabel, metricUnit, varLabel, varUnit } from '../../labels.ts';
import { dateTime, duration, num } from '../../format.ts';
import { PanelHead } from '../../ui/controls.tsx';
import { NEW } from '../../ui/charts.tsx';

export const OUTCOME_TONE: Record<Outcome, 'ok' | 'warn' | 'err' | 'gray'> = {
  'optimal-in-space': 'ok',
  'targets-met': 'ok',
  'best-found': 'ok',
  'not-found': 'warn',
  'infeasible-in-space': 'err',
  inconclusive: 'warn',
  'infeasible-targets': 'err',
  none: 'gray',
};

export function targetValueText(r: TargetResult | undefined, unit: string, t: T): string {
  if (!r) return '—';
  if (r.status === 'ok') return `${num(r.value, 4)}${unit ? ` ${unit}` : ''}`;
  return t(`opt.tstatus.${r.status}` as DictKey);
}

export function MetBadge({ r, t }: { r: TargetResult | undefined; t: T }) {
  if (!r) return <span className="tag gray">—</span>;
  return <span className={`tag ${r.satisfied ? 'ok' : 'err'}`}>{r.satisfied ? t('opt.met') : t('opt.unmet')}</span>;
}

export function ResultPanel({ run }: { run: StoredRun }) {
  const { t, lang } = useT();
  const r = run.result;
  const model = run.snapshot.model;
  const players = run.snapshot.players;
  const specs = new Map(run.problem.variables.map((v) => [v.id, v]));
  const orig = new Map((r.original?.evaluation.targets ?? []).map((x) => [x.targetId, x]));
  const best = new Map((r.best?.evaluation.targets ?? []).map((x) => [x.targetId, x]));
  const cands = candidatesOf(run);
  const vName = (id: string) => {
    const s = specs.get(id);
    return s ? varLabel(s.target, model, t) : id;
  };
  const names = new Map(model.facilities.map((f) => [f.id, f.name]));
  const pName = (id: string) => players.find((p) => p.id === id)?.name ?? id;
  const d = r.diagnostics;
  const ctx = { model, variables: run.problem.variables, targets: run.problem.targets, players };
  // Without a must-meet goal, "best" only means "closest to the goals": say that, in a neutral tag.
  const noRequired = run.problem.targets.length > 0 && !run.problem.targets.some((x) => x.required);
  const neutral = noRequired && (r.outcome === 'optimal-in-space' || r.outcome === 'best-found');

  return (
    <div className="stack" data-testid="opt-result">
      <section className="panel pad fields">
        <div className="between">
          <h2>{t('opt.result')}</h2>
          <span className={`tag ${neutral ? 'gray' : OUTCOME_TONE[r.outcome]}`} data-testid="outcome">
            {neutral ? t(r.outcome === 'optimal-in-space' ? 'state.closest.all' : 'state.closest.tried') : t(`state.${r.outcome}` as DictKey)}
          </span>
        </div>
        {t(`state.desc.${r.outcome}` as DictKey) && <p data-testid="outcome-desc">{t(`state.desc.${r.outcome}` as DictKey)}</p>}
        {noRequired && (
          <p className="note warn" data-testid="outcome-no-required">
            {t('opt.noRequired')}
          </p>
        )}
        <p className="muted small">
          {t('opt.finished', { when: dateTime(run.finishedAt, lang), algo: t(`algo.${r.algorithm}` as DictKey), seed: r.seed })} ·{' '}
          {t('opt.evalSummary', { e: num(r.evaluations, 0), c: num(r.cacheHits, 0), ms: duration(r.elapsedMs, lang) })} · {t('opt.combos')} {num(r.totalCombinations, 0)} ·{' '}
          {t(`term.${r.terminationReason}` as DictKey)}
        </p>
        {r.errorEvaluations > 0 && <p className="note warn">{t('opt.errorEvals', { n: r.errorEvaluations })}</p>}
        {r.conflicts.length > 0 && (
          <div className="note err">
            <strong>{t('opt.conflicts')}</strong>
            <ul>
              {r.conflicts.map((c, i) => (
                <li key={i}>{conflictText(c, ctx, t)}</li>
              ))}
            </ul>
          </div>
        )}
        {r.issues.length > 0 && (
          <div className="note err">
            <strong>{t('opt.issues')}</strong>
            <ul>
              {r.issues.map((c, i) => {
                const x = problemIssue(c, ctx, t);
                return (
                  <li key={i}>
                    <strong>{x.label}</strong>: {x.text}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      <section className="panel clip-children">
        <PanelHead title={t('opt.targetsResult')} />
        <div className="table-wrap">
          <table data-testid="target-results">
            <thead>
              <tr>
                <th className="l">{t('opt.t.player')}</th>
                <th className="l">{t('opt.t.metric')}</th>
                <th>{t('opt.t.type')}</th>
                <th>{t('opt.before')}</th>
                <th>{t('opt.after')}</th>
                <th className="c">{t('opt.t.required')}</th>
                <th className="c">{t('opt.status')}</th>
              </tr>
            </thead>
            <tbody>
              {run.problem.targets.map((tg) => {
                const u = metricUnit(tg.metric, t);
                return (
                  <tr key={tg.id}>
                    <td className="l">{pName(tg.scenarioId)}</td>
                    <td className="l">{metricLabel(tg.metric, model, t)}</td>
                    <td>{conditionText(tg, t)}</td>
                    <td className="old">{targetValueText(orig.get(tg.id), u, t)}</td>
                    <td className="new">{targetValueText(best.get(tg.id), u, t)}</td>
                    <td className="c">{tg.required ? t('yes') : t('no')}</td>
                    <td className="c">
                      <MetBadge r={best.get(tg.id)} t={t} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel clip-children">
        <PanelHead title={t('opt.changes')} />
        <div className="table-wrap">
          <table data-testid="changes">
            <thead>
              <tr>
                <th className="l">{t('opt.var.target')}</th>
                <th>{t('opt.before')}</th>
                <th>{t('opt.after')}</th>
                <th>{t('cmp.change')}</th>
              </tr>
            </thead>
            <tbody>
              {r.changes.map((c) => {
                const s = specs.get(c.variableId);
                const unit = s ? varUnit(s.target, t) : '';
                return (
                  <tr key={c.variableId} className={c.changed ? 'highlight' : ''}>
                    <td className="l">{vName(c.variableId)}</td>
                    <td className="old">
                      {num(c.original, 6)} {unit}
                    </td>
                    <td className="new">
                      {num(c.recommended, 6)} {unit}
                    </td>
                    <td>{c.changed ? `${c.recommended - c.original > 0 ? '+' : ''}${num(c.recommended - c.original, 6)}` : <span className="muted">{t('opt.unchanged')}</span>}</td>
                  </tr>
                );
              })}
              {r.changes.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    {t('none')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {cands.length > 0 && (
        <section className="panel clip-children">
          <PanelHead title={t('opt.top', { n: cands.length })} />
          <div className="table-wrap">
            <table data-testid="top-candidates">
              <thead>
                <tr>
                  <th className="l">{t('opt.rank')}</th>
                  {r.variableIds.map((id) => (
                    <th key={id}>{vName(id)}</th>
                  ))}
                  <th>{t('opt.loss')}</th>
                  <th className="c">{t('cmp.requiredMet')}</th>
                </tr>
              </thead>
              <tbody>
                {cands.map((c: CandidateResult, i) => (
                  <tr key={c.key} className={i === 0 ? 'highlight' : ''}>
                    <td className="l">#{i + 1}</td>
                    {c.values.map((v, j) => (
                      <td key={j}>{num(v, 6)}</td>
                    ))}
                    <td>{num(c.evaluation.totalLoss, 6)}</td>
                    <td className="c">
                      <span className={`tag ${c.evaluation.requiredSatisfied ? 'ok' : 'err'}`}>{c.evaluation.requiredSatisfied ? t('yes') : t('no')}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {r.improvements.length > 1 && (
        <section className="panel">
          <PanelHead title={t('opt.lossChart')}>
            <small>{t('opt.lossAxisEval')}</small>
          </PanelHead>
          <div className="chart-box" data-testid="loss-chart">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={r.improvements} margin={{ top: 10, right: 16, bottom: 4, left: 4 }}>
                <CartesianGrid stroke="#2b2c36" vertical={false} />
                <XAxis dataKey="evaluations" type="number" domain={[0, 'dataMax']} stroke="#4a4b58" tick={{ fill: '#8f91a2', fontSize: 11 }} tickLine={false} />
                <YAxis stroke="#4a4b58" tick={{ fill: '#8f91a2', fontSize: 11 }} tickLine={false} width={64} tickFormatter={(v: number) => num(v, 3)} />
                <Tooltip
                  content={({ active, payload }) =>
                    active && payload?.length ? (
                      <div className="rt">
                        <div className="muted">
                          {t('opt.lossAxisEval')} {num(payload[0]!.payload.evaluations as number, 0)}
                        </div>
                        <b>
                          {t('opt.loss')} {num(payload[0]!.value as number, 6)}
                        </b>
                      </div>
                    ) : null
                  }
                />
                <Line dataKey="totalLoss" type="stepAfter" stroke={NEW} strokeWidth={2} dot={{ r: 3, fill: '#191a21', stroke: NEW }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <section className="panel pad fields" data-testid="diagnostics">
        <h2>{t('opt.diagnostics')}</h2>
        {d.atBoundary.length + d.inertFacilities.length + d.neverPurchased.length + d.noPaybackBeforeGoal.length === 0 ? (
          <p className="note ok">{t('opt.diag.none')}</p>
        ) : (
          <ul className="diag">
            {d.atBoundary.length > 0 && <li>{t('opt.diag.boundary', { list: d.atBoundary.map(vName).join(', ') })}</li>}
            {d.inertFacilities.length > 0 && <li>{t('opt.diag.inert', { list: d.inertFacilities.map((x) => names.get(x) ?? x).join(', ') })}</li>}
            {group(d.neverPurchased).map(([sid, ids]) => (
              <li key={`n${sid}`}>{t('opt.diag.never', { player: pName(sid), list: ids.map((x) => names.get(x) ?? x).join(', ') })}</li>
            ))}
            {group(d.noPaybackBeforeGoal).map(([sid, ids]) => (
              <li key={`p${sid}`}>{t('opt.diag.payback', { player: pName(sid), list: ids.map((x) => names.get(x) ?? x).join(', ') })}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function group(list: Array<{ scenarioId: string; facilityId: string }>): Array<[string, string[]]> {
  const m = new Map<string, string[]>();
  for (const x of list) m.set(x.scenarioId, [...(m.get(x.scenarioId) ?? []), x.facilityId]);
  return [...m.entries()];
}
