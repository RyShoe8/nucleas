import { afterEach, describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { ga4Traffic } from './google';
import type { CapabilityRunContext } from '../types';

afterEach(() => vi.unstubAllEnvs());

describe('ga4Traffic', () => {
  it('collects daily visitors and AI referral sessions', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
    let report = 0;
    const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'access' }), { status: 200 });
      // The per-website report: www. and the bare domain are one site.
      if (String(_init?.body ?? '').includes('hostName')) return new Response(JSON.stringify({ rows: [
        { dimensionValues: [{ value: '20261001' }, { value: 'www.playbound.club' }], metricValues: [{ value: '12' }, { value: '9' }, { value: '5' }, { value: '25' }] },
        { dimensionValues: [{ value: '20261001' }, { value: 'playbound.club' }], metricValues: [{ value: '3' }, { value: '2' }, { value: '1' }, { value: '5' }] },
        { dimensionValues: [{ value: '20261001' }, { value: 'docs.playbound.club' }], metricValues: [{ value: '5' }, { value: '4' }, { value: '2' }, { value: '10' }] },
      ] }), { status: 200 });
      report += 1;
      if (report === 1) {
        return new Response(JSON.stringify({ rows: [{ dimensionValues: [{ value: '20261001' }], metricValues: [{ value: '20' }, { value: '15' }, { value: '8' }, { value: '40' }] }] }), { status: 200 });
      }
      if (report === 2) {
        return new Response(JSON.stringify({ rows: [{ dimensionValues: [{ value: 'Organic Search' }], metricValues: [{ value: '12' }] }] }), { status: 200 });
      }
      if (report === 3) return new Response(JSON.stringify({ rows: [
        { dimensionValues: [{ value: '20261001' }, { value: 'l.facebook.com' }], metricValues: [{ value: '7' }] },
        { dimensionValues: [{ value: '20261001' }, { value: 'bsky.app' }], metricValues: [{ value: '2' }] },
      ] }), { status: 200 });
      return new Response(JSON.stringify({ rows: [
        { dimensionValues: [{ value: '20261001' }, { value: 'chatgpt.com' }], metricValues: [{ value: '3' }] },
        { dimensionValues: [{ value: '20261001' }, { value: 'perplexity.ai' }], metricValues: [{ value: '2' }] },
      ] }), { status: 200 });
    });
    const ctx: CapabilityRunContext = {
      organizationId: new Types.ObjectId(),
      companyId: new Types.ObjectId(),
      access: { provider: 'ga4', connectionId: new Types.ObjectId(), credential: 'refresh', resource: { externalId: '123', label: 'Property' } },
      reportUnits: () => {},
      now: new Date(),
      fetch,
    };

    const output = await ga4Traffic(ctx, { startDate: '2026-10-01', endDate: '2026-10-01' });

    expect(output.days).toEqual([{ date: '2026-10-01', sessions: 20, users: 15, newUsers: 8, pageViews: 40, aiClicks: 5 }]);
    expect(output.totals).toMatchObject({ sessions: 20, users: 15, newUsers: 8, aiClicks: 5 });
    expect(output.siteDays).toEqual([
      { date: '2026-10-01', site: 'playbound.club', sessions: 15, users: 11, newUsers: 6, pageViews: 30, aiClicks: 0 },
      { date: '2026-10-01', site: 'docs.playbound.club', sessions: 5, users: 4, newUsers: 2, pageViews: 10, aiClicks: 0 },
    ]);
    expect(output.socialDays).toEqual([{ date: '2026-10-01', platform: 'facebook', sessions: 7 }, { date: '2026-10-01', platform: 'bluesky', sessions: 2 }]);
    const socialRequest = JSON.parse(String(fetch.mock.calls.find(([, init]) => String(init?.body ?? '').includes('Organic Social'))?.[1]?.body));
    expect(socialRequest.dimensionFilter.orGroup.expressions[0].filter.inListFilter.values).toEqual(['Organic Social', 'Paid Social']);
    expect(socialRequest.dimensionFilter.orGroup.expressions[1].filter.stringFilter.value).toContain('bsky');
    const aiRequest = JSON.parse(String(fetch.mock.calls.find(([, init]) => String(init?.body ?? '').includes('chatgpt.com'))?.[1]?.body));
    expect(aiRequest.dimensionFilter.filter.inListFilter.values).toContain('chatgpt.com');
  });
});

it('sums selected properties by day, host and platform, and never returns partial totals', async () => {
  vi.stubEnv('GOOGLE_CLIENT_ID','client'); vi.stubEnv('GOOGLE_CLIENT_SECRET','secret');
  let fail = false;
  const fetch = vi.fn(async (url:string, init?:RequestInit) => {
    if(url.includes('oauth2')) return Response.json({access_token:'access'});
    const second = url.includes('/222:');
    if(second && fail) return Response.json({error:{message:'unavailable'}},{status:403});
    const req = JSON.parse(String(init?.body));
    const dims = req.dimensions.map((d:{name:string})=>d.name);
    const values = dims.map((d:string)=>({value:d==='date'?'20261201':d==='hostName'?(second?'privateschoolreview.com':'boardingschoolreview.com'):d==='sessionSource'?'facebook':'Organic Search'}));
    return Response.json({rows:[{dimensionValues:values,metricValues:req.metrics.map(()=>({value:second?'20':'10'}))}]});
  });
  const ctx = {access:{credential:'refresh',resource:{externalId:'111'},resources:[{externalId:'111'},{externalId:'222'},{externalId:'111'}]},fetch} as unknown as CapabilityRunContext;
  const range={startDate:'2026-12-01',endDate:'2026-12-01'};
  const result=await ga4Traffic(ctx,range);
  expect(result.propertyIds).toEqual(['111','222']);
  expect(result.days).toHaveLength(1);expect(result.days[0].sessions).toBe(30);
  expect(result.siteDays?.map(d=>[d.site,d.sessions])).toEqual([['boardingschoolreview.com',10],['privateschoolreview.com',20]]);
  expect(result.socialDays?.[0].sessions).toBe(30);
  expect(result.aggregationNote).toContain('not deduplicated');
  expect(fetch.mock.calls.filter(([url])=>url.includes('oauth2'))).toHaveLength(1);
  fail=true; await expect(ga4Traffic(ctx,range)).rejects.toThrow();
});
