'use client';
import { useState } from 'react';
import { linkSubmissionPacket, type LinkSubmissionSource } from '@/lib/jobs/linkSubmission';

/** The five values almost every directory asks for, ready to copy while you finish a form in your own browser. */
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

/** The few values almost every directory asks for, each one click to copy. The full entry lives under Details. */
export function QuickFields({ companyName, opportunity, submissionEmail }: { companyName: string; opportunity: LinkSubmissionSource; submissionEmail?: string }) {
    const [copied, setCopied] = useState('');
    const { fields } = needsYouFields(companyName, opportunity, submissionEmail);
    const copy = async (label: string, value: string) => {
        try { await navigator.clipboard.writeText(value); setCopied(label); setTimeout(() => setCopied(current => current === label ? '' : current), 1500); }
        catch { setCopied('Clipboard unavailable: select the text instead.'); }
    };
    return <div className="space-y-1">
        <dl className="grid grid-cols-[5.5rem_1fr_auto] items-start gap-x-3 gap-y-1.5 text-sm">{fields.map(field => <div key={field.label} className="contents">
            <dt className="pt-1 text-xs text-text-secondary">{field.label}</dt>
            <dd className={`min-w-0 select-text break-words pt-0.5 ${field.label === 'Description' ? 'line-clamp-2' : ''}`}>{field.value || <span className="text-amber-300">Needs your input</span>}</dd>
            <dd><button type="button" className="editor-copy-button" disabled={!field.value} aria-label={`Copy ${field.label}`} onClick={() => void copy(field.label, field.value)}>{copied === field.label ? 'Copied' : 'Copy'}</button></dd>
        </div>)}</dl>
        {copied && !fields.some(field => field.label === copied) && <p role="status" className="text-xs text-amber-300">{copied}</p>}
    </div>;
}
