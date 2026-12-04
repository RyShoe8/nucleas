export interface CommandWindow {id:string;title:string;moduleId:string;minimized:boolean;active:boolean}
export type WindowCommand={action:'none'}|{action:'clarify';message:string}|{action:'close'|'minimize'|'restore';id:string};
export function parseWindowCommand(text:string,windows:CommandWindow[]):WindowCommand|null {
 try {
  const o=JSON.parse(text.replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,''));
  if(o.action==='none')return {action:'none'};
  if(o.action==='clarify'&&typeof o.message==='string'&&o.message.trim())return {action:'clarify',message:o.message.slice(0,300)};
  if(['close','minimize','restore'].includes(o.action)&&windows.some(w=>w.id===o.id))return {action:o.action,id:o.id};
 }catch{/* Invalid model output cannot operate a window. */}
 return null;
}
