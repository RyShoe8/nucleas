import { z } from 'zod';
import type { JobDesign } from '@/lib/jobs/schema';
import { objectIdSchema } from '@nucleas/ai-contracts';
export const resultEditSchema = z.object({
    runId: objectIdSchema,
    revision: z.number().int().nonnegative(),
    changes: z.array(z.object({ record: z.number().int().min(0).max(99), field: z.string().min(1).max(100), value: z.union([z.string().max(30000), z.number().finite(), z.boolean(), z.array(z.string().max(5000)).max(100), z.null()]) })).min(1).max(200),
});
export function canEditResult(design: { skill?: JobDesign['skill'] } | null) {
    return Boolean(design && (!design.skill || ['social_media', 'ai_citations'].includes(design.skill)));
}
/** Legacy runs have no revision until their first edit. */
export function resultRevisionMatch(revision: number) {
    return revision === 0 ? { $or: [{ editorRevision: 0 }, { editorRevision: { $exists: false } }] } : { editorRevision: revision };
}
