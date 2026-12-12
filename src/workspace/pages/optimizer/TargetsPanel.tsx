/** Targets: player, metric, condition (value / at least / at most / range), required, weight, scale. */
import type { ValidationIssue } from '../../../engine/index.ts';
import type { MetricRef, Target, TargetType } from '../../../optimizer/index.ts';
import { useStore, useT } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import { addTarget, removeTarget, updateTarget } from '../../model/edit.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { metricUnit } from '../../labels.ts';
import { problemIssue } from '../../issues.ts';
import { Btn, Help, NumberField, PanelHead } from '../../ui/controls.tsx';

const KINDS: MetricRef['kind'][] = ['rebirthCumulativeTime', 'rebirthCycleTime', 'goalTime', 'facilityFirstPurchase', 'maxPurchaseWait', 'maxRebirthWait', 'purchaseCount'];
const TYPES: TargetType[] = ['equal', 'atLeast', 'atMost', 'range'];

function withKind(m: MetricRef, kind: MetricRef['kind'], fallbackFacility: string): MetricRef {
  if (kind === 'rebirthCumulativeTime' || kind === 'rebirthCycleTime') return { kind, rebirth: 'rebirth' in m ? m.rebirth : 1 };
  if (kind === 'facilityFirstPurchase') return { kind, facilityId: 'facilityId' in m ? m.facilityId : fallbackFacility };
  return { kind };
}

/** Changing the condition type keeps the numbers meaningful. */
function withType(tg: Target, type: TargetType): Partial<Target> {
  const v = tg.value ?? tg.max ?? tg.min ?? 0;
  if (type === 'range') return { type, min: tg.min ?? v, max: tg.max ?? v, value: undefined, tolerance: undefined };
  return { type, value: v, min: undefined, max: undefined, tolerance: type === 'equal' ? (tg.tolerance ?? 0) : undefined };
}

export function TargetsPanel({ project, issues }: { project: ProjectDoc; issues: ValidationIssue[] }) {
  const store = useStore();
  const { t } = useT();
  const model = project.model;
  const targets = project.optimizer.targets;
  const rowIssues = (i: number) => issues.filter((x) => x.path === `targets[${i}]` || x.path.startsWith(`targets[${i}].`));
  const set = (id: string, patch: Partial<Target>, k: string | null = null) => store.edit((c) => updateTarget(c, id, patch), k);
  const ctx = { model, variables: project.optimizer.variables, targets, players: project.players };
  const advanced = project.ui.showAdvanced;

  return (
    <section className="panel clip-children" data-testid="targets">
      <PanelHead title={t('opt.targets')}>
        <Btn small icon="plus" onClick={() => store.edit((c) => addTarget(c))} testId="target-add">
          {t('opt.t.add')}
        </Btn>
      </PanelHead>
      {targets.length === 0 ? (
        <p className="pad muted">{t('opt.t.none')}</p>
      ) : (
        <div className="target-list">
          {targets.map((tg, i) => {
            const errs = rowIssues(i);
            const m = tg.metric;
            const unit = metricUnit(m, t);
            return (
              <div key={tg.id} className="target-item" data-testid="target-row">
                <div className="target-line">
                  <label className="mini">
                    <span>{t('opt.t.player')}</span>
                    <select value={tg.scenarioId} onChange={(e) => set(tg.id, { scenarioId: e.target.value })} className={errs.some((x) => x.path.endsWith('scenarioId')) ? 'invalid' : ''}>
                      {!project.players.some((p) => p.id === tg.scenarioId) && <option value={tg.scenarioId}>?</option>}
                      {project.players.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mini grow">
                    <span>{t('opt.t.metric')}</span>
                    <select value={m.kind} onChange={(e) => set(tg.id, { metric: withKind(m, e.target.value as MetricRef['kind'], model.facilities[0]?.id ?? '') })} data-testid={`target-metric-${i}`}>
                      {KINDS.map((k) => (
                        <option key={k} value={k} disabled={k === 'facilityFirstPurchase' && model.facilities.length === 0}>
                          {t(`metric.${k}` as DictKey)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {'rebirth' in m && (
                    <label className="mini narrow">
                      <span>{t('opt.t.n')}</span>
                      <NumberField
                        compact
                        ariaLabel={t('opt.t.n')}
                        value={m.rebirth}
                        rule={{ integer: true, min: 1, max: model.base.targetRebirths }}
                        onCommit={(v, k) => v !== null && set(tg.id, { metric: { ...m, rebirth: v } }, k)}
                      />
                    </label>
                  )}
                  {m.kind === 'facilityFirstPurchase' && (
                    <label className="mini">
                      <span>{t('economy.facility')}</span>
                      <select value={m.facilityId} onChange={(e) => set(tg.id, { metric: { kind: 'facilityFirstPurchase', facilityId: e.target.value } })}>
                        {!model.facilities.some((f) => f.id === m.facilityId) && <option value={m.facilityId}>?</option>}
                        {model.facilities.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="mini">
                    <span>{t('opt.t.type')}</span>
                    <select value={tg.type} onChange={(e) => set(tg.id, withType(tg, e.target.value as TargetType))} data-testid={`target-type-${i}`}>
                      {TYPES.map((x) => (
                        <option key={x} value={x}>
                          {t(`type.${x}` as DictKey)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {tg.type === 'range' ? (
                    <>
                      <label className="mini num">
                        <span>
                          {t('opt.t.min')} ({unit})
                        </span>
                        <NumberField compact ariaLabel={t('opt.t.min')} value={tg.min ?? null} onCommit={(v, k) => v !== null && set(tg.id, { min: v }, k)} testId={`target-min-${i}`} />
                      </label>
                      <label className="mini num">
                        <span>
                          {t('opt.t.max')} ({unit})
                        </span>
                        <NumberField compact ariaLabel={t('opt.t.max')} value={tg.max ?? null} onCommit={(v, k) => v !== null && set(tg.id, { max: v }, k)} testId={`target-max-${i}`} />
                      </label>
                    </>
                  ) : (
                    <label className="mini num">
                      <span>
                        {t('opt.t.value')}
                        {unit ? ` (${unit})` : ''}
                      </span>
                      <NumberField compact ariaLabel={t('opt.t.value')} value={tg.value ?? null} onCommit={(v, k) => v !== null && set(tg.id, { value: v }, k)} testId={`target-value-${i}`} />
                    </label>
                  )}
                  {tg.type === 'equal' && (
                    <label className="mini narrow">
                      <span className="label-line">
                        ± {t('opt.t.tol')}
                        <Help text={t('help.tolerance')} label={t('opt.t.tol')} />
                      </span>
                      <NumberField compact ariaLabel={t('opt.t.tol')} value={tg.tolerance ?? 0} rule={{ min: 0 }} onCommit={(v, k) => v !== null && set(tg.id, { tolerance: v }, k)} />
                    </label>
                  )}
                </div>
                <div className="target-line second">
                  <label className="check">
                    <input type="checkbox" checked={tg.required} onChange={(e) => set(tg.id, { required: e.target.checked })} />
                    {t('opt.t.required')}
                    <Help text={t('help.required')} label={t('opt.t.required')} />
                  </label>
                  {advanced && (
                    <>
                      <label className="mini inline">
                        <span className="label-line">
                          {t('opt.t.weight')}
                          <Help text={t('help.weight')} label={t('opt.t.weight')} />
                        </span>
                        <NumberField compact ariaLabel={t('opt.t.weight')} value={tg.weight} rule={{ exclusiveMin: 0 }} onCommit={(v, k) => v !== null && set(tg.id, { weight: v }, k)} />
                      </label>
                      <label className="mini inline">
                        <span className="label-line">
                          {t('opt.t.scale')}
                          <Help text={t('help.scale')} label={t('opt.t.scale')} />
                        </span>
                        <NumberField compact ariaLabel={t('opt.t.scale')} value={tg.scale} rule={{ exclusiveMin: 0 }} onCommit={(v, k) => v !== null && set(tg.id, { scale: v }, k)} />
                      </label>
                    </>
                  )}
                  <span className="grow" />
                  <Btn kind="plain" small icon="trash" title={t('delete')} onClick={() => store.edit((c) => removeTarget(c, tg.id))} testId={`target-remove-${i}`} />
                </div>
                {errs.map((e, k) => (
                  <span className="field-error" key={k}>
                    {problemIssue(e, ctx, t).text}
                  </span>
                ))}
              </div>
            );
          })}
          {!advanced && (
            <p className="panel-sub" data-testid="targets-advanced-note">
              {t('opt.t.advancedNote')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
