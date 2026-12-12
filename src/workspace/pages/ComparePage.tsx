/**
 * Compare: the run's original model vs a chosen candidate, both re-simulated with the run's player setup.
 * Apply / undo apply / save as project. Results computed before later edits are marked and never applied silently.
 */
import { useMemo, useState } from "react";
import type { EconomyModel, SimulationResult } from "../../engine/index.ts";
import type { CandidateResult } from "../../optimizer/index.ts";
import { useProject, useStore, useT, useToast, type T } from "../context.tsx";
import type { DictKey } from "../i18n.ts";
import {
  canonical,
  duplicateProject,
  type PlayerType,
  type ProjectDoc,
  type StoredRun,
} from "../model/project.ts";
import {
  candidateModel,
  candidatesOf,
  playerSimInput,
  runStatus,
} from "../model/problem.ts";
import {
  conditionText,
  metricLabel,
  metricUnit,
  varLabel,
  varUnit,
} from "../labels.ts";
import { num, pct, rate, secs, secsValue, signed } from "../format.ts";
import { useSimBatch } from "../useSim.ts";
import { Icon } from "../ui/Icon.tsx";
import {
  Btn,
  Dialog,
  Heading,
  Metric,
  PanelHead,
  Seg,
} from "../ui/controls.tsx";
import { IncomeChart, OLD, SERIES, StepCompareChart } from "../ui/charts.tsx";
import {
  MetBadge,
  OUTCOME_TONE,
  targetValueText,
} from "./optimizer/ResultPanel.tsx";
import { FACILITY_ICONS } from "./economy/FlowEditor.tsx";

export function ComparePage() {
  const p = useProject();
  const store = useStore();
  const { t } = useT();
  if (!p.run || !p.run.result.best) {
    return (
      <>
        <Heading title={t("page.compare")} desc={t("cmp.desc")} />
        <div className="panel empty-state" data-testid="compare-empty">
          <Icon name="compare" size={28} />
          <p>
            {p.run
              ? t(`state.${p.run.result.outcome}` as DictKey)
              : t("cmp.none")}
          </p>
          <Btn
            kind="primary"
            icon="tune"
            onClick={() => store.setPage("optimizer")}
          >
            {t("cmp.goOptimizer")}
          </Btn>
        </div>
      </>
    );
  }
  return <Compare project={p} run={p.run} />;
}

function Compare({ project: p, run }: { project: ProjectDoc; run: StoredRun }) {
  const store = useStore();
  const toast = useToast();
  const { t, lang } = useT();
  const [confirmStale, setConfirmStale] = useState(false);
  const cands = candidatesOf(run);
  const cand = cands.find((c) => c.key === p.ui.compareKey) ?? cands[0]!;
  const rank = cands.indexOf(cand) + 1;
  const original = run.snapshot.model;
  const candModel = useMemo(() => candidateModel(run, cand), [run, cand]);
  const status = runStatus(p, run);
  const applied = status.kind === "applied" && status.key === cand.key;
  const otherApplied = status.kind === "applied" && status.key !== cand.key;
  const players = run.snapshot.players;
  const prec = p.ui.precision;

  // Re-simulate original and candidate for every player of the run (real engine, worker).
  const key = canonical([run.finishedAt, cand.key]);
  const sim = useSimBatch(key, () =>
    players.flatMap((pl) => [
      { key: `o:${pl.id}`, ...playerSimInput(original, pl, "detailed") },
      { key: `n:${pl.id}`, ...playerSimInput(candModel, pl, "detailed") },
    ]),
  );
  const res =
    sim.status === "done" && sim.key === key ? sim.batch.results : null;

  const doApply = () => {
    store.edit((c) => ({ ...c, model: structuredClone(candModel) }));
    toast(t("cmp.appliedToast"));
  };
  const apply = () =>
    status.kind === "stale" ? setConfirmStale(true) : doApply();
  const undoApply = () => {
    store.edit((c) => ({ ...c, model: structuredClone(original) }));
    toast(t("cmp.undoneToast"));
  };
  const saveAs = () => {
    const name = t("cmp.saveAsName", { name: p.name });
    const copy = duplicateProject(p, name);
    copy.model = { ...structuredClone(candModel), name };
    const added = store.importProject(copy, "new");
    store.select(p.id);
    toast(t("cmp.saved", { name: added.name }));
  };

  const ch = run.result.changes;
  const specs = new Map(run.problem.variables.map((v) => [v.id, v]));
  const changed = run.result.variableIds.map((id, i) => {
    const s = specs.get(id)!;
    const before = ch.find((c) => c.variableId === id)?.original ?? 0;
    return {
      id,
      spec: s,
      before,
      after: cand.values[i]!,
      changed: cand.values[i] !== before,
    };
  });
  const firstChanged = changed.find((c) => c.changed) ?? changed[0];

  return (
    <>
      <Heading title={t("page.compare")} desc={t("cmp.desc")}>
        <Btn
          icon="tune"
          onClick={() => store.setPage("optimizer")}
          testId="cmp-edit"
        >
          {t("cmp.edit")}
        </Btn>
        <Btn icon="copy" onClick={saveAs} testId="cmp-save-as">
          {t("cmp.saveAs")}
        </Btn>
        {applied ? (
          <Btn
            icon="reset"
            kind="primary"
            onClick={undoApply}
            testId="cmp-undo-apply"
          >
            {t("cmp.undoApply")}
          </Btn>
        ) : (
          <Btn icon="check" kind="primary" onClick={apply} testId="cmp-apply">
            {t("cmp.apply")}
          </Btn>
        )}
      </Heading>

      <div className="toolbar between">
        <Seg
          ariaLabel={t("cmp.candidate")}
          value={cand.key}
          testId="cmp-candidates"
          options={cands.map((c, i) => ({
            value: c.key,
            label: i === 0 ? t("cmp.best") : t("cmp.rankN", { n: i + 1 }),
          }))}
          onChange={(v) => store.setUi({ compareKey: v })}
        />
        <span className={`tag ${OUTCOME_TONE[run.result.outcome]}`}>
          {t(`state.${run.result.outcome}` as DictKey)}
        </span>
      </div>

      {status.kind === "stale" && (
        <p className="note warn banner" data-testid="cmp-stale">
          <strong>{t("opt.stale")}</strong>{" "}
          {status.modelChanged && t("opt.staleModel")}{" "}
          {status.setupChanged && t("opt.staleSetup")}
        </p>
      )}
      {otherApplied && <p className="note banner">{t("cmp.otherApplied")}</p>}

      <div className="stack" data-testid="cmp-body">
        <FirstTargetCards
          run={run}
          cand={cand}
          res={res}
          firstChanged={firstChanged}
          t={t}
          prec={prec}
        />

        <section className="panel pad change-summary" data-testid="cmp-summary">
          <span className="ic">
            <Icon name="tune" />
          </span>
          <div className="grow">
            <div className="change-list">
              {changed.filter((c) => c.changed).length === 0 && (
                <span className="muted">{t("opt.unchanged")}</span>
              )}
              {changed
                .filter((c) => c.changed)
                .map((c) => (
                  <span key={c.id}>
                    <strong>{varLabel(c.spec.target, original, t)}</strong>{" "}
                    <span className="old">{num(c.before, 6)}</span> →{" "}
                    <span className="new">{num(c.after, 6)}</span>
                    {varUnit(c.spec.target, t)}
                  </span>
                ))}
            </div>
            <small>
              #{rank} · {t("cmp.lossBefore")}{" "}
              {num(run.result.original?.evaluation.totalLoss ?? null, 6)} ·{" "}
              {t("cmp.lossAfter")} {num(cand.evaluation.totalLoss, 6)} ·{" "}
              {t("cmp.requiredMet")}{" "}
              {cand.evaluation.requiredSatisfied ? t("yes") : t("no")}
            </small>
          </div>
          <span
            className={`tag ${applied ? "ok" : ""}`}
            data-testid="cmp-state"
          >
            {applied ? t("cmp.isApplied") : t("cmp.preview")}
          </span>
        </section>

        {res && (
          <StepSection res={res} players={players} candModel={candModel} />
        )}

        <section className="panel clip-children">
          <PanelHead title={t("cmp.facilityTimes")}>
            <small>{players[0]!.name}</small>
          </PanelHead>
          <div className="table-wrap">
            <table data-testid="cmp-facilities">
              <thead>
                <tr>
                  <th>{t("economy.facility")}</th>
                  <th>
                    {t("f.baseCost")} · {t("cmp.original")}
                  </th>
                  <th>
                    {t("f.baseCost")} · {t("opt.after")}
                  </th>
                  <th>
                    {t("sim.first")} · {t("cmp.original")}
                  </th>
                  <th>
                    {t("sim.first")} · {t("opt.after")}
                  </th>
                  <th>{t("cmp.change")}</th>
                </tr>
              </thead>
              <tbody>
                {original.facilities.map((f, i) => {
                  const nf = candModel.facilities.find((x) => x.id === f.id)!;
                  const o =
                    res?.[`o:${players[0]!.id}`]?.summary.facilities.find(
                      (x) => x.facilityId === f.id,
                    )?.firstPurchaseTime ?? null;
                  const n =
                    res?.[`n:${players[0]!.id}`]?.summary.facilities.find(
                      (x) => x.facilityId === f.id,
                    )?.firstPurchaseTime ?? null;
                  const diff = o !== null && n !== null ? n - o : null;
                  return (
                    <tr
                      key={f.id}
                      className={nf.baseCost !== f.baseCost ? "highlight" : ""}
                    >
                      <td>
                        <span className="row">
                          <span className="ic sm gray">
                            <Icon
                              name={FACILITY_ICONS[i % FACILITY_ICONS.length]!}
                              size={15}
                            />
                          </span>
                          {f.name}
                        </span>
                      </td>
                      <td className="old">{num(f.baseCost)}</td>
                      <td className={nf.baseCost !== f.baseCost ? "new" : ""}>
                        {num(nf.baseCost)}
                      </td>
                      <td>{res ? secs(o, lang, prec) : "…"}</td>
                      <td>{res ? secs(n, lang, prec) : "…"}</td>
                      <td
                        className={
                          diff === null
                            ? "muted"
                            : diff > 0
                              ? "pos"
                              : diff < 0
                                ? "neg"
                                : ""
                        }
                      >
                        {res
                          ? diff === null
                            ? "—"
                            : `${diff > 0 ? "+" : ""}${secsValue(diff, prec)}${lang === "ko" ? "초" : " s"}`
                          : "…"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel clip-children">
          <PanelHead title={t("cmp.vars")} />
          <div className="table-wrap">
            <table data-testid="cmp-vars">
              <thead>
                <tr>
                  <th>{t("opt.var.target")}</th>
                  <th>{t("opt.before")}</th>
                  <th>{t("opt.after")}</th>
                  <th>{t("cmp.change")}</th>
                  <th>{t("cmp.rate")}</th>
                </tr>
              </thead>
              <tbody>
                {changed.map((c) => (
                  <tr key={c.id} className={c.changed ? "highlight" : ""}>
                    <td>{varLabel(c.spec.target, original, t)}</td>
                    <td className="old">{num(c.before, 6)}</td>
                    <td className="new">{num(c.after, 6)}</td>
                    <td>
                      {c.changed
                        ? signed(c.after - c.before, 6)
                        : t("opt.unchanged")}
                    </td>
                    <td>{c.changed ? pct(rate(c.before, c.after)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="panel clip-children">
          <PanelHead title={t("opt.targetsResult")} />
          <div className="table-wrap">
            <table data-testid="cmp-targets">
              <thead>
                <tr>
                  <th>{t("opt.t.metric")}</th>
                  <th>{t("opt.before")}</th>
                  <th>{t("opt.after")}</th>
                  <th className="c">{t("opt.status")}</th>
                </tr>
              </thead>
              <tbody>
                {run.problem.targets.map((tg) => {
                  const o = run.result.original?.evaluation.targets.find(
                    (x) => x.targetId === tg.id,
                  );
                  const n = cand.evaluation.targets.find(
                    (x) => x.targetId === tg.id,
                  );
                  const u = metricUnit(tg.metric, t);
                  return (
                    <tr key={tg.id}>
                      <td>
                        {players.find((x) => x.id === tg.scenarioId)?.name} ·{" "}
                        {metricLabel(tg.metric, original, t)}{" "}
                        <span className="muted">{conditionText(tg)}</span>
                        {tg.required && (
                          <span className="tag gray req">
                            {t("opt.t.required")}
                          </span>
                        )}
                      </td>
                      <td className="old">{targetValueText(o, u, t)}</td>
                      <td className="new">{targetValueText(n, u, t)}</td>
                      <td className="c">
                        <MetBadge r={n} t={t} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {res && <PlayerMetrics players={players} res={res} />}

        <section className="panel clip-children">
          <PanelHead title={t("opt.top", { n: cands.length })}>
            <small>{t("cmp.pickHint")}</small>
          </PanelHead>
          <div className="table-wrap">
            <table data-testid="cmp-top">
              <thead>
                <tr>
                  <th>{t("opt.rank")}</th>
                  {run.result.variableIds.map((id) => (
                    <th key={id}>
                      {varLabel(specs.get(id)!.target, original, t)}
                    </th>
                  ))}
                  {run.problem.targets.slice(0, 2).map((tg) => (
                    <th key={tg.id}>{metricLabel(tg.metric, original, t)}</th>
                  ))}
                  <th>{t("opt.loss")}</th>
                </tr>
              </thead>
              <tbody>
                {cands.map((c, i) => (
                  <tr
                    key={c.key}
                    className={`selectable ${c.key === cand.key ? "highlight" : ""}`}
                    onClick={() => store.setUi({ compareKey: c.key })}
                    data-testid="cmp-top-row"
                  >
                    <td>{i + 1}</td>
                    {c.values.map((v, j) => (
                      <td key={j}>{num(v, 6)}</td>
                    ))}
                    {run.problem.targets.slice(0, 2).map((tg) => (
                      <td key={tg.id}>
                        {targetValueText(
                          c.evaluation.targets.find(
                            (x) => x.targetId === tg.id,
                          ),
                          metricUnit(tg.metric, t),
                          t,
                        )}
                      </td>
                    ))}
                    <td>{num(c.evaluation.totalLoss, 6)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {confirmStale && (
        <Dialog
          open
          title={t("cmp.applyStaleTitle")}
          onClose={() => setConfirmStale(false)}
          testId="dlg-apply-stale"
        >
          <p>{t("cmp.applyStaleBody")}</p>
          <div className="actions end">
            <Btn onClick={() => setConfirmStale(false)}>{t("cancel")}</Btn>
            <Btn
              kind="danger"
              testId="apply-anyway"
              onClick={() => {
                setConfirmStale(false);
                doApply();
              }}
            >
              {t("cmp.applyAnyway")}
            </Btn>
          </div>
        </Dialog>
      )}
    </>
  );
}

function FirstTargetCards(props: {
  run: StoredRun;
  cand: CandidateResult;
  res: Record<string, SimulationResult> | null;
  firstChanged:
    | {
        spec: StoredRun["problem"]["variables"][number];
        before: number;
        after: number;
        changed: boolean;
      }
    | undefined;
  t: T;
  prec: 2 | "full";
}) {
  const { run, cand, t, firstChanged, prec } = props;
  const tg = run.problem.targets[0];
  const o = tg
    ? run.result.original?.evaluation.targets.find((x) => x.targetId === tg.id)
    : undefined;
  const n = tg
    ? cand.evaluation.targets.find((x) => x.targetId === tg.id)
    : undefined;
  const model = run.snapshot.model;
  const unit = tg ? metricUnit(tg.metric, t) : "";
  const v = (x: typeof o) =>
    x && x.status === "ok"
      ? unit === t("sec")
        ? secsValue(x.value, prec)
        : num(x.value, 2)
      : "—";
  return (
    <div className="stats summary-cards" data-testid="cmp-cards">
      <Metric
        icon="clock"
        label={
          tg
            ? `${t("cmp.original")} · ${metricLabel(tg.metric, model, t)}`
            : t("cmp.original")
        }
        value={v(o)}
        unit={unit}
        detail={
          firstChanged
            ? `${varLabel(firstChanged.spec.target, model, t)} ${num(firstChanged.before, 6)}`
            : undefined
        }
        testId="cmp-card-before"
      />
      <Metric
        icon="target"
        feature
        label={
          tg
            ? `${t("opt.after")} · ${metricLabel(tg.metric, model, t)}`
            : t("opt.after")
        }
        value={v(n)}
        unit={unit}
        detail={
          o?.status === "ok" && n?.status === "ok"
            ? t("opt.vsOriginal", {
                d:
                  unit === t("sec")
                    ? `${n.value! >= o.value! ? "+" : ""}${secsValue(n.value! - o.value!, prec)}${unit}`
                    : signed(n.value! - o.value!, 2),
              })
            : undefined
        }
        testId="cmp-card-after"
      />
      <Metric
        icon="coin"
        label={
          firstChanged
            ? `${varLabel(firstChanged.spec.target, model, t)} · ${t("opt.after")}`
            : t("opt.changes")
        }
        value={firstChanged ? num(firstChanged.after, 6) : "—"}
        unit={firstChanged ? varUnit(firstChanged.spec.target, t) : ""}
        detail={
          firstChanged
            ? firstChanged.changed
              ? t("opt.vsOriginal", {
                  d: signed(firstChanged.after - firstChanged.before, 6),
                })
              : t("opt.unchanged")
            : undefined
        }
        testId="cmp-card-var"
      />
    </div>
  );
}

function StepSection({
  res,
  players,
  candModel,
}: {
  res: Record<string, SimulationResult>;
  players: PlayerType[];
  candModel: EconomyModel;
}) {
  const { t, lang } = useT();
  const pl = players[0]!;
  const names = new Map(candModel.facilities.map((f) => [f.id, f.name]));
  const cycle1 = (r: SimulationResult | undefined) => {
    const out: Array<{ label: string; t: number }> = [
      { label: t("sim.start"), t: 0 },
    ];
    for (const e of r?.timeline ?? []) {
      if (e.type === "purchase" && e.rebirthCount === 0)
        out.push({
          label: `${names.get(e.facilityId) ?? e.facilityId}${e.level > 1 ? ` Lv${e.level}` : ""}`,
          t: e.time,
        });
      if (e.type === "rebirth" && e.rebirthIndex === 1) {
        out.push({ label: t("sim.rebirthShort"), t: e.time });
        break;
      }
    }
    return out;
  };
  const o = cycle1(res[`o:${pl.id}`]);
  const n = cycle1(res[`n:${pl.id}`]);
  const len = Math.max(o.length, n.length);
  const steps = Array.from({ length: len }, (_, i) => ({
    label: (n[i] ?? o[i])!.label,
    old: o[i]?.t ?? null,
    cur: n[i]?.t ?? null,
  }));
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          {t("sim.stepChart")}{" "}
          <small className="muted">
            · {pl.name} · {t("sim.cycleN", { n: 1 })}
          </small>
        </h2>
        <span className="legend">
          <span className="old">{t("cmp.original")}</span>
          <span className="new">{t("opt.after")}</span>
        </span>
      </div>
      <StepCompareChart
        steps={steps}
        unit={lang === "ko" ? "초" : "s"}
        oldName={t("cmp.original")}
        newName={t("opt.after")}
        testId="cmp-step-chart"
      />
    </section>
  );
}

function PlayerMetrics({
  players,
  res,
}: {
  players: PlayerType[];
  res: Record<string, SimulationResult>;
}) {
  const { t, lang } = useT();
  const rows: Array<{
    key: string;
    label: string;
    get: (r: SimulationResult) => number | null;
    time: boolean;
  }> = [
    {
      key: "first",
      label: t("sim.firstRebirth"),
      get: (r) => r.summary.rebirths[0]?.endTime ?? null,
      time: true,
    },
    {
      key: "goal",
      label: t("sim.goalTime"),
      get: (r) => (r.summary.goalReached ? r.summary.totalSeconds : null),
      time: true,
    },
    {
      key: "wait",
      label: t("sim.maxWait"),
      get: (r) =>
        r.summary.eventCount
          ? Math.max(
              r.summary.waits.maxPurchaseWaitSeconds,
              r.summary.waits.maxRebirthWaitSeconds,
            )
          : null,
      time: true,
    },
    {
      key: "count",
      label: t("sim.purchases"),
      get: (r) => r.summary.purchaseCount,
      time: false,
    },
  ];
  const fmt = (v: number | null, time: boolean) =>
    time ? secs(v, lang) : num(v, 0);
  return (
    <>
      <section className="panel clip-children">
        <PanelHead title={t("cmp.metrics")} />
        <div className="table-wrap">
          <table data-testid="cmp-metrics">
            <thead>
              <tr>
                <th>{t("sim.player")}</th>
                <th>{t("cmp.metric")}</th>
                <th>{t("cmp.original")}</th>
                <th>{t("opt.after")}</th>
                <th>{t("cmp.change")}</th>
                <th>{t("cmp.rate")}</th>
              </tr>
            </thead>
            <tbody>
              {players.flatMap((pl) => {
                const o = res[`o:${pl.id}`];
                const n = res[`n:${pl.id}`];
                return rows.map((m, i) => {
                  const a = o ? m.get(o) : null;
                  const b = n ? m.get(n) : null;
                  return (
                    <tr key={`${pl.id}:${m.key}`}>
                      <td>{i === 0 ? pl.name : ""}</td>
                      <td>{m.label}</td>
                      <td className="old">{fmt(a, m.time)}</td>
                      <td className="new">{fmt(b, m.time)}</td>
                      <td>
                        {a !== null && b !== null ? signed(b - a, 2) : "—"}
                      </td>
                      <td>{pct(rate(a, b))}</td>
                    </tr>
                  );
                });
              })}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <PanelHead title={t("cmp.growth")}>
          <span className="legend">
            <span className="old">{t("cmp.original")}</span>
            <span className="new">{t("opt.after")}</span>
          </span>
        </PanelHead>
        <IncomeChart
          testId="cmp-growth"
          series={players.flatMap((pl, i) => [
            {
              key: `o:${pl.id}`,
              name: `${pl.name} · ${t("cmp.original")}`,
              points: res[`o:${pl.id}`]?.incomeSeries ?? [],
              color: players.length === 1 ? OLD : SERIES[i % SERIES.length]!,
              dashed: true,
            },
            {
              key: `n:${pl.id}`,
              name: `${pl.name} · ${t("opt.after")}`,
              points: res[`n:${pl.id}`]?.incomeSeries ?? [],
              color: SERIES[i % SERIES.length]!,
            },
          ])}
          xLabel={t("sim.time")}
          yLabel={t("unitCps")}
          unit={` ${t("unitCps")}`}
          xUnit={lang === "ko" ? "초" : " s"}
        />
      </section>
    </>
  );
}
