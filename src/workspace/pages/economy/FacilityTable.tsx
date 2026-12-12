/** Table editor over the same model as the node editor. */
import { useStore, useT } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import { duplicateFacility, updateFacility, type Link } from '../../model/edit.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { fieldError, type ModelIssues } from '../../issues.ts';
import { Btn, Help, NumberField, TextField } from '../../ui/controls.tsx';
import { FACILITY_FIELDS } from './fields.ts';

export function FacilityTable({ project, issues, onDelete }: { project: ProjectDoc; issues: ModelIssues; onDelete: (facilityIds: string[], links: Link[]) => void }) {
  const store = useStore();
  const { t, lang } = useT();
  const model = project.model;
  const names = new Map(model.facilities.map((f) => [f.id, f.name]));
  const sel = project.ui.selectedFacilityId;
  return (
    <div className="table-wrap limit" data-testid="facility-table">
      <table className="edit">
        <thead>
          <tr>
            <th className="l">{t('f.name')}</th>
            {FACILITY_FIELDS.map((ff) => (
              <th key={ff.key}>
                <span className="label-line end">
                  {t(`f.${ff.key}` as DictKey)}
                  <Help text={t(`help.${ff.key}` as DictKey)} />
                </span>
              </th>
            ))}
            <th className="l">
              <span className="label-line">
                {t('f.prerequisites')}
                <Help text={t('help.prerequisites')} />
              </span>
            </th>
            <th className="c">{t('f.purchasable')}</th>
            <th>
              <span className="sr-only">{t('actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {model.facilities.map((f, i) => {
            const base = `$.facilities[${i}]`;
            const preErr = (issues.byFacility.get(f.id) ?? []).some((x) => x.path.includes('.prerequisites'));
            return (
              <tr
                key={f.id}
                className={`selectable ${f.id === sel ? 'highlight' : ''}`}
                data-testid="facility-row"
                onFocusCapture={() => f.id !== sel && store.setUi({ selectedFacilityId: f.id })}
                onClick={() => f.id !== sel && store.setUi({ selectedFacilityId: f.id })}
              >
                <td className="l">
                  <TextField compact required ariaLabel={`${t('f.name')} ${i + 1}`} value={f.name} onCommit={(v, k) => store.edit((c) => updateFacility(c, f.id, { name: v }), k)} testId={`cell-name-${i}`} />
                </td>
                {FACILITY_FIELDS.map((ff) => {
                  const err = fieldError(issues, `${base}.${ff.key}`, t, model);
                  return (
                    <td key={ff.key} className={err ? 'err-cell' : ''} title={err ?? undefined}>
                      <NumberField
                        compact
                        ariaLabel={`${f.name} ${t(`f.${ff.key}` as DictKey)}`}
                        value={f[ff.key]}
                        rule={ff.rule}
                        error={err}
                        onCommit={(v, k) => v !== null && store.edit((c) => updateFacility(c, f.id, { [ff.key]: v }), k)}
                        testId={`cell-${ff.key}-${i}`}
                      />
                    </td>
                  );
                })}
                <td className={`l prereq-cell ${preErr ? 'err-cell' : ''}`}>
                  {f.prerequisites.length ? f.prerequisites.map((p) => `${names.get(p.facilityId) ?? p.facilityId} Lv${p.level}`).join(', ') : <span className="muted">{t('none')}</span>}
                </td>
                <td className="c">
                  <input
                    type="checkbox"
                    aria-label={`${f.name} ${t('f.purchasable')}`}
                    checked={f.purchasable}
                    onChange={(e) => store.edit((c) => updateFacility(c, f.id, { purchasable: e.target.checked }))}
                  />
                </td>
                <td>
                  <div className="row end">
                    <Btn
                      kind="plain"
                      small
                      icon="copy"
                      title={t('duplicate')}
                      onClick={() => {
                        let nid: string | null = null;
                        store.edit((c) => {
                          const r = duplicateFacility(c, f.id, lang);
                          nid = r.newId;
                          return r.content;
                        });
                        if (nid) store.setUi({ selectedFacilityId: nid });
                      }}
                    />
                    <Btn
                      kind="plain"
                      small
                      icon="trash"
                      title={t('delete')}
                      testId={`row-delete-${i}`}
                      onClick={() => onDelete([f.id], [])}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
