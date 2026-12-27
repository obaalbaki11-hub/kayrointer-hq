-- Durable, project-scoped agents. Additive; safe to apply repeatedly before AGENTS_ENABLED=1.
CREATE TABLE IF NOT EXISTS kb_agents (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version > 0), enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_agents_project ON kb_agents(project_id, created_at);
CREATE TABLE IF NOT EXISTS kb_agent_versions (
  agent_id TEXT NOT NULL, project_id TEXT NOT NULL, version INTEGER NOT NULL,
  definition TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(agent_id, version)
);
CREATE TABLE IF NOT EXISTS kb_agent_runs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, agent_id TEXT NOT NULL,
  agent_version INTEGER NOT NULL, enquiry_id TEXT NOT NULL, request_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','running','awaiting_approval','retry_wait','blocked','completed','canceled')),
  checkpoint TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3, continuation_attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL,
  lease_token TEXT, lease_until INTEGER, source_snapshot TEXT, proposal TEXT, model_call TEXT, accounted_at INTEGER,
  approved_at INTEGER, reason TEXT, mode TEXT NOT NULL, verified_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(project_id, agent_id, request_id)
);
CREATE INDEX IF NOT EXISTS kb_agent_runs_due ON kb_agent_runs(status, next_at, lease_until);
CREATE INDEX IF NOT EXISTS kb_agent_runs_project ON kb_agent_runs(project_id, created_at);
CREATE TABLE IF NOT EXISTS kb_agent_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, project_id TEXT NOT NULL,
  kind TEXT NOT NULL, detail TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_agent_events_run ON kb_agent_events(project_id, run_id, id);
CREATE TABLE IF NOT EXISTS kb_agent_drafts (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, run_id TEXT NOT NULL UNIQUE,
  enquiry_id TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status = 'draft'), sources TEXT NOT NULL,
  mode TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_agent_drafts_project ON kb_agent_drafts(project_id, created_at);
CREATE TABLE IF NOT EXISTS kb_agent_tasks (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, run_id TEXT NOT NULL UNIQUE,
  enquiry_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done')),
  due_at INTEGER NOT NULL, sources TEXT NOT NULL, mode TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_agent_tasks_project ON kb_agent_tasks(project_id, status, due_at);
