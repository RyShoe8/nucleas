import {expect,it,vi} from 'vitest';
import {openLead} from '../jobs/researchEvidence';
import {recoverableField,type FormObservation} from '../submissions/formAgent';

const mocks=vi.hoisted(()=>({render:vi.fn(),read:vi.fn()}));
vi.mock('../ai/tools/browserWorker',()=>({isBrowserWorkerConfigured:()=>true}));
vi.mock('../ai/tools/browserClient',()=>({browserNavigate:mocks.render}));
vi.mock('../ai/tools/webFetch',()=>({webFetch:mocks.read}));
const url='https://directory.example/add';
it('recovers missing homepage links without treating HTML as rendered evidence',async()=>{
    mocks.render.mockResolvedValueOnce({text:'Loading',url,links:[]});
    mocks.read.mockResolvedValueOnce({thin:false,url,links:[url+'/contact']});
    expect(await openLead(url)).toEqual({url,thin:false,links:[url+'/contact'],rendered:false});
});
it('does not try another reader on a challenge',async()=>{
    mocks.read.mockClear();
    mocks.render.mockResolvedValueOnce({text:'Verify you are human',url,links:[url]});
    expect(await openLead(url)).toMatchObject({thin:true,links:[],rendered:false});
    expect(mocks.read).not.toHaveBeenCalled();
});
it('requires an empty approved field, a single matching form and no security or receipt check',()=>{
    const input={url,targetUrl:'https://business.example/',companyName:'Example',description:'Example',fields:[]};
    const field={selector:'input',label:'Website',name:'website',type:'url',required:true,options:[]};
    const form={selector:'form',action:url,method:'post',button:'button',text:'Free listing',blocked:[],fields:[field]};
    const o:FormObservation={step:1,url,title:'Directory',headings:[],alerts:[],forms:[form],blockers:[]};
    expect(recoverableField(o,input,0,0)?.value).toBe(input.targetUrl);
    for(const forms of [[form,form],[{...form,action:'https://elsewhere.example/'}],
        [{...form,text:'Payment required'}],[{...form,fields:[{...field,filled:true}]}],
        [{...form,fields:[{...field,required:false}]}]]){
        expect(recoverableField({...o,forms},input,0,0)).toBeUndefined();
    }
    expect(recoverableField({...o,blockers:['CAPTCHA']},input,0,0)).toBeUndefined();
});
