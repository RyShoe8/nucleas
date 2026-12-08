import {expect,it} from 'vitest';
import {matchesReactiveAction,matchesReactiveLookup} from './reactiveForm';
import type {PublicForm} from './publicForm';
const form:PublicForm={selector:'form',action:'https://directory.example/livewire/update',method:'post',button:'button',text:'Free listing',blocked:[],fields:[],transport:{kind:'livewire',componentId:'component-1',method:'goToReview'},buttons:[{selector:'button',label:'Continue to Review',action:'https://directory.example/livewire/update',method:'post',step:'continue',transportMethod:'goToReview'}]};
const body=(id='component-1',method='goToReview',params:unknown[]=[])=>JSON.stringify({components:[{snapshot:JSON.stringify({memo:{id}}),calls:[{method,params}]}]});
it('allows only the selected observed component action',()=>{
 expect(matchesReactiveAction(form,body())).toBe(true);
 expect(matchesReactiveAction(form,body('other'))).toBe(false);
 expect(matchesReactiveAction(form,body('component-1','purchase'))).toBe(false);
 expect(matchesReactiveAction(form,body('component-1','goToReview',['paid']))).toBe(false);
 expect(matchesReactiveAction(form,'invalid')).toBe(false);
});
it('permits only the scoped picker lookup, never a bundled submission or plan change',()=>{
 const request=(updates:unknown,calls:unknown[]=[])=>JSON.stringify({components:[{snapshot:JSON.stringify({memo:{id:'component-1'}}),updates,calls}]});
 const scope={componentId:'component-1',field:'categorySearch',value:'Games'};
 expect(matchesReactiveLookup(scope,request({categorySearch:'Games'}))).toBe(true);
 expect(matchesReactiveLookup(scope,request({categorySearch:'Games',plan:'paid'}))).toBe(false);
 expect(matchesReactiveLookup(scope,request({categorySearch:'Games'},[{method:'submit',params:[]}]))).toBe(false);
 expect(matchesReactiveLookup({...scope,componentId:'other'},request({categorySearch:'Games'}))).toBe(false);
 const option={componentId:'component-1',method:'selectCategory',params:[123]};
 expect(matchesReactiveLookup(option,request({},[{method:'selectCategory',params:[123]}]))).toBe(true);
 expect(matchesReactiveLookup(option,request({},[{method:'selectCategory',params:[456]}]))).toBe(false);
});
