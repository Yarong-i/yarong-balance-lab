/** Right-hand detail panel: the selected facility or prerequisite link. */
import type { FacilityStats } from '../../../engine/index.ts';
import { useStore, useT, useToast, type T } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import { duplicateFacility, removeFacility, removePrerequisite, setPrerequisiteLevel, updateFacility, addPrerequisite, wouldCreateCycle } from '../../model/edit.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { fieldError, issueText, type ModelIssues } from '../../issues.ts';
import { money, num, secs } from '../../format.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Btn, Help, NumberField, TextField } from '../../ui/controls.tsx';
import { FACILITY_FIELDS, PREREQ_LEVEL_RULE } from './fields.ts';
import { FACILITY_ICONS } from './FlowEditor.tsx';

export function unitText(u: string, t: T): string | undefined {
  if (u === 'C') return t('unitC');
  if (u === 'Cps') return t('unitCps');
  if (u === 'X') return t('unitX');
  if (u === 's') return t('sec');
  return undefined;
}

export function FacilityPanel(props: {
  project: ProjectDoc;
  issues: ModelIssues;
  stats: FacilityStats | null;
  previewReady: boolean;
  selectedEdge: string | null;
  onSelectEdge: (id: string | null) => void;
}) {
  const { project, issues } = props;
  const store = useStore();
  const toast = useToast();
  const { t, lang } = useT();
  const model = project.model;

  if (props.selectedEdge) {
    const [from, to] = props.selectedEdge.split('->') as [string, string];
    const target = model.facilities.find((f) => f.id === to);
    const source = model.facilities.find((f) => f.id === from);
    const pre = target?.prerequisites.find((p) => p.facilityId === from);
    if (target && source && pre) {
      const idx = model.facilities.indexOf(target);
      const pIdx = target.prerequisites.indexOf(pre);
      return (
        <aside className="panel pad fields" data-testid="edge-panel">
          <div className="row">
            <span className="ic">
              <Icon name="arrow" />
            </span>
            <h2>{t('economy.edge')}</h2>
          </div>
          <p>{t('economy.edgeText', { to: target.name, from: source.name })}</p>
          <NumberField
            label={`${source.name} Lv`}
            value={pre.level}
            rule={PREREQ_LEVEL_RULE}
            error={fieldError(issues, `$.facilities[${idx}].prerequisites[${pIdx}].level`, t, model)}
            onCommit={(v, k) => v !== null && store.edit((c) => setPrerequisiteLevel(c, to, from, v), k)}
            testId="edge-level"
          />
          <Btn
            kind="danger"
            icon="trash"
            onClick={() => {
              store.edit((c) => removePrerequisite(c, to, from));
              props.onSelectEdge(null);
            }}
            testId="edge-remove"
          >
            {t('economy.removeEdge')}
          </Btn>
        </aside>
      );
    }
  }

  const f = model.facilities.find((x) => x.id === project.ui.selectedFacilityId);
  if (!f) {
    return (
      <aside className="panel pad" data-testid="facility-panel-empty">
        <div className="empty-state small-pad">
          <Icon name="network" size={26} />
          <p>{t('economy.selectHint')}</p>
        </div>
      </aside>
    );
  }
  const idx = model.facilities.indexOf(f);
  const base = `$.facilities[${idx}]`;
  const others = model.facilities.filter((o) => o.id !== f.id && !f.prerequisites.some((p) => p.facilityId === o.id));
  const addable = others.filter((o) => !wouldCreateCycle(model, f.id, o.id));
  const facilityIssues = (issues.byFacility.get(f.id) ?? []).filter((i) => !FACILITY_FIELDS.some((ff) => i.path === `${base}.${ff.key}`) && !i.path.includes('.prerequisites['));
  const s = props.stats;

  return (
    <aside className="panel pad fields" data-testid="facility-panel">
      <div className="row">
        <span className="ic">
          <Icon name={FACILITY_ICONS[idx % FACILITY_ICONS.length]!} />
        </span>
        <h2 className="clip grow">{f.name || f.id}</h2>
      </div>
      <TextField label={t('f.name')} value={f.name} required onCommit={(v, k) => store.edit((c) => updateFacility(c, f.id, { name: v }), k)} testId="panel-name" />
      {FACILITY_FIELDS.map((ff) => (
        <NumberField
          key={ff.key}
          label={t(`f.${ff.key}` as DictKey)}
          help={t(`help.${ff.key}` as DictKey)}
          unit={unitText(ff.unit, t)}
          value={f[ff.key]}
          rule={ff.rule}
          error={fieldError(issues, `${base}.${ff.key}`, t, model)}
          onCommit={(v, k) => v !== null && store.edit((c) => updateFacility(c, f.id, { [ff.key]: v }), k)}
          testId={`panel-${ff.key}`}
        />
      ))}
      <label className="check">
        <input type="checkbox" checked={f.purchasable} onChange={(e) => store.edit((c) => updateFacility(c, f.id, { purchasable: e.target.checked }))} data-testid="panel-purchasable" />
        {t('f.purchasable')}
        <Help text={t('help.purchasable')} />
      </label>

      <hr />
      <div className="label-line">
        <strong>{t('f.prerequisites')}</strong>
        <Help text={t('help.prerequisites')} />
      </div>
      {f.prerequisites.length === 0 && <p className="field-hint">{t('economy.prereqNone')}</p>}
      {f.prerequisites.map((p, j) => {
        const src = model.facilities.find((o) => o.id === p.facilityId);
        return (
          <div className="prereq-row" key={p.facilityId} data-testid="prereq-row">
            <span className="clip grow">{src?.name ?? p.facilityId}</span>
            <span className="muted small">Lv</span>
            <NumberField
              compact
              ariaLabel={`${src?.name ?? p.facilityId} Lv`}
              value={p.level}
              rule={PREREQ_LEVEL_RULE}
              error={fieldError(issues, `${base}.prerequisites[${j}].level`, t, model)}
              onCommit={(v, k) => v !== null && store.edit((c) => setPrerequisiteLevel(c, f.id, p.facilityId, v), k)}
            />
            <Btn kind="plain" small icon="close" title={t('economy.removeEdge')} onClick={() => store.edit((c) => removePrerequisite(c, f.id, p.facilityId))} />
          </div>
        );
      })}
      {f.prerequisites.map((p, j) => {
        const e = fieldError(issues, `${base}.prerequisites[${j}].level`, t, model);
        return e ? (
          <span className="field-error" key={`e${p.facilityId}`}>
            {e}
          </span>
        ) : null;
      })}
      {others.length > 0 && (
        <select
          aria-label={t('economy.addPrereq')}
          value=""
          data-testid="prereq-add"
          onChange={(e) => {
            const id = e.target.value;
            if (!id) return;
            store.edit((c) => {
              const r = addPrerequisite(c, f.id, id, 1);
              if (!r.ok) toast(t(`economy.linkRefused.${r.reason}` as DictKey), 'err');
              return r.ok ? r.content : c;
            });
          }}
        >
          <option value="">+ {t('economy.addPrereq')}</option>
          {others.map((o) => (
            <option key={o.id} value={o.id} disabled={!addable.includes(o)}>
              {o.name}
              {addable.includes(o) ? '' : ` — ${t('economy.linkRefused.cycle')}`}
            </option>
          ))}
        </select>
      )}
      {facilityIssues.map((i, k) => (
        <p className="note err" key={k}>
          {issueText(i, t, model)}
        </p>
      ))}

      <hr />
      <div className="kv">
        <span>{t('economy.firstPurchase')}</span>
        <b data-testid="panel-first">{props.previewReady && s ? secs(s.firstPurchaseTime, lang) : '—'}</b>
      </div>
      <div className="kv">
        <span>{t('economy.purchases')}</span>
        <span>{props.previewReady && s ? num(s.purchaseCount, 0) : '—'}</span>
      </div>
      <div className="kv">
        <span>{t('economy.spent')}</span>
        <span>{props.previewReady && s ? money(s.totalSpent, lang) : '—'}</span>
      </div>
      <div className="row">
        <Btn
          icon="copy"
          small
          onClick={() => {
            let nid: string | null = null;
            store.edit((c) => {
              const r = duplicateFacility(c, f.id, lang);
              nid = r.newId;
              return r.content;
            });
            if (nid) store.setUi({ selectedFacilityId: nid });
          }}
          testId="panel-duplicate"
        >
          {t('duplicate')}
        </Btn>
        <Btn
          icon="trash"
          small
          kind="danger"
          onClick={() => {
            let rep = { prerequisites: 0, planSteps: 0, variables: 0, targets: 0 };
            store.edit((c) => {
              const r = removeFacility(c, f.id);
              rep = r.report;
              return r.content;
            });
            store.setUi({ selectedFacilityId: null });
            toast(t('economy.removed', { name: f.name, pre: rep.prerequisites, plan: rep.planSteps, v: rep.variables, t: rep.targets }));
          }}
          testId="panel-delete"
        >
          {t('delete')}
        </Btn>
      </div>
    </aside>
  );
}
