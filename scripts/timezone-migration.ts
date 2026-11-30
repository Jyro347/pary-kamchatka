import type { Transaction } from '@libsql/client';

const LEGACY_TO_UTC12 = 9 * 60 * 60_000;
function shiftTimes(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const result = { ...value as Record<string, unknown> };
  for (const field of ['startsAt', 'endsAt']) {
    if (typeof result[field] === 'number') result[field] = result[field] - LEGACY_TO_UTC12;
  }
  return result;
}

/** Legacy college wall times were saved in UTC+3. Rebase once, retaining IDs and personal records. */
export async function migrateCollegeTimezone(tx: Transaction): Promise<void> {
  const stored = await tx.execute("SELECT value FROM seed_state WHERE key='schedule_timezone'");
  if (stored.rows[0]?.value === 'Etc/GMT-12') return;
  const now = Date.now();
  await tx.execute({ sql: 'UPDATE lessons SET starts_at=starts_at-?,ends_at=ends_at-?,updated_at=?', args: [LEGACY_TO_UTC12, LEGACY_TO_UTC12, now] });
  await tx.execute({ sql: 'UPDATE schedule_weeks SET version=version+1,updated_at=? WHERE EXISTS (SELECT 1 FROM lessons l WHERE l.group_id=schedule_weeks.group_id AND l.week_start=schedule_weeks.week_start)', args: [now] });
  // History timestamps are lesson wall times; publication timestamps remain actual instants.
  for (const column of ['before_json', 'after_json']) {
    for (const field of ['startsAt', 'endsAt']) {
      await tx.execute({
        sql: `UPDATE schedule_changes SET ${column}=json_set(${column}, '$.${field}', json_extract(${column}, '$.${field}')-?)
          WHERE ${column} IS NOT NULL AND json_type(${column}, '$.${field}') IN ('integer','real')`,
        args: [LEGACY_TO_UTC12],
      });
    }
  }
  const drafts = await tx.execute('SELECT id,state,data_json FROM import_drafts');
  for (const row of drafts.rows) {
    const draft = JSON.parse(String(row.data_json)) as Record<string, unknown>;
    if (Array.isArray(draft.items)) {
      draft.items = draft.items.map((value: Record<string, unknown>) => ({ ...value, before: shiftTimes(value.before), after: shiftTimes(value.after) }));
    }
    const state = row.state === 'review' ? 'cancelled' : String(row.state);
    draft.state = state;
    await tx.execute({ sql: 'UPDATE import_drafts SET state=?,data_json=?,updated_at=? WHERE id=?', args: [state, JSON.stringify(draft), now, row.id] });
  }
  await tx.execute("INSERT INTO seed_state (key,value) VALUES ('schedule_timezone','Etc/GMT-12') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
}
