'use client';
import { useState } from 'react';
import { linkSubmissionPacket, manualSubmissionPage, type LinkSubmissionSource } from '@/lib/jobs/linkSubmission';

/** The five values almost every directory asks for, ready to copy while you finish a CAPTCHA'd form in your own browser. */
export function needsYouFields(companyName: string, opportunity: LinkSubmissionSource, submissionEmail?: string) {
    const packet = linkSubmissionPacket(companyName, opportunity, submissionEmail);
    const find = (pattern: RegExp) => packet.fields.find(field => pattern.test(field.label) && field.value)?.value ?? '';
    const values = opportunity.values;
    const category = find(/categor/i) || (typeof values.category === 'string' ? values.category : '') || (typeof values.suggested_category === 'string' ? values.suggested_category : '');
    return {
        packet,
        fields: [
            { label: 'Name', value: find(/^(?:company|business|product|site|website|listing)\b[^:]*\bname$/i) || companyName },
            { label: 'URL', value: opportunity.targetUrl ?? find(/website|url|link/i) },
            { label: 'Description', value: packet.description },
            { label: 'Category', value: category },
            { label: 'Email', value: submissionEmail ?? find(/e-?mail/i) },
        ],
    };
}

export default function NeedsYouCard({ companyName, opportunity, submissionEmail, observedUrl, reason }: {
    companyName: string; opportunity: LinkSubmissionSource; submissionEmail?: string; observedUrl?: string; reason?: string;
}) {
    const [copied, setCopied] = useState('');
    const { packet, fields } = needsYouFields(companyName, opportunity, submissionEmail);
    const destination = manualSubmissionPage(packet.page, observedUrl);
    const copy = async (label: string, value: string) => {
        try { await navigator.clipboard.writeText(value); setCopied(label); setTimeout(() => setCopied(current => current === label ? '' : current), 1500); }
        catch { setCopied('Clipboard unavailable: select the text instead.'); }
    };
    return <section className="space-y-3 rounded-lg border border-sky-400/40 bg-sky-400/5 p-3 text-sm" aria-label="Needs you">
        <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto min-w-0"><h4 className="font-semibold">Needs you: finish this one in your browser</h4><p className="text-xs text-text-secondary">{reason ?? 'The directory asked for a human check. The bot moved on to other directories.'}</p></div>
            {destination && <a className="ui-button-primary" href={destination} target="_blank" rel="noopener noreferrer">Open directory ↗</a>}
        </div>
        <dl className="grid gap-2 sm:grid-cols-[7rem_1fr_auto]">{fields.map(field => <div key={field.label} className="contents">
            <dt className="text-xs font-medium text-text-secondary sm:pt-1">{field.label}</dt>
            <dd className={`min-w-0 select-text break-words ${field.label === 'Description' ? 'line-clamp-4 whitespace-pre-wrap' : ''}`}>{field.value || <span className="text-amber-300">Needs your input</span>}</dd>
            <dd><button type="button" className="editor-copy-button" disabled={!field.value} aria-label={`Copy ${field.label}`} onClick={() => void copy(field.label, field.value)}>{copied === field.label ? 'Copied' : 'Copy'}</button></dd>
        </div>)}</dl>
        {copied && !fields.some(field => field.label === copied) && <p role="status" className="text-xs text-amber-300">{copied}</p>}
        <p className="text-xs text-text-secondary">Solve the check and submit on the site, then choose Mark as submitted above. The bot skips this directory for 30 days.</p>
    </section>;
}
