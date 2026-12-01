import {expect,it} from 'vitest';
import {modelEvidence} from './modelEvidence';
import type {MediaEvidence} from './productionContract';

const source:MediaEvidence&{description:string}={
  id:'a'.repeat(24),duration:1200,width:1920,height:1080,audio:'speech',
  frames:[{time:20,image:'data:image/jpeg;base64,AAAA'}],description:'Observed source footage',warnings:[],
  transcript:Array.from({length:6000},(_,index)=>({start:index*.2,end:index*.2+.1,text:`word${index}`})),
};
it('bounds large datasets, retains all source identities, and never sends frame bytes as text',()=>{
  const sources=Array.from({length:32},(_,index)=>({...source,id:index.toString(16).padStart(24,'0')}));
  const evidence=modelEvidence(sources),json=JSON.stringify(evidence);
  expect(evidence.map(s=>s.id)).toEqual(sources.map(s=>s.id));
  expect(json.length).toBeLessThan(12000);expect(json).not.toContain('base64');
  expect(evidence.every(s=>s.omittedSpeechBlocks>0)).toBe(true);
  expect(source.transcript).toHaveLength(6000);
});
it('samples complete timed excerpts across the source including its ending',()=>{
  const [evidence]=modelEvidence([source]);
  expect(evidence.speechExcerpts[0].start).toBe(0);
  expect(evidence.speechExcerpts.at(-1)?.text).toContain('word5999');
  expect(evidence.omittedSpeechBlocks).toBeGreaterThan(0);
  expect(evidence.speechExcerpts.every(p=>p.end>p.start)).toBe(true);
});
