/** Auto-balancing: variables, targets, run conditions, live progress, and the verdict of the last run. */
import { useMemo } from 'react';
import { detectConflicts, readValue, validateProblem, type VariableSpec } from '../../../optimizer/index.ts';
import { useProject, useRunner, useStore, useT } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { buildProblem, countCombinations, runStatus } from '../../model/problem.ts';
import { conflictText, modelIssues, problemIssue } from '../../issues.ts';
import { metricLabel, metricUnit, varLabel, varUnit } from '../../labels.ts';
import { num, signed, signedDelta } from '../../format.ts';
import { Btn, Heading, Metric } from '../../ui/controls.tsx';
import { ResultPanel } from './ResultPanel.tsx';
import { RunPanel } from './RunPanel.tsx';
import { TargetsPanel } from './TargetsPanel.tsx';
import { VariablesPanel } from './VariablesPanel.tsx';

/**
 * An enabled variable whose current value is not one of its allowed values (outside min–max, or a fraction on an
 * integer grid). The optimizer would then start from the nearest allowed value and report it as the original, so
 * every "before" number would describe a setting the project doesn't have: the run is blocked instead (P5.1).
 */
export function outsideVariable(p: Pick<ProjectDoc, 'model' | 'optimizer'>): { v: VariableSpec; now: number } | null {
  for (const v of p.optimizer.variables) {
    if (!v.enabled) continue;
    let now: number;
    try {
      now = readValue(p.model, v.target);
    } catch {
      continue;
    }
    if (now < v.min - 1e-12 || now > v.max + 1e-12 || (v.integer && !Number.isInteger(now))) return { v, now };
  }
  return null;
}

export function OptimizerPage() {
  const store = useStore();
  const p = useProject();
  const { t } = useT();
  const { state } = useRunner();
  const mIssues = useMemo(() => modelIssues(p.model), [p.model]);
  const problem = useMemo(() => buildProblem(p.model, p.players, p.optimizer), [p.model, p.players, p.optimizer]);
  const issues = useMemo(() => (mIssues.all.length ? [] : validateProblem(problem)), [problem, mIssues]);
  const conflicts = useMemo(() => (mIssues.all.length || issues.length ? [] : detectConflicts(problem)), [problem, issues, mIssues]);
  const combos = useMemo(() => (mIssues.all.length ? null : countCombinations(problem)), [problem, mIssues]);

  const enabled = p.optimizer.variables.filter((v) => v.enabled).length;
  const outside = mIssues.all.length ? null : outsideVariable(p);
  const blocked = mIssues.all.length
    ? t('opt.blocked.model')
    : enabled === 0
      ? t('opt.blocked.noVars')
      : p.optimizer.targets.length === 0
        ? t('opt.blocked.noTargets')
        : issues.length
          ? t('opt.blocked.issues', { n: issues.length })
          : outside
            ? t('opt.blocked.outside', { v: varLabel(outside.v.target, p.model, t), now: num(outside.now, 6), min: num(outside.v.min, 6), max: num(outside.v.max, 6) })
            : null;

  const run = p.run;
  const status = run ? runStatus(p, run) : null;
  const otherIssues = issues.filter((i) => !/^(variables|targets)\[/.test(i.path));
  const ctx = { model: p.model, variables: p.optimizer.variables, targets: p.optimizer.targets, players: p.players };

  return (
    <>
      <Heading title={t('page.optimizer')} desc={t('opt.desc')}>
        {run && (
          <Btn icon="compare" onClick={() => store.setPage('compare')} testId="to-compare">
            {t('opt.toCompare')}
          </Btn>
        )}
      </Heading>

      {run && <SummaryCards />}
      {run && status && status.kind !== 'fresh' && (
        <div className={`note ${status.kind === 'applied' ? 'ok' : 'warn'} banner`} data-testid="opt-stale">
          {status.kind === 'applied' ? (
            t('opt.applied')
          ) : (
            <>
              <strong>{t('opt.stale')}</strong> {status.modelChanged && t('opt.staleModel')} {status.setupChanged && t('opt.staleSetup')}
            </>
          )}
        </div>
      )}
      {state.status === 'running' && state.projectId === p.id && run && <p className="note banner">{t('opt.runningKeep')}</p>}

      <div className="layout">
        <div className="stack">
          {mIssues.all.length > 0 && (
            <div className="note err">
              {t('opt.blocked.model')}{' '}
              <Btn small icon="network" onClick={() => store.setPage('economy')}>
                {t('page.economy')}
              </Btn>
            </div>
          )}
          <VariablesPanel project={p} issues={issues} />
          <TargetsPanel project={p} issues={issues} />
          {otherIssues.length > 0 && (
            <div className="note err" data-testid="opt-issues">
              <strong>{t('opt.issues')}</strong>
              <ul>
                {otherIssues.map((i, k) => {
                  const x = problemIssue(i, ctx, t);
                  return (
                    <li key={k}>
                      <strong>{x.label}</strong>: {x.text}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {conflicts.length > 0 && (
            <div className="note err" data-testid="opt-conflicts">
              <strong>{t('opt.conflicts')}</strong>
              <ul>
                {conflicts.map((c, k) => (
                  <li key={k}>{conflictText(c, ctx, t)}</li>
                ))}
              </ul>
            </div>
          )}
          {run ? <ResultPanel run={run} /> : <p className="panel pad muted">{t('opt.noResult')}</p>}
        </div>
        <RunPanel project={p} combos={combos} blocked={blocked} />
      </div>
    </>
  );
}

/** Design header cards: first target before / after, first changed variable. */
function SummaryCards() {
  const p = useProject();
  const { t } = useT();
  const run = p.run!;
  const r = run.result;
  const model = run.snapshot.model;
  const tg = run.problem.targets[0];
  const o = tg ? r.original?.evaluation.targets.find((x) => x.targetId === tg.id) : undefined;
  const b = tg ? r.best?.evaluation.targets.find((x) => x.targetId === tg.id) : undefined;
  const ch = r.changes.find((c) => c.changed) ?? r.changes[0];
  const spec = ch ? run.problem.variables.find((v) => v.id === ch.variableId) : undefined;
  const val = (x: typeof o) => (x && x.status === 'ok' ? num(x.value, 2) : '—');
  const unit = tg ? metricUnit(tg.metric, t) : '';
  return (
    <div className="stats summary-cards" data-testid="opt-cards">
      <Metric
        icon="clock"
        label={tg ? `${t('opt.before')} · ${metricLabel(tg.metric, model, t)}` : t('opt.before')}
        value={val(o)}
        unit={unit}
        detail={o && o.status !== 'ok' ? t(`opt.tstatus.${o.status}` as DictKey) : t('cmp.original')}
      />
      <Metric
        icon="target"
        feature
        label={tg ? `${t('opt.after')} · ${metricLabel(tg.metric, model, t)}` : t('opt.after')}
        value={val(b)}
        unit={unit}
        detail={o?.status === 'ok' && b?.status === 'ok' ? t('opt.vsOriginal', { d: signedDelta(b.value! - o.value!, unit, unit === t('sec')) }) : t(`state.${r.outcome}` as DictKey)}
        testId="card-after"
      />
      <Metric
        icon="coin"
        label={spec ? `${varLabel(spec.target, model, t)} · ${t('opt.after')}` : t('opt.changes')}
        value={ch ? num(ch.recommended, 6) : '—'}
        unit={spec ? varUnit(spec.target, t) : ''}
        detail={ch ? (ch.changed ? t('opt.vsOriginal', { d: signed(ch.recommended - ch.original, 6) }) : t('opt.unchanged')) : undefined}
        testId="card-var"
      />
    </div>
  );
}
