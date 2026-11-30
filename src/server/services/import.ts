import { randomUUID } from 'node:crypto';
import type { Client, InStatement, Row, Transaction } from '@libsql/client';
import type { DraftItem, ImportDraft, Lesson } from '@/domain/types';
import { addDays, clock, dateKey, dayIndex, TIME_ZONE } from '@/domain/dates';
import { getClient } from '../db';
import { ApiError } from '../errors';
import { MAX_PDF_BYTES, minuteClock, type PdfImportOptions } from '@/domain/college-schedule';
import { teacherName, withTeacherName, type TeacherNameResolver } from '@/domain/teachers';
import { readTeacherResolver } from './teacher-directory';
import { parse, pdfImportOptionsSchema } from '../validation';
import { parseSchedulePdf, type ParsedPdfCell, type ParsedPdfSchedule } from './pdf-schedule';
import { buildScheduleDiff } from './schedule-diff';
import { cleanupDemoSchedule } from './demo-cleanup';

/** Shared draft lifecycle. The metadata-only demo adapter remains for regression fixtures. */
export interface ScheduleImportService {
  createDraft(weekStart: string, fileName: string, adminId?: string): Promise<ImportDraft>;
  getDraft(id: string): Promise<ImportDraft>;
  confirmDraft(id: string, confirmedIds: string[]): Promise<ImportDraft>;
  cancelDraft(id: string): Promise<ImportDraft>;
  publishDraft(id: string): Promise<ImportDraft>;
}

type BaseWeek = { groupId: string; version: number; published: boolean | null };
export type StoredDraft = ImportDraft & { fileName: string; baseWeeks: BaseWeek[]; template?: ParsedPdfSchedule; options?: PdfImportOptions };
type Executor = Pick<Client, 'execute'> | Pick<Transaction, 'execute'>;
const UNCHANGED = 'unchanged';

async function publicDraft(stored: StoredDraft, executor: Executor): Promise<ImportDraft> {
  const resolve = await readTeacherResolver(executor);
  return {
    id: stored.id, weekStart: stored.weekStart, state: stored.state,
    items: stored.items.map(item => ({ ...item, before: item.before ? withTeacherName(item.before, resolve) : null, after: withTeacherName(item.after, resolve) })), baseVersions: stored.baseVersions,
    summary: stored.summary, createdAt: stored.createdAt,
    ...(stored.source ? { source: stored.source } : {}),
  };
}

export function lessonFromRow(row: Row): Lesson {
  return {
    id: String(row.id), groupId: String(row.group_id), startsAt: Number(row.starts_at),
    endsAt: Number(row.ends_at), subject: String(row.subject), teacher: String(row.teacher),
    room: row.room == null ? null : String(row.room),
    lessonType: row.lesson_type == null ? null : String(row.lesson_type),
    status: row.status === 'cancelled' ? 'cancelled' : 'scheduled',
    deliveryMode: row.delivery_mode === 'remote' ? 'remote' : 'onsite',
    updatedAt: Number(row.updated_at),
  };
}

function validateInput(weekStart: string, fileName: string): void {
  const date = new Date(`${weekStart}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) ||
      !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== weekStart || dayIndex(weekStart) !== 0) {
    throw new ApiError('Выберите начало учебной недели — понедельник.', 400, 'INVALID_WEEK');
  }
  if (!fileName || fileName.length > 255 || !/\.pdf$/i.test(fileName) || /[\x00-\x1f\\/]/.test(fileName)) {
    throw new ApiError('Выберите PDF-файл с корректным названием.', 400, 'INVALID_IMPORT');
  }
}

/** Convert college wall time into a timestamp, without depending on the server timezone. */
export function collegeTimestamp(date: string, hour: number, minute: number): number {
  const [year, month, day] = date.split('-').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let result = wall;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = Object.fromEntries(formatter.formatToParts(result).map(part => [part.type, part.value]));
    const actual = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day),
      Number(parts.hour), Number(parts.minute), Number(parts.second));
    result -= actual - wall;
  }
  return result;
}

function newLesson(groupId: string, startsAt: number, now: number, index = 0): Lesson {
  const subjects = ['React', 'Основы Linux', 'Английский язык', 'Алгоритмы и структуры данных', 'Node.js'];
  const teachers = ['Алексей Сергеевич Волков', 'Марина Игоревна Соколова', 'Елена Викторовна Кузнецова'];
  return {
    id: randomUUID(), groupId, startsAt, endsAt: startsAt + 90 * 60_000,
    subject: subjects[index % subjects.length], teacher: teachers[index % teachers.length],
    room: String(302 + index % 5), lessonType: index % 2 ? 'Практика' : 'Лекция',
    status: 'scheduled', deliveryMode: 'onsite', updatedAt: now,
  };
}

function asItem(lesson: Lesson, before: Lesson | null, kind: string): DraftItem {
  return {
    id: randomUUID(), lessonId: lesson.id, groupId: lesson.groupId,
    before, after: { ...lesson }, kind, requiresReview: false, confirmed: true,
  };
}

function demoItems(groupIds: string[], lessons: Lesson[], weekStart: string, now: number): DraftItem[] {
  const items = lessons.map(lesson => asItem(lesson, { ...lesson }, UNCHANGED));
  // An absent or intentionally empty week can also receive a complete demo schedule.
  // There are no invented previous values for newly created lessons.
  for (const groupId of groupIds) {
    if (lessons.some(lesson => lesson.groupId === groupId)) continue;
    for (const day of [0, 1, 3, 4, 5]) {
      for (let slot = 0; slot < 2; slot++) {
        const startsAt = collegeTimestamp(addDays(weekStart, day), slot ? 10 : 8, slot ? 20 : 30);
        items.push(asItem(newLesson(groupId, startsAt, now, day + slot), null, 'added'));
      }
    }
  }

  // Spread the illustrative changes over distinct groups whenever possible.
  const existing = items.filter(item => item.before && item.after.status === 'scheduled' && item.after.deliveryMode === 'onsite');
  const firstInGroups = groupIds.map(groupId => existing.find(item => item.groupId === groupId)).filter((item): item is DraftItem => !!item);
  const candidates = [...firstInGroups, ...existing.filter(item => !firstInGroups.includes(item))];
  const [cancelled, moved, room, remote] = candidates;
  if (cancelled) {
    cancelled.kind = 'cancelled';
    cancelled.after = { ...cancelled.after, status: 'cancelled', updatedAt: now };
  }
  if (moved) {
    const peers = items.filter(item => item.groupId === moved.groupId && item.lessonId !== moved.lessonId && item.after.status === 'scheduled');
    const offset = [15, -15, 120, -120].find(minutes => {
      const startsAt = moved.after.startsAt + minutes * 60_000;
      const endsAt = moved.after.endsAt + minutes * 60_000;
      return dateKey(startsAt) === dateKey(moved.after.startsAt) && dateKey(endsAt - 1) === dateKey(startsAt) &&
        !peers.some(item => startsAt < item.after.endsAt && endsAt > item.after.startsAt);
    }) ?? 15;
    moved.kind = 'time_changed';
    moved.after = { ...moved.after, startsAt: moved.after.startsAt + offset * 60_000, endsAt: moved.after.endsAt + offset * 60_000, updatedAt: now };
    moved.requiresReview = true;
    moved.confirmed = false;
  }
  if (room) {
    room.kind = 'room_changed';
    room.after = { ...room.after, room: room.after.room === '408' ? '305' : '408', updatedAt: now };
  }
  if (remote) {
    remote.kind = 'remote';
    remote.after = { ...remote.after, deliveryMode: 'remote', room: null, updatedAt: now };
    remote.requiresReview = true;
    remote.confirmed = false;
  }

  if (groupIds[0] && lessons.length) {
    const groupId = groupIds[0];
    const peers = items.filter(item => item.groupId === groupId && item.after.status === 'scheduled');
    let startsAt: number | undefined;
    for (const day of [5, 4, 3, 2, 1, 0]) {
      for (const [hour, minute] of [[12, 10], [14, 0], [15, 50], [8, 30], [10, 20]]) {
        const candidate = collegeTimestamp(addDays(weekStart, day), hour, minute);
        if (!peers.some(item => candidate < item.after.endsAt && candidate + 90 * 60_000 > item.after.startsAt)) {
          startsAt = candidate;
          break;
        }
      }
      if (startsAt !== undefined) break;
    }
    items.push(asItem(newLesson(groupId, startsAt ?? collegeTimestamp(addDays(weekStart, 5), 17, 40), now), null, 'added'));
  }
  // Sparse or absent source schedules still have exactly two explicit review points.
  const reviews = items.filter(item => item.requiresReview);
  for (const item of [...items.filter(item => item.kind === 'added'), ...items.filter(item => item.kind !== UNCHANGED && !item.requiresReview && item.kind !== 'added')]) {
    if (reviews.length === 2) break;
    item.requiresReview = true;
    item.confirmed = false;
    reviews.push(item);
  }
  return items.sort((a, b) => groupIds.indexOf(a.groupId) - groupIds.indexOf(b.groupId) || a.after.startsAt - b.after.startsAt);
}

async function readStored(executor: Executor, id: string): Promise<StoredDraft> {
  const result = await executor.execute({ sql: 'SELECT state, data_json FROM import_drafts WHERE id = ?', args: [id] });
  if (!result.rows[0]) throw new ApiError('Черновик не найден. Создайте новый предпросмотр.', 404, 'IMPORT_NOT_FOUND');
  const stored = JSON.parse(String(result.rows[0].data_json)) as StoredDraft;
  stored.state = String(result.rows[0].state) as ImportDraft['state'];
  if (stored.template && stored.state === 'review') {
    for (const item of stored.items) {
      if (item.before && item.kind === 'cancelled' && item.reviewReason?.startsWith('Эта пара отсутствует в PDF')) {
        item.kind = 'removed';
        item.after = item.before;
        item.reviewReason = 'Этой пары нет в новом расписании. Она исчезнет из недели, а заметки и отметки сохранятся.';
        item.confirmed = false;
      }
    }
  }
  return stored;
}

function editable(stored: StoredDraft): void {
  if (stored.state === 'published') throw new ApiError('Это расписание уже опубликовано.', 409, 'IMPORT_PUBLISHED');
  if (stored.state === 'cancelled') throw new ApiError('Импорт отменён. Создайте новый предпросмотр.', 409, 'IMPORT_CANCELLED');
}

function conflict(): never {
  throw new ApiError('Расписание изменилось после создания черновика. Обновите предпросмотр и проверьте изменения заново.', 409, 'IMPORT_CONFLICT');
}

export class DemoScheduleImportService implements ScheduleImportService {
  constructor(private readonly client?: Client) {}
  protected connection(): Client { return this.client ?? getClient(); }

  protected async transaction<T>(work: (transaction: Transaction) => Promise<T>): Promise<T> {
    const transaction = await this.connection().transaction('write');
    try {
      const result = await work(transaction);
      await transaction.commit();
      return result;
    } catch (error) {
      if (!transaction.closed) await transaction.rollback();
      throw error;
    } finally {
      transaction.close();
    }
  }

  async createDraft(weekStart: string, fileName: string, adminId?: string): Promise<ImportDraft> {
    validateInput(weekStart, fileName);
    return this.transaction(async transaction => {
      const groupResult = await transaction.execute('SELECT id FROM groups ORDER BY name, id');
      const groupIds = groupResult.rows.map(row => String(row.id));
      if (!groupIds.length) throw new ApiError('Сначала заполните группы командой db:seed.', 409, 'IMPORT_NO_GROUPS');
      const weeks = await transaction.execute({ sql: 'SELECT group_id, version, published FROM schedule_weeks WHERE week_start = ?', args: [weekStart] });
      const selected = await transaction.execute({ sql: 'SELECT * FROM lessons WHERE week_start = ? ORDER BY group_id, starts_at, id', args: [weekStart] });
      const baseWeeks: BaseWeek[] = groupIds.map(groupId => {
        const row = weeks.rows.find(row => row.group_id === groupId);
        return { groupId, version: row ? Number(row.version) : -1, published: row ? Boolean(row.published) : null };
      });
      const now = Date.now();
      const items = demoItems(groupIds, selected.rows.map(lessonFromRow), weekStart, now);
      const stored: StoredDraft = {
        id: randomUUID(), weekStart, state: 'review', items, createdAt: now, fileName, baseWeeks,
        baseVersions: Object.fromEntries(baseWeeks.map(base => [`${base.groupId}:${weekStart}`, base.version])),
        summary: { groups: baseWeeks.length, lessons: items.length, changes: items.filter(item => item.kind !== UNCHANGED).length, review: items.filter(item => item.requiresReview).length },
      };
      await transaction.execute({
        sql: 'INSERT INTO import_drafts (id, week_start, state, data_json, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [stored.id, weekStart, stored.state, JSON.stringify(stored), now, now, adminId ?? null],
      });
      return publicDraft(stored, transaction);
    });
  }

  async getDraft(id: string): Promise<ImportDraft> {
    return publicDraft(await readStored(this.connection(), id), this.connection());
  }

  async confirmDraft(id: string, confirmedIds: string[]): Promise<ImportDraft> {
    return this.transaction(async transaction => {
      const stored = await readStored(transaction, id);
      editable(stored);
      const reviewIds = new Set(stored.items.filter(item => item.requiresReview).map(item => item.id));
      if (confirmedIds.some(itemId => !reviewIds.has(itemId))) throw new ApiError('В подтверждении есть неизвестный пункт.', 400, 'IMPORT_INVALID_REVIEW');
      const confirmed = new Set(confirmedIds);
      stored.items = stored.items.map(item => ({ ...item, confirmed: !item.requiresReview || confirmed.has(item.id) }));
      await transaction.execute({ sql: 'UPDATE import_drafts SET data_json = ?, updated_at = ? WHERE id = ?', args: [JSON.stringify(stored), Date.now(), id] });
      return publicDraft(stored, transaction);
    });
  }

  async cancelDraft(id: string): Promise<ImportDraft> {
    return this.transaction(async transaction => {
      const stored = await readStored(transaction, id);
      if (stored.state === 'cancelled') return publicDraft(stored, transaction);
      editable(stored);
      stored.state = 'cancelled';
      await transaction.execute({ sql: 'UPDATE import_drafts SET state = ?, data_json = ?, updated_at = ? WHERE id = ?', args: [stored.state, JSON.stringify(stored), Date.now(), id] });
      return publicDraft(stored, transaction);
    });
  }

  async publishDraft(id: string): Promise<ImportDraft> {
    return this.transaction(async transaction => {
      const stored = await readStored(transaction, id);
      // This check is inside the same write transaction as the mutations, including repeated requests.
      if (stored.state === 'published') return publicDraft(stored, transaction);
      editable(stored);
      if (stored.items.some(item => item.requiresReview && !item.confirmed)) {
        throw new ApiError('Подтвердите все спорные пункты перед публикацией.', 409, 'IMPORT_REVIEW_REQUIRED');
      }
      const groups = await transaction.execute('SELECT id FROM groups');
      const currentGroupIds = new Set(groups.rows.map(row => String(row.id)));
      if ((!stored.template && currentGroupIds.size !== stored.baseWeeks.length) || stored.baseWeeks.some(base => !currentGroupIds.has(base.groupId))) conflict();
      const weeks = await transaction.execute({ sql: 'SELECT group_id, version, published FROM schedule_weeks WHERE week_start = ?', args: [stored.weekStart] });
      for (const base of stored.baseWeeks) {
        const current = weeks.rows.find(row => row.group_id === base.groupId);
        if ((current ? Number(current.version) : -1) !== base.version || (current ? Boolean(current.published) : null) !== base.published) conflict();
      }
      const now = Date.now();
      if (stored.template) {
        const rows = await transaction.execute({sql:"SELECT * FROM lessons l WHERE week_start = ? AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id AND a.reason IN ('demo','pdf_removed'))",args:[stored.weekStart]});
        const expected = stored.items.filter(item=>item.before);
        const touched = new Set(stored.baseWeeks.map(base=>base.groupId));
        const current = rows.rows.map(lessonFromRow).filter(lesson=>touched.has(lesson.groupId));
        if(current.length!==expected.length || expected.some(item=>!current.some(lesson=>lesson.id===item.lessonId && ['startsAt','endsAt','subject','teacher','room','lessonType','status','deliveryMode','updatedAt'].every(key=>lesson[key as keyof Lesson]===item.before![key as keyof Lesson])))) conflict();
      }
      // Create week rows before lessons, so the composite lesson → week foreign key remains valid.
      const weekWrites: InStatement[] = stored.baseWeeks.map(base => base.version === -1
        ? {
            sql: 'INSERT INTO schedule_weeks (id, group_id, week_start, published, version, updated_at) VALUES (?, ?, ?, 1, 1, ?)',
            args: [randomUUID(), base.groupId, stored.weekStart, now],
          }
        : {
            sql: 'UPDATE schedule_weeks SET published = 1, version = version + 1, updated_at = ? WHERE group_id = ? AND week_start = ? AND version = ?',
            args: [now, base.groupId, stored.weekStart, base.version],
          });
      const weekResults = weekWrites.length ? await transaction.batch(weekWrites) : [];
      if (weekResults.some((result, index) => stored.baseWeeks[index].version !== -1 && result.rowsAffected !== 1)) conflict();

      const lessonWrites: InStatement[] = [];
      const checkedLessonWrites: number[] = [];
      const historyWrites: InStatement[] = [];
      for (const item of stored.items) {
        if (stored.template && item.kind === 'removed') {
          lessonWrites.push({
            sql: "INSERT INTO lesson_archives (lesson_id,reason,created_at) VALUES (?,'pdf_removed',?) ON CONFLICT(lesson_id) DO UPDATE SET reason=excluded.reason,created_at=excluded.created_at",
            args: [item.lessonId, now],
          });
          continue;
        }
        if(stored.template&&item.after.status==='scheduled') lessonWrites.push({sql:"DELETE FROM lesson_archives WHERE lesson_id=? AND reason='withdrawn'",args:[item.lessonId]});
        if (item.kind === UNCHANGED) continue;
        const lesson = item.after;
        if (item.before) {
          checkedLessonWrites.push(lessonWrites.length);
          lessonWrites.push({
            sql: 'UPDATE lessons SET starts_at = ?, ends_at = ?, subject = ?, teacher = ?, room = ?, lesson_type = ?, status = ?, delivery_mode = ?, updated_at = ? WHERE id = ? AND group_id = ? AND week_start = ?',
            args: [lesson.startsAt, lesson.endsAt, lesson.subject, lesson.teacher, lesson.room, lesson.lessonType, lesson.status, lesson.deliveryMode, now, lesson.id, lesson.groupId, stored.weekStart],
          });
        } else {
          lessonWrites.push({
            sql: 'INSERT INTO lessons (id, group_id, week_start, starts_at, ends_at, subject, teacher, room, lesson_type, status, delivery_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            args: [lesson.id, lesson.groupId, stored.weekStart, lesson.startsAt, lesson.endsAt, lesson.subject, lesson.teacher, lesson.room, lesson.lessonType, lesson.status, lesson.deliveryMode, now, now],
          });
        }
        const after = { ...lesson, updatedAt: now };
        historyWrites.push({
          sql: 'INSERT INTO schedule_changes (id, lesson_id, group_id, kind, before_json, after_json, published_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          args: [`import:${id}:${item.id}`, lesson.id, lesson.groupId, item.kind, item.before ? JSON.stringify(item.before) : null, JSON.stringify(after), now],
        });
        item.after = after;
      }
      // Validate updates before adding history, so a missing lesson remains an import conflict.
      // Batches use the same write transaction and avoid a network round trip for every row.
      const lessonResults = lessonWrites.length ? await transaction.batch(lessonWrites) : [];
      if (checkedLessonWrites.some(index => lessonResults[index].rowsAffected !== 1)) conflict();
      stored.state = 'published';
      if (stored.source) {
        for (const base of stored.baseWeeks) {
          historyWrites.push({
            sql: 'DELETE FROM schedule_manual_weeks WHERE group_id=? AND week_start=?',
            args: [base.groupId, stored.weekStart],
          });
          historyWrites.push({
            sql: 'DELETE FROM schedule_week_withdrawals WHERE group_id=? AND week_start=?',
            args: [base.groupId, stored.weekStart],
          });
          historyWrites.push({
            sql: "INSERT INTO schedule_week_sources (group_id,week_start,mode,source_week_start,draft_id,file_name,week_type) VALUES (?,?,'pdf',?,?,?,?) ON CONFLICT(group_id,week_start) DO UPDATE SET mode='pdf',source_week_start=excluded.source_week_start,draft_id=excluded.draft_id,file_name=excluded.file_name,week_type=excluded.week_type",
            args: [base.groupId, stored.weekStart, stored.weekStart, stored.id, stored.source.fileName, stored.source.weekType],
          });
        }
      }
      historyWrites.push({ sql: 'UPDATE import_drafts SET state = ?, data_json = ?, updated_at = ? WHERE id = ? AND state = ?', args: [stored.state, JSON.stringify(stored), now, id, 'review'] });
      await transaction.batch(historyWrites);
      if(stored.template) await cleanupDemoSchedule(transaction,true);
      return publicDraft(stored, transaction);
    });
  }
}

export function templateLessons(template: ParsedPdfSchedule, weekStart: string, options: PdfImportOptions, groupId?: string, resolve: TeacherNameResolver = teacherName): (Lesson & {reviewReason?: string})[] {
  const movedLessons = new Set<string>();
  const saturday = addDays(weekStart, 5);
  return template.lessons.flatMap(item=>{
    if ((groupId && item.groupId !== groupId) || (item.weekType !== 'both' && item.weekType !== options.weekType)) return [];
    const move = item.onsiteMove && item.onsiteMove.date >= weekStart && item.onsiteMove.date <= saturday ? item.onsiteMove : undefined;
    const date = move?.date ?? addDays(weekStart,item.dayIndex);
    const groupEnd = template.groupEndsOn?.[item.groupId];
    if ((groupEnd && date > groupEnd) || (item.startsOn && date < item.startsOn) ||
      (item.endsOn && date > item.endsOn) || (item.onlyOn && date !== item.onlyOn)) return [];
    const bells = date === saturday ? options.bellTimes.saturday : options.bellTimes.weekdays;
    const teacher = resolve(item.teacher);
    const slots = move ? Array.from({length: move.lastSlot - move.firstSlot + 1}, (_, index) => move.firstSlot + index) : [item.slot];
    const deliveryMode = move || item.onsiteDates?.includes(date) ? 'onsite' : item.deliveryMode;
    const reviewReason = item.reviewReason || (move && !item.room ? 'В PDF не указан кабинет для очного переноса' : undefined);
    return slots.flatMap(slot => {
      if (move) {
        const key = JSON.stringify([item.groupId, date, slot, item.subject, teacher, item.room]);
        if (movedLessons.has(key)) return [];
        movedLessons.add(key);
      }
      const bell = bells.find(bell => bell.slot === slot);
      if (!bell) throw new ApiError(`Укажите время ${slot}-й пары для ${date === saturday ? 'субботы' : 'будних дней'}.`,400,'IMPORT_BELLS_REQUIRED');
      return [{id:randomUUID(),groupId:item.groupId,startsAt:collegeTimestamp(date,Math.floor(bell.startMinute/60),bell.startMinute%60),endsAt:collegeTimestamp(date,Math.floor(bell.endMinute/60),bell.endMinute%60),subject:item.subject,teacher,room:item.room,lessonType:item.lessonType,status:item.status,deliveryMode,updatedAt:Date.now(),...(reviewReason?{reviewReason}:{})}];
    });
  });
}

function attachPdfCells(items: DraftItem[], cells: ParsedPdfCell[], options: PdfImportOptions): void {
  for (const item of items) {
    if (!item.requiresReview) continue;
    const day = dayIndex(dateKey(item.after.startsAt));
    const start = clock(item.after.startsAt);
    const bells = day === 5 ? options.bellTimes.saturday : options.bellTimes.weekdays;
    const slot = bells.find(bell => minuteClock(bell.startMinute) === start)?.slot;
    if (slot === undefined) continue;
    const candidates = cells.filter(cell => cell.groupId === item.groupId && cell.dayIndex === day && cell.slot === slot &&
      (cell.weekType === 'both' || cell.weekType === options.weekType));
    const populated = candidates.filter(cell => cell.lines.length > 0);
    // A group can appear on several pages. Prefer the unique populated cell.
    const cell = candidates.length === 1 ? candidates[0] : populated.length === 1 ? populated[0] : undefined;
    if (cell) item.pdfCell = { page: cell.page, bounds: cell.bounds, lines: cell.lines, dayIndex: cell.dayIndex, slot: cell.slot, weekType: cell.weekType };
  }
}

export class PdfScheduleImportService extends DemoScheduleImportService {
  async createPdfDraft(weekStart: string, fileName: string, bytes: Uint8Array, input: PdfImportOptions, adminId?: string): Promise<ImportDraft> {
    validateInput(weekStart,fileName);
    const options=parse(pdfImportOptionsSchema,input);
    if(!bytes.length||bytes.length>MAX_PDF_BYTES)throw new ApiError('Выберите непустой PDF размером до 4 МБ.',413,'IMPORT_SIZE');
    if(Buffer.from(bytes.subarray(0,5)).toString('ascii')!=='%PDF-')throw new ApiError('Файл не является PDF.',400,'INVALID_PDF');
    const groups=await this.connection().execute('SELECT id,name FROM groups ORDER BY name,id');
    let parsed: Awaited<ReturnType<typeof parseSchedulePdf>>;
    try { parsed=await parseSchedulePdf(bytes,groups.rows.map(row=>({id:String(row.id),name:String(row.name)}))); }
    catch(error){if(error instanceof Error&&error.message.startsWith('Не удалось разобрать PDF:'))throw new ApiError(error.message,400,'INVALID_PDF');throw error;}
    const { cells, ...template } = parsed;
    if(template.effectiveFrom&&weekStart<template.effectiveFrom)throw new ApiError(`Это расписание действует с ${template.effectiveFrom}. Выберите более позднюю неделю.`,400,'IMPORT_BEFORE_SOURCE');
    return this.transaction(async tx=>{
      const resolve=await readTeacherResolver(tx);
      const incoming=templateLessons(template,weekStart,options,undefined,resolve);
      const groupIds=template.groups.map(group=>group.id);
      if(!groupIds.length)throw new ApiError('В PDF не найдены группы колледжа.',400,'IMPORT_NO_GROUPS');
      const weeks=await tx.execute({sql:'SELECT group_id,version,published FROM schedule_weeks WHERE week_start = ?',args:[weekStart]});
      const selected=await tx.execute({sql:"SELECT * FROM lessons l WHERE week_start = ? AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id AND a.reason IN ('demo','pdf_removed'))",args:[weekStart]});
      const previous=selected.rows.map(lessonFromRow).filter(item=>groupIds.includes(item.groupId));
      const items=buildScheduleDiff(previous,incoming,resolve);
      attachPdfCells(items, cells, options);
      const baseWeeks=groupIds.map(groupId=>{const row=weeks.rows.find(row=>row.group_id===groupId);return {groupId,version:row?Number(row.version):-1,published:row?Boolean(row.published):null};});
      const now=Date.now();
      const stored:StoredDraft={id:randomUUID(),weekStart,state:'review',items,createdAt:now,fileName,baseWeeks,template,options,source:{fileName,effectiveFrom:template.effectiveFrom,weekType:options.weekType,pages:template.pages,warnings:template.warnings},baseVersions:Object.fromEntries(baseWeeks.map(base=>[`${base.groupId}:${weekStart}`,base.version])),summary:{groups:groupIds.length,lessons:incoming.filter(item=>item.status!=='cancelled').length,changes:items.filter(item=>item.kind!=='unchanged').length,review:items.filter(item=>item.requiresReview).length}};
      await tx.execute({sql:'INSERT INTO import_drafts (id,week_start,state,data_json,created_at,updated_at,created_by) VALUES (?,?,?,?,?,?,?)',args:[stored.id,weekStart,stored.state,JSON.stringify(stored),now,now,adminId??null]});
      return publicDraft(stored, tx);
    });
  }
}

export const scheduleImportService = new PdfScheduleImportService();
export const createImportDraft = (weekStart: string, fileName: string, bytes: Uint8Array, options: PdfImportOptions, adminId?: string) => scheduleImportService.createPdfDraft(weekStart,fileName,bytes,options,adminId);
export const getImportDraft = (id: string) => scheduleImportService.getDraft(id);
export const confirmImportDraft = (id: string, confirmedIds: string[]) => scheduleImportService.confirmDraft(id, confirmedIds);
export const cancelImportDraft = (id: string) => scheduleImportService.cancelDraft(id);
export const publishImportDraft = (id: string) => scheduleImportService.publishDraft(id);
// Route-friendly aliases retain the same service boundary.
export const createDraft = (adminId: string, weekStart: string, fileName: string, bytes: Uint8Array, options: PdfImportOptions) => createImportDraft(weekStart,fileName,bytes,options,adminId);
export const getDraft = getImportDraft;
export const confirmDraft = confirmImportDraft;
export const cancelDraft = cancelImportDraft;
export const publishDraft = publishImportDraft;
