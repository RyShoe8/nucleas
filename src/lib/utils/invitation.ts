import { getAppBaseUrl } from '@/lib/utils/appBaseUrl';

/**
 * Generate invitation link URL for employee org invites (/register?token=...)
 */
export function getInvitationLink(token: string, baseUrl?: string): string {
  const url = (baseUrl ?? getAppBaseUrl()).replace(/\/$/, '');
  return `${url}/register?token=${token}`;
}
