import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { JobView } from '../JobPrimitives';
import PublishingJobBody from './PublishingJobBody';

vi.mock('@/hooks/os/useWindowManager', () => ({ useWindowManager: () => ({ open: vi.fn() }) }));

function render(canManage: boolean, failed = false, sample = false, launch = false) {
    const job = {
        id: 'job', status: 'proposed', canManage, request: 'Post new games',
        runs: sample ? [{ id: 'sample', dryRun: true, status: 'needs_review', output: { summary: 'Preview', gaps: [], records: [{ values: { platform: 'Bluesky', post_copy: 'A new game.', target_url: launch ? 'https://playbound.club/games/poolsim' : 'https://example.com/games/test' } }] } }] : failed ? [{ id: 'run', dryRun: true, status: 'failed', error: 'Provider unavailable' }] : [],
        publishing: {
            source: { type: 'site', publishedGames: launch, feedUrl: 'https://example.com/sitemap.xml', pathPrefix: '/games/', noun: 'game' },
            channels: [{ platform: 'bluesky', mode: 'manual' }], ready: [], recent: [], examples: {},
        },
    } as unknown as JobView;
    return renderToStaticMarkup(createElement(PublishingJobBody, { job, onChange: () => {} }));
}

describe('publishing approval controls', () => {
    it('lets a manager start the first dry run and makes manual mode explicit', () => {
        const html = render(true);
        expect(html).toContain('Approve and run a dry run');
        expect(html).toContain('manual review card');
        expect(html).toContain('Reject');
    });
    it('shows retry and the failure after a failed sample', () => {
        const html = render(true, true);
        expect(html).toContain('Retry dry run');
        expect(html).toContain('Provider unavailable');
    });
    it('shows the separate game URL and copy action on sample previews', () => {
        const html = render(true, false, true);
        expect(html).toContain('href="https://example.com/games/test"');
        expect(html).toContain('Copy post with link');
    });
    it('loads game artwork for a saved launch preview with no recorded image', () => {
        expect(render(true, false, true, true)).toContain('src="/api/os/publishing/game-art/poolsim"');
    });
    it('does not offer approval to a viewer', () => {
        expect(render(false)).not.toContain('Approve and run a dry run');
        expect(render(false)).toContain('must approve');
    });
});
