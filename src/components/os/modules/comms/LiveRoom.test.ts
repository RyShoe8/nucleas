import { describe, expect, it } from 'vitest';
import { mentions } from '@/lib/comms/meetingRoute';

describe('bringing the teammate in', () => {
  it('matches the first name as a word, any case, with or without @', () => {
    expect(mentions('Maya, what do you think?', 'Maya Brooks')).toBe(true);
    expect(mentions('ok @maya go', 'Maya Brooks')).toBe(true);
    expect(mentions('Mayabelle said hi', 'Maya Brooks')).toBe(false);
    expect(mentions('nothing here', 'Maya Brooks')).toBe(false);
  });
});
