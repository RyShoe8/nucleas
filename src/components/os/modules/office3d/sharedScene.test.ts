import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { expect, it } from 'vitest';
import { buildOfficeData } from './officeData';
import { TEAM_ROLES } from '@/lib/companies/teamRoles';

// Run the shipped scene, character rigs and pathfinder with only GPU and DOM drawing stubbed.
function viewer(you:string, opened:number) {
  let localTime=0, frame=(_t:number)=>{};
  const noop=()=>{};
  const dom:object=new Proxy({dataset:{},getContext:()=>dom},{get:(o,k)=>Reflect.get(o,k)??noop});
  const observer=class {observe=noop;disconnect=noop};
  const env=createContext({console,performance:{now:()=>localTime},devicePixelRatio:1,
    requestAnimationFrame:(fn:typeof frame)=>{frame=fn;return 1;},cancelAnimationFrame:noop,
    matchMedia:()=>({matches:false,addEventListener:noop,removeEventListener:noop}),
    ResizeObserver:observer,MutationObserver:observer,document:{documentElement:dom,createElement:()=>dom}});
  runInContext('window=globalThis',env);
  for (const name of ['three.min','rig','office'])runInContext(readFileSync('public/office/3d/'+name+'.js','utf8'),env);
  env.THREE.WebGLRenderer=class {shadowMap={};setPixelRatio=noop;setSize=noop;render=noop;dispose=noop};
  const data=buildOfficeData({you,companies:[],working:[],people:['a','b'].map(id=>({id,name:id,role:'User'})),
    mates:TEAM_ROLES.filter(role=>role!=='tester').map(role=>({role,name:role,roleName:role,showBreaks:true,look:null}))});
  const shared={offset:opened,tv:false,pool:{id:'h:b',start:1600000}};
  env.Office.init({prepend:noop,clientWidth:900,clientHeight:600},data,{shared:()=>shared,breaks:()=>true});
  env.Office.reset();env.Office.active(true);
  return {dispose:env.Office.dispose,at(time:number){
    localTime=time-opened;frame(localTime);
    const positions:Record<string,unknown>={};
    env.Office.project((_:unknown,agents:Record<string,{mode:string;ch:{obj:{position:{x:number;z:number}}}}>)=>{
      for(const [id,a] of Object.entries(agents)) positions[id]=[a.mode,a.ch.obj.position.x,a.ch.obj.position.z];
    });
    return positions;
  }};
}
it('agrees after a late join and a suspended window, including the person walking to pool',()=>{
  const first=viewer('a',1450000), second=viewer('b',1601000);
  try {
    first.at(1450000);first.at(1479000);
    for(const time of [1602000,1619000,1630000,1690000,1885000]){
      const positions=first.at(time);
      expect(second.at(time)).toEqual(positions);
      if(time===1602000)expect(positions['h:b']).toMatchObject(['walk',expect.any(Number),expect.any(Number)]);
    }
  } finally {first.dispose();second.dispose();}
},15000);
