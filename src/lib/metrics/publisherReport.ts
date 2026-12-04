import { summarizePeriod } from './period';

export const publisherMetrics = ['sessions', 'page_views', 'search_clicks', 'search_impressions'] as const;
export type PublisherRow = { metricKey: string; date: string; value: number; updatedAt?: Date };

/** Only public website traffic metrics may leave Nucleas through this contract. */
export function publisherReport(companyId: string, site: string, days: number, rows: PublisherRow[], now = new Date()) {
  if (![7, 28, 90].includes(days)) throw Error('Choose 7, 28, or 90 days.');
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 3));
  const dates = Array.from({ length: days * 2 }, (_, i) => new Date(end.getTime() + (i - days * 2 + 1) * 86400000).toISOString().slice(0, 10));
  const metrics = Object.fromEntries(publisherMetrics.map(key => {
    const eligible = rows.filter(row => row.metricKey === key && Number.isFinite(row.value) && row.value >= 0);
    const summary = summarizePeriod(eligible, dates, days);
    return [key, { total: summary.coverage.observed ? summary.current : null, previous: summary.previous,
      series: summary.series, coverage: summary.coverage }];
  }));
  const timestamps = rows.filter(row => publisherMetrics.includes(row.metricKey as typeof publisherMetrics[number]) && row.updatedAt)
    .map(row => new Date(row.updatedAt!).getTime()).filter(Number.isFinite);
  return { version: 1, companyId, site, days, period: { start: dates[days], end: dates.at(-1)!, previousStart: dates[0], previousEnd: dates[days - 1] },
    updatedAt: timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null, metrics };
}
