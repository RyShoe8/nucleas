'use client';
import { useState } from 'react';
import { linkSubmissionPacket, manualSubmissionPage, type LinkSubmissionSource } from '@/lib/jobs/linkSubmission';

/** The full prepared entry, shown under a candidate's Details. Copying does not submit anything. */
export default function LinkSubmission({ companyName, opportunity, submissionEmail, observedUrl }: {
    companyName: string; opportunity: LinkSubmissionSource; submissionEmail?: string; observedUrl?: string;
}) {
    const [message, setMessage] = useState('');
    const packet = linkSubmissionPacket(companyName, opportunity, submissionEmail);
    const destination = manualSubmissionPage(packet.page, observedUrl);
    const copy = async (label: string, value: string) => {
        try { await navigator.clipboard.writeText(value); setMessage(label === 'Entry' ? 'Whole entry copied.' : `${label} copied.`); }
        catch { setMessage('Select and copy the text below; clipboard access is unavailable.'); }
    };
    const fields = [...packet.fields, ...(packet.separateCopy ? [{ label: 'Description', value: packet.copy }] : [])];
    return <section className="submission-packet space-y-4" aria-label="Prepared entry">
        <div className="flex flex-wrap items-center gap-2">
            <h4 className="mr-auto font-semibold">Full submission entry</h4>
            <button type="button" className="ui-button" onClick={() => void copy('Entry', packet.entryText)}>Copy all</button>
            {destination && <a className="ui-button" href={destination} target="_blank" rel="noopener noreferrer">Open site ↗</a>}
        </div>
        {message && <p role="status" className="text-xs text-text-secondary">{message}</p>}
        <div className="submission-fields">{fields.map((field, index) => <div key={index} className="submission-field">
            <div className="mb-2 flex items-center gap-3"><h5 className="min-w-0 flex-1 text-xs font-medium text-text-secondary">{field.label}</h5><button type="button" className="editor-copy-button" disabled={!field.value} aria-label={`Copy ${field.label}`} onClick={() => void copy(field.label, field.value)}>Copy</button></div>
            <p className="whitespace-pre-wrap break-words select-text text-sm leading-relaxed">{field.value || 'Needs your input'}</p>
        </div>)}</div>
        {(packet.missing.length > 0 || packet.requirements || packet.steps.length > 0 || packet.assets.length > 0) && <div className="space-y-3">
            <h4 className="font-semibold">Requirements</h4>
            {packet.missing.length > 0 && <><p className="text-xs text-text-secondary">Still needed</p><ul className="list-disc space-y-1 pl-5 text-amber-300">{packet.missing.map((item, i) => <li key={i}>{item}</li>)}</ul></>}
            {packet.requirements && <p className="whitespace-pre-wrap leading-relaxed">{packet.requirements}</p>}
            {packet.steps.length > 0 && <ol className="list-decimal space-y-2 pl-5">{packet.steps.map((step, i) => <li key={i}>{step}</li>)}</ol>}
            {packet.assets.length > 0 && <ul className="list-disc pl-5">{packet.assets.map((asset, i) => <li key={i} className="break-words">{asset}</li>)}</ul>}
        </div>}
    </section>;
}
