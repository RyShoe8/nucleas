import type { WindowManagerContextValue } from '@/components/os/state/windowManagerContext';
import { parseWindowCommand, type CommandWindow } from './windowCommand';
/** Shared by typed Ask and voice. Operates only this user's local Nucleas windows. */
export async function controlWindows(text:string,wm:WindowManagerContextValue):Promise<string|null>{
 const desktop=window.nucleasDesktop;
 const windows:CommandWindow[]=desktop ? await desktop.listWindows?.().catch(()=>[])??[] : wm.windows.map(w=>({id:w.id,moduleId:w.moduleId,title:[w.payload?.companyName,w.moduleId].filter(Boolean).join(' · '),minimized:w.minimized,active:wm.activeWindowId===w.id}));
 if(!windows.length)return null;
 try{
  const response=await fetch('/api/os/windows/command',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text,windows}),signal:AbortSignal.timeout(7000)});
  if(!response.ok)return null;
  const command=parseWindowCommand(JSON.stringify(await response.json()),windows);
  if(!command||command.action==='none')return null;
  if(command.action==='clarify')return command.message;
  const target=windows.find(w=>w.id===command.id)!;
  if(desktop){
   if(!desktop.controlWindow)return 'Update the desktop launcher to use window controls.';
   const result=await desktop.controlWindow(command.id,command.action);
   if(!result.ok)return result.message||'That window could not be changed.';
  }else{
   if(command.action==='close')wm.close(command.id);
   else if(command.action==='minimize')wm.minimize(command.id);
   else if(target.minimized)wm.restore(command.id);else if(wm.windows.find(w=>w.id===command.id)?.poppedOut)wm.focusPopout(command.id);else wm.focus(command.id);
  }
  return `${command.action==='close'?'Closed':command.action==='minimize'?'Minimized':'Restored'} ${target.title}.`;
 }catch{return null;}
}
