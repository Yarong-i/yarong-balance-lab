/** Economy design: node editor + table editor (one model), detail panel, base settings, live preview. */
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { useMemo, useState } from 'react';
import { useProject, useStore, useT } from '../../context.tsx';
import type { DictKey } from '../../i18n.ts';
import { addFacility, newFacility, relayout, setBase, setRebirth } from '../../model/edit.ts';
import { canonical, type ProjectDoc } from '../../model/project.ts';
import { playerSimInput } from '../../model/problem.ts';
import { modelIssues, fieldError, issueText } from '../../issues.ts';
import { secs } from '../../format.ts';
import { useSimBatch } from '../../useSim.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Btn, Heading, NumberField, PanelHead, Seg } from '../../ui/controls.tsx';
import { BASE_FIELDS } from './fields.ts';
import { FacilityPanel, unitText } from './FacilityPanel.tsx';
import { FacilityTable } from './FacilityTable.tsx';
import { FlowEditor } from './FlowEditor.tsx';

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
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const model = p.model;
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
              <FlowEditor project={p} issues={issues} facilitySummary={stats} selectedEdge={selectedEdge} onSelectEdge={setSelectedEdge} />
            ) : (
              <FacilityTable project={p} issues={issues} />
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
            <div className="row wrap-row">
              <label className="check">
                <input type="checkbox" checked={model.rebirth.resetCurrency} onChange={(e) => store.edit((c) => setRebirth(c, 'resetCurrency', e.target.checked))} />
                {t('r.resetCurrency')}
              </label>
              <label className="check">
                <input type="checkbox" checked={model.rebirth.resetFacilities} onChange={(e) => store.edit((c) => setRebirth(c, 'resetFacilities', e.target.checked))} />
                {t('r.resetFacilities')}
              </label>
            </div>
          </section>
        </div>
        <FacilityPanel
          project={p}
          issues={issues}
          stats={stats?.get(p.ui.selectedFacilityId ?? '') ?? null}
          previewReady={fresh}
          selectedEdge={selectedEdge}
          onSelectEdge={setSelectedEdge}
        />
      </div>
    </>
  );
}
