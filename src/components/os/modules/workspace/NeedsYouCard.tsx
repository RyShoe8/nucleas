'use client';
import { useState, type ReactNode } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import type { AttentionItem } from '@/lib/attention/types';
import { Avatar } from '../teams/TeamParts';
import AttentionAnswer from './AttentionAnswer';
import SnoozeAttention from './SnoozeAttention';
import { timeAgo } from '@/lib/utils/format';

/**
 * The one card for something that needs a person, used by the Needs you list, team spaces, desks and Marketing, on the
 * website and in the desktop app. Who is asking, what they need, and one button.
 */
export function NeedsYouCard({ title, who, company, since, detail, role, openLabel = 'Open', quiet = false, onOpen, answer, actions }: {
    title: string; who?: string; company?: string; since?: string; detail?: string; role?: string;
    openLabel?: string; /** The answer controls hold the main button, so Open steps back. */ quiet?: boolean;
    onOpen: () => void; answer?: ReactNode; actions?: ReactNode;
}) {
    return <article className="review-request">
        <Avatar name={who || company || 'Nucleas'} role={role} />
        <div className="min-w-0 flex-1 basis-56 space-y-1">
            <p className="text-xs text-text-secondary">{[who, company, timeAgo(since)].filter(Boolean).join(' · ')}</p>
            <h3 className="break-words text-base font-semibold">{title}</h3>
            {detail && <p className="whitespace-pre-line break-words text-sm">{detail}</p>}
        </div>
        {answer}
        <div className="review-actions">
            <button type="button" className={quiet ? 'ui-button' : 'ui-button-primary'} onClick={onOpen}>{openLabel}</button>
            {actions}
        </div>
    </article>;
}

/** A waiting request: answered on the card when it can be, otherwise one tap opens where it is answered. */
export default function AttentionCard({ item, role, onOpen, onDone }: { item: AttentionItem; role?: string; onOpen?: (item: AttentionItem) => void; onDone?: (id: string, message?: string) => void }) {
    const wm = useWindowManager();
    const [answered, setAnswered] = useState('');
    if (answered) return <p className="review-request text-sm" role="status">{answered}</p>;
    return <NeedsYouCard title={item.title} who={item.employeeName} company={item.companyName} since={item.since} detail={item.detail} role={role ?? item.payload.role}
        quiet={Boolean(item.answer)} onOpen={() => onOpen ? onOpen(item) : wm.open(item.moduleId, { payload: item.payload })}
        answer={<AttentionAnswer item={item} onAnswered={message => onDone ? onDone(item.id, message) : setAnswered(message)} />}
        actions={<SnoozeAttention itemId={item.id} onSnoozed={() => onDone?.(item.id)} />} />;
}
