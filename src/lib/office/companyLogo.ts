import type { CompanyProfile } from '@/lib/companies/companyProfile';
import { siteKey } from '@/lib/companies/productionDomain';

/** Nucleas's own office uses the same current mark as the launcher, rather than an old profile upload. */
export function officeCompanyLogo(company: Pick<CompanyProfile, 'name' | 'domain' | 'relationship' | 'logo'>, uploaded?: string): string | undefined {
    const own = company.relationship === 'owned' || company.relationship === 'internal';
    const nucleas = siteKey(company.domain) === 'nucleas.app' || (!company.domain && company.name.trim().toLowerCase() === 'nucleas');
    return own && nucleas ? '/images/nucleas-mark.svg' : uploaded ?? company.logo;
}
