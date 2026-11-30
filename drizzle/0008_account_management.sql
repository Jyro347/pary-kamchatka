CREATE TABLE IF NOT EXISTS admin_account_recovery (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS admin_recovery_expiry_idx ON admin_account_recovery(expires_at);
CREATE TABLE IF NOT EXISTS account_management_audit (
  id TEXT PRIMARY KEY NOT NULL,
  event TEXT NOT NULL,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  target_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_management_audit_time_idx ON account_management_audit(created_at);
