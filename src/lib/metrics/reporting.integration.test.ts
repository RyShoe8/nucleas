import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { NextRequest } from 'next/server';
import Client from '@/lib/models/Client';
import ReportingAccess from '@/lib/models/ReportingAccess';
import { MetricSiteSnapshot } from '@/lib/models/Metric';
import { issueReportingAccess, authenticateReportingAccess } from './reportingAccess';
import { publisherReport } from './publisherReport';
import { GET } from '@/app/api/external/v1/analytics/route';
import { POST, DELETE } from '@/app/api/os/companies/[id]/reporting-access/route';
import type { CompanyViewer } from '@/lib/companies/companyProfile';

vi.mock('@/lib/db/mongodb', () => ({ default: async () => mongoose }));
const session = vi.hoisted(() => ({ viewer: null as unknown }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: async () => session.viewer }));
let mongo: MongoMemoryServer;
const viewer: CompanyViewer = { organizationId: new Types.ObjectId(), userId: String(new Types.ObjectId()), employeeId: null, role: 'Manager' };
let companyId: string;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
  await mongoose.connect(mongo.getUri('reporting_test'));
  await ReportingAccess.syncIndexes();
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });
beforeEach(async () => {
  await Promise.all([Client.deleteMany({}), ReportingAccess.deleteMany({}), MetricSiteSnapshot.deleteMany({})]);
  const company = await Client.create({ organizationId: viewer.organizationId, name: 'Publisher', domain: 'example.com' });
  companyId = String(company._id); session.viewer = viewer;
});
it('issues only for company managers in the correct org and configured site, stores only a hash', async () => {
  expect(await issueReportingAccess({ ...viewer, role: 'User' }, companyId, 'example.com')).toBeNull();
  expect(await issueReportingAccess({ ...viewer, organizationId: new Types.ObjectId() }, companyId, 'example.com')).toBeNull();
  expect(await issueReportingAccess(viewer, companyId, 'other.com')).toBeNull();
  const grant = (await issueReportingAccess(viewer, companyId, 'www.example.com'))!;
  const stored = await ReportingAccess.findById(grant.id).select('+tokenHash').lean();
  expect(stored?.tokenHash).toHaveLength(64); expect(JSON.stringify(stored)).not.toContain(grant.token);
  expect((await authenticateReportingAccess(`Bearer ${grant.token}`))?.site).toBe('example.com');
  expect(await authenticateReportingAccess('Bearer invalid')).toBeNull();
});
it('rejects revoked and expired credentials', async () => {
  const grant = (await issueReportingAccess(viewer, companyId, 'example.com'))!;
  await ReportingAccess.updateOne({ _id: grant.id }, { $set: { expiresAt: new Date(0) } });
  expect(await authenticateReportingAccess(`Bearer ${grant.token}`)).toBeNull();
  await ReportingAccess.updateOne({ _id: grant.id }, { $set: { expiresAt: new Date(Date.now() + 86400000), revokedAt: new Date() } });
  expect(await authenticateReportingAccess(`Bearer ${grant.token}`)).toBeNull();
});
it('publishes only allowed metrics for the exact org, company and site; no missing-day zeroes', async () => {
  const grant = (await issueReportingAccess(viewer, companyId, 'example.com'))!;
  const window = publisherReport(companyId, 'example.com', 7, []);
  const base = { organizationId: viewer.organizationId, companyId, site: 'example.com', date: window.period.start, metricKey: 'sessions', value: 5 };
  await MetricSiteSnapshot.insertMany([base, { ...base, companyId: new Types.ObjectId(), value: 100 }, { ...base, site: 'other.com', value: 200 }, { ...base, organizationId: new Types.ObjectId(), metricKey: 'page_views', value: 300 }, { ...base, metricKey: 'revenue', value: 900 }]);
  const request = (query = '?days=7') => new NextRequest(`https://nucleas.test/api/external/v1/analytics${query}`, { headers: { authorization: `Bearer ${grant.token}` } });
  const result = await GET(request()); const data = await result.json();
  expect(result.status).toBe(200); expect(result.headers.get('cache-control')).toContain('no-store');
  expect(data.metrics.sessions.total).toBe(5); expect(data.metrics.sessions.coverage.observed).toBe(1); expect(data.metrics.sessions.previous).toBeNull();
  expect(data.metrics.page_views.total).toBeNull(); expect(data.metrics.revenue).toBeUndefined(); expect(JSON.stringify(data)).not.toContain(grant.token);
  expect((await GET(request('?days=7&companyId=other'))).status).toBe(400);
  expect((await GET(new NextRequest('https://nucleas.test/api/external/v1/analytics'))).status).toBe(401);
  await Client.updateOne({ _id: companyId }, { $set: { archivedAt: new Date() } });
  expect((await GET(request())).status).toBe(403);
});
it('requires same-origin session management and scopes revocation to the company', async () => {
  const context = { params: Promise.resolve({ id: companyId }) };
  const request = (method: string, body: object, origin = 'https://nucleas.test') => new NextRequest('https://nucleas.test/api/os/companies/test/reporting-access', { method, headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect((await POST(request('POST', { site: 'example.com' }, 'https://evil.test'), context)).status).toBe(403);
  session.viewer = { ...viewer, role: 'User' }; expect((await POST(request('POST', { site: 'example.com' }), context)).status).toBe(404);
  session.viewer = viewer;
  const result = await POST(request('POST', { site: 'example.com' }), context); expect(result.status).toBe(201);
  const grant = await result.json();
  const otherCompany = await Client.create({ organizationId: viewer.organizationId, name: 'Other', domain: 'other.com' });
  expect((await (await DELETE(request('DELETE', { id: grant.id }), { params: Promise.resolve({ id: String(otherCompany._id) }) })).json()).revoked).toBe(false);
  expect((await (await DELETE(request('DELETE', { id: grant.id }), context)).json()).revoked).toBe(true);
  expect(await authenticateReportingAccess(`Bearer ${grant.token}`)).toBeNull();
});
it('supports all ranges and compares only complete periods, including genuine zero', () => {
  for (const days of [7, 28, 90]) {
    const now = new Date('2026-12-04T12:00:00Z');
    const empty = publisherReport(companyId, 'example.com', days, [], now);
    const start = Date.parse(empty.period.previousStart);
    const rows = Array.from({ length: days * 2 }, (_, i) => ({ metricKey: 'sessions', date: new Date(start + i * 86400000).toISOString().slice(0, 10), value: 0 }));
    const full = publisherReport(companyId, 'example.com', days, rows, now);
    expect(full.metrics.sessions.total).toBe(0); expect(full.metrics.sessions.previous).toBe(0); expect(full.metrics.sessions.coverage.observed).toBe(days);
  }
});
