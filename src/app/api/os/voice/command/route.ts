import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { listCompanyProfiles } from '@/lib/companies/companyProfile';
import { askEngine } from '@/lib/ai/engine/ask';
import { enforceRateLimit, rateLimitKey } from '@/lib/security/rateLimit';
import { MAX_VOICE_STEPS, parseVoiceReply, type VoiceCommandReply } from '@/lib/voice/voiceCommand';
import { VOICE_SYSTEM_PROMPT, buildVoiceUserPrompt } from '@/lib/voice/voiceCommandPrompt';

const text = (max: number) => z.string().trim().max(max);
const bodySchema = z.object({
    transcript: text(2000).min(1),
    mode: z.enum(['window', 'ask', 'background']).optional(),
    today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    screen: z.object({
        app: text(120),
        appId: text(60).optional(),
        company: text(200).optional(),
        section: text(60).optional(),
        headings: z.array(text(160)).max(30),
        controls: z.array(z.object({
            id: text(12),
            kind: z.enum(['button', 'link', 'tab', 'field', 'select', 'toggle']),
            label: text(160),
            value: text(200).optional(),
            options: z.array(text(80)).max(30).optional(),
        })).max(160),
        openApps: z.array(text(120)).max(30),
        dialog: z.boolean().optional(),
    }),
    apps: z.array(z.object({ id: text(60), title: text(120) })).max(60),
    history: z.array(z.object({ action: text(40), detail: text(300), result: text(300) })).max(MAX_VOICE_STEPS),
});

/**
 * POST: one spoken command plus what is on screen -> the next step to run. The client runs the step
 * (and asks the person before risky ones), then calls again with the step in history when more remain.
 */
export async function POST(request: NextRequest) {
    const limited = enforceRateLimit({ key: rateLimitKey(request, 'os-voice-command'), limit: 40, windowMs: 60_000 });
    if (limited) return limited;
    const viewer = await requireCompanyViewer(request);
    if (viewer instanceof NextResponse) return viewer;
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'That command could not be read. Try again.' }, { status: 400 });
    const body = parsed.data;

    const companies = await listCompanyProfiles(viewer).then(list => list.map(c => c.name), () => [] as string[]);
    const today = body.today ?? new Date().toISOString().slice(0, 10);
    const user = buildVoiceUserPrompt(body, companies, today);
    let reply: VoiceCommandReply | null = null;
    try {
        // A person is waiting: the engine answers interactively and tries another model when a reply is unusable.
        const answer = await askEngine({
            organizationId: String(viewer.organizationId), userId: viewer.userId, need: 'utility', level: 'free', interactive: true,
            system: VOICE_SYSTEM_PROMPT, user, maxTokens: 600, attemptTimeoutMs: 15_000, maxAttempts: 3,
            validate: (t) => { const r = parseVoiceReply(t, body); return typeof r === 'string' ? r : null; },
        });
        const r = answer ? parseVoiceReply(answer.text, body) : null;
        if (r && typeof r !== 'string') reply = r;
    } catch (error) {
        console.error('[os/voice/command]', error);
    }
    if (!reply) return NextResponse.json({ error: 'No AI model could read that command right now.' }, { status: 503 });
    return NextResponse.json(reply);
}
