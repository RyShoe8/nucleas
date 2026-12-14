/* Nucleas character rig: a named bone hierarchy, parts built from an appearance spec,
   and keyframed clips blended by THREE.AnimationMixer. Facing is +z; the character's left is +x. */
(function(){
if(typeof THREE==='undefined')return;
const T=THREE;if(T.ColorManagement)T.ColorManagement.legacyMode=false;const HIP=.8;
const LOOK_DEFAULT={skin:'#e7b48f',hair:'short',hairColor:'#2d1f17',eyes:'#3b2a20',body:'average',top:'tee',topColor:'#e2603e',bottom:'trousers',pants:'#30343a',shoes:'#1d1f22',facial:'none',glasses:'none',extra:'none',acc:'none',accColor:'#222222',height:1};
const SKINS=['#f3d3b8','#e7b48f','#d39a72','#b07650','#8d5a3b','#5e3c2c'];
const HAIRS=['short','sidepart','buzz','crop','mohawk','bob','long','wavy','ponytail','bun','topknot','curly','afro','bald','cap','beanie'];
const TOPS=['tee','shirt','hoodie','sweater','blazer'];
const BODIES=['slim','average','broad','curvy'];const BOTTOMS=['trousers','jeans','shorts','skirt'];const FACIALS=['none','stubble','mustache','goatee','beard'];const GLASSES=['none','round','square'];const EXTRAS=['none','headset','headphones','earrings','lanyard','scarf','tie'];const EYES=['#3b2a20','#5a3a1e','#2f5d7c','#3d6b45','#6b6f73'];
const ACCS=['none','glasses','headphones','beard','glasses+beard'];
const mats=new Map();
function mat(c,o){const k=c+JSON.stringify(o||{});if(!mats.has(k))mats.set(k,new T.MeshStandardMaterial(Object.assign({color:c,roughness:.75,metalness:0},o||{})));return mats.get(k)}
function cap(r,l,m,seg=10){const g=new T.Mesh(new T.CapsuleGeometry(r,l,4,seg),m);g.castShadow=true;return g}
function sph(r,m,w=18,h=14){const g=new T.Mesh(new T.SphereGeometry(r,w,h),m);g.castShadow=true;return g}
function bone(name,parent,x,y,z){const b=new T.Object3D();b.name=name;b.position.set(x,y,z);parent.add(b);return b}
const BODY={slim:{sh:.165,ch:.165,wa:.13,hp:.145,arm:.9,leg:.92},average:{sh:.185,ch:.18,wa:.15,hp:.16,arm:1,leg:1},broad:{sh:.215,ch:.205,wa:.175,hp:.175,arm:1.15,leg:1.1},curvy:{sh:.17,ch:.18,wa:.138,hp:.19,arm:.95,leg:1.05}};
function norm(l){l=Object.assign({},LOOK_DEFAULT,l||{});const a=l.acc||'none';
 if(!l._n){if(a.includes('glasses')&&l.glasses==='none')l.glasses='round';if(a.includes('beard')&&l.facial==='none')l.facial='beard';if(a==='headphones'&&l.extra==='none')l.extra='headphones'}
 if(!BODY[l.body])l.body='average';return l}
const shade=(c,k)=>new T.Color(c).multiplyScalar(k).getStyle();
function lathe(pts,m,seg=22){const g=new T.Mesh(new T.LatheGeometry(pts.map(p=>new T.Vector2(p[0],p[1])),seg),m);g.castShadow=true;return g}
function cyl(rt,rb,h,m,seg=14){const g=new T.Mesh(new T.CylinderGeometry(rt,rb,h,seg),m);g.castShadow=true;return g}
function boxm(w,h,d,m){const g=new T.Mesh(new T.BoxGeometry(w,h,d),m);g.castShadow=true;return g}
function shell(r,m,o){o=o||{};const g=new T.Mesh(new T.SphereGeometry(r,o.w||26,o.h||16,o.ps||0,o.pl||Math.PI*2,o.ts||0,o.tl||Math.PI),m);g.castShadow=true;return g}
function build(look){
 look=norm(look);const P=BODY[look.body];
 const root=new T.Group();root.name='root';
 const b={};const B=(n,p,x,y,z)=>b[n]=bone(n,p,x,y,z);
 B('hips',root,0,HIP,0);B('spine',b.hips,0,.1,0);B('chest',b.spine,0,.18,0);B('neck',b.chest,0,.2,0);B('head',b.neck,0,.06,0);
 for(const s of ['L','R']){const x=s==='L'?1:-1;
  B('shoulder'+s,b.chest,x*(P.sh-.01),.13,0);B('upperArm'+s,b['shoulder'+s],x*.05,0,0);B('foreArm'+s,b['upperArm'+s],0,-.24,0);B('hand'+s,b['foreArm'+s],0,-.22,0);
  B('thigh'+s,b.hips,x*.1,-.04,0);B('shin'+s,b['thigh'+s],0,-.36,0);B('foot'+s,b['shin'+s],0,-.34,0);}
 const skin=mat(look.skin,{roughness:.55}),top=mat(look.topColor,{roughness:.82}),topD=mat(shade(look.topColor,.78),{roughness:.85}),pants=mat(look.pants,{roughness:.88}),shoe=mat(look.shoes,{roughness:.45}),sole=mat('#f1eee8',{roughness:.6}),hairM=mat(look.hairColor,{roughness:.62,metalness:.05}),dark=mat('#1b1b1d',{roughness:.4}),white=mat('#f6f4ef',{roughness:.7});
 const D=.74; // torso depth ratio
 // pelvis and torso, shaped with lathe profiles
 const pel=lathe([[0,-.13],[P.hp*.8,-.12],[P.hp,-.06],[P.hp*.98,.02],[P.wa*1.02,.09],[0,.09]],pants);pel.scale.z=D*1.02;b.hips.add(pel);
 if(look.bottom!=='skirt'){const belt=cyl(P.wa*1.05,P.wa*1.06,.03,mat('#2a2522',{roughness:.5}),20);belt.scale.z=D*1.03;belt.position.y=.06;b.hips.add(belt)}
 const low=lathe([[0,-.06],[P.wa*1.01,-.06],[P.wa,.03],[P.ch*.9,.15],[P.ch*.86,.2],[0,.2]],top);low.scale.z=D;b.spine.add(low);
 const up=lathe([[0,-.06],[P.ch*.88,-.06],[P.ch,.06],[P.sh*.98,.15],[P.sh*.86,.2],[.1,.235],[.055,.24],[0,.24]],top);up.scale.z=D;b.chest.add(up);
 const neck=cyl(.045,.05,.1,skin,12);neck.position.y=.03;b.neck.add(neck);
 // tops
 const tt=look.top;
 if(tt==='tee'||tt==='sweater'){const col=new T.Mesh(new T.TorusGeometry(.058,tt==='sweater'?.018:.01,8,20),topD);col.rotation.x=Math.PI/2;col.position.y=.232;b.chest.add(col)}
 if(tt==='sweater'){const hem=cyl(P.wa*1.06,P.wa*1.08,.05,topD,20);hem.scale.z=D*1.04;hem.position.y=-.03;b.spine.add(hem)}
 if(tt==='shirt'){for(const x of[-1,1]){const c=boxm(.07,.012,.05,top);c.position.set(x*.035,.235,.075);c.rotation.set(-.6,0,x*.5);b.chest.add(c)}for(let i=0;i<4;i++){const bt=sph(.008,white,6,6);bt.position.set(0,.18-i*.075,P.ch*D+.006);(i<2?b.chest:b.spine).add(bt);if(i>=2)bt.position.y=.2-(i-2)*.08}const pl=boxm(.012,.42,.01,topD);pl.position.set(0,.02,P.ch*D-.002);b.spine.add(pl)}
 if(tt==='hoodie'){const hood=new T.Mesh(new T.TorusGeometry(.085,.045,10,22),top);hood.rotation.x=Math.PI/2-.35;hood.position.set(0,.235,-.045);hood.castShadow=true;b.chest.add(hood);
  for(const x of[-.028,.028]){const s=cyl(.005,.005,.12,white,6);s.position.set(x,.15,P.ch*D+.012);b.chest.add(s);const t=sph(.009,white,6,6);t.position.set(x,.09,P.ch*D+.014);b.chest.add(t)}
  const pk=boxm(.2,.08,.02,topD);pk.position.set(0,.04,P.wa*D+.012);b.spine.add(pk)}
 if(tt==='blazer'){const sh=cyl(.03,.1,.24,white,3);sh.rotation.y=Math.PI;sh.position.set(0,.12,P.ch*D-.035);sh.scale.z=.25;b.chest.add(sh);
  for(const x of[-1,1]){const lp=boxm(.05,.2,.012,topD);lp.position.set(x*.05,.13,P.ch*D+.004);lp.rotation.z=x*.32;b.chest.add(lp)}
  const bt=sph(.011,dark,6,6);bt.position.set(0,.08,P.wa*D+.01);b.spine.add(bt);const hem=cyl(P.hp*1.04,P.hp*1.08,.09,top,20);hem.scale.z=D*1.08;hem.position.y=-.02;b.hips.add(hem)}
 if(look.extra==='tie'||(tt==='blazer'&&look.extra==='none'&&look.tie)){const tm=mat(look.accColor,{roughness:.5});const k=boxm(.03,.03,.02,tm);k.position.set(0,.215,P.ch*D-.01);b.chest.add(k);const tie=cyl(.022,.012,.28,tm,4);tie.position.set(0,.05,P.ch*D+.002);tie.scale.z=.3;tie.rotation.y=Math.PI/4;b.chest.add(tie)}
 // head
 const H=b.head;H.scale.setScalar(1.16);
 const skull=shell(.13,skin,{w:28,h:20});skull.scale.set(1,1.08,1.04);skull.position.y=.135;H.add(skull);
 skull.scale.set(look.body==='broad'?1.02:.97,1.12,1.06);
 for(const x of[-.128,.128]){const ear=sph(.028,skin,10,8);ear.position.set(x,.125,-.005);ear.scale.set(.55,1,.85);H.add(ear)}
 const eye=[];const iris=mat(look.eyes||'#3b2a20',{roughness:.3}),scl=mat('#fbfaf7',{roughness:.25}),glint=new T.MeshBasicMaterial({color:0xffffff});
 for(const x of[-.046,.046]){const g=new T.Group();g.position.set(x,.138,.112);H.add(g);const s=sph(.024,scl,14,12);s.scale.set(1,1,.55);g.add(s);const ir=sph(.014,iris,12,10);ir.position.z=.009;ir.scale.z=.6;g.add(ir);const pu=sph(.0075,dark,8,8);pu.position.z=.0155;pu.scale.z=.5;g.add(pu);const gl=sph(.003,glint,4,4);gl.position.set(.004,.005,.018);g.add(gl);
  const lid=shell(.027,skin,{w:14,h:8,tl:Math.PI*.5});lid.position.y=.001;lid.scale.set(1,.42,.62);lid.rotation.x=-.25;g.add(lid);eye.push(lid)
  const br=new T.Mesh(new T.CapsuleGeometry(.007,.035,3,6),hairM);br.rotation.z=Math.PI/2+(x>0?-.12:.12);br.position.set(0,.035,.012);g.add(br)}
 const nose=sph(.019,skin,10,8);nose.position.set(0,.108,.13);nose.scale.set(.85,1.15,1);H.add(nose);
 const mouth=new T.Mesh(new T.TorusGeometry(.02,.0045,6,14,Math.PI*.7),mat('#6e2b28',{roughness:.5}));mouth.rotation.z=-Math.PI*.85;mouth.scale.z=.5;mouth.position.set(0,.082,.118);mouth.name='mouth';H.add(mouth);const mo=sph(.017,mat('#3a1512',{roughness:.6}),12,8);mo.position.set(0,.08,.12);mo.scale.set(1.1,.3,.4);mo.visible=false;H.add(mo);
 const blushM=new T.MeshBasicMaterial({color:0xff7a6a,transparent:true,opacity:.12,depthWrite:false});for(const x of[-.068,.068]){const c=new T.Mesh(new T.CircleGeometry(.02,12),blushM);c.position.set(x,.1,.112);c.rotation.y=x>0?.55:-.55;H.add(c)}
 hair(H,look.hair,hairM,look);
 // facial hair
 const fh=look.facial;
 if(fh==='stubble'){const st=shell(.116,new T.MeshStandardMaterial({color:look.hairColor,transparent:true,opacity:.35,roughness:1,depthWrite:false}),{ts:Math.PI*.5,tl:Math.PI*.5});st.scale.set(.96,.84,.99);st.position.set(0,.078,.013);H.add(st)}
 if(fh==='beard'){const bd=shell(.12,hairM,{ts:Math.PI*.46,tl:Math.PI*.54});bd.scale.set(.98,.95,1.02);bd.position.set(0,.08,.014);H.add(bd)}
 if(fh==='goatee'){const g=sph(.022,hairM,10,8);g.position.set(0,.03,.1);g.scale.set(1,1.1,.7);H.add(g)}
 if(fh==='beard'||fh==='goatee'||fh==='mustache'){const m=new T.Mesh(new T.CapsuleGeometry(.011,.04,3,8),hairM);m.rotation.z=Math.PI/2;m.position.set(0,.092,.122);H.add(m);if(fh==='beard')mouth.position.z=.126}
 // glasses
 if(look.glasses!=='none'){const gm=mat(look.glasses==='square'?'#1d1d1f':'#5a3b22',{roughness:.3,metalness:.3});const sq=look.glasses==='square';
  for(const x of[-.047,.047]){const r=new T.Mesh(new T.TorusGeometry(sq?.03:.027,.0045,6,sq?4:18),gm);if(sq)r.rotation.z=Math.PI/4,r.scale.set(1.15,.85,1);r.position.set(x,.138,.135);H.add(r);const t=boxm(.004,.004,.1,gm);t.position.set(x*2.62,.14,.075);H.add(t)}
  const bridge=boxm(.026,.005,.005,gm);bridge.position.set(0,.142,.137);H.add(bridge)}
 // extras
 const am=mat(look.accColor,{roughness:.4});
 if(look.extra==='headphones'||look.extra==='headset'){const band=new T.Mesh(new T.TorusGeometry(.148,.013,6,24,Math.PI),am);band.position.y=.14;H.add(band);for(const x of(look.extra==='headset'?[.145]:[-.145,.145])){const c=cyl(.045,.045,.035,am,16);c.rotation.z=Math.PI/2;c.position.set(x,.125,0);H.add(c);const pad=cyl(.038,.038,.012,dark,14);pad.rotation.z=Math.PI/2;pad.position.set(x*.93,.125,0);H.add(pad)}
  if(look.extra==='headset'){const boom=cyl(.005,.005,.12,dark,6);boom.rotation.x=Math.PI/2-.35;boom.rotation.z=.25;boom.position.set(.115,.095,.06);H.add(boom);const mic=sph(.012,dark,8,6);mic.position.set(.075,.075,.115);H.add(mic)}}
 if(look.extra==='earrings'){for(const x of[-.128,.128]){const e=sph(.009,mat('#d8b04a',{metalness:.8,roughness:.25}),8,6);e.position.set(x,.09,.005);H.add(e)}}
 if(look.extra==='lanyard'||look.badge){for(const x of[-1,1]){const st=cyl(.005,.005,.13,am,5);st.position.set(x*.03,.16,P.ch*D-.005);st.rotation.z=x*.3;b.chest.add(st)}const badge=boxm(.05,.07,.008,white);badge.position.set(0,.09,P.ch*D+.012);b.chest.add(badge);const bs=boxm(.05,.018,.009,am);bs.position.set(0,.115,P.ch*D+.013);b.chest.add(bs)}
 if(look.extra==='scarf'){const sc=new T.Mesh(new T.TorusGeometry(.07,.03,10,20),am);sc.rotation.x=Math.PI/2;sc.position.y=.235;sc.castShadow=true;b.chest.add(sc);const tail=boxm(.05,.16,.02,am);tail.position.set(.04,.14,P.ch*D+.02);tail.rotation.z=.12;b.chest.add(tail)}
 // arms
 const sleeveFull=tt!=='tee';
 for(const s of['L','R']){const x=s==='L'?1:-1;
  const sj=sph(.057*P.arm,top,14,10);sj.position.y=-.01;b['upperArm'+s].add(sj);
  const ua=cyl(.056*P.arm,.05*P.arm,.24,top,12);ua.position.y=-.12;b['upperArm'+s].add(ua);
  if(!sleeveFull){const cuff=cyl(.066*P.arm,.064*P.arm,.03,topD,12);cuff.position.y=-.13;b['upperArm'+s].add(cuff);const lowArm=cyl(.05*P.arm,.047*P.arm,.1,skin,10);lowArm.position.y=-.19;b['upperArm'+s].add(lowArm)}
  const el=sph(.05*P.arm,sleeveFull?top:skin,10,8);b['foreArm'+s].add(el);
  const fa=cyl(.049*P.arm,.04,.21,sleeveFull&&tt!=='shirt'?top:skin,12);fa.position.y=-.105;b['foreArm'+s].add(fa);
  if(sleeveFull){const cf=cyl(.044,.045,tt==='shirt'?.05:.03,tt==='shirt'?top:topD,12);cf.position.y=tt==='shirt'?-.03:-.19;b['foreArm'+s].add(cf)}
  const palm=sph(.042,skin,12,10);palm.scale.set(.95,1.25,.6);palm.position.y=-.045;b['hand'+s].add(palm);
  const th=new T.Mesh(new T.CapsuleGeometry(.014,.03,3,6),skin);th.position.set(x*.03,-.035,.018);th.rotation.set(.4,0,x*.5);b['hand'+s].add(th);
  // legs
  const bt=look.bottom;const thighM=bt==='skirt'?mat(shade(look.pants,.7),{roughness:.7}):pants;
  const thg=cyl(.088*P.leg,.07*P.leg,.36,thighM,14);thg.position.y=-.18;b['thigh'+s].add(thg);
  if(bt==='shorts'){thg.scale.y=.6;thg.position.y=-.11;const kneeSkin=cyl(.07*P.leg,.066*P.leg,.16,skin,12);kneeSkin.position.y=-.29;b['thigh'+s].add(kneeSkin)}
  const kn=sph(.067*P.leg,bt==='shorts'?skin:thighM,10,8);b['shin'+s].add(kn);
  const shn=cyl(.066*P.leg,.052,.3,bt==='shorts'?skin:thighM,12);shn.position.y=-.15;b['shin'+s].add(shn);
  if(bt==='jeans'){const hm=cyl(.058,.058,.025,mat(shade(look.pants,.8)),12);hm.position.y=-.29;b['shin'+s].add(hm)}
  const sn=new T.Mesh(new T.CapsuleGeometry(.052,.13,4,10),shoe);sn.rotation.x=Math.PI/2;sn.scale.set(1,1,.75);sn.position.set(0,-.025,.045);sn.castShadow=true;b['foot'+s].add(sn);
  const so=boxm(.1,.022,.24,sole);so.position.set(0,-.06,.045);b['foot'+s].add(so);
 }
 if(look.bottom==='skirt'){const sk=lathe([[P.wa*1.03,.08],[P.hp*1.05,-.04],[P.hp*1.32,-.3],[0,-.3]],pants,24);sk.scale.z=D*1.15;b.hips.add(sk)}
 root.scale.setScalar(look.height);
 const blob=new T.Mesh(new T.CircleGeometry(.34,20),new T.MeshBasicMaterial({color:0x000000,transparent:true,opacity:.18,depthWrite:false}));blob.rotation.x=-Math.PI/2;blob.position.y=.012;blob.name='blob';root.add(blob);
 root.userData.bones=b;root.userData.look=look;root.userData.lids=eye;root.userData.mouth=mouth;root.userData.mouthO=mo;
 return root}
function hair(h,style,m,look){
 const add=(g,x,y,z,sx=1,sy=1,sz=1)=>{g.position.set(x,y,z);g.scale.set(sx,sy,sz);g.castShadow=true;h.add(g);return g};
 const mm=m.clone();mm.side=T.DoubleSide;
 const capS=(r,tl,o)=>{const g=shell(r,mm,Object.assign({tl:Math.PI*tl},o||{}));g.rotation.x=-.42;return g};
 const openBack=(r,tl)=>shell(r,mm,{ps:Math.PI*.78,pl:Math.PI*1.44,tl:Math.PI*tl});
 const Y=.15;
 if(style==='bald')return;
 if(style==='buzz'){add(capS(.134,.5),0,Y+.004,-.003,1,1.08,1.05);return}
 if(style==='short'){add(capS(.139,.5),0,Y+.003,-.006,1,1.1,1.05);add(sph(.085,m,14,10),.02,Y+.085,.06,1.35,.45,.85).rotation.z=-.2;return}
 if(style==='sidepart'){add(capS(.14,.5),0,Y+.005,-.006,1,1.1,1.05);add(sph(.09,m,14,10),-.04,Y+.09,.05,1.25,.5,.9).rotation.z=.35;add(sph(.06,m,12,8),.08,Y+.06,.06,1,.6,.8);return}
 if(style==='crop'){add(capS(.137,.45),0,Y+.01,-.002,1,1.06,1.03);return}
 if(style==='mohawk'){add(capS(.134,.5),0,Y+.003,-.003,1,1.08,1.04);for(let i=0;i<6;i++){const a=-.6+i*.3;add(boxm(.03,.07,.05,m),0,Y+Math.cos(a)*.15,Math.sin(a)*.15).rotation.x=a}return}
 if(style==='bun'||style==='topknot'){add(capS(.141,.55),0,Y,-.006,1,1.1,1.05);add(sph(style==='topknot'?.055:.06,m,14,10),0,style==='topknot'?Y+.16:Y+.07,style==='topknot'?-.01:-.14);return}
 if(style==='ponytail'){add(capS(.141,.55),0,Y,-.006,1,1.1,1.05);const t=add(new T.Mesh(new T.CapsuleGeometry(.04,.16,4,10),m),0,Y-.05,-.16);t.rotation.x=.35;add(sph(.022,mat('#c0392b'),8,6),0,Y+.04,-.135);return}
 if(style==='long'||style==='wavy'){add(capS(.143,.56),0,Y,-.006,1,1.1,1.05);add(openBack(.152,.82),0,Y-.005,-.01,1,1.18,1.02);if(style==='wavy'){for(let i=0;i<7;i++){const a=Math.PI*.95+i*.18;add(sph(.04,m,10,8),Math.cos(a)*.15,Y-.11-(i%2)*.02,Math.sin(a)*.12-.02)}}return}
 if(style==='bob'){add(capS(.143,.56),0,Y,-.006,1,1.1,1.05);add(openBack(.15,.72),0,Y-.003,-.008,1.04,1.08,1.02);add(sph(.085,m,14,10),0,Y+.085,.065,1.4,.42,.8);return}
 if(style==='curly'){for(let i=0;i<16;i++){const a=i/16*Math.PI*2,r=.125;add(sph(.052,m,10,8),Math.cos(a)*r,Y+.05+Math.sin(i*1.7)*.025,Math.sin(a)*r*.92-.015)}add(sph(.115,m,14,10),0,Y+.09,-.01,1,.7,1);return}
 if(style==='afro'){add(openBack(.19,.75),0,Y+.04,-.03,1,1,1);add(sph(.15,m,16,12),0,Y+.11,-.02,1.1,.8,1.05);return}
 if(style==='cap'){const cm=mat(look.accColor==='#222222'?'#2c6b4b':look.accColor,{roughness:.6});add(capS(.135,.5),0,Y-.005,-.004,1,1.02,1.04);add(new T.Mesh(new T.SphereGeometry(.146,22,12,0,Math.PI*2,0,Math.PI*.5),cm),0,Y+.01,0,1,1,1.02);const brim=new T.Mesh(new T.CylinderGeometry(.11,.11,.014,20,1,false,-Math.PI/2,Math.PI),cm);add(brim,0,Y+.02,.1,1,1,1.25);add(sph(.014,cm,6,6),0,Y+.155,0);return}
 if(style==='beanie'){const bm=mat(look.accColor==='#222222'?'#b4563a':look.accColor,{roughness:.95});add(new T.Mesh(new T.SphereGeometry(.15,22,12,0,Math.PI*2,0,Math.PI*.55),bm),0,Y+.01,0,1,1.12,1.03);add(new T.Mesh(new T.TorusGeometry(.138,.024,8,26),bm),0,Y+.03,0).rotation.x=Math.PI/2;add(sph(.03,bm,10,8),0,Y+.18,0);return}
}

/* ---------- clips ---------- */
const e2q=(x,y,z)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z,'XYZ'));
function clip(name,dur,frames,loop=true){
 // frames: {bone:[[t,x,y,z],...]}, special 'hipsPos':[[t,x,y,z]]
 const tracks=[];
 for(const [bn,kf] of Object.entries(frames)){
  const times=kf.map(k=>k[0]);
  if(bn==='hipsPos'){tracks.push(new T.VectorKeyframeTrack('hips.position',times,kf.flatMap(k=>[k[1],k[2],k[3]])));continue}
  tracks.push(new T.QuaternionKeyframeTrack(bn+'.quaternion',times,kf.flatMap(k=>e2q(k[1],k[2],k[3]).toArray())));
 }
 const c=new T.AnimationClip(name,dur,tracks);c.userData={loop};return c}
const ALL=['hips','spine','chest','neck','head','shoulderL','shoulderR','upperArmL','upperArmR','foreArmL','foreArmR','handL','handR','thighL','thighR','shinL','shinR','footL','footR'];
function pose(base,over){const o={};ALL.forEach(n=>o[n]=[0,0,0]);Object.assign(o,base,over||{});return o}
// build a looping clip from keyposes [{t, pose}] where pose maps bone->[x,y,z]
function fromPoses(name,dur,keys,hips){
 const fr={};ALL.forEach(n=>fr[n]=keys.map(k=>[k.t,...(k.p[n]||[0,0,0])]));
 if(hips)fr.hipsPos=hips;
 return clip(name,dur,fr)}
const STAND={upperArmL:[.05,0,.08],upperArmR:[.05,0,-.08],foreArmL:[-.12,0,0],foreArmR:[-.12,0,0]};
const SIT={thighL:[-1.55,0,.04],thighR:[-1.55,0,-.04],shinL:[1.5,0,0],shinR:[1.5,0,0],footL:[0,0,0],footR:[0,0,0]};
const SITH=y=>[[0,0,y-.08,0]];
function makeClips(){
 const C={};
 const st=(o)=>pose(STAND,o),si=(o)=>pose(Object.assign({},STAND,SIT),o);
 C.idle=fromPoses('idle',3,[{t:0,p:st({chest:[0,0,0],head:[0,0,0]})},{t:1.5,p:st({chest:[-.03,0,0],head:[.04,.1,0],upperArmL:[.02,0,.1],upperArmR:[.02,0,-.1]})},{t:3,p:st({chest:[0,0,0],head:[0,0,0]})}],[[0,0,HIP,0],[1.5,0,HIP-.01,0],[3,0,HIP,0]]);
 const wk=(a)=>st({thighL:[-.55*a,0,0],thighR:[.55*a,0,0],shinL:[a<0?.7:.1,0,0],shinR:[a>0?.7:.1,0,0],footL:[a>0?-.2:.1,0,0],footR:[a<0?-.2:.1,0,0],upperArmL:[.5*a,0,.08],upperArmR:[-.5*a,0,-.08],foreArmL:[-.35,0,0],foreArmR:[-.35,0,0],spine:[.05,.06*a,0],chest:[0,-.1*a,0],head:[0,.05*a,0]});
 C.walk=fromPoses('walk',1,[{t:0,p:wk(1)},{t:.25,p:wk(0)},{t:.5,p:wk(-1)},{t:.75,p:wk(0)},{t:1,p:wk(1)}],[[0,0,HIP-.02,0],[.25,0,HIP+.02,0],[.5,0,HIP-.02,0],[.75,0,HIP+.02,0],[1,0,HIP-.02,0]]);
 const ty=(k)=>si({spine:[.08,0,0],chest:[.06,0,0],head:[.12+k*.02,k*.04,0],upperArmL:[-.55,0,.2],upperArmR:[-.55,0,-.2],foreArmL:[-1.05+k*.08,0,-.15],foreArmR:[-1.05-k*.08,0,.15],handL:[.2,0,0],handR:[.2,0,0]});
 C.type=fromPoses('type',.6,[{t:0,p:ty(1)},{t:.15,p:ty(-1)},{t:.3,p:ty(1)},{t:.45,p:ty(-1)},{t:.6,p:ty(1)}],SITH(.55));
 const rz=(k)=>si({chest:[-.04,0,0],head:[-.08,.15,0],upperArmR:[-2.95,0,-.15+k*.12],foreArmR:[-.25,0,0],handR:[0,0,k*.25],upperArmL:[-.5,0,.2],foreArmL:[-1,0,-.1]});
 C.raise=fromPoses('raise',1,[{t:0,p:rz(1)},{t:.5,p:rz(-1)},{t:1,p:rz(1)}],SITH(.55));
 const tk=(k)=>si({spine:[-.04,0,0],head:[.05*k,.18*k,0],upperArmL:[-.6,0,.35+.2*k],upperArmR:[-.7,0,-.35+.15*k],foreArmL:[-1.1+.3*k,0,0],foreArmR:[-1.2-.3*k,0,0],handL:[0,.3*k,0],handR:[0,-.3*k,0]});
 C.talkSit=fromPoses('talkSit',2.4,[{t:0,p:tk(0)},{t:.6,p:tk(1)},{t:1.2,p:tk(-.6)},{t:1.8,p:tk(.8)},{t:2.4,p:tk(0)}],SITH(.55));
 C.listenSit=fromPoses('listenSit',3,[{t:0,p:si({spine:[-.05,0,0],head:[.05,-.1,0],upperArmL:[-.35,0,.15],upperArmR:[-.35,0,-.15],foreArmL:[-.9,0,-.3],foreArmR:[-.9,0,.3]})},{t:1.5,p:si({spine:[-.05,0,0],head:[.12,.05,0],upperArmL:[-.35,0,.15],upperArmR:[-.35,0,-.15],foreArmL:[-.9,0,-.3],foreArmR:[-.9,0,.3]})},{t:3,p:si({spine:[-.05,0,0],head:[.05,-.1,0],upperArmL:[-.35,0,.15],upperArmR:[-.35,0,-.15],foreArmL:[-.9,0,-.3],foreArmR:[-.9,0,.3]})}],SITH(.55));
 const ts=(k)=>st({head:[.05*k,.2*k,0],upperArmL:[-.5,0,.3+.2*k],upperArmR:[-.6,0,-.3+.15*k],foreArmL:[-1+.3*k,0,0],foreArmR:[-1.1-.3*k,0,0],spine:[0,.08*k,0]});
 C.talk=fromPoses('talk',2.4,[{t:0,p:ts(0)},{t:.6,p:ts(1)},{t:1.2,p:ts(-.6)},{t:1.8,p:ts(.8)},{t:2.4,p:ts(0)}]);
 const dr=(k)=>st({upperArmR:[-.3-.9*k,0,-.25],foreArmR:[-1.3-.9*k,0,.2],handR:[0,0,0],head:[-.25*k,0,0],chest:[-.06*k,0,0]});
 C.drink=fromPoses('drink',4,[{t:0,p:dr(0)},{t:1,p:dr(0)},{t:1.6,p:dr(1)},{t:2.4,p:dr(1)},{t:3,p:dr(0)},{t:4,p:dr(0)}]);
 const pl=(k)=>st({spine:[.55,0,0],chest:[.25,0,0],head:[-.55,0,0],thighL:[-.25,0,.05],thighR:[.15,0,-.05],shinL:[.25,0,0],upperArmL:[-1.25,0,.25],foreArmL:[-.2,0,0],upperArmR:[-.2+.35*k,0,-.15],foreArmR:[-1.5+.15*k,0,.2]});
 C.pool=fromPoses('pool',2.2,[{t:0,p:pl(0)},{t:.7,p:pl(1)},{t:1.1,p:pl(1)},{t:1.3,p:pl(-.6)},{t:2.2,p:pl(0)}],[[0,0,HIP-.08,0],[2.2,0,HIP-.08,0]]);
 const gm=(k)=>si({spine:[-.2,0,0],chest:[-.05,0,0],head:[.15,0,0],upperArmL:[-.55,0,.15],upperArmR:[-.55,0,-.15],foreArmL:[-1.25+.05*k,0,-.45],foreArmR:[-1.25-.05*k,0,.45],handL:[0,0,.2*k],handR:[0,0,-.2*k]});
 C.game=fromPoses('game',.5,[{t:0,p:gm(1)},{t:.25,p:gm(-1)},{t:.5,p:gm(1)}],SITH(.48));
 const ch=(k)=>st({upperArmL:[-2.8,0,.35+.15*k],upperArmR:[-2.8,0,-.35-.15*k],foreArmL:[-.3,0,0],foreArmR:[-.3,0,0],head:[-.2,0,0]});
 C.cheer=fromPoses('cheer',.8,[{t:0,p:ch(0)},{t:.4,p:ch(1)},{t:.8,p:ch(0)}],[[0,0,HIP,0],[.4,0,HIP+.07,0],[.8,0,HIP,0]]);
 const wv=(k)=>st({upperArmR:[-.3,0,-2.5],foreArmR:[0,0,-.4+.5*k],head:[0,-.1,0]});
 C.wave=fromPoses('wave',1,[{t:0,p:wv(1)},{t:.25,p:wv(-1)},{t:.5,p:wv(1)},{t:.75,p:wv(-1)},{t:1,p:wv(1)}]);
 C.sit=fromPoses('sit',3,[{t:0,p:si({spine:[-.12,0,0],upperArmL:[-.3,0,.2],upperArmR:[-.3,0,-.2],foreArmL:[-.8,0,0],foreArmR:[-.8,0,0]})},{t:1.5,p:si({spine:[-.15,0,0],head:[.05,.12,0],upperArmL:[-.3,0,.2],upperArmR:[-.3,0,-.2],foreArmL:[-.8,0,0],foreArmR:[-.8,0,0]})},{t:3,p:si({spine:[-.12,0,0],upperArmL:[-.3,0,.2],upperArmR:[-.3,0,-.2],foreArmL:[-.8,0,0],foreArmR:[-.8,0,0]})}],SITH(.48));
 const pt=(k)=>st({upperArmR:[-1.45,0,-.15],foreArmR:[-.1,0,0],handR:[0,0,0],head:[.1,.3,0],chest:[0,.15,0],upperArmL:[.05,0,.1+k*.03]});
 C.point=fromPoses('point',2,[{t:0,p:pt(0)},{t:1,p:pt(1)},{t:2,p:pt(0)}]);
 return C}
let CLIPS=null;
const SEATED=new Set(['type','raise','talkSit','listenSit','game','sit']);
class Character{
 constructor(look,opts={}){this.look=Object.assign({},LOOK_DEFAULT,look);this.obj=build(this.look);this.mixer=new T.AnimationMixer(this.obj);CLIPS=CLIPS||makeClips();this.actions={};this.state=null;this.id=opts.id;this.play(opts.state||'idle',0)}
 action(n){if(!this.actions[n]){const a=this.mixer.clipAction(CLIPS[n]);a.setLoop(T.LoopRepeat);this.actions[n]=a}return this.actions[n]}
 play(n,fade=.35){if(n===this.state)return;const next=this.action(n);next.reset();next.enabled=true;next.setEffectiveWeight(1);next.timeScale=1;next.time=Math.random()*CLIPS[n].duration;
  if(this.state&&fade>0){next.play();this.action(this.state).crossFadeTo(next,fade,false)}else{Object.values(this.actions).forEach(a=>a!==next&&a.stop());next.play()}this.state=n}
 seated(){return SEATED.has(this.state)}
 update(dt){this.mixer.update(dt);const u=this.obj.userData;this.bt=(this.bt??(2+Math.random()*3))-dt;let k=0;if(this.bt<0){k=1-Math.abs(this.bt+.08)/.08;if(this.bt<-.16)this.bt=2.5+Math.random()*3.5}
  if(u.lids)u.lids.forEach(l=>{l.parent.scale.y=1-.88*Math.max(0,k)});
  if(u.mouth&&u.mouthO){const talking=this.state==='talk'||this.state==='talkSit'||this.speaking;this.mt=(this.mt||0)+dt;u.mouth.visible=!talking;u.mouthO.visible=talking;if(talking)u.mouthO.scale.y=.15+Math.abs(Math.sin(this.mt*9)*Math.sin(this.mt*3.7))*.75}}
 rebuild(look){const p=this.obj.parent,pos=this.obj.position.clone(),rot=this.obj.rotation.y,st=this.state,ud=this.obj.userData.agent;this.mixer.stopAllAction();if(p)p.remove(this.obj);this.look=Object.assign({},LOOK_DEFAULT,look);this.obj=build(this.look);this.obj.position.copy(pos);this.obj.rotation.y=rot;this.obj.userData.agent=ud;if(p)p.add(this.obj);this.mixer=new T.AnimationMixer(this.obj);this.actions={};this.state=null;this.play(st||'idle',0)}
}
window.Rig={Character,LOOK_DEFAULT,SKINS,HAIRS,TOPS,ACCS,BODIES,BOTTOMS,FACIALS,GLASSES,EXTRAS,EYES,build};
})();
