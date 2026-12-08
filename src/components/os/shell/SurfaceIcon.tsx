import type { SVGProps } from 'react';

/** Small, consistent line icons. No image requests or animation loop. */
const paths = {
    'three-d': 'm12 2 9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5M12 12v10M7 5l9 5',
    overview: 'M3 10 12 3l9 7M5 9v12h14V9M9 21v-7h6v7',
    analytics: 'M4 3v18h17M8 16v-5m5 5V7m5 9V4',
    work: 'M8 6V4h8v2M3 7h18v14H3ZM3 12c6 3 12 3 18 0M10 13h4',
    people: 'M16 21v-3a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v3M16 4a4 4 0 0 1 0 8M21 21v-3a4 4 0 0 0-3-3M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    library: 'M4 3h5v18H4ZM11 3h4v18h-4M17 4l4 16',
    settings: 'M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-7 0v6',
    evidence: 'M14 3H5v18h14V8ZM14 3v5h5M8 12h8M8 16h5',
    result: 'm5 12 4 4L19 6',
    chevron: 'm9 5 7 7-7 7',
    down: 'm6 9 6 6 6-6',
    search: 'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
    screenshot: 'M8 4 6 7H3v14h18V7h-3l-2-3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    recording: 'M3 5h13v14H3ZM16 10l5-3v10l-5-3',
    recent: 'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2',
    video: 'M3 3h18v18H3ZM7 3v18M17 3v18M3 8h4m-4 8h4M17 8h4m-4 8h4m-10-8 4 3-4 3Z',
    motion: 'm12 3 9 9-9 9-9-9ZM2 3h5M2 7h2',
    audio: 'M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4',
    animation: 'M3 4h13v13H3ZM8 21h13V8M8 8l5 3-5 3Z',
    plus: 'M12 5v14M5 12h14',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
} as const;
export type SurfaceIconName = keyof typeof paths;
export default function SurfaceIcon({ name, ...props }: SVGProps<SVGSVGElement> & { name: SurfaceIconName }) {
    return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={paths[name]} /></svg>;
}
