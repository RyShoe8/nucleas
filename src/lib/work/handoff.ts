/** Describe the one action a person can take from an observed browser receipt. */
export function browserHandoffAction(receipt?: {
  handoff?: { expiresAt?: string | Date | null } | null;
  stop?: { reasons?: string[] | null; nextAction?: string | null } | null;
} | null, now = Date.now()) {
  if (!receipt?.handoff) return null;
  const expiry = new Date(receipt.handoff.expiresAt ?? '').getTime();
  if (!Number.isFinite(expiry) || expiry <= now) return 'The session expired. Check for a saved listing before starting again.';
  const reasons = (receipt.stop?.reasons ?? []).join(' ');
  if (/captcha|security challenge|human verification/i.test(reasons)) return 'Complete the security check in Nucleas.';
  if (/one.time code|verification code|two.factor/i.test(reasons)) return 'Verify the account in Nucleas.';
  if (/sign.?in|log.?in|password/i.test(reasons)) return 'Sign in to continue the listing.';
  if (/review before sending/i.test(reasons)) return 'Check the filled form before sending it.';
  return receipt.stop?.reasons?.[0]?.trim().slice(0, 240) || 'Finish the form in Nucleas.';
}
