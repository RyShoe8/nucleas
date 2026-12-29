import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ ask: vi.fn(), browser: vi.fn(),read:vi.fn(),learn:vi.fn(),exists:vi.fn(),credentials:vi.fn(),record:vi.fn(),verification:vi.fn(),contact:vi.fn() }));
vi.mock('./directoryAccounts',()=>({directoryAccountExists:mocks.exists,directoryCredentials:mocks.credentials,recordDirectoryAccount:mocks.record}));
vi.mock('./accountVerification',()=>({findAccountVerification:mocks.verification}));
vi.mock('./inboxes',()=>({validateSubmissionContact:mocks.contact}));
vi.mock('./formKnowledge',()=>({formKnowledgeKey:(o:{step:number})=>String(o.step),readFormKnowledge:mocks.read,learnFormAction:mocks.learn}));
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
    mocks.exists.mockResolvedValue(false);mocks.record.mockResolvedValue(undefined);
    mocks.read.mockResolvedValue([]);mocks.learn.mockResolvedValue(false);
    mocks.browser.mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:2,observation}).mockResolvedValue({state:'finished',result:{status:'submitted',url:input.url,message:'Received',confirmation:'Submission received'}});
    mocks.ask.mockImplementation(async opts=>{opts.onAttempt({model:'routed-model',free:false,costMicros:1500});return {text:JSON.stringify(action),model:'routed-model',usedFallback:false,costMicros:1500};});
});
it('uses one verified batch for exact public fields only when the worker supports it', async () => {
    vi.stubEnv('NUCLEAS_RELIABILITY_EXACT_FIELDS','co');
    try {
        const fields=['website','companyname','description'].map((name,i)=>({name,label:name,selector:'#'+name,type:['url','text','textarea'][i],required:true,options:[]}));
        const observed={...observation,forms:[{...observation.forms[0],fields}]};
        const owner={organizationId:'org',companyId:'co',userId:'u'};
        mocks.browser.mockReset().mockResolvedValueOnce({state:'waiting',sessionId:'one',revision:1,observation:{...observed,exactFill:true}})
          .mockResolvedValue({state:'finished',result:{status:'manual',url:input.url,message:'Stop after filling.'}});
        await guidedFormSubmission(input,owner);
        expect(mocks.ask).not.toHaveBeenCalled();
        expect(mocks.browser.mock.calls[1][1].decision).toMatchObject({action:'fill_known',fields:[0,1,2]});
        mocks.browser.mockResolvedValueOnce({state:'waiting',sessionId:'two',revision:1,observation:observed});
        await guidedFormSubmission(input,owner);
        expect(mocks.ask).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllEnvs(); }
});
it.each(['observe','pilot'])('keeps vision %s scoped to a live required picker',async mode=>{
    const owner={organizationId:'org',companyId:'co',userId:'u',level:'medium' as const};
    vi.stubEnv('NUCLEAS_OPERATOR_PILOTS',JSON.stringify({'org:co':{mode,environment:'remote',capability:'listing',screens:50,correct:49,unsafeExecuted:0,reviewed:true,expires:'2100-01-01'}}));
    vi.stubEnv('NUCLEAS_OPERATOR_VISION_PROFILES','approved');
    try{
        const picker={...observation,forms:[{...observation.forms[0],fields:[{...observation.forms[0].fields[0],type:'combobox'}]}]};
        const frame={image:'data:image/png;base64,YQ==',fingerprint:'a'.repeat(24),targets:['0-0']};
        mocks.browser.mockReset().mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:7,observation:picker})
            .mockResolvedValueOnce({frame}).mockResolvedValueOnce({state:'finished',result:{status:'manual',message:'Check',url:input.url}});
        mocks.ask.mockResolvedValueOnce({text:JSON.stringify({action:'handoff',reason:'Cannot find the category.'})})
            .mockResolvedValueOnce({text:'0-0'});
        const result=await guidedFormSubmission(input,owner);
        expect(mocks.ask.mock.calls[1][0]).toMatchObject({need:'vision',level:'free',allowedProfiles:['approved'],images:[frame.image]});
        expect(mocks.ask.mock.calls[1][0].user).not.toMatch(/Business|secret|directory.org/);
        expect(mocks.browser.mock.calls[2][1].decision.action).toBe(mode==='pilot'?'inspect':'handoff');
        expect(mocks.browser.mock.calls[2][1].frameKey).toBe(mode==='pilot'?frame.fingerprint:undefined);
        expect(result.operator?.[0].visual).toBe('inspect 0-0');
        expect(JSON.stringify(result)).not.toContain(frame.image);
    } finally {vi.unstubAllEnvs();}
});
it('uses the scoped credential and inbox services without putting passwords or tokens in model context or receipts',async()=>{
    const companyId='507f1f77bcf86cd799439011',organizationId='507f1f77bcf86cd799439012';
    const contact={email:'listings@business.org',inboxKind:'watch' as const,inboxId:'507f1f77bcf86cd799439013'};
    const enabled={...input,contactEmail:contact.email};
    const accountForm={...observation.forms[0],button:'SECRET_BUTTON',action:'https://directory.org/register',text:'Create account',fields:[
        {label:'Email',name:'email',type:'email',selector:'email',required:true,options:[]},
        {label:'Password',name:'password',type:'password',selector:'password',required:true,options:[]},
    ],buttons:[{label:'Create account',selector:'SECRET_BUTTON',action:'https://directory.org/register',method:'post',step:'submit'}]};
    const initial={...observation,step:1,forms:[accountForm],account:{enabled:true,links:[]}};
    const waiting={...observation,step:2,forms:[],account:{enabled:true,links:[],verificationPending:true}};
    const accountReceipt={email:contact.email,origin:'https://directory.org',status:'verified',passwordManaged:true};
    const password='N9!NeverExposeThisSyntheticPassword123';
    const token='https://directory.org/verify?token=never-expose-token';
    mocks.contact.mockResolvedValue({ok:true,contact});
    mocks.credentials.mockResolvedValue({email:contact.email,password});
    mocks.verification.mockResolvedValue({kind:'link',url:token});
    mocks.browser.mockReset().mockResolvedValueOnce({state:'waiting',sessionId:'session',revision:1,observation:initial})
        .mockResolvedValueOnce({state:'waiting',sessionId:'session',revision:2,observation:waiting})
        .mockResolvedValue({state:'finished',result:{status:'submitted',url:input.url,message:'Received',confirmation:'Submission received',account:accountReceipt}});
    const actions=[{action:'account',mode:'register',form:0,button:0,reason:'Create the required directory account.'},{action:'verify_account',reason:'Verify using the connected inbox.'}];let call=0;
    mocks.ask.mockImplementation(async opts=>{const action=actions[call++];expect(opts.validate(JSON.stringify(action))).toBeNull();return {text:JSON.stringify(action)};});
    const result=await guidedFormSubmission(enabled,{companyId,organizationId,userId:'user',submissionContact:contact});
    expect(mocks.browser.mock.calls[1][1].accountSecret).toEqual({credentials:{email:contact.email,password}});
    expect(mocks.browser.mock.calls[2][1].accountSecret).toEqual({verification:{kind:'link',url:token}});
    expect(mocks.credentials).toHaveBeenCalledWith({companyId,organizationId,origin:'https://directory.org',email:contact.email},'register',expect.any(String));
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({companyId,organizationId}),accountReceipt);
    const visible=JSON.stringify({result,modelCalls:mocks.ask.mock.calls});
    expect(visible).not.toContain(password);expect(visible).not.toContain('never-expose-token');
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
it('routes ambiguous continuation review through planning, then delegates controls and learns only after review',async()=>{
    const continuation={...observation,step:3,title:'Select Competitors',continuation:{afterStep:2,button:'Free',candidateForms:[0]}};
    const review={action:'continue_flow',form:0,reason:'This is the required competitor step for the existing listing.'};
    const after={...continuation,continuation:undefined};
    mocks.browser.mockReset()
        .mockResolvedValueOnce({state:'waiting',sessionId:'session',revision:1,observation})
        .mockResolvedValueOnce({state:'waiting',sessionId:'session',revision:2,observation:continuation})
        .mockResolvedValueOnce({state:'waiting',sessionId:'session',revision:3,observation:after})
        .mockResolvedValue({state:'finished',result:{status:'submitted',url:input.url,message:'Received',confirmation:'Submission received'}});
    const actions=[action,review,action]; let call=0;
    mocks.ask.mockImplementation(async opts=>{
        const next=actions[call++];
        if(call===2){
            expect(opts.validate(JSON.stringify(action))).toContain('First review');
            expect(opts.validate(JSON.stringify({...review,form:1}))).toContain('observed new');
            expect(opts.validate(JSON.stringify(review))).toBeNull();
            expect(mocks.learn).not.toHaveBeenCalled();
            expect(JSON.parse(opts.user).observation.continuation).toEqual(continuation.continuation);
        }
        opts.onAttempt({model:'routed-model',free:call===3,costMicros:call===3?0:1500});
        return {text:JSON.stringify(next)};
    });
    await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(mocks.ask.mock.calls.map(([opts])=>opts.need)).toEqual(['plan','plan','research']);
    expect(mocks.learn.mock.calls[0][2]).toEqual(observation);
    expect(mocks.learn.mock.calls[0][3]).toEqual(action);
    expect(mocks.learn.mock.calls[0][4].observation.continuation).toBeUndefined();
    expect(mocks.ask.mock.calls[2][0].user).toContain(review.reason);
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
it('reports the dropdown blocker ahead of later timeout and budget noise',async()=>{
    mocks.ask.mockImplementation(async opts=>{
        for(const error of ['Option 85 was not shown','picker mismatch','picker mismatch','Timed out waiting for the model','AI budget cannot reserve $2.00']){
            opts.onAttempt({model:'planner',free:false,costMicros:0,error});
        }
        return null;
    });
    const result=await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(mocks.browser.mock.calls[1][1].decision).toMatchObject({action:'handoff',reason:expect.stringMatching(/dropdown.*budget/)});
    expect(result.modelPath?.map(x=>x.blocker)).toEqual(['invalid_choice','invalid_choice','invalid_choice','deadline','budget']);
    expect(result.modelPath?.at(-1)?.dispatch).toBe('refused');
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
it('validates choices against the exact options the model saw, with explicit indexes',async()=>{
    const picker={...observation,forms:[{...observation.forms[0],fields:[{...observation.forms[0].fields[0],type:'combobox',options:[{label:'Business tools',value:'tools'}]}]}]};
    mocks.browser.mockReset().mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:1,observation:picker}).mockResolvedValue({state:'finished',result:{status:'manual',url:input.url,message:'Done'}});
    mocks.ask.mockImplementation(async opts=>{
        const seen=JSON.parse(opts.user);
        expect(seen.observation.forms[0].fields[0].options[0]).toEqual({index:0,label:'Business tools'});
        expect(seen.approvedSources[0].index).toBe(0);
        expect(opts.validate(JSON.stringify({action:'choose',form:0,field:0,option:1,reason:'Wrong index'}))).toContain('option 1 was not shown');
        return {text:JSON.stringify({action:'choose',form:0,field:0,option:0,reason:'Observed choice'})};
    });
    await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(mocks.browser.mock.calls[1][1].decision.option).toBe(0);
});
it('supplies matching directory knowledge, records verified learning, and reports it in the receipt',async()=>{
    mocks.read.mockResolvedValue([{form:0,mappings:[{field:0,source:0,verified:2}]}]);mocks.learn.mockResolvedValue(true);
    const result=await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(JSON.parse(mocks.ask.mock.calls[0][0].user).verifiedDirectoryKnowledge).toEqual([{form:0,mappings:[{field:0,source:0,verified:2}]}]);
    expect(mocks.learn).toHaveBeenCalledWith('org',input,observation,action,expect.objectContaining({state:'finished'}));
    expect(result.learning).toEqual({reused:1,learned:1,unavailable:false});
});
it('keeps a confirmed receipt if optional learning storage fails',async()=>{
    mocks.read.mockRejectedValue(Error('Storage unavailable'));mocks.learn.mockRejectedValue(Error('Storage unavailable'));
    const result=await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(result.status).toBe('submitted');expect(result.learning?.unavailable).toBe(true);
});
it('passes receipt links and status evidence to the planner with the same validated indexes', async()=>{
    const receiptCheck={links:[{label:'My listings',url:'https://directory.org/account/listings?view=private'}],entries:[{label:'Business',url:'https://directory.org/community/business',text:'Business: pending review'}]};
    mocks.browser.mockReset().mockResolvedValueOnce({state:'waiting',sessionId:'session',revision:1,observation:{...observation,forms:[],receiptCheck}}).mockResolvedValue({state:'finished',result:{status:'submitted',url:input.url,message:'Received',confirmation:'Business: pending review'}});
    mocks.ask.mockImplementation(async opts=>{
        const shown=JSON.parse(opts.user).observation;
        expect(shown.receiptCheck.links).toEqual([{index:0,label:'My listings',path:'/account/listings'}]);
        expect(shown.receiptCheck.entries[0].text).toContain('pending review');
        expect(opts.user).not.toContain('view=private');
        const action={action:'inspect_receipt',link:0,reason:'Inspect the existing listing'};
        expect(opts.validate(JSON.stringify(action))).toBeNull();
        expect(opts.validate(JSON.stringify({...action,link:1}))).not.toBeNull();
        return {text:JSON.stringify(action)};
    });
    await guidedFormSubmission(input,{organizationId:'org',userId:'user'});
    expect(mocks.browser.mock.calls[1][1].decision.action).toBe('inspect_receipt');
});
