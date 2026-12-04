import { beforeAll, describe, expect, it, vi } from 'vitest';
import { listGa4Properties, matchGa4Property, matchGscSite } from './connectGoogle';
import {
  buildGoogleIntegrationAuthUrl,
  createGoogleIntegrationState,
  googleIntegrationRedirectUri,
  verifyGoogleIntegrationState,
} from './googleOAuth';

beforeAll(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'state-test-secret');
});

describe('Google property matching', () => {
  const properties = [
    { id: '1', displayName: 'Frugal Gambler', hosts: ['frugalgambler.club'] },
    { id: '2', displayName: 'Tailnote', hosts: ['tailnote.io', 'app.tailnote.io'] },
    { id: '3', displayName: 'Dup A', hosts: ['dup.com'] },
    { id: '4', displayName: 'Dup B', hosts: ['dup.com'] },
  ];

  it('matches a GA4 property by stream host', () => {
    expect(matchGa4Property('frugalgambler.club', properties)?.id).toBe('1');
    expect(matchGa4Property('tailnote.io', properties)?.id).toBe('2');
    expect(matchGa4Property('playbound.club', properties)).toBeUndefined();
  });

  it('refuses to guess between ambiguous GA4 properties', () => {
    expect(matchGa4Property('dup.com', properties)).toBeUndefined();
  });

  it('prefers Search Console domain properties over URL prefixes', () => {
    const sites = [
      { siteUrl: 'https://frugalgambler.club/', permissionLevel: 'siteOwner' },
      { siteUrl: 'sc-domain:frugalgambler.club', permissionLevel: 'siteOwner' },
      { siteUrl: 'https://www.playbound.club/', permissionLevel: 'siteFullUser' },
    ];
    expect(matchGscSite('frugalgambler.club', sites)?.siteUrl).toBe('sc-domain:frugalgambler.club');
    expect(matchGscSite('playbound.club', sites)?.siteUrl).toBe('https://www.playbound.club/');
    expect(matchGscSite('tailnote.io', sites)).toBeUndefined();
  });
});

describe('Google OAuth plumbing', () => {
  it('only issues callbacks for allowlisted hosts', () => {
    expect(googleIntegrationRedirectUri('https://os.nucleas.app/api/os/integrations/google/start')).toBe(
      'https://os.nucleas.app/api/os/integrations/google/callback'
    );
    expect(googleIntegrationRedirectUri('http://os.localhost:3000/x')).toBe('http://os.localhost:3000/api/os/integrations/google/callback');
    expect(googleIntegrationRedirectUri('https://evil.example/x')).toBeNull();
  });

  it('round-trips signed state and rejects tampering', async () => {
    const token = await createGoogleIntegrationState('user-1', 'company-1');
    expect(await verifyGoogleIntegrationState(token)).toMatchObject({ userId: 'user-1', companyId: 'company-1' });
    expect(await verifyGoogleIntegrationState(`${token}x`)).toBeNull();
  });

  it('requests read-only scopes with offline access', () => {
    const url = new URL(buildGoogleIntegrationAuthUrl({ clientId: 'cid', redirectUri: 'https://os.nucleas.app/cb', state: 's' }));
    expect(url.searchParams.get('scope')).toContain('analytics.readonly');
    expect(url.searchParams.get('scope')).toContain('webmasters.readonly');
    expect(url.searchParams.get('scope')).not.toMatch(/analytics(?!\.readonly)|webmasters(?!\.readonly)/);
    expect(url.searchParams.get('access_type')).toBe('offline');
  });
});

it('requests Ad Manager permission only when that connection is selected', () => {
  const options = { clientId: 'cid', redirectUri: 'https://nucleas.app/cb', state: 's' };
  expect(new URL(buildGoogleIntegrationAuthUrl(options)).searchParams.get('scope')).not.toContain('/auth/admanager');
  expect(new URL(buildGoogleIntegrationAuthUrl({ ...options, adManager: true })).searchParams.get('scope')).toContain('/auth/admanager');
});

it('requests Google Ads only when explicitly connecting Ads', () => {
  const options = { clientId: 'cid', redirectUri: 'https://nucleas.app/cb', state: 's' };
  expect(new URL(buildGoogleIntegrationAuthUrl(options)).searchParams.get('scope')).not.toContain('/auth/adwords');
  expect(new URL(buildGoogleIntegrationAuthUrl({ ...options, googleAds: true })).searchParams.get('scope')).toBe('email https://www.googleapis.com/auth/adwords');
});


describe('complete Analytics property discovery', () => {
  it('includes properties beyond 100 and subsequent account pages without fetching streams in the picker', async () => {
    const fetcher = vi.fn(async (raw: string) => {
      const url = new URL(raw);
      expect(url.pathname).toBe('/v1beta/accountSummaries');
      if (url.searchParams.get('pageToken') === 'next account & page') return Response.json({accountSummaries:[{propertySummaries:[{property:'properties/999',displayName:'Boarding School Review'}]}]});
      return Response.json({accountSummaries:[{propertySummaries:Array.from({length:120},(_,i)=>({property:`properties/${i}`,displayName:`Site ${i}`}))}],nextPageToken:'next account & page'});
    });
    const properties = await listGa4Properties(fetcher, 'test-token', {includeHosts:false});
    expect(properties).toHaveLength(121);
    expect(properties.at(-1)).toMatchObject({id:'999',displayName:'Boarding School Review'});
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('follows stream pages for matching, deduplicates properties, and retains inaccessible stream settings', async () => {
    const fetcher = async (raw: string) => {
      const url = new URL(raw);
      if (url.pathname.endsWith('accountSummaries')) return Response.json({accountSummaries:[{propertySummaries:[{property:'properties/1',displayName:'Schools'},{property:'properties/1',displayName:'Schools'},{property:'properties/2',displayName:'Restricted settings'}]}]});
      if (url.pathname.includes('/2/')) return Response.json({}, {status:403});
      return url.searchParams.has('pageToken')
        ? Response.json({dataStreams:[{webStreamData:{defaultUri:'https://www.boardingschoolreview.com/'}}]})
        : Response.json({dataStreams:[{webStreamData:{defaultUri:'https://privateschoolreview.com/'}}],nextPageToken:'stream-page-2'});
    };
    const properties = await listGa4Properties(fetcher,'test-token');
    expect(properties).toHaveLength(2);
    expect(matchGa4Property('boardingschoolreview.com',properties)?.id).toBe('1');
    expect(properties[1]).toMatchObject({id:'2',hosts:[]});
  });

  it('reports a failed later page instead of silently returning only the first page', async () => {
    const fetcher = async (raw: string) => new URL(raw).searchParams.has('pageToken')
      ? Response.json({}, {status:503})
      : Response.json({accountSummaries:[],nextPageToken:'next'});
    await expect(listGa4Properties(fetcher,'test-token',{includeHosts:false})).rejects.toThrow('503');
  });

  it('stops repeated page tokens instead of looping forever', async () => {
    const fetcher = vi.fn(async () => Response.json({accountSummaries:[],nextPageToken:'repeat'}));
    await expect(listGa4Properties(fetcher,'test-token',{includeHosts:false})).rejects.toThrow('pagination token');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
