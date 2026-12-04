function listWindows(windows) {
 return [...windows].filter(([key,w])=>!w.isDestroyed()&&!key.includes('background')).map(([id,w])=>({id,moduleId:id.split(':')[0],title:w.getTitle().slice(0,200),minimized:w.isMinimized(),active:w.isFocused()}));
}
async function controlWindow(windows,id,action){
 if(typeof id!=='string'||!['close','minimize','restore'].includes(action))return {ok:false,message:'Invalid window command.'};
 const win=windows.get(id);if(!win||win.isDestroyed())return {ok:false,message:'That window is no longer open.'};
 if(action==='close'){
  return new Promise(resolve=>{
   const done=()=>{clearTimeout(timer);resolve({ok:true});};
   const timer=setTimeout(()=>{win.removeListener('closed',done);resolve({ok:false,message:'The window is waiting for confirmation or could not close.'});},1200);
   win.once('closed',done);win.close();
  });
 }
 if(action==='minimize'){win.minimize();return {ok:win.isMinimized()};}
 if(win.isMinimized())win.restore();win.show();win.focus();return {ok:true};
}
module.exports={listWindows,controlWindow};
