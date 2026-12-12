import { useMemo, useState } from 'react';
import {
  EXAMPLES,
  parseModel,
  serializeModel,
  simulate,
  type EconomyModel,
  type PlanStep,
  type RecordMode,
  type SimulationResult,
  type StrategyConfig,
  type StrategyType,
  type ValidationIssue,
} from './engine/index.ts';
import { fmtNum, fmtTime } from './ui/format.ts';
import { DICTS, type Dict, type Lang } from './ui/i18n.ts';
import { OptimizerTab } from './ui/OptimizerTab.tsx';
import { OPT_DICTS } from './ui/optI18n.ts';

const STRATEGIES: StrategyType[] = ['cheapest', 'efficiency', 'ordered', 'random'];
const TIMELINE_LIMIT = 400;

function toStrategy(type: StrategyType, plan: PlanStep[]): StrategyConfig {
  return type === 'ordered' ? { type, plan } : { type };
}

interface RunOutput {
  result: SimulationResult;
  comparison: Array<{ type: StrategyType; result: SimulationResult }>;
  model: EconomyModel;
}

export function App() {
  const [lang, setLang] = useState<Lang>('ko');
  const [tab, setTab] = useState<'sim' | 'opt'>('sim');
  const t = DICTS[lang];
  const o = OPT_DICTS[lang];
  return (
    <div className="app">
      <header>
        <div>
          <h1>{t.appTitle}</h1>
          <p className="muted">{t.subtitle}</p>
        </div>
        <div className="lang">
          <button className={lang === 'ko' ? 'on' : ''} onClick={() => setLang('ko')}>한국어</button>
          <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>English</button>
        </div>
      </header>
      <nav className="tabs">
        <button className={tab === 'sim' ? 'on' : ''} onClick={() => setTab('sim')}>{o.tabSim}</button>
        <button className={tab === 'opt' ? 'on' : ''} onClick={() => setTab('opt')}>{o.tabOpt}</button>
      </nav>
      {/* Both tabs stay mounted so a running optimisation survives tab switches. */}
      <div hidden={tab !== 'sim'}><SimulationTab lang={lang} /></div>
      <div hidden={tab !== 'opt'}><OptimizerTab lang={lang} /></div>
    </div>
  );
}

function SimulationTab({ lang }: { lang: Lang }) {
  const t = DICTS[lang];
  const [exampleId, setExampleId] = useState(EXAMPLES[0]!.id);
  const example = EXAMPLES.find((e) => e.id === exampleId)!;
  const [strategy, setStrategy] = useState<StrategyType>('efficiency');
  const [recordMode, setRecordMode] = useState<RecordMode>('detailed');
  const [seed, setSeed] = useState(1);
  const [modelText, setModelText] = useState(() => serializeModel(example.model));
  const [planText, setPlanText] = useState(() => JSON.stringify(example.orderedPlan, null, 2));
  const [customModel, setCustomModel] = useState<EconomyModel | null>(null);
  const [inputIssues, setInputIssues] = useState<ValidationIssue[]>([]);
  const [output, setOutput] = useState<RunOutput | null>(null);

  const activeModel = customModel ?? example.model;

  const selectExample = (id: string) => {
    const ex = EXAMPLES.find((e) => e.id === id)!;
    setExampleId(id);
    setCustomModel(null);
    setModelText(serializeModel(ex.model));
    setPlanText(JSON.stringify(ex.orderedPlan, null, 2));
    setInputIssues([]);
    setOutput(null);
  };

  const applyModel = () => {
    const parsed = parseModel(modelText);
    if (parsed.ok) {
      setCustomModel(parsed.model);
      setInputIssues([]);
    } else {
      setInputIssues(parsed.issues);
    }
  };

  const run = () => {
    let plan: PlanStep[];
    try {
      plan = JSON.parse(planText) as PlanStep[];
    } catch (e) {
      setInputIssues([{ path: 'plan', code: 'invalid-json', message: (e as Error).message }]);
      return;
    }
    setInputIssues([]);
    const result = simulate(activeModel, { strategy: toStrategy(strategy, plan), recordMode, seed });
    const comparison = (['cheapest', 'efficiency', 'ordered'] as const).map((type) => ({
      type,
      result: simulate(activeModel, { strategy: toStrategy(type, plan), recordMode: 'summary', seed }),
    }));
    setOutput({ result, comparison, model: activeModel });
  };

  return (
    <div>
      <section className="controls">
        <label>
          {t.example}
          <select value={exampleId} onChange={(e) => selectExample(e.target.value)}>
            {EXAMPLES.map((ex) => (
              <option key={ex.id} value={ex.id}>{ex.title[lang]}</option>
            ))}
          </select>
        </label>
        <label>
          {t.strategy}
          <select value={strategy} onChange={(e) => setStrategy(e.target.value as StrategyType)}>
            {STRATEGIES.map((s) => (
              <option key={s} value={s}>{t[`strategy.${s}`]}</option>
            ))}
          </select>
        </label>
        <label>
          {t.recordMode}
          <select value={recordMode} onChange={(e) => setRecordMode(e.target.value as RecordMode)}>
            <option value="detailed">{t.detailed}</option>
            <option value="summary">{t.summary}</option>
          </select>
        </label>
        <label>
          {t.seed}
          <input type="number" min={0} value={seed} onChange={(e) => setSeed(Math.max(0, Math.trunc(Number(e.target.value) || 0)))} />
        </label>
        <button className="primary" onClick={run}>{t.run}</button>
      </section>

      <p className="note">
        {customModel ? <strong>{t.customModel}: {customModel.name}. </strong> : null}
        {example.note[lang]} <em>{t.disclaimer}</em>
      </p>

      <details className="json">
        <summary>{t.modelTitle} · {t.planTitle}</summary>
        <div className="json-grid">
          <textarea spellCheck={false} value={modelText} onChange={(e) => setModelText(e.target.value)} />
          <textarea spellCheck={false} value={planText} onChange={(e) => setPlanText(e.target.value)} />
        </div>
        <button onClick={applyModel}>{t.apply}</button>{' '}
        <button onClick={() => selectExample(exampleId)}>{t.resetModel}</button>
      </details>

      <IssueList issues={[...inputIssues, ...(output?.result.issues ?? [])]} t={t} />

      {output && output.result.issues.length === 0 && (
        <>
          <ResultTables r={output.result} model={output.model} t={t} />
          <Timeline r={output.result} model={output.model} t={t} />
          <Comparison rows={output.comparison} t={t} />
        </>
      )}
    </div>
  );
}

function IssueList({ issues, t }: { issues: ValidationIssue[]; t: Dict }) {
  if (issues.length === 0) return null;
  return (
    <section className="issues">
      <h2>{t.issuesTitle}</h2>
      <ul>
        {issues.map((i, k) => (
          <li key={k}><code>{i.path}</code> [{i.code}] {i.message}</li>
        ))}
      </ul>
    </section>
  );
}

function useNames(model: EconomyModel) {
  return useMemo(() => new Map(model.facilities.map((f) => [f.id, f.name])), [model]);
}

export function ResultTables({ r, model, t }: { r: SimulationResult; model: EconomyModel; t: Dict }) {
  const s = r.summary;
  const names = useNames(model);
  const rows: Array<[string, string]> = [
    [t.goalReached, s.goalReached ? t.yes : t.no],
    [t.endReason, t[`reason.${s.endReason}`]],
    [t.totalTime, `${fmtTime(s.totalSeconds)} (${fmtNum(s.totalSeconds)} s)`],
    [t.rebirths, `${s.rebirthCount} / ${s.targetRebirths}`],
    [t.produced, fmtNum(s.totals.produced)],
    [t.spentFacilities, fmtNum(s.totals.spentOnFacilities)],
    [t.spentRebirths, fmtNum(s.totals.spentOnRebirths)],
    [t.lostOnRebirth, fmtNum(s.totals.lostOnRebirth)],
    [t.grantedOnReset, fmtNum(s.totals.grantedOnReset)],
    [t.finalCurrency, fmtNum(s.totals.finalCurrency)],
    [t.maxPurchaseWait, fmtTime(s.waits.maxPurchaseWaitSeconds)],
    [t.maxRebirthWait, fmtTime(s.waits.maxRebirthWaitSeconds)],
    [t.avgWait, fmtTime(s.waits.averageWaitSeconds)],
    [t.incomeInitialFinalPeak, `${fmtNum(s.income.initial)} / ${fmtNum(s.income.final)} / ${fmtNum(s.income.peak)}`],
    [t.purchaseCount, String(s.purchaseCount)],
    [t.conservation, s.totals.conservationError.toExponential(2)],
    [t.warnings, s.warnings.length ? s.warnings.join(', ') : '—'],
  ];
  return (
    <section className="grid">
      <div>
        <h2>{t.resultTitle}</h2>
        <table className="kv">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}><th>{k}</th><td>{v}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <h2>{t.cyclesTitle}</h2>
        <table>
          <thead>
            <tr><th>{t.cycle}</th><th>{t.start}</th><th>{t.end}</th><th>{t.duration}</th><th>{t.purchases}</th><th>{t.cost}</th><th>{t.lost}</th></tr>
          </thead>
          <tbody>
            {s.rebirths.map((c) => (
              <tr key={c.index}>
                <td>#{c.index}</td><td>{fmtTime(c.startTime)}</td><td>{fmtTime(c.endTime)}</td>
                <td>{fmtTime(c.durationSeconds)}</td><td className="num">{c.purchaseCount}</td>
                <td className="num">{fmtNum(c.cost)}</td><td className="num">{fmtNum(c.currencyLost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2>{t.facilitiesTitle}</h2>
        <table>
          <thead>
            <tr><th>{t.facility}</th><th>{t.count}</th><th>{t.firstTime}</th><th>{t.spent}</th><th>{t.firstPayback}</th><th>{t.avgPayback}</th></tr>
          </thead>
          <tbody>
            {s.facilities.map((f) => (
              <tr key={f.facilityId}>
                <td>{names.get(f.facilityId)}</td><td className="num">{f.purchaseCount}</td>
                <td>{fmtTime(f.firstPurchaseTime)}</td><td className="num">{fmtNum(f.totalSpent)}</td>
                <td>{fmtTime(f.firstPaybackSeconds)}</td><td>{fmtTime(f.averagePaybackSeconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Timeline({ r, model, t }: { r: SimulationResult; model: EconomyModel; t: Dict }) {
  const names = useNames(model);
  if (!r.timeline) {
    return (
      <section>
        <h2>{t.timelineTitle}</h2>
        <p className="muted">{t.timelineSummaryOnly}</p>
      </section>
    );
  }
  const shown = r.timeline.slice(0, TIMELINE_LIMIT);
  return (
    <section>
      <h2>{t.timelineTitle}</h2>
      {r.timeline.length > TIMELINE_LIMIT && <p className="muted">{t.timelineTruncated(TIMELINE_LIMIT, r.timeline.length)}</p>}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>#</th><th>{t.time}</th><th>{t.type}</th><th>{t.target}</th><th>{t.level}</th>
              <th>{t.cost}</th><th>{t.wait}</th><th>{t.incomeChange}</th><th>{t.payback}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => {
              if (e.type === 'purchase') {
                return (
                  <tr key={e.seq}>
                    <td>{e.seq + 1}</td><td>{fmtTime(e.time)}</td><td>{t['event.purchase']}</td>
                    <td>{names.get(e.facilityId)}</td><td className="num">{e.level}</td>
                    <td className="num">{fmtNum(e.cost)}</td><td>{fmtTime(e.waitSeconds)}</td>
                    <td className="num">{fmtNum(e.incomeBefore)} → {fmtNum(e.incomeAfter)}</td>
                    <td>{fmtTime(e.paybackSeconds)}</td>
                  </tr>
                );
              }
              if (e.type === 'rebirth') {
                return (
                  <tr key={e.seq} className="rebirth">
                    <td>{e.seq + 1}</td><td>{fmtTime(e.time)}</td><td>{t['event.rebirth']}</td>
                    <td>#{e.rebirthIndex}</td><td></td>
                    <td className="num">{fmtNum(e.cost)}</td><td>{fmtTime(e.waitSeconds)}</td>
                    <td className="num">{fmtNum(e.incomeBefore)} → {fmtNum(e.incomeAfter)}</td><td></td>
                  </tr>
                );
              }
              return (
                <tr key={e.seq} className="end">
                  <td>{e.seq + 1}</td><td>{fmtTime(e.time)}</td><td>{t['event.end']}</td>
                  <td colSpan={6}>{t[`reason.${e.reason}`]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Comparison({ rows, t }: { rows: RunOutput['comparison']; t: Dict }) {
  const best = Math.min(...rows.filter((r) => r.result.summary.goalReached).map((r) => r.result.summary.totalSeconds));
  const metrics: Array<[string, (r: SimulationResult) => string]> = [
    [t.goalReached, (r) => (r.summary.goalReached ? t.yes : t.no)],
    [t.endReason, (r) => t[`reason.${r.summary.endReason}`]],
    [t.totalTime, (r) => fmtTime(r.summary.totalSeconds)],
    [t.cycleTimes, (r) => r.summary.rebirths.map((c) => fmtTime(c.durationSeconds)).join(' · ') || '—'],
    [t.purchaseCount, (r) => String(r.summary.purchaseCount)],
    [t.produced, (r) => fmtNum(r.summary.totals.produced)],
    [t.spentFacilities, (r) => fmtNum(r.summary.totals.spentOnFacilities)],
    [t.lostOnRebirth, (r) => fmtNum(r.summary.totals.lostOnRebirth)],
    [t.maxPurchaseWait, (r) => fmtTime(r.summary.waits.maxPurchaseWaitSeconds)],
    [t.maxRebirthWait, (r) => fmtTime(r.summary.waits.maxRebirthWaitSeconds)],
    [t.warnings, (r) => r.summary.warnings.join(', ') || '—'],
  ];
  return (
    <section>
      <h2>{t.compareTitle}</h2>
      <table>
        <thead>
          <tr>
            <th>{t.metric}</th>
            {rows.map((r) => (
              <th key={r.type} className={r.result.summary.goalReached && r.result.summary.totalSeconds === best ? 'best' : ''}>
                {t[`strategy.${r.type}`]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map(([label, get]) => (
            <tr key={label}>
              <th>{label}</th>
              {rows.map((r) => (
                <td key={r.type}>{r.result.issues.length ? r.result.issues.map((i) => i.code).join(', ') : get(r.result)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
