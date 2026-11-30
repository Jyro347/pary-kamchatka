CREATE TABLE IF NOT EXISTS lesson_archives (
  lesson_id TEXT PRIMARY KEY NOT NULL REFERENCES lessons(id),
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS change_archives (
  change_id TEXT PRIMARY KEY NOT NULL REFERENCES schedule_changes(id),
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS schedule_week_withdrawals (
  group_id TEXT NOT NULL REFERENCES groups(id),
  week_start TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(group_id,week_start),
  FOREIGN KEY(group_id,week_start) REFERENCES schedule_weeks(group_id,week_start)
);
