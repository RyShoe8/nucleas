'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { fixErrorPrompt, genericErrorPrompt } from '@/lib/os/fixError';
import { controlWindows } from '@/lib/os/controlWindows';
import { useVoiceWorkspace } from '../voice/VoiceWorkspace';
import type { AssistantFocus } from '@/lib/os/assistantFocus';

import type { AnswerEvidence } from '@/lib/ai/evidence';
import type { WorkDraft } from '@/lib/work/drafts';
import AnswerDetails from './assistant/AnswerDetails';
import { visibleInterval } from '@/lib/os/visibleInterval';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import AnswerPresentation from './assistant/AnswerPresentation';
import PrivateConversation from './assistant/PrivateConversation';
import { copyAskSelection } from './assistant/copyAnswer';
import BuildCard from './building/BuildCard';
import JobRow from './jobs/JobRow';
import AskComposer from './assistant/AskComposer';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import {
    ChatModeSwitch,
    CostSelect,
    DirectModelPicker,
    levelParam,
    readCostChoice,
    readDirectSelection,
    resolveDirectSelection,
    useEngineProviders,
    writeDirectSelection,
    type ChatMode,
    type CostChoice,
    type DirectSelection,
} from '@/components/ai/EngineControls';
import { getAssistantFocus, setAssistantFocus, subscribeAssistantFocus, subscribePendingAsk, takePendingAsk } from '@/lib/os/assistantFocus';
import type { BuildView } from '@/lib/building/builds';
import type { JobView } from '@/lib/jobs/jobs';
import type { AttachmentRef } from '@/lib/ai/attachments/uploads';

interface Turn {
    id: string;
    role: 'user' | 'assistant' | 'status';
    text: string;
    createdAt: string;
    actions?: { id: string; title: string; status: string; summary?: string; error?: string; companyName?: string }[];
    pending?: boolean;
    mode?: 'orchestrated' | 'direct';
    stages?: { stage: string; model?: string; free?: boolean; costMicros?: number | null; note?: string }[];
    costMicros?: number | null;
    /** A code change this answer proposed. */
    build?: BuildView | null;
    /** A job this answer designed. */
    job?: JobView | null;
    workDraft?: WorkDraft;
    /** Files attached to a user message. */
    attachments?: { name: string; kind?: string; size: number; error?: string | null }[];
    /** While answering: what Nucleas has done so far, newest last. */
    progress?: string[];
    /** Company/data sources used to ground this answer. */
    contextSources?: string[];
    /** What this answer is based on. */
    evidence?: AnswerEvidence | null;
    startedAt?: number;
}

const MODE_KEY = 'nucleas.os.assistant.mode';

function readMode(): ChatMode {
    try {
        return window.localStorage.getItem(MODE_KEY) === 'direct' ? 'direct' : 'orchestrated';
    } catch {
        return 'orchestrated';
    }
}


type AnswerBody = { turn?: Turn; actions?: Turn['actions']; error?: string };
const PENDING_REQUEST_KEY = 'nucleas.assistant.pending-request';
async function waitForAssistant(id: string, onProgress: (text: string) => void, signal?: AbortSignal): Promise<AnswerBody> {
    for (;;) {
        if (signal?.aborted) throw new Error('Window closed');
        try {
            const res = await fetch(`/api/os/assistant?requestId=${encodeURIComponent(id)}`, { cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) });
            if ([401, 403, 404].includes(res.status)) {
                localStorage.removeItem(PENDING_REQUEST_KEY);
                return { error: 'This request is unavailable in your current account.' };
            }
            if (!res.ok) throw new Error('Temporarily unavailable');
            const data = await res.json();
            if (data.status === 'completed' || data.status === 'failed') {
                localStorage.removeItem(PENDING_REQUEST_KEY);
                return data.status === 'completed' ? data.result : { error: data.error };
            }
            onProgress(data.progress ?? 'Working in the background…');
        } catch (error) {
            if (signal?.aborted) throw error;
            onProgress('Reconnecting to saved progress. The background request is not being restarted.');
        }
        await new Promise(resolve => setTimeout(resolve, 5000));
    }
}

/** Reads the NDJSON answer stream (progress lines, then the reply); falls back to plain JSON. */
async function readAnswerStream(res: Response, onProgress: (text: string) => void): Promise<AnswerBody> {
    if (res.status === 202) {
        const data = await res.json();
        if (typeof data.requestId !== 'string') return { error: 'Missing saved request identifier.' };
        localStorage.setItem(PENDING_REQUEST_KEY, data.requestId);
        return waitForAssistant(data.requestId, onProgress);
    }
    if (!(res.headers.get('content-type') ?? '').includes('ndjson') || !res.body) {
        return (await res.json().catch(() => ({}))) as AnswerBody;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let result: AnswerBody = { error: 'The answer stream ended early. Try again.' };
    const handle = (line: string) => {
        if (!line.trim()) return;
        try {
            const event = JSON.parse(line) as { type: string; text?: string; error?: string } & AnswerBody;
            if (event.type === 'progress' && event.text) onProgress(event.text);
            else if (event.type === 'reply') result = { turn: event.turn, actions: event.actions };
            else if (event.type === 'error') result = { error: event.error };
        } catch {
            // Ignore a malformed line.
        }
    };
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
            handle(buffer.slice(0, newline));
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf('\n');
        }
    }
    handle(buffer);
    return result;
}

/** What Nucleas is doing right now, the steps before it, and how long it has been working. */
function PendingProgress({ turn }: { turn: Turn }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const stopPolling = visibleInterval(() => setNow(Date.now()), 1000);
        return stopPolling;
    }, []);
    const steps = turn.progress ?? [];
    const done = steps.slice(0, -1).slice(-5);
    const seconds = turn.startedAt ? Math.max(0, Math.round((now - turn.startedAt) / 1000)) : 0;
    return (
        <div className="space-y-1">
            {done.length ? (
                <ul className="space-y-0.5 text-[11px] text-text-secondary">
                    {done.map((s, i) => (
                        <li key={`${i}-${s}`} className="truncate" title={s}>
                            ✓ {s}
                        </li>
                    ))}
                </ul>
            ) : null}
            <p className="flex items-center gap-2 text-sm text-text-primary">
                <span className="inline-block h-2 w-2 rounded-full bg-primary animate-pulse flex-shrink-0" aria-hidden />
                <span className="min-w-0">{turn.text}</span>
                <span className="ml-auto text-[10px] text-text-secondary tabular-nums flex-shrink-0">
                    {seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`}
                </span>
            </p>
        </div>
    );
}

const SELECTION_KEY = 'nucleas.os.assistant.model';

const ACTION_TONE: Record<string, string> = {
    succeeded: 'text-emerald-400',
    verified: 'text-emerald-400',
    pending_approval: 'text-amber-400',
    needs_setup: 'text-amber-400',
    plan_limited: 'text-amber-400',
    needs_reauth: 'text-amber-400',
    failed: 'text-red-400',
};

/**
 * Portfolio-wide AI conversation. Works out which company a question is about; an optional focus
 * (set from a company window) is a starting point, not a limit.
 */
const SPOKEN_EXAMPLES = [
    'Open analytics for Hearth over the last 28 days.',
    'Show me all jobs.',
    'Open the screen recorder.',
    'Improve our casino reviews until they meet our quality standard.',
];

export default function AssistantModule({ payload }: { payload?: Record<string, string> }) {
    return <PrivateConversation>{userId => <PrivateAssistant key={userId} userId={userId} payload={payload} />}</PrivateConversation>;
}

function PrivateAssistant({ payload, userId }: { payload?: Record<string, string>; userId: string }) {
    const focus = useSyncExternalStore(subscribeAssistantFocus, getAssistantFocus, () => null);
    useVoiceWorkspace({ moduleId: 'assistant', companyId: focus?.companyId ?? '', companyName: focus?.companyName });
    const wm = useWindowManager();
    const [turns, setTurns] = useState<Turn[] | null>(null);
    const { providers } = useEngineProviders();
    const [storedSelection, setStoredSelection] = useState<DirectSelection | null>(null);
    const [mode, setMode] = useState<ChatMode>('orchestrated');
    const [cost, setCost] = useState<CostChoice>('default');
    const [busy, setBusy] = useState(false);
    const sending = useRef(false);
    const [error, setError] = useState<string | null>(null);
    const endRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        let cancelled = false;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        setMode(readMode());
        setCost(readCostChoice());
        setStoredSelection(readDirectSelection(SELECTION_KEY));
        void (async () => {
            try {
                const historyRes = await fetch('/api/os/assistant', { signal: controller.signal, cache: 'no-store' });
                if (!historyRes.ok) throw new Error('History unavailable');
                const history = await historyRes.json() as { turns?: Turn[] };
                if (!cancelled) setTurns(current => current ?? history.turns ?? []);
                clearTimeout(timeout);
                const pendingId = localStorage.getItem(PENDING_REQUEST_KEY);
                if (!cancelled && pendingId) {
                    setBusy(true);
                    const result = await waitForAssistant(pendingId, text => { if (!cancelled) setTurns(t => [...(t ?? []).filter(x => x.id !== 'pending'), { id: 'pending', role: 'assistant', text, createdAt: '', pending: true }]); }, controller.signal);
                    if (!cancelled) {
                        setTurns(t => [...(t ?? []).filter(x => x.id !== 'pending' && x.id !== result.turn?.id), ...(result.turn ? [{ ...result.turn, actions: result.actions }] : [])]);
                        if (result.error) setError(result.error);
                        setBusy(false);
                    }
                }
            } catch {
                if (!cancelled) {
                    setTurns(current => current ?? []);
                    setError('Could not load your previous conversations. You can still ask a new question.');
                }
            } finally {
                clearTimeout(timeout);
            }
        })();
        return () => {
            cancelled = true;
            clearTimeout(timeout);
            controller.abort();
        };
    }, []);

    // The saved Direct choice, if its provider still lists the model; otherwise the strongest available.
    const selection = resolveDirectSelection(providers, storedSelection);

    useEffect(() => {
        endRef.current?.scrollIntoView({ block: 'end' });
    }, [turns]);

    const send = async (message: string, attachments: AttachmentRef[] = [], taskbarQuestionId?: string, focusOverride?: AssistantFocus | null, repair = false): Promise<boolean> => {
        const requestMode = repair ? 'orchestrated' : mode;
        const trimmed = message.trim();
        if ((!trimmed && !attachments.length) || sending.current || busy || (requestMode === 'direct' && !selection)) return false;
        sending.current = true;
        setBusy(true);
        setError(null);
        const optimistic: Turn = {
            id: `local-${Date.now()}`,
            role: 'user',
            text: trimmed || 'Please look at the attached file(s).',
            createdAt: new Date().toISOString(),
            attachments: attachments.map((a) => ({ name: a.name, size: a.size })),
        };
        setTurns((t) => [...(t ?? []), optimistic, { id: 'pending', role: 'assistant', text: 'Starting…', createdAt: '', pending: true, progress: [], startedAt: Date.now() }]);
        try {
            if (taskbarQuestionId && !(await window.nucleasDesktop?.acceptTaskbarAsk?.(taskbarQuestionId))) {
                throw new Error('Question already accepted');
            }
            const windowReply = !repair && !attachments.length ? await controlWindows(trimmed, wm) : null;
            if (windowReply) {
                setTurns(t => [...(t ?? []).filter(x => x.id !== 'pending'), {id:`window-${Date.now()}`,role:'assistant',text:windowReply,createdAt:new Date().toISOString()}]);
                return true;
            }
            const res = await fetch('/api/os/assistant', {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/x-ndjson', prefer: 'respond-async', 'idempotency-key': crypto.randomUUID() },
                body: JSON.stringify({
                    text: trimmed,
                    focusCompanyId: (focusOverride === undefined ? focus : focusOverride)?.companyId,
                    mode: requestMode,
                    ...(requestMode === 'orchestrated' ? levelParam(cost) : {}),
                    ...(requestMode === 'direct' && selection ? { modelProfileId: selection.profileId, model: selection.model } : {}),
                    ...(attachments.length ? { attachments } : {}),
                }),
            });
            // Progress arrives line by line while Nucleas works, then the reply.
            const body = await readAnswerStream(res, (text) =>
                setTurns((t) =>
                    (t ?? []).map((x) => (x.id === 'pending' ? { ...x, text, progress: [...(x.progress ?? []), text].slice(-12) } : x))
                )
            );
            if (!res.ok || !body.turn) {
                setError(body.error ?? `Failed (${res.status})`);
                setTurns((t) => (t ?? []).filter((x) => x.id !== 'pending'));
                return false;
            }
            const reply: Turn = { ...body.turn, actions: body.actions };
            setTurns((t) => [...(t ?? []).filter((x) => x.id !== 'pending'), reply]);
            return true;
        } catch {
            setError('The request did not reach Nucleas. Try again.');
            setTurns((t) => (t ?? []).filter((x) => x.id !== 'pending'));
            return false;
        } finally {
            sending.current = false;
            setBusy(false);
        }
    };

    // A question handed over from another screen (the Team hand-off box, or a desktop window's link) is asked once.
    const sendLatest = useRef(send);
    useEffect(() => { sendLatest.current = send; });
    // Pull after history/auth and between answers. A notification during a busy answer never consumes a question.
    const taskbarReady = turns !== null && !busy && (mode === 'orchestrated' || Boolean(selection));
    useEffect(() => {
        const bridge = window.nucleasDesktop;
        if (!taskbarReady || !bridge?.pendingTaskbarAsk) return;
        let active = true;
        let checking = false;
        let notifiedWhileChecking = false;
        const take = async () => {
            if (!active || sending.current) return;
            if (checking) { notifiedWhileChecking = true; return; }
            checking = true;
            try {
                const question = await bridge.pendingTaskbarAsk!();
                if (active && question) void sendLatest.current(question.text, [], question.id);
            } catch { /* Context-specific Ask windows do not consume the main window's queue. */ }
            finally {
                checking = false;
                if (notifiedWhileChecking) { notifiedWhileChecking = false; void take(); }
            }
        };
        const unsubscribe = bridge.onTaskbarAsk?.(() => { void take(); });
        void take();
        return () => { active = false; unsubscribe?.(); };
    }, [taskbarReady]);
    const askedId = useRef<string | null>(null);
    useEffect(() => {
        if (!taskbarReady) return;
        const take = () => {
            if (sending.current) return;
            const ask = takePendingAsk();
            if (!ask || askedId.current === ask.id) return;
            askedId.current = ask.id;
            void sendLatest.current(ask.text, [], undefined, ask.focus);
        };
        take();
        return subscribePendingAsk(take);
    }, [taskbarReady]);
    const handedQuestion = payload?.ask;
    const handedCompanyId = payload?.companyId;
    const handedCompanyName = payload?.companyName;
    const handedId = payload?.askId ?? handedQuestion;
    useEffect(() => {
        if (!taskbarReady || sending.current || !handedQuestion || askedId.current === `payload:${handedId}`) return;
        askedId.current = `payload:${handedId}`;
        const nextFocus = handedCompanyId && handedCompanyName ? { companyId: handedCompanyId, companyName: handedCompanyName } : null;
        setAssistantFocus(nextFocus);
        void sendLatest.current(handedQuestion, [], undefined, nextFocus);
    }, [taskbarReady, handedQuestion, handedId, handedCompanyId, handedCompanyName]);

    const fixMessage = payload?.fixMessage, fixScreen = payload?.fixScreen;
    const fixJobId = payload?.fixJobId, fixRunId = payload?.fixRunId, fixDeliveryId = payload?.fixDeliveryId, fixOpportunityId = payload?.fixOpportunityId, fixError = payload?.fixError;
    useEffect(() => {
        if (!taskbarReady || busy || (!fixJobId && !fixMessage) || askedId.current === `fix:${handedId}`) return;
        let cancelled = false;
        const controller = new AbortController();
        const query = new URLSearchParams();
        if (fixRunId) query.set('runId',fixRunId);
        if (fixDeliveryId) query.set('deliveryId',fixDeliveryId);
        if (fixOpportunityId) query.set('opportunityId',fixOpportunityId);
        void (async()=>{
            try {
                if (!fixJobId && fixMessage) {
                    let screen: Record<string,unknown> = {};
                    try { const parsed=JSON.parse(fixScreen ?? '{}'); if(parsed && typeof parsed === 'object' && !Array.isArray(parsed)) screen=parsed; } catch {}
                    const nextFocus=typeof screen.companyId==='string' && typeof screen.companyName==='string' ? {companyId:screen.companyId,companyName:screen.companyName}:null;
                    askedId.current=`fix:${handedId}`; setAssistantFocus(nextFocus); setMode('orchestrated');
                    await sendLatest.current(genericErrorPrompt(fixMessage,screen),[],undefined,nextFocus,true); return;
                }
                const response = await fetch(`/api/os/jobs/${encodeURIComponent(fixJobId!)}?${query}`,{cache:'no-store',signal:controller.signal});
                const data = await response.json();
                if (!response.ok || !data.job) throw Error('Could not load the saved error context. Open the work again and choose Fix it for me to retry.');
                if (cancelled || sending.current) return;
                const job = data.job as JobView;
                const nextFocus = {companyId:job.companyId,companyName:job.companyName};
                askedId.current = `fix:${handedId}`;
                setAssistantFocus(nextFocus); setMode('orchestrated');
                await sendLatest.current(fixErrorPrompt(job,{runId:fixRunId,deliveryId:fixDeliveryId,opportunityId:fixOpportunityId,error:fixError}),[],undefined,nextFocus,true);
            } catch(e) { if (!cancelled) { askedId.current = `fix:${handedId}`; setError(e instanceof Error?e.message:'Could not load error context.'); } }
        })();
        return ()=>{cancelled=true;controller.abort();};
    },[taskbarReady,busy,fixJobId,fixRunId,fixDeliveryId,fixOpportunityId,fixError,handedId,fixMessage,fixScreen]);

    const suggestions = focus
        ? [`How is ${focus.companyName} doing this week?`, 'What changed recently, and what might explain it?', 'What should we focus on next to grow?']
        : ['Which business had the best week, and why?', 'Where are we losing momentum?', 'What should I focus on today?'];

    return (
        <div className="ask-surface h-full flex flex-col text-text-primary">
            <div className="ask-toolbar">
                <ChatModeSwitch
                    mode={mode}
                    onChange={(m) => {
                        setMode(m);
                        try {
                            window.localStorage.setItem(MODE_KEY, m);
                        } catch {
                            // Per-browser convenience only.
                        }
                    }}
                />
                {mode === 'orchestrated' ? <CostSelect value={cost} onChange={setCost} /> : null}
                {mode === 'direct' ? (
                    <DirectModelPicker
                        providers={providers}
                        value={selection}
                        onChange={(next) => {
                            setStoredSelection(next);
                            writeDirectSelection(SELECTION_KEY, next);
                        }}
                    />
                ) : null}
                <span className="flex-1" />
                {focus ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border border-border">
                        Focus: {focus.companyName}
                        <button type="button" onClick={() => setAssistantFocus(null)} aria-label="Clear focus" className="text-text-secondary hover:text-text-primary">
                            ×
                        </button>
                    </span>
                ) : (
                    <span className="text-[11px] text-text-secondary">All companies</span>
                )}
            </div>

            <div onCopy={copyAskSelection} className="ask-transcript flex-1 overflow-y-auto" style={{ overflowAnchor: 'none' }}>
                {turns === null ? <p className="text-sm text-text-secondary">Loading…</p> : null}
                {turns?.length === 0 ? (
                    <div className="space-y-2">
                        <p className="text-sm text-text-secondary">
                            Ask about any of your businesses or clients. Nucleas works out which company you mean and answers from its stored metrics, connected systems, projects and recent actions.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            {suggestions.map((s) => (
                                <button
                                    key={s}
                                    type="button"
                                    disabled={!(mode === 'orchestrated' || selection) || busy}
                                    onClick={() => void send(s)}
                                    className="text-xs px-2 py-1 rounded border border-border hover:bg-background-card disabled:opacity-50"
                                >
                                    {s}
                                </button>
                            ))}
                        </div>
                        <details className="text-sm text-text-secondary">
                            <summary className="cursor-pointer">Things you can say</summary>
                            <ul className="mt-2 space-y-1">
                                {SPOKEN_EXAMPLES.map(example => <li key={example}>“{example}”</li>)}
                            </ul>
                            <p className="mt-2">Press the microphone and speak. Questions and work requests use your Ask settings. Opening a capture tool does not start recording.</p>
                        </details>
                    </div>
                ) : null}
                {turns?.map((t) => (
                    <div key={t.id} className={t.role === 'user' ? 'flex justify-end' : ''}>
                        <div
                            className={`rounded-xl px-4 py-3 text-sm max-w-[92%] shadow-sm ${
                                t.role === 'user'
                                    ? 'ask-question'
                                    : t.role === 'status'
                                      ? 'border border-warning/40 bg-warning-light text-warning'
                                      : 'ask-answer'
                            } ${t.pending ? 'min-w-[260px]' : ''}`}
                        >
                            {t.pending ? (
                                <PendingProgress turn={t} />
                            ) : t.role === 'assistant' ? (
                                <AnswerPresentation text={t.text} />
                            ) : (
                                <p className="whitespace-pre-wrap">{t.text}</p>
                            )}
                            {t.attachments?.length ? (
                                <ul className="mt-1.5 flex flex-wrap gap-1">
                                    {t.attachments.map((a, i) => (
                                        <li
                                            key={`${a.name}-${i}`}
                                            title={a.error ?? undefined}
                                            className={`text-[10px] px-1.5 py-0.5 rounded border ${a.error ? 'border-amber-400/50 text-amber-400' : 'border-border text-text-secondary'}`}
                                        >
                                            {a.kind === 'image' ? '🖼️' : '📄'} {a.name}
                                            {a.error ? ' · could not be read' : ''}
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                            {t.actions?.length ? (
                                <ul className="mt-2 pt-2 border-t border-border space-y-0.5">
                                    {t.actions.map((a) => (
                                        <li key={a.id} className="text-[11px] flex gap-2">
                                            <span className="text-text-secondary">
                                                {a.companyName ? `${a.companyName}: ` : ''}
                                                {a.title}
                                            </span>
                                            <span className={ACTION_TONE[a.status] ?? 'text-text-secondary'}>{a.status.replace('_', ' ')}</span>
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                            {t.build ? (
                                <div className="mt-2">
                                    <BuildCard
                                        build={t.build}
                                        compact
                                        onChange={(next) => setTurns((list) => (list ?? []).map((x) => (x.build?.id === next.id ? { ...x, build: next } : x)))}
                                        onOpenBuilding={() => wm.open('team-space', { payload: { space: 'engineering', tab: 'setup' } })}
                                    />
                                </div>
                            ) : null}
                            {t.workDraft && <div className="mt-3 rounded-xl border border-border p-4 space-y-2"><p className="font-medium">{t.workDraft.companyName} · Work ready to start</p><p className="text-sm text-text-secondary">{t.workDraft.outcome}</p><p className="text-xs text-text-secondary">{t.workDraft.assetIds?.length ?? 0} reference files kept · nothing starts until you approve it</p><button className="ui-button-primary" onClick={() => wm.open('work', { payload: { companyId: t.workDraft!.companyId, companyName: t.workDraft!.companyName, create: '1', draftTurnId: t.id } })}>See the plan</button></div>}
                            {t.job ? (
                                <div className="mt-2">
                                    <JobRow job={t.job} />
                                </div>
                            ) : null}
                            {t.role !== 'user' && !t.pending ? <AnswerDetails stages={t.stages} evidence={t.evidence} contextSources={t.contextSources} costMicros={t.costMicros} /> : null}
                        </div>
                    </div>
                ))}
                <div ref={endRef} />
            </div>

            {error ? <ErrorMessage className="px-3 pb-1 text-xs text-red-400">{error}</ErrorMessage> : null}
            <AskComposer
                draftKey={`nucleas.ask.draft.${userId}`}
                disabled={!(mode === 'orchestrated' || selection)}
                busy={busy}
                placeholder={(mode === 'orchestrated' || selection) ? (focus ? `Ask about ${focus.companyName} or anything else…` : 'Ask about any business… (drop files here to attach)') : 'Configure an AI credential in Admin → AI Settings first'}
                onSend={send}
            />
        </div>
    );
}
