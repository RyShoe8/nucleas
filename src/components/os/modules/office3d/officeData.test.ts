import { describe, expect, it } from 'vitest';
import { buildOfficeData } from './officeData';
import { TEAM_ROLES, type TeamRole } from '@/lib/companies/teamRoles';

const mates = TEAM_ROLES.filter(r => r !== 'tester').map(role => ({ role: role as TeamRole, name: `Mate ${role}`, roleName: role, look: null, showBreaks: true }));
describe('3D office data', () => {
  const data = buildOfficeData({ mates, you: 'u2', working: [{ role: 'content', title: 'Writing the co-op list' }],
    people: ['u1', 'u2', 'u3', 'u4', 'u5'].map(id => ({ id, name: id, title: 'Team', role: 'User' })),
    companies: [{ id: 'c1', name: 'PlayBound', relationship: 'owned' }, { id: 'c2', name: 'Tailnote', relationship: 'client' }] });
  it('seats eight teammates in six pods, Creative holding three', () => {
    expect(Object.keys(data.M)).toHaveLength(8);
    expect(data.TEAMS.find(t => t.id === 'creative')!.m).toEqual(['design', 'creative', 'video']);
    expect(data.M.content.task).toBe('Writing the co-op list');
    expect(data.M.support.task).toBe('Free for new work');
    expect(data.M.marketing.look.skin).toBeTruthy();
  });
  it('keeps seats and looks identical for different viewers', () => {
    expect(data.HUMAN_IDS).toEqual(['h:u1', 'h:u2', 'h:u3', 'h:u4']);
    const other=buildOfficeData({mates,you:'u4',working:[],companies:[],people:['u5','u4','u3','u2','u1'].map(id=>({id,name:id,title:'Team',role:'User'}))});
    expect(other.HUMAN_IDS).toEqual(data.HUMAN_IDS);
    for(const id of other.HUMAN_IDS)expect(other.H[id].look).toEqual(data.H[id].look);
    expect(data.H['h:u2'].you).toBe(1);
  });
  it('labels companies as ours or clients', () => {
    expect(data.CO.c1.rel).toBe('owned'); expect(data.CO.c2.rel).toBe('client');
  });
});
