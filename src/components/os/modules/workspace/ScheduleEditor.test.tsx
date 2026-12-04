import { expect, it, vi } from 'vitest';
import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ScheduleEditor from './ScheduleEditor';
import { jobScheduleSchema } from '@/lib/jobs/schema';

function button(node: ReactNode, label: string): (() => void) | undefined {
  for (const item of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode; 'aria-label'?: string; onClick?: () => void }>(item)) continue;
    if (item.type === 'button' && (item.props['aria-label'] ?? item.props.children) === label) return item.props.onClick;
    const nested = button(item.props.children, label); if (nested) return nested;
  }
}
it('exposes the outcome choice on an existing fixed schedule and creates valid goal settings', () => {
  const change = vi.fn();
  const tree = ScheduleEditor({ value: { kind: 'daily', time: '09:00', timezone: 'America/Chicago' }, onChange: change });
  expect(renderToStaticMarkup(tree)).toContain('Outcome goal');
  button(tree, 'Outcome goal')!();
  const goal = change.mock.calls[0][0];
  expect(jobScheduleSchema.safeParse(goal).success).toBe(true);
  expect(goal).toMatchObject({ kind: 'goal', goal: { quantity: 5, period: 'week' }, workWindow: { weekdays: [1, 2, 3, 4, 5], start: '10:00', end: '16:00' }, timezone: 'America/Chicago' });
  const html = renderToStaticMarkup(ScheduleEditor({ value: goal, onChange: change }));
  expect(html).toContain('Goal quantity'); expect(html).toContain('Allowed work days'); expect(html).toContain('Calendar month');
  expect(html).not.toContain('>Repeat<');
});
it('can return an existing goal to scheduled work without leaving goal-only controls visible', () => {
  const change = vi.fn();
  button(ScheduleEditor({ value: { kind: 'goal', timezone: 'America/Chicago', goal: { quantity: 20, period: 'month' }, workWindow: { weekdays: [1], start: '10:00', end: '16:00' } }, onChange: change }), 'Scheduled runs')!();
  expect(change.mock.calls[0][0]).toMatchObject({ kind: 'daily', time: '09:00', timezone: 'America/Chicago' });
  expect(change.mock.calls[0][0].goal).toBeUndefined();
});
