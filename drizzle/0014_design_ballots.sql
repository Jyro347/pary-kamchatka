CREATE TABLE design_ballots (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  choice TEXT CHECK (choice IN ('classic', 'glass')),
  add_note TEXT NOT NULL DEFAULT '',
  remove_note TEXT NOT NULL DEFAULT '',
  idea TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
