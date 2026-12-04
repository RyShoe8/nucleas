import { afterEach, expect, it, vi } from 'vitest';
import { withCacheTally } from '@nucleas/ai-core/gateway';
import { transcribeSpeech } from './transcribeAudio';
vi.mock('server-only', () => ({}));
afterEach(() => vi.unstubAllGlobals());

it('records an actual audio response without inventing a reported model or retaining audio/text', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ text: 'private spoken words', duration: 8.2 }, { headers: { 'x-request-id': 'req_audio' } }));
  vi.stubGlobal('fetch', fetcher);
  await withCacheTally(async tally => {
    expect(await transcribeSpeech(Buffer.from('audio'), 'audio/webm', 'secret')).toEqual({ text: 'private spoken words', durationSeconds: 8.2 });
    expect(tally.calls).toEqual([expect.objectContaining({ endpointHost: 'api.openai.com', requestedModel: 'whisper-1', httpStatus: 200, requestId: 'req_audio', state: 'validated' })]);
    expect(tally.calls?.[0].reportedModel).toBeUndefined();
    expect(JSON.stringify(tally.calls)).not.toMatch(/private spoken words|secret/);
  });
  expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error', cache: 'no-store' });
});

it('retains rejected and malformed audio response receipts without calling them validated', async () => {
  for (const [response, state] of [[new Response('denied', {status: 401}), 'http_error'], [Response.json({duration: 10}), 'response_received']] as const) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    await withCacheTally(async tally => {
      await expect(transcribeSpeech(Buffer.from('audio'), 'audio/webm', 'secret')).rejects.toThrow();
      expect(tally.calls?.[0].state).toBe(state);
    });
  }
});
