'use client';
import {useEffect,useState} from 'react';

type Settings={managed:boolean;approved:boolean;configured:boolean;mode:string;key:string|null;choice:string|null;companies?:{id:string;name:string}[]};
export default function OperatorVisionSettings(){
    const [company,setCompany]=useState('');
    const [companies,setCompanies]=useState<NonNullable<Settings['companies']>>([]);
    const [data,setData]=useState<Settings>();
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const [open,setOpen]=useState(false);
    const url='/api/os/operator/vision'+(company?'?company='+encodeURIComponent(company):'');
    async function load(signal?:AbortSignal,enabled?:boolean){
        setError('');setBusy(true);
        try{
            const response=await fetch(url,{signal,cache:'no-store',...(enabled===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled,key:data?.key})})});
            const value=await response.json();
            if(signal?.aborted)return;
            if(!response.ok)throw Error(value.error||'Could not load vision settings.');
            setData(value);
            if(value.companies)setCompanies(value.companies);
        }catch(e){if(!signal?.aborted)setError(e instanceof Error?e.message:'Unable to update vision.');}
        finally{if(!signal?.aborted)setBusy(false);}
    }
    useEffect(()=>{
        if(!open)return;
        const controller=new AbortController();
        void load(controller.signal);
        return ()=>controller.abort();
    },[url,open]);
    return <details className="rounded-xl border border-border p-4" onToggle={e=>{if(e.currentTarget.open)setOpen(true);}}>
        <summary className="cursor-pointer font-semibold">Operator vision</summary>
        <div className="mt-3 grid gap-3 text-sm">
            <select aria-label="Vision approval scope" className="ui-input" value={company} disabled={busy} onChange={e=>{setData(undefined);setCompany(e.target.value);}}>
                <option value="">Desktop · all employees</option>
                {companies.map(c=><option key={c.id} value={c.id}>Browser · {c.name}</option>)}
            </select>
            <p>{company?'Compare model suggestions with redacted layouts when a listing form stalls. This approval cannot activate automated visual actions.':'Allow employees to request a suggestion using an image of a selected application. Each image requires a preview and approval before sharing. Each gesture requires confirmation.'}</p>
            {error&&<p role="alert">{error}</p>}
            {busy&&<p role="status">Checking the free vision route…</p>}
            {data&&<>
                <strong>{data.choice||'No eligible free vision route available'}</strong>
                <p>{data.managed?'Managed by deployment settings · '+data.mode:data.approved?'Approved':data.configured?'Route changed. The previously approved model is unavailable.':'Off'}</p>
                {!data.managed&&<div className="flex flex-wrap gap-2">
                    {!data.approved&&data.key&&<button className="ui-button-primary" disabled={busy} onClick={()=>void load(undefined,true)}>{company?'Approve observation':'Approve this model'}</button>}
                    {data.configured&&<button className="ui-button" disabled={busy} onClick={()=>void load(undefined,false)}>Revoke approval</button>}
                </div>}
            </>}
            <button className="ui-button justify-self-start" disabled={busy} onClick={()=>void load()}>Refresh route</button>
        </div>
    </details>;
}
