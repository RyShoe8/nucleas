import { expect, it } from 'vitest';
import { CapabilityGaps, comparePilot, listingMetrics } from './metrics';

it('keeps unmatched attempts visible and refuses to infer cost from missing or zero baseline successes', () => {
  const baseline=Array.from({length:5},(_,i)=>({site:'dir-'+i,executor:'worker' as const,before:true,confirmed:false,handoffs:2,cost:3}));
  const pilot=Array.from({length:30},(_,i)=>({...baseline[i%5],before:false,confirmed:i<15,handoffs:1}));
  const result=comparePilot([...baseline,...pilot,{...pilot[0],executor:'local'},{...pilot[1],site:'new'}]);
  expect(result).toMatchObject({enough:true,change:0.5,cost:null,unmatched:2,after:{sites:5,attempts:30,receipts:15,handoffsPerAttempt:1}});
  expect(result.byExecutor).toEqual(expect.arrayContaining([expect.objectContaining({executor:'local',attempts:1})]));
  expect(comparePilot([...baseline.slice(1),...pilot])).toMatchObject({enough:false,unmatched:6});
  baseline[0].confirmed=true;
  expect(comparePilot([...baseline,...pilot]).cost).toBe(true);
  expect(comparePilot([...baseline,...pilot,{...pilot[1],cost:null}]).cost).toBeNull();
});

it('turns independent examples into one sanitized proposal, counting handbacks once', () => {
  const gaps = new CapabilityGaps();
  const receipt = {status:'uncertain', message:'Sensitive text', modelPath:[{blocker:'invalid_choice'}], handoff:{revision:1}};
  const row = (domain:string) => ({
    jobId:'private-job-'+domain, opportunityUrl:'https://'+domain+'/private?token=private-token',
    submission:{attemptId:'one',startedAt:new Date(3),receipt},
    history:[{submission:{attemptId:'one',startedAt:new Date(1),receipt}}],
  });
  listingMetrics([row('one.example'),row('www.one.example')] as unknown as Parameters<typeof listingMetrics>[0],new Date(0),new Date(5),undefined,gaps);
  expect(gaps.proposals()).toEqual([]);
  gaps.observe('unsupported_control','https://one.example','a',1);
  gaps.observe('human_check','https://two.example','b',2);
  gaps.observe('invalid_choice','https://two.example','b',1);
  const proposals=gaps.proposals();
  expect(proposals).toHaveLength(1);
  expect(proposals[0]).toMatchObject({attempts:3, key:'invalid_choice'});
  expect(proposals[0].impact).toContain('5 handoffs');
  expect(JSON.stringify(proposals)).not.toMatch(/private|sensitive|\.example/i);
});
