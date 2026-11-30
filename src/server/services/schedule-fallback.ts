import { randomUUID } from 'node:crypto';
import type { Client, Transaction } from '@libsql/client';
import type { Lesson, ScheduleSource } from '@/domain/types';
import { collegeWeekType, SPO_BELL_TIMES } from '@/domain/college-schedule';
import { clock, dateKey, dayIndex } from '@/domain/dates';
import { getClient } from '../db';
import { validateWeek } from '../validation';
import { lessonFromRow, templateLessons, type StoredDraft } from './import';
import { buildScheduleDiff } from './schedule-diff';
import { readTeacherResolver } from './teacher-directory';

type Executor = Pick<Client, 'execute'> | Pick<Transaction, 'execute'>;

async function source(executor: Executor, groupId: string, week: string) {
  const result = await executor.execute({
    sql: 'SELECT * FROM schedule_week_sources WHERE group_id = ? AND week_start = ?',
    args: [groupId, week],
  });
  return result.rows[0];
}

async function latestPdf(executor: Executor, groupId: string, week: string) {
  const result = await executor.execute({
    sql: `SELECT s.*, d.data_json FROM schedule_week_sources s
      JOIN schedule_weeks w ON w.group_id = s.group_id AND w.week_start = s.week_start
      JOIN import_drafts d ON d.id = s.draft_id
      WHERE s.group_id = ? AND s.week_start <= ? AND s.mode = 'pdf'
        AND w.published = 1 AND d.state = 'published'
      ORDER BY s.week_start DESC LIMIT 1`,
    args: [groupId, week],
  });
  return result.rows[0];
}

/** Hide a withdrawn publication while retaining IDs, history and personal records. */
export async function archiveWeek(tx: Transaction, groupId: string, week: string, now: number): Promise<void> {
  await tx.execute({sql:"INSERT INTO lesson_archives (lesson_id,reason,created_at) SELECT id,'withdrawn',? FROM lessons WHERE group_id=? AND week_start=? ON CONFLICT(lesson_id) DO NOTHING",args:[now,groupId,week]});
  await tx.execute({sql:"INSERT INTO change_archives (change_id,reason,created_at) SELECT c.id,'withdrawn',? FROM schedule_changes c JOIN lessons l ON l.id=c.lesson_id WHERE l.group_id=? AND l.week_start=? ON CONFLICT(change_id) DO NOTHING",args:[now,groupId,week]});
  await tx.execute({sql:'UPDATE schedule_weeks SET published=0,version=version+1,updated_at=? WHERE group_id=? AND week_start=?',args:[now,groupId,week]});
  await tx.execute({sql:'DELETE FROM schedule_week_sources WHERE group_id=? AND week_start=?',args:[groupId,week]});
  await tx.execute({sql:'DELETE FROM schedule_manual_weeks WHERE group_id=? AND week_start=?',args:[groupId,week]});
}

/** Shared reconciliation runs under the caller's write lock, including schedule withdrawal. */
export async function reconcileSchedule(tx: Transaction, groupId: string, week: string): Promise<void> {
  if((await tx.execute({sql:'SELECT 1 FROM schedule_manual_weeks WHERE group_id=? AND week_start=?',args:[groupId,week]})).rows.length) return;
  if((await tx.execute({sql:'SELECT 1 FROM schedule_week_withdrawals WHERE group_id=? AND week_start=?',args:[groupId,week]})).rows.length) return;
  const current=await source(tx,groupId,week);
  if(current?.mode==='pdf') return;
  const latest=await latestPdf(tx,groupId,week);
  if(!latest) { if(current?.mode==='carryover') await archiveWeek(tx,groupId,week,Date.now()); return; }
  if(current?.mode==='carryover'&&current.draft_id===latest.draft_id) return;
  const stored=JSON.parse(String(latest.data_json)) as StoredDraft;
  if(!stored.template||!stored.options) return;
  const weekType=collegeWeekType(week);
  if(!weekType&&stored.template.lessons.some(item=>item.groupId===groupId&&item.weekType!=='both')) return;
  const resolve=await readTeacherResolver(tx);
  const incoming=templateLessons(stored.template,week,{...stored.options,weekType:weekType??stored.options.weekType},groupId,resolve);
  const existing=await tx.execute({sql:"SELECT * FROM lessons l WHERE group_id=? AND week_start=? AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id AND a.reason IN ('demo','pdf_removed'))",args:[groupId,week]});
  const items=buildScheduleDiff(existing.rows.map(lessonFromRow),incoming,resolve),now=Date.now();
  await tx.execute({sql:'INSERT INTO schedule_weeks (id,group_id,week_start,published,version,updated_at) VALUES (?,?,?,1,1,?) ON CONFLICT(group_id,week_start) DO UPDATE SET published=1,version=version+1,updated_at=excluded.updated_at',args:[randomUUID(),groupId,week,now]});
  for(const item of items) {
    if (item.kind === 'removed') {
      await tx.execute({
        sql: "INSERT INTO lesson_archives (lesson_id,reason,created_at) VALUES (?,'pdf_removed',?) ON CONFLICT(lesson_id) DO UPDATE SET reason=excluded.reason,created_at=excluded.created_at",
        args: [item.lessonId, now],
      });
      continue;
    }
    const lesson=item.after;
    if(lesson.status==='scheduled') await tx.execute({sql:"DELETE FROM lesson_archives WHERE lesson_id=? AND reason='withdrawn'",args:[lesson.id]});
    if(item.kind==='unchanged') continue;
    if(item.before) await tx.execute({sql:'UPDATE lessons SET starts_at=?,ends_at=?,subject=?,teacher=?,room=?,lesson_type=?,status=?,delivery_mode=?,updated_at=? WHERE id=? AND group_id=? AND week_start=?',args:[lesson.startsAt,lesson.endsAt,lesson.subject,lesson.teacher,lesson.room,lesson.lessonType,lesson.status,lesson.deliveryMode,now,lesson.id,groupId,week]});
    else await tx.execute({sql:'INSERT INTO lessons (id,group_id,week_start,starts_at,ends_at,subject,teacher,room,lesson_type,status,delivery_mode,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',args:[lesson.id,groupId,week,lesson.startsAt,lesson.endsAt,lesson.subject,lesson.teacher,lesson.room,lesson.lessonType,lesson.status,lesson.deliveryMode,now,now]});
  }
  await tx.execute({sql:"INSERT INTO schedule_week_sources (group_id,week_start,mode,source_week_start,draft_id,file_name,week_type) VALUES (?,?,'carryover',?,?,?,?) ON CONFLICT(group_id,week_start) DO UPDATE SET mode='carryover',source_week_start=excluded.source_week_start,draft_id=excluded.draft_id,file_name=excluded.file_name,week_type=excluded.week_type",args:[groupId,week,latest.week_start,latest.draft_id,latest.file_name,weekType]});
}

/** A manually published week wins. Otherwise repeat the latest PDF template using this week's parity. */
export class ScheduleFallbackService {
  constructor(private readonly client?: Client) {}
  private connection() { return this.client ?? getClient(); }

  async ensure(groupId: string, week: string): Promise<void> {
    validateWeek(week);
    const transaction = await this.connection().transaction('write');
    try { await reconcileSchedule(transaction, groupId, week); await transaction.commit(); }
    catch(error) { if(!transaction.closed) await transaction.rollback(); throw error; }
    finally { transaction.close(); }
  }
  async getSource(groupId: string, week: string): Promise<ScheduleSource | undefined> {
    const row = await source(this.connection(), groupId, week);
    if (!row) return undefined;
    return {
      mode: row.mode === 'pdf' ? 'pdf' : 'carryover', sourceWeekStart: String(row.source_week_start),
      fileName: row.file_name == null ? null : String(row.file_name),
      weekType: row.week_type === 'upper' || row.week_type === 'lower' ? row.week_type : null,
    };
  }

  async numberLessons(groupId: string, week: string, lessons: Lesson[]): Promise<Lesson[]> {
    const result = await this.connection().execute({
      sql: `SELECT d.data_json FROM schedule_week_sources s JOIN import_drafts d ON d.id=s.draft_id
        WHERE s.group_id=? AND s.week_start=?`, args: [groupId, week],
    });
    const stored = result.rows[0] ? JSON.parse(String(result.rows[0].data_json)) as StoredDraft : undefined;
    const bellTimes = stored?.options?.bellTimes ?? SPO_BELL_TIMES;
    const minute = (timestamp: number) => { const [hour, minute] = clock(timestamp).split(':').map(Number); return hour * 60 + minute; };
    return lessons.map(lesson => {
      const bells = dayIndex(dateKey(lesson.startsAt)) === 5 ? bellTimes.saturday : bellTimes.weekdays;
      const bell = bells.find(bell => bell.startMinute === minute(lesson.startsAt) && bell.endMinute === minute(lesson.endsAt));
      return bell ? { ...lesson, slot: bell.slot } : lesson;
    });
  }
}

export const scheduleFallbackService = new ScheduleFallbackService();
