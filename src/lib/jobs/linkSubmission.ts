/** A submission packet uses saved evidence only; preparing or copying it never posts anything. */
import { submissionContactFields } from '@/lib/submissions/contact';
import { isFieldInstruction } from '@/lib/submissions/fieldValues';
export interface LinkSubmissionSource {
    opportunityUrl: string;
    targetUrl: string | null;
    values: Record<string, unknown>;
    sources: string[];
}

export function submissionPage(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch { return null; }
}

/** A recorded GET destination can be useful, but it is never a transfer of the worker's browser session. */
export function manualSubmissionPage(original: string | null, observed?: string): string | null {
    const page = submissionPage(observed);
    return original && page && new URL(page).origin === new URL(original).origin ? page : original;
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

function lines(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(text).filter(Boolean);
    return text(value).split('\n').map(row => row.trim()).filter(Boolean);
}

function formFields(value: unknown): { label: string; value: string }[] {
    const entries = Array.isArray(value) ? value : value && typeof value === 'object'
        ? Object.entries(value).map(([label, content]) => ({ label, value: content })) : lines(value);
    return entries.flatMap(entry => {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            const field = entry as Record<string, unknown>;
            const label = text(field.label ?? field.name);
            return label ? [{ label, value: text(field.value) }] : [];
        }
        const line = text(entry);
        const colon = line.indexOf(':');
        return line ? [{ label: colon > 0 ? line.slice(0, colon).trim() : line, value: colon > 0 ? line.slice(colon + 1).trim() : '' }] : [];
    }).slice(0, 40);
}

/** Older research saved a labeled entry as one paragraph. Split only explicit labels, never invent facts. */
export function labeledSubmissionFields(copy: string): { label: string; value: string }[] {
    const labels = /(?:^|\s)(Product name|Company name|Business name|Website|Tagline|Short description|Description|Suggested primary category|Primary category|Category|Comparable product|Contact email)\s*:\s*/gi;
    const matches = [...copy.matchAll(labels)];
    // Unlabeled prose stays intact; a stray "Description:" in a sentence is not a form.
    if (matches.length < 2 || copy.slice(0, matches[0].index).trim()) return [];
    return matches.map((match, i) => ({ label: match[1], value: copy.slice(match.index! + match[0].length, matches[i + 1]?.index ?? copy.length).trim() }));
}

export function linkSubmissionPacket(companyName: string, opportunity: LinkSubmissionSource, submissionEmail?:string) {
    const values = opportunity.values;
    const sources = [...new Set(opportunity.sources.map(submissionPage).filter((url): url is string => Boolean(url)))];
    const claimedPage = submissionPage(values.submission_url);
    const originalPage = submissionPage(opportunity.opportunityUrl);
    // A model-proposed form URL must be cited, not a plausible /submit path it invented.
    const page = claimedPage && (sources.includes(claimedPage) || claimedPage === originalPage) ? claimedPage : originalPage;
    const capturedFields = formFields(values.submission_fields).filter(field => !isFieldInstruction(field.value));
    const rawCopy = text(values.submission_copy);
    const rawLabeledFields = labeledSubmissionFields(rawCopy);
    const labeledFields = rawLabeledFields.length ? submissionContactFields(rawLabeledFields, submissionEmail).filter(field => !isFieldInstruction(field.value)) : [];
    const copy = rawLabeledFields.length ? labeledFields.map(field => `${field.label}:\n${field.value}`).join('\n\n') : rawCopy;
    const extraLabeled = labeledFields.filter(field => !capturedFields.some(saved => saved.label.toLowerCase() === field.label.toLowerCase()));
    const fields = submissionContactFields(capturedFields.length ? [...capturedFields, ...extraLabeled] : labeledFields.length ? labeledFields : [
        { label: 'Company / website name', value: companyName },
        { label: 'Website link', value: opportunity.targetUrl ?? text(values.target_url) },
        { label: 'Link text', value: text(values.anchor_text) },
    ],submissionEmail);
    const missing = lines(values.submission_missing);
    for (const field of fields) if (!field.value) missing.push(`${field.label}: needs your input.`);
    if (!copy) missing.push('Submission text was not saved in this result.');
    if (!page) missing.push('A public HTTPS submission page was not saved.');
    if (values.submission_url && claimedPage !== page) missing.push('The proposed form URL was not supported by the saved citations. Use the researched opportunity page.');
    if (!capturedFields.length) missing.push('Destination-specific fields were not captured in this result. The company details below are a starting point; check the requirements on the submission page.');
    const requirements = text(values.requirements);
    const price = [text(values.listing_cost), text(values.listing_price)].filter(Boolean).join(' · ');
    if (!requirements) missing.push('The destination’s account, moderation and submission requirements were not saved.');
    const steps = lines(values.submission_steps);
    const assets = lines(values.submission_assets);
    const description = [...fields, ...labeledFields].find(field => /^(?:description|listing description|company description|business description)$/i.test(field.label))?.value ?? copy;
    const entryText = fields.map(field => `${field.label}:\n${field.value || '[Needs your input]'}`).join('\n\n')
        + (copy && !labeledFields.length && !fields.some(field => field.value === rawCopy) ? `\n\nDescription:\n${copy}` : '');
    const packet = {
        page, copy, description, entryText, fields, requirements, steps, assets, price,
        separateCopy: !!copy && !labeledFields.length && !fields.some(field => field.value === rawCopy),
        nextAction: text(values.next_action),
        missing: [...new Set(missing)], sources,
    };
    const sections = [
        `${companyName} · Link submission`,
        page ? `Submission page\n${page}` : '',
        price ? `Listing cost\n${price}` : '',
        `Form fields\n${fields.map(field => `${field.label}: ${field.value || '[Needs your input]'}`).join('\n')}`,
        copy ? `Submission text\n${copy}` : '',
        requirements ? `Requirements\n${requirements}` : '',
        steps.length ? `Steps\n${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}` : '',
        assets.length ? `Assets\n${assets.join('\n')}` : '',
        packet.nextAction ? `Next action\n${packet.nextAction}` : '',
        packet.missing.length ? `Still needed\n${packet.missing.join('\n')}` : '',
        sources.length ? `Sources\n${sources.join('\n')}` : '',
    ];
    return { ...packet, plainText: sections.filter(Boolean).join('\n\n') };
}
