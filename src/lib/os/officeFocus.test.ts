import { expect, it } from 'vitest';
import { FOCUS_PATTERN, officeFocusFor } from './officeFocus';

const id = '0123456789abcdef01234567';
it('maps what is on screen to a place in the office', () => {
  expect(officeFocusFor(true, { moduleId: 'desk', payload: { role: 'content' } })).toBe('desk');
  expect(officeFocusFor(true, undefined, 'coffee')).toBe('play:coffee');
  expect(officeFocusFor(false, { moduleId: 'desk', payload: { role: 'content' } })).toBe('mate:content');
  expect(officeFocusFor(false, { moduleId: 'team-space', payload: { space: 'support' } })).toBe('team:support');
  expect(officeFocusFor(false, { moduleId: 'company', payload: { companyId: id } })).toBe(`company:${id}`);
  expect(officeFocusFor(false, { moduleId: 'companies' })).toBe('showcase');
  expect(officeFocusFor(false, { moduleId: 'team', payload: { companyId: id, view: 'meeting' } })).toBe('room:board');
  expect(officeFocusFor(false, { moduleId: 'comms', payload: { view: 'team', roomTopic: '' } })).toBe('room:huddle');
  expect(officeFocusFor(false, { moduleId: 'video' })).toBe('team:creative');
  expect(officeFocusFor(false, { moduleId: 'settings' })).toBe('desk');
});
it('only produces places the server accepts', () => {
  for (const t of ['desk', 'showcase', 'mate:content', 'team:support', `company:${id}`, 'room:board', 'play:couch']) expect(FOCUS_PATTERN.test(t)).toBe(true);
  for (const t of ['play:bed', 'company:x', 'room:kitchen', 'desk:1']) expect(FOCUS_PATTERN.test(t)).toBe(false);
});
