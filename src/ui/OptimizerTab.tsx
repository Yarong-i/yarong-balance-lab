import { useEffect, useMemo, useRef, useState } from 'react';
import {
  detectConflicts,
  OPTIMIZATION_PRESETS,
  readValue,
  validateProblem,
  variableLabel,
  type AlgorithmType,
  type CandidateResult,
  type MetricRef,
  type OptimizationProblem,
  type OptimizationProgress,
  type OptimizationResult,
  type OptimizerSettings,
  type Target,
  type TargetResult,
  type TargetType,
  type VariableSpec,
} from '../optimizer/index.ts';
import { OptimizerClient } from '../workers/optimizerClient.ts';
import { fmtNum } from './format.ts';
import type { Lang } from './i18n.ts';
import { OPT_DICTS, type OptDict } from './optI18n.ts';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function metricLabel(m: MetricRef, lang: Lang): string {
  const ko = lang === 'ko';
  switch (m.kind) {
    case 'rebirthCycleTime':
      return ko ? `${m.rebirth}회차 환생 소요 시간` : `Rebirth ${m.rebirth} cycle time`;
    case 'rebirthCumulativeTime':
      return ko ? `${m.rebirth}번째 환생 누적 시간` : `Time to rebirth ${m.rebirth}`;
    case 'facilityFirstPurchase':
      return ko ? `${m.facilityId} 최초 구매 시간` : `${m.facilityId} first purchase`;
    case 'maxPurchaseWait':
      return ko ? '최대 구매 대기' : 'Max purchase wait';
    case 'maxRebirthWait':
      return ko ? '최대 환생 대기' : 'Max rebirth wait';
    case 'purchaseCount':
      return ko ? '전체 구매 횟수' : 'Total purchases';
    case 'goalTime':
      return ko ? '전체 목표 달성 시간' : 'Total goal time';
  }
}

function goalLabel(t: Target, d: OptDict): string {
  switch (t.type) {
    case 'equal':
      return `= ${fmtNum(t.value, 10)}${t.tolerance ? ` ± ${fmtNum(t.tolerance, 6)}` : ''}`;
    case 'atLeast':
      return `≥ ${fmtNum(t.value, 6)}`;
    case 'atMost':
      return `≤ ${fmtNum(t.value, 6)}`;
    case 'range':
      return `${fmtNum(t.min, 6)} ~ ${fmtNum(t.max, 6)}`;
  }
  return d.none;
}

function NumIn({ value, onChange, disabled }: { value: number | undefined; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <input
      className="num-in"
      type="number"
      step="any"
      disabled={disabled}
      value={value ?? ''}
      onChange={(e) => {
        const v = e.target.valueAsNumber;
        if (Number.isFinite(v)) onChange(v);
      }}
    />
  );
}

function targetCell(r: TargetResult | undefined, d: OptDict): string {
  if (!r) return d.none;
  if (r.status !== 'ok') return `${d[`status.${r.status}`]}${r.value !== null ? ` (${fmtNum(r.value, 4)})` : ''}`;
  return `${fmtNum(r.value, 4)} · e=${fmtNum(r.normalizedError, 4)} · ${r.satisfied ? '✔' : '✘'}`;
}

export function OptimizerTab({ lang }: { lang: Lang }) {
  const d = OPT_DICTS[lang];
  const [presetId, setPresetId] = useState(OPTIMIZATION_PRESETS[0]!.id);
  const preset = OPTIMIZATION_PRESETS.find((p) => p.id === presetId)!;
  const [problem, setProblem] = useState<OptimizationProblem>(() => clone(preset.problem));
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [algorithm, setAlgorithm] = useState<AlgorithmType>('exhaustive');
  const [seed, setSeed] = useState(1);
  const [budget, setBudget] = useState<number | null>(null);
  const [maxComb, setMaxComb] = useState(100_000);
  const [population, setPopulation] = useState(100);
  const [generations, setGenerations] = useState(100);
  const [patience, setPatience] = useState(20);
  const [showAll, setShowAll] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<OptimizationProgress | null>(null);
  const [result, setResult] = useState<OptimizationResult | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const client = useRef<OptimizerClient | null>(null);

  useEffect(() => () => client.current?.stop(), []);

  const issues = useMemo(() => validateProblem(problem), [problem]);
  const conflicts = useMemo(() => (issues.length === 0 ? detectConflicts(problem) : []), [problem, issues]);
  const combos = useMemo(
    () =>
      issues.length === 0
        ? problem.variables.filter((v) => v.enabled).reduce((n, v) => n * (Math.floor((v.max - v.min) / v.step + 1e-9) + 1), 1)
        : null,
    [problem, issues],
  );

  const resetOutputs = () => {
    client.current?.stop();
    setRunning(false);
    setProgress(null);
    setResult(null);
    setCancelled(false);
    setRunError(null);
  };

  const selectPreset = (id: string) => {
    resetOutputs();
    setPresetId(id);
    setProblem(clone(OPTIMIZATION_PRESETS.find((p) => p.id === id)!.problem));
    setJsonText('');
  };

  const updateVar = (id: string, patch: Partial<VariableSpec>) =>
    setProblem((p) => ({ ...p, variables: p.variables.map((v) => (v.id === id ? { ...v, ...patch } : v)) }));
  const updateTarget = (id: string, patch: Partial<Target>) =>
    setProblem((p) => ({ ...p, targets: p.targets.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));

  const run = () => {
    // A new run never shows anything from the previous one.
    resetOutputs();
    const settings: OptimizerSettings = {
      algorithm,
      seed,
      maxCombinations: maxComb,
      ...(budget !== null ? { maxEvaluations: budget } : {}),
      genetic: { populationSize: population, generations, patience },
    };
    client.current ??= new OptimizerClient();
    setRunning(true);
    client.current.start(problem, settings, {
      onProgress: (p) => setProgress(p),
      onDone: (r) => {
        setResult(r);
        setRunning(false);
      },
      onError: (m) => {
        setRunError(m);
        setRunning(false);
      },
    });
  };

  const cancel = () => {
    client.current?.stop();
    setRunning(false);
    setCancelled(true);
  };

  const varsShown = problem.variables.filter((v) => showAll || v.enabled);
  const pct = progress?.plannedWork ? Math.min(100, (100 * progress.doneWork) / progress.plannedWork) : null;

  return (
    <div className="opt">
      <section className="controls">
        <label>
          {d.preset}
          <select value={presetId} onChange={(e) => selectPreset(e.target.value)} disabled={running}>
            {OPTIMIZATION_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>{p.title[lang]}</option>
            ))}
          </select>
        </label>
        <label>
          {d.algorithm}
          <select value={algorithm} onChange={(e) => setAlgorithm(e.target.value as AlgorithmType)} disabled={running}>
            {(['exhaustive', 'random', 'genetic', 'differential'] as const).map((a) => (
              <option key={a} value={a}>{d[`algo.${a}`]}</option>
            ))}
          </select>
        </label>
        <label>
          {d.seed}
          <input type="number" min={0} value={seed} disabled={running} onChange={(e) => setSeed(Math.max(0, Math.trunc(e.target.valueAsNumber || 0)))} />
        </label>
        <label title={d.budgetHint}>
          {d.budget}
          <input
            type="number"
            min={1}
            placeholder={d.budgetHint}
            value={budget ?? ''}
            disabled={running}
            onChange={(e) => setBudget(Number.isFinite(e.target.valueAsNumber) ? Math.max(1, Math.trunc(e.target.valueAsNumber)) : null)}
          />
        </label>
        {algorithm === 'exhaustive' && (
          <label>
            {d.maxComb}
            <input type="number" min={1} value={maxComb} disabled={running} onChange={(e) => setMaxComb(Math.max(1, Math.trunc(e.target.valueAsNumber || 1)))} />
          </label>
        )}
        {algorithm === 'genetic' && (
          <>
            <label>
              {d.population}
              <input type="number" min={2} value={population} disabled={running} onChange={(e) => setPopulation(Math.max(2, Math.trunc(e.target.valueAsNumber || 2)))} />
            </label>
            <label>
              {d.generations}
              <input type="number" min={1} value={generations} disabled={running} onChange={(e) => setGenerations(Math.max(1, Math.trunc(e.target.valueAsNumber || 1)))} />
            </label>
            <label>
              {d.patience}
              <input type="number" min={0} value={patience} disabled={running} onChange={(e) => setPatience(Math.max(0, Math.trunc(e.target.valueAsNumber || 0)))} />
            </label>
          </>
        )}
        {!running ? (
          <button className="primary" onClick={run} disabled={issues.length > 0}>{d.run}</button>
        ) : (
          <button className="danger" onClick={cancel}>{d.cancel}</button>
        )}
      </section>

      <p className="note">{preset.note[lang]}</p>
      <p className="muted">{d.combinations}: {combos === null ? d.none : combos.toLocaleString()}</p>

      {(running || progress || cancelled) && !result && (
        <section className="progress-box" data-testid="progress">
          <div>
            <strong>{running ? d.running : cancelled ? d.cancelled : ''}</strong>{' '}
            {d.progress}: {pct !== null ? `${pct.toFixed(1)}%` : d.none} · {d.evaluations}: {progress?.evaluations ?? 0} · {d.cacheHits}: {progress?.cacheHits ?? 0}
          </div>
          <div className="bar"><div style={{ width: `${pct ?? 0}%` }} /></div>
          {progress?.best && (
            <div className="muted">
              {d.currentBest}: {d.loss} {fmtNum(progress.best.evaluation.totalLoss, 6)} · {progress.best.values.map((v) => fmtNum(v, 6)).join(', ')}
            </div>
          )}
        </section>
      )}
      {runError && <section className="issues"><p>{runError}</p></section>}

      {issues.length > 0 && (
        <section className="issues">
          <h2>{d.issues}</h2>
          <ul>{issues.map((i, k) => <li key={k}><code>{i.path}</code> [{i.code}] {i.message}</li>)}</ul>
        </section>
      )}
      {conflicts.length > 0 && (
        <section className="issues">
          <h2>{d.conflicts}</h2>
          <ul>{conflicts.map((c, k) => <li key={k}>[{c.code}] {c.message}</li>)}</ul>
        </section>
      )}

      {result && <ResultView r={result} problem={problem} d={d} lang={lang} />}

      <section>
        <h2>
          {d.variablesTitle}{' '}
          <label className="inline"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> {d.showAll}</label>
        </h2>
        <table>
          <thead>
            <tr><th>{d.enabled}</th><th>{d.variable}</th><th>{d.original}</th><th>{d.min}</th><th>{d.max}</th><th>{d.step}</th><th>{d.integer}</th></tr>
          </thead>
          <tbody>
            {varsShown.map((v) => (
              <tr key={v.id} className={v.enabled ? '' : 'disabled'}>
                <td><input type="checkbox" checked={v.enabled} disabled={running} onChange={(e) => updateVar(v.id, { enabled: e.target.checked })} /></td>
                <td>{variableLabel(v.target)}</td>
                <td className="num">{fmtNum(readValue(problem.baseModel, v.target), 6)}</td>
                <td><NumIn value={v.min} disabled={running || !v.enabled} onChange={(x) => updateVar(v.id, { min: x })} /></td>
                <td><NumIn value={v.max} disabled={running || !v.enabled} onChange={(x) => updateVar(v.id, { max: x })} /></td>
                <td><NumIn value={v.step} disabled={running || !v.enabled} onChange={(x) => updateVar(v.id, { step: x })} /></td>
                <td><input type="checkbox" checked={v.integer} disabled={running || !v.enabled} onChange={(e) => updateVar(v.id, { integer: e.target.checked })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>{d.targetsTitle}</h2>
        <table>
          <thead>
            <tr>
              <th>ID</th><th>{d.scenario}</th><th>{d.metric}</th><th>{d.type}</th><th>{d.value} / {d.min}</th><th>{d.max}</th>
              <th>{d.tolerance}</th><th>{d.required}</th><th>{d.weight}</th><th>{d.scale}</th>
            </tr>
          </thead>
          <tbody>
            {problem.targets.map((t) => (
              <tr key={t.id}>
                <td>{t.id}</td>
                <td>{t.scenarioId}</td>
                <td>{metricLabel(t.metric, lang)}</td>
                <td>
                  <select
                    value={t.type}
                    disabled={running}
                    onChange={(e) => {
                      const type = e.target.value as TargetType;
                      const v = t.value ?? t.min ?? 0;
                      updateTarget(t.id, type === 'range' ? { type, min: t.min ?? v, max: t.max ?? v } : { type, value: v });
                    }}
                  >
                    {(['equal', 'atLeast', 'atMost', 'range'] as const).map((x) => <option key={x} value={x}>{d[`type.${x}`]}</option>)}
                  </select>
                </td>
                <td>
                  {t.type === 'range'
                    ? <NumIn value={t.min} disabled={running} onChange={(x) => updateTarget(t.id, { min: x })} />
                    : <NumIn value={t.value} disabled={running} onChange={(x) => updateTarget(t.id, { value: x })} />}
                </td>
                <td>{t.type === 'range' ? <NumIn value={t.max} disabled={running} onChange={(x) => updateTarget(t.id, { max: x })} /> : d.none}</td>
                <td>{t.type === 'equal' ? <NumIn value={t.tolerance ?? 0} disabled={running} onChange={(x) => updateTarget(t.id, { tolerance: x })} /> : d.none}</td>
                <td><input type="checkbox" checked={t.required} disabled={running} onChange={(e) => updateTarget(t.id, { required: e.target.checked })} /></td>
                <td><NumIn value={t.weight} disabled={running} onChange={(x) => updateTarget(t.id, { weight: x })} /></td>
                <td><NumIn value={t.scale} disabled={running} onChange={(x) => updateTarget(t.id, { scale: x })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2>{d.scenariosTitle}</h2>
        <ul className="plain">
          {problem.scenarios.map((s) => (
            <li key={s.id}><code>{s.id}</code> {s.name} · {d.strategy}: {s.strategy.type} · {d.incomeMult}: ×{s.incomeMultiplier ?? problem.baseModel.base.incomeMultiplier}</li>
          ))}
        </ul>
      </section>

      <details className="json" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) setJsonText(JSON.stringify(problem, null, 2)); }}>
        <summary>{d.jsonTitle}</summary>
        <textarea spellCheck={false} value={jsonText} onChange={(e) => setJsonText(e.target.value)} />
        <button
          disabled={running}
          onClick={() => {
            try {
              const p = JSON.parse(jsonText) as OptimizationProblem;
              resetOutputs();
              setProblem(p);
              setJsonError(null);
            } catch (err) {
              setJsonError((err as Error).message);
            }
          }}
        >
          {d.apply}
        </button>
        {jsonError && <span className="err"> {jsonError}</span>}
      </details>
    </div>
  );
}

export function ResultView({ r, problem, d, lang }: { r: OptimizationResult; problem: OptimizationProblem; d: OptDict; lang: Lang }) {
  const dup = r.candidateRequests > 0 ? r.cacheHits / r.candidateRequests : 0;
  const hist = r.history.length > 24
    ? r.history.filter((_, i) => i % Math.ceil(r.history.length / 24) === 0 || i === r.history.length - 1)
    : r.history;
  const maxLog = Math.max(1e-12, ...r.history.map((h) => Math.log10(1 + h.bestTotalLoss)));
  return (
    <section className="result" data-testid="opt-result">
      <h2>
        {d.resultTitle}: <span className={r.proven ? 'tag proven' : 'tag heuristic'}>{r.proven ? d.provenLabel : d.heuristicLabel}</span>
      </h2>
      <table className="kv">
        <tbody>
          <tr><th>{d.outcome}</th><td data-testid="outcome">{d[`outcome.${r.outcome}`]}</td></tr>
          <tr><th>{d.termination}</th><td data-testid="termination">{d[`term.${r.terminationReason}`]}</td></tr>
          <tr><th>{d.combinations}</th><td>{r.totalCombinations.toLocaleString()}</td></tr>
          <tr><th>{d.evaluations}</th><td data-testid="evaluations">{r.evaluations.toLocaleString()}</td></tr>
          <tr><th>{d.cacheHits}</th><td>{r.cacheHits.toLocaleString()} ({d.dupRatio} {(dup * 100).toFixed(1)}%)</td></tr>
          <tr><th>{d.errorEvals}</th><td>{r.errorEvaluations.toLocaleString()}</td></tr>
          <tr><th>{d.elapsed}</th><td>{fmtNum(r.elapsedMs, 1)} ms</td></tr>
          <tr><th>{d.reproduce}</th><td>{r.seed} ({r.algorithm})</td></tr>
          {r.best && <tr><th>{d.loss} / {d.reqLoss}</th><td>{fmtNum(r.best.evaluation.totalLoss, 8)} / {fmtNum(r.best.evaluation.requiredLoss, 8)}</td></tr>}
        </tbody>
      </table>
      {r.issues.length > 0 && <ul className="issues">{r.issues.map((i, k) => <li key={k}>[{i.code}] {i.message}</li>)}</ul>}

      {r.best && (
        <>
          <h2>{d.changesTitle}</h2>
          <table data-testid="changes">
            <thead><tr><th>{d.variable}</th><th>{d.original}</th><th>{d.recommended}</th><th>{d.changed}</th></tr></thead>
            <tbody>
              {r.changes.map((c) => (
                <tr key={c.variableId} className={c.changed ? 'changed' : ''}>
                  <td>{c.label}</td><td className="num">{fmtNum(c.original, 6)}</td><td className="num">{fmtNum(c.recommended, 6)}</td><td>{c.changed ? d.yes : d.no}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2>{d.diagTitle}</h2>
          <ul className="plain" data-testid="diagnostics">
            {r.diagnostics.atBoundary.length > 0 && <li>{d.diagBoundary}: {r.diagnostics.atBoundary.join(', ')}</li>}
            {r.diagnostics.inertFacilities.length > 0 && <li>{d.diagInert}: {r.diagnostics.inertFacilities.join(', ')}</li>}
            {r.diagnostics.neverPurchased.length > 0 && <li>{d.diagNever}: {r.diagnostics.neverPurchased.map((x) => `${x.scenarioId}/${x.facilityId}`).join(', ')}</li>}
            {r.diagnostics.noPaybackBeforeGoal.length > 0 && <li>{d.diagPayback}: {r.diagnostics.noPaybackBeforeGoal.map((x) => `${x.scenarioId}/${x.facilityId}`).join(', ')}</li>}
            {Object.values(r.diagnostics).every((v) => v.length === 0) && <li>{d.diagNone}</li>}
          </ul>

          <h2>{d.targetResults}</h2>
          <table>
            <thead><tr><th>ID</th><th>{d.scenario}</th><th>{d.metric}</th><th>{d.type}</th><th>{d.required}</th><th>{d.original}</th><th>{d.recommended}</th></tr></thead>
            <tbody>
              {problem.targets.map((t, i) => (
                <tr key={t.id} className={r.best!.evaluation.targets[i]?.satisfied ? 'met' : 'unmet'}>
                  <td>{t.id}</td><td>{t.scenarioId}</td><td>{metricLabel(t.metric, lang)}</td><td>{goalLabel(t, d)}</td>
                  <td>{t.required ? d.yes : d.no}</td>
                  <td>{targetCell(r.original?.evaluation.targets[i], d)}</td>
                  <td>{targetCell(r.best!.evaluation.targets[i], d)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2>{d.topTitle}</h2>
          <table data-testid="top">
            <thead>
              <tr><th>{d.rank}</th>{r.variableIds.map((id) => <th key={id}>{id}</th>)}<th>{d.required}</th><th>{d.loss}</th><th>Δ</th></tr>
            </thead>
            <tbody>
              {r.top.map((c: CandidateResult, k) => (
                <tr key={c.key}>
                  <td>#{k + 1}</td>
                  {c.values.map((v, i) => <td key={i} className="num">{fmtNum(v, 6)}</td>)}
                  <td>{c.evaluation.requiredSatisfied ? '✔' : '✘'}</td>
                  <td className="num">{fmtNum(c.evaluation.totalLoss, 8)}</td>
                  <td className="num">{fmtNum(c.evaluation.changeDistance, 4)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2>{d.historyTitle}</h2>
          <table className="history">
            <thead><tr><th>{d.iteration}</th><th>{d.evaluations}</th><th>{d.required}</th><th>{d.loss}</th><th></th></tr></thead>
            <tbody>
              {hist.map((h) => (
                <tr key={`${h.iteration}-${h.evaluations}`}>
                  <td>{h.iteration}</td><td className="num">{h.evaluations}</td><td>{h.bestRequiredSatisfied ? '✔' : '✘'}</td>
                  <td className="num">{fmtNum(h.bestTotalLoss, 8)}</td>
                  <td className="barcell"><div style={{ width: `${(100 * Math.log10(1 + h.bestTotalLoss)) / maxLog}%` }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
