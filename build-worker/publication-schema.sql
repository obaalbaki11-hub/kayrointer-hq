-- Apply before enabling PUBLISHING_ENABLED. Safe to apply more than once.
CREATE TABLE IF NOT EXISTS publications (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE,
  version_n INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS publication_offline (
  publication_id TEXT PRIMARY KEY,
  unpublished_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS enquiries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  message TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS enquiries_project_date ON enquiries(project_id, created_at);
CREATE INDEX IF NOT EXISTS enquiries_ip_date ON enquiries(ip_hash, created_at);
