import { z } from 'zod';
import type { PublicForm, PublicSubmissionInput } from './publicForm';

const index = z.number().int().min(0).max(100);
const reason = z.string().min(1).max(600);
/** Models select observed controls and approved source values. They cannot supply selectors, URLs or invented values. */
export const formDecisionSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('advance'), form: index, button: index, mappings: z.array(z.object({ field: index, source: index, option: index.optional() }).strict()).max(40), reason }).strict(),
    z.object({ action: z.literal('inspect'), form: index, field: index, source: index.optional(), search: z.string().max(100).optional(), reason }).strict(),
    z.object({ action: z.literal('choose'), form: index, field: index, option: index, reason }).strict(),
    z.object({ action: z.literal('wait'), reason }).strict(),
    z.object({ action: z.literal('handoff'), reason }).strict(),
]);
export type FormDecision = z.infer<typeof formDecisionSchema>;
export interface FormObservation {
    step: number;
    url: string;
    title: string;
    headings: string[];
    alerts: string[];
    blockers: string[];
    forms: PublicForm[];
    feedback?: string;
}
export function formSources(input: PublicSubmissionInput) {
    return [{ label: 'Company name', value: input.companyName }, { label: 'Website', value: input.targetUrl }, { label: 'Description', value: input.description }, ...input.fields, ...(input.contactEmail?[{label:'Submission email (job setting)',value:input.contactEmail}]:[])];
}
export type GuidedSubmissionReply =
    | { state: 'waiting'; sessionId: string; revision: number; observation: FormObservation }
    | { state: 'running'; sessionId: string; revision: number }
    | { state: 'finished'; result: import('./publicForm').PublicSubmissionResult };
