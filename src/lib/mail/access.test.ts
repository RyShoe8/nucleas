import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { readableMailFilter } from './access';

describe('mailbox visibility', () => {
  it('lets a person read their own mailboxes and Team mailboxes of companies they work on, nothing else', () => {
    const organizationId = new Types.ObjectId();
    const userId = String(new Types.ObjectId());
    const company = String(new Types.ObjectId());
    const filter = readableMailFilter({ organizationId, userId }, [company, 'not-an-id']);
    expect(filter.organizationId).toBe(organizationId);
    expect(String(filter.$or[0].createdByUserId)).toBe(userId);
    expect(filter.$or[1]).toMatchObject({ visibility: 'team' });
    expect((filter.$or[1].companyId as { $in: Types.ObjectId[] }).$in.map(String)).toEqual([company]);
  });
});
