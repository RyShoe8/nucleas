import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import ReportingAccess from '@/lib/models/ReportingAccess';
import { getCompanyProfile, isCompanyManager, type CompanyViewer } from '@/lib/companies/companyProfile';
import { siteKey, normalizeProductionDomain } from '@/lib/companies/productionDomain';

export const hashReportingToken = (token: string) => createHash('sha256').update(token).digest('hex');
export async function reportingCompany(viewer: CompanyViewer, companyId: string) {
  return isCompanyManager(viewer) ? getCompanyProfile(viewer, companyId) : null;
}
export async function issueReportingAccess(viewer: CompanyViewer, companyId: string, site: unknown) {
  const company = await reportingCompany(viewer, companyId);
  const parsed = normalizeProductionDomain(site);
  if (!company || !parsed.ok || !parsed.domain || ![company.domain, ...company.websites].some(value => siteKey(value) === parsed.domain)) return null;
  const token = `nra_${randomBytes(32).toString('base64url')}`;
  const grant = await ReportingAccess.create({ organizationId: viewer.organizationId, companyId, site: parsed.domain,
    tokenHash: hashReportingToken(token), prefix: token.slice(0, 12), createdBy: viewer.userId,
    expiresAt: new Date(Date.now() + 365 * 86400000) });
  return { id: String(grant._id), token, companyId, site: grant.site, expiresAt: grant.expiresAt };
}
export async function authenticateReportingAccess(authorization: string | null) {
  if (!authorization || !/^Bearer nra_[A-Za-z0-9_-]{43}$/.test(authorization)) return null;
  return ReportingAccess.findOne({ tokenHash: hashReportingToken(authorization.slice(7)), revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } }).lean();
}
