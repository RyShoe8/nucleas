import { expect, it } from 'vitest';
import { navKeyFor, spaceForRole, TEAM_SPACES } from './shellNav';
import { deskKey } from '@/lib/comms/deskChatRules';

it('team pages and desks light up their team in the rail', () => {
  expect(navKeyFor(false, { moduleId: 'team-space', payload: { space: 'content' } })).toBe('team:content');
  expect(navKeyFor(false, { moduleId: 'desk', payload: { role: 'video' } })).toBe('team:creative');
  expect(navKeyFor(false, { moduleId: 'desk', payload: { role: 'nobody' } })).toBeNull();
  expect(spaceForRole('design')?.id).toBe('creative');
});
it('every team space has a color, a summary and its own tools', () => {
  for (const s of TEAM_SPACES) { expect(s.color).toMatch(/^#[0-9a-f]{6}$/); expect(s.about.length).toBeGreaterThan(10); expect(s.tools.length).toBeGreaterThan(0); }
});
it('gives each person one desk conversation per teammate', () => {
  expect(deskKey('marketing', 'u1')).toBe('desk:marketing:u1');
  expect(deskKey('marketing', 'u1')).not.toBe(deskKey('marketing', 'u2'));
});
it('a team tool lights up its own team and comms keeps its rail entry', () => {
  expect(navKeyFor(false, { moduleId: 'video' })).toBe('team:creative');
  expect(navKeyFor(false, { moduleId: 'mail', payload: { space: 'support' } })).toBe('team:support');
  expect(navKeyFor(false, { moduleId: 'mail' })).toBe('team:marketing');
  expect(navKeyFor(false, { moduleId: 'comms' })).toBe('comms');
  expect(navKeyFor(false, { moduleId: 'assistant' })).toBeNull();
});
