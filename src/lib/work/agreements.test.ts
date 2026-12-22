import { describe, expect, it } from 'vitest';
import { workAgreementSchema, constrainDesign } from './agreements';
import { jobDesignSchema } from '@/lib/jobs/schema';
const base = { outcome: 'Improve our casino reviews.', standard: 'Primary evidence supports every claim.', role: 'marketing' };
describe('work agreements', () => {
    it('keeps a one-off one-off even when the model invents a recurring publishing job', () => {
        const agreement = workAgreementSchema.parse({ ...base, mode: 'once' });
        const design = jobDesignSchema.parse({ title: 'Review upgrade', category: 'content', instructions: 'Inspect a page and improve its review.', skill: 'social_publish', schedule: { kind: 'daily' }, fields: [{ key: 'draft', label: 'Draft', type: 'long_text' }], delivery: { method: 'integration' } });
        const bounded = constrainDesign(design, agreement);
        expect(bounded.schedule.kind).toBe('once'); expect(bounded.skill).toBeUndefined(); expect(bounded.delivery.method).toBe('nucleas'); expect(bounded.recommendedCompletion).toBe('review');
        expect(bounded.instructions).toContain(base.standard); expect(jobDesignSchema.safeParse(bounded).success).toBe(true);
    });
    it('reads existing generic proposals with empty optional fields from storage', () => {
        const saved = { title: 'Weekly game launch campaign', skill: null, quality: null, instructions: 'Prepare launch drafts for the approved games.', fields: [{ key: 'draft', label: 'Draft', type: 'text' }], delivery: { method: 'nucleas' }, schedule: { kind: 'goal', goal: { quantity: 10, period: 'week' }, timezone: 'America/Chicago', workWindow: { weekdays: [1,2,3,4,5], start: '10:00', end: '19:00' } } };
        expect(jobDesignSchema.parse(saved)).toMatchObject({ title: saved.title, schedule: saved.schedule });
        expect(jobDesignSchema.safeParse({ ...saved, skill: 'unrecognized' }).success).toBe(false);
    });
    it('preserves the agreed repeating schedule and rejects invalid clock/timezone inputs', () => {
        const schedule = { kind: 'weekly', weekdays: [1, 3, 5], time: '09:00', timezone: 'America/Chicago' };
        expect(workAgreementSchema.parse({ ...base, mode: 'repeating', schedule }).schedule).toEqual(schedule);
        expect(workAgreementSchema.safeParse({ ...base, mode: 'repeating', schedule: { ...schedule, time: '29:99' } }).success).toBe(false);
        expect(workAgreementSchema.safeParse({ ...base, mode: 'repeating', schedule: { ...schedule, timezone: 'invented' } }).success).toBe(false);
        expect(workAgreementSchema.safeParse({ ...base, mode: 'repeating' }).success).toBe(false);
    });
    it('blocks inactive testers, non-web targets, and unbounded queues', () => {
        for (const extra of [{ role: 'tester' }, { targets: ['file:///etc/passwd'] }, { maxPending: 11 }]) expect(workAgreementSchema.safeParse({ ...base, mode: 'ongoing', ...extra }).success).toBe(false);
    });
    it('plans an outside delivery only when the person asked for one', () => {
        const design = jobDesignSchema.parse({ title: 'Weekly numbers', category: 'data', instructions: 'Collect the weekly numbers from the report.', schedule: { kind: 'daily' }, fields: [{ key: 'total', label: 'Total', type: 'number' }], delivery: { method: 'integration', detail: 'Add a row to the sheet.', setupSteps: ['Connect the sheet'] } });
        expect(constrainDesign(design, workAgreementSchema.parse({ ...base, mode: 'once' })).delivery.method).toBe('nucleas');
        const asked = constrainDesign(design, workAgreementSchema.parse({ ...base, mode: 'once', deliverOutside: true }));
        expect(asked.delivery).toEqual(design.delivery);
        expect(asked.schedule.kind).toBe('once');
    });
    it('keeps every agreed check when the model supplies a long brief', () => {
        const gates = Array.from({ length: 12 }, (_, i) => `Mandatory check ${i + 1}: `.padEnd(300, 'x'));
        const agreement = workAgreementSchema.parse({ ...base, mode: 'once', standard: 'Full definition of done: '.padEnd(2000, 's'), gates });
        const design = jobDesignSchema.parse({ title: 'Evidence audit', category: 'research', instructions: 'Model instructions. '.repeat(250), schedule: { kind: 'once' }, fields: [{ key: 'draft', label: 'Draft', type: 'long_text' }], delivery: { method: 'nucleas' } });
        const bounded = constrainDesign(design, agreement, { responsibility: true });
        expect(bounded.quality).toBe('in_depth');
        expect(bounded.instructions).toContain(agreement.standard);
        for (const gate of gates) expect(bounded.instructions).toContain(gate);
        expect(bounded.instructions.endsWith(design.instructions)).toBe(true);
        expect(jobDesignSchema.safeParse(bounded).success).toBe(true);
        expect(bounded.schedule.kind).toBe('once');
        expect(constrainDesign(design, agreement).quality).toBeUndefined();
    });
});
