import 'server-only';
import { Types } from 'mongoose';
import { TeamChannel } from '@/lib/models/TeamChat';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { TEAM, TEAM_ROLES, teamRoleFor, type TeamRole } from '@/lib/companies/teamRoles';
import { teammateNames } from '@/lib/companies/teammates';
import { listJobs } from '@/lib/jobs/jobs';
import { workState } from '@/lib/work/presentation';
import { deskKey } from './deskChatRules';

type Fail = { ok: false; status: 400; error: string };

/**
 * Each person's own conversation with one AI teammate, kept on the teammate's desk. It is a room that never ends,
 * so the teammate answers the same way it does in a meeting, with its current work in front of it.
 */
export async function openDeskChat(viewer: CompanyViewer, role: unknown): Promise<{ ok: true; id: string; name: string } | Fail> {
  if (typeof role !== 'string' || !(TEAM_ROLES as readonly string[]).includes(role) || !TEAM[role as TeamRole].active) return { ok: false, status: 400, error: 'Choose one of your teammates.' };
  const names = await teammateNames(viewer.organizationId);
  const name = names[role as TeamRole] ?? TEAM[role as TeamRole].name;
  const me = new Types.ObjectId(viewer.userId);
  const row = await TeamChannel.findOneAndUpdate({ organizationId: viewer.organizationId, dmKey: deskKey(role, viewer.userId) },
    { $setOnInsert: { kind: 'room', name: `${name}'s desk`.slice(0, 60), topic: '', memberUserIds: [me], teammateRole: role, createdByUserId: me } },
    { upsert: true, new: true }).lean<{ _id: Types.ObjectId }>();
  return { ok: true, id: String(row!._id), name };
}

/** What the teammate is doing, what is next and what waits on a person, in plain lines for its own prompt. */
export async function deskWorkSummary(viewer: CompanyViewer, role: TeamRole): Promise<string> {
  const jobs = (await listJobs(viewer)).filter(j => !j.responsibilityId && teamRoleFor(j) === role).slice(0, 12);
  return jobs.map(j => {
    const title = (j.design as { title?: string } | null)?.title || j.request.slice(0, 120);
    const run = j.runs[0];
    const step = run?.status === 'running' ? ` · now: ${run.progressState.label}` : '';
    return `- ${title} (${j.companyName}) · ${workState(j).label}${step}${j.nextRunAt ? ` · next run ${j.nextRunAt.slice(0, 10)}` : ''}`;
  }).join('\n');
}
