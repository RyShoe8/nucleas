'use client';
import RuntimeErrorNotice from './errors/RuntimeErrorNotice';
import { controlWindows } from '@/lib/os/controlWindows';
import './shell/MobileWorkspace.css';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import VoiceProvider from '@/components/voice/VoiceProvider';
import VoiceOverlay from '@/components/voice/VoiceOverlay';
import { IntentConfirmationProvider } from '@/components/intent/IntentConfirmationContext';
import CommandPalette from '@/components/workspace/CommandPalette';
import CommandRegistry from '@/lib/commands/CommandRegistry';
import ModuleRegistry from '@/lib/os/moduleRegistry';
import { NAVIGATION_CATALOG } from '@/lib/os/navigationCatalog';
import { workspaceTarget } from '@/lib/os/workspaceRoutes';
import type { ParsedIntent } from '@/lib/voice/IntentParser';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { buildOsVoiceContext } from './voice/buildOsVoiceContext';
import { registerOsModules } from './modules/registerModules';
import { registerOsCommands } from './commands/registerOsCommands';
import WindowManagerProvider from './state/WindowManagerProvider';
import OsShell from './shell/OsShell';
import { OsInstallProvider } from './shell/OsInstallProvider';
import { OsCommandPaletteProvider } from './shell/OsCommandPaletteContext';
import { warmPopoutScreenCache } from '@/lib/os/popoutPlacement';
import { registerOsServiceWorker } from '@/lib/os/pwaServiceWorker';
import { VoiceWorkspaceContext } from './voice/VoiceWorkspace';
import { executeOsVoiceIntent, type OsVoiceScope } from '@/lib/voice/osVoiceIntent';
import { askNucleas, setAssistantFocus } from '@/lib/os/assistantFocus';
import { saveRequest,teamRequest } from '@/lib/work/delegation';
import { enabled,measure,runSurfaceAction } from '@/lib/voice/desktopActions';
import { runVoiceCommand, type VoiceCommandUi } from './voice/runVoiceCommand';

// Register modules once at module load so the registry is ready before any
// render. `registerOsModules` itself is idempotent.
registerOsModules();

interface OsRootProps {
    children?: ReactNode;
}

export default function OsRoot({ children }: OsRootProps) {
    const auth = useOsAuth();

    useEffect(() => {
        void registerOsServiceWorker();
        warmPopoutScreenCache().catch(() => {});
    }, []);

    return (
        <WindowManagerProvider userId={auth.userId}>
            <OsInstallProvider>
                <OsIntentLayer voiceControls={false}>
                    <OsShell>{children}</OsShell>
                </OsIntentLayer>
            </OsInstallProvider>
        </WindowManagerProvider>
    );
}

/**
 * Inner layer that wires intent confirmation + voice. Must live inside
 * WindowManagerProvider so it can read window state for voice context.
 */
/** backgroundVoice: this is the desktop bar's hidden voice page. Nothing it shows is seen, so results open other windows. */
export function OsIntentLayer({ children, voiceControls = true, moduleContext, backgroundVoice = false }: { children: ReactNode; voiceControls?: boolean; moduleContext?: OsVoiceScope; backgroundVoice?: boolean }) {
    const auth = useOsAuth();
    const wm = useWindowManager();
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [paletteNlError, setPaletteNlError] = useState<string | null>(null);

    // Keep the latest window-manager handle on a ref so stable callbacks
    // (voice, command palette, registered commands) can read fresh state
    // without re-binding their identity every render.
    const wmRef = useRef(wm);
    const moduleRef = useRef(moduleContext);
    useEffect(() => { moduleRef.current = moduleContext; }, [moduleContext]);
    const scopes = useRef(new Map<symbol, { scope: OsVoiceScope; priority: number }>());
    const registerScope = useCallback((scope: OsVoiceScope, priority: number) => {
        const id = Symbol(); scopes.current.set(id, { scope, priority });
        return () => { scopes.current.delete(id); };
    }, []);
    useEffect(() => {
        wmRef.current = wm;
    }, [wm]);

    const getOsVoiceContext = useCallback(() => {
        const current = wmRef.current;
        const scoped = [...scopes.current.values()].sort((a, b) => a.priority - b.priority).reduce<OsVoiceScope>((result, value) => ({ ...result, ...value.scope }), {});
        return buildOsVoiceContext({
            openModuleIds: current.windows.map((w) => w.moduleId),
            focusedModuleId: current.activeWindow?.moduleId ?? null,
            focusedWindowId: current.activeWindowId,
        }, { ...moduleRef.current, ...current.activeWindow?.payload, moduleId: moduleRef.current?.moduleId ?? current.activeWindow?.moduleId, ...scoped });
    }, []);

    const handleOsIntent = useCallback(async (intent: ParsedIntent) => {
        const current = wmRef.current;

        if (intent.type === 'OS_NAVIGATE' || intent.type === 'ASK_NUCLEAS') {
            try {
                return await executeOsVoiceIntent(intent, {
                    companies: async () => { const response = await fetch('/api/os/companies'); if (!response.ok) throw Error('Could not read your companies. Try again.'); return (await response.json()).companies; },
                    open: (moduleId, payload) => {
                        const mod = ModuleRegistry.get(workspaceTarget(moduleId, { payload }).moduleId);
                        if (!mod || (mod.permissions === 'admin' && !auth.isAdmin && auth.role !== 'Administrator') || (mod.permissions === 'manager' && !auth.isManagerOrAdmin)) throw Error('Your account cannot open that workspace.');
                        if (moduleId === 'assistant') setAssistantFocus(payload?.companyId ? { companyId: payload.companyId, companyName: payload.companyName } : null);
                        current.open(moduleId, { payload });
                    },
                    ask: (text, company) => {
                        const focus = company ? { companyId: company.id, companyName: company.name } : null;
                        setAssistantFocus(focus);
                        if (window.nucleasDesktop && (backgroundVoice || getOsVoiceContext().os?.moduleId !== 'assistant')) {
                            current.open('assistant', { payload: { ask: text, askId: crypto.randomUUID(), ...(focus ?? {}) } });
                        } else {
                            askNucleas(text, focus);
                            if (!window.nucleasDesktop) current.open('assistant');
                        }
                    },
                });
            } catch (error) { return { success: false, message: error instanceof Error ? error.message : 'Could not open this workspace.' }; }
        }

        if (intent.type === 'RUN_COMMAND') {
            const id = intent.slots.commandId;
            if (id && CommandRegistry.execute(id)) {
                return { success: true, message: `Ran command ${id}` };
            }
            return { success: false, message: 'Command not found' };
        }

        if (intent.type === 'NAVIGATE') {
            const target = (intent.slots.target || intent.slots.destination || intent.slots.place || '').toLowerCase();
            if (!target) {
                return { success: false, message: 'No navigation target' };
            }
            const mod = ModuleRegistry.list().find((m) =>
                target.includes(m.id.toLowerCase()) ||
                target.includes(m.title.toLowerCase())
            );
            if (mod) {
                current.open(mod.id);
                return { success: true, message: `Opened ${mod.title}` };
            }
            return { success: false, message: `No module matches "${target}"` };
        }

        return {
            success: false,
            message: 'Ask Nucleas to help with this request; work and changes use the usual review process.',
        };
    }, [auth.isAdmin, auth.role, auth.isManagerOrAdmin, getOsVoiceContext, backgroundVoice]);

    const quickOpen=useCallback((raw:string)=>{
        const text=raw.trim().replace(/[.!?]+$/,'');
        if(enabled('commands') && /^(?:open |show |check |diagnose )?(?:(?:my|system|nucleas) )?(?:health|diagnostics|system health|setup health)$/i.test(text) && (auth.isAdmin||auth.role==='Administrator')){
            wmRef.current.open('settings',{payload:{section:'health'}});
            return 'Opened system health.';
        }
        if(auth.isManagerOrAdmin && enabled('team') && teamRequest(text)){
            const scope=getOsVoiceContext().os;
            const requestToken=auth.userId&&saveRequest(auth.userId,text);
            if(!requestToken)return;
            wmRef.current.open('work',{payload:{create:'1',requestToken,navigationKey:crypto.randomUUID(),...(scope?.companyId?{companyId:scope.companyId,companyName:scope.companyName||''}:{})}});
            return 'Review the assignment before starting.';
        }
    },[auth.userId,auth.isAdmin,auth.role,auth.isManagerOrAdmin,getOsVoiceContext]);
    useEffect(()=>{
        function direct(e:Event){if(quickOpen((e as CustomEvent<string>).detail))e.preventDefault();}
        window.addEventListener('nucleas:direct-command',direct);
        return ()=>window.removeEventListener('nucleas:direct-command',direct);
    },[quickOpen]);
    // Spoken commands: read the focused window, let the AI engine pick each step, run it (confirming risky ones).
    const runCommand = useCallback(async (text: string, ui: VoiceCommandUi) => {
        const started=performance.now();
        const opened=quickOpen(text);
        const local=opened?{success:true,message:opened}:await runSurfaceAction(text,getOsVoiceContext().os??{},()=>ui.cancelled());
        if(local){measure('command',started,local.success);return local;}
        let model=false;
        const allowed = (id: string) => {
            const mod = ModuleRegistry.get(workspaceTarget(id).moduleId);
            return Boolean(mod) && !(mod!.permissions === 'admin' && !auth.isAdmin && auth.role !== 'Administrator') && !(mod!.permissions === 'manager' && !auth.isManagerOrAdmin);
        };
        const response=await runVoiceCommand(text, ui, {
            fetch:(...args)=>{model=true;return fetch(...args);},
            controlWindows: text => controlWindows(text, wmRef.current),
            scope: () => getOsVoiceContext().os ?? {},
            // Places people ask for by name (AI spend, articles, code changes) count, wherever their window is now.
            apps: () => NAVIGATION_CATALOG.filter(d => allowed(d.id)).map(d => ({ id: d.id, title: d.title })),
            appTitle: (id) => (id && ModuleRegistry.get(id)?.title) || 'Office',
            openApps: () => wmRef.current.windows.filter(w => w.id !== wmRef.current.activeWindowId).map(w => ModuleRegistry.get(w.moduleId)?.title ?? w.moduleId),
            execute: handleOsIntent,
            opensElsewhere: typeof window !== 'undefined' && Boolean(window.nucleasDesktop),
            mode: () => backgroundVoice ? 'background' : getOsVoiceContext().os?.moduleId === 'assistant' ? 'ask' : 'window',
        });
        measure(model?'assistant':'command',started,response.success);
        return response;
    }, [quickOpen, auth.isAdmin, auth.role, auth.isManagerOrAdmin, getOsVoiceContext, handleOsIntent, backgroundVoice]);

    const onPaletteExecuted = useCallback(
        (r: { success: boolean; message: string }) => {
            setPaletteNlError(r.success ? null : r.message);
        },
        []
    );

    const openPalette = useCallback(() => {
        setPaletteOpen(true);
        setPaletteNlError(null);
    }, []);

    const togglePalette = useCallback(() => {
        setPaletteOpen((open) => {
            if (!open) setPaletteNlError(null);
            return !open;
        });
    }, []);

    useEffect(() => {
        if (!auth.isAdmin) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                togglePalette();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [auth.isAdmin, togglePalette]);

    useEffect(() => {
        const cleanup = registerOsCommands({
            openModule: (id, options) => wmRef.current.open(id, options),
            focusNextWindow: () => {
                const list = wmRef.current.windows.filter((w) => !w.minimized);
                if (list.length === 0) return;
                const activeIdx = list.findIndex((w) => w.id === wmRef.current.activeWindowId);
                const next = list[(activeIdx + 1) % list.length];
                wmRef.current.focus(next.id);
            },
            closeAll: () => {
                wmRef.current.windows.forEach((w) => wmRef.current.close(w.id));
            },
            resetLayout: () => wmRef.current.resetLayout(),
            openPalette,
        });
        return cleanup;
    }, [openPalette]);

    // Recompute the palette's context payload whenever the underlying window
    // state changes. Reads `wm` directly (not the ref) so React tracks the dep.
    const voiceContextSnapshot = useMemo(
        () =>
            buildOsVoiceContext({
                openModuleIds: wm.windows.map((w) => w.moduleId),
                focusedModuleId: wm.activeWindow?.moduleId ?? null,
                focusedWindowId: wm.activeWindowId,
            }),
        [wm.windows, wm.activeWindow, wm.activeWindowId]
    );

    return (
        <IntentConfirmationProvider executeIntent={handleOsIntent} onExecuted={onPaletteExecuted}>
            <VoiceProvider
                isPlatformAdmin={auth.isAdmin}
                canUseVoice={Boolean(auth.userId)}
                getWorkspaceContext={getOsVoiceContext}
                allowWakeWord={!moduleContext || moduleContext.moduleId === 'assistant'}
                runCommand={runCommand}
            >
                <OsCommandPaletteProvider
                    openCommandPalette={openPalette}
                    toggleCommandPalette={togglePalette}
                >
                    <VoiceWorkspaceContext.Provider value={registerScope}>{children}{!backgroundVoice && <RuntimeErrorNotice scope={{moduleId:moduleContext?.moduleId ?? wm.activeWindow?.moduleId}}/>}</VoiceWorkspaceContext.Provider>
                </OsCommandPaletteProvider>
                {auth.isAdmin ? (
                <CommandPalette
                    isOpen={paletteOpen}
                    onClose={() => setPaletteOpen(false)}
                    workspaceIntentContext={voiceContextSnapshot}
                    getWorkspaceIntentContext={getOsVoiceContext}
                    nlError={paletteNlError}
                />
                ) : null}
                <VoiceOverlay controls={voiceControls} />
            </VoiceProvider>
        </IntentConfirmationProvider>
    );
}
