/** Economy design: node editor + table editor (one model), detail panel, base settings, live preview. */
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProject, useStore, useT, useToast } from '../../context.tsx';
import { DICTS, type DictKey } from '../../i18n.ts';
import { addFacility, duplicateFacility, newFacility, parseLinkId, relayout, removeElements, setBase, setCurrencyUnit, setRebirth, type BulkRemovalReport, type Link } from '../../model/edit.ts';
import { canonical, type ProjectDoc } from '../../model/project.ts';
import { playerSimInput } from '../../model/problem.ts';
import { modelIssues, fieldError, issueDetail, issueText } from '../../issues.ts';
import { secs } from '../../format.ts';
import { useSimBatch } from '../../useSim.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Btn, Heading, Help, NumberField, PanelHead, Seg, TechDetails, TextField } from '../../ui/controls.tsx';
import { BASE_FIELDS } from './fields.ts';
import { FacilityPanel, unitText } from './FacilityPanel.tsx';
import { FacilityTable } from './FacilityTable.tsx';
import { EMPTY_SELECTION, FlowEditor, type Selection } from './FlowEditor.tsx';

export function EconomyPage() {
  return (
    <ReactFlowProvider>
      <Economy />
    </ReactFlowProvider>
  );
}

/** Preview player: the simulation page's selected player, else the first. */
export function previewPlayer(p: ProjectDoc) {
  return p.players.find((x) => x.id === p.ui.simPlayerId) ?? p.players[0]!;
}

function Economy() {
  const store = useStore();
  const p = useProject();
  const { t, lang } = useT();
  const rf = useReactFlow();
  const toast = useToast();
  const model = p.model;

  // Selection (nodes and links). A single selected facility is mirrored to ui.selectedFacilityId, which the
  // table view and other code set too; ids that no longer exist (after delete / undo) are dropped.
  const [rawSel, setRawSel] = useState<Selection>(() => ({ nodes: p.ui.selectedFacilityId ? [p.ui.selectedFacilityId] : [], edges: [] }));
  const selection = useMemo<Selection>(() => {
    const ids = new Set(model.facilities.map((f) => f.id));
    return {
      nodes: rawSel.nodes.filter((id) => ids.has(id)),
      edges: rawSel.edges.filter((id) => {
        const l = parseLinkId(id);
        return !!l && !!model.facilities.find((f) => f.id === l.target)?.prerequisites.some((x) => x.facilityId === l.source);
      }),
    };
  }, [rawSel, model.facilities]);
  const primary = (s: Selection) => (s.nodes.length === 1 && s.edges.length === 0 ? s.nodes[0]! : null);
  const select = useCallback(
    (next: Selection) => {
      setRawSel(next);
      const id = primary(next);
      if (id !== (store.current?.ui.selectedFacilityId ?? null)) store.setUi({ selectedFacilityId: id });
    },
    [store],
  );
  const uiSelected = p.ui.selectedFacilityId;
  useEffect(() => {
    setRawSel((cur) => (primary(cur) === uiSelected ? cur : uiSelected ? { nodes: [uiSelected], edges: [] } : primary(cur) !== null ? EMPTY_SELECTION : cur));
  }, [uiSelected]);

  // Deletion: one model edit (one undo step) with reference clean-up, then a toast with the impact and Undo.
  const lastDelete = useRef<unknown>(null);
  const deleteItems = useCallback(
    (facilityIds: string[], links: Link[]) => {
      const before = store.current;
      if (!before) return;
      let report: BulkRemovalReport | null = null;
      store.edit((c) => {
        const r = removeElements(c, facilityIds, links);
        report = r.report;
        return r.report.facilities === 0 && r.report.links === 0 ? c : r.content;
      });
      const rep = report as BulkRemovalReport | null;
      if (!rep || (rep.facilities === 0 && rep.links === 0)) return;
      lastDelete.current = store.current!.model;
      select(EMPTY_SELECTION);
      const nm = (id: string) => before.model.facilities.find((f) => f.id === id)?.name ?? id;
      const explicit = links.filter((l) => !facilityIds.includes(l.source) && !facilityIds.includes(l.target));
      const msg =
        rep.facilities === 0
          ? rep.links === 1
            ? t('economy.unlinked', { from: nm(explicit[0]!.source), to: nm(explicit[0]!.target) })
            : t('economy.unlinkedMany', { n: rep.links })
          : rep.facilities === 1 && rep.links === 0
            ? t('economy.removed', { name: rep.names[0]!, pre: rep.prerequisites, plan: rep.planSteps, v: rep.variables, t: rep.targets })
            : t('economy.deletedMany', { f: rep.facilities, l: rep.links, pre: rep.prerequisites, plan: rep.planSteps, v: rep.variables, t: rep.targets });
      toast(msg, 'info', {
        label: t('economy.undoAction'),
        testId: 'toast-undo',
        available: () => store.current?.model === lastDelete.current,
        // only undo while this deletion is still the latest change
        run: () => {
          if (store.current?.model === lastDelete.current) store.undo();
        },
      });
    },
    [store, select, t, toast],
  );
  const duplicate = useCallback(
    (id: string) => {
      let nid: string | null = null;
      store.edit((c) => {
        const r = duplicateFacility(c, id, lang);
        nid = r.newId;
        return r.content;
      });
      if (nid) select({ nodes: [nid], edges: [] });
    },
    [store, lang, select],
  );
  const issues = useMemo(() => modelIssues(model), [model]);
  const player = previewPlayer(p);

  const key = issues.all.length === 0 ? canonical([model, player]) : null;
  const sim = useSimBatch(key, () => [{ key: 'preview', ...playerSimInput(model, player, 'summary') }]);
  const fresh = sim.status === 'done' && sim.key === key;
  const result = fresh ? sim.batch.results['preview']! : null;
  const stats = useMemo(() => (result ? new Map(result.summary.facilities.map((f) => [f.facilityId, f])) : null), [result]);
  const firstRebirth = result?.summary.rebirths[0]?.endTime ?? null;
  const goal = result?.summary.goalReached ? result.summary.totalSeconds : null;

  const mode = p.ui.editorMode;
  const add = () => {
    const f = newFacility(store.current!, lang);
    store.edit((c) => addFacility(c, f));
    store.setUi({ selectedFacilityId: f.id });
  };

  return (
    <>
      <Heading title={t('page.economy')} desc={t('economy.desc')}>
        <Btn kind="primary" icon="play" onClick={() => store.setPage('simulation')} testId="to-sim">
          {t('economy.toSim')}
        </Btn>
      </Heading>
      <div className="layout">
        <div className="stack">
          <section className="panel clip-children">
            <PanelHead title={t('economy.structure')}>
              <div className="actions">
                <Btn small icon="plus" onClick={add} testId="add-facility">
                  {t('economy.addFacility')}
                </Btn>
                {mode === 'node' && (
                  <>
                    <Btn
                      small
                      icon="network"
                      disabled={model.facilities.length === 0}
                      onClick={() => {
                        store.edit((c) => relayout(c));
                        setTimeout(() => void rf.fitView({ padding: 0.2, maxZoom: 1.1, duration: 200 }), 30);
                      }}
                      testId="auto-layout"
                    >
                      {t('economy.autoLayout')}
                    </Btn>
                    <Btn small icon="fit" disabled={model.facilities.length === 0} onClick={() => void rf.fitView({ padding: 0.2, maxZoom: 1.1, duration: 200 })} testId="fit-view">
                      {t('economy.fit')}
                    </Btn>
                  </>
                )}
                <Seg
                  ariaLabel={t('economy.structure')}
                  value={mode}
                  testId="editor-mode"
                  options={[
                    { value: 'node', label: t('economy.node'), icon: 'network' },
                    { value: 'table', label: t('economy.table'), icon: 'table' },
                  ]}
                  onChange={(v) => store.setUi({ editorMode: v })}
                />
              </div>
            </PanelHead>
            {model.facilities.length === 0 ? (
              <div className="empty-state" data-testid="economy-empty">
                <Icon name="layers" size={28} />
                <p>{t('economy.empty')}</p>
                <Btn kind="primary" icon="plus" onClick={add}>
                  {t('economy.addFacility')}
                </Btn>
              </div>
            ) : mode === 'node' ? (
              <FlowEditor project={p} issues={issues} facilitySummary={stats} selection={selection} onSelect={select} onDelete={deleteItems} onDuplicate={duplicate} />
            ) : (
              <FacilityTable project={p} issues={issues} onDelete={deleteItems} />
            )}
            {mode === 'node' && model.facilities.length > 0 && <p className="flow-hint">{t('economy.flowHint')}</p>}
            <div className="details" data-testid="preview">
              <span className="row">
                {p.players.length > 1 ? (
                  <select className="inline-select" aria-label={t('sim.player')} value={player.id} onChange={(e) => store.setUi({ simPlayerId: e.target.value })}>
                    {p.players.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{player.name}</span>
                )}
                · {t(`strategy.${player.strategy.type}` as DictKey)}
              </span>
              {issues.all.length > 0 ? (
                <span className="neg-err">{t('economy.modelErrors', { n: issues.all.length })}</span>
              ) : (
                <span className="row">
                  <span>
                    {t('economy.previewFirst')} <b data-testid="preview-first">{fresh ? secs(firstRebirth, lang) : '…'}</b>
                  </span>
                  <span>
                    · {t('economy.previewGoal')} <b data-testid="preview-goal">{fresh ? (goal !== null ? secs(goal, lang) : t(`reason.${result!.summary.endReason}` as DictKey)) : '…'}</b>
                  </span>
                </span>
              )}
            </div>
          </section>

          {issues.all.length > 0 && (
            <div className="note err" data-testid="model-errors">
              <strong>{t('economy.modelErrors', { n: issues.all.length })}</strong>
              <ul>
                {issues.all.slice(0, 8).map((i, k) => (
                  <li key={k}>{issueText(i, t, model)}</li>
                ))}
              </ul>
              <TechDetails lines={issues.all.map(issueDetail)} />
            </div>
          )}

          <section className="panel pad fields" data-testid="base-settings">
            <h2>{t('economy.base')}</h2>
            <div className="two">
              {BASE_FIELDS.map((bf) => {
                const value = bf.group === 'base' ? model.base[bf.key] : model.rebirth[bf.key];
                return (
                  <NumberField
                    key={`${bf.group}.${bf.key}`}
                    label={t(`${bf.group === 'base' ? 'b' : 'r'}.${bf.key}` as DictKey)}
                    help={t(bf.help as DictKey)}
                    unit={unitText(bf.unit, t)}
                    value={value}
                    rule={bf.rule}
                    error={fieldError(issues, `$.${bf.group}.${bf.key}`, t, model)}
                    testId={`base-${bf.key}`}
                    onCommit={(v, k) => {
                      if (v === null) return;
                      store.edit((c) => (bf.group === 'base' ? setBase(c, bf.key, v) : setRebirth(c, bf.key, v)), k);
                    }}
                  />
                );
              })}
            </div>
            <div className="two">
              <TextField
                label={t('b.currencyUnit')}
                help={t('help.currencyUnit', { def: DICTS[lang].unitC })}
                placeholder={DICTS[lang].unitC}
                value={p.currencyUnit ?? ''}
                maxLength={12}
                onCommit={(v, k) => store.edit((c) => setCurrencyUnit(c, v), k)}
                testId="currency-unit"
              />
            </div>
            <div className="row wrap-row">
              <label className="check">
                <input type="checkbox" checked={model.rebirth.resetCurrency} onChange={(e) => store.edit((c) => setRebirth(c, 'resetCurrency', e.target.checked))} />
                {t('r.resetCurrency')}
                <Help text={t('help.resetCurrency')} label={t('r.resetCurrency')} />
              </label>
              <label className="check">
                <input type="checkbox" checked={model.rebirth.resetFacilities} onChange={(e) => store.edit((c) => setRebirth(c, 'resetFacilities', e.target.checked))} />
                {t('r.resetFacilities')}
                <Help text={t('help.resetFacilities')} label={t('r.resetFacilities')} />
              </label>
            </div>
          </section>
        </div>
        <FacilityPanel
          project={p}
          issues={issues}
          stats={stats?.get(p.ui.selectedFacilityId ?? '') ?? null}
          previewReady={fresh}
          selection={mode === 'node' ? selection : { nodes: uiSelected ? [uiSelected] : [], edges: [] }}
          onDelete={deleteItems}
          onDuplicate={duplicate}
        />
      </div>
    </>
  );
}
