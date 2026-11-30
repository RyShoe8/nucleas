import { describe, expect, it } from 'vitest';
import { scanRecoveredAfterReconnect } from './scanHealth';

const lastScanAt = new Date('2026-11-30T15:00:00Z');
const mailbox = { status: 'connected', connectedAt: new Date('2026-11-30T15:01:00Z') };
const scan = { lastScanAt, lastScanOk: false, lastScanError: 'Google access was revoked or expired.' };

describe('scan recovery after reconnecting', () => {
  it.each([
    'Google access was revoked or expired.',
    'Google access was revoked or expired (Token has been expired or revoked.).',
    'Google refused access (admin_policy_enforced).',
    'Google refused access (unauthorized_client).',
    'Gmail access was not granted. Connect the mailbox again and approve every permission.',
    'This mailbox needs to be connected again.',
  ])('recovers historical auth failures without changing their saved outcome: %s', lastScanError => {
    expect(scanRecoveredAfterReconnect({ ...scan, lastScanError }, mailbox)).toBe(true);
  });

  it('uses the typed failure flag when present', () => {
    expect(scanRecoveredAfterReconnect({ ...scan, lastScanError: 'New wording', lastScanNeedsReauth: true }, mailbox)).toBe(true);
    expect(scanRecoveredAfterReconnect({ ...scan, lastScanNeedsReauth: false }, mailbox)).toBe(false);
  });

  it('keeps other failures and new authentication failures visible', () => {
    expect(scanRecoveredAfterReconnect({ ...scan, lastScanError: 'Gmail returned 503' }, mailbox)).toBe(false);
    expect(scanRecoveredAfterReconnect(scan, { ...mailbox, connectedAt: lastScanAt })).toBe(false);
    expect(scanRecoveredAfterReconnect(scan, { ...mailbox, connectedAt: new Date(lastScanAt.getTime() - 1000) })).toBe(false);
    expect(scanRecoveredAfterReconnect(scan, { ...mailbox, status: 'needs_reauth' })).toBe(false);
    expect(scanRecoveredAfterReconnect(scan, undefined)).toBe(false);
    expect(scanRecoveredAfterReconnect({ ...scan, lastScanAt: undefined }, mailbox)).toBe(false);
    expect(scanRecoveredAfterReconnect({ ...scan, lastScanOk: true }, mailbox)).toBe(false);
  });
});
