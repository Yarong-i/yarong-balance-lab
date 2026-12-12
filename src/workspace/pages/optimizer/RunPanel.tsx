/** Run conditions. Basic: combinations, the automatically chosen method, run / stop / progress. Advanced: method, budget, seed, GA/DE, scoring. */
import { useEffect, useState } from 'react';
import { DEFAULT_RANDOM_BUDGET, type AlgorithmType, type DifferentialSettings, type GeneticSettings } from '../../../optimizer/index.ts';
import { useRunner, useStore, useT } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import { setOptimizer } from '../../model/edit.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { effectiveAlgorithm, recommendAlgorithm } from '../../model/problem.ts';
import { duration, num } from '../../format.ts';
import { Btn, Help, TechDetails, NumberField, type NumRule } from '../../ui/controls.tsx';

const ALGOS: AlgorithmType[] = ['exhaustive', 'random', 'genetic', 'differential'];

const GA_FIELDS: Array<{ key: keyof GeneticSettings; rule: NumRule }> = [
  { key: 'populationSize', rule: { integer: true, min: 2 } },
  { key: 'generations', rule: { integer: true, min: 1 } },
  { key: 'eliteCount', rule: { integer: true, min: 0 } },
  { key: 'tournamentSize', rule: { integer: true, min: 1 } },
  { key: 'crossoverRate', rule: { min: 0, max: 1 } },
  { key: 'mutationRate', rule: { min: 0, max: 1, optional: true } },
  { key: 'patience', rule: { integer: true, min: 0 } },
];
const DE_FIELDS: Array<{ key: keyof DifferentialSettings; rule: NumRule }> = [
  { key: 'populationSize', rule: { integer: true, min: 4 } },
  { key: 'F', rule: { exclusiveMin: 0, max: 2 } },
  { key: 'CR', rule: { min: 0, max: 1 } },
  { key: 'generations', rule: { integer: true, min: 1 } },
  { key: 'patience', rule: { integer: true, min: 0 } },
];

export function RunPanel({ project, combos, blocked }: { project: ProjectDoc; combos: number | null; blocked: string | null }) {
  const store = useStore();
  const { runner, state } = useRunner();
  const { t, lang } = useT();
  const opt = project.optimizer;
  const advice = recommendAlgorithm(combos, opt.maxCombinations, opt.maxEvaluations);
  const algo = effectiveAlgorithm(opt, combos);
  const exhaustiveTooBig = algo === 'exhaustive' && combos !== null && combos > opt.maxCombinations;
  const runningHere = state.status === 'running' && state.projectId === project.id;
  const runningElsewhere = state.status === 'running' && state.projectId !== project.id;
  const set = (patch: Partial<ProjectDoc['optimizer']>, k: string | null = null) => store.edit((c) => setOptimizer(c, patch), k);
  const show = project.ui.showAdvanced;

  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!runningHere) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [runningHere]);

  const pr = state.status === 'running' || state.status === 'cancelled' ? state.progress : null;
  const mine = state.status !== 'idle' && state.projectId === project.id;
  const budgetPlaceholder = algo === 'random' ? t('opt.budgetDefault', { v: num(DEFAULT_RANDOM_BUDGET, 0) }) : t('opt.budgetUnlimited');

  return (
    <aside className="panel pad fields run-panel" data-testid="run-panel">
      <h2>{t('opt.run')}</h2>
      <div className="kv">
        <span>
          {t('opt.combos')} <Help text={t('help.combos')} label={t('opt.combos')} />
        </span>
        <b data-testid="combos">{combos === null ? t('opt.combosNA') : num(combos, 0)}</b>
      </div>
      <div className="note" data-testid="recommend">
        <strong data-testid="algo-in-use">{t('opt.autoUsing', { algo: t(`algo.plain.${algo}` as DictKey) })}</strong>
        <div>{opt.autoAlgorithm && advice ? t(`opt.recommend.${advice.reason}` as DictKey, { n: num(opt.maxCombinations, 0) }) : t('opt.manualAlgo')}</div>
      </div>
      {exhaustiveTooBig && <p className="note err">{t('opt.exhaustiveBlocked', { max: num(opt.maxCombinations, 0) })}</p>}

      <button type="button" className="btn small plain-toggle" aria-expanded={show} onClick={() => store.setUi({ showAdvanced: !show })} data-testid="advanced-toggle">
        {t('opt.advanced')} {show ? '▴' : '▾'}
      </button>
      {show && (
        <div className="fields advanced" data-testid="advanced">
          <label className="check">
            <input type="checkbox" checked={opt.autoAlgorithm} onChange={(e) => set({ autoAlgorithm: e.target.checked })} data-testid="auto-algorithm" />
            {t('opt.autoAlgo')}
          </label>
          <label className="label">
            {t('opt.algorithm')}
            <select value={algo} disabled={opt.autoAlgorithm} onChange={(e) => set({ algorithm: e.target.value as AlgorithmType })} data-testid="algorithm">
              {ALGOS.map((a) => (
                <option key={a} value={a}>
                  {t(`algo.${a}` as DictKey)}
                </option>
              ))}
            </select>
          </label>
          <p className="field-hint">{t(`algo.desc.${algo}` as DictKey)}</p>
          {algo !== 'exhaustive' && (
            <NumberField
              label={t('opt.budget')}
              help={t('help.budget')}
              value={opt.maxEvaluations}
              placeholder={budgetPlaceholder}
              rule={{ integer: true, min: 1, optional: true }}
              onCommit={(v, k) => set({ maxEvaluations: v }, k)}
              testId="budget"
            />
          )}
          <NumberField
            label={t('opt.seed')}
            help={t('help.optSeed')}
            value={opt.seed}
            rule={{ integer: true, min: 0, max: 0xffffffff }}
            onCommit={(v, k) => v !== null && set({ seed: v }, k)}
            testId="opt-seed"
          />
          <NumberField
            label={t('opt.maxComb')}
            help={t('help.maxComb')}
            value={opt.maxCombinations}
            rule={{ integer: true, min: 1 }}
            onCommit={(v, k) => v !== null && set({ maxCombinations: v }, k)}
          />
          {algo === 'genetic' && (
            <>
              <strong>{t('opt.ga')}</strong>
              {GA_FIELDS.map((f) => (
                <NumberField
                  key={f.key}
                  label={t(`ga.${f.key}` as DictKey)}
                  value={(opt.genetic[f.key] as number | undefined) ?? null}
                  rule={f.rule}
                  onCommit={(v, k) => {
                    if (v === null && f.key !== 'mutationRate') return;
                    const g = { ...opt.genetic, [f.key]: v ?? undefined };
                    if (v === null) delete (g as Partial<GeneticSettings>).mutationRate;
                    set({ genetic: g }, k);
                  }}
                />
              ))}
              <label className="check">
                <input type="checkbox" checked={opt.genetic.avoidDuplicates} onChange={(e) => set({ genetic: { ...opt.genetic, avoidDuplicates: e.target.checked } })} />
                {t('ga.avoidDuplicates')}
              </label>
            </>
          )}
          {algo === 'differential' && (
            <>
              <strong>{t('opt.de')}</strong>
              {DE_FIELDS.map((f) => (
                <NumberField
                  key={f.key}
                  label={t(`de.${f.key}` as DictKey)}
                  value={opt.differential[f.key] as number}
                  rule={f.rule}
                  onCommit={(v, k) => v !== null && set({ differential: { ...opt.differential, [f.key]: v } }, k)}
                />
              ))}
              <label className="check">
                <input type="checkbox" checked={opt.differential.acceptEqual} onChange={(e) => set({ differential: { ...opt.differential, acceptEqual: e.target.checked } })} />
                {t('de.acceptEqual')}
              </label>
            </>
          )}
          <strong>{t('opt.scoring')}</strong>
          <p className="field-hint">
            <Help text={t('help.lossOrder')} label={t('opt.scoring')} /> {t('opt.lossNote')}
          </p>
        </div>
      )}

      <hr />
      {runningHere ? (
        <Btn kind="danger" icon="stop" onClick={() => runner.stop()} testId="opt-stop">
          {t('opt.stop')}
        </Btn>
      ) : (
        <Btn kind="primary" icon="play" disabled={!!blocked || exhaustiveTooBig || runningElsewhere} title={blocked ?? undefined} onClick={() => runner.start(project)} testId="opt-start">
          {t('opt.start')}
        </Btn>
      )}
      {blocked && !runningHere && <p className="field-hint">{blocked}</p>}
      {runningElsewhere && <p className="field-hint">{t('opt.busyElsewhere')}</p>}

      {mine && (state.status === 'running' || state.status === 'cancelled') && (
        <div className="fields progress-block" data-testid="opt-progress">
          {pr?.plannedWork ? (
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((100 * pr.doneWork) / pr.plannedWork)}>
              <i style={{ width: `${Math.min(100, (100 * pr.doneWork) / pr.plannedWork)}%` }} />
            </div>
          ) : (
            <div className="progress indeterminate">
              <i />
            </div>
          )}
          <div className="kv">
            <span>{t('opt.evals')}</span>
            <b data-testid="opt-evals">{pr ? num(pr.evaluations, 0) : '—'}</b>
          </div>
          <div className="kv">
            <span>{t('opt.cacheHits')}</span>
            <span>{pr ? num(pr.cacheHits, 0) : '—'}</span>
          </div>
          <div className="kv">
            <span>{t('opt.bestLoss')}</span>
            <span>{pr?.best ? num(pr.best.evaluation.totalLoss, 6) : '—'}</span>
          </div>
          <div className="kv">
            <span>{t('opt.elapsed')}</span>
            <span data-testid="opt-elapsed">{duration((state.status === 'cancelled' ? state.endedAt : now) - state.startedAt, lang)}</span>
          </div>
          {state.status === 'cancelled' && (
            <p className="note warn" data-testid="opt-cancelled">
              {t('opt.cancelled')}
            </p>
          )}
        </div>
      )}
      {mine && state.status === 'error' && (
        <div className="note err" data-testid="opt-error">
          {t('opt.error')}
          <TechDetails lines={[state.message]} />
        </div>
      )}
    </aside>
  );
}
