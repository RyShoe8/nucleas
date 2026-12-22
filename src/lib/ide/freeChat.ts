import { Types } from 'mongoose';
import { sha256Hex } from '@/lib/security/sha256';

/** UI / localStorage sentinel for IDE open chat without a project. */
export const IDE_FREE_CHAT_SCOPE = '__free_chat__';

export function isIdeFreeChatScope(projectId: string | null | undefined): boolean {
  return projectId === IDE_FREE_CHAT_SCOPE;
}

/**
 * Deterministic ledger / history project id for org Free Chat.
 * Not a real Project document — always pair with organizationId filters.
 */
export function freeChatLedgerProjectId(organizationId: string): Types.ObjectId {
  const hex = sha256Hex(`nucleas-ide-free-chat:v1:${organizationId}`)
    .slice(0, 24);
  return new Types.ObjectId(hex);
}
