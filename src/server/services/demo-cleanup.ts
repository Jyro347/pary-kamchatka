import type { InStatement, Transaction } from '@libsql/client';
import { DEMO_GROUPS, demoWeek } from '@/data/fixtures';
import type { DraftItem, Lesson } from '@/domain/types';

const CLEANUP_KEY = 'demo_visibility_cleanup_v1';
type Identity = Pick<Lesson, 'groupId' | 'subject' | 'teacher'>;
type Snapshot = Partial<Lesson> | null;
type HistoricalDraft = {
  id: string;
  items: DraftItem[];
  pdf: boolean;
  publishedAt: number;
};

function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/[\s.]+/g, '').trim();
}

function sameIdentity(snapshot: Snapshot, identity: Identity): boolean {
  return !!snapshot && snapshot.groupId === identity.groupId &&
    typeof snapshot.subject === 'string' && typeof snapshot.teacher === 'string' &&
    normalize(snapshot.subject) === normalize(identity.subject) && normalize(snapshot.teacher) === normalize(identity.teacher);
}

function seedIdentity(id: string, cache: Map<string, Identity | null>): Identity | null {
  if (cache.has(id)) return cache.get(id)!;
  const match = /^seed:([^:]+):(\d{4}-\d{2}-\d{2}):([0-5]):([0-4])$/.exec(id);
  const groupIndex = match ? DEMO_GROUPS.findIndex(group => group.id === match[1]) : -1;
  let identity: Identity | null = null;
  if (match && groupIndex >= 0) {
    const lesson = demoWeek(DEMO_GROUPS[groupIndex], match[2], groupIndex).lessons.find(value => value.id === id);
    if (lesson) identity = { groupId: lesson.groupId, subject: lesson.subject, teacher: lesson.teacher };
  }
  cache.set(id, identity);
  return identity;
}

/** Hide records proven to originate in the retired demo generator, keeping all personal data. */
export async function cleanupDemoSchedule(tx: Transaction, force = false): Promise<{ lessons: number; changes: number }> {
  if (!force && (await tx.execute({ sql: 'SELECT value FROM seed_state WHERE key=?', args: [CLEANUP_KEY] })).rows.length) {
    return { lessons: 0, changes: 0 };
  }

  const [lessonResult, changeResult, draftResult] = await tx.batch([
    'SELECT id,group_id,week_start,subject,teacher FROM lessons',
    'SELECT id,lesson_id,before_json,after_json,published_at FROM schedule_changes',
    "SELECT id,data_json,created_at FROM import_drafts WHERE state='published'",
  ]);
  const lessonRows = lessonResult.rows, changeRows = changeResult.rows, draftRows = draftResult.rows;
  const seedCache = new Map<string, Identity | null>();
  const legacyIdentities = new Map<string, Identity[]>();
  const demoEvents = new Set<string>();
  const changes = changeRows.map(row => ({
    id: String(row.id), lessonId: String(row.lesson_id), publishedAt: Number(row.published_at),
    before: row.before_json == null ? null : JSON.parse(String(row.before_json)) as Snapshot,
    after: JSON.parse(String(row.after_json)) as Snapshot,
  }));
  const eventTimes = new Map(changes.map(change => [change.id, change.publishedAt]));
  const drafts: HistoricalDraft[] = draftRows.map(row => {
    const data = JSON.parse(String(row.data_json)) as { items?: DraftItem[]; template?: unknown; source?: unknown };
    if (!Array.isArray(data.items)) throw new Error(`Некорректный опубликованный черновик ${String(row.id)}: нет списка занятий.`);
    const id = String(row.id);
    const times = data.items.map(item => eventTimes.get(`import:${id}:${item.id}`)).filter((time): time is number => time !== undefined);
    return { id, items: data.items, pdf: !!(data.template || data.source), publishedAt: times.length ? Math.min(...times) : Number(row.created_at) };
  });
  drafts.sort((left, right) => left.publishedAt - right.publishedAt || left.id.localeCompare(right.id));

  // Metadata-only imports were generated demos. Only newly added rows prove UUID origin.
  for (const draft of drafts.filter(value => !value.pdf)) {
    for (const item of draft.items) {
      demoEvents.add(`import:${draft.id}:${item.id}`);
      if (item.before !== null || item.kind !== 'added') continue;
      const identities = legacyIdentities.get(item.lessonId) ?? [];
      identities.push({ groupId: item.after.groupId, subject: item.after.subject, teacher: item.after.teacher });
      legacyIdentities.set(item.lessonId, identities);
    }
  }

  const matchesDemo = (id: string, value: Snapshot): boolean => {
    const canonical = seedIdentity(id, seedCache);
    return !!canonical && sameIdentity(value, canonical) || (legacyIdentities.get(id) ?? []).some(identity => sameIdentity(value, identity));
  };
  // Diff matching reused some seed IDs for actual lessons. Any real publication wins,
  // including lessons subsequently cancelled or imported into another week.
  const firstReal = new Map<string, HistoricalDraft>();
  for (const draft of drafts.filter(value => value.pdf)) {
    for (const item of draft.items) {
      if (item.after.status === 'scheduled' && !firstReal.has(item.lessonId)) firstReal.set(item.lessonId, draft);
    }
  }

  const hiddenLessons = new Set<string>();
  const affectedWeeks = new Map<string, { groupId: string; weekStart: string }>();
  const lessonArchives: { id: string; groupId: string; weekStart: string }[] = [];
  let lessons = 0;
  const now = Date.now();
  for (const row of lessonRows) {
    const id = String(row.id);
    if (firstReal.has(id) || !matchesDemo(id, { groupId: String(row.group_id), subject: String(row.subject), teacher: String(row.teacher) })) continue;
    hiddenLessons.add(id);
    lessonArchives.push({ id, groupId: String(row.group_id), weekStart: String(row.week_start) });
  }
  const lessonArchiveResults = lessonArchives.length ? await tx.batch(lessonArchives.map(lesson => ({
    sql: "INSERT INTO lesson_archives (lesson_id,reason,created_at) VALUES (?,'demo',?) ON CONFLICT(lesson_id) DO NOTHING",
    args: [lesson.id, now],
  }))) : [];
  for (const [index, result] of lessonArchiveResults.entries()) {
    if (result.rowsAffected) {
      lessons += result.rowsAffected;
      const { groupId, weekStart } = lessonArchives[index];
      affectedWeeks.set(`${groupId}:${weekStart}`, { groupId, weekStart });
    }
  }

  // Remove the fictional baseline transition from a first PDF publication, so a real
  // subject does not keep a false "changed" badge merely because a demo preceded it.
  for (const draft of drafts.filter(value => value.pdf)) {
    for (const item of draft.items) {
      const first = firstReal.get(item.lessonId);
      const firstTransition = item.after.status === 'scheduled' && first?.id === draft.id && matchesDemo(item.lessonId, item.before);
      const cancelledDemo = item.after.status === 'cancelled' && matchesDemo(item.lessonId, item.after) && (!first || draft.publishedAt < first.publishedAt);
      if (firstTransition || cancelledDemo) demoEvents.add(`import:${draft.id}:${item.id}`);
    }
  }
  const writes: InStatement[] = [];
  for (const change of changes) {
    const canonical = seedIdentity(change.lessonId, seedCache);
    const seededEvent = !!canonical && ['room', 'remote', 'cancelled'].some(suffix => change.id === `${change.lessonId}:${suffix}`);
    if (!seededEvent && !hiddenLessons.has(change.lessonId) && !demoEvents.has(change.id)) continue;
    writes.push({ sql: "INSERT INTO change_archives (change_id,reason,created_at) VALUES (?,'demo',?) ON CONFLICT(change_id) DO NOTHING", args: [change.id, now] });
  }
  const changeArchiveCount = writes.length;
  for (const { groupId, weekStart } of affectedWeeks.values()) {
    writes.push({ sql: 'UPDATE schedule_weeks SET version=version+1,updated_at=? WHERE group_id=? AND week_start=?', args: [now, groupId, weekStart] });
  }
  writes.push({ sql: 'INSERT INTO seed_state (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', args: [CLEANUP_KEY, String(now)] });
  const results = await tx.batch(writes);
  const archivedChanges = results.slice(0, changeArchiveCount).reduce((count, result) => count + result.rowsAffected, 0);
  return { lessons, changes: archivedChanges };
}
