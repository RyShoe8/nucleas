'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import SurfaceIcon, { type SurfaceIconName } from '../shell/SurfaceIcon';
import RecordingToolPanel from '@/components/shared/RecordingToolPanel';
import ScreenshotToolPanel from '@/components/shared/ScreenshotToolPanel';
import type { IProject } from '@/lib/models/Project';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import type { ModuleRenderContext } from '@/lib/os/types';
import { useRecordingUpload } from '@/hooks/useRecordingUpload';
import { setActiveCapture } from '@/lib/os/activeCapture';
import {CREATIVE_TOOLS} from '@/lib/creative/tools';
import {executionRoute} from '@/lib/operator/routing';
import AdManagerTool from './AdManagerTool';
import DesktopOperator from './DesktopOperator';
import RecentCaptures from './workspace/RecentCaptures';

type Tool = 'gam' | 'screenshot' | 'recording' | 'recent' | 'operator';

const TOOLS: { id: Tool; label: string; description: string }[] = [
    { id: 'screenshot', label: 'Screenshot', description: 'Capture a window, region, or full webpage.' },
    { id: 'recording', label: 'Screen recorder', description: 'Record your screen with system or microphone audio.' },
    { id: 'gam', label: 'Google Ad Manager', description: 'Check delivery, forecast inventory and review campaign changes.' },
    { id: 'operator', label: 'Desktop operator', description: 'Work in a selected Windows application with a teammate.' },
    { id: 'recent', label: 'Recent captures', description: 'Your saved screenshots and recordings.' },
];

/** Capture and animation tools share the same desktop/web entry point. */
export default function ToolsModule({ payload, windowId = 'tools' }: Partial<ModuleRenderContext>) {
    const wm = useWindowManager();
    const recording = useRecordingUpload(null);
    const recordingActive = recording.isBusy || recording.isNaming;
    useEffect(() => { setActiveCapture(windowId, recordingActive); }, [windowId, recordingActive]);
    useEffect(() => () => setActiveCapture(windowId, false), [windowId]);
    const requested: Tool | null = payload?.tool === 'gam' || payload?.tool === 'operator' || payload?.tool === 'recording' || payload?.tool === 'recent' || payload?.tool === 'screenshot' ? payload.tool : null;
    const [choice,setChoice]=useState<{requested:Tool|null;active:Tool|null}>({requested,active:requested});
    if(choice.requested!==requested)setChoice({requested,active:requested});
    const active=choice.requested===requested?choice.active:requested;
    const setActive=(active:Tool|null)=>setChoice({requested,active});
    const [projects, setProjects] = useState<IProject[]>([]);
    const [projectError, setProjectError] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        void fetch('/api/projects', { cache: 'no-store', signal: controller.signal })
            .then(async (response) => {
                const body = await response.json().catch(() => []);
                if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : `Failed (${response.status})`);
                if (!controller.signal.aborted) setProjects(Array.isArray(body) ? body : []);
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted) setProjectError(error instanceof Error ? error.message : 'Projects could not be loaded.');
            });
        return () => controller.abort();
    }, []);

    return <div className="tools-home h-full overflow-y-auto p-4 sm:p-6 text-text-primary"><div className="mx-auto max-w-5xl">
        {recordingActive && <button className="ui-button-primary mb-4" onClick={() => setActive('recording')}>● Recording · {recording.elapsedLabel} · Show controls</button>}
        {active === null ? <>
            <header className="tools-heading"><h2>Tools</h2><p>Capture something, create an asset, or pick up where you left off.</p></header>
            <h3 className="tools-caption">Desktop tools</h3><div className="tool-grid">{TOOLS.filter(t=>t.id!=='operator'||executionRoute({kind:'application',desktop:typeof window!=='undefined'&&!!window.nucleasDesktop?.operator})==='desktop').map(tool => <button key={tool.id} type="button" className="tool-card" onClick={() => setActive(tool.id)}><span className="surface-icon"><SurfaceIcon name={tool.id==='gam'||tool.id==='operator'?'operations':tool.id} /></span><span><strong>{tool.label}</strong><small>{tool.description}</small></span><SurfaceIcon name="chevron" width={16} /></button>)}</div>
            <h3 className="tools-caption">Create</h3><div className="tool-grid">{CREATIVE_TOOLS.map(tool => <button key={tool.id} type="button" className="tool-card" style={{'--tool-accent': ({video:'#b4d9f2',motion:'#e8c995',audio:'#acd9c5',animation:'#f0baa4'} as Record<string,string>)[tool.id]} as CSSProperties} onClick={() => wm.open(tool.moduleId,{payload:{...tool.payload,...(payload?.companyId?{companyId:payload.companyId}:{})}})}><span className="surface-icon"><SurfaceIcon name={tool.id as SurfaceIconName} /></span><span><strong>{tool.title}</strong><small>{tool.detail}</small></span><SurfaceIcon name="chevron" width={16} /></button>)}</div>
            <details className="mt-6 text-sm"><summary className="cursor-pointer text-text-secondary">Animation extras</summary><div className="mt-3 flex flex-wrap gap-2">{[{tool:'gif',label:'GIF & video export'},{tool:'examples',label:'Editable scene examples'}].map(tool=><button key={tool.tool} className="ui-button" onClick={()=>wm.open('animation',{payload:{tool:tool.tool,...(payload?.companyId?{companyId:payload.companyId}:{})}})}>{tool.label}</button>)}</div></details>
        </> : <>
            <header className="tools-heading flex flex-wrap items-center gap-4"><button className="ui-button" onClick={() => setActive(null)}>← Tools</button><div><h2>{TOOLS.find(t=>t.id===active)?.label}</h2><p>{TOOLS.find(t=>t.id===active)?.description}</p></div></header>
            {active!=='gam' && projectError && <p className="mb-4 rounded-xl border border-warning/30 p-3 text-sm text-warning">Project links are temporarily unavailable: {projectError} You can still capture and download media.</p>}
            <section aria-label={TOOLS.find(t=>t.id===active)?.label} className="rounded-2xl border border-border bg-background-card p-4 sm:p-6">
                {active === 'gam' ? <AdManagerTool key={JSON.stringify(payload)} initialCompany={payload?.companyId} prompt={payload?.gamPrompt}/> : active === 'operator' ? <DesktopOperator key={JSON.stringify(payload)} initialCompany={payload?.companyId} initialRole={payload?.role} initialMember={payload?.assignedMemberId}/> : active === 'recent' ? <RecentCaptures /> : active === 'screenshot' ? <ScreenshotToolPanel key="screenshot" target={null} projects={projects} allowAssignment description="Choose a capture method, then save, attach, or download." /> : <RecordingToolPanel key="recording" recordingControl={recording} target={null} projects={projects} allowAssignment description="Choose your audio, share a screen, then save the recording." />}
            </section>
        </>}
    </div></div>;
}
