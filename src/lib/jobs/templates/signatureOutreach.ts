import type { JobDesign, JobField } from '../schema';
import { SPOTLIGHT_MADE_FIELDS } from '../spotlightDesign';

const MADE: readonly string[] = SPOTLIGHT_MADE_FIELDS;
/** All a spotlight cannot do without. Everything else is found when it can be and left out when it cannot (qualifySignatureProspect). */
const ESSENTIAL = ['company', 'website', 'social'];

export const signatureQualificationFields: JobField[] = [
  { key: 'team_size', label: 'Team size', type: 'number', required: false, description: 'Integer 1–25 indicated by the quoted primary evidence. Solo founders qualify.' },
  { key: 'team_source', label: 'Team source', type: 'url', required: false, description: 'Exact official page URL, also included in sources.' },
  { key: 'team_quote', label: 'Team evidence quote', type: 'long_text', required: false, description: 'Verbatim 10–1000 character passage showing the company is this small, such as a founder running it alone, a stated team size or a team page listing.' },
  { key: 'growth_source', label: 'Growth source', type: 'url', required: false, description: 'Exact official announcement URL, also included in sources.' },
  { key: 'growth_quote', label: 'Growth evidence quote', type: 'long_text', required: false, description: 'Verbatim 30–1000 character announcement of hiring, funding, expansion or launch.' },
  { key: 'growth_date', label: 'Growth announcement date', type: 'date', required: false, description: 'YYYY-MM-DD, from the last year, supported by the announcement.' },
];

export function upgradeSignatureFields(design: JobDesign): JobDesign {
  if (design.skill !== 'signature_outreach') return design;
  const keys = new Set(signatureQualificationFields.map(field => field.key));
  // The role is optional: it is printed only when the person's page states one (settledRole).
  // The layout, CTA block, colors and post are made by Nucleas after research, so research is never failed for leaving them out.
  const fields = design.fields.filter(field => field.key !== 'phone' && !keys.has(field.key)).map(field => ESSENTIAL.includes(field.key) ? field : { ...field, required: false });
  return { ...design, fields: [...fields, ...signatureQualificationFields] };
}

const fields = {
  company: 'Prospect', website: 'Official website', team_evidence: 'Team size and source', growth_evidence: 'Recent growth and date',
  first_name: 'First name', last_name: 'Last name', role: 'Published role', email: 'Published work email', contact_source: 'Contact source', feed: 'Official blog feed', person_source: 'Team member source',
  logo: 'Official logo', primary_color: 'Primary color', secondary_color: 'Accent color', social: 'Company Bluesky profile',
  preset: 'Tailnote layout', cta_type: 'CTA block', cta_label: 'CTA text', cta_url: 'CTA destination', post: 'Social post',
};
export function signatureOutreachDesign(): JobDesign {
  return {
    skill: 'signature_outreach', title: 'Tailnote signature spotlight', category: 'marketing', recordsPerRun: 1,
    instructions: `Scout one new small growing company. Any size from a solo founder up to 25 people qualifies. Check earlier results and skip repeat companies. Cite the company's team page and a recent dated hiring, funding, expansion or launch announcement. Explain team size with uncertainty and growth with a date. Verify a named person's role from their official site and a company Bluesky profile linked from that site. Use the actual profile URL, direct high-resolution brand logo URL and official CTA destination. Include the exact CTA, contact and team page URLs in record.sources. Prioritize prospects with active official blogs. For the usual blog showcase prefer an RSS or Atom feed linked to the company blog, but a strong prospect without one still qualifies: leave feed empty, note it in gaps, and the signature shows the CTA instead. Include a publicly listed work email (company contact email is fine) and its contact page when the site has one. Exclude all phone numbers from the signature. The hero promo is the dynamic latest-blog block populated from their actual feed. On alternate runs describe the CTA actually shown. Use a complementary CTA that serves the business. Find the official CTA destination and a short CTA text for it. Nucleas itself chooses the Tailnote layout and CTA block, reads the brand colors and writes the Bluesky post after it verifies the prospect, so leave preset, cta_type, colors and post empty. We never email prospects: the only outreach is a public post from Tailnote with the rendered signature attached, tagging the company so they notice it and reply. Do not invent contact details, endorsements, growth evidence or handles. Return your strongest candidate with every field you could verify, leaving the rest empty, as long as its own site links to its Bluesky profile. Team size, a dated announcement, a named person, an email and a CTA make the concept better but are not required. Nucleas checks it before anything is made. Never invent a value to fill a field. Nucleas renders and photographs the concept after research.`,
    fields: [...signatureQualificationFields, ...Object.entries(fields).map(([key,label]) => ({ key, label, type: ['website','person_source','logo','social','cta_url'].includes(key) ? 'url' : 'text', required: ESSENTIAL.includes(key), description: MADE.includes(key) ? 'Made by Nucleas after research. Leave empty.' : '' } as JobField))],
    sourcePolicy: 'Open and cite primary sources for the person, team size, growth, brand and public social account. Use only published professional details.',
    delivery: { method: 'nucleas', detail: 'Review the signature screenshot and tagged post together. Nothing is emailed to the prospect.', setupSteps: [] },
    schedule: { kind: 'weekly', weekdays: [1, 3, 5], time: '09:00', timezone: 'America/Chicago' },
    recommendedCompletion: 'review', safeguards: ['One prospect per run.', 'Review tagged outreach before sharing.'], findings: [], questions: [],
  };
}
