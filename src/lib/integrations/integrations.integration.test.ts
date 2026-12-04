import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import Client from '@/lib/models/Client';
import Project from '@/lib/models/Project';
import { ExternalResource, IntegrationConnection, IntegrationSecret } from '@/lib/models/Integration';
import { getCompanyProfile, listCompanyProfiles, type CompanyViewer } from '@/lib/companies/companyProfile';
import { applyDeclaredConnections, planDeclaredConnections } from './declareConnections';
import { connectWithApiKey, listCompanyConnections, readConnectionCredential } from './connections';

let replica: MongoMemoryReplSet;
const orgId = new Types.ObjectId();
const teamEmployee = new Types.ObjectId();

const admin: CompanyViewer = { userId: String(new Types.ObjectId()), organizationId: orgId, employeeId: null, role: 'Administrator' };
const member: CompanyViewer = { userId: String(new Types.ObjectId()), organizationId: orgId, employeeId: String(teamEmployee), role: 'User' };
const outsider: CompanyViewer = { userId: String(new Types.ObjectId()), organizationId: orgId, employeeId: String(new Types.ObjectId()), role: 'User' };

beforeAll(async () => {
  vi.stubEnv('NUCLEAS_SECRETS_KEY', 'integration-test-master-key');
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_integrations_test'));
  await Promise.all([Client.syncIndexes(), IntegrationConnection.syncIndexes()]);
}, 120_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await mongoose.disconnect();
  await replica?.stop();
});

let ownedId: string;
let clientId: string;

beforeEach(async () => {
  await Promise.all([Client.deleteMany({}), Project.deleteMany({}), IntegrationConnection.deleteMany({}), IntegrationSecret.deleteMany({}), ExternalResource.deleteMany({})]);
  const hub = await Project.create({
    name: 'PlayBound',
    projectType: 'internal',
    category: 'website',
    status: 'launched',
    color: '#111111',
    userId: new Types.ObjectId(),
    devUrl: 'https://playbound.vercel.app',
    marketingStack: [{ category: 'analytics', toolId: 'posthog' }, { category: 'social', toolId: 'buffer' }],
    assignedToEmployeeIds: [teamEmployee],
  });
  const owned = await Client.create({
    organizationId: orgId,
    name: 'Stale copied name',
    color: '#999999',
    relationship: 'owned',
    domain: 'playbound.club',
    hubProjectId: hub._id,
    devUrl: 'https://stale.example',
  });
  await Project.updateOne({ _id: hub._id }, { $set: { clientId: owned._id } });
  const client = await Client.create({ organizationId: orgId, name: 'Senior By Design', color: '#222222' });
  const otherOrg = await Client.create({ organizationId: new Types.ObjectId(), name: 'Other tenant', color: '#333333' });
  ownedId = String(owned._id);
  clientId = String(client._id);
  void otherOrg;
});

describe('company profiles', () => {
  it('reads owned company profile fields from the hub project, not the copied client fields', async () => {
    const profile = await getCompanyProfile(admin, ownedId);
    expect(profile).toMatchObject({
      name: 'PlayBound',
      color: '#111111',
      devUrl: 'https://playbound.vercel.app',
      domain: 'playbound.club',
      relationship: 'owned',
      profileSource: 'hub_project',
    });
  });

  it('keeps the org boundary and team visibility', async () => {
    expect((await listCompanyProfiles(admin)).map((c) => c.name)).toEqual(['PlayBound', 'Senior By Design']);
    expect((await listCompanyProfiles(member)).map((c) => c.name)).toEqual(['PlayBound']);
    expect(await listCompanyProfiles(outsider)).toEqual([]);
    expect(await getCompanyProfile(outsider, ownedId)).toBeNull();
  });
});

describe('declared connections', () => {
  it('declares the owned baseline plus mapped stack tools and the org Ahrefs account', async () => {
    const plan = await planDeclaredConnections(orgId);
    const owned = plan.items.filter((i) => i.companyId === ownedId).map((i) => i.provider).sort();
    expect(owned).toEqual(['brevo', 'ga4', 'gsc', 'posthog', 'stripe']);
    expect(plan.items.filter((i) => i.companyId === clientId)).toEqual([]);
    expect(plan.items.find((i) => i.provider === 'ahrefs')).toMatchObject({ companyId: null, scope: 'org' });
    expect(plan.items.find((i) => i.provider === 'serper')).toMatchObject({ companyId: null, scope: 'org' });
    expect(plan.unmappedTools.PlayBound).toEqual(['buffer']);
  });

  it('is idempotent and never overwrites a connected integration', async () => {
    const first = await applyDeclaredConnections(orgId);
    // Five for the owned company, plus the organization-wide Ahrefs and Serper accounts.
    expect(first.created).toBe(7);
    await IntegrationConnection.updateOne({ companyId: new Types.ObjectId(ownedId), provider: 'brevo' }, { $set: { status: 'connected' } });
    const second = await applyDeclaredConnections(orgId);
    expect(second).toMatchObject({ created: 0, existing: 7 });
    expect((await IntegrationConnection.findOne({ provider: 'brevo' }).lean())?.status).toBe('connected');
  });
});

describe('connecting with an API key', () => {
  async function brevoConnectionId() {
    await applyDeclaredConnections(orgId);
    const row = await IntegrationConnection.findOne({ companyId: new Types.ObjectId(ownedId), provider: 'brevo' }).lean();
    return String(row!._id);
  }

  it('only managers can connect', async () => {
    const id = await brevoConnectionId();
    const res = await connectWithApiKey(member, id, 'xkeysib-secret-value', async () => ({ ok: true }));
    expect(res).toMatchObject({ ok: false, status: 403 });
  });

  it('stores nothing when verification fails', async () => {
    const id = await brevoConnectionId();
    const res = await connectWithApiKey(admin, id, 'xkeysib-bad', async () => ({ ok: false, reason: 'invalid_credential', message: 'nope' }));
    expect(res).toMatchObject({ ok: false, status: 422 });
    expect(await IntegrationSecret.countDocuments()).toBe(0);
    expect((await IntegrationConnection.findById(id).lean())?.status).toBe('declared');
  });

  it('encrypts the credential, returns a safe view and lets executors read it back', async () => {
    const id = await brevoConnectionId();
    const res = await connectWithApiKey(admin, id, 'xkeysib-secret-value-9876', async () => ({ ok: true, accountLabel: 'PlayBound', planLabel: 'free' }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.connection).toMatchObject({ status: 'connected', credentialHint: '…9876', accountLabel: 'PlayBound' });
    expect(JSON.stringify(res.connection)).not.toContain('secret-value');

    const raw = await IntegrationSecret.findOne().select('+sealed').lean();
    expect(raw?.sealed).toMatch(/^v1\./);
    expect(raw?.sealed).not.toContain('secret-value');
    expect(JSON.stringify(await IntegrationSecret.findOne().lean())).not.toContain('v1.');

    expect(await readConnectionCredential(orgId, new Types.ObjectId(id))).toBe('xkeysib-secret-value-9876');
    expect(await readConnectionCredential(new Types.ObjectId(), new Types.ObjectId(id))).toBeNull();
  });

  it('rotates in place on reconnect and stores plan-limited state', async () => {
    await applyDeclaredConnections(orgId);
    const ahrefs = await IntegrationConnection.findOne({ provider: 'ahrefs' }).lean();
    const id = String(ahrefs!._id);
    await connectWithApiKey(admin, id, 'ahrefs-key-one-1111', async () => ({ ok: true, planLimited: true, planLabel: 'No API access on current plan' }));
    await connectWithApiKey(admin, id, 'ahrefs-key-two-2222', async () => ({ ok: true, planLabel: 'Standard' }));
    expect(await IntegrationSecret.countDocuments()).toBe(1);
    const view = (await listCompanyConnections(admin, ownedId))!.find((c) => c.provider === 'ahrefs');
    expect(view).toMatchObject({ scope: 'org', credentialHint: '…2222', planLimited: false, planLabel: 'Standard' });
  });

  it('hides connections of companies the viewer cannot see', async () => {
    expect(await listCompanyConnections(outsider, ownedId)).toBeNull();
  });
});

describe('Google sign-in', () => {
  function fakeGoogle(opts: { scope?: string; refresh?: boolean } = {}) {
    return vi.fn(async (url: string) => {
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        return json({
          access_token: 'access-token',
          ...(opts.refresh === false ? {} : { refresh_token: 'google-refresh-token-abcd' }),
          scope:
            opts.scope ??
            'https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly email',
        });
      }
      if (url.includes('openidconnect')) return json({ email: 'ryan@example.com' });
      if (url.includes('accountSummaries')) {
        return json({ accountSummaries: [{ propertySummaries: [{ property: 'properties/111', displayName: 'PlayBound GA4' }] }] });
      }
      if (url.includes('/properties/111/dataStreams')) return json({ dataStreams: [{ webStreamData: { defaultUri: 'https://www.playbound.club' } }] });
      if (url.includes('webmasters/v3/sites')) return json({ siteEntry: [{ siteUrl: 'sc-domain:playbound.club', permissionLevel: 'siteOwner' }] });
      return json({}, 404);
    });
  }

  beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'csecret');
  });

  it('connects GA4 and Search Console for every company whose domain matches', async () => {
    await applyDeclaredConnections(orgId);
    const { completeGoogleConnection } = await import('./google/connectGoogle');
    const result = await completeGoogleConnection(admin, { code: 'code', redirectUri: 'https://os.nucleas.app/cb' }, fakeGoogle());
    expect(result).toMatchObject({
      ok: true,
      summary: { accountEmail: 'ryan@example.com', analytics: { connected: ['PlayBound'] }, searchConsole: { connected: ['PlayBound'] } },
    });

    const views = (await listCompanyConnections(admin, ownedId))!;
    expect(views.find((v) => v.provider === 'ga4')).toMatchObject({ status: 'connected', accountLabel: 'PlayBound GA4', credentialHint: 'ryan@example.com' });
    expect(views.find((v) => v.provider === 'gsc')).toMatchObject({ status: 'connected', accountLabel: 'sc-domain:playbound.club' });

    const { ExternalResource } = await import('@/lib/models/Integration');
    expect(await ExternalResource.find({ companyId: new Types.ObjectId(ownedId) }).select('provider externalId -_id').lean()).toEqual(
      expect.arrayContaining([
        { provider: 'ga4', externalId: '111' },
        { provider: 'gsc', externalId: 'sc-domain:playbound.club' },
      ])
    );

    // One secret for the Google account, readable for both connections.
    expect(await IntegrationSecret.countDocuments({ provider: 'google' })).toBe(1);
    const ga4 = views.find((v) => v.provider === 'ga4')!;
    expect(await readConnectionCredential(orgId, new Types.ObjectId(ga4.id))).toBe('google-refresh-token-abcd');
  });

  it('re-signing in with the same account rotates the secret instead of duplicating it', async () => {
    await applyDeclaredConnections(orgId);
    const { completeGoogleConnection } = await import('./google/connectGoogle');
    await completeGoogleConnection(admin, { code: 'a', redirectUri: 'https://os.nucleas.app/cb' }, fakeGoogle());
    await completeGoogleConnection(admin, { code: 'b', redirectUri: 'https://os.nucleas.app/cb' }, fakeGoogle());
    expect(await IntegrationSecret.countDocuments({ provider: 'google' })).toBe(1);
  });

  it('honours partially granted scopes and refuses missing offline access', async () => {
    await applyDeclaredConnections(orgId);
    const { completeGoogleConnection } = await import('./google/connectGoogle');
    const partial = await completeGoogleConnection(
      admin,
      { code: 'c', redirectUri: 'https://os.nucleas.app/cb' },
      fakeGoogle({ scope: 'https://www.googleapis.com/auth/webmasters.readonly' })
    );
    expect(partial).toMatchObject({ ok: true, summary: { analytics: { granted: false, connected: [] }, searchConsole: { connected: ['PlayBound'] } } });

    const noRefresh = await completeGoogleConnection(admin, { code: 'd', redirectUri: 'https://os.nucleas.app/cb' }, fakeGoogle({ refresh: false }));
    expect(noRefresh).toMatchObject({ ok: false });
  });

  it('is manager-only', async () => {
    const { completeGoogleConnection } = await import('./google/connectGoogle');
    const f = fakeGoogle();
    expect(await completeGoogleConnection(member, { code: 'x', redirectUri: 'https://os.nucleas.app/cb' }, f)).toMatchObject({ ok: false });
    expect(f).not.toHaveBeenCalled();
  });
});

describe('adding and removing integrations', () => {
  it('removing hides the integration, clears its credential and survives the backfill', async () => {
    await applyDeclaredConnections(orgId);
    const stripe = await IntegrationConnection.findOne({ companyId: new Types.ObjectId(ownedId), provider: 'stripe' }).lean();
    await connectWithApiKey(admin, String(stripe!._id), 'rk_live_remove_me_1234', async () => ({ ok: true }));
    expect(await IntegrationSecret.countDocuments()).toBe(1);

    const { removeConnection, listAddableProviders } = await import('./connections');
    expect(await removeConnection(member, String(stripe!._id))).toMatchObject({ ok: false, status: 403 });
    expect(await removeConnection(admin, String(stripe!._id))).toEqual({ ok: true });

    expect((await listCompanyConnections(admin, ownedId))!.map((c) => c.provider)).not.toContain('stripe');
    expect(await IntegrationSecret.countDocuments()).toBe(0);
    expect((await listAddableProviders(admin, ownedId))!.map((p) => p.id)).toContain('stripe');

    await applyDeclaredConnections(orgId);
    expect((await IntegrationConnection.findById(stripe!._id).lean())?.status).toBe('disabled');
  });

  it('keeps a shared Google credential when other connections still use it', async () => {
    await applyDeclaredConnections(orgId);
    const secret = await IntegrationSecret.create({ organizationId: orgId, provider: 'google', sealed: 'v1.x', hint: 'a@b.c' });
    await IntegrationConnection.updateMany({ companyId: new Types.ObjectId(ownedId), provider: { $in: ['ga4', 'gsc'] } }, { $set: { status: 'connected', secretId: secret._id } });
    const ga4 = await IntegrationConnection.findOne({ companyId: new Types.ObjectId(ownedId), provider: 'ga4' }).lean();

    const { removeConnection } = await import('./connections');
    await removeConnection(admin, String(ga4!._id));
    expect(await IntegrationSecret.countDocuments()).toBe(1);
  });

  it('adds new providers and re-enables removed ones', async () => {
    await applyDeclaredConnections(orgId);
    const { addConnection, removeConnection } = await import('./connections');
    expect(await addConnection(admin, ownedId, 'shopify')).toEqual({ ok: true });
    expect(await addConnection(admin, ownedId, 'nope')).toMatchObject({ ok: false, status: 400 });
    expect(await addConnection(member, ownedId, 'shopify')).toMatchObject({ ok: false, status: 403 });

    const stripe = await IntegrationConnection.findOne({ companyId: new Types.ObjectId(ownedId), provider: 'stripe' }).lean();
    await removeConnection(admin, String(stripe!._id));
    await addConnection(admin, ownedId, 'stripe');
    const providers = (await listCompanyConnections(admin, ownedId))!.map((c) => c.provider);
    expect(providers).toEqual(expect.arrayContaining(['shopify', 'stripe']));
    expect(await IntegrationConnection.countDocuments({ companyId: new Types.ObjectId(ownedId), provider: 'stripe' })).toBe(1);
  });
});

describe('pinning resources', () => {
  function fakeGoogleListing() {
    return vi.fn(async (url: string) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.includes('oauth2.googleapis.com/token')) return json({ access_token: 'at' });
      if (url.includes('accountSummaries')) {
        return json({ accountSummaries: [{ propertySummaries: [{ property: 'properties/111', displayName: 'PlayBound GA4' }, { property: 'properties/222', displayName: 'Home End GA4' }] }] });
      }
      if (url.includes('dataStreams')) return json({ dataStreams: [] });
      return json({});
    });
  }

  beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'csecret');
  });

  async function seedGoogleSecret() {
    const { sealSecret } = await import('@/lib/security/secretBox');
    return IntegrationSecret.create({ organizationId: orgId, provider: 'google', sealed: sealSecret('integration:google', 'refresh'), hint: 'ryan@example.com' });
  }

  it('selects multiple GA properties atomically, preserves ownership, and replaces the selected set', async () => {
    const secret = await seedGoogleSecret();
    const { pinAnalyticsProperties, listPinOptions } = await import('./resourcePicker');
    const input = { secretId: String(secret._id), externalIds: ['111','222','111'] };
    expect(await pinAnalyticsProperties(member, ownedId, input, fakeGoogleListing())).toMatchObject({ok:false,status:403});
    expect(await pinAnalyticsProperties(admin, clientId, {...input, externalIds:['111','999']}, fakeGoogleListing())).toMatchObject({ok:false,status:400});
    expect(await ExternalResource.countDocuments({companyId:clientId,provider:'ga4'})).toBe(0);
    expect(await pinAnalyticsProperties(admin, clientId, input, fakeGoogleListing())).toMatchObject({ok:true});
    expect((await listPinOptions(admin, clientId, 'ga4', fakeGoogleListing()))?.selected?.map(p=>p.externalId).sort()).toEqual(['111','222']);
    const { invokeCapability } = await import('@/lib/capabilities/runtime');
    const firstReport = await invokeCapability(admin, clientId, 'analytics.traffic.read', {days:7}, {fetchImpl:fakeGoogleListing()});
    expect(firstReport).toMatchObject({ok:true, invocation:{status:'succeeded',output:{propertyIds:['111','222']}}});
    expect(await pinAnalyticsProperties(admin, ownedId, input, fakeGoogleListing())).toMatchObject({ok:false,status:409});
    expect(await pinAnalyticsProperties(admin, clientId, {...input, externalIds:['222']}, fakeGoogleListing())).toMatchObject({ok:true});
    const nextReport = await invokeCapability(admin, clientId, 'analytics.traffic.read', {days:7}, {fetchImpl:fakeGoogleListing()});
    expect(nextReport).toMatchObject({ok:true, invocation:{status:'succeeded',output:{propertyIds:['222']}}});
    expect(await ExternalResource.countDocuments({companyId:clientId,provider:'ga4'})).toBe(1);
    expect(await pinAnalyticsProperties(admin, clientId, {...input, externalIds:[]}, fakeGoogleListing())).toMatchObject({ok:false,status:400});
    expect(await ExternalResource.countDocuments({companyId:clientId,provider:'ga4'})).toBe(1);
  });

  it('lists what the Google account can see and pins a choice, connecting the company', async () => {
    await applyDeclaredConnections(orgId);
    const secret = await seedGoogleSecret();
    const { listPinOptions, pinResource } = await import('./resourcePicker');

    const options = await listPinOptions(admin, clientId, 'ga4', fakeGoogleListing());
    expect(options?.accounts[0]).toMatchObject({ accountHint: 'ryan@example.com' });
    expect(options?.accounts[0].candidates.map((c) => c.externalId)).toEqual(['222', '111']);

    const pinned = await pinResource(admin, clientId, 'ga4', { secretId: String(secret._id), externalId: '222' }, fakeGoogleListing());
    expect(pinned).toEqual({ ok: true, label: 'Home End GA4' });
    const conn = await IntegrationConnection.findOne({ companyId: new Types.ObjectId(clientId), provider: 'ga4' }).lean();
    expect(conn).toMatchObject({ status: 'connected', accountLabel: 'Home End GA4' });
    expect(await ExternalResource.findOne({ companyId: new Types.ObjectId(clientId), provider: 'ga4' }).lean()).toMatchObject({ externalId: '222' });
  });

  it('lets several companies choose the same Ad Manager network, each ticking the websites it serves', async () => {
    const secret = await seedGoogleSecret();
    await Client.updateOne({ _id: clientId }, { $set: { domain: 'seniorbydesign.com', websites: ['seniordeals.com'] } });
    const listing = vi.fn(async (url: string) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.includes('oauth2.googleapis.com')) return json({ access_token: 'at' });
      if (url.includes('/v1/networks?')) return json({ networks: [{ name: 'networks/77', displayName: 'Media Group LLC', networkCode: '77' }] });
      return json({ sites: [{ name: 'networks/77/sites/1', url: 'playbound.club' }, { name: 'networks/77/sites/2', url: 'www.seniorbydesign.com' }] });
    });
    const { listPinOptions, pinResource } = await import('./resourcePicker');
    // An older single-site choice is replaced by the network.
    await ExternalResource.create({ organizationId: orgId, companyId: new Types.ObjectId(ownedId), provider: 'admanager', resourceType: 'site', externalId: 'networks/77/sites/1', label: 'playbound.club', canonicalType: 'Company', canonicalId: new Types.ObjectId(ownedId) });

    const options = await listPinOptions(admin, ownedId, 'admanager', listing);
    expect(options).toMatchObject({ noun: 'Ad Manager network', accounts: [{ candidates: [{ externalId: 'networks/77', label: 'Media Group LLC', detail: 'Network 77 · 2 sites: playbound.club, seniorbydesign.com' }] }] });

    expect(await pinResource(admin, ownedId, 'admanager', { secretId: String(secret._id), externalId: 'networks/77' }, listing)).toEqual({ ok: true, label: 'Media Group LLC' });
    expect(await pinResource(admin, clientId, 'admanager', { secretId: String(secret._id), externalId: 'networks/77' }, listing)).toEqual({ ok: true, label: 'Media Group LLC' });

    const pins = await ExternalResource.find({ provider: 'admanager' }).sort({ externalId: 1 }).lean();
    expect(pins.map((p) => [p.resourceType, p.externalId, String(p.companyId)])).toEqual([['network', `networks/77@${clientId}`, clientId], ['network', `networks/77@${ownedId}`, ownedId]].sort((a, b) => a[1].localeCompare(b[1])));
    // Each company starts with only its own websites that the network serves.
    expect((await IntegrationConnection.findOne({ companyId: new Types.ObjectId(ownedId), provider: 'admanager' }).lean())?.sites).toEqual(['playbound.club']);
    expect((await IntegrationConnection.findOne({ companyId: new Types.ObjectId(clientId), provider: 'admanager' }).lean())?.sites).toEqual(['seniorbydesign.com']);
    expect((await listPinOptions(admin, clientId, 'admanager', listing))?.pinned?.externalId).toBe('networks/77');
  });

  it('refuses resources the account cannot see and non-managers', async () => {
    const secret = await seedGoogleSecret();
    const { pinResource } = await import('./resourcePicker');
    expect(await pinResource(admin, clientId, 'ga4', { secretId: String(secret._id), externalId: '999' }, fakeGoogleListing())).toMatchObject({ ok: false, status: 400 });
    expect(await pinResource(member, ownedId, 'ga4', { secretId: String(secret._id), externalId: '111' }, fakeGoogleListing())).toMatchObject({ ok: false, status: 403 });
  });

  it('requires confirmation to move a pin from another company, and replaces the previous pin', async () => {
    const secret = await seedGoogleSecret();
    const { pinResource } = await import('./resourcePicker');
    await pinResource(admin, ownedId, 'ga4', { secretId: String(secret._id), externalId: '111' }, fakeGoogleListing());

    const blocked = await pinResource(admin, clientId, 'ga4', { secretId: String(secret._id), externalId: '111' }, fakeGoogleListing());
    expect(blocked).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('PlayBound') });

    await pinResource(admin, clientId, 'ga4', { secretId: String(secret._id), externalId: '111', move: true }, fakeGoogleListing());
    expect(await ExternalResource.findOne({ externalId: '111' }).lean()).toMatchObject({ companyId: new Types.ObjectId(clientId) });

    await pinResource(admin, clientId, 'ga4', { secretId: String(secret._id), externalId: '222' }, fakeGoogleListing());
    expect(await ExternalResource.countDocuments({ companyId: new Types.ObjectId(clientId), provider: 'ga4' })).toBe(1);
  });
});

describe('AdSense at Google sign-in', () => {
  function fakeGoogleWithAdsense() {
    return vi.fn(async (url: string) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        return json({
          access_token: 'at',
          refresh_token: 'rt',
          scope: 'https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/adsense.readonly email',
        });
      }
      if (url.includes('openidconnect')) return json({ email: 'ryan@example.com' });
      if (url.includes('accountSummaries')) return json({ accountSummaries: [] });
      if (url.endsWith('/v2/accounts')) return json({ accounts: [{ name: 'accounts/pub-9' }] });
      if (url.includes('/v2/accounts/pub-9/sites')) return json({ sites: [{ name: 'accounts/pub-9/sites/pb', domain: 'playbound.club' }, { name: 'accounts/pub-9/sites/zz', domain: 'other.com' }] });
      return json({});
    });
  }

  beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'csecret');
  });

  it('connects and pins AdSense only for companies with a matching site', async () => {
    await applyDeclaredConnections(orgId);
    const { completeGoogleConnection } = await import('./google/connectGoogle');
    const res = await completeGoogleConnection(admin, { code: 'c', redirectUri: 'https://os.nucleas.app/cb' }, fakeGoogleWithAdsense());
    expect(res).toMatchObject({ ok: true, summary: { adsense: { granted: true, connected: ['PlayBound'] } } });
    expect(await IntegrationConnection.findOne({ companyId: new Types.ObjectId(ownedId), provider: 'adsense' }).lean()).toMatchObject({ status: 'connected' });
    expect(await ExternalResource.findOne({ provider: 'adsense' }).lean()).toMatchObject({ externalId: 'accounts/pub-9/sites/pb', label: 'playbound.club' });
    expect(await IntegrationConnection.countDocuments({ provider: 'adsense' })).toBe(1);
  });

  it('respects an AdSense integration that was removed on purpose', async () => {
    await IntegrationConnection.create({ organizationId: orgId, companyId: new Types.ObjectId(ownedId), provider: 'adsense', scope: 'company', status: 'disabled', source: 'manual' });
    const { completeGoogleConnection } = await import('./google/connectGoogle');
    await completeGoogleConnection(admin, { code: 'c', redirectUri: 'https://os.nucleas.app/cb' }, fakeGoogleWithAdsense());
    expect((await IntegrationConnection.findOne({ provider: 'adsense' }).lean())?.status).toBe('disabled');
    expect(await ExternalResource.countDocuments({ provider: 'adsense' })).toBe(0);
  });
});

describe('Ad Manager at Google sign-in', () => {
  function googleAdManager(ambiguous = false) {
    return vi.fn(async (url: string) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.includes('oauth2.googleapis.com')) return json({ access_token: 'at', refresh_token: 'rt', scope: 'https://www.googleapis.com/auth/admanager email' });
      if (url.includes('openidconnect')) return json({ email: 'reporting@example.com' });
      // Network names rarely match the websites they serve.
      if (url.includes('/v1/networks?')) return json({ networks: [{ name: 'networks/1', displayName: 'Media Group LLC' }, ...(ambiguous ? [{ name: 'networks/2', displayName: 'Second network' }] : [])] });
      return json({ sites: [{ name: `${url.includes('networks/2') ? 'networks/2' : 'networks/1'}/sites/1`, url: 'https://www.playbound.club/' }, { name: 'networks/1/sites/9', url: 'someoneelse.com' }] });
    });
  }
  beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test');
  });
  it('links the network that serves the company, ticking only the company websites it serves', async () => {
    const { completeGoogleConnection } = await import('./google/connectGoogle');
    const res = await completeGoogleConnection(admin, { code: 'c', redirectUri: 'https://nucleas.app/cb' }, googleAdManager());
    expect(res).toMatchObject({ ok: true, summary: { admanager: { granted: true, connected: ['PlayBound'] } } });
    expect(await ExternalResource.findOne({ provider: 'admanager', resourceType: 'network' }).lean()).toMatchObject({ companyId: new Types.ObjectId(ownedId), externalId: `networks/1@${ownedId}`, label: 'Media Group LLC' });
    expect(await IntegrationConnection.findOne({ provider: 'admanager' }).lean()).toMatchObject({ status: 'connected', sites: ['playbound.club'], accountLabel: 'Media Group LLC' });
    expect(await IntegrationConnection.countDocuments({ provider: 'admanager' })).toBe(1);
  });
  it('leaves the choice to a person when several networks serve the company', async () => {
    const { completeGoogleConnection } = await import('./google/connectGoogle');
    const res = await completeGoogleConnection(admin, { code: 'c', redirectUri: 'https://nucleas.app/cb' }, googleAdManager(true));
    expect(res).toMatchObject({ ok: true, summary: { admanager: { connected: [] } } });
    expect(await ExternalResource.countDocuments({ provider: 'admanager' })).toBe(0);
  });
});

it('pins a Google Ads customer per company, validates access, and keeps shared pins separate', async () => {
  const { pinResource } = await import('./resourcePicker');
  const { sealSecret } = await import('@/lib/security/secretBox');
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test'); vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test');
  const secret = await IntegrationSecret.create({ organizationId: orgId, provider: 'google', sealed: sealSecret('integration:google', 'refresh'), hint: 'test account' });
  const fetchImpl = vi.fn(async (url: string) => {
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
    if (url.endsWith('listAccessibleCustomers')) return new Response(JSON.stringify({ resourceNames: ['customers/1234567890'] }));
    return new Response(JSON.stringify({ results: [{ customerClient: { id: '9876543210', status: 'ENABLED', descriptiveName: 'Ads account' } }] }));
  });
  const input = { secretId: String(secret._id), externalId: '1234567890/9876543210' };
  expect(await pinResource(member, ownedId, 'googleads', input, fetchImpl)).toMatchObject({ ok: false, status: 403 });
  expect(await pinResource(admin, ownedId, 'googleads', { ...input, externalId: '1234567890/1111111111' }, fetchImpl)).toMatchObject({ ok: false, status: 400 });
  expect(await pinResource(admin, ownedId, 'googleads', input, fetchImpl)).toMatchObject({ ok: true });
  expect(await pinResource(admin, clientId, 'googleads', input, fetchImpl)).toMatchObject({ ok: true });
  expect(await ExternalResource.countDocuments({ provider: 'googleads' })).toBe(2);
  expect(await IntegrationConnection.countDocuments({ provider: 'googleads', status: 'connected' })).toBe(2);
});

it('accepts an Ads-only Google grant without requiring Analytics or Search Console', async () => {
  const { completeGoogleConnection } = await import('./google/connectGoogle');
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test'); vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test');
  const fetchImpl = vi.fn(async (url: string) => {
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token', refresh_token: 'refresh', scope: 'email https://www.googleapis.com/auth/adwords' }));
    if (url.includes('userinfo')) return new Response(JSON.stringify({ email: 'ads@example.com' }));
    throw new Error('Ads-only authorization must not fetch analytics properties');
  });
  expect(await completeGoogleConnection(admin, { code: 'test', redirectUri: 'https://nucleas.app/api/os/integrations/google/callback' }, fetchImpl)).toMatchObject({ ok: true, summary: { googleAds: { granted: true } } });
  expect(await IntegrationSecret.countDocuments({ provider: 'google' })).toBe(1);
  expect(await ExternalResource.countDocuments({ provider: 'googleads' })).toBe(0);
});
