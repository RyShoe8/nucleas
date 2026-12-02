'use client';
/* eslint-disable @next/next/no-img-element -- post media lives on the platforms' CDNs; next/image would proxy and re-host it */

import type { Embed } from './types';

/**
 * A post's text and everything attached to it, as it was published: images, video, a link card, a quoted post.
 * Images load straight from Bluesky's CDN without a referrer; videos are streams, so they open on Bluesky.
 */
export default function PostBody({ text, embed, url, compact = false }: { text: string; embed: Embed | null; url?: string; compact?: boolean }) {
    return (
        <div className="space-y-2 min-w-0">
            {text ? <p className={`whitespace-pre-wrap break-words leading-relaxed text-text-primary ${compact ? 'text-[15px]' : 'text-base'}`}>{text}</p> : null}
            {embed?.images?.length ? (
                <div className={`grid gap-1 ${embed.images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {embed.images.map((img, i) => (
                        <a key={i} href={img.full || img.thumb} target="_blank" rel="noopener noreferrer">
                            <img src={img.thumb || img.full} alt={img.alt || 'Image in the post'} referrerPolicy="no-referrer" loading="lazy" className={`w-full rounded border border-border object-cover ${compact ? 'max-h-40' : 'max-h-80'}`} />
                        </a>
                    ))}
                </div>
            ) : null}
            {embed?.video ? (
                <a href={url || embed.video.playlist} target="_blank" rel="noopener noreferrer" className="relative block" title="Play on Bluesky">
                    {embed.video.thumbnail ? (
                        <img src={embed.video.thumbnail} alt={embed.video.alt || 'Video in the post'} referrerPolicy="no-referrer" loading="lazy" className={`w-full rounded border border-border object-cover ${compact ? 'max-h-40' : 'max-h-80'}`} />
                    ) : (
                        <div className="h-24 rounded border border-border bg-background-card" />
                    )}
                    <span className="absolute inset-0 flex items-center justify-center">
                        <span className="rounded-full bg-black/60 text-white text-xs px-3 py-1">▶ Play on Bluesky</span>
                    </span>
                </a>
            ) : null}
            {embed?.external ? (
                <a href={embed.external.uri} target="_blank" rel="noopener noreferrer" className="flex gap-2 rounded border border-border p-2 hover:bg-background-card">
                    {embed.external.thumb ? <img src={embed.external.thumb} alt="" referrerPolicy="no-referrer" loading="lazy" className="w-16 h-16 rounded object-cover shrink-0" /> : null}
                    <span className="min-w-0">
                        <span className="block text-sm font-medium truncate">{embed.external.title || embed.external.uri}</span>
                        {embed.external.description ? <span className="block text-xs text-text-secondary line-clamp-2">{embed.external.description}</span> : null}
                        <span className="block text-[11px] text-text-secondary truncate">{safeHost(embed.external.uri)}</span>
                    </span>
                </a>
            ) : null}
            {embed?.quote ? (
                <a href={embed.quote.url || undefined} target="_blank" rel="noopener noreferrer" className="block rounded border border-border p-2 hover:bg-background-card">
                    <span className="block text-xs text-text-secondary">{embed.quote.displayName || `@${embed.quote.handle}`}</span>
                    <span className="block text-sm whitespace-pre-wrap break-words line-clamp-4">{embed.quote.text}</span>
                </a>
            ) : null}
        </div>
    );
}

function safeHost(uri: string): string {
    try {
        return new URL(uri).host;
    } catch {
        return '';
    }
}
