import { describe, expect, it } from 'vitest';
import { TEAM, TEAM_ROLES, teamRoleFor } from './teamRoles';
import { PLAYBOOKS } from './teamPlaybooks';
import { BRAND_VOICE_GUARD } from '@/lib/brandVoice/guard';

describe('Content and Marketing ownership', () => {
  it('routes unassigned writing to Content while retaining growth strategy in Marketing', () => {
    for (const skill of ['social_publish', 'social_media']) expect(teamRoleFor({ design: { skill } })).toBe('content');
    expect(teamRoleFor({ design: { category: 'content' } })).toBe('content');
    for (const request of ['Write useful blog posts', 'Produce engaging social content', 'Improve our casino reviews']) {
      expect(teamRoleFor({ request })).toBe('content');
    }
    for (const skill of ['marketing_plan', 'link_building', 'signature_outreach', 'brand_voice']) {
      expect(teamRoleFor({ design: { skill } })).toBe('marketing');
    }
    expect(teamRoleFor({ request: 'Fix a bug in the blog editor' })).toBe('engineering');
  });

  it('preserves explicit ownership and gives both roles the same Voice safeguard', () => {
    for (const role of ['content', 'marketing'] as const) {
      expect(TEAM_ROLES).toContain(role);
      expect(TEAM[role].active).toBe(true);
      expect(teamRoleFor({ teamRole: role, design: { skill: 'social_publish' } })).toBe(role);
      expect(PLAYBOOKS[role].craft).toContain(BRAND_VOICE_GUARD);
    }
    expect(PLAYBOOKS.content.need).toBe('write');
    expect(PLAYBOOKS.marketing.need).toBe('plan');
  });
});
