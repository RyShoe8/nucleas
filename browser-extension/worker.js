import {validPacket,originPattern,listingFieldGroups} from './packet.js';
import {fillPrepared} from './fill.js';
const TTL=30*60*1000;
const taskKey=id=>'task:'+id;
const pauseKey=id=>'takeover:'+id;
async function stored(key){const data=(await chrome.storage.session.get(key))[key];if(!data||data.expiresAt<Date.now()){await chrome.storage.session.remove(key);return null;}return data;}
// Best effort only. Reporting a tab must never reserve a send or delay a person.
// The server deduplicates reloads and repeated takeovers by handoff ID.
async function reportActivity(task,event){
  if(!task.packet.execute || !task.packet.executionToken || task.sent)return;
  await fetch('https://nucleas.app/api/public/browser-fill',{
    method:'POST',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({token:task.packet.executionToken,event}),signal:AbortSignal.timeout(5000)
  });
}
async function fill(tabId){
  const task=await stored(taskKey(tabId));if(!task)throw Error('No prepared entry for this tab. Open it from Nucleas.');
  const tab=await chrome.tabs.get(tabId);
  if(new URL(tab.url).origin!==new URL(task.packet.url).origin)throw Error('This page is on another site. Return to the submission site to fill it.');
  if(!await chrome.permissions.contains({origins:[originPattern(task.packet)]}))throw Error('Allow this site from the Nucleas extension first.');
  const {executionToken, ...entry}=task.packet;
  const paused=!!await stored(pauseKey(tabId));
  const result=await chrome.scripting.executeScript({target:{tabId},func:fillPrepared,args:[entry,task.expiresAt,!!task.sent,paused,listingFieldGroups]});
  const report=result[0]?.result??{filled:0,message:'No readable page was found.'};
  if(result[0]?.result)void reportActivity(task,'opened').catch(()=>{});
  // Store reports separately so slow injections cannot overwrite a send reservation.
  await chrome.storage.session.set({['report:'+tabId]:{report,expiresAt:task.expiresAt}});
  await chrome.action.setBadgeText({tabId,text:String(report.filled||'')});return report;
}
async function launch(task){
  const tab=await chrome.tabs.create({url:'about:blank',active:true});
  await chrome.storage.session.set({[taskKey(tab.id)]:task});
  await chrome.tabs.update(tab.id,{url:task.packet.url});return {ok:true};
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  (async()=>{
    if(message?.type==='local-step')return localStep(message,sender);
    if(message?.type==='takeover'||message?.type==='assisted'){
      const id=sender.tab?.id;
      if(!id||sender.frameId!==0)return {ok:false};
      const task=await stored(taskKey(id));
      if(!task?.packet.execute||new URL(sender.url).origin!==new URL(task.packet.url).origin)return {ok:false};
      if(message.type==='assisted'){void reportActivity(task,'assisted').catch(()=>{});return {ok:true};}
      if(message.pause===true){
        await chrome.storage.session.set({[pauseKey(id)]:{expiresAt:task.expiresAt}});
        void reportActivity(task,'assisted').catch(()=>{});
      }
      else if(message.pause===false)await chrome.storage.session.remove(pauseKey(id));
      else return {ok:false};
      return {ok:true};
    }
    if(message?.type==='open'){
      if(sender.frameId!==0||!sender.url||new URL(sender.url).origin!=='https://nucleas.app'||new URL(sender.url).pathname!=='/desktop/form-fill/index.html'||!validPacket(message.packet))throw Error('Invalid Nucleas entry.');
      const task={packet:message.packet,expiresAt:Date.now()+TTL};
      if(await chrome.permissions.contains({origins:[originPattern(task.packet)]}))return launch(task);
      const id=crypto.randomUUID();await chrome.storage.session.set({['pending:'+id]:task});
      await chrome.tabs.create({url:chrome.runtime.getURL('panel.html')+'#'+id});return {ok:true,permissionNeeded:true};
    }
    if(!sender.url?.startsWith(chrome.runtime.getURL('')))throw Error('Invalid extension request.');
    if(message.type==='pending')return {task:await stored('pending:'+message.id)};
    if(message.type==='allow'){
      const key='pending:'+message.id,task=await stored(key);if(!task)throw Error('Entry expired. Open it again from Nucleas.');
      if(!await chrome.permissions.contains({origins:[originPattern(task.packet)]}))throw Error('Site permission was not granted.');
      await chrome.storage.session.remove(key);return launch(task);
    }
    if(message.type==='status'){
      const task=await stored(taskKey(message.tabId));
      if(task)task.report=(await stored('report:'+message.tabId))?.report;
      return {task};
    }
    if(message.type==='fill')return {report:await fill(message.tabId)};
    if(message.type==='clear'){
      await chrome.storage.session.remove([taskKey(message.tabId),'report:'+message.tabId,pauseKey(message.tabId)]);
      await chrome.scripting.executeScript({target:{tabId:message.tabId},func:()=>document.getElementById('nucleas-form-assistant')?.dispatchEvent(new CustomEvent('nucleas-forget'))}).catch(()=>{});
      await chrome.action.setBadgeText({tabId:message.tabId,text:''});return {ok:true};
    }
    throw Error('Unknown request.');
  })().then(reply,error=>reply({error:error.message}));return true;
});
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.status==='complete')void fill(id).catch(()=>chrome.action.setBadgeText({tabId:id,text:''}).catch(()=>{}));});
chrome.tabs.onRemoved.addListener(id=>void chrome.storage.session.remove([taskKey(id),'report:'+id,pauseKey(id)]));
chrome.runtime.onInstalled.addListener(async()=>{
  const tabs=await chrome.tabs.query({url:'https://nucleas.app/desktop/form-fill/index.html*'});
  for(const tab of tabs)await chrome.scripting.executeScript({target:{tabId:tab.id},files:['bridge.js']}).catch(()=>{});
});
chrome.alarms.create('expire-entries',{periodInMinutes:5});
chrome.alarms.onAlarm.addListener(async alarm=>{if(alarm.name!=='expire-entries')return;const entries=await chrome.storage.session.get(null);await chrome.storage.session.remove(Object.entries(entries).filter(([,value])=>value.expiresAt<Date.now()).map(([key])=>key));});

const activeSteps=new Set();
async function localStep(message,sender){
  const id=sender.tab?.id;
  if(!id||sender.frameId!==0||activeSteps.has(id))return {ok:false};
  activeSteps.add(id);
  try{
    const key=taskKey(id);
    const task=await stored(key);
    if(!task?.packet.execute||!task.packet.executionToken||new URL(sender.url).origin!==new URL(task.packet.url).origin)return {ok:false};
    const event=message.event;
    if(['advance','reserve'].includes(event) && await stored(pauseKey(id)))return {ok:false};
    if(event==='advance'){
      const route=String(message.route).slice(0,500);
      const visited=task.visited||[];
      if(task.sent||visited.includes(route)||visited.length>=6)return {ok:false};
      await chrome.storage.session.set({[key]:{...task,visited:[...visited,route]}});
      return {ok:true};
    }
    if(!['reserve','received','pending'].includes(event)||Boolean(task.sent)!==(event!=='reserve'))return {ok:false};
    const response=await fetch('https://nucleas.app/api/public/browser-fill',{
      method:'POST',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({token:task.packet.executionToken,event})
    });
    if(!response.ok||!(await response.json()).ok)return {ok:false};
    if(event==='reserve')await chrome.storage.session.set({[key]:{...task,sent:true}});
    else {
      await chrome.storage.session.remove(key);
      await chrome.action.setBadgeText({tabId:id,text:'OK'});
    }
    return {ok:true};
  }finally{activeSteps.delete(id);}
}
