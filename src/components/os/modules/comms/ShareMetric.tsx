'use client';
import {actionReceipt} from '@/lib/voice/actionReceipt';
import {useState} from 'react';
import {post,useTeamChat} from './TeamChat';
import type {OsMetric} from '../CompanySnapshot';

export function metricMessage(company:string,m:OsMetric){
    const c=m.coverage;
    if(m.warning||!m.series.length||!c||m.unit==='money'&&!m.currency)return '';
    const format=(n:number)=>m.unit==='money'?new Intl.NumberFormat('en-US',{style:'currency',currency:m.currency}).format(n/100):String(n)+(m.unit==='percent'?'%':'');
    const values=new Map(m.series.map(r=>[r.date,r.value]));
    const nums=[...values.values()],min=Math.min(...nums),max=Math.max(...nums);
    const bars=Array.from({length:c.days},(_,i)=>{
        const day=new Date(Date.parse(c.start)+86400000*i).toISOString().slice(0,10);
        const n=values.get(day);
        return n===undefined?'·':'▁▂▃▄▅▆▇█'[max===min?3:Math.round(7*(n-min)/(max-min))];
    }).join('');
    return [company+' · '+m.label+' · '+format(m.current),c.start+' – '+c.end+' · '+c.observed+'/'+c.days+' days observed',bars,'Daily range '+format(min)+' – '+format(max)+' · gaps indicate missing observations',m.source].filter(Boolean).join('\n');
}
export default function ShareMetric({message,name,onClose}:{message:string;name:string;onClose:()=>void}){
    const data=useTeamChat();
    const [draft,setDraft]=useState(message),[to,setTo]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[sent,setSent]=useState(false);
    const people=data?.people.filter(p=>p.id!==data.me)??[];
    const matches=people.filter(p=>name&&[p.name,p.name.split(' ')[0]].some(n=>n.toLowerCase()===name.toLowerCase()));
    const recipient=people.find(p=>p.id===(to||(matches.length===1?matches[0].id:'')));
    async function send(){
        if(!recipient||busy||sent)return;
        const report=actionReceipt();
        setBusy(true);
        try{
            const channel=await post('/api/os/comms/team',{userId:recipient.id});
            await post('/api/os/comms/team/'+channel.id,{text:draft});
            report({success:true,message:"Chart sent in Comms."});setSent(true);
        }catch{report({success:false,message:'Check Comms before sending again.'});setError('Delivery unconfirmed. Check Comms before sending again.');}finally{setBusy(false);}
    }
    return <section className="ui-card space-y-2 p-4">
        {sent?<p role="status">Sent in Comms</p>:<>
            <label>Direct message to <select disabled={busy} className="ui-control" value={recipient?.id??''} onChange={e=>setTo(e.target.value||'-')}><option value="">Choose a teammate</option>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <textarea data-voice-draft="chart" disabled={busy} className="ui-control w-full" rows={5} value={draft} onChange={e=>setDraft(e.target.value)} aria-label="Review chart message"/>
            <button type="button" className="ui-button-primary" disabled={!recipient||!draft.trim()||busy||!!error} onClick={()=>void send()}>Send in Comms</button>
            {error&&<p role="alert">{error}</p>}
        </>}
        <button type="button" className="ui-button" disabled={busy} onClick={onClose}>{sent?'Done':'Cancel'}</button>
    </section>
}
