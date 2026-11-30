import type { Schedule, ScheduleSource } from '@/domain/types';
import { TIME_ZONE } from '@/domain/dates';
import { cachedTeacherResolver, refreshTeacherDirectory } from '@/lib/teacher-directory';

export const OFFLINE_STORAGE_KEY = 'pary:schedule:v1';
const MAX_SNAPSHOTS = 8;
const MAX_STORAGE_BYTES = 250_000;
export type OfflineLesson = Pick<Schedule['lessons'][number], 'id' | 'groupId' | 'startsAt' | 'endsAt' | 'subject' | 'teacher' | 'room' | 'lessonType' | 'status' | 'deliveryMode' | 'updatedAt' | 'slot'>;
export type OfflineScheduleSnapshot = Pick<Schedule, 'group' | 'weekStart' | 'published' | 'version' | 'source' | 'manual'> & { lessons: OfflineLesson[]; savedAt: number; timeZone: string };
type StoredSchedules = { schemaVersion: 1; last: string; snapshots: Record<string, OfflineScheduleSnapshot> };

function storage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}
function keyOf(snapshot: Pick<OfflineScheduleSnapshot, 'weekStart' | 'group'>) { return `${snapshot.group.id}:${snapshot.weekStart}`; }
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const timestamp = (value: unknown): value is number => finite(value) && Number.isFinite(new Date(value).getTime());
const date = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
const string = (value: unknown): value is string => typeof value === 'string' && value.length <= 300;
function cleanSource(value: unknown): ScheduleSource | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  if (!['pdf', 'carryover'].includes(String(row.mode)) || !date(row.sourceWeekStart) ||
      !(row.fileName === null || string(row.fileName)) || ![null, 'upper', 'lower'].includes(row.weekType as null | string)) return undefined;
  return { mode: row.mode as ScheduleSource['mode'], sourceWeekStart: row.sourceWeekStart, fileName: row.fileName as string | null, weekType: row.weekType as ScheduleSource['weekType'] };
}
function cleanLesson(value: unknown, groupId: string, resolve = cachedTeacherResolver()): OfflineLesson | null {
  if (!value || typeof value !== 'object') return null;
  const lesson = value as Record<string, unknown>;
  if (!string(lesson.id) || lesson.groupId !== groupId || !timestamp(lesson.startsAt) || !timestamp(lesson.endsAt) || lesson.startsAt >= lesson.endsAt || !string(lesson.subject) || !string(lesson.teacher) || !timestamp(lesson.updatedAt) || !['scheduled', 'cancelled'].includes(String(lesson.status)) || !['onsite', 'remote'].includes(String(lesson.deliveryMode))) return null;
  if (!(lesson.room === null || string(lesson.room)) || !(lesson.lessonType === null || string(lesson.lessonType))) return null;
  // Deliberate whitelist. Never persist note, attendance, user, session or API payloads.
  return { id: lesson.id, groupId, startsAt: lesson.startsAt, endsAt: lesson.endsAt, subject: lesson.subject, teacher: resolve(lesson.teacher), room: lesson.room as string | null, lessonType: lesson.lessonType as string | null, status: lesson.status as OfflineLesson['status'], deliveryMode: lesson.deliveryMode as OfflineLesson['deliveryMode'], updatedAt: lesson.updatedAt, ...(typeof lesson.slot === 'number' && Number.isInteger(lesson.slot) && lesson.slot >= 1 && lesson.slot <= 7 ? { slot: lesson.slot } : {}) };
}
function cleanSnapshot(value: unknown, resolveNames = true): OfflineScheduleSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  const group = candidate.group as Record<string, unknown> | undefined;
  if (!group || !string(group.id) || !string(group.name) || !date(candidate.weekStart) || candidate.published !== true || !finite(candidate.version) || !timestamp(candidate.savedAt) || !Array.isArray(candidate.lessons) || candidate.lessons.length > 100) return null;
  const resolve = resolveNames ? cachedTeacherResolver() : (value: string) => value;
  const lessons = candidate.lessons.map(value => cleanLesson(value, group.id as string, resolve));
  if (lessons.some(value => value === null)) return null;
  const previousZone = typeof candidate.timeZone === 'string' ? candidate.timeZone : 'Europe/Moscow';
  let publicLessons = lessons as OfflineLesson[];
  try {
    if (previousZone !== TIME_ZONE) {
      const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: previousZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
      const rebase = (time: number) => { const parts = Object.fromEntries(formatter.formatToParts(time).map(part => [part.type, part.value])); return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)) - 12 * 60 * 60_000 + ((time % 1000) + 1000) % 1000; };
      publicLessons = publicLessons.map(lesson => ({ ...lesson, startsAt: rebase(lesson.startsAt), endsAt: rebase(lesson.endsAt) }));
    }
  } catch { return null; }
  return { group: { id: group.id, name: group.name }, weekStart: candidate.weekStart, published: true, version: candidate.version, savedAt: candidate.savedAt, lessons: publicLessons, timeZone: TIME_ZONE, ...(candidate.manual === true ? { manual: true } : {}), ...(cleanSource(candidate.source) ? { source: cleanSource(candidate.source) } : {}) };
}
function readAll(): StoredSchedules {
  const empty: StoredSchedules = { schemaVersion: 1, last: '', snapshots: {} };
  try {
    const raw = storage()?.getItem(OFFLINE_STORAGE_KEY);
    if (!raw || raw.length > MAX_STORAGE_BYTES) return empty;
    const parsed = JSON.parse(raw) as Partial<StoredSchedules>;
    if (parsed.schemaVersion !== 1 || typeof parsed.last !== 'string' || !parsed.snapshots || typeof parsed.snapshots !== 'object') return empty;
    const snapshots: StoredSchedules['snapshots'] = {};
    for (const value of Object.values(parsed.snapshots).slice(0, MAX_SNAPSHOTS)) {
      const snapshot = cleanSnapshot(value);
      if (snapshot) snapshots[keyOf(snapshot)] = snapshot;
    }
    return { schemaVersion: 1, last: parsed.last, snapshots };
  } catch { return empty; }
}

/** Only published, successfully read public schedule fields enter the offline store. */
export function saveScheduleSnapshot(schedule: Schedule): OfflineScheduleSnapshot | null {
  void refreshTeacherDirectory();
  const target = storage();
  const data = readAll();
  // A successful online withdrawal also retires cached copies of its PDF descendants.
  const withdrawn = new Set(schedule.withdrawnWeeks ?? []);
  for (const [key, cached] of Object.entries(data.snapshots)) {
    if(cached.group.id===schedule.group.id&&(withdrawn.has(cached.weekStart)||Boolean(!cached.manual&&cached.source&&withdrawn.has(cached.source.sourceWeekStart))||(!schedule.published&&cached.weekStart===schedule.weekStart))) delete data.snapshots[key];
  }
  if(!data.snapshots[data.last]) data.last=Object.entries(data.snapshots).sort((a,b)=>b[1].savedAt-a[1].savedAt)[0]?.[0]??'';
  try { if(target)target.setItem(OFFLINE_STORAGE_KEY,JSON.stringify(data)); } catch { /* Optional storage. */ }
  // A successful server response already carries the current directory. A stale local
  // catalog must not overwrite a just-corrected or deliberately removed source alias.
  const snapshot = cleanSnapshot({ ...schedule, timeZone: TIME_ZONE, savedAt: Date.now() }, false);
  if (!snapshot) return null;
  if (!target) return null;
  data.snapshots[keyOf(snapshot)] = snapshot;
  const entries = Object.entries(data.snapshots).sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, MAX_SNAPSHOTS);
  const updated: StoredSchedules = { schemaVersion: 1, last: keyOf(snapshot), snapshots: Object.fromEntries(entries) };
  try {
    let serialized = JSON.stringify(updated);
    while (serialized.length > MAX_STORAGE_BYTES && entries.length > 1) {
      entries.pop(); updated.snapshots = Object.fromEntries(entries); serialized = JSON.stringify(updated);
    }
    if (serialized.length > MAX_STORAGE_BYTES) return null;
    target.setItem(OFFLINE_STORAGE_KEY, serialized);
    return snapshot;
  } catch { return null; }
}

export function readScheduleSnapshot(weekStart?: string, groupId?: string): OfflineScheduleSnapshot | null {
  const data = readAll();
  if (weekStart && groupId) return data.snapshots[`${groupId}:${weekStart}`] ?? null;
  const values = Object.values(data.snapshots).filter(snapshot => (!weekStart || snapshot.weekStart === weekStart) && (!groupId || snapshot.group.id === groupId));
  if (!weekStart && !groupId && data.snapshots[data.last]) return data.snapshots[data.last];
  return values.sort((a, b) => b.savedAt - a.savedAt)[0] ?? null;
}

export function clearScheduleSnapshots(): void {
  try { storage()?.removeItem(OFFLINE_STORAGE_KEY); } catch { /* Optional storage must never break logout. */ }
}
