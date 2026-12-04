'use client';
import {useEffect,useState} from 'react';
import ErrorMessage,{ErrorScopeProvider,type ErrorScope} from './ErrorMessage';
export default function RuntimeErrorNotice({scope}:{scope:ErrorScope}){
 const [error,setError]=useState('');
 useEffect(()=>{
  const crashed=(e:ErrorEvent)=>{if(e.message && e.message!=='Script error.')setError(e.message.slice(0,1800));};
  const rejected=(e:PromiseRejectionEvent)=>{if(e.reason instanceof Error)setError(e.reason.message.slice(0,1800));else if(typeof e.reason==='string')setError(e.reason.slice(0,1800));};
  window.addEventListener('error',crashed);window.addEventListener('unhandledrejection',rejected);
  return ()=>{window.removeEventListener('error',crashed);window.removeEventListener('unhandledrejection',rejected);};
 },[]);
 return error?<ErrorScopeProvider value={scope}><section aria-label="Application error" className="fixed bottom-4 right-4 z-[10000] max-w-md rounded-xl border border-amber-500/50 bg-background p-4 shadow-xl"><div className="flex justify-between gap-4"><strong>Something went wrong</strong><button type="button" aria-label="Dismiss error" onClick={()=>setError('')}>Close</button></div><ErrorMessage>{error}</ErrorMessage></section></ErrorScopeProvider>:null;
}
