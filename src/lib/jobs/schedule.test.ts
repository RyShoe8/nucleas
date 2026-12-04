import { describe, expect, it } from 'vitest';
import { nextScheduledAt, insideWorkWindow, goalPeriod } from './schedule';
import { signatureOutreachDesign } from './templates/signatureOutreach';

describe('nextScheduledAt', () => {
  it('runs Tailnote at 9 Central on Monday, Wednesday and Friday across the fall clock change', () => {
    let cursor = new Date('2026-10-29T00:00:00Z');
    for (const expected of ['2026-10-30T14:00:00.000Z', '2026-11-02T15:00:00.000Z', '2026-11-04T15:00:00.000Z', '2026-11-06T15:00:00.000Z']) {
      cursor = nextScheduledAt(signatureOutreachDesign().schedule, cursor)!;
      expect(cursor.toISOString()).toBe(expected);
    }
  });
  it('draws a fresh daytime time every 21 local days, including the DST transition', () => {
    const schedule = { kind: 'daily' as const, everyDays: 21, anchorDate: '2026-10-20', timezone: 'America/Chicago', randomWindow: { startHour: 9, endHour: 19 } };
    const earliest = nextScheduledAt(schedule, new Date('2026-10-20T16:30:10.112Z'), () => 0)!;
    expect(earliest.toISOString()).toBe('2026-11-10T15:00:00.000Z');
    expect(nextScheduledAt(schedule, new Date('2026-10-20T16:30:10.112Z'), () => 0.999999)?.toISOString()).toBe('2026-11-11T01:00:00.000Z');
    expect(nextScheduledAt(schedule, earliest, () => 0.5)?.toISOString()).toBe('2026-12-01T20:00:00.000Z');
  });
  it('uses the saved local timezone', () => {
    expect(nextScheduledAt({ kind: 'daily', time: '09:00', timezone: 'America/Chicago' }, new Date('2026-09-30T12:00:00Z'))?.toISOString()).toBe('2026-09-30T14:00:00.000Z');
  });

  it('moves to the next day after the local time has passed', () => {
    expect(nextScheduledAt({ kind: 'daily', time: '09:00', timezone: 'America/Chicago' }, new Date('2026-09-30T15:00:00Z'))?.toISOString()).toBe('2026-10-01T14:00:00.000Z');
  });

  it('honors weekly and monthly dates', () => {
    expect(nextScheduledAt({ kind: 'weekly', time: '10:30', timezone: 'UTC', weekday: 1 }, new Date('2026-09-30T00:00:00Z'))?.toISOString()).toBe('2026-10-05T10:30:00.000Z');
    expect(nextScheduledAt({ kind: 'monthly', time: '08:00', timezone: 'UTC', dayOfMonth: 3 }, new Date('2026-09-30T00:00:00Z'))?.toISOString()).toBe('2026-10-03T08:00:00.000Z');
  });

  it('returns null for one-time work', () => {
    expect(nextScheduledAt({ kind: 'once' }, new Date())).toBeNull();
  });
});


describe('goal work windows', () => {
  const schedule = {kind:'goal' as const, timezone:'America/Chicago', goal:{quantity:5,period:'week' as const},workWindow:{weekdays:[1,2,3,4,5],start:'10:00',end:'16:00'}};
  it('paces one outcome per working day and excludes weekends and closing time', () => {
    expect(goalPeriod(schedule,new Date('2026-12-07T16:00:00Z')).due).toBe(1);
    expect(goalPeriod(schedule,new Date('2026-12-09T16:00:00Z')).due).toBe(3);
    expect(insideWorkWindow(schedule,new Date('2026-12-07T22:00:00Z'))).toBe(false);
    expect(insideWorkWindow(schedule,new Date('2026-12-12T16:00:00Z'))).toBe(false);
    expect(nextScheduledAt(schedule,new Date('2026-12-11T22:00:00Z'))?.toISOString()).toBe('2026-12-14T16:00:00.000Z');
  });
  it('uses calendar boundaries in the saved timezone, including daylight saving', () => {
    const period=goalPeriod(schedule,new Date('2026-11-01T17:00:00Z'));
    expect(period.start.toISOString()).toBe('2026-10-26T05:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-11-02T06:00:00.000Z');
    const monthly=goalPeriod({...schedule,goal:{quantity:20,period:'month'}},new Date('2027-01-01T05:00:00Z'));
    expect(monthly.start.toISOString()).toBe('2026-12-01T06:00:00.000Z');
    expect(monthly.end.toISOString()).toBe('2027-01-01T06:00:00.000Z');
  });
});
