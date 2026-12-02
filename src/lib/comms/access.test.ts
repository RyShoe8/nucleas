import { describe, expect, it } from 'vitest';
import { canCreate, canJoin, canManage, canWorkIn, inboxRole, leavesALead } from './access';

const owner = { userId: 'u1', role: 'User' as const };
const lead = { userId: 'u2', role: 'User' as const };
const member = { userId: 'u3', role: 'User' as const };
const outsider = { userId: 'u4', role: 'Manager' as const };
const admin = { userId: 'u5', role: 'Administrator' as const };

const personal = { kind: 'personal' as const, ownerUserId: 'u1', members: [] };
const team = { kind: 'team' as const, companyId: 'c1', members: [{ userId: 'u2', role: 'lead' as const }, { userId: 'u3', role: 'member' as const }] };

describe('Comms inbox access', () => {
  it('gives a Personal inbox to its owner only, administrators included', () => {
    expect(inboxRole(personal, owner)).toBe('owner');
    expect(canWorkIn(personal, owner)).toBe(true);
    expect(canManage(personal, owner)).toBe(true);
    for (const v of [lead, outsider, admin]) {
      expect(canWorkIn(personal, v)).toBe(false);
      expect(canManage(personal, v)).toBe(false);
    }
  });

  it('lets Team members work and leads manage', () => {
    expect(inboxRole(team, lead)).toBe('lead');
    expect(inboxRole(team, member)).toBe('member');
    expect(canWorkIn(team, member)).toBe(true);
    expect(canManage(team, member)).toBe(false);
    expect(canManage(team, lead)).toBe(true);
    expect(canWorkIn(team, outsider)).toBe(false);
  });

  it('lets administrators manage a Team inbox without reading it', () => {
    expect(canManage(team, admin)).toBe(true);
    expect(canWorkIn(team, admin)).toBe(false);
  });

  it('allows teammates to create shared social inboxes, never new private ones', () => {
    expect(canCreate('team', admin)).toBe(true);
    expect(canCreate('team', outsider)).toBe(true);
    expect(canCreate('personal', member)).toBe(false);
  });

  it('offers a Team inbox to people who can see its company, plain Users included', () => {
    expect(canJoin(team, { userId: 'u9', role: 'User' }, true)).toBe(true);
    expect(canJoin(team, { userId: 'u9', role: 'User' }, false)).toBe(false);
    expect(canJoin({ ...team, companyId: null }, { userId: 'u9', role: 'User' }, false)).toBe(true);
    expect(canJoin(team, member, true)).toBe(false); // already in it
    expect(canJoin(personal, { userId: 'u9', role: 'User' }, true)).toBe(false);
  });

  it('keeps a lead while others remain', () => {
    expect(leavesALead(team.members, { userId: 'u2', to: 'removed' })).toBe(false);
    expect(leavesALead(team.members, { userId: 'u2', to: 'member' })).toBe(false);
    expect(leavesALead(team.members, { userId: 'u3', to: 'removed' })).toBe(true);
    expect(leavesALead(team.members, { userId: 'u3', to: 'lead' })).toBe(true);
    expect(leavesALead([{ userId: 'u2', role: 'lead' }], { userId: 'u2', to: 'removed' })).toBe(true);
  });
});
