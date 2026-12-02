import 'server-only';
import { listCompanyProfiles, type CompanyViewer } from '@/lib/companies/companyProfile';
import { readableMailFilter } from './access';

/** The readable-mailbox filter for this viewer, with the companies they work on looked up. */
export async function mailFilterFor(viewer: CompanyViewer) {
  const companies = await listCompanyProfiles(viewer);
  return readableMailFilter(viewer, companies.map((c) => c.id));
}
