import 'server-only';
import { z } from 'zod';
import { COMPANY_SECTIONS, NAVIGATION_METRICS } from './navigationCatalog';
import { NavigationPreference } from '@/lib/models/NavigationPreference';
import { getCompanyProfile, type CompanyViewer } from '@/lib/companies/companyProfile';

export const navigationPreferenceInput = z.object({
    phrase: z.string().trim().min(2).max(300).transform(s => s.toLowerCase()),
    section: z.enum(COMPANY_SECTIONS),
    metric: z.string().max(80).optional().refine(v => !v || NAVIGATION_METRICS.some(m => m.key === v), 'Choose a known metric'),
}).refine(v => !v.metric || v.section === 'analytics', 'Metric preferences belong to Analytics');
export async function listNavigationPreferences(viewer: CompanyViewer, companyId: string) {
    if (!await getCompanyProfile(viewer, companyId)) throw new Error('Company not found');
    const rows = await NavigationPreference.find({ organizationId: viewer.organizationId, userId: viewer.userId, companyId }).sort({ updatedAt: -1 }).limit(30).lean();
    return rows.map(row => ({ id: String(row._id), phrase: String(row.phrase), section: String(row.section), metric: row.metric ? String(row.metric) : undefined }));
}
export async function saveNavigationPreference(viewer: CompanyViewer, companyId: string, raw: unknown) {
    if (!await getCompanyProfile(viewer, companyId)) throw new Error('Company not found');
    const input = navigationPreferenceInput.parse(raw);
    const scope = { organizationId: viewer.organizationId, userId: viewer.userId, companyId };
    if (await NavigationPreference.countDocuments(scope) >= 30 && !await NavigationPreference.exists({ ...scope, phrase: input.phrase })) throw new Error('Remove a saved preference before adding more (30 per company).');
    await NavigationPreference.updateOne({ ...scope, phrase: input.phrase }, { $set: { section: input.section, ...(input.metric ? { metric: input.metric } : {}) }, ...(!input.metric ? { $unset: { metric: 1 } } : {}) }, { upsert: true });
}
