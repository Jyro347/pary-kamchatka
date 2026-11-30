import type { Change } from './types';
import { clock, dateKey, formatDate } from './dates';

const moment = (time: number) => `${formatDate(dateKey(time), { day: 'numeric', month: 'short', year: 'numeric' })}, ${clock(time)}`;
export function changeDescription(change: Change): string {
  if (change.kind === 'removed') return 'Убрана из расписания';
  const before = change.before, after = change.after;
  if (!before) return 'Добавлена новая пара';
  const changes: string[] = [];
  if (before.status !== after.status && after.status) changes.push(after.status === 'cancelled' ? 'Пара отменена' : 'Пара восстановлена');
  if (after.subject !== undefined && after.subject !== before.subject) changes.push(`Предмет: ${before.subject || '—'} → ${after.subject}`);
  if (after.teacher !== undefined && after.teacher !== before.teacher) changes.push(`Преподаватель: ${before.teacher || '—'} → ${after.teacher || '—'}`);
  if (typeof before.startsAt === 'number' && typeof after.startsAt === 'number' &&
      (before.startsAt !== after.startsAt || (typeof before.endsAt === 'number' && typeof after.endsAt === 'number' && before.endsAt !== after.endsAt))) {
    const differentDay = dateKey(before.startsAt) !== dateKey(after.startsAt);
    const range = (start: number, end: number | undefined) => `${differentDay ? moment(start) : clock(start)}${typeof end === 'number' ? `–${clock(end)}` : ''}`;
    changes.push(`${differentDay ? 'День и время' : 'Время'}: ${range(before.startsAt, before.endsAt)} → ${range(after.startsAt, after.endsAt)}`);
  }
  if (after.deliveryMode !== undefined && after.deliveryMode !== before.deliveryMode) changes.push(after.deliveryMode === 'remote' ? 'Переведено на дистант' : 'Очное занятие вместо дистанта');
  if (after.room !== undefined && after.room !== before.room) changes.push(`Аудитория: ${before.room || '—'} → ${after.room || '—'}`);
  if (after.lessonType !== undefined && after.lessonType !== before.lessonType) changes.push(`Вид занятия: ${before.lessonType || '—'} → ${after.lessonType || '—'}`);
  return changes.join('. ') || 'Расписание изменено';
}
