import { expect, it } from 'vitest';
import { resolveObservedNavigation } from './analyticsNavigation';
import type { VoiceCommandReply } from '@/lib/voice/voiceCommand';
const target = (metric: string): VoiceCommandReply => ({ step: { action: 'open_app', app: 'company', company: 'Company', metric }, say: 'Opening', done: true, risky: false });
it('offers email contacts as a clearly distinct alternative when subscriptions are not observed', () => {
    const reply = resolveObservedNavigation(target('subscribers_active'), [{ key: 'contacts_total' }]);
    expect(reply.step).toMatchObject({ section: 'analytics', metric: 'contacts_total' });
    expect(reply.say).toContain('not a verified subscriber count');
});
it('preserves an observed subscription metric, including actual zero observations', () => {
    const reply = target('subscribers_active');
    expect(resolveObservedNavigation(reply, [{ key: 'subscribers_active' }, { key: 'contacts_total' }])).toBe(reply);
});
it('does not turn unavailable data into zeros or silently substitute unrelated metrics', () => {
    const reply = resolveObservedNavigation(target('mrr'), [{ key: 'revenue_total' }]);
    expect(reply.step).not.toHaveProperty('metric');
    expect(reply.say).toContain('no observations');
    const unknown = target('mrr'); expect(resolveObservedNavigation(unknown, null)).toBe(unknown);
});
