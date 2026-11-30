/** Current connection health is separate from the historical result of a scan. */
export interface ScanHealthInput {
  lastScanAt?: Date | null;
  lastScanOk?: boolean | null;
  lastScanError?: string | null;
  lastScanNeedsReauth?: boolean | null;
}

export interface ScanMailboxHealth {
  status?: string | null;
  connectedAt?: Date | null;
}

/** Recognize only errors emitted by our Gmail client for scans saved before the typed flag existed. */
function wasConnectionFailure(scan: ScanHealthInput): boolean {
  if (typeof scan.lastScanNeedsReauth === 'boolean') return scan.lastScanNeedsReauth;
  return /^(?:Google access was revoked or expired\b|Google refused access \((?:unauthorized_client|admin_policy_enforced)\)|Gmail access was not granted\.|This mailbox needs to be connected again\.)/.test(scan.lastScanError ?? '');
}

/** Reconnecting resolves the auth blocker, but never pretends a scan has succeeded. */
export function scanRecoveredAfterReconnect(scan: ScanHealthInput, mailbox: ScanMailboxHealth | undefined): boolean {
  return scan.lastScanOk === false && wasConnectionFailure(scan)
    && mailbox?.status === 'connected' && !!scan.lastScanAt && !!mailbox.connectedAt
    && mailbox.connectedAt.getTime() > scan.lastScanAt.getTime();
}
