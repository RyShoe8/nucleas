'use client';
import { useLiveChanges } from '@/hooks/os/useLiveChanges';
import AppErrorBoundary from '../errors/AppErrorBoundary';
import {ErrorScopeProvider} from '../errors/ErrorMessage';
import { Activity, useEffect, useSyncExternalStore } from 'react';
import { useActiveCapture } from '@/lib/os/activeCapture';
import { usePageVisible } from '@/hooks/os/usePageVisible';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShellRail, type Go } from '@/components/os/shell/ShellNav';
import { navKeyFor, spaceForTool } from '@/lib/os/shellNav';
import ToolBanner from '@/components/os/modules/teams/ToolBanner';
import { usePersonalAttention } from '@/hooks/os/usePersonalAttention';
import { useActivity } from '@/components/os/modules/jobs/ActivityList';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { useOfficeFocus } from '@/hooks/os/useOfficeFocus';
import { registerOsModules } from '@/components/os/modules/registerModules';
import ModuleRegistry from '@/lib/os/moduleRegistry';
import WindowManagerProvider from '@/components/os/state/WindowManagerProvider';
import { openPagesInOwnWindow, shareWindowEvents } from '@/lib/os/desktopWindows';
import { OsIntentLayer } from '@/components/os/OsRoot';
import { useVoice } from '@/components/voice/VoiceProvider';
import styles from './DesktopModule.module.css';
import JumpTo from '@/components/os/shell/JumpTo';
import SurfaceIcon from '@/components/os/shell/SurfaceIcon';
import { TITLE_SLOT_ID } from '@/lib/os/titleSlot';

/** The launcher starts listening in Ask; company windows also support deliberate, scoped push-to-talk. */
function VoiceFromMainWindow() {
    const voice = useVoice();
    const start = voice.startListening;
    useEffect(() => {
        let disposed = false;
        const receive = () => { void window.nucleasDesktop?.pendingVoice?.().then(pending => { if (pending && !disposed) void start(); }).catch(() => {}); };
        const unsubscribe = window.nucleasDesktop?.onVoiceStart?.(receive);
        receive();
        return () => { disposed = true; unsubscribe?.(); };
    }, [start]);
    return null;
}
registerOsModules();

/** Windows that are part of the main app get the same left rail as the web: Office, Needs you, the team spaces,
 *  Companies, Comms, Settings. Ask, capture tools and studios stay plain windows. */
const RAIL_MODULES = new Set(['office', 'work', 'companies', 'company', 'comms', 'settings', 'team', 'attention', 'team-space', 'desk']);
/** A team's tools (Content, Video, Building…) keep their own window but share the same rail, top bar and team strip. */
const inMainApp = (moduleId: string, payload?: Record<string, string>) => RAIL_MODULES.has(moduleId) || Boolean(spaceForTool(moduleId, payload));

/** In the desktop app the rail moves this window between places, the way the web shell does, instead of opening more windows. */
function useDesktopGo(): Go {
    const router = useRouter();
    const place = (module: string, data?: Record<string, string>) => router.replace(`/os/desktop?module=${encodeURIComponent(module)}&payload=${encodeURIComponent(JSON.stringify(data ?? {}))}`);
    // Main-app places move this window; tools (Ask, studios, capture) keep opening their own window.
    const open = (module: string, data?: Record<string, string>) => RAIL_MODULES.has(module) || !window.nucleasDesktop?.openModule ? place(module, data) : void window.nucleasDesktop.openModule(module, data);
    return { home: () => place('office'), open, ask: () => open('assistant') };
}

function DesktopRail({ moduleId, payload, admin, visible }: { moduleId: string; payload?: Record<string, string>; admin: boolean; visible: boolean }) {
    const go = useDesktopGo();
    const count = usePersonalAttention().length;
    const activity = useActivity(0, visible);
    const working = (activity?.items ?? []).filter(i => i.group === 'working');
    return <ShellRail current={navKeyFor(moduleId === 'office', { moduleId, payload })} go={go} admin={admin} count={count} working={working} />;
}

function DesktopToolBanner({ moduleId, payload }: { moduleId: string; payload?: Record<string, string> }) {
    return <ToolBanner moduleId={moduleId} payload={payload} go={useDesktopGo()} />;
}

/** The web's top bar in main desktop windows: Jump to (Ctrl K), Ask and the Needs you bell. */
function DesktopTopActions({ admin, manager }: { admin: boolean; manager: boolean }) {
    const go = useDesktopGo();
    const count = usePersonalAttention().length;
    return <div className={styles.actions}>
        <JumpTo open={go.open} home={go.home} admin={admin} manager={manager} />
        <button type="button" className={styles.ask} onClick={go.ask}><SurfaceIcon name="ask" width={16} height={16} /><span>Ask</span></button>
        <button type="button" className={styles.bell} onClick={() => go.open('work', { view: 'review' })} aria-label={count ? `Needs you: ${count} waiting` : 'Needs you'} title="Needs you"><SurfaceIcon name="needs" width={18} height={18} />{count > 0 && <b>{count > 99 ? '99+' : count}</b>}</button>
    </div>;
}

export default function DesktopModule() {
    useLiveChanges();
    const visible=usePageVisible();
    const capturing = useActiveCapture();
    const params = useSearchParams();
    // Present only inside the desktop app; false while rendering on the server so the first paint matches.
    const hasLauncher = useSyncExternalStore(() => () => {}, () => Boolean(window.nucleasDesktop?.showLauncher), () => false);
    const auth = useOsAuth();
    const moduleId = params.get('module') ?? 'assistant';
    const definition = ModuleRegistry.get(moduleId);
    let payload: Record<string, string> | undefined;
    try {
        const parsed: unknown = JSON.parse(params.get('payload') ?? '{}');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.values(parsed).every(value => typeof value === 'string')) payload = parsed as Record<string, string>;
    } catch { /* Invalid context must not execute code or break the shell. */ }
    const title = definition?.windowTitle?.(payload) || definition?.title || 'Nucleas';
    useEffect(() => { document.title = title; }, [title]);
    // Only the window you are using moves your office character; the bar's hidden voice page never does.
    useOfficeFocus(moduleId === 'office', { moduleId, payload }, Boolean(auth.userId) && !(moduleId === 'assistant' && payload?.voice === 'background'), true);
    useEffect(() => shareWindowEvents(), []);
    useEffect(() => openPagesInOwnWindow(), []);
    const admin = auth.isAdmin || auth.role === 'Administrator';
    const denied = definition && ((definition.permissions === 'admin' && !admin) || (definition.permissions === 'manager' && !admin && !auth.isManagerOrAdmin));
    const content = auth.loading ? <p role="status">Opening {title}…</p>
        : !auth.userId ? <><p>Sign in to open your Nucleas apps.</p><a className="ui-button" href="/login">Sign in</a></>
        : !definition ? <p>This app is unavailable. Update Nucleas and try again.</p>
        : denied ? <p>Your account does not have access to this app.</p> : null;
    // Confirmations and Ctrl+K remain available in every window. Ask owns inline microphone and wake controls;
    // the main desktop window can also start listening there through the existing voice bridge.
    // Ask owns inline microphone/wake controls. Never float them over its composer.
    const talksHere = !hasLauncher && moduleId !== 'assistant';
    // The bar's hidden voice page is never on screen, but it must keep listening and running commands.
    const backgroundVoice = moduleId === 'assistant' && payload?.voice === 'background';
    return <Activity mode={visible || capturing || backgroundVoice ?'visible':'hidden'}><WindowManagerProvider userId={auth.userId}><OsIntentLayer voiceControls={talksHere} backgroundVoice={backgroundVoice} moduleContext={{ moduleId, companyId: payload?.companyId, companyName: payload?.companyName, section: payload?.section }}>
        {hasLauncher && auth.userId && !auth.loading && moduleId === 'assistant' ? <VoiceFromMainWindow /> : null}
        <div className={styles.window}>
            <header className={styles.header}>
                {hasLauncher ? <button type="button" className={styles.launcher} title="Open the main Nucleas window" onClick={() => void window.nucleasDesktop?.showLauncher?.()} aria-label="Open the main Nucleas window">
                    <span className={styles.mark} aria-hidden>n</span> Nucleas apps
                </button> : <span className={styles.mark} aria-hidden>n</span>}
                {/* An app can put its own control here (the Company window puts its company picker); the plain title then hides. */}
                <span className={styles.titleBar}><span className={styles.title}>{title}</span><span id={TITLE_SLOT_ID} data-window-id={`desktop-${moduleId}`} className={styles.titleSlot} /></span>
                {auth.userId && !auth.loading && inMainApp(moduleId, payload) ? <DesktopTopActions admin={admin} manager={auth.isManagerOrAdmin} /> : null}
            </header>
            <div className={styles.frame}>
            {auth.userId && !auth.loading && inMainApp(moduleId, payload) ? <DesktopRail moduleId={moduleId} payload={payload} admin={admin} visible={visible} /> : null}
            <div className={styles.column}>
            {auth.userId && !auth.loading ? <DesktopToolBanner moduleId={moduleId} payload={payload} /> : null}
            <main className={`${styles.body} ${moduleId === 'settings' ? styles.settingsBody : ''} nucleas-app-content nucleas-module-viewport ${moduleId === 'office' ? '' : 'nucleas-workflow'}`} aria-label={title}>
                {content ? <div className={styles.message}>{content}</div> : <ErrorScopeProvider value={{moduleId,title}}><AppErrorBoundary key={JSON.stringify([moduleId, payload])}>{definition!.render({ windowId: `desktop-${moduleId}`, moduleId, payload })}</AppErrorBoundary></ErrorScopeProvider>}
            </main>
            </div>
            </div>
        </div>
    </OsIntentLayer></WindowManagerProvider></Activity>;
}
