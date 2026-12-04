import { expect, it, vi } from 'vitest';
import { queueEvictionPolicy } from './queuePolicy';
it('uses the explicitly reported policy', async () => {
  const redis = { config: vi.fn().mockResolvedValue(['maxmemory-policy', 'noeviction']), info: vi.fn() };
  expect(await queueEvictionPolicy(redis)).toBe('noeviction'); expect(redis.info).not.toHaveBeenCalled();
});
it('supports managed providers with empty or forbidden CONFIG responses', async () => {
  for (const config of [vi.fn().mockResolvedValue([]), vi.fn().mockRejectedValue(Error('forbidden'))]) {
    expect(await queueEvictionPolicy({ config, info: async () => '# Memory\r\nmaxmemory_policy:noeviction\r\n' })).toBe('noeviction');
  }
});
it('does not treat unknown or evicting policies as safe', async () => {
  const config = vi.fn().mockResolvedValue([]);
  expect(await queueEvictionPolicy({ config, info: async () => 'maxmemory_policy:allkeys-lru\r\n' })).toBe('allkeys-lru');
  expect(await queueEvictionPolicy({ config, info: async () => '# Memory\r\n' })).toBeUndefined();
});
