CREATE TABLE IF NOT EXISTS schedule_manual_weeks (
  group_id TEXT NOT NULL REFERENCES groups(id),
  week_start TEXT NOT NULL,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(group_id,week_start),
  FOREIGN KEY(group_id,week_start) REFERENCES schedule_weeks(group_id,week_start)
);
