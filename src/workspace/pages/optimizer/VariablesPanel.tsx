/** Variables to change: target value, range, step, integer, allow/lock, value count. */
import type { ValidationIssue } from '../../../engine/index.ts';
import { buildDomain, readValue, validateProblem, type FacilityField, type RebirthField, type VariableSpec, type VariableTarget } from '../../../optimizer/index.ts';
import { useStore, useT } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import { addVariable, removeVariable, updateVariable } from '../../model/edit.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { varLabel, varUnit } from '../../labels.ts';
import { problemIssue } from '../../issues.ts';
import { num } from '../../format.ts';
import { Btn, Help, NumberField, PanelHead } from '../../ui/controls.tsx';

const FACILITY_FIELDS: FacilityField[] = ['baseCost', 'costGrowth', 'incomePerLevel', 'multiplierPerLevel'];
const REBIRTH_FIELDS: RebirthField[] = ['firstCost', 'costGrowth', 'bonusPerRebirth'];

function targetId(t: VariableTarget): string {
  return t.kind === 'baseIncome' ? 'base' : t.kind === 'rebirth' ? `rebirth:${t.field}` : `f:${t.facilityId}:${t.field}`;
}
function parseTarget(s: string): VariableTarget {
  if (s === 'base') return { kind: 'baseIncome' };
  const [k, a, b] = s.split(':') as [string, string, string?];
  if (k === 'rebirth') return { kind: 'rebirth', field: a as RebirthField };
  return { kind: 'facility', facilityId: a, field: b as FacilityField };
}

export function domainSize(v: VariableSpec, p: ProjectDoc): number | null {
  try {
    return v.enabled ? buildDomain(v, readValue(p.model, v.target)).length : 1;
  } catch {
    return null;
  }
}

export function VariablesPanel({ project, issues }: { project: ProjectDoc; issues: ValidationIssue[] }) {
  const store = useStore();
  const { t } = useT();
  const model = project.model;
  const vars = project.optimizer.variables;
  const used = new Set(vars.map((v) => targetId(v.target)));
  const options: Array<{ group: string; items: Array<{ id: string; label: string }> }> = [
    ...model.facilities.map((f) => ({
      group: f.name,
      items: FACILITY_FIELDS.map((fd) => ({ id: `f:${f.id}:${fd}`, label: `${f.name} · ${t(`f.${fd}` as DictKey)}` })),
    })),
    {
      group: t('economy.base'),
      items: [{ id: 'base', label: t('b.baseIncomePerSecond') }, ...REBIRTH_FIELDS.map((r) => ({ id: `rebirth:${r}`, label: `${t('opt.rebirthGroup')} · ${t(`r.${r}` as DictKey)}` }))],
    },
  ];
  const rowIssues = (i: number) => issues.filter((x) => x.path === `variables[${i}]` || x.path.startsWith(`variables[${i}].`));
  const ctx = { model, variables: vars, targets: project.optimizer.targets, players: project.players };

  return (
    <section className="panel clip-children" data-testid="variables">
      <PanelHead title={t('opt.variables')}>
        <select className="add-select" aria-label={t('opt.var.add')} value="" data-testid="var-add" onChange={(e) => e.target.value && store.edit((c) => addVariable(c, parseTarget(e.target.value)))}>
          <option value="">+ {t('opt.var.add')}</option>
          {options.map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.items.map((o) => (
                <option key={o.id} value={o.id} disabled={used.has(o.id)}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </PanelHead>
      <p className="panel-sub">{t('opt.var.rangeHint')}</p>
      {vars.length === 0 ? (
        <p className="pad muted">{t('opt.var.none')}</p>
      ) : (
        <div className="table-wrap">
          <table className="edit">
            <thead>
              <tr>
                <th className="l">{t('opt.var.target')}</th>
                <th>{t('opt.var.current')}</th>
                <th>{t('opt.var.min')}</th>
                <th>{t('opt.var.max')}</th>
                <th>
                  <span className="label-line">
                    {t('opt.var.step')}
                    <Help text={t('help.step')} label={t('opt.var.step')} />
                  </span>
                </th>
                <th className="c">{t('opt.var.integer')}</th>
                <th className="c">
                  <span className="label-line">
                    {t('opt.var.enabled')}
                    <Help text={t('help.varEnabled')} label={t('opt.var.enabled')} />
                  </span>
                </th>
                <th>{t('opt.var.count')}</th>
                <th>
                  <span className="sr-only">{t('actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {vars.map((v, i) => {
                let current: number | null = null;
                try {
                  current = readValue(model, v.target);
                } catch {
                  current = null;
                }
                const errs = rowIssues(i);
                const n = errs.length ? null : domainSize(v, project);
                const label = varLabel(v.target, model, t);
                return (
                  <tr key={v.id} data-testid="var-row" className={v.enabled ? '' : 'locked-row'}>
                    <td className="l">
                      <span className="clip var-label" title={label}>
                        {label}
                      </span>
                      {errs.map((e, k) => (
                        <span className="field-error" key={k}>
                          {problemIssue(e, ctx, t).text}
                        </span>
                      ))}
                    </td>
                    <td>
                      {num(current, 6)} <span className="muted small">{varUnit(v.target, t)}</span>
                    </td>
                    <td>
                      <NumberField
                        compact
                        ariaLabel={`${label} ${t('opt.var.min')}`}
                        value={v.min}
                        onCommit={(x, k) => x !== null && store.edit((c) => updateVariable(c, v.id, { min: x }), k)}
                        testId={`var-min-${i}`}
                      />
                    </td>
                    <td>
                      <NumberField
                        compact
                        ariaLabel={`${label} ${t('opt.var.max')}`}
                        value={v.max}
                        onCommit={(x, k) => x !== null && store.edit((c) => updateVariable(c, v.id, { max: x }), k)}
                        testId={`var-max-${i}`}
                      />
                    </td>
                    <td>
                      <NumberField
                        compact
                        ariaLabel={`${label} ${t('opt.var.step')}`}
                        value={v.step}
                        rule={{ exclusiveMin: 0 }}
                        onCommit={(x, k) => x !== null && store.edit((c) => updateVariable(c, v.id, { step: x }), k)}
                        testId={`var-step-${i}`}
                      />
                    </td>
                    <td className="c">
                      <input
                        type="checkbox"
                        aria-label={`${label} ${t('opt.var.integer')}`}
                        checked={v.integer}
                        onChange={(e) => store.edit((c) => updateVariable(c, v.id, { integer: e.target.checked }))}
                      />
                    </td>
                    <td className="c">
                      <input
                        type="checkbox"
                        aria-label={`${label} ${t('opt.var.enabled')}`}
                        checked={v.enabled}
                        onChange={(e) => store.edit((c) => updateVariable(c, v.id, { enabled: e.target.checked }))}
                        data-testid={`var-enabled-${i}`}
                      />
                    </td>
                    <td>{v.enabled ? num(n, 0) : <span className="tag gray">{t('opt.var.locked')}</span>}</td>
                    <td>
                      <Btn kind="plain" small icon="close" title={t('delete')} onClick={() => store.edit((c) => removeVariable(c, v.id))} testId={`var-remove-${i}`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Problem issues for the current setup (engine model issues are shown on the economy page). */
export function problemIssues(problem: Parameters<typeof validateProblem>[0]): ValidationIssue[] {
  return validateProblem(problem);
}
