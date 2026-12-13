/** Player types: name, income multiplier, purchase strategy (A–D), seed, and the ordered plan editor. */
import { useMemo, useState } from 'react';
import { validateOptions, type PlanStep, type StrategyConfig, type StrategyType } from '../../engine/index.ts';
import { useProject, useStore, useT, useToast } from '../context.tsx';
import type { DictKey } from '../i18n.ts';
import { addPlayer, duplicatePlayer, removePlayer, setPlan, updatePlayer } from '../model/edit.ts';
import { canonical, type PlayerType, type ProjectDoc } from '../model/project.ts';
import { effectiveMultiplier, playerSimInput } from '../model/problem.ts';
import { issueText, modelIssues } from '../issues.ts';
import { num, secsValue } from '../format.ts';
import { useSimBatch } from '../useSim.ts';
import { Icon, STRATEGY_ICON } from '../ui/Icon.tsx';
import { Btn, Dialog, Heading, Help, NumberField, TextField } from '../ui/controls.tsx';

const STRATEGIES: StrategyType[] = ['cheapest', 'efficiency', 'ordered', 'random'];

export function PlayersPage() {
  const store = useStore();
  const p = useProject();
  const { t, lang } = useT();
  const toast = useToast();
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const issues = useMemo(() => modelIssues(p.model), [p.model]);
  const sel = p.players.find((x) => x.id === p.ui.selectedPlayerId) ?? p.players[0]!;

  // First rebirth per player from the P0 engine (worker).
  const key = issues.all.length === 0 ? canonical([p.model, p.players]) : null;
  const sim = useSimBatch(key, () => p.players.filter((x) => validateOptions(p.model, x).length === 0).map((x) => ({ key: x.id, ...playerSimInput(p.model, x, 'summary') })));
  const fresh = sim.status === 'done' && sim.key === key;

  const add = () => {
    let id = '';
    store.edit((c) => {
      const r = addPlayer(c, lang);
      id = r.id;
      return r.content;
    });
    store.setUi({ selectedPlayerId: id });
  };

  return (
    <>
      <Heading title={t('page.players')} desc={t('players.desc')}>
        <Btn icon="plus" onClick={add} testId="add-player">
          {t('players.add')}
        </Btn>
        <Btn kind="primary" icon="play" onClick={() => store.setPage('simulation')}>
          {t('economy.toSim')}
        </Btn>
      </Heading>

      <div className="player-grid" data-testid="player-list">
        {p.players.map((x) => {
          const r = fresh ? sim.batch.results[x.id] : undefined;
          const first = r?.summary.rebirths[0]?.endTime ?? null;
          const optErr = validateOptions(p.model, x).length > 0;
          return (
            <button
              type="button"
              key={x.id}
              className={`select-card ${x.id === sel.id ? 'chosen' : ''}`}
              aria-pressed={x.id === sel.id}
              data-testid="player-card"
              onClick={() => store.setUi({ selectedPlayerId: x.id })}
            >
              <div className="between">
                <span className="ic sm">
                  <Icon name={STRATEGY_ICON[x.strategy.type]!} size={15} />
                </span>
                {x.id === sel.id && <span className="tag">{t('players.applied')}</span>}
              </div>
              <strong className="clip">{x.name}</strong>
              <span className="large">×{num(x.incomeMultiplier, 4)}</span>
              <div className="between card-meta">
                <span>{t(`strategy.${x.strategy.type}` as DictKey)}</span>
                <span>
                  {t('projects.firstRebirth')}{' '}
                  <b className={first === null ? 'na' : ''}>
                    {optErr || issues.all.length ? '—' : !fresh ? '…' : first === null ? (r ? t(`reason.${r.summary.endReason}` as DictKey) : '—') : `${secsValue(first, p.ui.precision)}${t('sec')}`}
                  </b>
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="two">
        <PlayerInfo key={`info:${sel.id}`} project={p} player={sel} onDelete={() => setConfirmDelete(sel.id)} />
        <StrategyPanel key={`strategy:${sel.id}`} project={p} player={sel} />
      </div>
      <p className="foot">
        <Icon name="help" size={14} />
        {t('strategy.heuristic')}
      </p>

      {confirmDelete && (
        <Dialog open title={t('players.deleteTitle')} onClose={() => setConfirmDelete(null)} testId="dlg-player-delete">
          <p>
            {t('players.deleteBody', {
              name: p.players.find((x) => x.id === confirmDelete)?.name ?? '',
              t: p.optimizer.targets.filter((x) => x.scenarioId === confirmDelete).length,
            })}
          </p>
          <div className="actions end">
            <Btn onClick={() => setConfirmDelete(null)}>{t('cancel')}</Btn>
            <Btn
              kind="danger"
              icon="trash"
              testId="player-delete-ok"
              onClick={() => {
                const id = confirmDelete;
                let ok = false;
                store.edit((c) => {
                  const r = removePlayer(c, id);
                  ok = r !== null;
                  return r ? r.content : c;
                });
                if (!ok) toast(t('players.lastOne'), 'err');
                const cur = store.current!;
                if (ok) store.setUi({ selectedPlayerId: cur.players[0]!.id, simPlayerId: cur.ui.simPlayerId === id ? cur.players[0]!.id : cur.ui.simPlayerId });
                setConfirmDelete(null);
              }}
            >
              {t('delete')}
            </Btn>
          </div>
        </Dialog>
      )}
    </>
  );
}

function PlayerInfo({ project, player, onDelete }: { project: ProjectDoc; player: PlayerType; onDelete: () => void }) {
  const store = useStore();
  const { t, lang } = useT();
  const optIssues = validateOptions(project.model, player);
  const seedErr = optIssues.find((i) => i.path === 'options.seed');
  return (
    <section className="panel pad fields" data-testid="player-info">
      <h2>{t('players.info')}</h2>
      <TextField label={t('players.name')} value={player.name} required onCommit={(v, k) => store.edit((c) => updatePlayer(c, player.id, { name: v }), k)} testId="player-name" />
      <NumberField
        label={t('players.multiplier')}
        help={t('help.playerMultiplier')}
        unit={t('unitX')}
        value={player.incomeMultiplier}
        rule={{ exclusiveMin: 0 }}
        onCommit={(v, k) => v !== null && store.edit((c) => updatePlayer(c, player.id, { incomeMultiplier: v }), k)}
        testId="player-multiplier"
      />
      <p className="field-hint">{t('players.effective', { x: num(effectiveMultiplier(project.model, player), 6) })}</p>
      <fieldset className="strategy-pick" data-testid="player-strategy">
        <legend className="label-line">{t('players.strategy')}</legend>
        {STRATEGIES.map((s) => (
          <label key={s} className={`strategy-option ${player.strategy.type === s ? 'active' : ''}`}>
            <input
              type="radio"
              name={`strategy-${player.id}`}
              value={s}
              checked={player.strategy.type === s}
              data-testid={`strategy-${s}`}
              onChange={() => {
                const strategy: StrategyConfig =
                  s === 'ordered' ? { type: s, plan: project.model.facilities.filter((f) => f.purchasable).map((f) => ({ facilityId: f.id, level: 1 })) } : { type: s };
                store.edit((c) => updatePlayer(c, player.id, { strategy }));
              }}
            />
            <span>
              <strong>{t(`strategy.${s}` as DictKey)}</strong>
              <small>{t(`strategy.${s}.how` as DictKey)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {player.strategy.type === 'random' && (
        <NumberField
          label={t('players.seed')}
          help={t('help.seed')}
          value={player.seed}
          rule={{ integer: true, min: 0, max: 0xffffffff }}
          error={seedErr ? issueText(seedErr, t, project.model) : null}
          onCommit={(v, k) => v !== null && store.edit((c) => updatePlayer(c, player.id, { seed: v }), k)}
          testId="player-seed"
        />
      )}
      <div className="row">
        <Btn
          small
          icon="copy"
          testId="player-duplicate"
          onClick={() => {
            let id: string | null = null;
            store.edit((c) => {
              const r = duplicatePlayer(c, player.id, lang);
              id = r.id;
              return r.content;
            });
            if (id) store.setUi({ selectedPlayerId: id });
          }}
        >
          {t('duplicate')}
        </Btn>
        <Btn small icon="trash" kind="danger" disabled={project.players.length <= 1} title={project.players.length <= 1 ? t('players.lastOne') : undefined} onClick={onDelete} testId="player-delete">
          {t('delete')}
        </Btn>
      </div>
    </section>
  );
}

function StrategyPanel({ project, player }: { project: ProjectDoc; player: PlayerType }) {
  const { t } = useT();
  const type = player.strategy.type;
  return (
    <section className="panel pad fields" data-testid="strategy-panel">
      <h2>
        {t('players.strategy')} · {t(`strategy.${type}` as DictKey)}
      </h2>
      <p className="note warn">{t(`strategy.${type}.limit` as DictKey)}</p>
      {player.strategy.type === 'ordered' && <PlanEditor project={project} player={player} plan={player.strategy.plan} />}
    </section>
  );
}

function PlanEditor({ project, player, plan }: { project: ProjectDoc; player: PlayerType; plan: PlanStep[] }) {
  const store = useStore();
  const { t } = useT();
  const model = project.model;
  const issues = validateOptions(model, player);
  const stepErr = (i: number) => {
    const issue = issues.find((x) => x.path.startsWith(`options.strategy.plan[${i}]`));
    return issue ? issueText(issue, t, model) : null;
  };
  const save = (next: PlanStep[], key: string | null = null) => store.edit((c) => setPlan(c, player.id, next), key);
  const names = new Map(model.facilities.map((f) => [f.id, f.name]));
  return (
    <div className="fields" data-testid="plan-editor">
      <span className="label-line plan-title">
        <strong>{t('players.plan')}</strong>
        <Help text={t('players.planHint')} />
      </span>
      {plan.length > 0 && (
        <p className="note plan-path" data-testid="plan-path">
          {plan.map((s) => `${names.get(s.facilityId) ?? s.facilityId}${s.level > 1 ? ` Lv${s.level}` : ''}`).join(' → ')} → {t('sim.rebirthShort')}
        </p>
      )}
      {plan.length === 0 && <p className="field-hint">{t('players.planEmpty')}</p>}
      <div className="table-wrap plan-table">
        <table className="edit">
          <tbody>
            {plan.map((s, i) => {
              const f = model.facilities.find((x) => x.id === s.facilityId);
              const err = stepErr(i);
              return (
                <tr key={i} data-testid="plan-step">
                  <td className="c muted">{i + 1}</td>
                  <td className="l">
                    <select
                      aria-label={`${t('economy.facility')} ${i + 1}`}
                      value={s.facilityId}
                      className={err ? 'invalid' : ''}
                      onChange={(e) => save(plan.map((x, j) => (j === i ? { ...x, facilityId: e.target.value } : x)))}
                    >
                      {!f && <option value={s.facilityId}>{s.facilityId}</option>}
                      {model.facilities.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td title={err ?? undefined} className={err ? 'err-cell' : ''}>
                    <span className="row">
                      <span className="muted small">Lv</span>
                      <NumberField
                        compact
                        ariaLabel={`${t('players.planLevel')} ${i + 1}`}
                        value={s.level}
                        rule={{ integer: true, min: 1, ...(f ? { max: f.maxLevel } : {}) }}
                        error={err}
                        onCommit={(v, k) => v !== null && save(plan.map((x, j) => (j === i ? { ...x, level: v } : x)), k)}
                      />
                    </span>
                  </td>
                  <td>
                    <div className="row end">
                      <Btn kind="plain" small icon="up" title={t('players.up')} disabled={i === 0} onClick={() => save(swap(plan, i, i - 1))} />
                      <Btn kind="plain" small icon="down" title={t('players.down')} disabled={i === plan.length - 1} onClick={() => save(swap(plan, i, i + 1))} />
                      <Btn kind="plain" small icon="close" title={t('delete')} onClick={() => save(plan.filter((_, j) => j !== i))} testId={`plan-remove-${i}`} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row">
        <Btn
          small
          icon="plus"
          disabled={model.facilities.length === 0}
          onClick={() => {
            const last = plan[plan.length - 1];
            const f = model.facilities.find((x) => x.id === last?.facilityId) ?? model.facilities[0]!;
            save([...plan, { facilityId: f.id, level: Math.min(f.maxLevel, (last?.facilityId === f.id ? last.level : 0) + 1) }]);
          }}
          testId="plan-add"
        >
          {t('players.planAdd')}
        </Btn>
        <Btn small icon="list" disabled={model.facilities.length === 0} onClick={() => save([...plan, ...model.facilities.map((f) => ({ facilityId: f.id, level: 1 }))])}>
          {t('players.planFill')}
        </Btn>
      </div>
    </div>
  );
}

function swap<T>(a: T[], i: number, j: number): T[] {
  const b = [...a];
  [b[i], b[j]] = [b[j]!, b[i]!];
  return b;
}
