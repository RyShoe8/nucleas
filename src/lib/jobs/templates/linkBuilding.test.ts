import { describe, expect, it } from 'vitest';
import { jobDesignSchema } from '../schema';
import { LINK_DISCOVERY_FOCUS, LINK_SUBMISSION_BRIEF, linkBuildingConfigSchema, linkBuildingDesign, withLinkDiscoveryFocus } from './linkBuilding';

describe('link-building skill', () => {
  it('replaces legacy niche-first directions without removing property restrictions', () => {
    const design = linkBuildingDesign(linkBuildingConfigSchema.parse({ projectId: 'project-1', schedule: {} }));
    const exclusions = 'Property-specific exclusions: Exclude sports betting and unrelated gambling directories.';
    const upgraded = withLinkDiscoveryFocus({ ...design, instructions: [
      'Prioritize one usable directory listing or helpful forum contribution consistent with the approved plan.',
      exclusions,
      'DIRECTORY AND FORUM FOCUS. Start discovery with niche directories and relevant forums. Keep all existing verification, deduplication and review safeguards.',
      'DIRECTORY QUEUE POLICY v4. Niche directories and genuinely relevant forum contributions remain preferred when available.',
    ].join('\n\n') });
    expect(upgraded.instructions.startsWith(LINK_DISCOVERY_FOCUS)).toBe(true);
    expect(upgraded.instructions).toContain(exclusions);
    expect(upgraded.instructions).not.toMatch(/start discovery with niche|remain preferred|helpful forum contribution/i);
    expect(withLinkDiscoveryFocus(upgraded)).toBe(upgraded);
    expect(withLinkDiscoveryFocus(design)).toBe(design);
  });
  it('creates a recommendation-only recurring design with browser fallback', () => {
    const config = linkBuildingConfigSchema.parse({
      projectId: 'project-1',
      schedule: { kind: 'daily', time: '09:00', timezone: 'America/Chicago' },
      recordsPerRun: 1,
      country: 'United States',
      language: 'English',
      exclusions: '',
    });
    const design = jobDesignSchema.parse(linkBuildingDesign(config));
    expect(design.skill).toBe('link_building');
    expect(design.recommendedCompletion).toBe('review');
    expect(design.delivery.method).toBe('nucleas');
    expect(design.instructions).toContain('browser_navigate');
    expect(design.instructions).toContain('Do not submit');
    expect(design.instructions).toContain(LINK_DISCOVERY_FOCUS);
    const saved = { ...design, instructions: 'Original brief. QUALITY BAR.', };
    const upgraded = withLinkDiscoveryFocus(saved);
    expect(upgraded.instructions).toContain(LINK_DISCOVERY_FOCUS);
    expect(upgraded.instructions).toContain("prioritize verified followed links");
    expect(upgraded.instructions).toContain("https://www.submission.directory/");
    expect(upgraded.schedule).toEqual(saved.schedule);
    expect(withLinkDiscoveryFocus(upgraded)).toBe(upgraded);
    expect(upgraded.instructions).toContain(LINK_SUBMISSION_BRIEF);
    expect(upgraded.fields.map(field => field.key)).toEqual(expect.arrayContaining(['submission_url', 'submission_fields', 'submission_steps', 'submission_assets', 'submission_missing']));
    expect(upgraded.delivery.detail).toContain('A person submits');
    expect(design.fields.map((field) => field.key)).toEqual(expect.arrayContaining(['strategic_reason', 'strategy_evidence', 'relevance_score', 'relevance_evidence', 'estimated_authority', 'target_keywords', 'target_url', 'submission_copy']));
  });

  it('keeps saved custom instructions and schedules, adding submission details only to link building', () => {
    const design = linkBuildingDesign(linkBuildingConfigSchema.parse({ projectId: 'project-1', schedule: {} }));
    const saved = { ...design, instructions: 'Find relevant communities. Preserve our custom exclusions.', fields: design.fields.filter(field => !field.key.startsWith('submission_')) };
    const upgraded = withLinkDiscoveryFocus(saved);
    expect(upgraded.instructions).toContain(saved.instructions);
    expect(upgraded.schedule).toEqual(saved.schedule);
    expect(new Set(upgraded.fields.map(field => field.key)).size).toBe(upgraded.fields.length);
    expect(withLinkDiscoveryFocus(upgraded)).toBe(upgraded);
    const differentSkill = { ...saved, skill: 'social_media' as const };
    expect(withLinkDiscoveryFocus(differentSkill)).toBe(differentSkill);
  });
  it('accepts the maximum supported company exclusions without exceeding the design budget', () => {
    const config = linkBuildingConfigSchema.parse({ projectId: 'project-1', schedule: {}, country: 'A'.repeat(80), language: 'B'.repeat(80), exclusions: 'C'.repeat(1000) });
    expect(jobDesignSchema.safeParse(linkBuildingDesign(config)).success).toBe(true);
  });
});
