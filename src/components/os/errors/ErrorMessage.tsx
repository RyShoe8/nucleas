'use client';
import {createContext,useContext,useRef,type HTMLAttributes,type ReactNode} from 'react';
import {useWindowManager} from '@/hooks/os/useWindowManager';
export type ErrorScope = {moduleId?:string;title?:string;companyId?:string;companyName?:string;section?:string};
const Scope = createContext<ErrorScope>({});
export function ErrorScopeProvider({value,children}:{value:ErrorScope;children:ReactNode}) { const parent=useContext(Scope);return <Scope.Provider value={{...parent,...value}}>{children}</Scope.Provider>; }
export default function ErrorMessage({children,className,...props}:HTMLAttributes<HTMLSpanElement>){
 const wm=useWindowManager(),scope=useContext(Scope),message=useRef<HTMLSpanElement>(null);
 return <span className={className} style={{display:'block'}}><span {...props} role="alert" ref={message}>{children}</span><button type="button" className="ui-button ml-2 my-1" onClick={()=>{
  const error=message.current?.innerText?.trim() || message.current?.textContent?.trim();if(!error)return;
  wm.open('assistant',{payload:{askId:crypto.randomUUID(),fixMessage:error.slice(0,1800),fixScreen:JSON.stringify({...scope,title:scope.title || document.title,path:window.location.pathname}).slice(0,1800)}});
 }}>Fix it for me</button></span>;
}
