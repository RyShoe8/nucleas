/** Writing samples alone are not an approvable persona. Shared with API validation and attention. */
export function hasReviewableVoice(persona: unknown): persona is string {
  return typeof persona === 'string' && persona.trim().length >= 40;
}
