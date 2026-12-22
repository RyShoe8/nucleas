import crypto from 'crypto';

/** An unguessable token for a link sent by email. */
export const randomToken = (): string => crypto.randomBytes(32).toString('hex');
