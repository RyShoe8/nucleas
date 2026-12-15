import {originPattern} from './packet.js';
const status=document.getElementById('status'),action=document.getElementById('action'),clear=document.getElementById('clear');
const pending=location.hash.slice(1);let task,tabId;
const call=async message=>{const reply=await chrome.runtime.sendMessage(message);if(reply.error)throw Error(reply.error);return reply;};
try{
  if(pending)({task}=await call({type:'pending',id:pending}));
  else {const [tab]=await chrome.tabs.query({active:true,currentWindow:true});tabId=tab?.id;({task}=await call({type:'status',tabId}));}
  if(!task)throw Error('Open a prepared entry from Nucleas using “Fill in my browser”.');
  status.textContent=pending?`${task.packet.title} → ${new URL(task.packet.url).hostname}. Allow access to this site to fill its forms.`:`${task.packet.title} · ${task.report?.filled??0} fields filled on this step.`;
  action.hidden=false;action.textContent=pending?'Allow site & open filled form':'Fill this step';clear.hidden=!!pending;
  document.getElementById('fields').hidden=false;
  for(const field of task.packet.fields){const article=document.createElement('article'),title=document.createElement('strong'),text=document.createElement('p'),copy=document.createElement('button');title.textContent=field.label;text.textContent=field.value;copy.textContent='Copy';copy.onclick=async()=>{try{await navigator.clipboard.writeText(field.value);copy.textContent='Copied';}catch{status.textContent='Select the field text and copy it manually.';}};article.append(title,copy,text);document.getElementById('values').append(article);}
}catch(error){status.textContent=error.message;}
action.onclick=async()=>{
  action.disabled=true;
  try{
    if(pending){
      // This permission request must remain directly in the click handler.
      if(!await chrome.permissions.request({origins:[originPattern(task.packet)]}))throw Error('Site access was not granted. Nothing was filled.');
      await call({type:'allow',id:pending});status.textContent=task.packet.execute?'Nucleas is working in the directory tab.':'Opened in your browser. Review the filled form before submitting.';action.hidden=true;
    }else{const {report}=await call({type:'fill',tabId});status.textContent=`${report.filled} fields filled. ${report.missing?.length??0} fields need checking.`;}
  }catch(error){status.textContent=error.message;}finally{action.disabled=false;}
};
clear.onclick=async()=>{try{await call({type:'clear',tabId});status.textContent='Prepared entry removed from the extension. Website fields were left as they are.';action.hidden=true;clear.hidden=true;document.getElementById('fields').hidden=true;}catch(error){status.textContent=error.message;}};
