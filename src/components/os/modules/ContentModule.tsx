'use client';

import { useState } from 'react';
import JobsModule from './JobsModule';
import ArticlesPanel from './content/ArticlesPanel';
import ReleaseUpdatesPanel from './content/ReleaseUpdatesPanel';

type Tab = 'articles' | 'updates' | 'jobs';

const TABS: { id: Tab; label: string }[] = [
    { id: 'articles', label: 'Articles' },
    { id: 'updates', label: 'Update posts' },
    { id: 'jobs', label: 'Content responsibilities' },
];

/** Content: articles written in a company's Voice and the content jobs Nucleas runs. Mailbox watches live in Marketing → Inboxes. */
export default function ContentModule({ initialTab, initialCompanyId, initialArticleId, embedded = false }: { initialTab?: string; initialCompanyId?: string; initialArticleId?: string; embedded?: boolean }) {
    const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === initialTab) ? (initialTab as Tab) : 'articles');
    return (
        <div className={`touch-comfort flex ${embedded ? "" : "h-full min-h-0"} flex-col text-text-primary`}>
            <div className="flex gap-1 overflow-x-auto border-b border-border px-3 py-2" role="tablist" aria-label="Content">
                {TABS.map((t) => (
                    <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'ui-button-primary' : 'ui-button'} onClick={() => setTab(t.id)}>{t.label}</button>
                ))}
            </div>
            <div className={embedded ? "min-w-0" : "min-h-0 flex-1 overflow-y-auto"}>{tab === 'articles' ? <ArticlesPanel key={`${initialCompanyId}:${initialArticleId}`} initialCompanyId={initialCompanyId} initialArticleId={initialArticleId} /> : tab === 'updates' ? <ReleaseUpdatesPanel initialCompanyId={initialCompanyId} /> : <JobsModule embedded={embedded} categories={['content']} title="Content" initialCompanyId={initialCompanyId} />}</div>
        </div>
    );
}
