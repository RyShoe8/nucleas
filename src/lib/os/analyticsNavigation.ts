import { NAVIGATION_METRICS } from './navigationCatalog';
import type { VoiceCommandReply } from '@/lib/voice/voiceCommand';

/** A missing observation is never zero. Alternatives retain their own name and meaning. */
export function resolveObservedNavigation(reply: VoiceCommandReply, observed: readonly { key: string }[] | null): VoiceCommandReply {
    if (!observed || reply.step.action !== 'open_app' || reply.step.app !== 'company' || !reply.step.metric) return reply;
    const key = reply.step.metric;
    if (observed.some(m => m.key === key)) return reply;
    const label = NAVIGATION_METRICS.find(m => m.key === key)?.label ?? 'That metric';
    if (key === 'subscribers_active' && observed.some(m => m.key === 'contacts_total')) return {
        ...reply, step: { ...reply.step, section: 'analytics', view: 'analytics', metric: 'contacts_total' },
        say: 'Subscriber counts are unavailable in the observed period. Opening Email contacts, a different audience measure—not a verified subscriber count.',
    };
    const { metric: _metric, ...step } = reply.step; void _metric;
    return { ...reply, step: { ...step, section: 'analytics', view: 'analytics' }, say: `${label} has no observations in the recent period. Opening Analytics to explore available data and connections.` };
}
