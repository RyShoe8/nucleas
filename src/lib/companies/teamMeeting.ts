import { z } from 'zod';
import type { TeamRole } from './teamRoles';

export const meetingRequestSchema = z.object({
  participants: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(3)
    .refine(ids => new Set(ids).size === ids.length, 'Choose each employee only once.'),
});
export type MeetingRequest = z.infer<typeof meetingRequestSchema>;
/** Resolved from the company's assignments on the server, never from client-supplied guidance. */
export interface MeetingParticipant { id: string; role: TeamRole; name: string; specialty: string; remit: string; lessons: string }
export interface TeamMeeting { companyId: string; participants: MeetingParticipant[] }
