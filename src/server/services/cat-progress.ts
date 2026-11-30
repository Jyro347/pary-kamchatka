import { CAT_MAX_FEEDINGS, type CatProgress } from '@/domain/cat-progress';
import { getClient } from '../db';
import { addDays, dateKey, monthKey, shiftMonth, weekStart } from '@/domain/dates';
import { collegeTimestamp } from './import';
import { ScheduleFallbackService } from './schedule-fallback';

const countAttendance = `
  SELECT COUNT(*) FROM attendance a JOIN lessons l ON l.id = a.lesson_id
  WHERE a.user_id = ? AND a.value = 'present' AND l.status = 'scheduled' AND l.starts_at <= ?
    AND NOT EXISTS (SELECT 1 FROM lesson_archives archive WHERE archive.lesson_id = l.id)
`;
const countFeedings = 'SELECT COUNT(*) FROM cat_feedings WHERE user_id = ?';

export async function readCatProgress(userId: string, now = Date.now()): Promise<CatProgress> {
  const { rows: [row] } = await getClient().execute({
    sql: `SELECT (${countAttendance}) AS attended, (${countFeedings}) AS fed`,
    args: [userId, now, userId],
  });
  const attended = Number(row.attended), fed = Number(row.fed);
  return { attended, fed, food: Math.max(0, Math.min(attended, CAT_MAX_FEEDINGS) - fed) };
}

export async function feedCat(userId: string, requestId: string, now = Date.now()): Promise<CatProgress> {
  // A single write statement checks the balance and spends one portion atomically.
  await getClient().execute({
    sql: `WITH balance AS (SELECT (${countAttendance}) AS attended, (${countFeedings}) AS fed)
      INSERT INTO cat_feedings (user_id, request_id)
      SELECT ?, ? FROM balance WHERE fed < attended AND fed < ?
        AND EXISTS (SELECT 1 FROM users WHERE id = ?)
      ON CONFLICT (user_id, request_id) DO NOTHING`,
    args: [userId, now, userId, userId, requestId, CAT_MAX_FEEDINGS, userId],
  });
  return readCatProgress(userId, now);
}

export async function readCatMonth(userId: string, groupId: string, now = Date.now()) {
  const month = monthKey(now);
  const fallback = new ScheduleFallbackService(getClient());
  const currentWeek = weekStart(dateKey(now));
  for (let week = weekStart(`${month}-01`); week <= currentWeek; week = addDays(week, 7)) {
    await fallback.ensure(groupId, week);
  }
  const { rows: [row] } = await getClient().execute({
    sql: `SELECT COUNT(*) AS completed, COUNT(a.lesson_id) AS present
      FROM lessons l JOIN schedule_weeks w ON w.group_id = l.group_id AND w.week_start = l.week_start
      LEFT JOIN attendance a ON a.lesson_id = l.id AND a.user_id = ? AND a.value = 'present'
      WHERE l.group_id = ? AND w.published = 1 AND l.status = 'scheduled' AND l.ends_at <= ?
        AND l.starts_at >= ? AND l.starts_at < ?
        AND NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id = l.id)`,
    args: [userId, groupId, now, collegeTimestamp(`${month}-01`, 0, 0), collegeTimestamp(`${shiftMonth(month, 1)}-01`, 0, 0)],
  });
  return { groupId, month, completed: Number(row.completed), present: Number(row.present) };
}
