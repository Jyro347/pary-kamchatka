CREATE TABLE cat_feedings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  PRIMARY KEY (user_id, request_id)
);
