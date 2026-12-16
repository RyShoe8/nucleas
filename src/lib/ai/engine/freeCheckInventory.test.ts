import { expect, it } from 'vitest';
import { Types } from 'mongoose';
import { freeCheckInventory, toCheckRow } from './checkResults';

it('shows new free models immediately without transferring a score from another route', () => {
  const profileId = new Types.ObjectId();
  const model = 'Qwen/Qwen3.5-9B';
  const route = { profileId: String(profileId), profileLabel: 'Rogly', model, free: true };
  const rows = freeCheckInventory([route, { ...route, model: 'gemma' }, { ...route, model: 'paid', free: false }], [
    toCheckRow({ profileId, model: 'gemma', status: 'done', overall: 0.9 }),
    toCheckRow({ profileId: new Types.ObjectId(), model, status: 'done', overall: 1 }),
    toCheckRow({ profileId, model: 'retired', status: 'failed' }),
  ]);
  expect(rows).toHaveLength(2);
  expect(rows.find(r => r.model === model)).toMatchObject({ profileLabel: 'Rogly', status: 'unchecked', overall: null, checkedAt: null });
  expect(rows.find(r => r.model === 'gemma')).toMatchObject({ status: 'done', overall: 0.9 });
});
