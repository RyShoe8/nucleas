import { describe, expect, it } from 'vitest';
import { isSubmissionInboxError, SUBMISSION_INBOX_ERRORS } from './contact';

describe('isSubmissionInboxError', () => {
    it('recognizes every inbox setup error', () => {
        for (const message of Object.values(SUBMISSION_INBOX_ERRORS)) expect(isSubmissionInboxError(message)).toBe(true);
    });
    it('leaves other errors to the assistant', () => {
        expect(isSubmissionInboxError('The form rejected the category.')).toBe(false);
        expect(isSubmissionInboxError('')).toBe(false);
        expect(isSubmissionInboxError(undefined)).toBe(false);
    });
});
