/** A submission packet uses saved evidence only; preparing or copying it never posts anything. */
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

export function linkSubmissionPacket(companyName: string, opportunity: LinkSubmissionSource) {
    const values = opportunity.values;
    const sources = [...new Set(opportunity.sources.map(submissionPage).filter((url): url is string => Boolean(url)))];
    const claimedPage = submissionPage(values.submission_url);
    const originalPage = submissionPage(opportunity.opportunityUrl);
    // A model-proposed form URL must be cited, not a plausible /submit path it invented.
    const page = claimedPage && (sources.includes(claimedPage) || claimedPage === originalPage) ? claimedPage : originalPage;
    const capturedFields = formFields(values.submission_fields);
    const copy = text(values.submission_copy);
    const fields = capturedFields.length ? capturedFields : [
        { label: 'Company / website name', value: companyName },
        { label: 'Website link', value: opportunity.targetUrl ?? text(values.target_url) },
        { label: 'Link text', value: text(values.anchor_text) },
    ];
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
    const packet = {
        page, copy, fields, requirements, steps, assets, price,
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
