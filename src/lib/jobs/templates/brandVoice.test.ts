import { describe, expect, it } from 'vitest';
import { brandVoiceDesign, VOICE_SOURCE_RULES, VOICE_TRAIT_GUIDANCE, voiceInstructions } from './brandVoice';

describe('Voice job instructions', () => {
  it('no longer asks for archived pages that read like the Wayback Machine', () => {
    const { instructions } = brandVoiceDesign('Acme');
    expect(instructions).not.toContain('archived Company Overview pages');
    expect(instructions).toContain(VOICE_SOURCE_RULES);
  });

  it('upgrades a Voice job saved with the old wording', () => {
    const old = 'Analyze samples, archived Company Overview pages, and the website.';
    const next = voiceInstructions(old);
    expect(next).toContain('the Company Overview pages Nucleas crawled');
    expect(next).toContain(VOICE_TRAIT_GUIDANCE);
    expect(next).toContain(VOICE_SOURCE_RULES);
    expect(voiceInstructions(next)).toBe(next);
  });
});
