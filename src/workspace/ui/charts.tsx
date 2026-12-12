/** Recharts wrappers in the workspace style. Data always comes straight from engine results. */
import { Area, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { IncomePoint } from '../../engine/index.ts';
import { num } from '../format.ts';

/**
 * Categorical series colours, fixed order (validated with the dataviz palette checker on the
 * dark chart surface #191a21: lightness band, chroma, CVD ΔE ≥ 9, contrast ≥ 3:1).
 */
export const SERIES = ['#9d8cf0', '#3fb592', '#cf8a40', '#4f95e8', '#e07098', '#9a9d3a'];
export const OLD = '#8b8d9c';
export const NEW = '#b4a4ff';

const axis = { stroke: '#4a4b58', tick: { fill: '#8f91a2', fontSize: 11 }, tickLine: false } as const;
const grid = <CartesianGrid stroke="#2b2c36" strokeDasharray="0" vertical={false} />;

/** Keeps a step series readable: at most `max` points, always including the last one. */
export function thin(points: IncomePoint[], max = 1200): IncomePoint[] {
  if (points.length <= max) return points;
  const step = points.length / max;
  const out: IncomePoint[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.floor(i * step)]!);
  out.push(points[points.length - 1]!);
  return out;
}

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
}

/** Income per second over time (step lines; one per series on a shared time axis). */
export function IncomeChart(props: { series: Series[]; xLabel: string; yLabel: string; unit: string; xUnit: string; rebirths?: number[]; height?: number; testId?: string }) {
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
          {props.series.map((s) => (
            <Line
              key={s.key}
              data={thin(s.points)}
              dataKey="incomePerSecond"
              name={s.name}
              type="stepAfter"
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray={s.dashed ? '6 4' : undefined}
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
  return (
    <div className="chart-box" data-testid={props.testId}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={props.steps} margin={{ top: 14, right: 22, bottom: 4, left: 4 }}>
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
          <Line dataKey="t" name={props.xLabel} type="linear" stroke={NEW} strokeWidth={2} dot={{ r: 4, fill: '#191a21', stroke: NEW, strokeWidth: 2 }} activeDot={{ r: 5 }} isAnimationActive={false} />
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
