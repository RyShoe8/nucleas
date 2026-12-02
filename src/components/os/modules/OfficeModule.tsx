'use client';
import { VoiceButton } from '@/components/voice/VoiceOverlay';
import { useVoiceWorkspace } from '../voice/VoiceWorkspace';
import {createPortal} from 'react-dom';
import {useTitleSlot} from '@/lib/os/titleSlot';
import {useModuleRegistry} from '@/hooks/os/useModuleRegistry';
import {useWindowManager} from '@/hooks/os/useWindowManager';
import {useOsAuth} from '@/hooks/os/useOsAuth';
import OfficeBuilding from './office/OfficeBuilding';
import type {Desk,Room} from './office/officeState';

export function AppsSelector({onOpen}:{onOpen?:()=>void}={}){
    const wm=useWindowManager(),auth=useOsAuth();
    const modules=useModuleRegistry();
    const admin=auth.isAdmin||auth.role==='Administrator';
    // Company and brand voice need a company payload; those open from the Companies workspace.
    const apps=modules.filter(m=>!m.launcherHidden&&!['office','company','brand-voice','voice'].includes(m.id)
        &&(m.permissions!=='admin'||admin)&&(m.permissions!=='manager'||admin||auth.isManagerOrAdmin))
        .sort((a,b)=>a.title.localeCompare(b.title));
    return <label className="w-20 shrink-0 sm:w-32"><span className="sr-only">Open a work area</span>
        <select aria-label="Open a work area" className="ui-control h-8 w-full cursor-pointer pr-5 text-xs" value="" onChange={event=>{if(event.target.value){onOpen?.();wm.open(event.target.value);}}}>
            <option value="" disabled>Apps</option>
            {apps.map(app=><option key={app.id} value={app.id}>{app.title}</option>)}
        </select>
    </label>;
}

export default function OfficeModule({onNavigate,windowId='web-office'}:{onNavigate?:()=>void;windowId?:string}){
    useVoiceWorkspace({ moduleId: 'office', companyId: '', companyName: '' });
    const wm=useWindowManager();
    const open=(...args:Parameters<typeof wm.open>)=>{onNavigate?.();return wm.open(...args);};
    const titleSlot=useTitleSlot(windowId);
    const openRoom=(room:Room)=>open('company',{payload:{companyId:room.companyId,companyName:room.name}});
    const openDesk=(room:Room,desk:Desk)=>open(desk.instanceId?'work':'team',{payload:{companyId:room.companyId,companyName:room.name,role:desk.role,...(desk.instanceId?{assignedMemberId:desk.instanceId,ownerKind:'additional'}:{}),...(desk.jobId?{jobId:desk.jobId}:{})}});
    const controls=<div className="flex min-w-0 items-center gap-1 sm:gap-2" style={{WebkitAppRegion:'no-drag'} as React.CSSProperties}>
                <button type="button" aria-label="Ask Nucleas" onClick={()=>open('assistant')} className="ui-button h-8 whitespace-nowrap px-2 text-xs">
                    <span aria-hidden="true">✦</span><span className="sm:hidden">Ask</span><span className="hidden sm:inline">Ask Nucleas</span>
                </button>
                <VoiceButton inline />
                <button type="button" className="ui-button h-8 whitespace-nowrap px-2 text-xs" onClick={()=>open('work',{payload:{view:'review'}})}>Needs you</button>
                <AppsSelector onOpen={onNavigate}/>
            </div>;
    return <div className="touch-comfort relative h-full min-h-0 overflow-hidden text-text-primary">
        {titleSlot&&createPortal(controls,titleSlot)}
        <div className="h-full">
            <OfficeBuilding onOpenRoom={openRoom} onOpenDesk={openDesk}/>

        </div>
    </div>;
}
