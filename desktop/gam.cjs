const fs=require('node:fs'),path=require('node:path'),{fork}=require('node:child_process');
const {createHash,createPrivateKey}=require('node:crypto');
const {ORIGIN}=require('./policy.cjs');

function validate(name,args,config,network){
  if(!/^(catalog|gam_[a-z_]+)$/.test(name)||!args||typeof args!=='object'||Array.isArray(args))throw Error('Invalid tool request.');
  if(name.startsWith('gam_write_')&&!config.mode)throw Error('Writes are off.');
  if(name==='gam_write_apply'&&(!config.plan||args.plan_id!==config.plan))throw Error('Review a fresh plan in this window first.');
  const text=JSON.stringify(args);
  if(text.length>100000||/"(?:__proto__|constructor|prototype|__file)"\s*:/.test(text))throw Error('Unsupported arguments.');
  for(const match of text.matchAll(/networks\/(\d+)/g))if(match[1]!==network)throw Error('Wrong network.');
  if(args.network_code&&args.network_code!==network)throw Error('Wrong network.');
}
function worker(root,config,request,confirm){
  const {network,folder,key,mode,assets}=config;
  const env={ELECTRON_RUN_AS_NODE:'1',SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,
    GOOGLE_AD_MANAGER_NETWORK_CODE:network,GOOGLE_SERVICE_ACCOUNT_EMAIL:key.client_email,GOOGLE_PRIVATE_KEY:key.private_key,
    GAM_WRITE_ENABLED:String(!!mode),GAM_WRITE_CONFIRM:'client',GAM_WRITE_NETWORKS:network,
    GAM_WRITE_LOG:path.join(folder,'history.jsonl'),GAM_WRITE_AUDIT:'file:'+path.join(folder,'audit.jsonl'),
    ...(assets?{GAM_WRITE_ASSET_DIR:assets}:{}),
    ...(mode?.type==='production'?{GAM_WRITE_ALLOW_PRODUCTION:'true',GAM_WRITE_SCOPE_PREFIX:mode.prefix,
      GAM_WRITE_SCOPE_ADVERTISER:mode.advertiser,GAM_WRITE_SCOPE_AD_UNIT:mode.unit}:{})};
  return new Promise((resolve,reject)=>{
    const proc=fork(path.join(root,'dist','bridge.mjs'),[],{env,execArgv:[],cwd:folder,stdio:['ignore','ignore','ignore','ipc']});
    const timer=setTimeout(()=>finish(Error('GAM timed out. Check the write log before retrying.')),310000);
    let done=false,asked=false;
    function finish(error,data){
      if(done)return;
      done=true;clearTimeout(timer);
      if(proc.connected)proc.disconnect();
      proc.kill();
      if(error)reject(error);else resolve(data);
    }
    proc.on('error',()=>finish(Error('Ad Manager service unavailable.')));
    proc.on('exit',()=>finish(Error('GAM stopped. Check the log before repeating a change.')));
    proc.on('message',async msg=>{
      if(msg.message){
        if(asked||request.name!=='gam_write_apply')return finish(Error('Unexpected approval request.'));
        asked=true;
        const answer=await confirm(String(msg.message)).catch(()=>false);
        if(!done&&proc.connected)proc.send(answer===true);
      }else finish(msg.error?Error(msg.error):null,msg.data);
    });
    proc.send({...request,network,test:mode?.type==='test'});
  });
}
function installGam({app,ipcMain,dialog,allowed}){
  const sessions=new WeakMap(),busy=new WeakSet(),prompts=new Map();

  ipcMain.handle('gam:request',async(event,req)=>{
    const root=app.isPackaged?path.join(process.resourcesPath,'gam'):path.resolve(__dirname,'../vendor/gam/runtime');
    const sender=event.sender;
    if(!allowed(event))throw Error('Unavailable.');
    if(req?.type==='prompt'&&typeof req.question==='string'){
      const token=require('node:crypto').randomUUID();
      prompts.set(token,req.question.slice(0,1200));
      setTimeout(()=>prompts.delete(token),60000).unref();
      return token;
    }
    if(req?.type==='consume'){
      const question=prompts.get(req.token);
      prompts.delete(req.token);
      return question||'';
    }
    if(!/^([a-f0-9]{24})$/.test(req?.company)||busy.has(sender))throw Error('Ad Manager unavailable or busy.');
    busy.add(sender);
    try{
      const access=async()=>{
        if(sender.isDestroyed()||!allowed(event))throw Error('Window closed.');
        const res=await sender.session.fetch(ORIGIN+'/api/os/gam?company='+req.company,{credentials:'include',cache:'no-store',redirect:'error'});
        if(!res.ok)throw Error('Manager access and an active company Ad Manager connection are required.');
        const a=await res.json();
        if(!/^\d+$/.test(a.network)||!a.scope)throw Error('Network unavailable.');
        return a;
      };
      const {scope,network,company}=await access();
      const matches=async()=>{const fresh=await access();return fresh.scope===scope&&fresh.network===network;};
      const approve=async(message,detail)=> (await dialog.showMessageBox({type:'warning',title:'Nucleas · '+company+' · GAM '+network,
        message,detail,buttons:['Cancel','Approve'],defaultId:0,cancelId:0})).response===1&&await matches();
      let config=sessions.get(sender);
      if(config?.scope!==scope||config?.network!==network||req.type==='disconnect'){sessions.delete(sender);config=null;}
      if(req.type==='connect'){
        const file=await dialog.showOpenDialog({title:'GAM '+network+' · select service account JSON for this window',properties:['openFile'],filters:[{name:'Service account',extensions:['json']}]});
        if(file.canceled)return null;
        let key;
        try{
          if(fs.statSync(file.filePaths[0]).size>32768)throw Error();
          const raw=JSON.parse(fs.readFileSync(file.filePaths[0],'utf8'));
          if(raw.type!=='service_account'||!/^[-\w.]+@[-\w.]+\.gserviceaccount\.com$/.test(raw.client_email)||createPrivateKey(raw.private_key).asymmetricKeyType!=='rsa')throw Error();
          key={client_email:raw.client_email,private_key:raw.private_key};
        }catch{throw Error('Choose a valid Google service account JSON file.');}
        const folder=path.join(app.getPath('userData'),'gam',createHash('sha256').update(scope+':'+network+':'+key.client_email).digest('hex'));
        fs.mkdirSync(folder,{recursive:true});
        config={scope,network,key,folder};
        if(!await approve('Connect for network-wide access?',key.client_email+' will be used on this PC for this window. Write tools start disabled.'))return null;
        const info=await worker(root,config,{name:'gam_network_info',args:{}});
        if(String(info.network.networkCode)!==network||!await matches())throw Error('Network changed.');
        config.test=info.network.isTestNetwork===true;
        sessions.set(sender,config);
        sender.once('did-start-navigation',()=>sessions.delete(sender));
      }
      if(!config)return {network};
      if(req.type==='writes'){
        const mode=req.mode;
        if(mode){
          if(config.test?mode.type!=='test':mode.type!=='production'||!/^\d+$/.test(mode.advertiser)||!/^\d+$/.test(mode.unit)||!/^[-a-zA-Z0-9_ ]{3,64}$/.test(mode.prefix)||!mode.prefix.trim())throw Error('Invalid write scope.');
          if(!await approve('Enable reviewed changes for this window?',config.test?'Test network only.':'Production sandbox · advertiser '+mode.advertiser+' · ad unit '+mode.unit+' · prefix '+mode.prefix))return null;
        }
        config.mode=mode;config.plan=null;config.assets=null;
      }
      if(req.type==='assets'&&config.mode){
        const folder=await dialog.showOpenDialog({title:'Select a dedicated folder of approved creative assets',properties:['openDirectory']});
        if(!folder.canceled)config.assets=folder.filePaths[0];
      }
      if(req.type==='call'){
        const {name,args}=req;
        validate(name,args,config,network);
        if(['gam_write_apply','gam_write_plan','gam_write_revert'].includes(name))config.plan=null;
        const result=await worker(root,config,{name,args},message=>approve('Apply this exact change to '+company+'?',message));
        if(!await matches())throw Error('Session changed. Check history.');
        if(['gam_write_plan','gam_write_revert'].includes(name)&&result.planId)config.plan=result.planId;
        return result;
      }
      return {network,test:config.test,connected:true,writes:!!config.mode,assets:!!config.assets,tools:await worker(root,config,{name:'catalog'})};
    }finally{busy.delete(sender);}
  });
}
module.exports={installGam,validate,worker};
