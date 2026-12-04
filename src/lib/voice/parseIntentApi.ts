import type { ParsedIntent } from '@/lib/voice/IntentParser';
import type { WorkspaceIntentContextPayload } from '@/lib/voice/workspaceIntentContext';
import { rescueCreateTaskIntent, voiceLlmIntentToParsedIntent } from '@/lib/voice/llmIntentAdapter';
import { enrichIntentWithContext } from '@/lib/voice/enrichIntentWithContext';
import { parseOsVoiceIntent } from './osVoiceIntent';
import { NAVIGATION_CATALOG } from '@/lib/os/navigationCatalog';
import type { VoiceCommandReply } from './voiceCommand';

export type ParseIntentWithContextResult =
  | { ok: true; intent: ParsedIntent | null; source: 'llm' | 'rules'; llmRaw?: unknown; message?: string }
  | { ok: false; status: number; error: string };

function contextForApi(ctx: WorkspaceIntentContextPayload | undefined): Record<string, unknown> | undefined {
  if (!ctx) return undefined;
  const { projects: _omit, ...rest } = ctx;
  void _omit;
  return rest as unknown as Record<string, unknown>;
}

export async function parseIntentWithContext(
  input: string,
  workspaceContext?: WorkspaceIntentContextPayload | null
): Promise<ParseIntentWithContextResult> {
  if (workspaceContext?.view.lens === 'os') {
    const quick = parseOsVoiceIntent(input, workspaceContext);
    if (quick.type === 'OS_NAVIGATE') return { ok: true, intent: quick, source: 'rules' };
    try {
      const scope = workspaceContext.os;
      const response = await fetch('/api/os/voice/command', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: input, mode: scope?.moduleId === 'assistant' ? 'ask' : 'window', today: workspaceContext.referenceDate,
          screen: { app: scope?.moduleId ?? 'Command palette', appId: scope?.moduleId, company: scope?.companyName, section: scope?.section, headings: [], controls: [], openApps: [] },
          apps: NAVIGATION_CATALOG.map(({ id, title }) => ({ id, title })), history: [] }),
      });
      if (response.ok) {
        const { step, say } = await response.json() as VoiceCommandReply;
        if (step.action === 'reply') return { ok: true, intent: null, source: 'llm', message: say };
        if (step.action === 'open_app' || step.action === 'ask_nucleas') {
          const company: Record<string, string> = step.company ? { companyQuery: step.company } : scope?.companyId ? { companyId: scope.companyId } : {};
          return { ok: true, source: 'llm', intent: { type: step.action === 'open_app' ? 'OS_NAVIGATE' : 'ASK_NUCLEAS', confidence: 1, rawTranscript: input,
            slots: step.action === 'open_app' ? { ...company, moduleId: step.app, ...(step.section ? { section: step.section } : {}), ...(step.view ? { view: step.view } : {}), ...(step.period ? { period: step.period } : {}), ...(step.metric ? { metric: step.metric } : {}) } : { ...company, text: step.request } } };
        }
      }
    } catch { /* Preserve the request in Ask when navigation reasoning is unavailable. */ }
    return { ok: true, intent: quick, source: 'rules' };
  }
  try {
    const apiContext = contextForApi(workspaceContext ?? undefined);

    const res = await fetch('/api/parse-intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input,
        ...(apiContext && Object.keys(apiContext).length > 0 ? { context: apiContext } : {}),
      }),
    });

    const data = await res.json().catch(() => ({}));

    if (res.status === 503) {
      return { ok: false, status: 503, error: (data as { error?: string }).error || 'LLM not configured' };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: (data as { error?: string }).error || 'parse-intent failed',
      };
    }

    const intentObj = (data as { intent?: unknown }).intent;
    let parsed = voiceLlmIntentToParsedIntent(intentObj, input);
    if (!parsed) {
      parsed = rescueCreateTaskIntent(intentObj, input);
    }
    parsed = enrichIntentWithContext(parsed, workspaceContext ?? undefined);

    return { ok: true, intent: parsed, source: 'llm', llmRaw: intentObj };
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }
}
