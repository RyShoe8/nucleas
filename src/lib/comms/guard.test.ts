import { describe, expect, it } from 'vitest';
import { guardDecision, liveClaim, validIdempotencyKey } from './guard';

const now = new Date('2026-12-02T12:00:00Z');
const later = new Date('2026-12-02T12:05:00Z');
const earlier = new Date('2026-12-02T11:55:00Z');

describe('Comms send guard', () => {
  it('sends when nothing changed and nobody else is replying', () => {
    expect(guardDecision({ version: 3 }, { userId: 'a', version: 3 }, now)).toEqual({ ok: true });
  });

  it('stops a reply written against an older version', () => {
    expect(guardDecision({ version: 4 }, { userId: 'a', version: 3 }, now)).toMatchObject({ ok: false, reason: 'changed' });
  });

  it('stops a reply while someone else holds a live claim, but not your own or an expired one', () => {
    expect(guardDecision({ version: 3, claim: { userId: 'b', until: later } }, { userId: 'a', version: 3 }, now)).toMatchObject({ ok: false, reason: 'claimed', claimedBy: 'b' });
    expect(guardDecision({ version: 3, claim: { userId: 'a', until: later } }, { userId: 'a', version: 3 }, now)).toEqual({ ok: true });
    expect(guardDecision({ version: 3, claim: { userId: 'b', until: earlier } }, { userId: 'a', version: 3 }, now)).toEqual({ ok: true });
  });

  it('lets the writer confirm past a change or a claim', () => {
    expect(guardDecision({ version: 9, claim: { userId: 'b', until: later } }, { userId: 'a', version: 3, force: true }, now)).toEqual({ ok: true });
  });

  it('never lets two sends run at once, even when forced', () => {
    expect(guardDecision({ version: 3, sendLock: { key: 'k', until: later } }, { userId: 'a', version: 3, force: true }, now)).toMatchObject({ ok: false, reason: 'sending' });
    expect(guardDecision({ version: 3, sendLock: { key: 'k', until: earlier } }, { userId: 'a', version: 3 }, now)).toEqual({ ok: true });
  });

  it('reports whose claim is live', () => {
    expect(liveClaim({ version: 0, claim: { userId: 'b', until: later } }, now)).toBe('b');
    expect(liveClaim({ version: 0, claim: { userId: 'b', until: earlier } }, now)).toBeNull();
    expect(liveClaim({ version: 0 }, now)).toBeNull();
  });

  it('accepts only well-formed send keys', () => {
    expect(validIdempotencyKey('3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90')).toBe(true);
    expect(validIdempotencyKey('short')).toBe(false);
    expect(validIdempotencyKey('has spaces in it and more')).toBe(false);
    expect(validIdempotencyKey(42)).toBe(false);
  });
});
