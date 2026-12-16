import {expect,vi,it,beforeAll,afterAll} from 'vitest';
import {NextRequest} from 'next/server';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import {POST} from './route';
import {execute} from '@/lib/operator/execute';
import {labelKey,observe,verified,type Run} from '@/lib/operator/workflow';
import type {DesktopFrame} from '@/lib/operator/desktop';

const viewer=vi.hoisted(()=>({organizationId:'o',userId:'me',admin:true}));
vi.mock('@/lib/companies/osRouteContext',()=>({requireCompanyViewer:async()=>viewer}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:async()=>({}),isCompanyManager:()=>viewer.admin}));
vi.mock('@/lib/operator/members',()=>({members:async()=>[{id:'a'.repeat(24)},{id:'b'.repeat(24)}]}));
let db:MongoMemoryServer;
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri());await mongoose.model('OperatorJournal').init();});
afterAll(async()=>{await mongoose.disconnect();await db.stop();});
const app='c'.repeat(64);
async function call(cmd:object,member='a',company='d'){
    const res=await POST(new NextRequest('http://localhost/',{method:'POST',body:JSON.stringify({app,member:member.repeat(24),company:company.repeat(24),cmd})}));
    return res.json();
}
const frame=(expanded:boolean):DesktopFrame=>({app,name:'Private title',layout:'L',controls:[{
    kind:'TreeItem',label:'Private label',id:'native',ops:[expanded?'collapse':'expand'],x:0,y:0,w:25,h:25
}]});
async function start(){
    const objective={target:await labelKey('Private label'),state:'expanded'};
    return (await call({type:'start',task:'Expand',objective})).run as Run;
}
const save=async(cmd:object)=>(await call(cmd)).run;
it('locks each step, reconciles after crash without acting twice, tests and publishes only with approval',async()=>{
    const run=await start();
    expect(await start()).toBeUndefined();
    const before=await observe(frame(false));
    const move={kind:'TreeItem',op:'expand',key:before[0].key};
    const reserve={type:'reserve',before,move,revision:0,id:run.id};
    const results=await Promise.all([call(reserve),call(reserve)]);
    expect(results.filter(r=>r.run)).toHaveLength(1);
    const load={type:'load'};
    const data=await call(load);
    expect(JSON.stringify(data)).not.toContain('Private');
    viewer.userId='other';
    expect((await call(load)).runs).toHaveLength(0);
    viewer.userId='me';
    let expanded=false;
    const bridge=vi.fn(async()=>frame(expanded));
    const options={save,bridge,signal:new AbortController().signal,display:vi.fn(),propose:vi.fn()};
    const paused=await execute(data.runs[0],app,options);
    expect(paused.status).toBe('paused');
    expect((await call({type:'build',id:run.id,name:'Expand panels'})).error).toBeTruthy();
    expanded=true;
    expect((await execute(paused,app,options)).status).toBe('complete');
    expect(bridge.mock.calls).toEqual([[{mode:'inspect'}],[{mode:'inspect'}]]);
    const {tool}=await call({type:'build',id:run.id,name:'Expand panels'});
    expect(tool.steps).toEqual([move]);
    viewer.admin=false;
    const publish={type:'publish',id:run.id,active:true};
    expect((await call(publish)).error).toBeTruthy();
    expect((await call(load,'b')).tools).toHaveLength(0);
    viewer.admin=true;
    expect((await call(publish)).ok).toBe(true);
    expect((await call(load,'b','e')).tools).toHaveLength(0);
    const shared=(await call(load,'b')).tools[0];
    expect(shared.active).toBe(true);
    const replay=(await call({type:'start',toolId:tool.id,objective:tool.objective,task:tool.name},'b')).run;
    expanded=false;
    const done=await execute(replay,app,{...options,tool:shared,save:async c=>(await call(c,'b')).run,bridge:async req=>{
        if(req.mode==='act')expanded=true;
        return frame(expanded);
    }});
    expect(done.status).toBe('complete');
    expect(options.propose).not.toHaveBeenCalled();
});
it('navigates across consent windows and stops on evidence, with no replay after a tool is disabled',async()=>{
    const target=await labelKey('Result');
    const objective={target,state:'visible'};
    const run=(await call({type:'start',task:'Find result',objective})).run;
    let position=0,approvals=0;
    const current=():DesktopFrame=>({...frame(false),controls:[
        {...frame(false).controls[0],kind:'Pane',ops:['down'],scroll:position*20},
        ...(position===4?[{...frame(false).controls[0],label:'Result'}]:[])
    ]});
    const options={save,display:vi.fn(),signal:new AbortController().signal,propose:async()=>({index:0,action:'down'}),
        bridge:async(req:{mode:string})=>{
            if(req.mode==='navigate')approvals++;
            if(req.mode==='act')position++;
            return current();
        }};
    const done=await execute(run,app,options);
    expect(done.status).toBe('complete');
    expect(done.trace).toHaveLength(4);
    expect(approvals).toBe(2);
    const {tool}=await call({type:'build',id:run.id,name:'Find result'});
    expect((await call({type:'publish',id:tool.id,active:true})).ok).toBe(true);
    const replay=(await call({type:'start',task:tool.name,objective,toolId:tool.id})).run;
    await call({type:'publish',id:tool.id,active:false});
    position=0;
    expect((await call({type:'reserve',id:replay.id,revision:0,move:tool.steps[0],before:await observe(current())})).error).toBeTruthy();
    const paused=await execute(replay,app,{...options,tool:{...tool,active:true},bridge:async()=>frame(false)});
    expect(paused.reason).toBe('Tool no longer matches');
    expect(position).toBe(0);
});
it('verifies movement and refuses ambiguous matches or mere layout changes',async()=>{
    const row={...(await observe(frame(false)))[0],scroll:10,ops:['down' as const]};
    const move={kind:row.kind,op:'down' as const,key:row.key};
    expect(verified({move,before:[row],after:[{...row,scroll:20}]})).toBe(true);
    expect(verified({move,before:[row],after:[{...row,scroll:5}]})).toBe(false);
    expect(verified({move,before:[row,row],after:[{...row,scroll:20}]})).toBe(false);
});
