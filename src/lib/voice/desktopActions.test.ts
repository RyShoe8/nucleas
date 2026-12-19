import {expect,it} from 'vitest';
import {editDraft,periodCommand} from './desktopActions';
import {delegate,teamRequest,type Person} from '../work/delegation';
it('changes an explicit reporting window only',()=>{
    expect(periodCommand('change that to 30 days')).toBe(30);
    expect(periodCommand('last 7 days')).toBe(7);
    for(const t of ['91 days','next 5 days','send 7 days of data','use 7 days for Kelly'])expect(periodCommand(t)).toBeUndefined();
});
it('preserves the original and does not guess which text to replace',()=>{
    const body='a\n\nb\n\nc';
    expect(editDraft('remove the second paragraph',body,body)).toBe('a\n\nc');
    expect(editDraft('replace a with x','a a',body)).toBeUndefined();
    expect(editDraft('replace a with $1','a b',body)).toBe('$1 b');
    expect(editDraft('show me the original','z',body)).toBe(body);
    expect(editDraft('undo','z',body,'old')).toBe('old');
});
const people:Person[]=[{id:'1',name:'Finn Ortiz',role:'marketing',active:true},{id:'2',name:'Elias Gray',role:'content',active:true},{id:'3',name:'Kelly Test',role:'operations',active:true}];
it('keeps independent briefs and gates dependent work',()=>{
    const text='Have Finn Ortiz review traffic and sources and have Elias draft the campaign, then Operations check the cost';
    expect(teamRequest(text)).toBe(true);
    const rows=delegate(text,people);
    expect(rows.map(r=>[r.member.id,r.stage])).toEqual([['1',0],['2',0],['3',1]]);
    expect(rows[0].task).toBe('review traffic and sources');
});
it('does not guess an employee or silently drop an unavailable branch',()=>{
    expect(delegate('Have Finn do this and tell Elias to do that',[...people,{...people[0],id:'4',name:'Finn Smith'}])).toEqual([]);
    expect(delegate('Have Finn do this and ask Elias to do that',people.slice(0,1))).toEqual([]);
});
