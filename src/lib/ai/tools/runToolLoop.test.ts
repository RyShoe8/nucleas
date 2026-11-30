import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/models/AiControl', () => ({
  AiRunEvent: {
    create: vi.fn().mockResolvedValue({}),
  },
}));

const mockInvokeModelWithTools = vi.fn();
const mockInvokeModel = vi.fn();
vi.mock('@nucleas/ai-core/gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nucleas/ai-core/gateway')>();
  return {
    ...actual,
    invokeModelWithTools: (...args: unknown[]) => mockInvokeModelWithTools(...args),
    invokeModel: (...args: unknown[]) => mockInvokeModel(...args),
  };
});

vi.mock('@/lib/ai/tools/executeTool', () => ({
  executeIdeTool: vi.fn().mockResolvedValue({
    content: JSON.stringify({ ok: true, path: 'src/file.ts' }),
    artifacts: [],
  }),
}));

import { runIdeToolLoop } from '@/lib/ai/tools/runToolLoop';

describe('runIdeToolLoop keeps full context', () => {
  it('fits an oversized initial request and recent result on a small deployment', async () => {
    const { fitToContext } = await import('@/lib/ai/tools/runToolLoop');
    const messages: Parameters<typeof fitToContext>[0] = [
      { role: 'system', content: 's'.repeat(6000) },
      { role: 'user', content: 'u'.repeat(16000) },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'web_fetch', arguments: '{"url":"https://example.com"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'r'.repeat(30000) },
    ];
    fitToContext(messages, 10000);
    expect(messages.reduce((sum, m) => sum + (m.content?.length ?? 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0)).toBeLessThanOrEqual(8500);
    expect(messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(messages[3].tool_call_id).toBe('c1');
  });
  function reading(file: (n: number) => string, rounds: number) {
    let round = 0;
    const seen: { role: string; content: string | null; tool_call_id?: string }[][] = [];
    mockInvokeModelWithTools.mockImplementation(async (_gateway, req) => {
      seen.push(req.messages);
      round += 1;
      if (round > rounds) return { content: 'Done.', toolCalls: [], inputTokens: 1, outputTokens: 1, latencyMs: 1 };
      return { content: '', toolCalls: [{ id: `c${round}`, type: 'function', function: { name: 'repo_read', arguments: JSON.stringify({ path: file(round) }) } }], inputTokens: 1, outputTokens: 1, latencyMs: 1 };
    });
    return seen;
  }

  const base = {
    gateway: { endpoint: 'https://x.test', model: 'm' } as never,
    messages: [{ role: 'system' as const, content: 'System prompt' }, { role: 'user' as const, content: 'Active user request' }],
    maxOutputTokens: 100,
    includeImageTool: false,
    maxRounds: 32,
    organizationId: 'org',
    projectId: new Types.ObjectId(),
    userId: 'u',
    runId: new Types.ObjectId(),
  };

  it('passes opaque provider continuation to the next model turn without exposing it in the answer', async () => {
    const continuation = { provider: 'anthropic', model: 'claude-opus-5-5', content: '[{"type":"thinking","thinking":"private","signature":"signed"}]' };
    mockInvokeModelWithTools.mockReset();
    mockInvokeModelWithTools.mockResolvedValueOnce({ content: 'Reading.', toolCalls: [{ id: 'c1', type: 'function', function: { name: 'repo_read', arguments: '{"path":"a.ts"}' } }], providerContinuation: continuation, inputTokens: 2, outputTokens: 3, latencyMs: 1 })
      .mockResolvedValueOnce({ content: 'Done.', toolCalls: [], inputTokens: 2, outputTokens: 3, latencyMs: 1 });
    const result = await runIdeToolLoop(base);
    const messages = mockInvokeModelWithTools.mock.calls[1][1].messages;
    expect(messages.find((m: { role: string }) => m.role === 'assistant').providerContinuation).toEqual(continuation);
    expect(JSON.stringify(result)).not.toMatch(/private|signed|providerContinuation/);
  });

  it('never truncates signed provider content to fit a deployment context limit', async () => {
    const { fitToContext } = await import('@/lib/ai/tools/runToolLoop');
    const continuation = { provider: 'anthropic' as const, model: 'claude-opus-5-5', content: 'x'.repeat(12000) };
    const messages = [{ role: 'system' as const, content: 'Rules' }, { role: 'user' as const, content: 'Task' }, { role: 'assistant' as const, content: 'Reading', providerContinuation: continuation }];
    expect(() => fitToContext(messages, 10000)).toThrow();
    expect(messages[2].providerContinuation?.content).toBe(continuation.content);
  });

  it('with room in the context window, nothing the model read is ever dropped', async () => {
    mockInvokeModelWithTools.mockReset();
    const seen = reading((n) => `src/file${n}.ts`, 30);
    const result = await runIdeToolLoop({ ...base, contextChars: 1_000_000 });
    expect(result.content).toBe('Done.');
    const last = seen[seen.length - 1];
    // Task + system + 30 × (assistant call + tool result), all intact.
    expect(last).toHaveLength(2 + 30 * 2 + 1);
    expect(last.filter((m) => m.role === 'tool').every((m) => !String(m.content).includes('cleared'))).toBe(true);
  });

  it('when the window fills, clears only the oldest results (naming the call) and keeps the task and newest results', async () => {
    const { fitToContext } = await import('@/lib/ai/tools/runToolLoop');
    const big = 'x'.repeat(5000);
    const messages: Parameters<typeof fitToContext>[0] = [
      { role: 'system', content: 'System prompt' },
      { role: 'user', content: 'Active user request' },
    ];
    for (let i = 1; i <= 10; i += 1) {
      messages.push({ role: 'assistant', content: null, tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'repo_read', arguments: `{"path":"f${i}.ts"}` } }] });
      messages.push({ role: 'tool', tool_call_id: `c${i}`, content: big });
    }
    fitToContext(messages, 30_000);
    const total = messages.reduce((n, m) => n + (m.content?.length ?? 0), 0);
    expect(total).toBeLessThanOrEqual(30_000 * 0.85 + 2000);
    expect(messages[1]).toMatchObject({ role: 'user', content: 'Active user request' });
    expect(messages[3].content).toContain('Result of repo_read({"path":"f1.ts"}) cleared');
    expect(messages[messages.length - 1].content).toBe(big);
    // Structure is untouched: every tool result still follows its call.
    expect(messages).toHaveLength(22);
  });
});

describe('runIdeToolLoop extra tools', () => {
  it('offers caller tools, routes their calls to the caller with the run id, and keeps IDE tools separate', async () => {
    const runId = new Types.ObjectId();
    const execute = vi.fn().mockResolvedValue(JSON.stringify({ ok: true, sessions: 42 }));
    let offered: string[] = [];
    let round = 0;
    mockInvokeModelWithTools.mockImplementation(async (_gateway, req) => {
      offered = req.tools.map((t: { function: { name: string } }) => t.function.name);
      round += 1;
      if (round === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'c1', type: 'function', function: { name: 'company_metrics', arguments: '{"days":28}' } }],
          inputTokens: 1, outputTokens: 1, latencyMs: 1,
        };
      }
      return { content: 'Sessions were 42.', toolCalls: [], inputTokens: 1, outputTokens: 1, latencyMs: 1 };
    });

    const result = await runIdeToolLoop({
      gateway: { endpoint: 'https://x.test', model: 'm' } as never,
      messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'how are we doing?' }],
      maxOutputTokens: 100,
      includeImageTool: false,
      includeRepoTools: false,
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'u',
      runId,
      extraTools: {
        definitions: [{ type: 'function', function: { name: 'company_metrics', description: 'm', parameters: { type: 'object', properties: {}, required: [] } } }],
        execute,
      },
    });

    expect(offered).toContain('company_metrics');
    expect(offered).not.toContain('repo_read');
    expect(execute).toHaveBeenCalledWith('company_metrics', '{"days":28}', { runId });
    expect(result.content).toBe('Sessions were 42.');
  });
});

describe('runIdeToolLoop tool budget', () => {
  it('warns before the budget runs out and, when it does, writes the answer without tools from the evidence', async () => {
    mockInvokeModelWithTools.mockReset();
    mockInvokeModel.mockReset();
    const seen: string[][] = [];
    mockInvokeModelWithTools.mockImplementation(async (_gateway, req) => {
      seen.push(req.messages.map((m: { role: string; content: string | null }) => `${m.role}:${m.content ?? ''}`));
      // A model that never stops reading files.
      return { content: '', toolCalls: [{ id: `c${seen.length}`, type: 'function', function: { name: 'repo_read', arguments: '{"path":"src/file.ts"}' } }], inputTokens: 10, outputTokens: 2, latencyMs: 1 };
    });
    mockInvokeModel.mockResolvedValue({ content: 'Plan: remove OpenHV from the OpenRA editions list.', model: 'm', inputTokens: 50, outputTokens: 20, latencyMs: 1, finishReason: 'stop' });

    const result = await runIdeToolLoop({
      gateway: { endpoint: 'https://x.test', model: 'm' } as never,
      messages: [{ role: 'system', content: 'You plan.' }, { role: 'user', content: 'Fix OpenHV listing' }],
      maxOutputTokens: 100,
      includeImageTool: false,
      maxRounds: 8,
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'u',
      runId: new Types.ObjectId(),
    });

    expect(seen).toHaveLength(8);
    expect(seen[0][0]).toContain('at most 8 rounds');
    expect(seen[5].some((m) => m.includes('Only 3 tool rounds remain'))).toBe(true);
    const final = mockInvokeModel.mock.calls[0][1];
    expect(final.messages[1].content).toContain('Evidence you gathered with tools');
    expect(final.messages[1].content).toContain('src/file.ts');
    expect(result.content).toBe('Plan: remove OpenHV from the OpenRA editions list.');
    expect(result.inputTokens).toBe(8 * 10 + 50);
  });
});
