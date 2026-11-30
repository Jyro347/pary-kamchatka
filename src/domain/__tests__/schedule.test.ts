import { describe, expect, it } from 'vitest';
import { addDays, dateKey, dayIndex, weekStart, temporalStatus } from '../dates';
import { catStage, CAT_MAX_FEEDINGS } from '../cat-progress';
import { changeDescription } from '../schedule-changes';

describe('UTC+12 dates domain', () => {
  it('computes Monday weekStart and dayIndex correctly', () => {
    expect(dayIndex('2026-11-23')).toBe(0); // Monday
    expect(dayIndex('2026-11-28')).toBe(5); // Saturday
    expect(weekStart('2026-11-28')).toBe('2026-11-23');
    expect(addDays('2026-11-23', 5)).toBe('2026-11-28');
  });

  it('formats dateKey in Etc/GMT-12', () => {
    const utcMidnight = Date.UTC(2026, 10, 23, 0, 0, 0); // 12:00 in UTC+12
    expect(dateKey(utcMidnight)).toBe('2026-11-23');
  });

  it('computes temporalStatus for active, upcoming, and cancelled lessons', () => {
    const now = Date.UTC(2026, 10, 23, 0, 0, 0);
    expect(temporalStatus({ startsAt: now - 1000, endsAt: now + 60_000, status: 'scheduled' }, now)).toBe('Сейчас');
    expect(temporalStatus({ startsAt: now + 15 * 60_000, endsAt: now + 90 * 60_000, status: 'scheduled' }, now)).toBe('Через 15 мин');
    expect(temporalStatus({ startsAt: now - 1000, endsAt: now + 60_000, status: 'cancelled' }, now)).toBeNull();
  });
});

describe('catProgress domain', () => {
  it('returns expected growth stages', () => {
    expect(catStage(0).id).toBe('kitten');
    expect(catStage(25).id).toBe('young');
    expect(catStage(60).id).toBe('grown');
    expect(catStage(CAT_MAX_FEEDINGS).id).toBe('adult');
  });
});

describe('scheduleChanges domain', () => {
  it('describes cancelled lesson', () => {
    const text = changeDescription({
      id: 'c1',
      lessonId: 'l1',
      groupId: 'g1',
      kind: 'cancelled',
      before: { status: 'scheduled' },
      after: { status: 'cancelled' },
      publishedAt: Date.now(),
      subject: 'Математика',
    });
    expect(text).toContain('отменена');
  });
});
