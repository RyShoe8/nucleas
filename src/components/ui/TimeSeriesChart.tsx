'use client';
import { useMemo, useState } from 'react';
export type ChartPoint = { date: string; value: number | null; detail?: string };
const DAY = 86400000;
export default function TimeSeriesChart({ points, label, format = value => value.toLocaleString(), height = 180, start, end }: { points: ChartPoint[]; label: string; format?: (value: number) => string; height?: number; start?: string; end?: string }) {
  const data = useMemo(() => points.filter(p => Number.isFinite(Date.parse(p.date))).map(p => ({ ...p, value: p.value != null && Number.isFinite(p.value) ? p.value : null })).sort((a,b) => a.date.localeCompare(b.date)), [points]);
  const [selected, setSelected] = useState<number | null>(null);
  const [style, setStyle] = useState<'line' | 'bar'>('line');
  const finite = data.filter(p => p.value != null);
  if (!data.length) return <p className="text-sm text-text-secondary">No observations for this period.</p>;
  const values = finite.map(p => p.value!), min = Math.min(0, ...values), max = Math.max(0, ...values), span = max - min || 1;
  const first = Date.parse(start ?? data[0].date), last = Date.parse(end ?? data.at(-1)!.date), duration = Math.max(DAY, last - first);
  const x = (p: ChartPoint) => 52 + (Date.parse(p.date) - first) / duration * 628;
  const y = (value: number) => max === min ? 154 : 12 + (max - value) / span * 142;
  const index = Math.min(selected ?? data.length - 1, data.length - 1), active = data[index];
  const dateLabel = (date: string) => new Date(`${date.slice(0,10)}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const labels = [...new Set([0, Math.floor((data.length-1)/2), data.length-1])];
  const compact = height < 100;
  return <figure aria-label={label} className="min-w-0 space-y-2">
    {!compact && <div className="flex items-center justify-between gap-2"><span className="text-xs text-text-secondary">Hover, tap, or use the date slider</span><div className="flex gap-1" aria-label={`${label} chart style`}>{(['line','bar'] as const).map(value=><button key={value} type="button" aria-pressed={style===value} className={style===value?'ui-button-primary':'ui-button'} onClick={()=>setStyle(value)}>{value==='line'?'Trend':'Bars'}</button>)}</div></div>}
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs"><span className="text-text-secondary">{dateLabel(active.date)} · UTC{active.detail ? ` · ${active.detail}` : ''}</span><strong className="tabular-nums">{active.value == null ? 'Unavailable' : format(active.value)}</strong></div>
    <svg viewBox="0 0 700 180" width="100%" height={Math.max(height,90)} preserveAspectRatio="none" role="img" aria-label={`${label}. Missing observations are gaps, not zeros.`} className="block touch-pan-y" onPointerMove={e => { const rect=e.currentTarget.getBoundingClientRect(); const time=first+((e.clientX-rect.left)/rect.width*700-52)/628*duration; let nearest=0; data.forEach((p,i)=>{if(Math.abs(Date.parse(p.date)-time)<Math.abs(Date.parse(data[nearest].date)-time)) nearest=i;}); setSelected(nearest); }}>
      <title>{`${label}: ${start ?? data[0].date} to ${end ?? data.at(-1)!.date}`}</title>
      {[max, min+(max-min)/2, min].filter((v,i,a)=>a.indexOf(v)===i).map(v=><g key={v}><line x1="52" x2="680" y1={y(v)} y2={y(v)} stroke="currentColor" className="text-text-secondary" strokeOpacity=".2" vectorEffect="non-scaling-stroke"/><text x="46" y={y(v)+3} textAnchor="end" fill="currentColor" className="text-text-secondary" fontSize="10">{format(v)}</text></g>)}
      {style==='line' && data.map((p,i)=>p.value!=null&&i>0&&data[i-1].value!=null&&Date.parse(p.date)-Date.parse(data[i-1].date)<=DAY ? <line key={`line${i}`} x1={x(data[i-1])} y1={y(data[i-1].value!)} x2={x(p)} y2={y(p.value)} stroke="currentColor" className="text-primary" strokeWidth="2" vectorEffect="non-scaling-stroke"/>:null)}
      {finite.map(p=>style==='bar'?<rect key={p.date} x={x(p)-Math.min(10,250/data.length)} y={Math.min(y(0),y(p.value!))} width={Math.min(20,500/data.length)} height={Math.max(p.value===0?0:1,Math.abs(y(p.value!)-y(0)))} rx="2" fill="currentColor" className="text-primary"/>:<circle key={p.date} cx={x(p)} cy={y(p.value!)} r="2.5" fill="currentColor" className="text-primary"/>)}
      <line x1={x(active)} x2={x(active)} y1="10" y2="155" stroke="currentColor" className="text-text-primary" strokeDasharray="3 3" vectorEffect="non-scaling-stroke"/>
      {labels.map(i=><text key={i} x={x(data[i])} y="175" textAnchor={i===0?'start':i===data.length-1?'end':'middle'} fill="currentColor" fontSize="10" className="text-text-secondary">{dateLabel(data[i].date)}</text>)}
    </svg>
    <input type="range" min={0} max={Math.max(0,data.length-1)} value={index} onChange={e=>setSelected(Number(e.target.value))} aria-label={`Inspect ${label} by date`} aria-valuetext={`${active.date}: ${active.value==null?'Unavailable':format(active.value)}`} className="h-4 w-full accent-primary" />
    {!compact && <details className="text-xs"><summary className="cursor-pointer text-text-secondary">View exact values · {finite.length} observations</summary><div className="max-h-60 overflow-auto"><table className="w-full text-left"><thead><tr><th className="py-2">Date (UTC)</th><th>{label}</th><th>Details</th></tr></thead><tbody>{data.map(p=><tr key={p.date} className="border-t border-border"><td className="py-2">{p.date}</td><td className="tabular-nums">{p.value==null?'Unavailable':format(p.value)}</td><td>{p.detail}</td></tr>)}</tbody></table></div></details>}
  </figure>;
}
