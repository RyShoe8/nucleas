import { useCallback, useEffect, useRef, useState } from 'react';
import type { MateInput, PersonInput } from './officeData';

export type FocusState = Record<string,{to:string;from:string;since:number}>;
type State = {revision:number;now:number;tv:boolean;pool:{id:string;start:number}|null;focus?:FocusState};
type Roster = {mates:MateInput[];people:PersonInput[];slots:(string|null)[];canEdit:boolean};
const url='/api/os/office/studio';

export function useStudio(user:string) {
  const [roster,setRoster]=useState<Roster>();
  const [offline,setOffline]=useState(false);
  const shared=useRef({revision:-1,offset:0,tv:true,pool:null as State['pool'],focus:{} as FocusState});
  const accept=useCallback((s:State)=>{
    if(s.revision<shared.current.revision)return;
    shared.current={revision:s.revision,tv:s.tv,pool:s.pool,focus:s.focus??{},offset:s.now-performance.now()};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    shared.current.revision=-1;
    setRoster(undefined);
    let loading=false,queued=false;
    const refresh=async()=>{
      if(document.hidden||signal.aborted||!user)return;
      if(loading){queued=true;return;}
      loading=true;
      try {
        const res=await fetch(url,{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
        if(!res.ok)throw Error();
        const snapshot:State & Roster=await res.json();
        if(signal.aborted)return;
        accept(snapshot);
        const {mates,people,slots,canEdit}=snapshot;
        const next={mates,people,slots,canEdit};
        setRoster(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);
        setOffline(false);
      }catch{if(!signal.aborted)setOffline(true);}
      finally{loading=false;if(queued){queued=false;void refresh();}}
    };
    void refresh();
    const timer=setInterval(refresh,12000);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('nucleas:jobs-changed',refresh);
    window.addEventListener('nucleas:office-changed',refresh);
    return ()=>{
      controller.abort(); clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('nucleas:jobs-changed',refresh);
      window.removeEventListener('nucleas:office-changed',refresh);
    };
  },[user,accept]);
  const interact=useCallback(async(action:'pool'|'tv')=>{
    const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'Office unavailable.');
    accept(data);
  },[accept]);
  return {roster,shared,offline,interact};
}
