import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ role: 'Administrator', fail: false, hang: false }));
const queued = vi.hoisted(() => vi.fn(async (_viewer: unknown, _input: unknown, _key: string) => 'a'.repeat(24)));
vi.mock('@/lib/ai/company/assistantQueue', () => ({ enqueueAssistant: queued, assistantRequest: async () => null }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/security/rateLimit', () => ({ enforceRateLimit: () => null, rateLimitKey: () => 'k' }));
vi.mock('@/lib/companies/osRouteContext', () => ({
  requireCompanyViewer: async () => ({ userId: 'u'.repeat(24), organizationId: 'org', employeeId: null, role: state.role }),
}));
vi.mock('@/lib/ai/company/companyAssistant', () => ({
  listAssistantTurns: async () => [],
  askAssistant: async (_viewer: unknown, input: { onProgress?: (t: string) => void }) => {
    if (state.hang) await new Promise(() => {});
    if (state.fail) throw new TypeError("Cannot read properties of undefined (reading 'plan')");
    input.onProgress?.('Planning how to answer with o4-mini');
    input.onProgress?.('Planning how to answer with o4-mini');
    input.onProgress?.("Reading Frugal Gambler's metrics");
    return { ok: true, reply: { turn: { id: 't1', role: 'assistant', text: 'Done.' }, actions: [], focused: [], contextSources: [] } };
  },
}));

import { GET, POST } from './route';

it('acknowledges durable work without waiting for inference or carrying the request abort signal', async () => {
  const req = new NextRequest('https://os.nucleas.test/api/os/assistant', { method: 'POST',
    headers: { 'content-type': 'application/json', prefer: 'respond-async', 'idempotency-key': '12345678-1234-1234-1234-123456789012' },
    body: JSON.stringify({ text: 'Diagnose this failure' }),
  });
  const response = await POST(req);
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ requestId: 'a'.repeat(24) });
  expect(queued.mock.calls.at(-1)?.[1]).not.toHaveProperty('signal');
});

it('never permits shared caching of private history', async () => {
  const response = await GET(new NextRequest('https://os.nucleas.test/api/os/assistant?userId=someone-else'));
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(response.headers.get('Vary')).toBe('Cookie');
});

const request = (accept?: string) =>
  new NextRequest('https://os.nucleas.test/api/os/assistant', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(accept ? { accept } : {}) },
    body: JSON.stringify({ text: 'How is Frugal Gambler doing?' }),
  });

describe('Ask streaming', () => {
  it('streams progress lines (without repeats) and then the reply', async () => {
    const res = await POST(request('application/x-ndjson'));
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    const events = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    expect(events.map((e) => (e.type === 'progress' ? e.text : e.type))).toEqual(['Planning how to answer with o4-mini', "Reading Frugal Gambler's metrics", 'reply']);
    expect(events[2].turn.text).toBe('Done.');
  });

  it('still answers with plain JSON for callers that do not ask for a stream', async () => {
    const res = await POST(request());
    expect(await res.json()).toMatchObject({ turn: { text: 'Done.' } });
  });
});

describe('Ask failures', () => {
  const failing = async (role: string, accept?: string) => {
    state.role = role;
    state.fail = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      return await POST(request(accept));
    } finally {
      quiet.mockRestore();
      state.fail = false;
      state.role = 'Administrator';
    }
  };

  it('tells administrators what actually failed, in both the streamed and plain responses', async () => {
    const streamed = (await (await failing('Administrator', 'application/x-ndjson')).text()).trim().split('\n').map((l) => JSON.parse(l));
    expect(streamed.at(-1)).toMatchObject({ type: 'error', status: 500 });
    expect(streamed.at(-1).error).toContain("Administrator detail: TypeError: Cannot read properties of undefined (reading 'plan')");
    const plain = await failing('Administrator');
    expect(plain.status).toBe(500);
    expect((await plain.json()).error).toContain('Administrator detail: TypeError');
  });

  it('keeps the message generic for everyone else', async () => {
    const res = await failing('Employee');
    expect(await res.json()).toEqual({ error: 'The assistant could not answer. Try again.' });
  });
});

describe('Ask long-running streams', () => {
  it('keeps the connection alive and ends with a clear error before the platform kills the function', async () => {
    vi.useFakeTimers();
    state.hang = true;
    try {
      const res = await POST(request('application/x-ndjson'));
      const text = res.text();
      await vi.advanceTimersByTimeAsync(790_000);
      const events = (await text).trim().split('\n').map((l) => JSON.parse(l));
      expect(events.filter((e) => e.type === 'ping').length).toBeGreaterThan(10);
      expect(events.at(-1)).toMatchObject({ type: 'error', status: 504 });
    } finally {
      state.hang = false;
      vi.useRealTimers();
    }
  });
});
