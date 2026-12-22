import { describe, expect, it } from 'vitest';
import { navKeyFor, roleMatches, teamSpacePayload, TEAM_SPACES } from './shellNav';

describe('shell navigation', () => {
  it('has the six team spaces with Creative holding design and video', () => {
    expect(TEAM_SPACES.map(s => s.label)).toEqual(['Marketing', 'Content', 'Creative', 'Engineering', 'Support', 'Operations']);
    expect(teamSpacePayload('creative')).toEqual({ role: 'creative,design,video', space: 'creative' });
  });
  it('matches comma role filters', () => {
    expect(roleMatches(undefined, 'content')).toBe(true);
    expect(roleMatches('creative,design,video', 'video')).toBe(true);
    expect(roleMatches('creative,design,video', 'marketing')).toBe(false);
    expect(roleMatches('marketing', undefined)).toBe(false);
  });
  it('knows which rail entry is on screen', () => {
    expect(navKeyFor(true)).toBe('office');
    expect(navKeyFor(false, { moduleId: 'work', payload: { view: 'review' } })).toBe('needs');
    expect(navKeyFor(false, { moduleId: 'work', payload: teamSpacePayload('support') })).toBe('team:support');
    expect(navKeyFor(false, { moduleId: 'company', payload: { companyId: 'c' } })).toBe('companies');
    expect(navKeyFor(false, { moduleId: 'video' })).toBe('team:creative');
    expect(navKeyFor(false, { moduleId: 'assistant' })).toBe('ask');
    expect(navKeyFor(false, { moduleId: 'work' })).toBe('needs');
    expect(navKeyFor(false, { moduleId: 'tools' })).toBe('tools');
  });
});
