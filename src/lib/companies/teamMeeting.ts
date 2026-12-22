import { z } from 'zod';
import { TEAM_ROLES, type TeamRole } from './teamRoles';
import { objectIdSchema } from '@nucleas/ai-contracts';

/** One seat per team role. Each participant is one parallel model call per round, so cost grows with the invite list. */
export const MAX_MEETING_PARTICIPANTS = TEAM_ROLES.length;

export const meetingRequestSchema = z.object({
  participants: z.array(objectIdSchema).min(1).max(MAX_MEETING_PARTICIPANTS)
    .refine(ids => new Set(ids).size === ids.length, 'Choose each employee only once.'),
  /** One meeting from start to Finalize/Reject; its discussion is kept apart from earlier meetings. */
  sessionId: z.string().regex(/^[\w-]{8,64}$/).optional(),
});
export type MeetingRequest = z.infer<typeof meetingRequestSchema>;
/** Resolved from the company's assignments on the server, never from client-supplied guidance. */
export interface MeetingParticipant { id: string; role: TeamRole; name: string; specialty: string; remit: string; lessons: string }
export interface TeamMeeting { companyId: string; participants: MeetingParticipant[]; sessionId?: string }
