-- Additive agent hub controls. Apply with agent-schema.sql, never against production before review.
CREATE TABLE IF NOT EXISTS kb_agent_memory (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  agent_id TEXT,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS kb_memory_scope_key ON kb_agent_memory(project_id, COALESCE(agent_id, ''), key);
CREATE TABLE IF NOT EXISTS kb_agent_memory_history (
  id TEXT NOT NULL, project_id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY(id, revision)
);
CREATE TABLE IF NOT EXISTS kb_agent_schedules (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, agent_id TEXT NOT NULL,
  time TEXT NOT NULL, timezone TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1, next_run_at INTEGER NOT NULL,
  last_run_at INTEGER, last_status TEXT, lease_token TEXT, lease_until INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_schedule_due ON kb_agent_schedules(enabled, next_run_at);
CREATE TABLE IF NOT EXISTS kb_agent_schedule_dispatches (
  schedule_id TEXT NOT NULL, slot INTEGER NOT NULL, project_id TEXT NOT NULL,
  enquiry_id TEXT, run_id TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY(schedule_id, slot)
);
