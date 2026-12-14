'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
export type ChartPoint = { date: string; value: number | null; detail?: string };
const DAY = 86_400_000;
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const numberFormat = (value: number) => value.toLocaleString();

export default function TimeSeriesChart({ points, label, format = numberFormat, height = 180, start, end }: {
  points: ChartPoint[]; label: string; format?: (value: number) => string; height?: number; start?: string; end?: string;
}) {
  const id = useId();
  const plot = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(520);
  const [selectedDate, selectDate] = useState<string | null>(null);
  const [style, setStyle] = useState<'line' | 'bar'>('line');
  const data = useMemo(() => points
    .map(p => ({ ...p, time: Date.parse(p.date), value: p.value != null && Number.isFinite(p.value) ? p.value : null }))
    .filter(p => Number.isFinite(p.time) && (!start || p.date >= start) && (!end || p.date.slice(0, 10) <= end))
    .sort((a, b) => a.time - b.time), [points, start, end]);
  const hasPoints = data.length > 0;
  useEffect(() => {
    if (!plot.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.max(1, Math.round(entry.contentRect.width)));
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, [hasPoints]);
  if (!hasPoints) return <p className="text-sm text-text-secondary">No observations for this period.</p>;
  const values = data.flatMap(p => p.value == null ? [] : [p.value]);
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  const first = start ? Date.parse(start) : data[0].time, last = end ? Date.parse(end) : data[data.length - 1].time;
  const h = Math.max(height, 180), bottom = h - 28;
  const ticks = [...new Set([high, (high + low) / 2, low])];
  const left = Math.min(width * 0.35, Math.max(32, ...ticks.map(t => format(t).length * 7 + 10)));
  const right = Math.max(left + 1, width - 12);
  const x = (t: number) => first === last ? (left + right) / 2 : left + (t - first) / (last - first) * (right - left);
  const y = (v: number) => high === low ? bottom : 12 + (high - v) / (high - low) * (bottom - 12);
  const index = selectedDate == null ? data.length - 1 : data.findIndex(p => p.date === selectedDate);
  const active = data[index >= 0 ? index : data.length - 1];
  const segments: { x: number; y: number }[][] = [];
  data.forEach((p, i) => {
    if (p.value == null) return;
    if (!i || data[i - 1].value == null || p.time - data[i - 1].time > DAY) segments.push([]);
    segments[segments.length - 1].push({ x: x(p.time), y: y(p.value) });
  });
  function inspect(event: React.PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const position = (event.clientX - rect.left) * width / rect.width;
    const nearest = data.reduce((a, b) => Math.abs(x(b.time) - position) < Math.abs(x(a.time) - position) ? b : a);
    selectDate(nearest.date);
  }
  const hasDetails = data.some(p => p.detail);
  const barWidth = Math.max(1, Math.min(28, (right - left) * .65 / (1 + (last - first) / DAY)));
  const dateTicks = [...new Set(width < 310 ? [first,last] : [first, first + Math.floor((last - first) / (2 * DAY)) * DAY, last])];
  return <figure aria-label={label} className="min-w-0 space-y-2">
    <div className="flex items-baseline justify-between gap-3 text-xs"><span className="text-text-secondary">{dateFormat.format(active.time)} · UTC{active.detail && ` · ${active.detail}`}</span><strong className="tabular-nums">{active.value == null ? 'Unavailable' : format(active.value)}</strong></div>
    <svg ref={plot} viewBox={`0 0 ${width} ${h}`} width="100%" height={h} role="slider" tabIndex={0} aria-label={`Inspect ${label} by date`} aria-valuemin={0} aria-valuemax={data.length - 1} aria-valuenow={data.indexOf(active)} aria-valuetext={`${active.date}: ${active.value == null ? 'Unavailable' : format(active.value)}`}
      className="block touch-pan-y rounded-lg text-primary focus-visible:outline-primary" onPointerMove={inspect} onPointerDown={inspect}
      onKeyDown={e => {
        const i = data.indexOf(active);
        const next = { ArrowLeft: i-1, ArrowRight: i+1, Home: 0, End: data.length-1 }[e.key];
        if (next === undefined) return;
        e.preventDefault(); selectDate(data[Math.max(0, Math.min(data.length-1, next))].date);
      }}>
      <title>{`${label} · ${dateFormat.format(first)} – ${dateFormat.format(last)}`}</title>
      <defs><linearGradient id={id} x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="currentColor" stopOpacity=".22"/><stop offset="1" stopColor="currentColor" stopOpacity=".025"/></linearGradient></defs>
      {ticks.map(v => <g key={v} className="text-text-secondary"><line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity=".17" strokeDasharray={v === 0 ? undefined : '3 4'}/><text x={left-6} y={y(v)+4} textAnchor="end" fill="currentColor" fontSize="11">{format(v)}</text></g>)}
      {style === 'line' ? segments.map((segment,i) => {
        const path = segment.map((p,j) => `${j ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
        const a = segment[0], b = segment[segment.length-1];
        if (segment.length === 1) return <circle key={i} cx={a.x} cy={a.y} r="3" fill="currentColor"/>;
        return <g key={i}><path d={`${path} L${b.x},${y(0)} L${a.x},${y(0)} Z`} fill={`url(#${id})`}/><path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"/></g>;
      }) : data.map(p => p.value != null && <rect key={p.date} x={x(p.time)-barWidth/2} y={Math.min(y(0),y(p.value))} width={barWidth} height={Math.max(1,Math.abs(y(0)-y(p.value)))} rx="2" fill="currentColor"/>)}
      <line x1={x(active.time)} x2={x(active.time)} y1="10" y2={bottom} stroke="currentColor" opacity=".5" strokeDasharray="3 3"/>
      {active.value != null && <circle cx={x(active.time)} cy={y(active.value)} r="4" fill="currentColor" stroke="var(--background-card)" strokeWidth="2"/>}
      {dateTicks.map(t => <text key={t} x={x(t)} y={h-6} textAnchor={first === last ? 'middle' : t === first ? 'start' : t === last ? 'end' : 'middle'} fill="currentColor" fontSize="11" className="text-text-secondary">{dateFormat.format(t)}</text>)}
    </svg>
    <details className="text-xs"><summary className="cursor-pointer text-text-secondary">View exact values · {values.length} observations</summary>
      <div className="my-2 flex gap-1" aria-label={`${label} chart style`}>{(['line','bar'] as const).map(mode => <button key={mode} type="button" className="ui-button" aria-pressed={style === mode} onClick={() => setStyle(mode)}>{mode === 'line' ? 'Trend' : 'Bars'}</button>)}</div>
      <div className="max-h-64 overflow-auto"><table className="w-full text-left"><thead><tr><th>Date (UTC)</th><th>{label}</th>{hasDetails && <th>Details</th>}</tr></thead><tbody>{data.map(p=><tr key={p.date} className="border-t border-border"><td className="py-2">{p.date}</td><td className="tabular-nums">{p.value==null?'Unavailable':format(p.value)}</td>{hasDetails && <td>{p.detail}</td>}</tr>)}</tbody></table></div>
    </details>
  </figure>;
}
