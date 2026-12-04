import { METRICS } from './catalog';
type Metric = { key: string; label: string; current: number; change: number | null; warning?: string; coverage?: { observed: number; days: number; previousObserved: number }; updatedAt?: string; asOf?: string };
export function analyticsInsights(metrics: Metric[], now = new Date()) {
  const insights: { key: string; title: string; detail: string; action: string; tone: 'attention' | 'opportunity' | 'quality' }[] = [];
  for (const metric of metrics) {
    const c = metric.coverage;
    if (metric.warning || c && c.observed < c.days) {
      insights.push({ key: metric.key, title: `${metric.label}: check coverage`, detail: metric.warning || `${c!.observed} of ${c!.days} days are recorded. A partial total can hide a change in performance.`, action: 'Inspect source & dates', tone: 'quality' });
      continue;
    }
    const fresh = metric.updatedAt ?? metric.asOf;
    if (fresh && now.getTime() - Date.parse(fresh) > 3 * 86400000) {
      insights.push({ key: metric.key, title: `${metric.label}: refresh the source`, detail: `The last observation was stored more than three days ago. Check the source before acting on it.`, action: 'Inspect freshness', tone: 'quality' });
      continue;
    }
    if (metric.change === null || !Number.isFinite(metric.change) || Math.abs(metric.change) < 0.1 || c && c.previousObserved < c.days) continue;
    const down = metric.change < 0;
    const definition = METRICS.find(m => m.key === metric.key);
    if (!definition) continue;
    const adverse = definition.higherIsBetter ? down : !down;
    insights.push({ key: metric.key, title: `${metric.label} ${down ? 'down' : 'up'} ${Math.round(Math.abs(metric.change) * 100)}%`, detail: adverse ? 'Compare the daily trend and source breakdown to locate where performance changed. This flags a change, not its cause.' : 'Inspect the contributing dates and channels before deciding whether this improvement is repeatable.', action: adverse ? 'Investigate change' : 'Explore improvement', tone: adverse ? 'attention' : 'opportunity' });
  }
  return insights.sort((a, b) => Number(b.tone === 'attention') - Number(a.tone === 'attention')).slice(0, 3);
}
