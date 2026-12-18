/* Nucleas 3D office: organic floor, company rooms, team pods, management suite, commons with
   recreation, a town hall; rigged people who walk a nav grid, sit, meet and play. */
(function(){
const O={};window.Office=O;O.init=()=>false;O.active=()=>{};
if(typeof THREE==='undefined')return;
const T=THREE;if(T.ColorManagement)T.ColorManagement.legacyMode=false;
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
let R,scene,cam,host,canvas,hemi,sun,on=false,need=true,raf=0,last=0,clock=0;
function generator(seed){
 return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
}
const grain=generator(417);
const picks=[],agents={},spots={},hooks={};
const mats=new Map();
const mat=(c,o)=>{const k=c+JSON.stringify(o||{});if(!mats.has(k))mats.set(k,new T.MeshStandardMaterial(Object.assign({color:c,roughness:.8},o||{})));return mats.get(k)};
const box=(w,h,d,m,x,y,z,o={})=>{const g=new T.Mesh(new T.BoxGeometry(w,h,d),typeof m==='string'?mat(m):m);g.position.set(x,y,z);g.castShadow=o.cast!==false;g.receiveShadow=true;if(o.ry)g.rotation.y=o.ry;(o.to||scene).add(g);return g};
const cyl=(rt,rb,h,m,x,y,z,o={})=>{const g=new T.Mesh(new T.CylinderGeometry(rt,rb,h,o.seg||24),typeof m==='string'?mat(m):m);g.position.set(x,y,z);g.castShadow=o.cast!==false;g.receiveShadow=true;(o.to||scene).add(g);return g};
const sph=(r,m,x,y,z,o={})=>{const g=new T.Mesh(new T.SphereGeometry(r,o.w||18,o.h||12),typeof m==='string'?mat(m):m);g.position.set(x,y,z);g.castShadow=true;(o.to||scene).add(g);return g};
const pick=(o,data)=>{o.traverse(c=>{if(c.isMesh){c.userData.pick=data;picks.push(c)}})};
function tex(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);const t=new T.CanvasTexture(c);t.encoding=T.sRGBEncoding;t.anisotropy=4;return t}
function sign(text,sub,bg,fg,w=3.2,h=.9){const t=tex(640,180,(c,W,H)=>{c.fillStyle=bg;c.fillRect(0,0,W,H);c.fillStyle=fg;c.font='700 74px Geist, system-ui, sans-serif';c.textBaseline='middle';c.fillText(text,36,sub?70:H/2);if(sub){c.globalAlpha=.75;c.font='500 34px Geist, system-ui, sans-serif';c.fillText(sub,38,136)}});return new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshStandardMaterial({map:t,roughness:.6}))}
/* ---------- nav grid ---------- */
const G={x0:-32,z0:-24,cell:.5,w:128,h:96};let grid;
function block(x0,z0,x1,z1,pad=.3){if(x0>x1)[x0,x1]=[x1,x0];if(z0>z1)[z0,z1]=[z1,z0];for(let i=Math.floor((x0-pad-G.x0)/G.cell);i<=Math.ceil((x1+pad-G.x0)/G.cell);i++)for(let j=Math.floor((z0-pad-G.z0)/G.cell);j<=Math.ceil((z1+pad-G.z0)/G.cell);j++)if(i>=0&&j>=0&&i<G.w&&j<G.h)grid[j*G.w+i]=1}
const cellOf=(x,z)=>[Math.max(0,Math.min(G.w-1,Math.round((x-G.x0)/G.cell))),Math.max(0,Math.min(G.h-1,Math.round((z-G.z0)/G.cell)))];
const free=(i,j)=>i>=0&&j>=0&&i<G.w&&j<G.h&&!grid[j*G.w+i];
function nearestFree(i,j){if(free(i,j))return[i,j];for(let r=1;r<12;r++)for(let a=-r;a<=r;a++)for(const [di,dj] of[[a,-r],[a,r],[-r,a],[r,a]])if(free(i+di,j+dj))return[i+di,j+dj];return[i,j]}
function los(a,b){const [x0,z0]=a,[x1,z1]=b,d=Math.hypot(x1-x0,z1-z0),n=Math.ceil(d/(G.cell*.5));for(let k=1;k<n;k++){const t=k/n,[i,j]=cellOf(x0+(x1-x0)*t,z0+(z1-z0)*t);if(!free(i,j))return false}return true}
function path(from,to){
 const [si,sj]=nearestFree(...cellOf(from.x,from.z)),[ti,tj]=nearestFree(...cellOf(to.x,to.z));
 const N=G.w*G.h,gs=new Float32Array(N).fill(1e9),came=new Int32Array(N).fill(-1),closed=new Uint8Array(N);
 const open=[[0,sj*G.w+si]];gs[sj*G.w+si]=0;const goal=tj*G.w+ti;const h=(k)=>{const i=k%G.w,j=(k/G.w)|0,dx=Math.abs(i-ti),dz=Math.abs(j-tj);return Math.max(dx,dz)+.414*Math.min(dx,dz)};
 let iter=0;
 while(open.length&&iter++<40000){let bi=0;for(let k=1;k<open.length;k++)if(open[k][0]<open[bi][0])bi=k;const [,cur]=open.splice(bi,1)[0];if(cur===goal)break;if(closed[cur])continue;closed[cur]=1;const ci=cur%G.w,cj=(cur/G.w)|0;
  for(let di=-1;di<=1;di++)for(let dj=-1;dj<=1;dj++){if(!di&&!dj)continue;const ni=ci+di,nj=cj+dj;if(!free(ni,nj))continue;if(di&&dj&&(!free(ci+di,cj)||!free(ci,cj+dj)))continue;const nk=nj*G.w+ni,g=gs[cur]+(di&&dj?1.414:1);if(g<gs[nk]){gs[nk]=g;came[nk]=cur;open.push([g+h(nk),nk])}}}
 if(came[goal]<0&&goal!==sj*G.w+si)return[[to.x,to.z]];
 const pts=[];for(let k=goal;k>=0;k=came[k]){pts.push([G.x0+(k%G.w)*G.cell,G.z0+((k/G.w)|0)*G.cell]);if(k===sj*G.w+si)break}pts.reverse();
 const out=[[from.x,from.z]];let a=0;while(a<pts.length-1){let b=pts.length-1;while(b>a+1&&!los(out[out.length-1],pts[b]))b--;out.push(pts[b]);a=b}out.push([to.x,to.z]);return out}
/* ---------- props ---------- */
function plant(x,z,s=1,kind=0){const g=new T.Group();g.position.set(x,0,z);scene.add(g);
 cyl(.32*s,.26*s,.55*s,mat(['#e9e4da','#2f3236','#c98a5e'][kind%3]),0,.27*s,0,{to:g});
 const leaf=mat(['#3f7d4a','#4f8f3a','#2f6b45'][kind%3],{flatShading:true,roughness:.9});
 if(kind%3===1){for(let i=0;i<7;i++){const c=new T.Mesh(new T.ConeGeometry(.08*s,1.3*s,5),leaf);c.position.set(Math.cos(i)*.12*s,1.1*s,Math.sin(i)*.12*s);c.rotation.set(Math.sin(i)*.25,0,Math.cos(i)*.25);c.castShadow=true;g.add(c)}}
 else{for(let i=0;i<4;i++){const l=new T.Mesh(new T.IcosahedronGeometry((.55-.08*i)*s,0),leaf);l.position.set(Math.sin(i*2.1)*.2*s,(1+.35*i)*s,Math.cos(i*2.1)*.2*s);l.castShadow=true;g.add(l)}}
 block(x-.35*s,z-.35*s,x+.35*s,z+.35*s,.1);return g}
function lamp(x,z,y=4.6,c='#2b2f33'){cyl(.01,.01,6-y,c,x,y+(6-y)/2,z,{cast:false});const sh=cyl(.18,.45,.35,c,x,y,z,{cast:false});const bulb=sph(.14,new T.MeshBasicMaterial({color:0xfff1d0}),x,y-.15,z);bulb.castShadow=false}
function chair(x,z,ry,c='#2b2f33'){const g=new T.Group();g.position.set(x,0,z);g.rotation.y=ry;scene.add(g);box(.62,.1,.58,c,0,.44,0,{to:g});box(.62,.62,.08,c,0,.78,-.27,{to:g});cyl(.04,.04,.4,'#555',0,.22,0,{to:g});cyl(.26,.26,.04,'#555',0,.03,0,{to:g,seg:5});return g}
function desk(x,z,ry,o={}){const g=new T.Group();g.position.set(x,0,z);g.rotation.y=ry;scene.add(g);
 box(1.9,.08,.9,mat('#c9a37c',{roughness:.55}),0,.76,0,{to:g});for(const s of[-1,1])box(.06,.74,.8,'#2b2f33',s*.88,.37,0,{to:g});
 box(1.05,.62,.05,'#1e2124',0,1.2,.25,{to:g});box(.08,.3,.08,'#1e2124',0,.92,.25,{to:g});
 const scr=new T.Mesh(new T.PlaneGeometry(.98,.55),new T.MeshBasicMaterial({color:0xffffff}));scr.position.set(0,1.2,.22);scr.rotation.y=Math.PI;g.add(scr);
 box(.6,.03,.2,'#e6e2da',0,.81,-.1,{to:g});if(o.mug)cyl(.05,.05,.11,o.mug,.6,.86,-.1,{to:g});
 const wp=new T.Vector3(0,0,0).applyMatrix4(g.matrixWorld);g.updateMatrixWorld();
 const corners=[[-1,-.5],[1,-.5],[1,.5],[-1,.5]].map(([a,b])=>new T.Vector3(a,0,b).applyMatrix4(g.matrixWorld));block(Math.min(...corners.map(c=>c.x)),Math.min(...corners.map(c=>c.z)),Math.max(...corners.map(c=>c.x)),Math.max(...corners.map(c=>c.z)),.15);
 return {g,scr}}
function arcWall(cx,cz,r,a0,a1,h,m){const pts=[];for(let i=0;i<=24;i++){const a=a0+(a1-a0)*i/24;pts.push(new T.Vector3(cx+Math.cos(a)*r,h/2,cz+Math.sin(a)*r))}
 const curve=new T.CatmullRomCurve3(pts);const g=new T.Mesh(new T.TubeGeometry(curve,48,.22,8,false),m);g.scale.y=1;g.castShadow=true;g.receiveShadow=true;scene.add(g);
 pts.forEach((p,i)=>{if(i%2===0)block(p.x-.2,p.z-.2,p.x+.2,p.z+.2,.15)});return g}
/* ---------- build ---------- */
let D,screens={};
O.init=(el,data,h)=>{
 D=data;Object.assign(hooks,h);host=el;
 if(typeof THREE==='undefined')return false;
 canvas=document.createElement('canvas');host.prepend(canvas);canvas.setAttribute('aria-label','3D office. Use the name tags or the rail to open a team, a company or a desk.');
 R=new T.WebGLRenderer({canvas,antialias:true});R.setPixelRatio(Math.min(devicePixelRatio,2));R.shadowMap.enabled=true;R.shadowMap.type=T.PCFSoftShadowMap;R.outputEncoding=T.sRGBEncoding;R.toneMapping=T.ACESFilmicToneMapping;R.toneMappingExposure=1.08;
 scene=new T.Scene();cam=new T.PerspectiveCamera(30,1,.5,400);
 hemi=new T.HemisphereLight(0xfff8ee,0x7a6e60,.75);scene.add(hemi);
 sun=new T.DirectionalLight(0xfff0dc,1.35);sun.position.set(-26,46,30);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-40,right:40,top:34,bottom:-34,near:1,far:120});sun.shadow.bias=-.0004;sun.shadow.normalBias=.02;scene.add(sun);
 const fill=new T.DirectionalLight(0xcfe3ff,.35);fill.position.set(30,16,-20);scene.add(fill);
 grid=new Uint8Array(G.w*G.h);
 // floor: warm planks with a concrete promenade
 const wood=tex(1024,1024,(c,W,H)=>{for(let r=0;r<16;r++)for(let k=0;k<4;k++){const off=(r%2)*128;const v=200+((r*37+k*91)%30);c.fillStyle=`rgb(${v},${v-34},${v-74})`;c.fillRect(k*256+off-256,r*64,256,64);c.fillRect(k*256+off,r*64,256,64);c.strokeStyle='rgba(80,50,30,.18)';c.strokeRect(k*256+off,r*64,256,64)}for(let i=0;i<900;i++){c.fillStyle=`rgba(90,60,30,${grain()*.05})`;c.fillRect(grain()*W,grain()*H,grain()*120,1)}});
 wood.wrapS=wood.wrapT=T.RepeatWrapping;wood.repeat.set(8,6);
 const floor=new T.Mesh(new T.BoxGeometry(64,.4,48),new T.MeshStandardMaterial({map:wood,roughness:.7}));floor.position.y=-.2;floor.receiveShadow=true;scene.add(floor);
 const walk=new T.Mesh(new T.PlaneGeometry(64,3.2),mat('#d8d2c6',{roughness:.95}));walk.rotation.x=-Math.PI/2;walk.position.set(0,.01,-12.6);walk.receiveShadow=true;scene.add(walk);
 const walk2=new T.Mesh(new T.PlaneGeometry(3,40),mat('#d8d2c6',{roughness:.95}));walk2.rotation.x=-Math.PI/2;walk2.position.set(8.4,.012,2);walk2.receiveShadow=true;scene.add(walk2);
 // shell walls with windows
 const wallM=mat('#f1ede6',{roughness:.9});box(64,7,.4,wallM,0,3.5,-24.2,{cast:false});box(.4,7,48,wallM,-32.2,3.5,0,{cast:false});box(.4,3,48,wallM,32.2,1.5,0,{cast:false});
 const glassSky=new T.MeshBasicMaterial({color:0xcfe7f5});for(let i=0;i<6;i++)box(.08,3.4,5,glassSky,-31.95,3.6,-19+i*7.6,{cast:false});
 block(-33,-25,33,-24);block(-33,-25,-32,25);block(32,-25,33,25);
 companies();pods();management();commons();townhall();reception();
 [[-30,-11],[-30,10],[-18,-12],[6,-11.5],[30,-12.5],[-30,22],[6,22],[30,2.5]].forEach((p,i)=>plant(p[0],p[1],1.1+(i%3)*.15,i));
 people();
 // interaction
 setupInput();
 const observer=new ResizeObserver(resize);observer.observe(host);resize();
 const media=matchMedia('(prefers-color-scheme: dark)'),changes=new MutationObserver(theme);
 theme();media.addEventListener('change',theme);changes.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 O.dispose=()=>{
  on=false;cancelAnimationFrame(raf);observer.disconnect();changes.disconnect();media.removeEventListener('change',theme);
  const resources=new Set();
  scene.traverse(o=>{if(o.geometry)resources.add(o.geometry);for(const m of [].concat(o.material||[])){resources.add(m);if(m.map)resources.add(m.map)}});
  resources.forEach(resource=>resource.dispose());R.dispose();canvas.remove();
 };
 return true};
function theme(){const t=document.documentElement.dataset.theme,dark=t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches;scene.background=new T.Color(dark?0x0e1110:0xe5e2da);scene.fog=new T.Fog(dark?0x0e1110:0xe5e2da,110,190);hemi.intensity=dark?.5:.75;sun.intensity=dark?1.0:1.35;R.toneMappingExposure=dark?.95:1.08;need=true}
/* two meeting rooms and a brand showcase along the back wall */
O.brand={};
function companies(){
 const glass=new T.MeshStandardMaterial({color:0xffffff,transparent:true,opacity:.16,roughness:.05});
 const room=(key,name,sub,x,W,col,seatsN)=>{const z=-19.6,g=new T.Group();scene.add(g);
  const fl=new T.Mesh(new T.PlaneGeometry(W,8.6),mat('#ece6dc',{roughness:.95}));fl.rotation.x=-Math.PI/2;fl.position.set(x,.015,z);fl.receiveShadow=true;g.add(fl);
  const rugM=new T.Mesh(new T.PlaneGeometry(W*.7,5.6),mat(new T.Color(col).lerp(new T.Color('#f3efe8'),.7).getStyle(),{roughness:1}));rugM.rotation.x=-Math.PI/2;rugM.position.set(x,.02,z+.4);rugM.receiveShadow=true;g.add(rugM);
  box(W,6.2,.15,mat('#f1ece4',{roughness:.9}),x,3.1,-23.9,{cast:false,to:g});
  for(const s of[-1,1]){box(.1,2.6,8.6,glass,x+s*W/2,1.3,z,{cast:false,to:g});box(.12,.08,8.6,'#2b2f33',x+s*W/2,2.6,z,{to:g});block(x+s*W/2,-24,x+s*W/2,-15.3,.15)}
  const side=(W-2.6)/2;for(const s of[-1,1]){box(side,2.6,.1,glass,x+s*(1.3+side/2),1.3,-15.3,{cast:false,to:g});box(side,.08,.12,'#2b2f33',x+s*(1.3+side/2),2.6,-15.3,{to:g});block(x+s*1.35,-15.35,x+s*(W/2),-15.25,.15)}
  const sg=sign(name,sub,'#2b2f33','#ffffff',3.6,1);sg.position.set(x-W/2+2.3,4.1,-23.78);g.add(sg);
  // wall screen showing the shared work in a meeting
  const scrT=tex(512,300,(c,Wd,H)=>{c.fillStyle='#14181b';c.fillRect(0,0,Wd,H);c.fillStyle='#9aa49d';c.font='500 28px Geist, sans-serif';c.fillText(name+' · free',28,52);c.fillStyle='#eef2ef';c.font='700 40px Geist, sans-serif';c.fillText('Book from any desk,',28,150);c.fillText('team or company',28,200)});
  box(3.6,2.1,.08,'#111',x+W/2-2.6,3,-23.8,{to:g});const sc=new T.Mesh(new T.PlaneGeometry(3.45,1.95),new T.MeshBasicMaterial({map:scrT}));sc.position.set(x+W/2-2.6,3,-23.75);g.add(sc);screens['room-'+key]={m:sc,t:scrT};
  const seats=[];
  if(seatsN>6){// long boardroom table
   box(5.6,.08,1.7,mat('#cfae86',{roughness:.45}),x,.76,z+.4,{to:g});for(const s of[-2.2,2.2])box(.12,.72,1.2,'#2b2f33',x+s,.36,z+.4,{to:g});block(x-2.9,z-.5,x+2.9,z+1.3,.1);
   for(let k=0;k<seatsN;k++){const side=k<seatsN/2?-1:1,i=k%(seatsN/2),sx=x-2.1+i*(4.2/(seatsN/2-1)),sz=z+.4+side*1.35;chair(sx,sz,side<0?0:Math.PI);seats.push({x:sx,z:sz,ry:side<0?0:Math.PI,clip:k%2?'listenSit':'talkSit'})}
  }else{cyl(1.5,1.5,.08,mat('#cfae86',{roughness:.5}),x,.76,z+.4,{to:g,seg:40});cyl(.18,.35,.72,'#2b2f33',x,.36,z+.4,{to:g});block(x-1.4,z-1,x+1.4,z+1.8,.1);
   for(let k=0;k<seatsN;k++){const a=k/seatsN*Math.PI*2+Math.PI/6,sx=x+Math.cos(a)*2.15,sz=z+.4+Math.sin(a)*2.15;chair(sx,sz,Math.atan2(x-sx,z+.4-sz)+Math.PI);seats.push({x:sx,z:sz,ry:Math.atan2(x-sx,z+.4-sz),clip:k%2?'listenSit':'talkSit'})}}
  spots['room-'+key]=seats;lamp(x-1.4,z+.4,3.4);lamp(x+1.4,z+.4,3.4);
  // plants in the corners
  for(const s of[-1,1]){cyl(.3,.24,.6,'#d9d2c6',x+s*(W/2-.8),.3,-23,{to:g});sph(.5,mat('#4f8a55',{roughness:1}),x+s*(W/2-.8),1,-23,{to:g});block(x+s*(W/2-.8)-.4,-23.4,x+s*(W/2-.8)+.4,-22.6,.1)}
  const hit=new T.Mesh(new T.BoxGeometry(W,3,8.6),new T.MeshBasicMaterial({visible:false}));hit.position.set(x,1.5,z);g.add(hit);hit.userData.pick={kind:'meeting',id:key};picks.push(hit);
  O.rooms=O.rooms||{};O.rooms[key]={x,z,name};
 };
 room('board','Boardroom','Meeting room · 8 seats',-22.4,18.4,'#2c6b4b',8);
 room('huddle','Huddle room','Meeting room · 6 seats',-3.4,12.4,'#3d7fe0',6);
 // brand showcase: an open lounge with one small touch per company
 const list=Object.entries(D.CO),x0=6.6,step=5.3,zw=-23.8;
 box(28.6,6.2,.15,mat('#f4efe7',{roughness:.9}),18.3,3.1,-23.9,{cast:false});
 const showcaseSign=sign('Our work','Companies and clients we build for','#f4efe7','#2b2f33',4.4,1.1);showcaseSign.position.set(18.3,5.1,-23.78);scene.add(showcaseSign);
 list.forEach(([id,c],i)=>{const x=x0+c.slot*step,col=c.c,g=new T.Group();scene.add(g);
  // framed brand poster
  const pt=tex(360,480,(ctx,W,H)=>{ctx.fillStyle=col;ctx.fillRect(0,0,W,H);ctx.fillStyle='rgba(255,255,255,.12)';ctx.beginPath();ctx.arc(W*.8,H*.2,140,0,Math.PI*2);ctx.fill();ctx.fillStyle='#fff';ctx.font='700 52px Geist, system-ui, sans-serif';const words=c.name.split(' ');words.forEach((w,k)=>ctx.fillText(w,28,H-120-(words.length-1-k)*58));ctx.globalAlpha=.8;ctx.font='500 24px Geist, system-ui, sans-serif';ctx.fillText(c.domain,28,H-60);ctx.globalAlpha=.9;ctx.font='600 20px Geist, system-ui, sans-serif';ctx.fillText(c.rel==='client'?'CLIENT':'OURS',28,50)});
  box(1.9,2.5,.08,'#2b2f33',x,3.2,zw,{to:g,cast:false});const pm=new T.Mesh(new T.PlaneGeometry(1.75,2.35),new T.MeshBasicMaterial({map:pt}));pm.position.set(x,3.2,zw+.05);g.add(pm);
  // one small prop per brand
  const px=x,pz=-22.4;
  if(id==='fg'){const slot=box(.85,1.8,.7,'#7a1d1d',px,.9,pz,{to:g});box(.65,.45,.05,new T.MeshBasicMaterial({color:0xffd75e}),px,1.4,pz+.36,{to:g});cyl(.035,.035,.45,'#c9c9c9',px+.48,1.3,pz,{to:g});sph(.065,'#d23b3b',px+.48,1.55,pz,{to:g});block(px-.5,pz-.4,px+.6,pz+.4,.1)}
  if(id==='pb'){box(.9,2,.8,'#3b2f8f',px,1,pz,{to:g});const scr=new T.Mesh(new T.PlaneGeometry(.64,.48),new T.MeshBasicMaterial({color:0x7a6cff}));scr.position.set(px,1.45,pz+.41);g.add(scr);screens.arcade=scr;box(.8,.12,.4,'#22223a',px,1,pz+.55,{to:g});block(px-.5,pz-.45,px+.5,pz+.75,.1)}
  if(id==='tn'){for(let r=0;r<2;r++)for(let k=0;k<3;k++){const e=box(.36,.24,.03,['#fff8ec','#f1d9c8','#ffffff'][(r+k)%3],px-.4+k*.4,1.2+r*.32,zw+.04,{to:g,cast:false});e.rotation.z=((r*3+k)%5-2)*.05}box(1.2,.06,.55,'#8a5a3a',px,.76,pz+.2,{to:g});for(const s of[-1,1])box(.05,.74,.5,'#2b2f33',px+s*.55,.37,pz+.2,{to:g});block(px-.7,pz-.1,px+.7,pz+.5,.1);for(let k=0;k<2;k++){const p=new T.Mesh(new T.ConeGeometry(.1,.34,3),mat('#ffffff'));p.rotation.set(Math.PI/2,0,.3*k);p.position.set(px-.5+k,2.2+k*.2,pz+1);p.userData.spin=k;g.add(p);(screens.planes=screens.planes||[]).push(p)}}
  if(id==='dg'){const hx=px,hz=pz+.1;box(1.1,.7,.9,'#f4efe6',hx,1.15,hz,{to:g});const roof=new T.Mesh(new T.ConeGeometry(.85,.5,4),mat('#5b6670'));roof.rotation.y=Math.PI/4;roof.position.set(hx,1.75,hz);roof.castShadow=true;g.add(roof);for(const s of[-1,1])box(1.2,.06,.07,'#9aa6b0',hx,1.52,hz+s*.5,{to:g});box(.06,.7,.06,'#9aa6b0',hx+.58,1.15,hz+.5,{to:g});box(1.3,.8,1.1,'#2b2f33',hx,.4,hz,{to:g});block(hx-.7,hz-.6,hx+.7,hz+.6,.1)}
  if(id==='nx'){box(1.3,.6,1.3,'#2b2f33',px,.3,pz+.1,{to:g});box(1.1,.04,1.1,'#f4efe6',px,.62,pz+.1,{to:g});for(let k=0;k<6;k++)box(.16,.1,.16,['#e2603e','#3d7fe0','#c0569e','#169c9c','#d39a1f','#6f8091'][k],px-.35+(k%3)*.35,.69,pz-.1+((k/3)|0)*.4,{to:g});block(px-.7,pz-.55,px+.7,pz+.75,.1)}
  const hit=new T.Mesh(new T.BoxGeometry(2.6,3.6,2.4),new T.MeshBasicMaterial({visible:false}));hit.position.set(x,1.8,-22.6);g.add(hit);hit.userData.pick={kind:'company',id};picks.push(hit);
  O.brand[id]={x,z:-21};
 });
 // a couple of lounge chairs in front of the showcase
 [[9.2,-18.6],[19.8,-18.6],[25.1,-18.6]].forEach(([x,z])=>{const g=new T.Group();g.position.set(x,0,z);g.rotation.y=Math.PI;scene.add(g);box(1,.42,.9,'#c9b79c',0,.21,0,{to:g});box(1,.6,.18,'#c9b79c',0,.6,.38,{to:g});block(x-.6,z-.5,x+.6,z+.5,.1)});
}
/* team pods: curved planter walls, rugs, desks facing the camera */
const desks={};
function pods(){
 D.TEAMS.forEach(t=>{const [x,z]=t.pod;const col=t.c;
  const rug=new T.Mesh(new T.CircleGeometry(4.6,48),mat(new T.Color(col).lerp(new T.Color('#f3efe8'),.62).getStyle(),{roughness:1}));rug.rotation.x=-Math.PI/2;rug.position.set(x,.02,z);rug.receiveShadow=true;scene.add(rug);rug.userData.pick={kind:'team',id:t.id};picks.push(rug);t._rug=rug;
  arcWall(x,z,4.9,Math.PI*1.08,Math.PI*1.92,.9,mat('#e9e2d6',{roughness:.9}));
  for(let k=0;k<5;k++){const a=Math.PI*1.12+k*.19*Math.PI;const p=new T.Mesh(new T.IcosahedronGeometry(.42,0),mat(k%2?'#3f7d4a':'#4f8f3a',{flatShading:true}));p.position.set(x+Math.cos(a)*4.9,1.15,z+Math.sin(a)*4.9);p.castShadow=true;scene.add(p)}
  const post=box(.12,1.8,.12,'#2b2f33',x-4.2,.9,z+2.6);const sg=sign(t.name,null,col,'#ffffff',1.9,.52);sg.position.set(x-4.2,1.95,z+2.67);scene.add(sg);
  const n=t.m.length;t.m.forEach((id,k)=>{const dx=n===1?x:x+(k-1)*2.6,dz=n===1?z-.6:z-.6+(k===1?-.7:0);const ry=n===1?0:(k-1)*-.22;
   const d=desk(dx,dz+.75,ry,{mug:k===0?'#ffffff':null});chair(dx-Math.sin(ry)*.15,dz-.25,ry+Math.PI);
   desks[id]={x:dx-Math.sin(ry)*.15,z:dz-.25,ry,scr:d.scr,deskG:d.g};});
  lamp(x,z,4.2);
 })}
function management(){
 const x=22,z=-5.2;const fl=new T.Mesh(new T.CircleGeometry(6.6,60),mat('#e7ece6',{roughness:.95}));fl.rotation.x=-Math.PI/2;fl.position.set(x,.018,z);fl.receiveShadow=true;scene.add(fl);
 const glass=new T.MeshStandardMaterial({color:0xffffff,transparent:true,opacity:.18,roughness:.05});
 const pts=[];for(let i=0;i<=40;i++){const a=Math.PI*.62+i/40*Math.PI*1.66;pts.push([x+Math.cos(a)*6.6,z+Math.sin(a)*6.6])}
 for(let i=0;i<pts.length-1;i++){const [ax,az]=pts[i],[bx,bz]=pts[i+1];const L=Math.hypot(bx-ax,bz-az);const m=new T.Mesh(new T.BoxGeometry(L+.02,2.4,.08),glass);m.position.set((ax+bx)/2,1.2,(az+bz)/2);m.rotation.y=-Math.atan2(bz-az,bx-ax);scene.add(m);block(ax,az,ax,az,.25)}
 arcWall(x,z,6.6,Math.PI*.62,Math.PI*2.28,.12,mat('#2b2f33'));
 const sg=sign('Management','The human team','#2c6b4b','#ffffff',3,.85);sg.position.set(x,2.9,z-6.5);sg.rotation.y=0;scene.add(sg);
 D.HUMAN_IDS.forEach((id,k)=>{const dx=x+(k%2?1.6:-1.6),dz=z-1.4+((k/2)|0)*2.9;const ry=0;const d=desk(dx,dz+.75,ry,{mug:'#2c6b4b'});chair(dx,dz-.25,Math.PI);desks[id]={x:dx,z:dz-.25,ry,scr:d.scr,deskG:d.g}});
 plant(x+4.6,z-3.6,1.2,1);plant(x-4.6,z-3.6,1.1,0);
 box(2.4,1.3,.06,mat('#ffffff',{roughness:.3}),x-3.6,1.6,z+3.6,{ry:-.6});
 const hit=new T.Mesh(new T.CylinderGeometry(6.6,6.6,.2,30),new T.MeshBasicMaterial({visible:false}));hit.position.set(x,.1,z);scene.add(hit);hit.userData.pick={kind:'management'};picks.push(hit);
 lamp(x,z,4)}
function commons(){
 const x=21,z=14;const rug=new T.Mesh(new T.CircleGeometry(9.4,60),mat('#e8dccb',{roughness:1}));rug.rotation.x=-Math.PI/2;rug.position.set(x,.016,z);rug.scale.set(1.08,.86,1);rug.receiveShadow=true;scene.add(rug);
 // pool table
 const px=19.5,pz=9.6,g=new T.Group();g.position.set(px,0,pz);scene.add(g);
 box(4.5,.3,2.5,'#5a3a24',0,.72,0,{to:g});const felt=box(4.1,.04,2.1,mat('#1d6b48',{roughness:1}),0,.89,0,{to:g,cast:false});for(const sx of[-1.9,1.9])for(const sz of[-.95,.95])box(.25,.72,.25,'#3a2616',sx,.36,sz,{to:g});
 for(const sx of[-2.05,0,2.05])for(const sz of[-1.05,1.05])cyl(.09,.09,.02,'#0c0c0c',sx,.915,sz,{to:g});
 block(px-2.4,pz-1.4,px+2.4,pz+1.4,.1);g.traverse(c=>{if(c.isMesh){c.userData.pick={kind:'pool'};picks.push(c)}});
 const bc=['#f4f1ea','#e8c23a','#2f6fd0','#d23b3b','#6a3d9a','#ff8a3d','#1f8a4c','#7a1d1d','#111111','#e8c23a','#2f6fd0','#d23b3b','#6a3d9a','#ff8a3d','#1f8a4c','#7a1d1d'];
 pool.balls=bc.map((c,k)=>{const m=sph(.07,mat(c,{roughness:.25}),0,.98,0,{to:g,w:12,h:10});return {m,x:0,z:0,vx:0,vz:0,in:false}});rack();pool.g=g;
 spots.pool=[{x:px-2.9,z:pz,ry:Math.PI/2,clip:'pool'},{x:px+2.9,z:pz+.3,ry:-Math.PI/2,clip:'pool'}];
 // lounge: TV, sofa, console
 const tvx=31.6,tvz=17;box(.12,1.6,2.8,'#111',tvx,2,tvz);const tvT=tex(512,280,(c,W,H)=>{c.fillStyle='#11131a';c.fillRect(0,0,W,H)});const tv=new T.Mesh(new T.PlaneGeometry(2.65,1.45),new T.MeshBasicMaterial({map:tvT}));tv.rotation.y=-Math.PI/2;tv.position.set(tvx-.07,2,tvz);scene.add(tv);tv.userData.pick={kind:'tv'};picks.push(tv);screens.tv={m:tv,t:tvT,on:true};
 box(.8,.4,3,'#2b2f33',tvx-.5,.2,tvz);block(tvx-.9,tvz-1.5,tvx,tvz+1.5,.1);
 const sofa=new T.Group();sofa.position.set(26.6,0,tvz);sofa.rotation.y=Math.PI/2;scene.add(sofa);box(3.2,.45,1,'#3c5a7a',0,.25,0,{to:sofa});box(3.2,.75,.25,'#3c5a7a',0,.7,-.45,{to:sofa});for(const s of[-1,1])box(.25,.65,1,'#3c5a7a',s*1.55,.42,0,{to:sofa});for(let k=0;k<3;k++)box(.95,.14,.8,'#4a6c8f',-1+k,.52,.05,{to:sofa});block(25.9,tvz-1.7,27,tvz+1.7,.1);
 spots.couch=[-1,0,1].map(k=>({x:26.75,z:tvz+k,ry:Math.PI/2,clip:'game'}));
 sofa.traverse(c=>{if(c.isMesh){c.userData.pick={kind:'tv'};picks.push(c)}});
 // coffee bar and water cooler
 const cx=14.2,cz=19.5;box(4,1.05,1,'#3d3a36',cx,.52,cz);box(4.1,.06,1.1,'#e9e4da',cx,1.08,cz);box(.6,.65,.5,'#2b2f33',cx-1.2,1.43,cz-.1);sph(.06,new T.MeshBasicMaterial({color:0xff5a4a}),cx-1.2,1.6,cz+.16);for(let k=0;k<4;k++)cyl(.05,.05,.11,['#ffffff','#2c6b4b','#e2603e','#ffffff'][k],cx+.3+k*.25,1.16,cz);block(cx-2,cz-.5,cx+2,cz+.5,.1);
 const cbar=new T.Group();scene.add(cbar);
 spots.coffee=[{x:cx-1,z:cz-1.1,ry:0,clip:'drink'},{x:cx+.9,z:cz-1.1,ry:0,clip:'drink'}];
 const sg=sign('Commons','Coffee · pool · games','#5a3a24','#ffffff',2.8,.8);sg.position.set(cx,2.4,cz+.52);sg.rotation.y=Math.PI;scene.add(sg);
 cyl(.25,.25,1,'#e9e4da',12.6,.5,13.6);cyl(.2,.2,.55,new T.MeshStandardMaterial({color:0x9fd3f5,transparent:true,opacity:.7}),12.6,1.28,13.6);block(12.3,13.3,12.9,13.9,.1);
 spots.water=[{x:12.6,z:14.6,ry:Math.PI,clip:'drink'}];
 // Click the coffee bar or the water cooler and your character goes over for a drink.
 for(const [kind,x,y,z,w,h,d] of [['coffee',cx,.8,cz,4.1,1.6,1.1],['water',12.6,.8,13.6,.7,1.6,.7]]){const hit=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshBasicMaterial({visible:false}));hit.position.set(x,y,z);scene.add(hit);hit.userData.pick={kind};picks.push(hit)}
 [[24,21.5,'#e2603e'],[18,21.7,'#3d7fe0']].forEach(([bx,bz,c])=>{const b=sph(.6,mat(c,{roughness:1}),bx,.42,bz);b.scale.set(1,.7,1);block(bx-.55,bz-.55,bx+.55,bz+.55,.05)});
 spots.watch=[{x:20,z:13,ry:Math.PI,clip:'cheer'},{x:22,z:12.6,ry:Math.PI,clip:'idle'}];
 lamp(19.5,9.6,3.6);lamp(14.2,19.5,3.8)}
function townhall(){
 const x=-4,z=17;const fl=new T.Mesh(new T.PlaneGeometry(15,9),mat('#ddd6ca',{roughness:.95}));fl.rotation.x=-Math.PI/2;fl.position.set(x,.017,z);fl.receiveShadow=true;scene.add(fl);
 box(7,.25,2.2,'#5a3a24',x,.12,z+3.6);const scr=sign('All hands','Projector · team meetings','#1e2124','#eef2ef',6,2.2);scr.position.set(x,2.3,z+4.75);scr.rotation.y=Math.PI;scene.add(scr);box(6.3,2.5,.1,'#111',x,2.3,z+4.8);block(x-3.6,z+2.5,x+3.6,z+5,.1);
 const seats=[];for(let r=0;r<2;r++)for(let k=0;k<6;k++){const sx=x-5+k*2,sz=z-1.4-r*2.2;const b=box(1.4,.42,.7,'#7a6a58',sx,.21,sz);block(sx-.6,sz-.3,sx+.6,sz+.3,.05);seats.push({x:sx,z:sz,ry:0,clip:'listenSit',bench:true})}
 spots.townhall=seats;
 const hit=new T.Mesh(new T.BoxGeometry(15,.2,9),new T.MeshBasicMaterial({visible:false}));hit.position.set(x,.1,z);scene.add(hit);hit.userData.pick={kind:'townhall'};picks.push(hit);
 spots.stage=[{x:x,z:z+1.8,ry:Math.PI,clip:'talk'}]}
function reception(){
 const x=-23,z=18;const d=new T.Mesh(new T.CylinderGeometry(2.4,2.4,1.1,40,1,false,Math.PI*.15,Math.PI*1.1),mat('#f4efe6',{roughness:.6}));d.position.set(x,.55,z);d.castShadow=true;scene.add(d);block(x-2.4,z-1,x+2.4,z+2.4,.1);
 const sg=sign('nucleas.','Welcome','#111513','#62c491',3,.85);sg.position.set(x,2.2,z+3.4);sg.rotation.y=Math.PI;scene.add(sg);
 plant(x-4,z+3,1.3,1);plant(x+3.6,z+3.2,1.2,0)}
/* ---------- pool physics ---------- */
const pool={balls:[],moving:false,g:null};
function rack(){const b=pool.balls;b.forEach(x=>{x.in=false;x.m.visible=true;x.vx=x.vz=0});b[0].x=-1.1;b[0].z=0;let k=1;for(let r=0;r<5;r++)for(let c=0;c<=r;c++){if(k>=b.length)break;b[k].x=.8+r*.096;b[k].z=(c-r/2)*.112;k++}sync()}
function sync(){pool.balls.forEach(b=>{b.m.position.x=b.x;b.m.position.z=b.z})}
O.shoot=(random=Math.random)=>{if(pool.moving)return;const live=pool.balls.filter(b=>!b.in);if(live.length<4){rack();return}const cue=pool.balls[0];if(cue.in){cue.in=false;cue.m.visible=true;cue.x=-1.1;cue.z=0}const tg=live[1+Math.floor(random()*(live.length-1))]||live[0];const a=Math.atan2(tg.z-cue.z,tg.x-cue.x)+(random()-.5)*.05;const p=4.2+random()*1.8;cue.vx=Math.cos(a)*p;cue.vz=Math.sin(a)*p;pool.moving=true;need=true;
 ['pool','watch'].forEach(s=>Object.values(agents).forEach(a=>{if(a.at&&a.at.group===s){a.ch.play(s==='watch'?'cheer':'pool')}}))};
function stepPool(dt){if(!pool.moving)return;const B=pool.balls.filter(b=>!b.in),r=.055,W=2.0,H=1.0;let any=false;
 for(let s=0;s<4;s++){const h=dt/4;B.forEach(b=>{b.x+=b.vx*h;b.z+=b.vz*h;const f=Math.max(0,1-1.1*h);b.vx*=f;b.vz*=f;if(b.x<-W+r||b.x>W-r){b.vx*=-.85;b.x=Math.max(-W+r,Math.min(W-r,b.x))}if(b.z<-H+r||b.z>H-r){b.vz*=-.85;b.z=Math.max(-H+r,Math.min(H-r,b.z))}
  for(const px of[-2.05,0,2.05])for(const pz of[-1.05,1.05])if(Math.hypot(b.x-px,b.z-pz)<.13){b.in=true;b.m.visible=false;b.vx=b.vz=0}});
  for(let i=0;i<B.length;i++)for(let j=i+1;j<B.length;j++){const a=B[i],c=B[j];if(a.in||c.in)continue;const dx=c.x-a.x,dz=c.z-a.z,d=Math.hypot(dx,dz);if(d<2*r&&d>0){const nx=dx/d,nz=dz/d,ov=2*r-d;a.x-=nx*ov/2;a.z-=nz*ov/2;c.x+=nx*ov/2;c.z+=nz*ov/2;const rv=(c.vx-a.vx)*nx+(c.vz-a.vz)*nz;if(rv<0){a.vx+=rv*nx;a.vz+=rv*nz;c.vx-=rv*nx;c.vz-=rv*nz}}}}
 B.forEach(b=>{if(Math.hypot(b.vx,b.vz)>.03)any=true;else b.vx=b.vz=0});sync();pool.moving=any;need=true}
/* ---------- TV game ---------- */
function drawTV(t){const s=screens.tv;if(!s)return;const c=s.t.image.getContext('2d');c.fillStyle='#11131a';c.fillRect(0,0,512,280);if(!s.on){s.t.needsUpdate=true;return}
 c.fillStyle='#1d2a5a';c.fillRect(0,200,512,80);for(let k=0;k<6;k++){c.fillStyle=['#e2603e','#3d7fe0','#c0569e','#169c9c','#d39a1f','#62c491'][k];const x=(k*90+t*60)%560-40;c.fillRect(x,170-Math.abs(Math.sin(t*2+k))*60,40,40)}c.fillStyle='#ffd75e';c.fillRect(60,150-Math.abs(Math.sin(t*4))*50,30,50);c.fillStyle='#eef2ef';c.font='700 28px Geist, sans-serif';c.fillText('Co-op night · '+(Math.floor(t)%60)+' pts',20,40);s.t.needsUpdate=true}
O.toggleTV=()=>{screens.tv.on=!screens.tv.on;drawTV(clock)};
/* ---------- people ---------- */
function people(){
 const all=[...Object.keys(D.M),...D.HUMAN_IDS];
 all.forEach((id,index)=>{const p=D.M[id]||D.H[id];const ch=new Rig.Character(p.look,{state:'type',id});const d=desks[id];ch.obj.position.set(d.x,0,d.z);ch.obj.rotation.y=d.ry;scene.add(ch.obj);
  ch.obj.userData.agent=id;const hit=new T.Mesh(new T.CylinderGeometry(.5,.5,2,10),new T.MeshBasicMaterial({visible:false}));hit.position.y=1;hit.userData.pick={kind:D.M[id]?'mate':'human',id};ch.obj.add(hit);picks.push(hit);
  const ring=new T.Mesh(new T.RingGeometry(.65,.8,40),new T.MeshBasicMaterial({color:0xff6a4d,transparent:true,opacity:0,side:T.DoubleSide,depthWrite:false}));ring.rotation.x=-Math.PI/2;ring.position.set(d.x,.03,d.z+.4);scene.add(ring);
  agents[id]={id,ch,home:{x:d.x,z:d.z,ry:d.ry,clip:'type'},mode:'home',path:null,at:null,index,look:JSON.stringify(p.look),ring,hit,human:!D.M[id]};
 })}
function reserve(group,a){const list=spots[group];if(!list)return null;const taken=new Set(Object.values(agents).filter(x=>x!==a&&x.at&&x.at.group===group).map(x=>x.at.i));const i=list.findIndex((s,k)=>!taken.has(k));if(i<0)return null;return {group,i,s:list[i]}}
function goTo(a,target,onArrive){const p=a.ch.obj.position;let pp=path({x:p.x,z:p.z},{x:target.x,z:target.z})||[];if(!pp.length||Math.hypot(pp[pp.length-1][0]-target.x,pp[pp.length-1][1]-target.z)>.05)pp.push([target.x,target.z]);if(pp.length<2)pp.unshift([p.x,p.z]);a.path=pp;a.pi=1;a.mode='walk';a.onArrive=onArrive;a.ch.play('walk',.25)}
function send(a,group,hold=8+Math.random()*10){const r=reserve(group,a);if(!r)return false;a.at=r;goTo(a,r.s,()=>{a.mode='activity';a.ch.obj.rotation.y=r.s.ry;a.ch.play(r.s.clip);a.until=clock+hold;if(group==='pool'&&Math.random()<.9)setTimeout(O.shoot,1400)});return true}
function goHome(a){a.at=null;goTo(a,a.home,()=>{a.mode='home';a.ch.obj.rotation.y=a.home.ry});a.next=clock+30+Math.random()*60}
O.status=fn=>{hooks.status=fn};
function homeClip(a){const s=hooks.state?hooks.state(a.id):'work';return s==='need'?'raise':s==='talk'?'talkSit':s==='idle'?'sit':'type'}
// One departure per 20 seconds. Each station recurs after 100 seconds,
// longer than a round trip. Seek directly to the same point after sleep or late join.
const stations=['coffee','pool','watch','water','couch'];
/* Where a person's view puts their character: their desk, beside a teammate, at a team pod,
   in front of a company poster, in a meeting room, or at a leisure spot they clicked. */
function focusSpot(a,to){
 const hi=Math.max(0,D.HUMAN_IDS.indexOf(a.id)),side=hi%2?1:-1,[kind,id]=String(to||'desk').split(':');
 if(kind==='mate'&&desks[id]){const d=desks[id],tx=d.x+side*(1.1+.5*(hi>>1)),tz=d.z+.3;return {x:tx,z:tz,ry:Math.atan2(d.x-tx,d.z+.9-tz),clip:'talk',group:'visit'}}
 if(kind==='team'){const t=D.TEAMS.find(t=>t.id===id);if(t){const [x,z]=t.pod,tx=x+side*(.9+.9*(hi>>1)),tz=z+2.9;return {x:tx,z:tz,ry:Math.atan2(x-tx,z-tz),clip:'idle',group:'team'}}}
 if(kind==='company'||kind==='showcase'){const b=O.brand[id],x=(b?b.x:18.3)+(hi-1.5)*.7;return {x,z:-19.8,ry:Math.PI,clip:'idle',group:'showcase'}}
 if(kind==='room'&&spots['room-'+id]){const list=spots['room-'+id],s=list[list.length-1-hi%list.length];return {...s,group:'room-'+id}}
 if(kind==='play'&&spots[id]){const list=spots[id],s=list[id==='pool'?0:hi%list.length];return {...s,group:id}}
 return {x:a.home.x,z:a.home.z,ry:a.home.ry,clip:null,group:null}}
function walkPath(from,to){const points=path(from,to),lengths=[0];for(let i=1;i<points.length;i++)lengths.push(lengths[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));return {points,lengths}}
function along(a,trip,distance,reverse){const {points,lengths}=trip;let i=1;while(i<points.length-1&&lengths[i]<=distance)i++;
 const [x,z]=points[i-1],dx=points[i][0]-x,dz=points[i][1]-z,f=(distance-lengths[i-1])/(lengths[i]-lengths[i-1]||1);
 a.ch.obj.position.set(x+dx*f,0,z+dz*f);a.ch.obj.rotation.y=Math.atan2(dx,dz)+(reverse?Math.PI:0);a.mode='walk';a.at=null;a.ch.play('walk')}
function stand(a,s,clip,group){a.ch.obj.position.set(s.x,0,s.z);a.ch.obj.rotation.y=s.ry;a.ch.play(clip);a.mode=group?'activity':'home';if(!group)a.at=null;else if(a.at?.group!==group)a.at={group}}
/* A person walks from the last place they looked at to the new one, starting when they looked. Returns the pool shot time. */
function focusPose(a,f,state){
 const key=f.from+'>'+f.to+'@'+f.since;
 if(a.focusTrip?.key!==key){const from=focusSpot(a,f.from),to=focusSpot(a,f.to),w=walkPath(from,to);a.focusTrip={key,from,to,...w,seconds:Math.min(25,w.lengths.at(-1)/1.6)}}
 const t=a.focusTrip,elapsed=clock-f.since/1000;
 if(elapsed<t.seconds&&t.lengths.at(-1)>.05){along(a,t,t.lengths.at(-1)*Math.max(0,elapsed)/t.seconds,false);return 0}
 stand(a,t.to,t.to.clip||homeClip(a),t.to.group);
 if(t.to.group==='pool'&&state.pool?.id===a.id){const shot=Math.max(state.pool.start/1000,f.since/1000+t.seconds)+1;if(clock>=shot&&clock-state.pool.start/1000<60)return shot}
 return 0}
function sharedPose(a,state,visited){
 if(a.human){
  const f=state.focus?.[a.id];
  if(f&&f.to==='play:pool')return focusPose(a,f,state);
  const poolStart=state.pool?.id===a.id?state.pool.start/1000:-Infinity;
  if(clock-poolStart<60)return trip(a,poolStart,clock-poolStart,'pool',spots.pool[0],22,60);
  if(f)return focusPose(a,f,state);
 }else{
  // A teammate stays at the desk to talk when someone is looking at their desk, and when they need you.
  const st=hooks.state?hooks.state(a.id):'work';
  if(visited.has(a.id)||st==='need'){stand(a,a.home,visited.has(a.id)?'talkSit':homeClip(a),null);return 0}
 }
 // People take breaks in turn: one departure every 20 seconds, each person every 160 seconds.
 // People who are away from Nucleas take them too; a teammate's breaks can be turned off in Settings.
 const slot=Math.floor((clock-a.index*20)/160)*8+a.index,start=slot*20,group=stations[slot%stations.length];
 const target=spots[group][group==='pool'?1:Math.floor(slot/5)%spots[group].length];
 if(a.human||hooks.breaks(a.id))return trip(a,start,clock-start,group,target,40,100);
 stand(a,a.home,homeClip(a),null);return 0}
/* Out to a spot, a short stay, and back to the desk, all from one start time so every viewer sees the same thing. */
function trip(a,start,elapsed,group,target,cap,window){
 if(elapsed>=0&&elapsed<window){
  if(a.trip?.start!==start||a.trip.group!==group){a.trip={start,group,...walkPath(a.home,target)};a.trip.seconds=Math.min(cap,a.trip.lengths.at(-1)/1.5)}
  const {lengths,seconds}=a.trip,hold=14,back=elapsed-seconds-hold;
  if(elapsed>=seconds&&back<0){stand(a,target,target.clip,group);return group==='pool'&&elapsed>=seconds+1?start+seconds+1:0}
  if(back<seconds){const reverse=back>=0;along(a,a.trip,lengths.at(-1)*(reverse?1-back/seconds:elapsed/seconds),reverse);return 0}
 }
 stand(a,a.home,homeClip(a),null);return 0}
function sharedFrame(dt){
 const state=hooks.shared();
 screens.tv.on=state.tv;
 let shot=0;
 const visited=new Set(Object.values(state.focus||{}).map(f=>String(f.to)).filter(t=>t.startsWith('mate:')).map(t=>t.slice(5)));
 for(const a of Object.values(agents)){
  if(!a.pinned)shot=Math.max(shot,sharedPose(a,state,visited));
  a.ch.update(dt);
  a.ring.material.opacity=hooks.state&&hooks.state(a.id)==='need'&&a.mode==='home'?(reduce?.7:.45+.35*Math.sin(clock*4)):0;
 }
 // Replay a bounded shot with fixed physics steps, independent of frame rate.
 if(shot&&shot!==pool.shot){
  pool.shot=shot;pool.step=0;pool.moving=false;rack();O.shoot(generator(Math.round(shot*1000)));
 }
 if(!shot&&pool.shot){pool.shot=0;pool.moving=false;rack()}
 if(shot){
  const frames=Math.min(360,Math.floor((clock-shot)*60));
  while(pool.moving&&pool.step<frames){stepPool(1/60);pool.step++}
 }
}
function tickAgents(dt){
 Object.values(agents).forEach(a=>{
  const obj=a.ch.obj,st=hooks.state?hooks.state(a.id):'work';
  if(a.mode==='walk'&&a.path){const tgt=a.path[a.pi];if(!tgt){a.path=null;a.mode='arrived';a.onArrive&&a.onArrive();return}const dx=tgt[0]-obj.position.x,dz=tgt[1]-obj.position.z,d=Math.hypot(dx,dz),sp=1.5*dt;
   if(d<=sp){obj.position.x=tgt[0];obj.position.z=tgt[1];a.pi++;if(a.pi>=a.path.length){a.path=null;a.mode='arrived';a.onArrive&&a.onArrive()}}
   else{obj.position.x+=dx/d*sp;obj.position.z+=dz/d*sp;const want=Math.atan2(dx,dz);let diff=want-obj.rotation.y;diff=Math.atan2(Math.sin(diff),Math.cos(diff));obj.rotation.y+=diff*Math.min(1,dt*10)}need=true}
  if(a.mode==='home'){a.ch.play(homeClip(a));
   // People move only when the real person does something; a teammate's breaks can be turned off in Settings.
   const pinned=a.pinned||st==='need'||a.human||(hooks.breaks&&!hooks.breaks(a.id));
   if(!pinned&&clock>a.next&&!reduce){const r=Math.random(),grp=r<.28?'coffee':r<.45?'water':r<.7?'pool':r<.85?'couch':'watch';if(!send(a,grp))a.next=clock+15}}
  if(a.mode==='activity'&&a.until&&clock>a.until&&!a.pinned){a.until=0;goHome(a)}
  if(a.mode==='activity'&&a.at&&a.at.group==='pool'&&!pool.moving&&a.ch.state==='pool'&&Math.random()<dt*.12)O.shoot();
  if(a.mode==='activity'&&a.at&&a.at.group==='watch'&&a.ch.state==='cheer'&&!pool.moving)a.ch.play('idle');
  a.ch.update(dt);
  a.ring.material.opacity=(st==='need'&&a.mode==='home')?(reduce?.7:.45+.35*Math.sin(clock*4)):0;
 })}
/* meetings and visits driven by the app */
const groups={};
O.gather=(key,ids,where)=>{O.release(key);groups[key]=ids;ids.forEach((id,k)=>{const a=agents[id];if(!a)return;a.pinned=true;
 if(where.desk){const d=desks[where.desk];const side=k%2?1:-1;const tx=d.x+side*(1.1+.5*Math.floor(k/2)),tz=d.z+.3;a.at={group:'visit-'+key,i:k};goTo(a,{x:tx,z:tz},()=>{a.mode='activity';a.until=0;a.ch.obj.rotation.y=Math.atan2(d.x-tx,d.z+.9-tz);a.ch.play(k===0?'talk':'point')});return}
 const r=reserve(where.spots,a);if(!r)return;a.at=r;goTo(a,r.s,()=>{a.mode='activity';a.until=0;a.ch.obj.rotation.y=r.s.ry;a.ch.play(r.s.clip)})});need=true};
O.release=key=>{(groups[key]||[]).forEach(id=>{const a=agents[id];if(!a)return;a.pinned=false;if(a.mode!=='home')goHome(a)});delete groups[key]};
O.playPool=id=>{const a=agents[id];if(!a)return O.shoot();if(a.at&&a.at.group==='pool'&&a.mode==='activity'){a.ch.play('pool');a.until=clock+12;setTimeout(O.shoot,900);return}const r=reserve('pool',a);if(!r){O.shoot();return}a.at=r;goTo(a,r.s,()=>{a.mode='activity';a.ch.obj.rotation.y=r.s.ry;a.ch.play('pool');a.until=clock+14;setTimeout(()=>{pool.moving=false;O.shoot()},1300)})};
O.walkTo=(id,group)=>{const a=agents[id];if(!a)return;send(a,group,10)};
O.speak=(id,on)=>{const a=agents[id];if(!a||a.mode!=='activity')return;a.ch.play(on?(a.ch.seated()?'talkSit':'talk'):(a.ch.seated()?'listenSit':'idle'))};
O.updateLook=(id,look)=>{const a=agents[id];if(!a||a.look===JSON.stringify(look))return;a.look=JSON.stringify(look);a.hit.parent&&a.hit.parent.remove(a.hit);a.ch.rebuild(look);a.ch.obj.add(a.hit);need=true};
/* ---------- camera and input ---------- */
const C={t:new T.Vector3(2,0,2),d:84,az:.34,el:.86},TG={t:new T.Vector3(2,0,2),d:84,az:.34,el:.86};let fly=null;
function place(){const c=Math.cos(C.el);cam.position.set(C.t.x+C.d*c*Math.sin(C.az),C.t.y+C.d*Math.sin(C.el),C.t.z+C.d*c*Math.cos(C.az));cam.lookAt(C.t)}
function resize(){const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;R.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();const d=Math.max(88,Math.min(150,88*1.5/Math.min(cam.aspect,1.5)));TG.d=C.d=d;if(scene.fog){scene.fog.near=d+25;scene.fog.far=d+110}O.home=d;place();need=true}
const ease=t=>t<.5?4*t*t*t:1-(-2*t+2)**3/2;
function flyTo(t,d,cb){if(reduce){cb&&cb();return}fly={f:{t:C.t.clone(),d:C.d,el:C.el},to:{t,d,el:.7},t0:performance.now(),dur:800,cb}}
O.flyToAgent=(id,cb)=>{const a=agents[id];if(!a){cb();return}const p=a.ch.obj.position;flyTo(new T.Vector3(p.x,1,p.z+.6),13,cb)};
O.flyToXZ=(x,z,d,cb)=>flyTo(new T.Vector3(x,0,z),d,cb);
O.reset=()=>{TG.t.set(2,0,2);TG.d=O.home||84;TG.az=.34;TG.el=.86;need=true};
O.focus=(x,z,d)=>{TG.t.set(x,0,z);TG.d=d;need=true};
const ray=new T.Raycaster(),ptr=new T.Vector2();let drag=null,hoverKey=null;
function hit(e){const r=canvas.getBoundingClientRect();ptr.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(ptr,cam);const hs=ray.intersectObjects(picks,false);const pr=['mate','human'];return (hs.find(h=>pr.includes(h.object.userData.pick.kind))||hs[0]||{}).object?.userData.pick}
function setupInput(){
 canvas.addEventListener('contextmenu',e=>e.preventDefault());
 canvas.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,az:TG.az,el:TG.el,t:TG.t.clone(),pan:e.button===2||e.shiftKey,moved:0};canvas.setPointerCapture(e.pointerId)});
 canvas.addEventListener('pointermove',e=>{
  if(drag){const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.moved=Math.max(drag.moved,Math.abs(dx)+Math.abs(dy));
   if(drag.pan){const s=TG.d/900,ca=Math.cos(TG.az),sa=Math.sin(TG.az);TG.t.x=Math.max(-30,Math.min(30,drag.t.x-(dx*ca-dy*sa*1.2)*s));TG.t.z=Math.max(-22,Math.min(22,drag.t.z-(-dx*sa-dy*ca*1.2)*s))}
   else{TG.az=Math.max(-1.1,Math.min(1.1,drag.az-dx*.005));TG.el=Math.max(.42,Math.min(1.25,drag.el+dy*.004))}need=true;return}
  const p=hit(e),key=p?p.kind+(p.id||''):null;canvas.style.cursor=p?'pointer':'grab';if(key!==hoverKey){hoverKey=key;hooks.hover&&hooks.hover(p,e)}else if(p)hooks.hover&&hooks.hover(p,e,true)});
 canvas.addEventListener('pointerup',e=>{const d=drag;drag=null;if(d&&d.moved<6){const p=hit(e);if(p)hooks.click&&hooks.click(p)}});
 canvas.addEventListener('pointerleave',()=>{hoverKey=null;hooks.hover&&hooks.hover(null)});
 canvas.addEventListener('wheel',e=>{e.preventDefault();TG.d=Math.max(16,Math.min(160,TG.d*(1+Math.sign(e.deltaY)*.09)));need=true},{passive:false});
}
/* ---------- tags projection ---------- */
const v=new T.Vector3();
O.project=(fn)=>{const w=host.clientWidth,h=host.clientHeight;fn((x,y,z)=>{v.set(x,y,z).project(cam);return [(v.x+1)/2*w,(1-v.y)/2*h,v.z<1]},agents,D.TEAMS)};
O.agentPos=id=>agents[id]&&agents[id].ch.obj.position;
O.active=x=>{on=x;if(x&&R){last=performance.now();cancelAnimationFrame(raf);raf=requestAnimationFrame(frame)}};
function frame(t){if(!on)return;const dt=Math.min(.1,(t-last)/1000);last=t;clock=hooks.shared?(performance.now()+hooks.shared().offset)/1000:clock+dt;
 if(fly){const k=Math.min(1,(t-fly.t0)/fly.dur),e=ease(k);C.t.lerpVectors(fly.f.t,fly.to.t,e);C.d=fly.f.d+(fly.to.d-fly.f.d)*e;C.el=fly.f.el+(fly.to.el-fly.f.el)*e;if(k>=1){const cb=fly.cb;fly=null;setTimeout(()=>{cb&&cb();C.t.copy(TG.t);C.d=TG.d;C.el=TG.el},30)}}
 else{C.az+=(TG.az-C.az)*.12;C.el+=(TG.el-C.el)*.12;C.d+=(TG.d-C.d)*.12;C.t.lerp(TG.t,.12)}
 place();if(hooks.shared)sharedFrame(dt);else{tickAgents(dt);stepPool(dt)}
 Object.entries(desks).forEach(([id,d],i)=>{const s=hooks.state?hooks.state(id):'work';const m=D.M[id],col=m?D.TEAMS.find(t=>t.id===m.team).c:'#2c6b4b';const lens=hooks.lens?hooks.lens(id):true;d.scr.material.color.set(!lens?'#3a3f44':s==='need'?'#ffb3a3':new T.Color(col).lerp(new T.Color('#ffffff'),.55+.08*Math.sin(clock*3+i)))});
 if(screens.arcade)screens.arcade.material.color.setHSL((clock*.1)%1,.7,.6);
 (screens.planes||[]).forEach((p,k)=>{p.position.y=2.2+k*.2+Math.sin(clock+k)*.15;p.rotation.z=Math.sin(clock*.7+k)*.3});
 if(Math.floor(clock*8)!==Math.floor((clock-dt)*8))drawTV(clock);
 R.render(scene,cam);hooks.frame&&hooks.frame();raf=requestAnimationFrame(frame)}
/* ---------- avatar preview for the customizer ---------- */
O.preview=(el,look)=>{const r=new T.WebGLRenderer({antialias:true,alpha:true});r.outputEncoding=T.sRGBEncoding;r.toneMapping=T.ACESFilmicToneMapping;r.setPixelRatio(Math.min(devicePixelRatio,2));el.append(r.domElement);
 const s=new T.Scene();s.add(new T.HemisphereLight(0xffffff,0x888070,1));const l=new T.DirectionalLight(0xffffff,1.1);l.position.set(2,4,3);s.add(l);
 const c=new T.PerspectiveCamera(28,1,.1,50);c.position.set(0,1.25,4.4);c.lookAt(0,.85,0);let ch=new Rig.Character(look,{state:'wave'});s.add(ch.obj);
 const base=cyl(.7,.75,.08,'#d8d2c6',0,-.04,0,{to:s,seg:40});let stop=false,lt=performance.now(),ang=0;
 const size=()=>{const w=el.clientWidth,h=el.clientHeight;r.setSize(w,h);c.aspect=w/h;c.updateProjectionMatrix()};size();
 const loop=t=>{if(stop)return;const dt=Math.min(.05,(t-lt)/1000);lt=t;ang+=dt*.5;ch.obj.rotation.y=Math.sin(ang)*.6;ch.update(dt);r.render(s,c);requestAnimationFrame(loop)};requestAnimationFrame(loop);
 return {set(lk,state){s.remove(ch.obj);ch=new Rig.Character(lk,{state:state||ch.state});s.add(ch.obj)},play(st){ch.play(st)},dispose(){stop=true;r.dispose();r.domElement.remove()}}};
})();
