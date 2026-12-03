export function spendSeries(days: { date: string; costMicros: number; runs: number; unknownCostRuns?: number }[], period: string, now = new Date()) {
  const [year, month] = period.split('-').map(Number);
  const today = now.toISOString().slice(0, 10);
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const byDate = new Map(days.map(day => [day.date, day]));
  return Array.from({ length: count }, (_, index) => {
    const date = `${period}-${String(index + 1).padStart(2, '0')}`;
    const day = byDate.get(date);
    return { date, value: day?.unknownCostRuns && !day.costMicros ? null : day?.costMicros ?? 0, detail: `${day?.runs ?? 0} runs${day?.unknownCostRuns ? ` · ${day.unknownCostRuns} unconfirmed costs; total incomplete` : ' · recorded cost'}${date === today ? ' · day in progress' : ''}` };
  }).filter(day => day.date <= today);
}
