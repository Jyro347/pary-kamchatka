import { addDays, clock, dateKey, dayIndex, formatDate } from './dates';
import type { Change, Lesson, Schedule, ScheduleOverview } from './types';
import { changeDescription } from './schedule-changes';

export const CAT_PUBLICATION_EVENT = 'pary-cat-publication';

export const catQuestions = [
  { id: 'current', label: 'Когда закончится текущая пара?' },
  { id: 'next', label: 'Какая следующая пара?' },
  { id: 'tomorrow-count', label: 'Сколько завтра пар?' },
  { id: 'tomorrow-first', label: 'Какая завтра первая пара?' },
  { id: 'month', label: 'Сколько пар было за месяц?' },
  { id: 'changes', label: 'Какие были изменения?' },
] as const;

export type CatQuestion = typeof catQuestions[number]['id'] | 'today-count' | 'today-first' | 'today-last' | 'today-list' | 'tomorrow-last' | 'tomorrow-list';

export function recognizeCatQuestion(text: string): CatQuestion | null {
  const question = ` ${text.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  if (/ изменен| поменял| изменил| перенес| отменил| что нов/.test(question)) return 'changes';
  if (/ месяц/.test(question) && / пар| занят| посещ| сколько/.test(question)) return 'month';
  if (/ (послезавтра|вчера|позавчера|понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье|послезавтраш\p{L}*) |\d/u.test(question)) return null;
  const day = / завтра | завтрашн/.test(question) ? 'tomorrow' : / сегодня | сегодняшн/.test(question) ? 'today' : null;
  if (/ (текущ\p{L}*|сейчас) /u.test(question) && day !== 'tomorrow') return 'current';
  if (/ следующ| ближайш| потом /.test(question) && !day) return 'next';
  const asksEnd = / (зак[ао]н\p{L}*|конец|до скольки) /u.test(question);
  if (!day) return asksEnd ? 'current' : null;
  if (/ перв| нач[аин]| с чего /.test(question)) return `${day}-first`;
  if (asksEnd || / последн/.test(question)) return `${day}-last`;
  if (/ во сколько /.test(question)) return `${day}-first`;
  if (/ сколько | число пар | количество /.test(question)) return `${day}-count`;
  if (/ пар| занят| расписан| урок/.test(question)) return `${day}-list`;
  return null;
}

function orderedLessons(lessons: Lesson[]): Lesson[] {
  return lessons.filter(lesson => lesson.status === 'scheduled')
    .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt);
}

function lessonStart(lesson: Lesson): string {
  const place = lesson.deliveryMode === 'remote' ? 'дистант' : lesson.room ? `аудитория ${lesson.room}` : null;
  return `«${lesson.subject}» в ${clock(lesson.startsAt)}${place ? `, ${place}` : ''}.`;
}

export function answerNextLesson(overview: ScheduleOverview): string {
  const next = orderedLessons(overview.lessons).find(lesson => lesson.startsAt > overview.serverNow);
  if (!next) return overview.horizonPublished
    ? 'В расписании на эту и следующую недели больше нет пар.'
    : 'В опубликованном расписании пока нет следующей пары.';
  const today = dateKey(overview.serverNow), date = dateKey(next.startsAt);
  const day = date === today ? 'Сегодня' : date === addDays(today, 1) ? 'Завтра' : formatDate(date);
  return `${day} — ${lessonStart(next)}`;
}

export function answerChanges(changes: Change[], publication = false): string {
  if (!changes.length) return 'Изменений расписания для твоей группы пока нет.';
  const title = publication ? 'В этой версии расписания' : 'Последние изменения твоей группы';
  const items = changes.slice(0, 5).map(change => {
    const time = change.after.startsAt ?? change.before?.startsAt;
    return `• ${change.after.subject || change.subject}${time === undefined ? '' : `, ${formatDate(dateKey(time))}`} — ${changeDescription(change)}`;
  });
  return `${title}\n${items.join('\n')}${changes.length > items.length ? '\nПолный список — в истории расписания.' : ''}`;
}

export function answerDayQuestion(question: Exclude<CatQuestion, 'next' | 'month' | 'changes'>, schedule: Schedule): string {
  const current = question === 'current';
  const tomorrow = question.startsWith('tomorrow-');
  const today = dateKey(schedule.serverNow), day = tomorrow ? addDays(today, 1) : today;
  const label = tomorrow ? 'Завтра' : 'Сегодня';
  if (dayIndex(day) === 6) return `${label} воскресенье, пар нет.`;
  if (!schedule.published) return `Расписание на ${label.toLowerCase()} пока не опубликовано.`;
  const lessons = orderedLessons(schedule.lessons).filter(lesson => dateKey(lesson.startsAt) === day);
  if (current) {
    const active = lessons.find(lesson => lesson.startsAt <= schedule.serverNow && schedule.serverNow < lesson.endsAt);
    if (active) return `Сейчас идёт «${active.subject}». Пара закончится в ${clock(active.endsAt)}.`;
    return lessons.length ? 'Сейчас пары нет.' : 'Сегодня пар нет.';
  }
  if (!lessons.length) return `${label} пар нет.`;
  if (question.endsWith('-first')) return `Первая пара ${label.toLowerCase()} — ${lessonStart(lessons[0])}`;
  if (question.endsWith('-last')) {
    const last = lessons.at(-1)!;
    return `${label} последняя пара — «${last.subject}», она закончится в ${clock(last.endsAt)}.`;
  }
  if (question.endsWith('-list')) return `${label}:\n${lessons.map(lessonStart).join('\n')}`;
  const form = new Intl.PluralRules('ru').select(lessons.length);
  return `${label} ${lessons.length} ${form === 'one' ? 'пара' : form === 'few' ? 'пары' : 'пар'}.`;
}
