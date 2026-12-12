import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { allowanceRemaining, sharedTokenFetch } from './openAiSharedTokens';

vi.mock('server-only', () => ({}));
let db: MongoMemoryServer;
beforeAll(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
});
afterAll(async () => { vi.restoreAllMocks(); await mongoose.disconnect(); await db?.stop(); });

it('reserves a whole request atomically and keeps the two pools and UTC days independent', async () => {
  const noon = Date.UTC(2026, 11, 12, 12);
  vi.spyOn(Date, 'now').mockReturnValue(noon);
  const transport = vi.fn(async () => Response.json({ usage: { total_tokens: 180000 } }));
  const send = sharedTokenFetch(true, transport);
  const url = 'https://api.openai.com/v1/chat/completions';
  const request = { body: JSON.stringify({ model: 'gpt-5.4', messages: [{ role: 'user', content: 'hello' }], max_completion_tokens: 190000 }) };
  const results = await Promise.allSettled([send(url, request), send(url, request)]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(await allowanceRemaining()).toEqual({ standard: 70000, small: 2500000 });
  await expect(send('https://example.com/v1/chat/completions', request)).rejects.toThrow();
  await expect(send(url, { body: JSON.stringify({ ...JSON.parse(request.body), tools: [{}] }) })).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(1);
  vi.mocked(Date.now).mockReturnValue(noon + 86400000);
  expect(await allowanceRemaining()).toEqual({ standard: 250000, small: 2500000 });
});
