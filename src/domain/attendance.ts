import type { AttendanceReport, Lesson } from './types';
import { dateKey } from './dates';

export function attendanceStats(lessons: Lesson[], month: string, now = Date.now()): AttendanceReport {
  const eligible = lessons.filter(lesson =>
    lesson.status !== 'cancelled'
    && lesson.startsAt <= now
    && dateKey(lesson.startsAt).startsWith(month)
    && (lesson.attendance === 'present' || lesson.attendance === 'absent')
  );
  const present = eligible.filter(lesson => lesson.attendance === 'present').length;
  const absent = eligible.filter(lesson => lesson.attendance === 'absent').length;

  return {
    month,
    present,
    absent,
    percent: eligible.length ? Math.round(present / eligible.length * 100) : null,
    lessons: eligible,
  };
}
