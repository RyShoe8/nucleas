import {describe,it,expect} from 'vitest';
import {fixErrorPrompt,needsErrorHelp,genericErrorPrompt} from './fixError';
import type {JobView,JobRunView} from '@/components/os/modules/jobs/JobPrimitives';
const run = {id:'run-1',status:'failed',error:'Provider timeout',progress:['Researching'],issues:[],modelPath:[{stage:'work',model:'worker',error:'Timeout'}],output:null} as unknown as JobRunView;
const job = {id:'job-1',companyId:'company-1',companyName:'Example',request:'Find opportunities',runs:[run],opportunities:[],publishing:null} as unknown as JobView;
describe('Fix Error diagnostic handoff',()=>{
 it('includes the exact work and run context, without inventing repair success',()=>{
  const prompt=fixErrorPrompt(job,{runId:run.id});
  expect(prompt).toContain('job-1');expect(prompt).toContain('run-1');expect(prompt).toContain('Provider timeout');expect(prompt).toContain('worker');expect(prompt).toContain('Never repeat');
 });
 it('does not replace a missing historical run with the latest run',()=>{
  expect(fixErrorPrompt(job,{runId:'older'})).not.toContain('Provider timeout');
 });
 it('carries unconfirmed submission state and the exact stop reason',()=>{
  const input={...job,opportunities:[{id:'opp',status:'approved',opportunityUrl:'https://example.org/submit',submission:{state:'uncertain',receipt:{stop:{step:2,title:'Confirmation',reasons:['Receipt not confirmed']}}}}]} as unknown as JobView;
  const prompt=fixErrorPrompt(input,{opportunityId:'opp'});
  expect(prompt).toContain('uncertain');expect(prompt).toContain('Receipt not confirmed');expect(prompt).toContain('Never repeat');
 });
 it('bounds requests to the assistant limit and removes credential-shaped error text',()=>{
  const prompt=fixErrorPrompt({...job,request:'x'.repeat(30000)},{error:'Authorization: Bearer private-token api_key=secret-value'});
  expect(prompt.length).toBeLessThanOrEqual(32000);expect(prompt).not.toContain('private-token');expect(prompt).not.toContain('secret-value');
 });
 it('keeps long diagnostic envelopes parseable without losing the target identifiers',()=>{
  const longRun = {...run, progress: Array(10).fill('progress'.repeat(400)), issues: Array(8).fill({problem:'issue'.repeat(2000)}), modelPath: Array(6).fill({stage:'work',model:'worker',assignment:'instructions'.repeat(2000),outcome:'output'.repeat(2000)})};
  const prompt = fixErrorPrompt({...job,runs:[longRun]}, {runId:run.id});
  const context = JSON.parse(prompt.split('Diagnostic context (long fields may be shortened):\n')[1]);
  expect(context.work.id).toBe(job.id);
  expect(context.target.runId).toBe(run.id);
  expect(context.run.id).toBe(run.id);
  expect(prompt.length).toBeLessThanOrEqual(32000);
 });
 it('offers help for failed or invalid results, not normal running work',()=>{
  expect(needsErrorHelp(run)).toBe(true);
  expect(needsErrorHelp({...run,status:'running'})).toBe(false);
  expect(needsErrorHelp({...run,status:'completed',error:null,output:{records:[],summary:'No qualified result',gaps:[]}})).toBe(true);
  expect(needsErrorHelp({...run,status:'rejected'})).toBe(false);
 });
 it('treats a quiet publishing check as successful without hiding real failures',()=>{
  const quiet = {...run,status:'completed',error:null,output:{records:[],summary:'No new deals.',gaps:[]}} as JobRunView;
  expect(needsErrorHelp(quiet,'social_publish')).toBe(false);
  expect(needsErrorHelp(quiet,'link_building')).toBe(true);
  expect(needsErrorHelp({...quiet,error:'Inbox unavailable'},'social_publish')).toBe(true);
  expect(needsErrorHelp({...quiet,output:{...quiet.output!,gaps:['Could not read source']}},'social_publish')).toBe(true);
 });
});

it('generic application errors carry screen scope without including private form values',()=>{
 const prompt=genericErrorPrompt('Connection failed Bearer hidden',{moduleId:'comms',title:'Email',path:'/os',password:'private',body:'private-message'});
 expect(prompt).toContain('comms');expect(prompt).not.toContain('hidden');expect(prompt).not.toContain('private');expect(prompt).toContain('Normal approval rules');
});
