CREATE TABLE IF NOT EXISTS schedule_week_sources (
  group_id TEXT NOT NULL REFERENCES groups(id),
  week_start TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('pdf','carryover')),
  source_week_start TEXT NOT NULL,
  draft_id TEXT REFERENCES import_drafts(id),
  file_name TEXT,
  week_type TEXT CHECK(week_type IN ('upper','lower')),
  PRIMARY KEY(group_id,week_start),
  FOREIGN KEY(group_id,week_start) REFERENCES schedule_weeks(group_id,week_start)
);
CREATE INDEX IF NOT EXISTS schedule_sources_date_idx ON schedule_week_sources(group_id,mode,week_start);
