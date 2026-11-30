import { z } from 'zod';
import { TEAM_ROLES, teamRoleFor } from '@/lib/companies/teamRoles';
import { proposeWork } from './drafts';
import { jobScheduleSchema } from '@/lib/jobs/schema';

export const workProposalSchema = z.object({
    mode: z.enum(['once', 'repeating', 'ongoing']),
    role: z.enum(TEAM_ROLES).refine(role => role !== 'tester'),
    standard: z.string().trim().min(10).max(2000),
    gates: z.array(z.string().trim().min(5).max(300)).max(12),
    rationale: z.string().trim().min(5).max(1200),
    schedule: jobScheduleSchema.optional(),
});
export type WorkProposal = z.infer<typeof workProposalSchema> & { assignedMemberId?: string; sources: string[]; context: string[]; model?: string; costMicros?: number; fallback?: boolean };

/** Honest defaults when the planner is unavailable; no invented company-specific facts. */
export function defaultWorkProposal(company: { id: string; name: string }, request: string): WorkProposal {
    const suggestedRole = teamRoleFor({ request });
    return {
        mode: proposeWork(company, request).mode ?? 'once', role: suggestedRole === 'tester' ? 'marketing' : suggestedRole,
        standard: 'Deliver the requested outcome using current, cited evidence and approved company guidance. Clearly identify missing information and prepare changes for human review.',
        gates: ['Every material factual claim has a verifiable source.', 'Use approved company guidance and identify unresolved gaps.', 'Do not publish or alter external systems without separate approval.'],
        rationale: 'Suggested defaults. Confirm the owner, cadence and quality standard before preparing work.',
        sources: [], context: ['Company profile'], fallback: true,
    };
}
