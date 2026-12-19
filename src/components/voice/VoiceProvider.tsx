'use client';

import { createContext, useContext, useState, useCallback, useRef, ReactNode, useEffect, useMemo } from 'react';
import { parseIntent, ParsedIntent } from '@/lib/voice/IntentParser';
import { isWebSpeechAvailable, getVoiceConfig, usesServerSpeech } from '@/lib/voice/voiceConfig';
import { startSpeechCapture, type SpeechCapture } from '@/lib/voice/serverSpeech';
import { detectWakeWord } from '@/lib/voice/wakeWordMatcher';
import {
    getSpeechRecognitionConstructor,
    type SpeechRecognitionInstance,
    type SpeechRecognitionEvent,
    type SpeechRecognitionErrorEvent,
} from '@/lib/voice/speechRecognitionTypes';
import { fetchLlmVoiceIntent } from '@/lib/voice/fetchVoiceIntent';
import { enrichIntentWithContext } from '@/lib/voice/enrichIntentWithContext';
import { useIntentConfirmation } from '@/components/intent/IntentConfirmationContext';
import type { WorkspaceIntentContextPayload } from '@/lib/voice/workspaceIntentContext';
import { speakClientTts } from '@/lib/voice/clientTts';
import { isFeatureEnabled } from '@/lib/utils/featureFlags';
import { usePageActivity } from '@/hooks/usePageActivity';
import type { VoiceCommandOutcome, VoiceCommandUi } from '@/components/os/voice/runVoiceCommand';

export type VoiceState = 'idle' | 'listening' | 'processing' | 'confirming';

export interface VoiceContextValue {
    state: VoiceState;
    transcript: string;
    lastIntent: ParsedIntent | null;
    error: string | null;
    resultMessage: string | null;
    startListening: () => void;
    stopListening: () => void;
    cancelListening: () => void;
    confirmAction: () => Promise<void>;
    cancelAction: () => void;
    /** After intent modal closed cancel (intent layer already cleared). */
    resetAfterExternalIntentCancel: () => void;
    wakeWordEnabled: boolean;
    isWakeArmed: boolean;
    wakeDetections: number;
    wakeActivations: number;
    wakeUserCancels: number;
    wakeLastAlias: string | null;
    wakeLastScore: number;
    toggleWakeWord: () => void;
    /** False where listening for the wake word would mean streaming the microphone to a paid service all day. */
    wakeWordSupported: boolean;
    enabled: boolean;
    pendingActionDescription: string | null;
    /** What a running command is doing now ("Opening Work…"). */
    progressMessage: string | null;
}

const VoiceContext = createContext<VoiceContextValue | null>(null);

export function useVoice(): VoiceContextValue {
    const ctx = useContext(VoiceContext);
    if (!ctx) {
        return {
            state: 'idle',
            transcript: '',
            lastIntent: null,
            error: null,
            resultMessage: null,
            startListening: () => {},
            stopListening: () => {},
            cancelListening: () => {},
            confirmAction: async () => {},
            cancelAction: () => {},
            resetAfterExternalIntentCancel: () => {},
            wakeWordEnabled: false,
            isWakeArmed: false,
            wakeDetections: 0,
            wakeActivations: 0,
            wakeUserCancels: 0,
            wakeLastAlias: null,
            wakeLastScore: 0,
            toggleWakeWord: () => {},
            wakeWordSupported: false,
            enabled: false,
            pendingActionDescription: null,
            progressMessage: null,
        };
    }
    return ctx;
}

interface VoiceProviderProps {
    children: ReactNode;
    getWorkspaceContext?: () => WorkspaceIntentContextPayload | null;
    /** Voice is enabled only when the feature flag is on and the user is a platform admin. */
    isPlatformAdmin?: boolean;
    /** OS members can use voice; server-side actions retain their normal authorization. */
    canUseVoice?: boolean;
    allowWakeWord?: boolean;
    /** Runs a spoken command end to end (screen context, AI step, confirmation). Without it, the older intent dialog is used. */
    runCommand?: (text: string, ui: VoiceCommandUi) => Promise<VoiceCommandOutcome>;
}

export default function VoiceProvider({ children, getWorkspaceContext, isPlatformAdmin = false, canUseVoice = isPlatformAdmin, allowWakeWord = true, runCommand }: VoiceProviderProps) {
    const intentCtx = useIntentConfirmation();
    const pageActivity = usePageActivity();
    const enabled = isFeatureEnabled('voiceEnabled') && canUseVoice;
    const [state, setState] = useState<VoiceState>('idle');
    useEffect(() => {
        void window.nucleasDesktop?.voiceActivity?.(state !== 'idle', state).catch(() => {});
    }, [state]);
    useEffect(()=>()=>{void window.nucleasDesktop?.voiceActivity?.(false).catch(()=>{});},[]);
    const [transcript, setTranscript] = useState('');
    const [lastIntent, setLastIntent] = useState<ParsedIntent | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [resultMessage, setResultMessage] = useState<string | null>(null);
    // In the desktop app, voice started from the bar runs in a hidden Ask page; the bar shows the outcome instead.
    useEffect(() => {
        const message = error || resultMessage;
        if (message && document.hidden) void window.nucleasDesktop?.voiceMessage?.(message).catch(() => {});
    }, [error, resultMessage]);
    const [pendingActionDescription, setPendingActionDescription] = useState<string | null>(null);
    const [progressMessage, setProgressMessage] = useState<string | null>(null);
    /** Answers the confirmation a running command is waiting on. */
    const confirmResolver = useRef<((yes: boolean) => void) | null>(null);
    const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
    const speechCaptureRef = useRef<SpeechCapture | null>(null);
    const requestEpoch = useRef(0);
    const commandContext = useRef<WorkspaceIntentContextPayload | null>(null);
    const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [wakeWordSupported, setWakeWordSupported] = useState(true);
    useEffect(() => {
        const timer = setTimeout(() => setWakeWordSupported(allowWakeWord && !usesServerSpeech()), 0);
        return () => clearTimeout(timer);
    }, [allowWakeWord]);
    const wakeRecognitionRef = useRef<SpeechRecognitionInstance | null>(null);
    const wakeCooldownUntilRef = useRef<number>(0);
    const accumulatedTranscriptRef = useRef<string>('');
    const endOfUtteranceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastFinalSegmentRef = useRef<string>('');
    const lastInterimRef = useRef<string>('');
    const stateRef = useRef<VoiceState>(state);
    const startListeningRef = useRef<() => void>(() => {});
    const [wakeWordEnabled, setWakeWordEnabled] = useState(() => {
        if (typeof window === 'undefined') return false;
        return window.localStorage.getItem('voiceWakeWordEnabled') === '1';
    });
    const [isWakeArmed, setIsWakeArmed] = useState(false);
    const [wakeDetections, setWakeDetections] = useState(0);
    const [wakeActivations, setWakeActivations] = useState(0);
    const [wakeUserCancels, setWakeUserCancels] = useState(0);
    const [wakeLastAlias, setWakeLastAlias] = useState<string | null>(null);
    const [wakeLastScore, setWakeLastScore] = useState(0);

    const clearMessages = useCallback(() => {
        if (messageTimer.current) clearTimeout(messageTimer.current);
        messageTimer.current = setTimeout(() => {
            setError(null);
            setResultMessage(null);
        }, 5000);
    }, []);

    useEffect(() => {
        stateRef.current = state;
    }, [state]);

    const toggleWakeWord = useCallback(() => {
        setWakeWordEnabled((prev) => {
            const next = !prev;
            if (typeof window !== 'undefined') {
                window.localStorage.setItem('voiceWakeWordEnabled', next ? '1' : '0');
            }
            return next;
        });
    }, []);

    const resetVoiceChrome = useCallback(() => {
        setState('idle');
        setPendingActionDescription(null);
        setProgressMessage(null);
        confirmResolver.current?.(false);
        confirmResolver.current = null;
    }, []);

    const summarizeIntent = useCallback((intent: ParsedIntent) => {
        const label = intent.type.replace(/_/g, ' ');
        const hint =
            intent.slots.name ||
            intent.slots.taskName ||
            intent.slots.title ||
            intent.slots.commandId ||
            intent.slots.place ||
            '';
        return hint ? `${label}: ${hint}` : label;
    }, []);

    const dedupeTrailingTranscript = useCallback((input: string): string => {
        const normalized = input.replace(/\s+/g, ' ').trim();
        if (!normalized) return normalized;
        const words = normalized.split(' ');
        if (words.length < 6) return normalized;

        const maxChunk = Math.floor(words.length / 2);
        for (let size = maxChunk; size >= 3; size--) {
            const prev = words.slice(words.length - 2 * size, words.length - size).join(' ').toLowerCase();
            const tail = words.slice(words.length - size).join(' ').toLowerCase();
            if (prev === tail) {
                return words.slice(0, words.length - size).join(' ').trim();
            }
        }
        return normalized;
    }, []);

    const processTranscript = useCallback(
        async (text: string) => {
            setState('processing');
            setTranscript(text);

            const epoch = ++requestEpoch.current;
            if (runCommand) {
                const stale = () => epoch !== requestEpoch.current;
                const ui: VoiceCommandUi = {
                    cancelled: stale,
                    progress: (message) => { if (!stale()) setProgressMessage(message); },
                    confirm: (description) => new Promise<boolean>((resolve) => {
                        if (stale()) { resolve(false); return; }
                        confirmResolver.current?.(false);
                        confirmResolver.current = resolve;
                        setPendingActionDescription(description);
                        stateRef.current = 'confirming';
                        setState('confirming');
                    }),
                };
                let outcome: VoiceCommandOutcome;
                try { outcome = await runCommand(text, ui); }
                catch (failure) { outcome = { success: false, message: failure instanceof Error ? failure.message : 'That command failed. Try again.' }; }
                if (stale()) return;
                confirmResolver.current = null;
                setPendingActionDescription(null);
                setProgressMessage(null);
                setTranscript('');
                if (outcome.success) { setResultMessage(outcome.message); setError(null); }
                else { setError(outcome.message); setResultMessage(null); }
                if (outcome.speak) speakClientTts(outcome.message);
                stateRef.current = 'idle';
                setState('idle');
                clearMessages();
                return;
            }
            const wsCtx = commandContext.current ?? getWorkspaceContext?.() ?? null;
            const llmResult = await fetchLlmVoiceIntent(text, wsCtx);
            if (epoch !== requestEpoch.current) return;
            if (llmResult.ok && llmResult.message) {
                setResultMessage(llmResult.message);
                setState('idle');
                clearMessages();
                return;
            }

            let intent: ParsedIntent | null = null;
            let source: 'llm' | 'rules' = 'rules';
            let rulesFallbackReason: string | null = null;

            if (llmResult.ok && llmResult.intent) {
                intent = llmResult.intent;
                source = llmResult.source === 'rules' ? 'rules' : 'llm';
            } else {
                if (!llmResult.ok) {
                    rulesFallbackReason =
                        llmResult.status === 503
                            ? 'openai_not_configured'
                            : llmResult.status === 401
                              ? 'unauthorized'
                              : `request_failed_${llmResult.status}`;
                } else {
                    rulesFallbackReason = 'llm_json_unmapped';
                }

                const parsedRules = parseIntent(text);
                intent = enrichIntentWithContext(parsedRules, wsCtx ?? undefined) ?? parsedRules;
                source = 'rules';
            }

            setLastIntent(intent);

            if (intent.type === 'UNKNOWN') {
                console.warn('[Voice] Intent not recognized', { transcript: text, source, rulesFallbackReason });
                let hint = '';
                if (rulesFallbackReason === 'openai_not_configured') {
                    hint =
                        ' Voice interpretation is unavailable. Open Ask Nucleas to continue.';
                } else if (rulesFallbackReason === 'llm_json_unmapped') {
                    hint = ' Try phrasing like: add task review docs to project Acme.';
                }
                setError(`I didn't understand: "${text}".${hint}`);
                setState('idle');
                clearMessages();
                return;
            }

            intentCtx.presentConfirmation({
                sourceText: text,
                intent,
                parseSource: source,
                origin: 'voice',
                contextSnapshot: wsCtx,
            });
            setPendingActionDescription(summarizeIntent(intent));
            setState('confirming');
            speakClientTts('Please confirm the action in the dialog.');
        },
        [getWorkspaceContext, intentCtx, summarizeIntent, clearMessages, runCommand]
    );

    const flushAndProcess = useCallback(() => {
        if (endOfUtteranceTimerRef.current) {
            clearTimeout(endOfUtteranceTimerRef.current);
            endOfUtteranceTimerRef.current = null;
        }
        if (lastInterimRef.current.trim()) {
            accumulatedTranscriptRef.current = (accumulatedTranscriptRef.current + ' ' + lastInterimRef.current).trim();
            lastInterimRef.current = '';
        }
        const text = accumulatedTranscriptRef.current.trim();
        accumulatedTranscriptRef.current = '';
        lastFinalSegmentRef.current = '';
        if (recognitionRef.current) {
            try {
                recognitionRef.current.onend = null;
                recognitionRef.current.onresult = null;
                recognitionRef.current.onerror = null;
                recognitionRef.current.onstart = null;
                recognitionRef.current.stop();
            } catch {}
            recognitionRef.current = null;
        }
        setTranscript('');
        if (text) {
            void processTranscript(dedupeTrailingTranscript(text));
        } else {
            setState('idle');
        }
    }, [processTranscript, dedupeTrailingTranscript]);

    const startListening = useCallback(() => {
        if (!enabled) {
            setError('Voice is unavailable. Sign in and check that voice is enabled for Nucleas.');
            return;
        }
        if (stateRef.current !== 'idle') return;
        commandContext.current = getWorkspaceContext?.() ?? null;
        stateRef.current = 'listening';
        if (wakeRecognitionRef.current) {
            try {
                wakeRecognitionRef.current.onend = null;
                wakeRecognitionRef.current.stop();
            } catch {}
            wakeRecognitionRef.current = null;
            setIsWakeArmed(false);
        }
        setError(null);
        setResultMessage(null);
        intentCtx.cancel();
        resetVoiceChrome();
        setTranscript('');
        accumulatedTranscriptRef.current = '';
        lastFinalSegmentRef.current = '';
        lastInterimRef.current = '';
        if (endOfUtteranceTimerRef.current) {
            clearTimeout(endOfUtteranceTimerRef.current);
            endOfUtteranceTimerRef.current = null;
        }

        if (usesServerSpeech()) {
            const config = getVoiceConfig();
            setState('listening');
            const capture = startSpeechCapture({
                endpoint: config.serverSttEndpoint,
                silenceMs: config.endOfUtteranceMs,
                maxMs: config.maxRecordingDuration * 1000,
                onTranscribing: () => setState('processing'),
            });
            speechCaptureRef.current = capture;
            capture.done.then(
                (text) => {
                    if (speechCaptureRef.current !== capture) return;
                    speechCaptureRef.current = null;
                    accumulatedTranscriptRef.current = text;
                    flushAndProcess();
                },
                (failure: unknown) => {
                    if (speechCaptureRef.current !== capture) return;
                    speechCaptureRef.current = null;
                    setError(failure instanceof Error ? failure.message : 'Voice failed. Try again.');
                    setState('idle');
                    clearMessages();
                }
            );
            return;
        }

        if (isWebSpeechAvailable()) {
            const SpeechRecognition = getSpeechRecognitionConstructor();
            if (!SpeechRecognition) {
                stateRef.current = 'idle'; setState('idle');
                setError('Voice is unavailable in this browser. You can type the same request in Ask Nucleas.');
                clearMessages();
                return;
            }
            const recognition = new SpeechRecognition();
            recognition.continuous = true;
            recognition.interimResults = true;
            recognition.lang = 'en-US';
            const endOfUtteranceMs = getVoiceConfig().endOfUtteranceMs ?? 1400;

            recognition.onstart = () => {
                setState('listening');
            };

            recognition.onresult = (event: SpeechRecognitionEvent) => {
                let interimTranscript = '';
                let hadNewContent = false;

                for (let i = event.resultIndex; i < event.results.length; i++) {
                    const result = event.results[i];
                    const text = result[0].transcript;
                    if (result.isFinal) {
                        const trimmed = text.trim();
                        if (trimmed && trimmed === lastFinalSegmentRef.current) {
                            continue;
                        }
                        hadNewContent = true;
                        lastFinalSegmentRef.current = trimmed;
                        accumulatedTranscriptRef.current =
                            (accumulatedTranscriptRef.current + ' ' + text).trim();
                        setTranscript(accumulatedTranscriptRef.current);
                    } else {
                        interimTranscript += text;
                    }
                }

                lastInterimRef.current = interimTranscript;
                if (interimTranscript) {
                    hadNewContent = true;
                    setTranscript(
                        (accumulatedTranscriptRef.current + ' ' + interimTranscript).trim()
                    );
                }

                if (hadNewContent) {
                    if (endOfUtteranceTimerRef.current) clearTimeout(endOfUtteranceTimerRef.current);
                    endOfUtteranceTimerRef.current = setTimeout(flushAndProcess, endOfUtteranceMs);
                }
            };

            recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
                if (endOfUtteranceTimerRef.current) {
                    clearTimeout(endOfUtteranceTimerRef.current);
                    endOfUtteranceTimerRef.current = null;
                }
                accumulatedTranscriptRef.current = '';
                lastInterimRef.current = '';
                recognition.onend = null;
                recognition.onresult = null;
                recognitionRef.current = null;
                try { recognition.stop(); } catch { /* Already stopped. */ }
                setError(`Voice error: ${event.error}`);
                setState('idle');
                clearMessages();
            };

            recognition.onend = () => {
                if (endOfUtteranceTimerRef.current) {
                    clearTimeout(endOfUtteranceTimerRef.current);
                    endOfUtteranceTimerRef.current = null;
                }
                const hasTranscript = accumulatedTranscriptRef.current.trim() || lastInterimRef.current.trim();
                if (hasTranscript) {
                    flushAndProcess();
                } else if (stateRef.current === 'listening') {
                    setState('idle');
                }
            };

            recognitionRef.current = recognition;
            try { recognition.start(); }
            catch { recognitionRef.current = null; stateRef.current = 'idle'; setState('idle'); setError('Could not start the microphone. Check browser access and try again.'); clearMessages(); }
        } else {
            stateRef.current = 'idle'; setState('idle');
            setError('Voice is unavailable in this browser. You can type the same request in Ask Nucleas.');
            clearMessages();
        }
    }, [enabled, getWorkspaceContext, flushAndProcess, clearMessages, intentCtx, resetVoiceChrome]);

    useEffect(() => {
        startListeningRef.current = startListening;
    }, [startListening]);

    const stopListening = useCallback(() => {
        // Recorded speech has not been read yet, so stopping means "that is all I said", not "throw it away".
        if (speechCaptureRef.current) {
            speechCaptureRef.current.finish();
            return;
        }
        if (endOfUtteranceTimerRef.current) {
            clearTimeout(endOfUtteranceTimerRef.current);
            endOfUtteranceTimerRef.current = null;
        }
        flushAndProcess();
    }, [flushAndProcess]);

    const cancelListening = useCallback(() => {
        requestEpoch.current++;
        confirmResolver.current?.(false); confirmResolver.current = null;
        setPendingActionDescription(null); setProgressMessage(null);
        const capture = speechCaptureRef.current; speechCaptureRef.current = null; capture?.cancel();
        if (endOfUtteranceTimerRef.current) clearTimeout(endOfUtteranceTimerRef.current);
        endOfUtteranceTimerRef.current = null;
        if (recognitionRef.current) {
            recognitionRef.current.onend = null;
            recognitionRef.current.onresult = null;
            recognitionRef.current.onerror = null;
            recognitionRef.current.onstart = null;
            try { recognitionRef.current.stop(); } catch { /* Already stopped. */ }
            recognitionRef.current = null;
        }
        accumulatedTranscriptRef.current = ''; lastInterimRef.current = '';
        stateRef.current = 'idle'; setState('idle'); setTranscript('');
    }, []);

    useEffect(() => {
        const hide = () => { if (document.hidden && ['listening', 'processing'].includes(stateRef.current)) cancelListening(); };
        document.addEventListener('visibilitychange', hide);
        return () => document.removeEventListener('visibilitychange', hide);
    }, [cancelListening]);

    useEffect(() => {
        if (
            !enabled ||
            !wakeWordEnabled ||
            !allowWakeWord ||
            state !== 'idle' ||
            !pageActivity.isActive ||
            usesServerSpeech()
        ) {
            if (wakeRecognitionRef.current) {
                try {
                    wakeRecognitionRef.current.onend = null;
                    wakeRecognitionRef.current.stop();
                } catch {
                    // ignore
                }
                wakeRecognitionRef.current = null;
            }
            const timer = window.setTimeout(() => setIsWakeArmed(false), 0);
            return () => window.clearTimeout(timer);
        }

        const SpeechRecognition = getSpeechRecognitionConstructor();
        if (!SpeechRecognition) return;

        let cancelled = false;
        let restartTimer: ReturnType<typeof setTimeout> | null = null;

        const stopWake = () => {
            if (wakeRecognitionRef.current) {
                try {
                    wakeRecognitionRef.current.onend = null;
                    wakeRecognitionRef.current.stop();
                } catch {
                    // ignore
                }
                wakeRecognitionRef.current = null;
            }
            setIsWakeArmed(false);
        };

        const startWakeBurst = () => {
            if (cancelled || stateRef.current !== 'idle') return;

            const wake = new SpeechRecognition();
            // Short non-continuous bursts are far cheaper than continuous all-day listening.
            wake.continuous = false;
            wake.interimResults = true;
            wake.lang = 'en-US';

            const wakeWord = (getVoiceConfig().wakeWord || 'nucleas').toLowerCase();
            const cooldownMs = getVoiceConfig().wakeWordCooldownMs ?? 7000;
            const aliases = getVoiceConfig().wakeWordAliases ?? [wakeWord];
            const minScore = getVoiceConfig().wakeMinMatchScore ?? 0.72;

            wake.onstart = () => {
                if (!cancelled) setIsWakeArmed(true);
            };

            wake.onresult = (event: SpeechRecognitionEvent) => {
                let combined = '';
                for (let i = event.resultIndex; i < event.results.length; i++) {
                    combined += ` ${event.results[i][0].transcript || ''}`;
                }
                const match = detectWakeWord(combined, aliases, minScore);
                if (!match.matched) {
                    return;
                }
                const now = Date.now();
                if (now < wakeCooldownUntilRef.current) return;
                wakeCooldownUntilRef.current = now + cooldownMs;
                setWakeDetections((v) => v + 1);
                setWakeLastAlias(match.matchedAlias);
                setWakeLastScore(match.score);
                try {
                    wake.onend = null;
                    wake.stop();
                } catch {
                    // ignore
                }
                wakeRecognitionRef.current = null;
                setIsWakeArmed(false);
                setWakeActivations((v) => v + 1);
                startListeningRef.current();
            };

            wake.onerror = (event: SpeechRecognitionErrorEvent) => {
                if (event?.error && event.error !== 'no-speech' && event.error !== 'aborted') {
                    console.warn('[Voice] Wake-word detector error', event.error);
                }
            };

            wake.onend = () => {
                setIsWakeArmed(false);
                wakeRecognitionRef.current = null;
                if (cancelled || stateRef.current !== 'idle') return;
                // Brief pause between bursts to keep CPU light.
                restartTimer = setTimeout(startWakeBurst, 1200);
            };

            wakeRecognitionRef.current = wake;
            try {
                wake.start();
            } catch {
                // Browser may reject overlapping starts.
            }
        };

        startWakeBurst();

        return () => {
            cancelled = true;
            if (restartTimer) clearTimeout(restartTimer);
            stopWake();
        };
    }, [enabled, wakeWordEnabled, allowWakeWord, state, pageActivity.isActive]);

    // Tear down recognition sessions on unmount so long-lived tabs don't leak mic/CPU.
    useEffect(() => {
        const epoch = requestEpoch;
        return () => {
            epoch.current++;
            const capture = speechCaptureRef.current; speechCaptureRef.current = null; capture?.cancel();
            if (messageTimer.current) clearTimeout(messageTimer.current);
            if (endOfUtteranceTimerRef.current) {
                clearTimeout(endOfUtteranceTimerRef.current);
                endOfUtteranceTimerRef.current = null;
            }
            if (recognitionRef.current) {
                try {
                    recognitionRef.current.onend = null;
                    recognitionRef.current.onresult = null;
                    recognitionRef.current.onerror = null;
                    recognitionRef.current.stop();
                } catch {
                    // ignore
                }
                recognitionRef.current = null;
            }
            if (wakeRecognitionRef.current) {
                try {
                    wakeRecognitionRef.current.onend = null;
                    wakeRecognitionRef.current.stop();
                } catch {
                    // ignore
                }
                wakeRecognitionRef.current = null;
            }
        };
    }, []);

    const confirmAction = useCallback(async () => {
        if (confirmResolver.current) {
            const resolve = confirmResolver.current;
            confirmResolver.current = null;
            setPendingActionDescription(null);
            stateRef.current = 'processing';
            setState('processing');
            resolve(true);
            return;
        }
        const r = await intentCtx.confirm();
        resetVoiceChrome();
        if (r) {
            if (r.success) {
                setResultMessage(r.message);
                speakClientTts(r.message);
            } else {
                console.warn('[Voice] Intent execution failed', r.message);
                setError(r.message);
            }
            clearMessages();
        }
    }, [intentCtx, resetVoiceChrome, clearMessages]);

    const cancelAction = useCallback(() => {
        if (wakeWordEnabled && state === 'confirming') {
            setWakeUserCancels((v) => v + 1);
        }
        if (confirmResolver.current) {
            // The running command hears "no" and reports that nothing changed.
            const resolve = confirmResolver.current;
            confirmResolver.current = null;
            setPendingActionDescription(null);
            stateRef.current = 'processing';
            setState('processing');
            resolve(false);
            return;
        }
        intentCtx.cancel();
        resetVoiceChrome();
        setResultMessage('Action cancelled.');
        clearMessages();
    }, [intentCtx, resetVoiceChrome, clearMessages, wakeWordEnabled, state]);

    const resetAfterExternalIntentCancel = useCallback(() => {
        resetVoiceChrome();
    }, [resetVoiceChrome]);

    const value = useMemo<VoiceContextValue>(
        () => ({
            state,
            transcript,
            lastIntent,
            error,
            resultMessage,
            startListening,
            stopListening,
            cancelListening,
            confirmAction,
            cancelAction,
            resetAfterExternalIntentCancel,
            wakeWordEnabled,
            isWakeArmed,
            wakeDetections,
            wakeActivations,
            wakeUserCancels,
            wakeLastAlias,
            wakeLastScore,
            toggleWakeWord,
            wakeWordSupported,
            enabled,
            pendingActionDescription,
            progressMessage,
        }),
        [
            state,
            transcript,
            lastIntent,
            error,
            resultMessage,
            startListening,
            stopListening,
            cancelListening,
            confirmAction,
            cancelAction,
            resetAfterExternalIntentCancel,
            wakeWordEnabled,
            isWakeArmed,
            wakeDetections,
            wakeActivations,
            wakeUserCancels,
            wakeLastAlias,
            wakeLastScore,
            toggleWakeWord,
            wakeWordSupported,
            enabled,
            pendingActionDescription,
            progressMessage,
        ]
    );

    return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>;
}
