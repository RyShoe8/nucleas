import { describe, expect, it, vi } from 'vitest';
import { closeTruncatedJson, parseJobOutput, replyProblem, recoverJobOutput, outputDiagnostics, resultSchema } from './output';

const profile = { positioning: { primary: 'Practical game discovery' }, audienceRelationship: { style: 'Fellow players' }, rhetoricalPatterns: ['Concrete recommendations'] };
const record = { values: { brand_profile: profile }, sources: ['https://playbound.club/'] };
describe('shared format retry', () => {
  const design = { skill: 'signature_outreach' as const, fields: [] };
  const valid = JSON.stringify({ records: [{ values: { company: 'Example' }, sources: ['https://example.com/'] }], summary: 'Checked', gaps: [] });
  it('uses the second formatter after invalid JSON and retains the original research', async () => {
    const repair = vi.fn(async (_prompt: string, attempt: number) => ({ ok: true, text: attempt ? valid : '{broken' }));
    const result = await recoverJobOutput('Evidence at https://example.com/ — team unknown', design, { repair, onInvalid: vi.fn() });
    expect(result.success).toBe(true);
    expect(repair).toHaveBeenCalledTimes(2);
    expect(repair.mock.calls[1][0]).toContain('team unknown');
    expect(repair.mock.calls[1][0]).toContain('{broken');
  });
  it('continues to the alternate when the first formatter cannot respond', async () => {
    const repair = vi.fn(async (_prompt: string, attempt: number) => ({ ok: !!attempt, text: attempt ? valid : 'Provider unavailable' }));
    expect((await recoverJobOutput('Research', design, { repair, onInvalid: vi.fn() })).success).toBe(true);
  });
  it('does not call a formatter for valid results', async () => {
    const repair = vi.fn();
    expect((await recoverJobOutput(valid, design, { repair, onInvalid: vi.fn() })).success).toBe(true);
    expect(repair).not.toHaveBeenCalled();
  });
  it('stops when the caller refuses more calls and never manufactures a result', async () => {
    const repair = vi.fn(async () => null);
    expect((await recoverJobOutput('{broken', design, { repair, onInvalid: vi.fn() })).success).toBe(false);
    expect(repair).toHaveBeenCalledTimes(1);
  });
  it('bounds repeated malformed replies to two repairs', async () => {
    const repair = vi.fn(async () => ({ ok: true, text: 'still not JSON' }));
    expect((await recoverJobOutput('{broken', design, { repair, onInvalid: vi.fn() })).success).toBe(false);
    expect(repair).toHaveBeenCalledTimes(2);
  });
});
describe('job output recovery', () => {
  it('recovers the Spotlight flat record and named citations without a model rewriting the evidence', () => {
    const values = { name: 'Plausible Analytics', website: 'https://plausible.io/', team_size: 11,
      team_quote: 'Today Plausible is a team of 11.', growth_date: '2026-11-02', growth_quote: 'We launched our GTM template.',
      contact_email: 'hello@plausible.io', person_role: 'Founder', logo_url: 'https://plausible.io/logo.svg',
      layout: 'modern_professional', cta_text: 'Start free trial', social_draft: 'A concept for @plausible.io',
      sources: { team_source: 'https://plausible.io/about', growth_source: 'https://plausible.io/changelog', cta_url: 'https://plausible.io/register' } };
    const parsed = parseJobOutput('```json\n' + JSON.stringify(values) + '\n```\nVerification notes: unverified colors.', 'signature_outreach');
    expect(parsed).toMatchObject({ success: true, data: { records: [{ values: {
      company: values.name, team_size: 11, team_quote: values.team_quote, growth_date: values.growth_date, growth_quote: values.growth_quote,
      email: values.contact_email, role: values.person_role, logo: values.logo_url, preset: values.layout,
      cta_label: values.cta_text, cta_url: values.sources.cta_url, post: values.social_draft,
    }, sources: Object.values(values.sources) }] } });
    if (parsed.success) expect(parsed.data.records[0].values.first_name).toBeUndefined();
  });
  it('maps declared field labels without guessing missing link-building facts or fixing invalid numbers', () => {
    const fields = [
      { key: 'opportunity_url', label: 'Opportunity', type: 'url' as const, required: true, description: '' },
      { key: 'relevance_score', label: 'Relevance score', type: 'number' as const, required: true, description: '' },
    ];
    const parsed = parseJobOutput(JSON.stringify({ records: [{ values: { Opportunity: 'https://directory.test/submit', 'Relevance score': 'unknown' }, sources: { submission: 'https://directory.test/submit' } }] }), 'link_building', fields);
    expect(parsed).toMatchObject({ success: true, data: { records: [{ values: { opportunity_url: 'https://directory.test/submit', relevance_score: 'unknown' }, sources: ['https://directory.test/submit'] }] } });
    if (parsed.success) expect(parsed.data.records[0].values.authority_basis).toBeUndefined();
  });
  it('recovers a marketing record between unrelated JSON fragments without treating braces inside a string as delimiters', () => {
    const plan = { values: { summary: 'A {branded} signature' }, sources: ['https://tailnote.io/'] };
    const text = 'Research {"tool":"search"} Final ' + JSON.stringify({ records: [plan] }) + ' End {"status":"done"}';
    expect(parseJobOutput(text, 'marketing_plan')).toMatchObject({ success: true, data: { records: [plan] } });
    expect(replyProblem('<think>unfinished')).toContain('no final answer');
    expect(replyProblem('Here is the strategy')).toContain('prose');
  });
  it('keeps a generated persona when source citations exceed the storage limit', () => {
    const sources = Array.from({ length: 27 }, (_, i) => `https://playbound.club/games/${i}`);
    const parsed = parseJobOutput(JSON.stringify({ records: [{ values: record.values, sources: [sources[0], ...sources, ' '] }] }), 'brand_voice');
    expect(parsed).toMatchObject({ success: true, data: { records: [{ values: record.values, sources: sources.slice(0, 20) }] } });
  });
  it('reads a source written as an object with a real address', () => {
    const parsed = parseJobOutput(JSON.stringify({ records: [{ ...record, sources: [{ type: 'team_page', url: 'https://playbound.club/team', description: 'Team' }] }] }), 'brand_voice');
    expect(parsed).toMatchObject({ success: true, data: { records: [{ sources: ['https://playbound.club/team'] }] } });
  });
  it('still rejects malformed sources rather than hiding them past the cap', () => {
    expect(parseJobOutput(JSON.stringify({ records: [{ ...record, sources: [...Array(21).fill('https://playbound.club/'), { url: 'invalid shape' }] }] }), 'brand_voice').success).toBe(false);
  });
  it('reads JSON after reasoning and an irrelevant fence', () => {
    const text = '<think>I should return {something}.</think>```text\nWorking\n```\n```json\n' + JSON.stringify({ records: [record] }) + '\n```';
    expect(parseJobOutput(text, 'brand_voice')).toMatchObject({ success: true, data: { records: [record] } });
  });
  it('normalizes a top-level Voice field without fabricating sources', () => {
    expect(parseJobOutput(JSON.stringify({ brand_profile: profile, sources: record.sources }), 'brand_voice')).toMatchObject({ success: true, data: { records: [record] } });
    expect(parseJobOutput(JSON.stringify({ brand_profile: profile }), 'brand_voice')).toMatchObject({ success: true, data: { records: [{ sources: [] }] } });
  });
  it('accepts arrays and JSON encoded as a string', () => {
    expect(parseJobOutput(JSON.stringify([record])).success).toBe(true);
    expect(parseJobOutput(JSON.stringify(JSON.stringify({ records: [record] }))).success).toBe(true);
  });
  it('rejects incomplete JSON and does not invent a profile from prose', () => {
    expect(parseJobOutput('{"records": [{', 'brand_voice').success).toBe(false);
    expect(parseJobOutput('The brand sounds friendly.', 'brand_voice').success).toBe(false);
  });

  it('keeps a declared summary field inside values instead of treating it as the envelope summary', () => {
    const fields = [{ key: 'summary', label: 'Company and offering', type: 'long_text' as const, required: true, description: '' }, { key: 'social_strategy', label: 'Social strategy', type: 'long_text' as const, required: true, description: '' }];
    const reply = JSON.stringify({ records: [{ values: { summary: 'Gutter cleaning and repair in Austin, TX.', 'Social strategy': 'Before and after posts.' }, sources: [] }], summary: 'Run summary', gaps: [] });
    const parsed = parseJobOutput(reply, 'marketing_plan', fields);
    expect(parsed.success && parsed.data.records[0].values).toMatchObject({ summary: 'Gutter cleaning and repair in Austin, TX.', social_strategy: 'Before and after posts.' });
    expect(parsed.success && parsed.data.summary).toBe('Run summary');
  });
});


describe('cross-job structural recovery', () => {
  it.each(['link_building', 'signature_outreach', 'brand_voice'] as const)('extracts a complete %s result amongst tool fragments', skill => {
    const text = 'Tool {"query":"example"} Final ' + JSON.stringify({ records: [record] }) + ' Trace {"done":true}';
    expect(parseJobOutput(text, skill)).toMatchObject({ success: true, data: { records: [record] } });
  });
  it('repairs a single malformed gap without replacing sourced records', async () => {
    const draft = JSON.stringify({ records: [record], gaps: ['x'.repeat(620)] });
    const result = await recoverJobOutput(draft, { fields: [] }, {
      onInvalid: () => {}, repair: async () => ({ ok: true, text: JSON.stringify({ records: [], gaps: ['Terms need verification.'] }) }),
    });
    expect(result).toMatchObject({ success: true, data: { records: [record], gaps: ['Terms need verification.'] } });
  });
  it('retains exact field errors even when unrelated objects follow the draft', () => {
    const text = JSON.stringify({ records: [record], gaps: ['x'.repeat(501)] }) + ' Trace {"done":true}';
    expect(outputDiagnostics(text, { fields: [] })).toContain('gaps.0');
    expect(parseJobOutput(text).success).toBe(false);
  });
  it('does not accept tool traces or truncated records as a successful empty result', () => {
    expect(parseJobOutput('{"tool":"search"} {"records":[').success).toBe(false);
  });
});

describe('truncated replies', () => {
  it('keeps complete records from a reply cut off by the output limit', () => {
    const cut = '{"records":[{"values":{"name":"Casino Forum"},"sources":["https://forum.example/"]},{"values":{"name":"Half';
    expect(closeTruncatedJson(cut)).toBe('{"records":[{"values":{"name":"Casino Forum"},"sources":["https://forum.example/"]}]}');
    const parsed = parseJobOutput(cut);
    expect(parsed.success && parsed.data.records).toHaveLength(1);
  });
  it('leaves complete or unrelated text alone', () => {
    expect(closeTruncatedJson('{"records":[]}')).toBeNull();
    expect(closeTruncatedJson('no json here')).toBeNull();
  });
});

describe('fixed answer format', () => {
  const fields = [{ key: 'name', label: 'Name', type: 'text' as const, required: true, description: '' }, { key: 'tags', label: 'Tags', type: 'list' as const, required: false, description: '' }];
  it('closes every object and lets unknown values be null', () => {
    const schema = resultSchema({ skill: 'link_building', fields }) as { required: string[]; additionalProperties: boolean; properties: { records: { items: { properties: { values: unknown } } } } };
    expect(schema).toMatchObject({ required: ['records', 'summary', 'gaps'], additionalProperties: false });
    expect(schema.properties.records.items.properties.values).toEqual({ type: 'object', required: ['name', 'tags'], additionalProperties: false,
      properties: { name: { type: ['string', 'null'] }, tags: { type: ['array', 'null'], items: { type: 'string' } } } });
  });
  it('leaves jobs with nested data on plain JSON', () => {
    expect(resultSchema({ skill: 'casino_discovery', fields })).toBeUndefined();
    expect(resultSchema({ skill: 'brand_voice', fields })).toBeUndefined();
  });
});
