import type { GamDemand } from '@/lib/metrics/gamDemand';
/** Client-side shapes returned by /api/os/companies. */

export interface OsCompanySummary {
    id: string;
    name: string;
    description?: string;
    relationship: 'client' | 'owned' | 'internal';
    domain?: string;
    /** Every website: the production domain first, then the others. */
    websites?: string[];
    devUrl?: string;
    color?: string;
    logo?: string;
    connections: Record<string, number>;
}

export interface OsConnection {
    id: string;
    provider: string;
    providerName: string;
    domain: string;
    scope: 'org' | 'company';
    companyId: string | null;
    status: string;
    credentialHint?: string;
    accountLabel?: string;
    planLabel?: string;
    gamDemand?: GamDemand;
    planLimited: boolean;
    lastVerifiedAt?: string;
    /** The company websites this account belongs to (payments, email); empty for the whole company. */
    sites?: string[];
    lastError?: string;
    connectable: boolean;
    signIn: 'google' | 'facebook' | null;
    webhook: boolean;
    keyGuidance?: string;
}

export interface OsCompanyDetail {
    canManage: boolean;
    /** approved: the company has an approved Voice that content tools write in. */
    voiceStatus?: 'approved' | 'draft' | 'none';
    marketingStatus?: 'approved' | 'draft' | 'rejected' | 'none';
    overviewStatus?: 'queued' | 'dispatching' | 'crawling' | 'complete' | 'failed' | 'none';
    hasCompletedOverview?: boolean;
    company: OsCompanySummary & {
        description?: string;
        liveUrl?: string;
        urls: string[];
        hubProjectId?: string;
        subreddit?: string;
        socialLinks?: { network: string; url: string }[];
        profileSource: 'hub_project' | 'client';
    };
    projects: { id: string; name: string; status: string; isHub: boolean; openTasks: number; totalTasks: number }[];
    connections: OsConnection[];
    stats: { aiCitations: number; aiCitationSeries: { date: string; value: number }[] };
}

export const RELATIONSHIP_LABEL: Record<OsCompanySummary['relationship'], string> = {
    owned: 'Our business',
    internal: 'Operating company',
    client: 'Client',
};

export const DOMAIN_LABEL: Record<string, string> = {
    analytics: 'Analytics',
    search: 'Search',
    seo: 'SEO',
    social: 'Social',
    email: 'Email',
    payments: 'Payments',
    commerce: 'Commerce',
    ads: 'Advertising',
    finance: 'Finance',
    product: 'Product',
    hosting: 'Hosting',
    code: 'Code',
};
