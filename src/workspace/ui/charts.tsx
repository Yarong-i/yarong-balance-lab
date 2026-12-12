/** Recharts wrappers in the workspace style. Data always comes straight from engine results. */
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, LabelList, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import type { IncomePoint } from '../../engine/index.ts';
import { num } from '../format.ts';
import { reduceLine, reduceSteps } from './chartData.ts';

/**
 * Categorical series colours, fixed order (validated with the dataviz palette checker on the
 * dark chart surface #191a21: lightness band, chroma, CVD ΔE ≥ 9, contrast ≥ 3:1).
 */
export const SERIES = ['#9d8cf0', '#3fb592', '#cf8a40', '#4f95e8', '#e07098', '#9a9d3a'];
export const OLD = '#8b8d9c';
export const NEW = '#b4a4ff';

const axis = { stroke: '#4a4b58', tick: { fill: '#8f91a2', fontSize: 11 }, tickLine: false } as const;
const grid = <CartesianGrid stroke="#2b2c36" strokeDasharray="0" vertical={false} />;


function Tip({ active, payload, label, xLabel, unit, xUnit }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string }>; label?: number | string; xLabel: string; unit: string; xUnit: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rt">
      <div className="muted">
        {xLabel} {typeof label === 'number' ? num(label) : label}
        {xUnit}
      </div>
      {payload.map((p, i) => (
        <div key={i} className="row">
          <span className="swatch" style={{ background: p.color }} />
          <span>{p.name}</span>
          <b className="tip-v">
            {num(p.value ?? null)}
            {unit}
          </b>
        </div>
      ))}
    </div>
  );
}

export interface Series {
  key: string;
  name: string;
  points: IncomePoint[];
  color: string;
  dashed?: boolean;
  /** SVG dash pattern (overrides `dashed`) so series differ by more than colour */
  dash?: string;
}

/** Per-series line patterns and marker shapes, in the same fixed order as SERIES, so players differ by more than colour. */
export const DASHES = ['', '7 4', '2 3', '10 3 2 3', '4 4', '1 5'];
export const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'cross', 'star'] as const;
/** Fill patterns for bars: solid, hatched 45°, hatched 135°, dotted, cross-hatched, horizontal. */
function barFill(id: string, i: number, color: string) {
  const k = i % 6;
  if (k === 0) return null;
  return (
    <pattern key={id} id={id} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform={k === 1 ? 'rotate(45)' : k === 2 ? 'rotate(135)' : undefined}>
      <rect width="6" height="6" fill={color} fillOpacity={0.35} />
      {k === 3 ? <circle cx="3" cy="3" r="1.4" fill={color} /> : k === 4 ? <path d="M0 3H6M3 0V6" stroke={color} strokeWidth="1.5" /> : <path d={k === 5 ? 'M0 3H6' : 'M0 0V6'} stroke={color} strokeWidth="2.5" />}
    </pattern>
  );
}

/** Income per second over time (step lines; one per series on a shared time axis). */
export function IncomeChart(props: { series: Series[]; xLabel: string; yLabel: string; unit: string; xUnit: string; rebirths?: number[]; marks?: Array<{ x: number; color: string; dash?: string }>; height?: number; testId?: string }) {
  const maxX = Math.max(0, ...props.series.map((s) => s.points[s.points.length - 1]?.time ?? 0));
  return (
    <div className="chart-box" style={props.height ? { height: props.height } : undefined} data-testid={props.testId}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart margin={{ top: 10, right: 16, bottom: 4, left: 4 }}>
          {grid}
          <XAxis dataKey="time" type="number" domain={[0, maxX || 1]} {...axis} tickFormatter={(v: number) => num(v, 0)} allowDuplicatedCategory={false} />
          <YAxis {...axis} width={64} tickFormatter={(v: number) => num(v, 1)} label={{ value: props.yLabel, angle: -90, position: 'insideLeft', fill: '#8f91a2', fontSize: 11, dx: 4 }} />
          <Tooltip content={<Tip xLabel={props.xLabel} unit={props.unit} xUnit={props.xUnit} />} cursor={{ stroke: '#5b5c6c' }} />
          {props.series.length > 1 && <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: '#a0a2b2' }} />}
          {(props.rebirths ?? []).map((x, i) => (
            <ReferenceLine key={i} x={x} stroke="#4b4560" strokeDasharray="3 4" />
          ))}
          {(props.marks ?? []).map((m, i) => (
            <ReferenceLine key={`m${i}`} x={m.x} stroke={m.color} strokeOpacity={0.55} strokeDasharray={m.dash || '3 4'} />
          ))}
          {props.series.map((s) => (
            <Line
              key={s.key}
              data={reduceSteps(s.points)}
              dataKey="incomePerSecond"
              name={s.name}
              type="stepAfter"
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray={s.dash || (s.dashed ? '6 4' : undefined)}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: '#191a21' }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Cumulative time to each step of a rebirth cycle (design: "단계별 도달 시간"). */
export function StepChart(props: { steps: Array<{ label: string; t: number }>; unit: string; xLabel: string; testId?: string }) {
  // long cycles (thousands of purchases) are thinned for drawing only; dots only while they stay readable
  const steps = reduceLine(props.steps);
  const dots = steps.length <= 40;
  return (
    <div className="chart-box" data-testid={props.testId}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={steps} margin={{ top: 14, right: 22, bottom: 4, left: 4 }}>
          <defs>
            <linearGradient id="stepFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={NEW} stopOpacity={0.28} />
              <stop offset="100%" stopColor={NEW} stopOpacity={0} />
            </linearGradient>
          </defs>
          {grid}
          <XAxis dataKey="label" {...axis} interval="preserveStartEnd" />
          <YAxis {...axis} width={52} tickFormatter={(v: number) => `${num(v, 0)}${props.unit}`} />
          <Tooltip content={<Tip xLabel="" unit={props.unit} xUnit="" />} cursor={{ stroke: '#5b5c6c' }} />
          <Area dataKey="t" name={props.xLabel} tooltipType="none" legendType="none" type="linear" stroke="none" fill="url(#stepFill)" isAnimationActive={false} />
          <Line dataKey="t" name={props.xLabel} type="linear" stroke={NEW} strokeWidth={2} dot={dots ? { r: 4, fill: '#191a21', stroke: NEW, strokeWidth: 2 } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Original (dashed grey) vs candidate (solid accent) time to each step of the first cycle. */
export function StepCompareChart(props: { steps: Array<{ label: string; old: number | null; cur: number | null }>; unit: string; oldName: string; newName: string; testId?: string }) {
  return (
    <div className="chart-box" data-testid={props.testId}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={props.steps} margin={{ top: 14, right: 22, bottom: 4, left: 4 }}>
          <defs>
            <linearGradient id="cmpFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={NEW} stopOpacity={0.24} />
              <stop offset="100%" stopColor={NEW} stopOpacity={0} />
            </linearGradient>
          </defs>
          {grid}
          <XAxis dataKey="label" {...axis} interval="preserveStartEnd" />
          <YAxis {...axis} width={52} tickFormatter={(v: number) => `${num(v, 0)}${props.unit}`} />
          <Tooltip content={<Tip xLabel="" unit={props.unit} xUnit="" />} cursor={{ stroke: '#5b5c6c' }} />
          <Area dataKey="cur" tooltipType="none" legendType="none" type="linear" stroke="none" fill="url(#cmpFill)" isAnimationActive={false} connectNulls />
          <Line dataKey="old" name={props.oldName} type="linear" stroke={OLD} strokeWidth={2} strokeDasharray="6 4" dot={{ r: 3, fill: '#191a21', stroke: OLD, strokeWidth: 2 }} isAnimationActive={false} connectNulls />
          <Line dataKey="cur" name={props.newName} type="linear" stroke={NEW} strokeWidth={2} dot={{ r: 4, fill: '#191a21', stroke: NEW, strokeWidth: 2 }} isAnimationActive={false} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Grouped bars per category (e.g. time per cycle per player); bars carry their values, players differ by fill pattern too. */
export function GroupBarChart(props: {
  data: Array<Record<string, string | number | null>>;
  category: string;
  bars: Array<{ key: string; name: string; color: string }>;
  unit: string;
  format: (v: number) => string;
  testId?: string;
}) {
  return (
    <div className="chart-box" data-testid={props.testId}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={props.data} margin={{ top: 22, right: 16, bottom: 4, left: 4 }} barGap={2} barCategoryGap="22%">
          <defs>{props.bars.map((b, i) => barFill(`gb-${props.testId}-${i}`, i, b.color))}</defs>
          {grid}
          <XAxis dataKey={props.category} {...axis} />
          <YAxis {...axis} width={58} tickFormatter={(v: number) => `${num(v, 0)}${props.unit}`} />
          <Tooltip content={<Tip xLabel="" unit={props.unit} xUnit="" />} cursor={{ fill: '#ffffff08' }} />
          <Legend wrapperStyle={{ fontSize: 12, color: '#a0a2b2' }} />
          {props.bars.map((b, i) => (
            <Bar key={b.key} dataKey={b.key} name={b.name} fill={i % 6 === 0 ? b.color : `url(#gb-${props.testId}-${i})`} stroke={b.color} strokeWidth={1} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {props.data.length * props.bars.length <= 40 && <LabelList dataKey={b.key} position="top" fill="#c8cad6" fontSize={11} formatter={(v: unknown) => (typeof v === 'number' ? props.format(v) : '')} />}
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** One row per category (facility), one marker shape per series (player): x = time. */
export function DotRowsChart(props: {
  rows: string[];
  series: Array<{ key: string; name: string; color: string; points: Array<{ row: string; x: number }> }>;
  unit: string;
  xLabel: string;
  testId?: string;
}) {
  const height = Math.max(160, props.rows.length * 26 + 70);
  return (
    <div className="chart-box" style={{ height }} data-testid={props.testId}>
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 10, right: 20, bottom: 4, left: 4 }}>
          <CartesianGrid stroke="#2b2c36" strokeDasharray="0" horizontal={false} />
          <XAxis dataKey="x" type="number" {...axis} tickFormatter={(v: number) => `${num(v, 0)}${props.unit}`} name={props.xLabel} />
          <YAxis dataKey="row" type="category" allowDuplicatedCategory={false} ticks={props.rows} domain={props.rows} {...axis} width={120} />
          <Tooltip content={<Tip xLabel="" unit={props.unit} xUnit="" />} cursor={{ stroke: '#5b5c6c' }} />
          <Legend wrapperStyle={{ fontSize: 12, color: '#a0a2b2' }} />
          {props.series.map((s, i) => (
            <Scatter key={s.key} name={s.name} data={s.points} fill={s.color} shape={SHAPES[i % SHAPES.length]} isAnimationActive={false} />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}
