/** Describe the one action a person can take from an observed browser receipt. */
export function browserHandoffAction(receipt?: {
  handoff?: { expiresAt?: string | Date | null } | null;
  stop?: { reasons?: string[] | null; nextAction?: string | null } | null;
} | null, now = Date.now()) {
  if (!receipt?.handoff) return null;
  const expiry = new Date(receipt.handoff.expiresAt ?? '').getTime();
  if (!Number.isFinite(expiry) || expiry <= now) return 'The session expired. Check for a saved listing before starting again.';
  return formInstruction(receipt.stop?.reasons??[],receipt.stop?.nextAction??'');
}

export function formInstruction(messages:string[]=[],nextAction='') {
  const reasons=messages.join(' ');
  if (/captcha|security (?:challenge|check)|human verification|turnstile|verify you are human/i.test(reasons)) return 'Complete the security check in Nucleas.';
  if (/one.time code|verification code|two.factor/i.test(reasons)) return 'Verify the account in Nucleas.';
  if (/sign.?in|log.?in|password/i.test(reasons)) return 'Sign in to continue the listing.';
  if (/review before sending/i.test(reasons)) return 'Check the filled form before sending it.';
  if(/more controls than can be verified/i.test(reasons))return 'Review the remaining fields on this page, then continue.';
  if(/Automation paused|form decision could not finish|form session reached its time budget|no model could produce a valid form plan/i.test(reasons)){
    if(/dropdown|picker/.test(reasons))return 'Choose the best matching option in the open form, then continue.';
    if(/remaining AI budget|cannot reserve|budget_exhausted/i.test(reasons))return 'The review budget is unavailable. Your form is saved until the session expires.';
    return 'The form planner stopped before the next action. Your entries are still on this page.';
  }
  return messages[0]?.trim().slice(0,240) || (!/own browser|separate session/i.test(nextAction)&&nextAction.trim().slice(0,240)) || 'Finish the form in Nucleas.';
}

export function retryablePlannerPause(reasons:string[]=[]){
  const text=reasons.join(' ');
  return /form decision could not finish|form session reached its time budget|no model could produce a valid form plan/i.test(text)
    && !/budget_exhausted|cannot reserve|verification|captcha|security|sign.?in|consent|already (?:sent|submitted)|may have received|not confirmed/i.test(text);
}
