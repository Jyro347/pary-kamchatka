CREATE TABLE attendance_next (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id TEXT NOT NULL REFERENCES lessons(id),
  value TEXT NOT NULL CHECK(value IN ('present','absent','cancelled')),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,lesson_id)
);
INSERT INTO attendance_next (user_id,lesson_id,value,updated_at)
SELECT user_id,lesson_id,value,updated_at FROM attendance;
DROP TABLE attendance;
ALTER TABLE attendance_next RENAME TO attendance;
