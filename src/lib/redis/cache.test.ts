import { beforeEach, expect, it, vi } from 'vitest';
const connection = vi.hoisted(() => vi.fn());
vi.mock('./client', () => ({ redisClient: connection, redisPrefix: () => 'nucleas:test' }));
import { cachedRead, cacheIdentity, CACHE_VALUE_BYTES } from './cache';
import { changeKey, signalChange } from './changes';

let values: Map<string, string>;
let redis: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn>; eval: ReturnType<typeof vi.fn> };
beforeEach(() => {
  values = new Map();
  redis = {
    get: vi.fn(async (key: string) => values.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, ...args: unknown[]) => { if (args.includes('NX') && values.has(key)) return null; values.set(key, value); return 'OK'; }),
    eval: vi.fn(async (_script: string, _count: number, key: string, token: string) => { if (values.get(key) === token) values.delete(key); return 1; }),
  };
  connection.mockResolvedValue(redis);
});
it('reuses results and releases only the lock owned by this computation', async () => {
  const read = vi.fn(async () => ({ count: 7 }));
  expect(await cachedRead('org:user', 'range:7', read)).toEqual({ count: 7 });
  expect(await cachedRead('org:user', 'range:7', read)).toEqual({ count: 7 });
  expect(read).toHaveBeenCalledTimes(1);
  expect(redis.eval).toHaveBeenCalledTimes(1);
  expect(redis.set).toHaveBeenCalledWith(expect.stringContaining(':cache:'), expect.any(String), 'EX', 60);
});
it('does not expose a different scope even when slots collide', async () => {
  const a = cacheIdentity('org-a', 'query');
  let b = ''; for (let i = 0; i < 100_000; i++) if (cacheIdentity(`org-${i}`, 'query').slot === a.slot) { b = `org-${i}`; break; }
  expect(b).not.toBe('');
  await cachedRead('org-a', 'query', async () => 'private A');
  expect(await cachedRead(b, 'query', async () => 'private B')).toBe('private B');
});
it('falls back when Redis is missing or errors, but never hides a source failure', async () => {
  connection.mockResolvedValueOnce(null);
  expect(await cachedRead('o', 'k', async () => 4)).toBe(4);
  redis.get.mockRejectedValue(Error('offline')); redis.set.mockRejectedValue(Error('offline'));
  expect(await cachedRead('o', 'k', async () => 5)).toBe(5);
  await expect(cachedRead('o', 'k', async () => { throw Error('source unavailable'); })).rejects.toThrow('source unavailable');
});
it('does not cache oversized values or failed computations', async () => {
  await cachedRead('o', 'large', async () => 'x'.repeat(CACHE_VALUE_BYTES + 1));
  expect([...values.keys()].filter(key => key.includes(':cache:'))).toHaveLength(0);
  await expect(cachedRead('o', 'fail', async () => { throw Error('no'); })).rejects.toThrow();
  expect(values.size).toBe(0);
});
it('keeps personal invalidations separate and contains only an opaque signal', async () => {
  expect(changeKey('org', 'ryan')).not.toBe(changeKey('org', 'kelly'));
  expect(changeKey('org')).not.toBe(changeKey('org', 'kelly'));
  await signalChange('org', 'ryan');
  expect(redis.set).toHaveBeenCalledWith(changeKey('org', 'ryan'), expect.stringMatching(/^[a-f\d-]{36}$/), 'EX', 3600);
});
