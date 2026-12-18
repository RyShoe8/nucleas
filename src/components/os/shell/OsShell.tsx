'use client';
import { useLiveChanges } from '@/hooks/os/useLiveChanges';
import AppErrorBoundary from '../errors/AppErrorBoundary';
import ErrorMessage, {ErrorScopeProvider} from '../errors/ErrorMessage';

import { Activity, useState, type ReactNode } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import ModuleRegistry from '@/lib/os/moduleRegistry';
import { windowLabel } from '@/lib/os/windowLabel';
import JumpTo from './JumpTo';
import SurfaceMenu from './SurfaceMenu';
import SurfaceIcon from './SurfaceIcon';
import dynamic from 'next/dynamic';

const OfficeModule = dynamic(() => import('@/components/os/modules/OfficeModule'));
import OsAccountMenu from './OsAccountMenu';
import OsInstallButton from './OsInstallButton';
import IntegrationNotice from './IntegrationNotice';
import { setAssistantFocus } from '@/lib/os/assistantFocus';
import styles from './DesktopShell.module.css';
import { TITLE_SLOT_ID } from '@/lib/os/titleSlot';
import { useActiveCapture } from '@/lib/os/activeCapture';
import { usePageVisible } from '@/hooks/os/usePageVisible';
import { usePersonalAttention } from '@/hooks/os/usePersonalAttention';
import { ShellRail, PhoneTabs, type Go } from './ShellNav';
import NativeBridge from '../native/NativeBridge';
import { navKeyFor } from '@/lib/os/shellNav';
import { useOfficeFocus } from '@/hooks/os/useOfficeFocus';
import ToolBanner from '../modules/teams/ToolBanner';
import { useActivity } from '@/components/os/modules/jobs/ActivityList';

/** A focused web workspace. The native desktop owns its independent OS windows. */
export default function OsShell({ children }: { children?: ReactNode }) {
    useLiveChanges();
    const pageVisible=usePageVisible();
    const captureOwner = useActiveCapture();
    const wm = useWindowManager();
    const auth = useOsAuth();
    const [homeFor, setHomeFor] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const admin = auth.isAdmin || auth.role === 'Administrator';
    const allowed = wm.windows.filter(w => {
        const mod = ModuleRegistry.get(w.moduleId);
        return mod && (mod.permissions === 'admin' ? admin : mod.permissions === 'manager' ? admin || auth.isManagerOrAdmin : true);
    });
    const active = allowed.find(w => w.id === wm.activeWindowId && !w.poppedOut && !w.minimized);
    const atHome = !active || homeFor === wm.activeWindowId;
    const definition = active ? ModuleRegistry.get(active.moduleId) : undefined;
    const title = active ? windowLabel(active, definition) : 'Your workspace';
    const select = (id: string) => {
        setHomeFor(null);
        setError(null);
        const target = wm.windows.find(w => w.id === id);
        if (target?.poppedOut) wm.focusPopout(id);
        else wm.focus(id);
    };
    const attentionItems = usePersonalAttention(true, true), waiting = attentionItems.length;
    const activity = useActivity(0, pageVisible);
    const working = (activity?.items ?? []).filter(i => i.group === 'working');
    const current = navKeyFor(atHome, active);
    useOfficeFocus(atHome, active, pageVisible && Boolean(auth.userId));
    const go: Go = {
        home: () => { setError(null); setHomeFor(wm.activeWindowId); },
        open: (moduleId, payload) => { setHomeFor(null); setError(null); wm.open(moduleId, payload ? { payload } : undefined); },
        ask: () => { setHomeFor(null); setAssistantFocus(null); wm.open('assistant'); },
    };
    return <Activity mode={pageVisible || captureOwner ?'visible':'hidden'}><div className={styles.frame}><ShellRail current={current} go={go} admin={admin} count={waiting} working={working} /><div className={`${styles.workspace} ${atHome?styles.officeMode:''}`}>
        <header className={styles.workspaceHeader}>
            {atHome ? <><div className={styles.breadcrumb}>Office</div><div id={TITLE_SLOT_ID} data-window-id="web-office" className="flex min-w-0 flex-1 items-center"/></> : <div className={styles.breadcrumb}>{title}</div>}
            <div className={styles.headerActions}>{captureOwner && <button className="ui-button" onClick={() => select(captureOwner)}>● Recording</button>}
                {allowed.length > 1 && <SurfaceMenu label="Open windows" className={styles.openMenu} selected={atHome ? undefined : active?.id} items={allowed.map(w => ({ id: w.id, label: windowLabel(w, ModuleRegistry.get(w.moduleId)) + (w.poppedOut ? ' ↗' : ''), onSelect: () => select(w.id) }))}><span>{allowed.length} open</span><SurfaceIcon name="down" width={12} /></SurfaceMenu>}
                <JumpTo open={go.open} home={go.home} admin={admin} manager={auth.isManagerOrAdmin} />
                <button type="button" className={styles.askButton} onClick={go.ask}><SurfaceIcon name="ask" width={17} height={17} /><span>Ask</span></button>
                <button type="button" className={styles.bell} onClick={() => go.open('work', { view: 'review' })} aria-label={waiting ? `Needs you: ${waiting} waiting` : 'Needs you'} title="Needs you"><SurfaceIcon name="needs" width={19} height={19} />{waiting > 0 && <b>{waiting > 99 ? '99+' : waiting}</b>}</button>
                {!atHome && active && <div className={styles.viewActions}>
                    {definition?.canPopout && <button type="button" onClick={() => { if (!wm.popOut(active.id)) setError('Allow pop-ups for Nucleas to open this app in a separate window.'); }} aria-label="Open in a separate window" title="Open in a separate window">↗</button>}
                    <button type="button" onClick={() => wm.close(active.id)} aria-label={'Close ' + title} title="Close">×</button>
                </div>}
                <span className={styles.install}><OsInstallButton /></span><OsAccountMenu />
            </div>
        </header>
        <main className={styles.stage}>
            {/* Home is the Office: every company and its team at a glance, the same main view as the desktop app. */}
            {atHome && <Activity mode={pageVisible ? 'visible' : 'hidden'}><section aria-label="Office" className={`${styles.appSurface} ${styles.officeSurface}`}>
                <div className={`${styles.appBody} nucleas-app-content nucleas-module-viewport`}><ErrorScopeProvider value={{moduleId:'office',title:'Office'}}><AppErrorBoundary><OfficeModule onNavigate={()=>setHomeFor(null)} /></AppErrorBoundary></ErrorScopeProvider></div>
            </section></Activity>}
            {allowed.filter(w => !w.poppedOut).map(w => {
                const mod = ModuleRegistry.get(w.moduleId)!;
                const visible = !atHome && active?.id === w.id;
                return <Activity key={w.id} mode={(visible && pageVisible) || captureOwner === w.id ? 'visible' : 'hidden'}>
                    <section hidden={!visible} aria-label={windowLabel(w, mod)} className={styles.appSurface}>
                        <ToolBanner moduleId={w.moduleId} payload={w.payload} go={go} />
                        <div className={`${styles.appBody} nucleas-app-content nucleas-module-viewport ${w.moduleId === 'office' ? '' : 'nucleas-workflow'}`}><ErrorScopeProvider value={{moduleId:w.moduleId,title:mod.title}}><AppErrorBoundary>{mod.render({ windowId: w.id, moduleId: w.moduleId, payload: w.payload })}</AppErrorBoundary></ErrorScopeProvider></div>
                    </section>
                </Activity>;
            })}
            <IntegrationNotice />
            {error && <div className={styles.notice}><ErrorMessage>{error}</ErrorMessage><button type="button" aria-label="Dismiss" onClick={() => setError(null)}>×</button></div>}
            {children}
        </main>
        <PhoneTabs current={current} go={go} admin={admin} count={waiting} working={working} />
        <NativeBridge items={attentionItems} />
    </div></div></Activity>;
}
