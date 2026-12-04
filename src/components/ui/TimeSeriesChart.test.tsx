import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import TimeSeriesChart from './TimeSeriesChart';
it('exposes exact values and keyboard date inspection without converting missing points to zeros', () => {
  const html = renderToStaticMarkup(createElement(TimeSeriesChart, { label: 'Revenue', points: [{ date: '2026-12-01', value: 347.37 }, { date: '2026-12-02', value: null }], format: n => `$${n.toFixed(2)}` }));
  expect(html).toContain('$347.37');
  expect(html).toContain('Unavailable');
  expect(html).toContain('Inspect Revenue by date');
  expect(html).toContain('View exact values');
  expect(html).toContain('Trend');
  expect(html).toContain('Bars');
});

it('keeps full controls and readable height even if a caller requests a miniature', () => {
  const html = renderToStaticMarkup(createElement(TimeSeriesChart, { label: 'Visits', points: [{ date: '2026-12-01', value: 0 }], height: 40 }));
  expect(html).toContain('height="180"');
  expect(html).toContain('View exact values');
  expect(html).toContain('>Trend</button>');
  expect(html).toContain('>Bars</button>');
});
