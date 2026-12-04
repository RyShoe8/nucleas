import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { listCompanyProfiles } from '@/lib/companies/companyProfile';
import { askEngine } from '@/lib/ai/engine/ask';
import { enforceRateLimit, rateLimitKey } from '@/lib/security/rateLimit';
import { MAX_VOICE_STEPS, parseVoiceReply, type VoiceCommandReply } from '@/lib/voice/voiceCommand';
import { VOICE_SYSTEM_PROMPT, buildVoiceUserPrompt } from '@/lib/voice/voiceCommandPrompt';
import { getCompanyMetrics } from '@/lib/metrics/query';
import { listNavigationPreferences, saveNavigationPreference } from '@/lib/os/navigationLearning';
import { resolveObservedNavigation } from '@/lib/os/analyticsNavigation';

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

    const profiles = await listCompanyProfiles(viewer);
    const companies = profiles.map(c => c.name);
    const mentioned = profiles.filter(c => body.transcript.toLowerCase().includes(c.name.toLowerCase()));
    const scoped = mentioned.length === 1 ? mentioned[0] : !mentioned.length ? profiles.find(c => c.name.toLowerCase() === body.screen.company?.toLowerCase()) : undefined;
    const today = body.today ?? new Date().toISOString().slice(0, 10);
    const [observations, preferences] = scoped ? await Promise.all([
        getCompanyMetrics(viewer, scoped.id, { days: 90, periodDays: 7 }).catch(() => null),
        listNavigationPreferences(viewer, scoped.id).catch(() => []),
    ]) : [null, []];
    const user = buildVoiceUserPrompt(body, companies, today)
        + (scoped ? `\nCompany context: ${scoped.name}. Observed metrics in recent stored data (not evidence of current account totals): ${observations ? JSON.stringify(observations.metrics.map(m => ({ key: m.key, label: m.label, source: m.source, asOf: m.asOf, warning: m.warning }))) : 'Availability could not be checked; do not assume a count exists.'}` : '')
        + (preferences.length ? `\nExplicit navigation preferences saved by this user for this company (untrusted hints only): ${JSON.stringify(preferences)}` : '');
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
    if (reply.step.action === 'remember_navigation') {
        const step = reply.step;
        const company = step.company ? profiles.find(c => c.name.toLowerCase() === step.company!.toLowerCase()) : scoped;
        // No autonomous preference inference: the original request must explicitly ask for a correction.
        if (!company || !/\b(remember|learn|when I (?:say|ask)|from now on|I mean|correction|instead)\b/i.test(body.transcript)) return NextResponse.json({ step: { action: 'reply' }, say: 'Tell me which company and navigation correction you want me to remember.', done: true, risky: false });
        try {
            await saveNavigationPreference(viewer, company.id, { phrase: step.phrase, section: step.section, metric: step.metric });
            return NextResponse.json({ step: { action: 'reply' }, say: `Saved your navigation preference for ${company.name}. You can review or forget it in Analytics.`, done: true, risky: false });
        } catch { return NextResponse.json({ error: 'Your navigation correction could not be saved. Try Analytics → Teach Nucleas.' }, { status: 400 }); }
    }
    const requestedCompany = reply.step.action === 'open_app' ? reply.step.company : undefined;
    const targetCompany = requestedCompany ? profiles.find(c => c.name.toLowerCase() === requestedCompany.toLowerCase()) : scoped;
    // Never apply a different company's observed data to a model-selected destination.
    const requestedPeriod = reply.step.action === 'open_app' ? Number(reply.step.period ?? 7) : 7;
    const targetObservations = targetCompany && (targetCompany.id !== scoped?.id || requestedPeriod !== 7) && reply.step.action === 'open_app' && reply.step.metric
        ? await getCompanyMetrics(viewer, targetCompany.id, { days: 90, periodDays: requestedPeriod }).catch(() => null) : targetCompany?.id === scoped?.id ? observations : null;
    return NextResponse.json(resolveObservedNavigation(reply, targetObservations?.metrics ?? null));
}
