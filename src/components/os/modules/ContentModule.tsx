'use client';

import AppSections from './AppSections';
import ArticlesPanel from './content/ArticlesPanel';
import ReleaseUpdatesPanel from './content/ReleaseUpdatesPanel';
import GameIntegratorPanel from './content/GameIntegratorPanel';

/** Content: articles written in a company's Voice, the update posts Nucleas prepares, and the game integrator. Content jobs are in Work. */
export default function ContentModule({ initialTab, initialCompanyId, initialArticleId, embedded = false }: { initialTab?: string; initialCompanyId?: string; initialArticleId?: string; embedded?: boolean }) {
    return <AppSections title="Content" initialSection={initialTab} embedded={embedded} sections={[
        { id: 'articles', label: 'Articles', icon: 'library', render: () => <ArticlesPanel key={`${initialCompanyId}:${initialArticleId}`} initialCompanyId={initialCompanyId} initialArticleId={initialArticleId} /> },
        { id: 'updates', label: 'Update posts', icon: 'recent', render: () => <ReleaseUpdatesPanel initialCompanyId={initialCompanyId} /> },
        { id: 'games', label: 'Game integrator', icon: 'work', render: () => <GameIntegratorPanel initialCompanyId={initialCompanyId} /> },
    ]} />;
}
