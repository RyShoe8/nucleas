/** Managed Redis may hide CONFIG while exposing the effective policy through INFO. */
export async function queueEvictionPolicy(redis: { config: (...args: ['GET', string]) => Promise<unknown>; info: (section: string) => Promise<string> }): Promise<string | undefined> {
  try {
    const config = await redis.config('GET', 'maxmemory-policy');
    if (Array.isArray(config) && typeof config[1] === 'string') return config[1];
  } catch { /* Check the provider's effective INFO value below. */ }
  try { return (await redis.info('memory')).match(/^maxmemory_policy:([^\r\n]+)$/m)?.[1]?.trim(); }
  catch { return undefined; }
}
