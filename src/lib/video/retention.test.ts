import {describe,it,expect} from 'vitest';
import {disposableVideoFiles,type RetentionFile} from './retention';
const now=new Date('2026-12-01T12:00:00Z');
const row=(id:string,kind='source',days=90,extra:Partial<RetentionFile>={}):RetentionFile=>({id,kind,state:'complete',createdAt:new Date(now.getTime()-days*86400000),mediaIds:[],...extra});
describe('video cleanup respects editable sources and review',()=>{
  it('keeps the latest three edits, latest two previews and every approved preview reference',()=>{
    const files=[row('old'),row('approved-source','source',80,{mediaIds:['logo']}),row('v3','source',60),row('v4','source',50),row('v5','source',40),row('logo','media'),row('orphan','media'),row('approved','render',90,{approvedAt:now,sourceId:'approved-source'}),row('r2','render',20,{sourceId:'v4'}),row('r3','render',18,{sourceId:'v5'}),row('discard','render',70,{sourceId:'old'})];
    expect(disposableVideoFiles(files,{sourceId:'v5',mediaIds:[]},now).sort()).toEqual(['discard','old','orphan']);
  });
  it('never expires the current edit, pending review, current media or in-flight upload references',()=>{
    const files=[row('old'),row('current'),row('review','render',100,{sourceId:'current'}),row('input','media',100),row('upload','source',0,{state:'pending',mediaIds:['input'],expiresAt:new Date(now.getTime()+60000)}),row('abandoned','media',2,{state:'pending',expiresAt:new Date(now.getTime()-86400000)})];
    expect(disposableVideoFiles(files,{sourceId:'current',mediaIds:[]},now)).toEqual(['abandoned']);
  });
  it('retains recent superseded media and handles repeated cleanup without deleting approved output',()=>{
    expect(disposableVideoFiles([row('unused','media',29),row('previous','render',200,{state:'deleted'}),row('approved','render',400,{approvedAt:now})],{mediaIds:[]},now)).toEqual([]);
  });
});
