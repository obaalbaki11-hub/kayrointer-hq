-- Apply alongside schema.sql before enabling account routes. Additive; existing browser tokens remain valid.
CREATE TABLE IF NOT EXISTS kb_accounts (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kb_login_challenges (
  token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
);
CREATE TABLE IF NOT EXISTS kb_sessions (
  token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_sessions_account ON kb_sessions(account_id);
CREATE TABLE IF NOT EXISTS kb_auth_limits (
  key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kb_account_projects (
  project_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_account_projects_account ON kb_account_projects(account_id);
CREATE TABLE IF NOT EXISTS kb_account_wallets (
  wallet_id TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
);
