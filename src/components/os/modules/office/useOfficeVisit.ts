'use client';
import { useEffect } from 'react';

/** Opening a company walks your office character to that company's studio. */
export function walkToCompany(companyId: string, send: typeof fetch = fetch) {
    return send('/api/os/office', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'walk', target: `company:${companyId}` }), signal: AbortSignal.timeout(20000) })
        .then(response => { if (response.ok) window.dispatchEvent(new Event('nucleas:office-presence')); return response.ok; })
        // The office is ambient: an unlinked login or an open review must never block the company window.
        .catch(() => false);
}

export function useOfficeVisit(companyId: string | undefined) {
    useEffect(() => { if (companyId && /^[a-f0-9]{24}$/i.test(companyId)) void walkToCompany(companyId); }, [companyId]);
}

/** Seats a meeting's participants (and you) in the conference room while it runs. Never blocks the meeting itself. */
export function officeMeeting(action: 'start' | 'end', meeting: { id: string; companyId: string; title: string; participants: { id: string; role: string }[] }, send: typeof fetch = fetch) {
    return send('/api/os/office', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: action === 'end',
        body: JSON.stringify({ kind: 'meeting', action, ...meeting, title: meeting.title.slice(0, 160) }), signal: AbortSignal.timeout(20000) })
        .then(response => { if (response.ok) window.dispatchEvent(new Event('nucleas:office-presence')); return response.ok; })
        .catch(() => false);
}
