'use client';
import { askConfirm } from '@/lib/os/askConfirm';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {meetingState} from '@/lib/comms/meeting';
import {officeMeeting} from '../office/useOfficeVisit';
import {post,type Message} from '../comms/TeamChat';
import type {Feed} from '../comms/meetingCall';
import {useRoomVoice} from '../comms/useRoomVoice';
import s from '../Meetings.module.css';

type Room=Awaited<ReturnType<typeof meetingState>>;
type Edit={revision:number;text:string};
type Decision='save'|'approve'|'reject'|'dismiss';
const problem=(e:unknown)=>e instanceof Error?e.message:'Could not save this change.';
async function get(url:string){
    const r=await fetch(url,{cache:'no-store'});
    if(!r.ok)throw Object.assign(Error((await r.json()).error||'Meeting unavailable.'),{status:r.status});
    return r.json();
}
function Tile({feed}:{feed:Feed}){
    const element=useRef<HTMLVideoElement>(null);
    const [blocked,setBlocked]=useState(false);
    useEffect(()=>{
        const el=element.current;if(!el)return;
        el.srcObject=feed.stream;
        void el.play().then(()=>setBlocked(false)).catch(()=>setBlocked(true));
        return ()=>{el.srcObject=null};
    },[feed.stream]);
    return <div className={s.tile}>
        <video ref={element} autoPlay playsInline controls={feed.screen} muted={!!feed.local} hidden={!feed.camera}/>
        <span>{feed.name}{!feed.connected?' · Joining…':''}</span>
        {blocked&&!feed.local&&<button className="ui-button" onClick={()=>void element.current?.play().then(()=>setBlocked(false))}>Play audio</button>}
    </div>
}
export default function MeetingRoom({id,title,back,prepare}:{id:string;title:string;back:()=>void;prepare:(company:string,title:string,plan:string)=>void}){
    const url='/api/os/comms/team/'+id;
    const [updatedAt,setUpdatedAt]=useState(0);
    const [revoked,setRevoked]=useState(false);
    const [room,setRoom]=useState<Room>(),[messages,setMessages]=useState<Message[]>([]),[more,setMore]=useState(false);
    const [edit,setEdit]=useState<Edit>(),[message,setMessage]=useState(''),[error,setError]=useState(''),[sync,setSync]=useState('');
    const [inviting,setInviting]=useState(false),[planTab,setPlanTab]=useState(false),[busy,setBusy]=useState(false),[sending,setSending]=useState(false);
    const [review,setReview]=useState<{text:string;issues:string[]}>();
    const voiceActive=useRef(false);
    const oldest=useRef(false);
    const seq=useRef(0),log=useRef<HTMLDivElement>(null),seen=useRef<Set<string>|null>(null);
    const load=useCallback(async()=>{
        const key=++seq.current;
        try{
            const [r,d]=await Promise.all([get(url+'/room'),get(url)]);
            if(key!==seq.current)return;
            setUpdatedAt(Date.now());setRevoked(false);setRoom(r);setMessages(old=>{const index=old.findIndex(m=>m.id===d.messages[0]?.id);return index>0?[...old.slice(0,index),...d.messages]:d.messages});setMore(!oldest.current&&d.more);setSync('');
        }catch(e){if(key===seq.current){setSync(problem(e));if(e instanceof Error&&'status' in e&&[401,403,404].includes(Number(e.status))){setRevoked(true);setRoom(undefined);setMessages([])}}}
    },[url]);
    useEffect(()=>{
        const initial=setTimeout(load,0);
        const interval=setInterval(()=>{if(!document.hidden||voiceActive.current)void load()},5000);
        window.addEventListener('focus',load);
        return ()=>{seq.current++;clearTimeout(initial);clearInterval(interval);window.removeEventListener('focus',load)};
    },[load]);


    const earlier=async()=>{
        const first=messages[0];if(!first)return;
        try{const d=await get(url+'?before='+encodeURIComponent(first.at));setMessages(old=>[...d.messages,...old]);oldest.current=!d.more;setMore(d.more)}
        catch(e){setError(problem(e))}
    };
    const send=async(text:string,voice=false)=>{
        if(!text.trim())return false;
        try{await post(url,{text:text.trim(),voice});void load();return true}
        catch(e){setError(problem(e));return false}
    };
    const voice=useRoomVoice(id,revoked||!!room?.ended,spoken=>void send(spoken,true));
    const {say}=voice;
    useEffect(()=>{voiceActive.current=voice.state==='on'},[voice.state]);
    useEffect(()=>{
        if(!room)return;
        const previous=seen.current;
        if(previous)for(const m of messages)if(m.teammateRole&&!previous.has(m.id))say(m.text);
        seen.current=new Set(messages.map(m=>m.id));
        const el=log.current;
        if(el&&(!previous||!previous.has(messages.at(-1)?.id||'')))el.scrollTop=el.scrollHeight;
    },[messages,room,say]);
    const company=room?.companyId;
    const seats=JSON.stringify(room?.seats.map(({id,role})=>({id,role}))||[]);
    useEffect(()=>{
        if(!company||room?.ended||seats==='[]')return;
        const presence={id,companyId:company,title,participants:JSON.parse(seats)};
        void officeMeeting('start',presence);
        return ()=>{void officeMeeting('end',presence)};
    },[id,company,title,seats,room?.ended]);
    const text=edit?.text??room?.plan??'';
    const conflict=!!edit&&edit.revision!==room?.revision;
    const waiting=messages.some(m=>['queued','routing'].includes(m.responseState||'')&&updatedAt-Date.parse(m.at)<300000);
    async function change(body:Record<string,unknown>){
        if(busy||!room)return;
        setBusy(true);setError('');
        try{
            if(body.decision==='approve'&&company&&review?.text!==text){
                const res=await fetch('/api/os/companies/'+company+'/plans/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic:title,plan:text})});
                const d=await res.json();
                const issues:string[]=res.ok&&Array.isArray(d.issues)?d.issues.map((i:{problem:string;fix:string})=>i.problem+' '+i.fix):['Independent review unavailable. Check the plan before approving.'];
                if(issues.length){setReview({text,issues});return}
            }
            await post(url+'/room',body);
            if(body.action==='plan'){setEdit(undefined);setReview(undefined)}
            await load();
        }catch(e){setError(problem(e));void load()}finally{setBusy(false)}
    }
    const decide=(decision:Decision)=>void change({action:'plan',decision,text,revision:room?.revision});
    const leave=async()=>{if((edit||message.trim())&&!await askConfirm('Leave and discard unsaved changes?',{confirm:'Leave',danger:true}))return;voice.leave();back()};
    const editable=room&&!room.ended&&room.status!=='approved';
    const locked=busy||conflict||!text.trim();
    return <>
        <header className={s.row}>
            <button className="ui-button" onClick={leave} disabled={busy}>‹ Meetings</button>
            <div className="min-w-0 flex-1"><h2 className="truncate">{title}</h2><small>{room?.company||'Organization'} · {room?.ended?'Ended':room?.private?'Invite only':'Open'}</small></div>
            {room&&!room.ended&&<>
                <button className="ui-button" aria-expanded={inviting} onClick={()=>setInviting(!inviting)}>People · {room.invited.length+room.seats.length} ＋</button>
                {voice.state==='off'?<>
                    <button className="ui-button" onClick={()=>void voice.join(false)}>Voice</button>
                    <button className="ui-button" onClick={()=>void voice.join(true)}>Video</button>
                </>:<>
                    {voice.state==='on'&&<><button className="ui-button" onClick={()=>void voice.mute()}>{voice.muted?'Unmute':'Mute'}</button>
                    <button className="ui-button" aria-pressed={voice.video} onClick={()=>void voice.camera()}>{voice.video?'Stop video':'Start video'}</button>
                    {voice.canShare&&<button className="ui-button" disabled={voice.shareBusy} aria-pressed={voice.sharing} onClick={()=>void voice.screen()}>{voice.sharing?'Stop sharing':'Share screen'}</button>}</>}
                    <button className={s.danger} onClick={voice.leave}>{voice.state==='joining'?'Cancel':'Leave call'}</button>
                </>}
                {room.host&&<button className="ui-button" disabled={busy||!!edit} onClick={async()=>{if(await askConfirm('End this meeting for everyone? This closes the plan for edits.',{confirm:'End meeting',danger:true}))void change({action:'end'})}}>End meeting</button>}
            </>}
        </header>
        {room&&!room.ended&&<small aria-live="polite">{voice.state==='off'?'Voice and video share your speech as meeting messages.':voice.state==='joining'?'Connecting…':voice.muted?'Microphone muted':voice.speaking?'Teammate speaking…':'● Listening · speech shared in this meeting'} {room.seats.length?' · AI participants: '+room.seats.map(p=>p.name).join(', '):' · No AI participants'}</small>}
        {(error||sync||voice.notice)&&<p role="alert">{error||sync||voice.notice} {error&&<button onClick={()=>setError('')}>Dismiss</button>}</p>}
        {inviting&&room&&<section className={s.picker}>
            <div className={s.row}><strong>People</strong><button className="ui-button ml-auto" onClick={()=>setInviting(false)}>Done</button></div>
            {room.private&&!room.host&&<small>Only the host can invite teammates here.</small>}
            {(['person','virtual'] as const).map(kind=><div key={kind}><h3>{kind==='person'?'Organization members':'Virtual employees'}</h3><div className={s.row}>
                {(kind==='person'?room.people:room.available).map(p=>{
                    const added=kind==='person'?room.invited.includes(p.id):room.seats.some(m=>m.id===p.id);
                    return <button className="ui-button" key={p.id} disabled={added||busy||room.ended||room.private&&!room.host} onClick={()=>void change({action:'invite',kind,id:p.id})}>
                        {added?'✓ ':'＋ '}{p.name}{'specialty' in p?' · '+String(p.specialty):''}</button>
                })}</div></div>)}
        </section>}
        {!!voice.feeds.length&&<div className={s.feeds}>{voice.feeds.map(f=><Tile key={f.key} feed={f}/>)}</div>}
        {!room?!sync&&<p>Opening meeting…</p>:<>
        <nav className={s.tabs}><button className="ui-button" aria-pressed={!planTab} onClick={()=>setPlanTab(false)}>Discussion</button><button className="ui-button" aria-pressed={planTab} onClick={()=>setPlanTab(true)}>Plan {room.suggestion?'· new suggestion':room.plan?'· '+room.status:''}</button></nav>
        <div className={s.split} data-plan={planTab}>
            <section className={s.chat}>
                <div className={s.log} ref={log}>
                    {more&&<button className="ui-button" onClick={()=>void earlier()}>Earlier messages</button>}
                    {!messages.length&&<p>Start the discussion. Add people above or write your first plan.</p>}
                    {messages.map(m=><article key={m.id} data-ai={!!m.teammateRole}>
                        <strong>{m.mine?'You':m.authorName}</strong> <small>{m.teammateRole?'AI · ':''}{new Date(m.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}</small>
                        <p>{m.text}</p>{m.responseState==='failed'&&<small>The team couldn’t finish this response. Your message is saved.</small>}
                    </article>)}
                    {waiting&&<small role="status">The team is working…</small>}
                </div>
                {!room.ended&&<form className={s.row} onSubmit={async e=>{e.preventDefault();if(sending)return;setSending(true);if(await send(message))setMessage('');setSending(false)}}>
                    <textarea rows={2} className="ui-control flex-1 min-w-0" disabled={sending} value={message} onChange={e=>setMessage(e.target.value)} placeholder="Message the team…" maxLength={4000} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit()}}}/>
                    <button className="ui-button-primary" disabled={sending||!message.trim()}>Send</button>
                </form>}
            </section>
            <aside className={s.plan}>
                <div className={s.row}><h2>Plan</h2><small>{edit?'Unsaved edits':room.status==='approved'?'Approved':room.status==='rejected'?'Rejected':room.plan?'Saved draft · v'+room.revision:'No draft yet'}</small>
                {editable&&!!room.seats.length&&!edit&&<button className="ui-button ml-auto" disabled={waiting||busy} onClick={()=>void send(room.plan?'Revise the plan using our discussion.':'Draft a plan for this meeting based on the discussion.')}>{room.plan?'Suggest revision':'Draft with team'}</button>}</div>
                {room.private&&company&&editable&&<small>Approval shares the plan with the company. The conversation stays private.</small>}
                {room.suggestion&&editable&&<details className={s.notes}><summary>Suggested revision</summary><p>{room.suggestion}</p>
                    <button className="ui-button" disabled={busy||!!edit} onClick={()=>setEdit({revision:room.revision,text:room.suggestion})}>Use revision</button>
                    <button className="ui-button" disabled={busy||!!edit} onClick={()=>decide('dismiss')}>Dismiss</button></details>}
                {review?.text===text&&<div className={s.notes}>{review.issues.map((i,k)=><p key={k}>{i}</p>)}</div>}
                <textarea aria-label="Meeting plan" className="ui-control" maxLength={40000} readOnly={!editable||busy} placeholder="Write a plan here. Saved edits are shared with the meeting." value={text} onChange={e=>setEdit({text:e.target.value,revision:edit?.revision??room.revision})}/>
                {conflict&&<details className={s.notes} open><summary>Plan changed · review before saving</summary><p>{room.plan}</p>
                    <button className="ui-button" onClick={()=>setEdit(undefined)}>Load saved</button>{editable&&<button className="ui-button" onClick={()=>setEdit({text,revision:room.revision})}>Keep my edits</button>}</details>}
                {editable&&<div className={s.row}>
                    {edit&&<><button className="ui-button-primary" disabled={locked} onClick={()=>decide('save')}>Save draft</button><button className="ui-button" disabled={busy} onClick={()=>setEdit(undefined)}>Cancel</button></>}
                    {room.host&&!!text.trim()&&<>
                        <button className={edit?'ui-button':'ui-button-primary'} disabled={locked} onClick={()=>decide('approve')}>{review?.text===text?'Approve anyway':'Approve plan'}</button>
                        <button className={s.danger} disabled={locked} onClick={async()=>{if(await askConfirm('Reject this plan and clear the draft?',{confirm:'Reject plan',danger:true}))decide('reject')}}>Reject</button>
                    </>}
                    {busy&&<small>Working…</small>}
                </div>}
                {room.status==='approved'&&company&&!conflict&&<button className="ui-button-primary" onClick={()=>prepare(company,title,room.plan)}>Prepare work</button>}
            </aside>
        </div></>}
    </>
}
