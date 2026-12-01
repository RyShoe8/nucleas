/** Shared by the web planner, browser lease and delivery recovery. Keep below the 800s host limit. */
export const FORM_TIMING = {
    modelAttemptMs: 60_000,
    modelAttempts: 3,
    decisionMs: 210_000,
    plannerLeaseMs: 240_000,
    sessionMs: 360_000,
    handoffReserveMs: 30_000,
    staleSubmissionMs: 480_000,
} as const;
