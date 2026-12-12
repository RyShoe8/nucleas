/** Describe the one action a person can take from an observed browser receipt. */
export function browserHandoffAction(receipt?: {
  handoff?: { expiresAt?: string | Date | null } | null;
  stop?: { reasons?: string[] | null; nextAction?: string | null } | null;
} | null, now = Date.now()) {
  if (!receipt?.handoff) return null;
  const expiry = new Date(receipt.handoff.expiresAt ?? '').getTime();
  if (!Number.isFinite(expiry) || expiry <= now) return 'Check the destination for a saved result before restarting the expired session';
  const reasons = (receipt.stop?.reasons ?? []).join(' ');
  if (/captcha|security challenge|human verification/i.test(reasons)) return 'Complete the security check in the retained browser, then continue automation';
  if (/one.time code|verification code|two.factor/i.test(reasons)) return 'Complete account verification in the retained browser, then continue automation';
  return receipt.stop?.nextAction?.trim().slice(0, 400) || 'Open the retained browser and complete the requested step';
}
