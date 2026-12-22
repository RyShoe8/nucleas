import { Types } from 'mongoose';
import { sha256Hex } from '@/lib/security/sha256';

/** Synthetic project id that carries Ask Nucleas runs and spend (same approach as IDE Free Chat). */
export function assistantLedgerProjectId(organizationId: string): Types.ObjectId {
  return new Types.ObjectId(sha256Hex(`nucleas-os-assistant:v1:${organizationId}`).slice(0, 24));
}
