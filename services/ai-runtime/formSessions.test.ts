import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const submit = vi.hoisted(() => vi.fn());
vi.mock('./publicSubmission', () => ({ submitPublicListing: submit }));
import { startFormSession, advanceFormSession, interactFormSession } from './formSessions';
import { FORM_TIMING } from '../../src/lib/submissions/timing';
const input = { url: 'https://directory.org/add', targetUrl: 'https://business.org/', companyName: 'Business', description: 'Approved copy', fields: [] };
it('targets nested scrolling and releases a dragged scrollbar even when movement fails',async()=>{
    const events:string[]=[];
    const page={evaluate:vi.fn().mockResolvedValue({width:1280,height:900}),title:async()=>'Form',screenshot:async()=>Buffer.from('png'),mouse:{
        move:vi.fn(async(x:number,y:number,options?:unknown)=>{events.push(`move:${x},${y}`);if(options)throw Error('lost target');}),
        wheel:async(_x:number,y:number)=>{events.push(`wheel:${y}`);},down:async()=>{events.push('down');},up:async()=>{events.push('up');},
    }};
    submit.mockImplementationOnce(async(_input,options)=>{await options.humanHandoff(page,{status:'manual',url:input.url,message:'Human step'});return {status:'manual',url:input.url,message:'Closed'};});
    const first=await startFormSession(input);
    if(first.state!=='finished'||!first.result.handoff)throw Error('Expected handoff');
    const h=first.result.handoff;
    await interactFormSession(h.sessionId,h.revision,{type:'scroll',x:100,y:200,deltaY:300});
    expect(events).toEqual(['move:100,200','wheel:300']);events.length=0;
    await expect(interactFormSession(h.sessionId,h.revision,{type:'drag',x:100,y:200,toX:100,toY:400})).rejects.toThrow('lost target');
    expect(events).toEqual(['move:100,200','down','move:100,400','up']);
    await advanceFormSession({sessionId:h.sessionId,cancel:true});
});
it.each([false,true])('returns lossless frames with a bounded photo-heavy fallback (%s)',async large=>{
    const screenshot=vi.fn().mockResolvedValueOnce(Buffer.alloc(large?1_000_001:100)).mockResolvedValueOnce(Buffer.from('jpeg'));
    const page={evaluate:vi.fn().mockResolvedValue({width:1280,height:900}),title:vi.fn().mockResolvedValue('Form'),screenshot};
    submit.mockImplementationOnce(async (_input,options)=>{
        await options.humanHandoff(page,{status:'manual',url:input.url,message:'Human step'});
        return {status:'manual',url:input.url,message:'Closed'};
    });
    const first=await startFormSession(input);
    if(first.state!=='finished'||!first.result.handoff)throw Error('Expected handoff');
    const h=first.result.handoff,frame=await interactFormSession(h.sessionId,h.revision);
    expect(frame).toMatchObject({width:1280,height:900,mimeType:large?'image/jpeg':'image/png'});
    expect(screenshot).toHaveBeenNthCalledWith(1,{type:'png',fullPage:false,scale:'css'});
    if(large)expect(screenshot).toHaveBeenNthCalledWith(2,{type:'jpeg',quality:90,fullPage:false,scale:'css'});
    else expect(screenshot).toHaveBeenCalledTimes(1);
    await advanceFormSession({sessionId:h.sessionId,cancel:true});
});
beforeEach(() => {
    vi.useFakeTimers();
    submit.mockImplementation(async (_input, options) => {
        const decision = await options.decide({ step: 2, url: 'https://directory.org/details', title: 'Details', forms: [], headings: [], alerts: [], blockers: [] });
        return { status: 'manual', url: 'https://directory.org/details', message: decision.reason };
    });
});
afterEach(async () => { await vi.runAllTimersAsync(); vi.useRealTimers(); });
it('keeps the same browser waiting past the old 75-second expiry so a fallback can answer', async () => {
    const first = await startFormSession(input);
    if (first.state !== 'waiting') throw Error('Expected a waiting form.');
    await vi.advanceTimersByTimeAsync(90_000);
    expect(await advanceFormSession({ sessionId: first.sessionId })).toMatchObject({ state: 'waiting', revision: first.revision });
    const result = await advanceFormSession({ sessionId: first.sessionId, revision: first.revision, decision: { action: 'handoff', reason: 'Fallback answered with a specific missing field.' } });
    expect(result).toMatchObject({ state: 'finished', result: { message: 'Fallback answered with a specific missing field.' } });
});
it('still closes an abandoned planner lease rather than leaving a browser indefinitely', async () => {
    const first = await startFormSession(input);
    if (first.state !== 'waiting') throw Error('Expected a waiting form.');
    await vi.advanceTimersByTimeAsync(FORM_TIMING.plannerLeaseMs+1);
    expect(await advanceFormSession({ sessionId: first.sessionId })).toMatchObject({ state: 'finished', result: { message: expect.stringContaining('browser session expired') } });
});
it('does not let a late decision extend the overall browser lifetime', async () => {
    submit.mockImplementationOnce(async (_input, options) => {
        const observation = { step: 2, url: input.url, title: 'Details', forms: [], headings: [], alerts: [], blockers: [] };
        await options.decide(observation);
        const decision = await options.decide(observation);
        return { status: 'manual', url: input.url, message: decision.reason };
    });
    const first = await startFormSession(input);
    if (first.state !== 'waiting') throw Error('Expected a waiting form.');
    vi.setSystemTime(Date.now()+FORM_TIMING.sessionMs-50_000);
    const next = await advanceFormSession({ sessionId: first.sessionId, revision: first.revision, decision: { action: 'wait', reason: 'Inspect next control.' } });
    expect(next.state).toBe('waiting');
    await vi.advanceTimersByTimeAsync(50_001);
    expect(await advanceFormSession({ sessionId: first.sessionId })).toMatchObject({ state: 'finished', result: { message: expect.stringContaining('browser session expired') } });
});
it('delivers a credential once for the matching revision without exposing it in session replies', async () => {
    const password='N9!SyntheticPrivateSessionPassword123';let consumed=0;
    submit.mockImplementationOnce(async (_input, options) => {
        await options.decide({step:1,url:input.url,title:'Create account',forms:[],headings:[],alerts:[],blockers:[]});
        expect(options.takeAccountSecret()).toEqual({credentials:{email:'listing@business.org',password}});consumed++;
        expect(options.takeAccountSecret()).toBeUndefined();
        return {status:'manual',url:input.url,message:'Fixture complete'};
    });
    const first=await startFormSession({...input,accountAccess:true,contactEmail:'listing@business.org'});
    if(first.state!=='waiting')throw Error('Expected waiting');
    const command={sessionId:first.sessionId,revision:first.revision,decision:{action:'account',mode:'register',form:0,button:0,reason:'Use a managed account.'},accountSecret:{credentials:{email:'listing@business.org',password}}};
    expect((await advanceFormSession({...command,revision:first.revision-1})).state).toBe('waiting');
    expect(consumed).toBe(0);
    const done=await advanceFormSession(command);
    expect(done.state).toBe('finished');expect(JSON.stringify(done)).not.toContain(password);
    expect(await advanceFormSession(command)).toEqual(done);expect(consumed).toBe(1);
});


it('retains the same browser for a human and resumes exactly once', async () => {
    let resumed=0;
    submit.mockImplementationOnce(async (_input, options) => {
        const resume = await options.humanHandoff({}, {status:'manual',url:input.url,message:'Complete the human step.'});
        if(resume) resumed++;
        return {status:'manual',url:input.url,message:resume?'Resumed original browser':'Closed'};
    });
    const first=await startFormSession(input);
    if(first.state!=='finished'||!first.result.handoff) throw Error('Expected retained browser');
    const h=first.result.handoff;
    await expect(advanceFormSession({sessionId:h.sessionId,revision:h.revision-1,resume:true})).rejects.toThrow();
    expect(resumed).toBe(0);
    expect(await advanceFormSession({sessionId:h.sessionId,revision:h.revision,resume:true})).toMatchObject({state:'finished',result:{message:'Resumed original browser'}});
    await expect(advanceFormSession({sessionId:h.sessionId,revision:h.revision,resume:true})).rejects.toThrow();
    expect(resumed).toBe(1);
});
it('expires abandoned human browsers without resuming automation', async () => {
    let resumed: boolean|undefined;
    submit.mockImplementationOnce(async (_input, options) => {
        resumed=await options.humanHandoff({}, {status:'manual',url:input.url,message:'Human step'});
        return {status:'manual',url:input.url,message:'Closed'};
    });
    const first=await startFormSession(input);
    expect(first.state).toBe('finished');
    await vi.advanceTimersByTimeAsync(15*60_000+1);
    expect(resumed).toBe(false);
});
