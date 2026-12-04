/** Arrays take precedence, including an explicit empty selection. Read old assignments without migration. */
export function reviewerIds(member?: { reviewerEmployeeIds?: readonly unknown[] | null; reviewerEmployeeId?: unknown } | null): string[] {
    return [...new Set((member?.reviewerEmployeeIds ?? (member?.reviewerEmployeeId ? [member.reviewerEmployeeId] : [])).map(String))];
}
