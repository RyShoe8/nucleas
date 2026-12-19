const {execFile}=require('node:child_process');
const path=require('node:path');

function nativeRequest(exe,request,signal){
  return new Promise((resolve,reject)=>{
    const child=execFile(exe,[],{signal,windowsHide:true,timeout:['act','manual','preview','point'].includes(request.mode)?90000:12000,maxBuffer:2*1024*1024},(error,out)=>{
      if(error)return reject(Error('The selected app did not respond. Check its current state.'));
      try{
        const value=JSON.parse(out);
        if(value.error)throw Error();
        resolve(value);
      }catch{reject(Error('Window changed or unavailable. Refresh before continuing.'))}
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(request));
  });
}

function createOperator({choose,run,confirmNavigation=async()=>false,clock=Date.now}){
  const sessions=new WeakMap(), owners=new Map();
  const stop=sender=>{sessions.get(sender)?.controller.abort();sessions.delete(sender)};
  return async(sender,msg)=>{
    if(msg?.mode==='stop'){stop(sender);return {stopped:true}}
    let session=sessions.get(sender);
    if(msg?.mode==='pick'){
      if(session?.busy)throw Error('Finish the current step.');
      stop(sender);
      session={controller:new AbortController(),expires:clock()+600000};
      sessions.set(sender,session);
      const dispose=()=>stop(sender);
      sender.once('destroyed',dispose);
      sender.once('did-start-navigation',dispose);
      session.controller.signal.addEventListener('abort',()=>{
        sender.removeListener('destroyed',dispose);
        sender.removeListener('did-start-navigation',dispose);
      });
    }
    if(!session||session.expires<=clock()||session.busy)throw Error('Select a window or wait for the current action.');
    const {signal}=session.controller;
    session.busy=true;
    try{
      if(msg.mode==='pick'){
        const windows=await run({mode:'list'},signal);
        if(signal.aborted)return;
        const picked=await choose(sender,windows);
        if(signal.aborted||!picked||!windows.includes(picked)){stop(sender);return {stopped:true}}
        const key=picked.pid+':'+picked.key;
        const owner=owners.get(key);
        if(owner&&owner.expires>clock()){stop(sender);throw Error('Another employee is using this window. Finish or stop that session first.')}
        owners.set(key,session);
        signal.addEventListener('abort',()=>{if(owners.get(key)===session)owners.delete(key)},{once:true});
        session.picked=picked;
      }
      if(!session.picked)throw Error('No selected window.');
      const {pid,key:window,name}=session.picked;
      if(msg.mode==='preview'){
        session.remaining=0;session.visual=null;
        const result=await run({mode:'preview',pid,window},signal);
        if(signal.aborted||result.cancelled)return {cancelled:true};
        session.visual={key:result.key,expires:clock()+90000};
        return {image:result.image};
      }
      const visual=session.visual;
      session.visual=null;
      if(msg.mode==='manual'){
        session.remaining=0;session.frame=null;
        const result=await run({mode:'manual',pid,window},signal);
        if(signal.aborted)return;
        return result.cancelled?{cancelled:true}:{dispatched:true};
      }
      if(msg.mode==='point'){
        const {action,x,y,toX=0,toY=0}=msg;
        if(!visual||clock()>=visual.expires||!['click','doubleClick','rightClick','drag','scrollDown','scrollUp'].includes(action)||
            ![x,y,toX,toY].every(n=>Number.isInteger(n)&&n>=0&&n<1000)||action==='drag'&&(msg.toX==null||msg.toY==null))
          throw Error('Request a fresh visual suggestion.');
        session.frame=null;
        const result=await run({mode:'point',pid,window,layout:visual.key,action,x,y,toX,toY},signal);
        if(signal.aborted)return;
        if(result.cancelled)return {cancelled:true};
        return {dispatched:true};
      }
      if(msg.mode==='navigate'){
        session.remaining=0;
        if(!session.frame||!await confirmNavigation(sender,name)||signal.aborted)return {cancelled:true};
        const fresh=await run({mode:'inspect',pid,window},signal);
        if(signal.aborted||fresh.layout!==session.frame.layout)return {cancelled:true};
        session.frame=fresh;
        session.remaining=3;
        session.until=clock()+60000;
        return session.frame;
      }
      if(msg.mode==='act'){
        const frame=session.frame;
        const control=frame?.controls.find(c=>c.id===msg.id);
        if(!control?.ops.includes(msg.action)||msg.layout!==frame.layout||session.last===frame.layout+'|'+msg.id+'|'+msg.action)
          throw Error('Control unavailable or already attempted. Check the current window.');
        const navigate=msg.navigate===true;
        if(navigate){
          if(!['expand','up','down'].includes(msg.action)||!(session.remaining>0)||clock()>=session.until)throw Error('Navigation approval expired.');
          session.remaining--;
        }else session.remaining=0;
        session.frame=null;
        const value=['fill','replace'].includes(msg.action)&&typeof msg.value==='string'?msg.value:undefined;
        const result=await run({mode:'act',pid,window,id:control.id,layout:frame.layout,action:msg.action,navigate,value,inputTick:frame.inputTick},signal);
        if(result.interrupted){session.remaining=0;return {cancelled:true,interrupted:true}}
        if(result.cancelled){session.frame=frame;return {cancelled:true}}
        session.last=frame.layout+'|'+msg.id+'|'+msg.action;
        await new Promise(r=>setTimeout(r,350));
      }else if(!['pick','inspect'].includes(msg.mode))throw Error('Unknown command.');
      if(signal.aborted)return;
      const frame=await run({mode:'inspect',pid,window},signal).catch(error=>{
        if(msg.mode==='act')throw Error('Action sent. The window changed. Check it before repeating the action and select the current window.');
        throw error;
      });
      if(signal.aborted)return;
      session.frame=frame;
      return {...frame,name,changed:msg.mode==='act'?msg.layout!==frame.layout:undefined};
    }finally{session.busy=false}
  };
}
function installOperator({ipcMain,BrowserWindow,Menu,app,allowed}){
  if(process.platform!=='win32')return;
  const exe=app.isPackaged&&process.resourcesPath?path.join(process.resourcesPath,'native/Operator.exe'):path.join(__dirname,'native/bin/Operator.exe');
  const operator=createOperator({confirmNavigation:async(sender,name)=>{
    const {dialog}=require('electron');
    const result=await dialog.showMessageBox(BrowserWindow.fromWebContents(sender),{
      message:'Allow up to three navigation steps in '+name+'?',detail:'For one minute Nucleas can expand controls or scroll in this window. Any other action requires a separate confirmation.',
      buttons:['Cancel','Allow navigation'],defaultId:0,cancelId:0});
    return result.response===1;
  },run:(req,signal)=>nativeRequest(exe,req,signal),
    choose:(sender,windows)=>new Promise(resolve=>{
      if(!windows.length)throw Error('Open a supported application first.');
      const menu=Menu.buildFromTemplate([{label:'Share controls from one window',enabled:false},...windows.map(w=>({label:w.name.replaceAll('&','&&'),click:()=>resolve(w)}))]);
      menu.popup({window:BrowserWindow.fromWebContents(sender),callback:()=>setImmediate(()=>resolve(null))});
    })});
  ipcMain.handle('operator:request',(event,request)=>{
    if(!allowed(event))throw Error('Not allowed');
    return operator(event.sender,request);
  });
}
module.exports={createOperator,installOperator};
