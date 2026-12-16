'use client';
import { useState } from 'react';
import { linkSubmissionPacket, manualSubmissionPage, type LinkSubmissionSource } from '@/lib/jobs/linkSubmission';

/** The prepared entry stays in the opportunity card; no second modal or approval flow. */
export function LocalFormButton({opportunityId, disabled, onActive, canExecute,auto}: {auto:boolean;canExecute:boolean; opportunityId:string; disabled:boolean; onActive:(active:boolean)=>void}) {
    const [message, setMessage] = useState('');
    const [opening,setOpening]=useState(false),[browserUrl,setBrowserUrl]=useState('');
    const openFilled=async(execute:boolean)=>{
        if(opening || disabled)return;setOpening(true);onActive(true);setBrowserUrl('');
        // Preserve the browser's user gesture while preparing the one-time handoff.
        // Electron denies about:blank here and opens the final HTTPS URL externally.
        const tab=window.open('about:blank','_blank');
        if(tab){tab.opener=null;tab.document.body.textContent='Preparing your Nucleas form…';}
        try{
            const response=await fetch('/api/os/browser-fill',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({opportunityId,execute,auto:execute&&auto})});
            const data=await response.json();if(!response.ok)throw Error(data.error||'Could not prepare the browser entry.');
            setBrowserUrl(data.url);if(tab&&!tab.closed)tab.location.replace(data.url);else window.open(data.url,'_blank','noopener,noreferrer');
            setMessage(execute&&auto?'Checking your browser first. Follow progress here or in the new tab.':execute?'Follow the submission in your browser. Nucleas records confirmed receipts automatically.':'Opening your browser. The Nucleas extension fills matching fields; review and submit on the website.');
        }catch(error){onActive(false);tab?.close();setMessage(error instanceof Error?error.message:'Could not open the form.');}finally{setOpening(false);}
    };
    return <div className="space-y-1">
        {canExecute && <button type="button" className="ui-button-primary mr-2" disabled={opening || disabled} onClick={()=>void openFilled(true)}>{auto?'Submit':'Submit in my browser ↗'}</button>}
        <button type="button" className={canExecute?'ui-button':'ui-button-primary'} disabled={opening || disabled} onClick={()=>void openFilled(false)}>{opening?'Preparing…':'Fill in my browser ↗'}</button>
        {browserUrl && disabled && <a className="block text-sm underline" href={browserUrl} target="_blank" rel="noopener noreferrer">Browser did not open? Open prepared form</a>}
        {message && <p role="status" className="text-xs text-text-secondary">{message}</p>}
    </div>;
}

export default function LinkSubmission({ companyName, opportunity, canSubmit, submissionEmail, observedUrl }: {
    companyName: string; opportunity: LinkSubmissionSource; canSubmit: boolean; submissionEmail?: string; observedUrl?: string; opportunityId: string;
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
            <div className="mr-auto"><h4 className="font-semibold">Your submission entry</h4><p className="text-xs text-text-secondary mt-1">Copy the whole entry or one field at a time.</p></div>
            <button type="button" className="ui-button" onClick={() => void copy('Entry', packet.entryText)}>Copy entry</button>

            {destination && <a className="ui-button" href={destination} target="_blank" rel="noopener noreferrer">{canSubmit ? 'Open without filling ↗' : 'View listing site ↗'}</a>}
        </div>
        {destination && <p className="text-xs text-text-secondary">{canSubmit ? 'Fill in my browser uses the Nucleas browser extension and your existing browser login. Review and submit on the website.' : 'Opens in your own browser.'} {observedUrl ? 'The remote worker’s session is separate from your browser session.' : ''}</p>}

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
