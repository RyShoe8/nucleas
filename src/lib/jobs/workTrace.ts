import { AsyncLocalStorage } from 'node:async_hooks';

/** Associates model receipts with the work that requested them, including pre-run design calls. */
export const workTrace = new AsyncLocalStorage<{ workId: string; workRunId?: string; companyId?: string }>();
