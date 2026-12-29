import {desktopMap} from './desktopMap';
import {it,expect} from 'vitest';
import {replayPublicField,replayPicker} from './reuse';
import {abstractControls,validProposal} from './desktop';

const input={url:'https://example.org/add',targetUrl:'https://business.org',companyName:'Example',description:'Prepared',fields:[]};
const form={action:input.url,method:'post',text:'Free listing',blocked:[],selector:'form',button:'button',fields:[{name:'category',label:'Category',required:true,type:'combobox',options:[],selector:'input'}]};
const observation={url:input.url,title:'Submit listing',step:1,headings:[],alerts:[],forms:[form],blockers:[]};
it('reuses only a verified picker opening and never a selection or a submission',()=>{
    const row={form:0,previousFailures:{},pickers:[{field:0,verifiedOpens:2,searchPreviouslyNeeded:false}]};
    expect(replayPicker(observation,input,[row])?.action).toBe('inspect');
    for(const patch of [{feedback:'retry'},{blockers:['payment']},{alerts:['validation']},{forms:[form,form]},{url:'https://different.example/'}])
        expect(replayPicker({...observation,...patch},input,[row])).toBeUndefined();
    for(const patch of [{previousFailures:{invalid:1}},{pickers:[{...row.pickers[0],verifiedOpens:1}]}])
        expect(replayPicker(observation,input,[{...row,...patch}])).toBeUndefined();
});
it('uses verified mechanics only when the current company independently matches the public field',()=>{
    const row={form:0,previousFailures:{},confirmedSubmissions:1,mappings:[{field:0,source:1,verified:2}]};
    const field={...form.fields[0],type:'url',label:'Website',name:'website'};
    const page={...observation,forms:[{...form,fields:[field]}]};
    const next={...input,targetUrl:'https://another.example',companyName:'Different business'};
    expect(replayPublicField(page,next,[row])).toMatchObject({action:'prefill',form:0,field:0});
    expect(replayPublicField(page,next,[{...row,confirmedSubmissions:0}])).toBeUndefined();
    expect(replayPublicField(page,next,[{...row,mappings:[{field:0,source:2,verified:3}]}])).toBeUndefined();
    expect(replayPublicField({...page,forms:[{...form,fields:[{...field,filled:true}]}]},next,[row])).toBeUndefined();
});
it('renders only positions and control numbers in desktop maps',async()=>{
    const item={index:0,kind:'Edit',ops:['fill'],label:'Private document',x:20,y:30,w:55,h:15};
    const image=await desktopMap([item]);
    expect(image).toMatch(/^data:image\/png;base64,/);
    expect(await desktopMap([{...item,label:'<image href="private"/>'}])).toBe(image);
});
it('keeps desktop content and handles out of requests and accepts only observed actions',()=>{
    const controls=abstractControls([{id:'secret',kind:'Pane',label:'Filter Ryan 555-1234',ops:['expand'],x:0,y:0,w:50,h:20}]);
    expect(JSON.stringify(controls)).not.toMatch(/Ryan|555|secret/);
    expect(validProposal('0 expand',controls)).toEqual({index:0,action:'expand'});
    for(const bad of ['1 expand','0 invoke','0 expand then click','99 up'])expect(validProposal(bad,controls)).toBeUndefined();
});
