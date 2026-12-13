/** Right-hand detail panel: the selected facility or prerequisite link. */
import type { FacilityStats } from '../../../engine/index.ts';
import { useStore, useT, useToast, type T } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import { parseLinkId, removeElements, setPrerequisiteLevel, updateFacility, addPrerequisite, wouldCreateCycle, type Link } from '../../model/edit.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { fieldError, issueDetail, issueText, type ModelIssues } from '../../issues.ts';
import { money, num, secs } from '../../format.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Btn, Help, NumberField, TechDetails, TextField } from '../../ui/controls.tsx';
import { FACILITY_FIELDS, PREREQ_LEVEL_RULE } from './fields.ts';
import { FACILITY_ICONS, type Selection } from './FlowEditor.tsx';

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
  selection: Selection;
  onDelete: (facilityIds: string[], links: Link[]) => void;
  onDuplicate: (id: string) => void;
}) {
  const { project, issues } = props;
  const store = useStore();
  const toast = useToast();
  const { t, lang } = useT();
  const model = project.model;

  const sel = props.selection;
  const links = sel.edges.map(parseLinkId).filter((l): l is Link => l !== null);
  if (sel.nodes.length + links.length > 1) {
    const impact = removeElements(project, sel.nodes, links).report;
    const nm = (id: string) => model.facilities.find((x) => x.id === id)?.name ?? id;
    return (
      <aside className="panel pad fields" data-testid="multi-panel">
        <div className="row">
          <span className="ic">
            <Icon name="layers" />
          </span>
          <h2>{t('economy.multiTitle')}</h2>
        </div>
        <p data-testid="multi-count">{t('economy.selectedN', { f: sel.nodes.length, l: links.length })}</p>
        <ul className="sel-list">
          {sel.nodes.map((id) => (
            <li key={id}>
              <Icon name="box" size={14} /> {nm(id)}
            </li>
          ))}
          {links.map((l) => (
            <li key={`${l.source}->${l.target}`}>
              <Icon name="arrow" size={14} /> {nm(l.source)} → {nm(l.target)}
            </li>
          ))}
        </ul>
        <p className="field-hint">{t('economy.multiHint')}</p>
        <DeleteBlock
          label={t('economy.deleteSelected')}
          impact={sel.nodes.length ? t('economy.impact', { pre: impact.prerequisites, plan: impact.planSteps, v: impact.variables, t: impact.targets }) : t('economy.impactLinks')}
          onClick={() => props.onDelete(sel.nodes, links)}
          testId="multi-delete"
        />
      </aside>
    );
  }

  if (sel.nodes.length === 0 && links.length === 1) {
    const { source: from, target: to } = links[0]!;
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
          <DeleteBlock label={t('economy.removeEdge')} icon="close" impact={t('economy.impactLinks')} onClick={() => props.onDelete([], [{ source: from, target: to }])} testId="edge-remove" />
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
  const impact = removeElements(project, [f.id], []).report;

  return (
    // keyed by facility: a field never carries its text or focus session over to another facility
    <aside key={f.id} className="panel pad fields" data-testid="facility-panel">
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
            <Btn kind="plain" small icon="close" title={t('economy.unlinkOf', { from: src?.name ?? p.facilityId, to: f.name })} onClick={() => props.onDelete([], [{ source: p.facilityId, target: f.id }])} testId="prereq-remove" />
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
        <div className="note err" key={k}>
          {issueText(i, t, model)}
          <TechDetails lines={[issueDetail(i)]} />
        </div>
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
        <span>{props.previewReady && s ? money(s.totalSpent, t('unitC')) : '—'}</span>
      </div>
      <Btn icon="copy" small onClick={() => props.onDuplicate(f.id)} testId="panel-duplicate">
        {t('duplicate')}
      </Btn>
      <hr />
      <DeleteBlock
        label={t('economy.deleteFacility')}
        impact={t('economy.impact', { pre: impact.prerequisites, plan: impact.planSteps, v: impact.variables, t: impact.targets })}
        onClick={() => props.onDelete([f.id], [])}
        testId="panel-delete"
      />
    </aside>
  );
}

/** Trash button for the panel bottom, with what else the deletion cleans up. */
function DeleteBlock(props: { label: string; impact: string; onClick: () => void; testId: string; icon?: 'trash' | 'close' }) {
  return (
    <div className="delete-block">
      <Btn kind="danger" icon={props.icon ?? 'trash'} onClick={props.onClick} testId={props.testId}>
        {props.label}
      </Btn>
      <small className="muted" data-testid={`${props.testId}-impact`}>
        {props.impact}
      </small>
    </div>
  );
}
