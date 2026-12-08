'use client';
import { useState } from 'react';
import { linkSubmissionPacket, manualSubmissionPage, type LinkSubmissionSource } from '@/lib/jobs/linkSubmission';

/** The prepared entry stays in the opportunity card; no second modal or approval flow. */
export default function LinkSubmission({ companyName, opportunity, canSubmit, submissionEmail, observedUrl }: {
    companyName: string; opportunity: LinkSubmissionSource; canSubmit: boolean; submissionEmail?: string; observedUrl?: string;
}) {
    const [message, setMessage] = useState('');
    const packet = linkSubmissionPacket(companyName, opportunity, submissionEmail);
    const destination = manualSubmissionPage(packet.page, observedUrl);
    const copy = async (label: string, value: string) => {
        try { await navigator.clipboard.writeText(value); setMessage(label === 'Entry' ? 'Entry copied to your clipboard. Paste it into the website’s fields; they are not filled automatically.' : `${label} copied.`); }
        catch { setMessage('Select and copy the text below; clipboard access is unavailable.'); }
    };
    const fields = [...packet.fields, ...(packet.separateCopy ? [{ label: 'Description', value: packet.copy }] : [])];
    return <section className="submission-packet space-y-4" aria-label="Prepared entry">
        <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto"><h4 className="font-semibold">Your submission entry</h4><p className="text-xs text-text-secondary mt-1">Copy the whole entry or one field at a time.</p></div>
            <button type="button" className="ui-button" onClick={() => void copy('Entry', packet.entryText)}>Copy entry</button>
            {destination && <a className="ui-button" href={destination} target="_blank" rel="noopener noreferrer" onClick={() => { if (canSubmit) void copy('Entry', packet.entryText); }}>{canSubmit ? 'Copy & open for manual entry ↗' : 'View listing site ↗'}</a>}
        </div>
        {destination && <p className="text-xs text-text-secondary">{canSubmit ? 'For automatic filling, choose Submit above. This link opens your own browser for manual entry; it does not fill fields.' : 'Opens in your own browser.'} {observedUrl ? 'The retained session and filled fields are not transferred; the site may restart at step one.' : ''}</p>}
        {message && <p role="status" className="text-xs text-text-secondary">{message}</p>}
        <div className="submission-fields">{fields.map((field, index) => <div key={index} className="submission-field">
            <div className="mb-2 flex items-center gap-3"><h5 className="min-w-0 flex-1 text-xs font-medium text-text-secondary">{field.label}</h5><button type="button" className="editor-copy-button" disabled={!field.value} aria-label={`Copy ${field.label}`} onClick={() => void copy(field.label, field.value)}>Copy</button></div>
            <p className="whitespace-pre-wrap break-words select-text text-sm leading-relaxed">{field.value || 'Needs your input'}</p>
        </div>)}</div>
        {canSubmit && <p className="text-xs text-text-secondary">Submit on the destination site, then choose Mark as submitted above. Copying or opening the site does not submit it.</p>}
        <details className="text-sm"><summary className="cursor-pointer text-text-secondary">Requirements & missing information{packet.missing.length ? ` · ${packet.missing.length} checks` : ''}</summary><div className="mt-3 space-y-3">
            {packet.missing.length > 0 && <ul className="list-disc space-y-1 pl-5 text-amber-300">{packet.missing.map((item, i) => <li key={i}>{item}</li>)}</ul>}
            {packet.requirements && <p className="whitespace-pre-wrap leading-relaxed">{packet.requirements}</p>}
            {packet.steps.length > 0 && <ol className="list-decimal space-y-2 pl-5">{packet.steps.map((step, i) => <li key={i}>{step}</li>)}</ol>}
            {packet.assets.length > 0 && <ul className="list-disc pl-5">{packet.assets.map((asset, i) => <li key={i} className="break-words">{asset}</li>)}</ul>}
        </div></details>
    </section>;
}
