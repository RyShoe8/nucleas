import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ ask: vi.fn(), browser: vi.fn() }));
vi.mock('@/lib/ai/engine/ask', () => ({ askEngine: mocks.ask }));
vi.mock('@/lib/ai/engine/select', () => ({ readEngineSettings: async () => ({ defaultCostLevel:'medium' }) }));
vi.mock('@/lib/ai/tools/browserClient', () => ({ browserWorkerCall: mocks.browser, BrowserWorkerError: class extends Error { status=500; } }));
import { guidedFormSubmission } from './formPlanner';
import { FORM_TIMING } from './timing';
const input = { url:'https://directory.org/add',targetUrl:'https://business.org/',companyName:'Business',description:'Approved copy',fields:[] };
const observation = {step:2,url:'https://directory.org/details?token=secret',title:'Your listing',headings:['Your listing'],alerts:[],blockers:[],forms:[{selector:'SECRET_SELECTOR',action:'https://directory.org/submit',method:'post',text:'Choose a free listing.',blocked:[],fields:[{label:'Company',name:'business',type:'text',required:true,selector:'SECRET_CONTROL',options:[]}],buttons:[{label:'Free',selector:'SECRET_BUTTON',action:'https://directory.org/submit',method:'post',step:'submit'}]}]};
const action = {action:'advance',form:0,button:0,mappings:[{field:0,source:0}],reason:'Map the approved business name to Company and use the free button.'};
beforeEach(()=>{
    vi.resetAllMocks();
    mocks.browser.mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:2,observation}).mockResolvedValue({state:'finished',result:{status:'submitted',url:input.url,message:'Received',confirmation:'Submission received'}});
    mocks.ask.mockImplementation(async opts=>{opts.onAttempt({model:'routed-model',free:false,costMicros:1500});return {text:JSON.stringify(action),model:'routed-model',usedFallback:false,costMicros:1500};});
});
it('uses the shared planning route and approved source indexes, records the instructions and cost, and keeps selectors out of model context',async()=>{
    const record = vi.fn();
    const result = await guidedFormSubmission(input,{organizationId:'org',userId:'user',level:'low',onAttempt:record});
    expect(mocks.ask).toHaveBeenCalledWith(expect.objectContaining({need:'plan',level:'low'}));
    const prompt=mocks.ask.mock.calls[0][0].user;
    expect(prompt).toContain('Approved copy'); expect(prompt).not.toContain('SECRET_'); expect(prompt).not.toContain('token=secret');
    expect(mocks.browser).toHaveBeenLastCalledWith('/submissions/listing',{mode:'guided_step',sessionId:'opaque',revision:2,decision:action},expect.anything());
    expect(result.costMicros).toBe(1500); expect(result.modelPath?.[0]).toMatchObject({model:'routed-model',outcome:expect.stringContaining('advance:')}); expect(record).toHaveBeenCalledOnce();
});
it('validates model JSON through the engine and hands off when no usable model answer is available',async()=>{
    mocks.ask.mockImplementation(async opts=>{
        expect(opts.validate('null')).toContain('valid JSON');
        expect(opts.validate(JSON.stringify({...action,selector:'invented'}))).toContain('valid JSON');
        expect(opts.validate(JSON.stringify(action))).toBeNull();
        return null;
    });
    await guidedFormSubmission(input,{organizationId:'org',userId:'user',level:'free'});
    expect(mocks.browser.mock.calls[1][1].decision).toMatchObject({action:'handoff'});
});
it('gives the decision enough room for full model attempts and keeps the browser lease longer than the decision',async()=>{
    mocks.ask.mockImplementation(async opts=>{
        expect(opts.attemptTimeoutMs).toBe(60_000);
        expect(opts.maxAttempts).toBe(3);
        expect(opts.attemptDeadlineAt-Date.now()).toBeGreaterThanOrEqual(200_000);
        expect(FORM_TIMING.plannerLeaseMs).toBeGreaterThan(FORM_TIMING.decisionMs);
        expect(FORM_TIMING.staleSubmissionMs).toBeGreaterThan(FORM_TIMING.sessionMs+FORM_TIMING.handoffReserveMs);
        opts.onAttempt({model:'slow-planner',free:false,costMicros:2500,error:'Timed out waiting for the model after 60s (its own time limit).'});
        opts.onAttempt({model:'backup',free:false,costMicros:1500});
        return {text:JSON.stringify(action)};
    });
    const result=await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(result.costMicros).toBe(4000);
    expect(mocks.browser.mock.calls[1][1].decision).toEqual(action);
});
it('explains the decision budget and retains every failed attempt instead of showing only the final partial timeout',async()=>{
    mocks.ask.mockImplementation(async opts=>{
        for(const model of ['first','backup','last'])opts.onAttempt({model,free:false,costMicros:1000,error:'Timed out waiting for the model after 60s (its own time limit).'});
        return null;
    });
    const result=await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(mocks.browser.mock.calls[1][1].decision).toMatchObject({action:'handoff',reason:expect.stringContaining('3 model attempts, up to 60s each')});
    expect(result.modelPath).toHaveLength(3);expect(result.costMicros).toBe(3000);
});
it('preserves time to send a structured handoff when the session cannot fit another full model call',async()=>{
    const start=Date.now();const clock=vi.spyOn(Date,'now').mockReturnValue(start);
    mocks.browser.mockReset().mockImplementationOnce(async()=>{
        clock.mockReturnValue(start+FORM_TIMING.sessionMs-FORM_TIMING.handoffReserveMs-13_000);
        return {state:'waiting',sessionId:'opaque',revision:2,observation};
    }).mockResolvedValue({state:'finished',result:{status:'manual',url:observation.url,message:'Session time budget reached'}});
    try {
        await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
        expect(mocks.ask).not.toHaveBeenCalled();
        expect(mocks.browser.mock.calls[1][1].decision).toMatchObject({action:'handoff',reason:expect.stringContaining('before another full model attempt')});
    } finally {clock.mockRestore();}
});
it('cancels the retained browser and preserves recorded model costs after transport failure',async()=>{
    mocks.browser.mockReset().mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:2,observation}).mockRejectedValueOnce(Error('Connection interrupted')).mockResolvedValue({state:'finished'});
    const result = await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(result.status).toBe('uncertain'); expect(result.costMicros).toBe(1500);
    expect(mocks.browser).toHaveBeenLastCalledWith('/submissions/listing',{mode:'guided_step',sessionId:'opaque',cancel:true},{timeoutMs:30000});
});
it('delegates controls to the work route and brings browser feedback back to the planner',async()=>{
    mocks.browser.mockReset()
        .mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:1,observation})
        .mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:2,observation})
        .mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:3,observation:{...observation,feedback:'Choose a verified category.'}})
        .mockResolvedValue({state:'finished',result:{status:'manual',url:input.url,message:'Needs a category'}});
    mocks.ask.mockImplementation(async opts=>{ opts.onAttempt({model:opts.need==='plan'?'planner':'free-worker',free:opts.need==='research',costMicros:opts.need==='plan'?1500:0,source:'pinned'}); return {text:JSON.stringify(action)}; });
    const result=await guidedFormSubmission(input,{organizationId:'org',userId:'user',level:'medium'});
    expect(mocks.ask.mock.calls.map(([opts])=>opts.need)).toEqual(['plan','research','plan']);
    expect(JSON.parse(mocks.ask.mock.calls[1][0].user).previousInstruction).toBe(action.reason);
    expect(result.modelPath?.map(step=>step.source)).toEqual(['pinned','pinned','pinned']);
    expect(result.modelPath?.[1].assignment).toContain(action.reason);
    expect(result.costMicros).toBe(3000);
});
it('bounds large page evidence without changing approved source indexes',async()=>{
    const largeInput={...input,description:'D'.repeat(10000),fields:Array.from({length:40},(_,i)=>({label:`Field ${i}`,value:'V'.repeat(10000)}))};
    const form=observation.forms[0];
    const largeObservation={...observation,feedback:'F'.repeat(10000),forms:Array.from({length:6},()=>({...form,text:'P'.repeat(16000),fields:Array.from({length:40},()=>({...form.fields[0],selectedLabels:Array(20).fill('S'.repeat(160)),options:Array(80).fill({label:'O'.repeat(200),value:'option'})}))}))};
    mocks.browser.mockReset().mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:1,observation:largeObservation}).mockResolvedValue({state:'finished',result:{status:'manual',url:input.url,message:'Done'}});
    await guidedFormSubmission(largeInput,{organizationId:'org',userId:'user'});
    expect(mocks.ask).toHaveBeenCalledOnce();
    const prompt=mocks.ask.mock.calls[0][0].user;
    expect(prompt.length).toBeLessThanOrEqual(18000);
    expect(JSON.parse(prompt).approvedSources[42].label).toBe('Field 39');
    expect(JSON.parse(prompt).observation.forms[0].fields).toHaveLength(40);
});
