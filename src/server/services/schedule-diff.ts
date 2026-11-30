import { randomUUID } from 'node:crypto';
import type { DraftItem, Lesson } from '@/domain/types';
import { dateKey } from '@/domain/dates';
import { teacherIdentity, teacherName, type TeacherNameResolver } from '@/domain/teachers';

const normalized = (value: string) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[\s.,]+/g, '').trim();
const sameSubject = (a: Lesson, b: Lesson) => a.groupId === b.groupId && normalized(a.subject) === normalized(b.subject);
const sameIdentity = (a: Lesson, b: Lesson, resolve: TeacherNameResolver) => sameSubject(a, b) && teacherIdentity(a.teacher, resolve) === teacherIdentity(b.teacher, resolve);

export function scheduleChangeKind(before: Lesson, after: Lesson, resolve: TeacherNameResolver = teacherName): string {
  if (before.status !== after.status) return after.status === 'cancelled' ? 'cancelled' : 'restored';
  if (before.startsAt !== after.startsAt || before.endsAt !== after.endsAt) return 'time_changed';
  if (before.subject !== after.subject) return 'subject_changed';
  if (teacherIdentity(before.teacher, resolve) !== teacherIdentity(after.teacher, resolve)) return 'teacher_changed';
  if (before.deliveryMode !== after.deliveryMode) return after.deliveryMode === 'remote' ? 'remote' : 'onsite';
  if (before.room !== after.room) return 'room_changed';
  if (before.lessonType !== after.lessonType) return 'type_changed';
  return 'unchanged';
}

export function buildScheduleDiff(previous: Lesson[], incoming: (Lesson & { reviewReason?: string })[], resolve: TeacherNameResolver = teacherName): DraftItem[] {
  const remaining = new Set(previous);
  const matches = new Map<Lesson, Lesson>();
  const phases = [
    (a: Lesson, b: Lesson) => sameIdentity(a, b, resolve) && a.startsAt === b.startsAt,
    (a: Lesson, b: Lesson) => sameSubject(a, b) && a.startsAt === b.startsAt,
    (a: Lesson, b: Lesson) => sameIdentity(a, b, resolve) && dateKey(a.startsAt) === dateKey(b.startsAt),
    (a: Lesson, b: Lesson) => sameIdentity(a, b, resolve),
    (a: Lesson, b: Lesson) => sameSubject(a, b) && dateKey(a.startsAt) === dateKey(b.startsAt),
  ];
  // Only mutual unique matches retain an ID. Repeated subjects are never linked by position alone.
  for (const predicate of phases) {
    for (const after of incoming) {
      if (matches.has(after)) continue;
      const candidates = [...remaining].filter(before => predicate(before, after));
      if (candidates.length !== 1) continue;
      const before = candidates[0];
      if (incoming.filter(other => !matches.has(other) && predicate(before, other)).length !== 1) continue;
      matches.set(after, before); remaining.delete(before);
    }
  }
  const items = incoming.map(after => {
    const before = matches.get(after) || null;
    const ambiguity = !before && [...remaining].some(old => sameSubject(old, after));
    const reviewReason = after.reviewReason || (ambiguity ? 'В прежнем расписании несколько похожих пар. Новая пара будет создана отдельно; прежние записи сохранятся у прежних занятий.' : before && (before.startsAt !== after.startsAt || before.endsAt !== after.endsAt) ? 'Проверьте перенос времени. Личные записи останутся у этой пары.' : undefined);
    const lesson: Lesson = { ...after, id: before?.id || after.id };
    return { id: randomUUID(), lessonId: lesson.id, groupId: lesson.groupId, before, after: lesson, kind: before ? scheduleChangeKind(before, lesson, resolve) : 'added', requiresReview: Boolean(reviewReason), confirmed: !reviewReason, ...(reviewReason ? { reviewReason } : {}) };
  });
  for (const before of remaining) {
    items.push({
      id: randomUUID(), lessonId: before.id, groupId: before.groupId, before, after: before,
      kind: 'removed', requiresReview: true, confirmed: false,
      reviewReason: 'Этой пары нет в новом расписании. Она исчезнет из недели, а заметки и отметки сохранятся.',
    });
  }
  return items.sort((a, b) => a.groupId.localeCompare(b.groupId) || a.after.startsAt - b.after.startsAt);
}
