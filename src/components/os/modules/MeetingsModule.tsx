'use client';
import { askConfirm } from '@/lib/os/askConfirm';
import {useEffect,useState} from 'react';
import {useOsAuth} from '@/hooks/os/useOsAuth';
import {useWindowManager} from '@/hooks/os/useWindowManager';
import {saveRequest} from '@/lib/work/delegation';
import {TEAM,TEAM_ROLES} from '@/lib/companies/teamRoles';
import {useOsCompanies} from './CompaniesModule';
import { post, useTeamChat } from './comms/TeamChat';
import MeetingRoom from './workspace/MeetingRoom';
import styles from './Meetings.module.css';
import type { TeamChannelView } from '@/lib/comms/teamChat';

type Intent=Record<string,string>;
type Plan={id:string;topic:string;plan:string;createdAt:string};
export default function MeetingsModule(){
    const {userId}=useOsAuth();
    const wm=useWindowManager();
    const data=useTeamChat();
    const {companies}=useOsCompanies();
    const [room,setRoom]=useState(''),[company,setCompany]=useState(''),[topic,setTopic]=useState('');
    const [roles,setRoles]=useState<string[]>([]),[pending,setPending]=useState<Intent>();
    const [error,setError]=useState(''),[busy,setBusy]=useState(false),[archive,setArchive]=useState<Plan[]>([]);
    const [available,setAvailable]=useState<string[]>([]);
    const current=data?.channels.find(c=>c.id===room);
    function apply(p:Intent){
        setAvailable([]);setArchive([]);setRoom(p.channelId||'');setCompany(p.companyId||'');setTopic((p.roomTopic||p.companyName||'').slice(0,60));
        setRoles((p.teammateRoles||p.teammateRole||'').split(',').filter(Boolean));setPending(undefined);setError('');
    }
    useEffect(()=>{
        if(!userId)return;
        const key='nucleas:meet:'+userId;
        function consume(){
            const raw=localStorage.getItem(key);if(!raw)return;
            localStorage.removeItem(key);
            try{
                const {at,payload}=JSON.parse(raw);
                if(Date.now()-at>60000||!payload||room&&payload.channelId===room)return;
                if(room||topic||busy)setPending(payload);else apply(payload);
            }catch{/* Ignore obsolete navigation. */}
        }
        const timer=setTimeout(consume,0);
        window.addEventListener('storage',consume);window.addEventListener(key,consume);
        return ()=>{clearTimeout(timer);window.removeEventListener('storage',consume);window.removeEventListener(key,consume)};
    },[userId,room,topic,busy]);
    useEffect(()=>{
        if(!company||room)return;
        const c=new AbortController();
        const load=async(path:string)=>{
            const r=await fetch('/api/os/companies/'+company+'/'+path,{signal:c.signal,cache:'no-store'});
            if(!r.ok)throw Error();return r.json();
        };
        void load('plans').then(d=>{if(!c.signal.aborted)setArchive(d.plans||[])}).catch(()=>{if(!c.signal.aborted)setArchive([])});
        void load('team').then(d=>{if(!c.signal.aborted)setAvailable([...d.members,...(d.specialists||[])].filter(m=>m.active).map(m=>m.role))}).catch(()=>{if(!c.signal.aborted)setAvailable([])});
        return ()=>c.abort();
    },[company,room]);
    const choices=TEAM_ROLES.filter(r=>TEAM[r].active&&(!company||available.includes(r)));
    async function create(){
        setBusy(true);setError('');
        try{
            const d=await post('/api/os/comms/team',{room:{topic:topic.trim(),companyId:company||undefined,teammateRoles:choices.filter(r=>roles.includes(r))}});
            setRoom(d.id);setTopic('');setRoles([]);
        }catch(e){setError(e instanceof Error?e.message:'Could not start meeting.')}finally{setBusy(false)}
    }
    async function remove(list:TeamChannelView[]){
        const one=list.length===1?list[0]:undefined;
        const message=(one?'Delete “'+one.name+'” for everyone?'+(one.room?.endedAt?'':' It is still open.'):'Delete '+list.length+' ended meetings for everyone?')
            +'\n\nThe conversation and its plan are removed for good. Plans approved for a company are kept.';
        if(!await askConfirm(message,{confirm:one?'Delete meeting':'Delete '+list.length+' meetings',danger:true}))return;
        setBusy(true);setError('');
        try{
            for(const c of list){
                const r=await fetch('/api/os/comms/team/'+c.id+'/room',{method:'DELETE'});
                // Someone else may have deleted it already.
                if(!r.ok&&r.status!==404)throw Error((await r.json().catch(()=>({}))).error||'Could not delete “'+c.name+'”. Try again.');
            }
        }catch(e){setError(e instanceof Error?e.message:'Could not delete the meeting. Try again.')}
        finally{setBusy(false);window.dispatchEvent(new Event('nucleas:team-chat'))}
    }
    function prepare(companyId:string,title:string,plan:string){
        const requestToken=userId&&saveRequest(userId,title+'\n\nCarry out this agreed plan:\n'+plan);
        if(!requestToken){setError('Could not open work. Your plan is saved.');return}
        wm.open('work',{payload:{companyId,create:'1',requestToken,navigationKey:crypto.randomUUID()}});
    }
    const rooms=data?.channels.filter(c=>c.kind==='room'&&(!company||c.room?.companyId===company));
    const ended=rooms?.filter(c=>c.room?.endedAt&&c.room.canDelete)??[];
    return <div className={styles.root}>
        {error&&<p role="alert">{error}</p>}
        {pending&&<div className={styles.row}>Another meeting requested
            <button className="ui-button" onClick={()=>setPending(undefined)}>Stay here</button>
            <button className="ui-button" disabled={busy} onClick={async()=>{if(!room||await askConfirm('Leave this meeting and discard any unsaved edits?',{confirm:'Leave and switch',danger:true}))apply(pending)}}>Switch</button>
        </div>}
        {room?<MeetingRoom key={room} id={room} title={current?.name||topic||'Meeting'} prepare={prepare} back={()=>{setRoom('');setError('');window.dispatchEvent(new Event('nucleas:team-chat'))}}/>:
        <div className={styles.lobby}>
            <div><h1>Meetings</h1>
            <select className="ui-control w-full" aria-label="Meeting scope" value={company} onChange={e=>{setCompany(e.target.value);setAvailable([]);setArchive([]);setRoles([])}}>
                <option value="">Organization</option>{company&&!companies?.some(c=>c.id===company)&&<option value={company}>Selected company</option>}{companies?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <form className={styles.card} onSubmit={e=>{e.preventDefault();void create()}}>
                <label>New meeting<input required minLength={2} maxLength={60} className="ui-control w-full mt-2" value={topic} placeholder="What are we discussing?" onChange={e=>setTopic(e.target.value)}/></label>
                {!!choices.length&&<fieldset className={styles.row}><legend>Virtual team</legend>{choices.map(r=><button type="button" className="ui-button" key={r} aria-pressed={roles.includes(r)} onClick={()=>setRoles(roles.includes(r)?roles.filter(v=>v!==r):[...roles,r])}>{TEAM[r].name}</button>)}</fieldset>}
                <small>{company?'Invite only.':'Open to your organization.'} Add people and virtual teammates anytime inside.</small>
                <button className="ui-button-primary" disabled={busy||topic.trim().length<2}>{busy?'Opening…':'Start meeting'}</button>
            </form></div>
            <section><div className={styles.row}><h2 className="flex-1">Conversations</h2>{ended.length>1&&<button type="button" className={styles.danger} disabled={busy} onClick={()=>void remove(ended)}>Delete ended ({ended.length})</button>}</div>
            {!rooms?'Loading…':!rooms.length?<small>No meetings yet.</small>:rooms.map(c=><div key={c.id} className={styles.entry}><button type="button" className={styles.open} onClick={()=>{setRoom(c.id);setError('')}}>
                <strong>{c.name}</strong><small>{c.room?.endedAt?'Ended':c.unread?'New messages':'Open'} · {companies?.find(x=>x.id===c.room?.companyId)?.name||'Organization'}</small>
            </button>{c.room?.canDelete&&<button type="button" className={styles.danger} aria-label={'Delete '+c.name} disabled={busy} onClick={()=>void remove([c])}>Delete</button>}</div>)}
            {company&&archive.length>0&&<><h2>Approved plans</h2>{archive.map(p=><details key={p.id} className={styles.card}><summary>{p.topic} · {new Date(p.createdAt).toLocaleDateString()}</summary><p className="whitespace-pre-wrap">{p.plan}</p><button className="ui-button" onClick={()=>prepare(company,p.topic,p.plan)}>Prepare work</button></details>)}</>}
            </section>
        </div>}
    </div>
}
