import { randomUUID } from 'node:crypto';
import type { Client, InStatement, Transaction } from '@libsql/client';
import type { AdminLessonInput, AdminSchedule, AdminUser, Lesson, ScheduleSource } from '@/domain/types';
import { SPO_BELL_TIMES, type BellSchedule } from '@/domain/college-schedule';
import { addDays, clock, dateKey, dayIndex } from '@/domain/dates';
import { getClient } from '../db';
import { ApiError } from '../errors';
import { adminScheduleQuerySchema, adminScheduleSaveSchema, parse, validateWeek } from '../validation';
import { collegeTimestamp, lessonFromRow, type StoredDraft } from './import';
import { reconcileSchedule } from './schedule-fallback';
import { scheduleChangeKind } from './schedule-diff';
import { withTeacherName, type TeacherNameResolver } from '@/domain/teachers';
import { readTeacherResolver } from './teacher-directory';

type Executor = Pick<Client, 'execute'> | Pick<Transaction, 'execute'>;
const publicSchedule = (schedule: AdminSchedule, resolve: TeacherNameResolver): AdminSchedule => ({ ...schedule, lessons: schedule.lessons.map(lesson => withTeacherName(lesson, resolve)) });

function conflict(): never {
  throw new ApiError('Расписание уже изменилось. Обновите неделю и проверьте изменения перед сохранением.', 409, 'SCHEDULE_CONFLICT');
}

function validateLessonWeek(lesson: AdminLessonInput, week: string): void {
  const start = collegeTimestamp(week, 0, 0), end = collegeTimestamp(addDays(week, 7), 0, 0);
  if (lesson.startsAt < start || lesson.endsAt > end || dateKey(lesson.startsAt) !== dateKey(lesson.endsAt - 1)) {
    throw new ApiError('Пара должна целиком находиться в одном дне выбранной недели по Камчатке (UTC+12).', 400, 'LESSON_WEEK');
  }
  if (dayIndex(dateKey(lesson.startsAt)) === 6) {
    throw new ApiError('Учебное расписание доступно с понедельника по субботу. Выберите учебный день.', 400, 'LESSON_DAY');
  }
  if (lesson.endsAt - lesson.startsAt > 8 * 60 * 60_000) {
    throw new ApiError('Продолжительность пары не может быть больше 8 часов.', 400, 'LESSON_DURATION');
  }
}

async function groupExists(executor: Executor, groupId: string) {
  const row = (await executor.execute({ sql: 'SELECT id,name FROM groups WHERE id=?', args: [groupId] })).rows[0];
  if (!row) throw new ApiError('Учебная группа не найдена.', 404, 'GROUP_NOT_FOUND');
  return { id: String(row.id), name: String(row.name) };
}

async function readSchedule(executor: Executor, groupId: string, week: string): Promise<AdminSchedule> {
  const group = await groupExists(executor, groupId);
  const storedWeek = (await executor.execute({ sql: 'SELECT published,version FROM schedule_weeks WHERE group_id=? AND week_start=?', args: [groupId, week] })).rows[0];
  const published = Boolean(storedWeek?.published);
  const rows = published ? (await executor.execute({ sql: 'SELECT l.* FROM lessons l WHERE group_id=? AND week_start=? AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id) ORDER BY starts_at,id', args: [groupId, week] })).rows : [];
  const sourceRow = (await executor.execute({ sql: 'SELECT s.*,d.data_json FROM schedule_week_sources s LEFT JOIN import_drafts d ON d.id=s.draft_id WHERE s.group_id=? AND s.week_start=?', args: [groupId, week] })).rows[0];
  const manual = (await executor.execute({ sql: 'SELECT 1 FROM schedule_manual_weeks WHERE group_id=? AND week_start=?', args: [groupId, week] })).rows.length > 0;
  let source: ScheduleSource | undefined;
  let bellTimes: BellSchedule = SPO_BELL_TIMES;
  if (sourceRow) {
    source = { mode: sourceRow.mode === 'pdf' ? 'pdf' : 'carryover', sourceWeekStart: String(sourceRow.source_week_start), fileName: sourceRow.file_name == null ? null : String(sourceRow.file_name), weekType: sourceRow.week_type === 'upper' || sourceRow.week_type === 'lower' ? sourceRow.week_type : null };
    if (sourceRow.data_json) {
      const draft = JSON.parse(String(sourceRow.data_json)) as StoredDraft;
      if (draft.options) bellTimes = draft.options.bellTimes;
    }
  }
  const minute = (timestamp: number) => { const [hour, minute] = clock(timestamp).split(':').map(Number); return hour * 60 + minute; };
  const lessons = rows.map(row => {
    const lesson = lessonFromRow(row);
    const bells = dayIndex(dateKey(lesson.startsAt)) === 5 ? bellTimes.saturday : bellTimes.weekdays;
    const slot = bells.find(bell => bell.startMinute === minute(lesson.startsAt) && bell.endMinute === minute(lesson.endsAt))?.slot;
    return slot ? { ...lesson, slot } : lesson;
  });
  return { group, weekStart: week, published, version: Number(storedWeek?.version ?? 0), lessons, manual, bellTimes, ...(source ? { source } : {}) };
}

/** Group timetable administration only. This service never reads personal notes or attendance. */
export class AdminScheduleService {
  constructor(private readonly client?: Client) {}
  private connection(): Client { return this.client ?? getClient(); }

  async users(): Promise<{ users: AdminUser[] }> {
    const result = await this.connection().execute('SELECT id,login,group_id,created_at FROM users ORDER BY created_at,id');
    return { users: result.rows.map(row => ({ id: String(row.id), login: String(row.login), groupId: String(row.group_id), createdAt: Number(row.created_at) })) };
  }

  async get(groupId: string, week: string): Promise<AdminSchedule> {
    parse(adminScheduleQuerySchema, { groupId, weekStart: week }); validateWeek(week);
    const tx = await this.connection().transaction('write');
    try {
      await groupExists(tx, groupId);
      await reconcileSchedule(tx, groupId, week);
      const result = await readSchedule(tx, groupId, week);
      const resolve = await readTeacherResolver(tx);
      await tx.commit(); return publicSchedule(result, resolve);
    } catch (error) { if (!tx.closed) await tx.rollback(); throw error; }
    finally { tx.close(); }
  }

  async save(administratorId: string, input: unknown): Promise<AdminSchedule> {
    const data = parse(adminScheduleSaveSchema, input); validateWeek(data.weekStart);
    data.changes.forEach(lesson => validateLessonWeek(lesson, data.weekStart));
    const ids = data.changes.flatMap(lesson => lesson.id ? [lesson.id] : []);
    if (new Set(ids).size !== ids.length) throw new ApiError('Одна пара не может быть изменена дважды в одном запросе.');
    const tx = await this.connection().transaction('write');
    try {
      // Recheck the role inside the write lock, including a concurrent account change.
      const actor = (await tx.execute({ sql: 'SELECT role FROM users WHERE id=?', args: [administratorId] })).rows[0];
      if (actor?.role !== 'admin') throw new ApiError('Этот раздел доступен только администратору.', 403, 'FORBIDDEN');
      await groupExists(tx, data.groupId);
      await reconcileSchedule(tx, data.groupId, data.weekStart);
      const current = await readSchedule(tx, data.groupId, data.weekStart);
      const resolve = await readTeacherResolver(tx);
      if (current.version !== data.version) conflict();
      const now = Date.now();
      const previous = new Map(current.lessons.map(lesson => [lesson.id, lesson]));
      const updated = data.changes.map(input => {
        const before = input.id ? previous.get(input.id) : undefined;
        if (input.id && !before) throw new ApiError('Пара не относится к выбранной группе и неделе. Обновите расписание.', 409, 'LESSON_SCOPE');
        const after: Lesson = { ...input, id: before?.id ?? randomUUID(), groupId: data.groupId, room: input.room || null, lessonType: input.lessonType || null, updatedAt: now };
        return { before, after, kind: before ? scheduleChangeKind(before, after, resolve) : 'added' };
      });
      const changed = updated.filter(item => item.kind !== 'unchanged');
      if (!changed.length) { await tx.commit(); return publicSchedule(current, resolve); }
      const resulting = new Map(previous);
      updated.forEach(item => resulting.set(item.after.id, item.after));
      // Validate the resulting batch, so swapping two time slots is atomic. Existing PDF overlaps
      // do not block a teacher/room correction; a new, moved or restored lesson cannot overlap.
      for (const item of changed) {
        if (item.after.status !== 'scheduled' || (item.before?.status === 'scheduled' && item.before.startsAt === item.after.startsAt && item.before.endsAt === item.after.endsAt)) continue;
        if ([...resulting.values()].some(peer => peer.id !== item.after.id && peer.status === 'scheduled' && item.after.startsAt < peer.endsAt && item.after.endsAt > peer.startsAt)) {
          throw new ApiError('В это время у группы уже есть пара. Выберите свободное время или отмените пересекающуюся пару.', 409, 'LESSON_OVERLAP');
        }
      }
      await tx.execute({ sql: 'INSERT INTO schedule_weeks (id,group_id,week_start,published,version,updated_at) VALUES (?,?,?,1,1,?) ON CONFLICT(group_id,week_start) DO UPDATE SET published=1,version=version+1,updated_at=excluded.updated_at', args: [randomUUID(), data.groupId, data.weekStart, now] });
      const writes: InStatement[] = [], checkedUpdates: number[] = [];
      for (const item of changed) {
        const lesson = item.after;
        if (item.before) {
          checkedUpdates.push(writes.length);
          writes.push({ sql: 'UPDATE lessons SET starts_at=?,ends_at=?,subject=?,teacher=?,room=?,lesson_type=?,status=?,delivery_mode=?,updated_at=? WHERE id=? AND group_id=? AND week_start=?', args: [lesson.startsAt, lesson.endsAt, lesson.subject, lesson.teacher, lesson.room, lesson.lessonType, lesson.status, lesson.deliveryMode, now, lesson.id, data.groupId, data.weekStart] });
        } else {
          writes.push({ sql: 'INSERT INTO lessons (id,group_id,week_start,starts_at,ends_at,subject,teacher,room,lesson_type,status,delivery_mode,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', args: [lesson.id, data.groupId, data.weekStart, lesson.startsAt, lesson.endsAt, lesson.subject, lesson.teacher, lesson.room, lesson.lessonType, lesson.status, lesson.deliveryMode, now, now] });
        }
        writes.push({ sql: 'INSERT INTO schedule_changes (id,lesson_id,group_id,kind,before_json,after_json,published_at) VALUES (?,?,?,?,?,?,?)', args: [randomUUID(), lesson.id, data.groupId, item.kind, item.before ? JSON.stringify(item.before) : null, JSON.stringify(lesson), now] });
      }
      const written = await tx.batch(writes);
      if (checkedUpdates.some(index => written[index].rowsAffected !== 1)) conflict();
      await tx.execute({ sql: 'INSERT INTO schedule_manual_weeks (group_id,week_start,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(group_id,week_start) DO UPDATE SET updated_by=excluded.updated_by,updated_at=excluded.updated_at', args: [data.groupId, data.weekStart, administratorId, now] });
      await tx.execute({ sql: 'DELETE FROM schedule_week_withdrawals WHERE group_id=? AND week_start=?', args: [data.groupId, data.weekStart] });
      const result = await readSchedule(tx, data.groupId, data.weekStart);
      await tx.commit(); return publicSchedule(result, resolve);
    } catch (error) { if (!tx.closed) await tx.rollback(); throw error; }
    finally { tx.close(); }
  }
}

const adminScheduleService = new AdminScheduleService();
export const listAdminUsers = () => adminScheduleService.users();
export const getAdminSchedule = (groupId: string, week: string) => adminScheduleService.get(groupId, week);
export const saveAdminSchedule = (administratorId: string, input: unknown) => adminScheduleService.save(administratorId, input);
