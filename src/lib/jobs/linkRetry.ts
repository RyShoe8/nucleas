import { INVALID_RELEVANCE_SCORE } from './linkRelevance';

/** A record with no opportunity page and no source has nothing to reopen, so it cannot be repaired, only replaced. */
const NO_PAGE = /^opportunity is missing\.$|no opportunity page address/i;
const NO_SOURCE = /no source link for this record/i;
const REVIEW_INTERRUPTED = /eligibility review did not complete|eligibility is unverified/i;
// A completed review that found no usable placement path is not a JSON/quotation repair.
const NO_PLACEMENT_PATH = /(?:shows?|offers?|provides?|has) no (?:free |public |self-service )*(?:submission (?:form|path)|form or instructions)|no (?:free |public |self-service )*submission (?:path|form).*(?:found|verified|established)|outreach.only|requires? (?:manual |email )?outreach|does not (?:establish|show|offer|provide|document) (?:a |any )?(?:free |public |self-service )*(?:way|path|form|mechanism|option) (?:to|for)|only (?:visible )?form(?: control)? is (?:a |the |for )?(?:site )?search|\bnot a directory\b/i;
/** Problems that settle a candidate for good: no repair of the same page can fix them. */
const RULED_OUT = /Independent page check failed|allows free listings only|is excluded for this company|repeats an? \w+ placement|does not exist|permanently excluded/i;
const UNVERIFIED = /eligibility is unverified/i;

/** Confirmed exclusions are useful research, not failed execution or successful placements. */
export function isLinkResearchProgress(input: { excluded: number; completedSearch?: boolean; unresolvedCandidates: number; executionBlock: string | null; issues: { field?: string; problem: string }[] }) {
  return (input.excluded > 0 || input.completedSearch === true) && input.unresolvedCandidates === 0 && !input.executionBlock
    && !input.issues.some(issue => ['execution', 'format'].includes(issue.field ?? '') || /Eligibility review did not complete/i.test(issue.problem));
}

/**
 * Why a candidate is ruled out for the rest of the run, or null while it can still be repaired.
 * A reviewer that finds no placement path, or still cannot confirm one after a repair, has answered;
 * asking the same model to repair the same page again only spends calls.
 */
export function ruledOutReason(problems: string[], unverifiedBefore: boolean): string | null {
  return problems.find(problem => RULED_OUT.test(problem))
    ?? problems.find(problem => UNVERIFIED.test(problem) && (unverifiedBefore || NO_PLACEMENT_PATH.test(problem)))
    ?? null;
}

/** Tells the next attempt which candidates this run already ruled out, so it searches elsewhere. */
export function ruledOutBrief(ruledOut: { url: string; reason: string }[]): string {
  if (!ruledOut.length) return '';
  return `\nRuled out in this run and added to this company's do-not-use list. Never return these sites or other pages on them; check the next directory-queue lead or search for another standard listing platform first:\n${ruledOut.map(({ url, reason }) => `- ${url}: ${reason.slice(0, 240)}`).join('\n')}`;
}

/** Missing record fields and evidence formatting failures do not establish that a placement is unsuitable. */
export function evidenceOnlyLinkFailure(issues: { problem: string }[]): boolean {
  if (issues.some(({ problem }) => /eligibility is unverified|independent page check/i.test(problem) && NO_PLACEMENT_PATH.test(problem))) return false;
  if (issues.some(({ problem }) => NO_PAGE.test(problem)) && issues.some(({ problem }) => NO_SOURCE.test(problem))) return false;
  const missingScore = issues.some(({ problem }) => /relevance score is (?:missing|not a valid number)/i.test(problem));
  return issues.length > 0 && issues.every(({ problem }) => problem === INVALID_RELEVANCE_SCORE || REVIEW_INTERRUPTED.test(problem) || /target page must belong|target page ownership cannot be checked|relevance evidence quotes nothing|none of the passages quoted as evidence appear|exact quotation.*copied from that page| is missing\.$| is not a valid (?:number|url|list|date)\.$|no source link for this record|no opportunity page address|relevance evidence must specifically prove|chosen strategy needs specific sourced evidence/i.test(problem)
    || (missingScore && /relevance must score at least 75/i.test(problem)));
}

/**
 * The issues name fields by their labels ("Why now"), so the brief also names the exact keys.
 * Without them models invent keys from the labels (why_now, link_text) and the same fields fail again.
 */
export function linkRetryBrief(issues: { problem: string; field?: string }[], fields: (string | { key: string; type: string; required: boolean })[] = []): string {
  const action = evidenceOnlyLinkFailure(issues)
    ? 'The problem is incomplete fields or unsupported evidence, not proven ineligibility. Repair the SAME candidate using the exact required field keys. Reopen the SAME candidate page and its submission instructions. Follow actual site links to submission, eligibility, pricing and listing documentation; do not stop at a homepage or signup button. Cite the exact pages you read in sources, submission_url and listing_cost_source as appropriate. Do not guess URLs or treat registration alone as proof of a public website link. Fill missing fields only from the supplied context or live evidence; keep unknowns explicit. Correct the relevance evidence using an exact passage you actually read; preserve the opportunity if it qualifies. Do not invent quotations. Replace it only if the live page does not support eligibility.'
    : 'Replace each failed recommendation with a different eligible opportunity whose page you opened and read in this run.';
  const lines = issues.map(issue => `- ${issue.problem}${issue.field && /^[a-z][a-z0-9_]*$/.test(issue.field) && issue.field !== 'format' && issue.field !== 'execution' ? ` (key: ${issue.field})` : ''}`);
  const keys = fields.length
    ? `\nUse exactly these keys in each record's "values": ${fields.map(field => typeof field === 'string' ? field : field.key).join(', ')}. Put the exact opportunity page address in "opportunity_url" and also list it in the record's "sources".${fields.some(field => typeof field !== 'string') ? `\nField types: ${fields.filter(field => typeof field !== 'string').map(field => `${field.key}: ${field.type}${field.required ? ' (required)' : ' (optional)'}`).join('; ')}. List fields must be JSON arrays, not strings or objects; use [] when no items are established. Preserve sourced submission fields, pricing evidence and assets; never drop them merely because they are optional.` : ''}`
    : '';
  return `These recommendations failed validation:\n${lines.join('\n')}\n${action} It must load, be an independent third-party site, show a free self-service way to add a link, and accept this company and its audience. Include at least one exact quotation (25+ characters, in double quotes) from that page in the relevance evidence. Do not guess addresses.${keys} Return only the required JSON.`;
}

/** For a repair tied to the same URL, carry intact fields forward and revalidate the combined record. */
export function mergeLinkRepair(
  original: {values: Record<string, unknown>; sources: string[]},
  revised: {values: Record<string, unknown>; sources: string[]},
  fields: readonly string[],
) {
  const identity = (value: unknown) => {
    try { const url = new URL(String(value)); url.hash = ''; return url.href.replace(/\/$/, ''); }
    catch { return null; }
  };
  const url = identity(original.values.opportunity_url);
  if (!url || url !== identity(revised.values.opportunity_url)) return revised;
  const values = { ...original.values };
  for (const [key, value] of Object.entries(revised.values)) {
    if (fields.includes(key) || values[key] == null) values[key] = value;
  }
  return { values, sources: [...new Set([...revised.sources, ...original.sources])].slice(0, 20) };
}

/** Says in full why the last eligibility review gave no answer, so nobody has to look it up in the model list. */
export function reviewStoppedReason(steps: readonly { stage: string; error?: string | null }[]): string {
  const cause = [...steps].reverse().find(step => step.stage === 'review' && step.error)?.error?.trim();
  return `Nucleas found a site but could not finish checking whether it accepts this kind of listing, so nothing was recommended or submitted. The site is saved so a later run can check it again.${cause ? ` The check stopped because: ${cause}` : ' No model was available to do the check.'}`;
}
