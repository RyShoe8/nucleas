'use client';

import { useState } from 'react';
import Modal from '@/components/ui/Modal';
import { linkSubmissionPacket, type LinkSubmissionSource } from '@/lib/jobs/linkSubmission';

/** All submission data stays in the opportunity. This is a view of it, not a second draft. */
export default function LinkSubmission({ companyName, opportunity, approved, canSubmit }: {
    companyName: string;
    opportunity: LinkSubmissionSource;
    approved: boolean;
    canSubmit: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [message, setMessage] = useState('');
    const packet = linkSubmissionPacket(companyName, opportunity);
    const copy = async (label: string, value: string) => {
        try { await navigator.clipboard.writeText(value); setMessage(`${label} copied.`); }
        catch { setMessage('Clipboard unavailable. Select the text below and copy it manually.'); }
    };
    return <>
        <button type="button" className="ui-button-primary" onClick={() => { setMessage(''); setOpen(true); }}>Prepare submission</button>
        {open && <Modal isOpen onClose={() => setOpen(false)} title={`Link submission · ${companyName}`} maxWidth="3xl" elevated appearance="theme">
            <div className="space-y-5 text-sm">
                <div className="space-y-2">
                    <p className="text-text-secondary">Everything saved for this opportunity, ready to copy into the destination’s form. Opening or copying this package does not submit anything.</p>
                    {!approved && <p className="text-amber-300">This opportunity still needs approval. Review it before submitting.</p>}
                    {approved && !canSubmit && <p className="text-amber-300">A submission has already been sent or is awaiting confirmation. Check its receipt before making another attempt.</p>}
                    <div className="flex flex-wrap gap-2">
                        {packet.page && (canSubmit && packet.copy
                            ? <a className="ui-button-primary" href={packet.page} target="_blank" rel="noopener noreferrer" onClick={() => void copy('Submission text', packet.copy)}>Copy text & open submission page ↗</a>
                            : <a className="ui-button" href={packet.page} target="_blank" rel="noopener noreferrer">View submission page ↗</a>)}
                        <button type="button" className="ui-button" onClick={() => void copy('Complete submission package', packet.plainText)}>Copy complete package</button>
                    </div>
                    {message && <p role="status" className="text-xs text-text-secondary">{message}</p>}
                </div>
                {packet.missing.length > 0 && <section className="rounded-xl border border-amber-400/40 bg-amber-400/5 p-3">
                    <h4 className="mb-2 font-medium">Still needed</h4>
                    <ul className="list-disc space-y-1 pl-4 text-xs">{packet.missing.map((item, index) => <li key={index}>{item}</li>)}</ul>
                </section>}
                <section className="space-y-2">
                    <h4 className="font-medium">Form fields</h4>
                    <div className="divide-y divide-border rounded-xl border border-border">
                        {packet.fields.map((field, index) => <div key={index} className="flex items-start gap-3 p-3">
                            <div className="min-w-0 flex-1"><p className="text-xs text-text-secondary">{field.label}</p><p className="mt-1 whitespace-pre-wrap break-words select-text">{field.value || 'Needs your input'}</p></div>
                            <button type="button" className="ui-button shrink-0" disabled={!field.value} aria-label={`Copy ${field.label}`} onClick={() => void copy(field.label, field.value)}>Copy</button>
                        </div>)}
                    </div>
                </section>
                {packet.copy && <section className="space-y-2">
                    <div className="flex items-center justify-between gap-2"><h4 className="font-medium">Submission text</h4><button type="button" className="ui-button" onClick={() => void copy('Submission text', packet.copy)}>Copy text</button></div>
                    <div className="whitespace-pre-wrap break-words rounded-xl border border-border p-3 select-text">{packet.copy}</div>
                </section>}
                {packet.requirements && <section><h4 className="mb-2 font-medium">Requirements</h4><p className="whitespace-pre-wrap">{packet.requirements}</p></section>}
                {packet.price && <section><h4 className="mb-2 font-medium">Price and terms</h4><p>{packet.price}</p></section>}
                {packet.steps.length > 0 && <section><h4 className="mb-2 font-medium">How to submit</h4><ol className="list-decimal space-y-2 pl-5">{packet.steps.map((step, index) => <li key={index}>{step}</li>)}</ol></section>}
                {packet.assets.length > 0 && <section><h4 className="mb-2 font-medium">Assets and attachments</h4><ul className="list-disc space-y-2 pl-5">{packet.assets.map((asset, index) => <li key={index} className="break-words">{asset}</li>)}</ul></section>}
                {packet.nextAction && <p><strong>Next action:</strong> {packet.nextAction}</p>}
                <details><summary className="cursor-pointer text-text-secondary">Research sources</summary><ul className="mt-2 space-y-1">{packet.sources.map(url => <li key={url}><a className="break-all underline" href={url} target="_blank" rel="noopener noreferrer">{url}</a></li>)}</ul></details>
                {canSubmit && <p className="text-xs text-text-secondary">After the destination confirms your submission, return to the opportunity and choose Mark submitted. Opening or copying this package does not change its status.</p>}
            </div>
        </Modal>}
    </>;
}
