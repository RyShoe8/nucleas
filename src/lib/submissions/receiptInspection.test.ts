import {expect,it} from 'vitest';
import {confirmedReceiptEntry,matchingDraft,safeReceiptLink} from './receiptInspection';
import {validateFormDecision,type FormObservation} from './formAgent';
const origin='https://directory.example';
const input={url:origin+'/submit',targetUrl:'https://company.example/',companyName:'Our Company',description:'Approved description',fields:[]};
it('only resumes a uniquely identified company draft with an observed same-site edit link', () => {
    const row = {label:input.companyName,text:'Our Company · Draft',url:origin+'/listing/1',editUrl:origin+'/edit/1'};
    const match = (...entries: typeof row[]) => matchingDraft({links:[],entries},input.companyName,origin);
    expect(match(row)).toBe(row.editUrl);
    expect(match({...row, label:'Another company'})).toBeUndefined();
    expect(match({...row,editUrl:'https://other.example/edit'})).toBeUndefined();
    expect(match(row,{...row,editUrl:origin+'/edit/2'})).toBeUndefined();
});
it('confirms only listing-specific evidence for the correct company',()=>{
    const check=(label:string,text:string,url=origin+'/communities/ours')=>confirmedReceiptEntry({links:[],entries:[{label,text,url}]},input.companyName,input.targetUrl);
    expect(check('Our Company','Our Company: Pending review')).toBe('Our Company: Pending review');
    expect(check('Visit website','Published','https://company.example/')).toBe('Visit website: Published');
    expect(check('Other Company','Pending review')).toBeNull();
    expect(check('Our Company','Account created successfully')).toBeNull();
    expect(check('Our Company','Draft — not published')).toBeNull();
    expect(check('Our Company','If approved this will be published')).toBeNull();
});
it('restricts inspection to observed safe reading links and blocks form actions',()=>{
    const observation:FormObservation={step:1,url:origin+'/account',title:'Account',headings:[],alerts:[],blockers:[],forms:[],receiptCheck:{links:[{label:'My communities',url:origin+'/account/communities'}],entries:[]}};
    expect(validateFormDecision({action:'inspect_receipt',link:0,reason:'Check status'},observation,input)).toBeNull();
    expect(validateFormDecision({action:'inspect_receipt',link:1,reason:'Unseen'},observation,input)).not.toBeNull();
    expect(validateFormDecision({action:'advance',form:0,button:0,mappings:[],reason:'Resubmit'},observation,input)).not.toBeNull();
    for(const path of ['/logout','/submit','/account?action=delete','/edit/123','/checkout'])expect(safeReceiptLink(origin+path,origin)).toBe(false);
    expect(safeReceiptLink('https://elsewhere.example/listings',origin)).toBe(false);
});
