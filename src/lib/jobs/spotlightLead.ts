import type { JobRunOutput } from './schema';

type Fact = { field?: string | null; value?: string | null; source?: string | null };

/** Turns a checked company into the record research would have returned. The usual qualification still opens every page again. */
export function spotlightDraft(lead: { name?: string | null; domain: string; website?: string | null; facts?: Fact[] | null }): JobRunOutput {
  const fact = (field: string) => (lead.facts ?? []).find(item => item.field === field && item.value);
  const website = lead.website ?? `https://${lead.domain}/`;
  const values: Record<string, unknown> = { company: lead.name ?? lead.domain, website, social: fact('bluesky')?.value };
  const team = fact('team'), growth = fact('growth'), person = fact('person'), email = fact('email');
  if (team) Object.assign(values, { team_source: team.source, team_quote: team.value });
  // Saved as "2026-11-02: exact words" and "First Last, Role" by verifyLeadClaims.
  const news = /^(\d{4}-\d{2}-\d{2}): ([\s\S]+)$/.exec(growth?.value ?? '');
  if (news) Object.assign(values, { growth_source: growth!.source, growth_date: news[1], growth_quote: news[2] });
  const named = /^(\S+) ([^,]+), ([\s\S]+)$/.exec(person?.value ?? '');
  if (named) Object.assign(values, { person_source: person!.source, first_name: named[1], last_name: named[2], role: named[3] });
  if (email) Object.assign(values, { contact_source: email.source, email: email.value });
  if (fact('feed')) values.feed = fact('feed')!.value;
  if (fact('logo')) values.logo = fact('logo')!.value;
  const sources = [website, values.social, values.team_source, values.growth_source, values.person_source, values.contact_source, values.feed].filter((url): url is string => typeof url === 'string');
  return { records: [{ values, sources: [...new Set(sources)] }], summary: `${lead.name ?? lead.domain} was checked before this run started.`, gaps: [] } as unknown as JobRunOutput;
}
