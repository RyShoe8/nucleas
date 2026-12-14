'use client';
import { useVoiceWorkspace } from '../voice/VoiceWorkspace';
import {createPortal} from 'react-dom';
import {useTitleSlot} from '@/lib/os/titleSlot';
import {useModuleRegistry} from '@/hooks/os/useModuleRegistry';
import {useWindowManager} from '@/hooks/os/useWindowManager';
import {useOsAuth} from '@/hooks/os/useOsAuth';
import OfficeBuilding from './office/OfficeBuilding';
import Office3D from './office3d/Office3D';
import { useCallback, useMemo, useState } from 'react';
import { teamSpacePayload } from '@/lib/os/shellNav';
import SurfaceMenu from '../shell/SurfaceMenu';
import SurfaceIcon from '../shell/SurfaceIcon';
import type {Desk,Room} from './office/officeState';

export function AppsSelector({onOpen}:{onOpen?:()=>void}={}){
    const wm=useWindowManager(),auth=useOsAuth();
    const modules=useModuleRegistry();
    const admin=auth.isAdmin||auth.role==='Administrator';
    // Company and brand voice need a company payload; those open from the Companies workspace.
    const apps=modules.filter(m=>!m.launcherHidden&&!['office','company','brand-voice','voice'].includes(m.id)
        &&(m.permissions!=='admin'||admin)&&(m.permissions!=='manager'||admin||auth.isManagerOrAdmin))
        .sort((a,b)=>a.title.localeCompare(b.title));
    return <SurfaceMenu label="Open a work area" className="office-apps-menu" items={apps.map(app=>({id:app.id,label:app.title,onSelect:()=>{onOpen?.();wm.open(app.id);}}))}><SurfaceIcon name="overview" width={16}/><span>Apps</span><SurfaceIcon name="down" width={12}/></SurfaceMenu>;

}

export default function OfficeModule({onNavigate,windowId='web-office'}:{onNavigate?:()=>void;windowId?:string}){
    useVoiceWorkspace({ moduleId: 'office', companyId: '', companyName: '' });
    const wm=useWindowManager();
    const open=(...args:Parameters<typeof wm.open>)=>{onNavigate?.();return wm.open(...args);};
    const titleSlot=useTitleSlot(windowId);
    const auth=useOsAuth();
    // The 3D office is home. The 2D office stays as the fallback where WebGL is unavailable.
    const [classic,setClassic]=useState(false);
    const unavailable=useCallback(()=>setClassic(true),[]);
    const actions=useMemo(()=>({
        openSpace:(space:Parameters<typeof teamSpacePayload>[0])=>{onNavigate?.();wm.open('work',{payload:teamSpacePayload(space)});},
        openCompany:(companyId:string,companyName:string)=>{onNavigate?.();wm.open('company',{payload:{companyId,companyName}});},
        meetAbout:(companyId:string,companyName:string)=>{onNavigate?.();wm.open('team',{payload:{companyId,companyName,view:'meeting'}});},
        openPeople:()=>{if(!(auth.isAdmin||auth.role==='Administrator'))return;onNavigate?.();wm.open('settings');},
        openNeeds:()=>{onNavigate?.();wm.open('work',{payload:{view:'review'}});},
        startRoom:(topic:string)=>{onNavigate?.();wm.open('comms',{payload:{view:'team',roomTopic:topic}});},
    }),[wm,onNavigate,auth.isAdmin,auth.role]);
    const openRoom=(room:Room)=>open('company',{payload:{companyId:room.companyId,companyName:room.name}});
    const openDesk=(room:Room,desk:Desk)=>open(desk.instanceId?'work':'team',{payload:{companyId:room.companyId,companyName:room.name,role:desk.role,...(desk.instanceId?{assignedMemberId:desk.instanceId,ownerKind:'additional'}:{}),...(desk.jobId?{jobId:desk.jobId}:{})}});
    const controls=<div className="flex min-w-0 items-center gap-1 sm:gap-2" style={{WebkitAppRegion:'no-drag'} as React.CSSProperties}>
                <button type="button" className="office-attention-button ui-button h-8 whitespace-nowrap px-2 text-xs" onClick={()=>open('work',{payload:{view:'review'}})}><SurfaceIcon name="result" width={16}/>Needs you</button>
                <AppsSelector onOpen={onNavigate}/>
            </div>;
    return <div className="touch-comfort relative h-full min-h-0 overflow-hidden text-text-primary">
        {titleSlot&&createPortal(controls,titleSlot)}
        <div className="h-full">
            {classic ? <OfficeBuilding onOpenRoom={openRoom} onOpenDesk={openDesk}/> : <Office3D actions={actions} onUnavailable={unavailable}/>}

        </div>
    </div>;
}
