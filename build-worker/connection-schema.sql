-- Read-only GitHub connections. Apply after schema.sql; safe to re-run.
CREATE TABLE IF NOT EXISTS kb_connections (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  provider TEXT NOT NULL CHECK(provider = 'github'),
  repository TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope = 'github.issues.read'),
  credential_kind TEXT NOT NULL CHECK(credential_kind IN ('public','token')),
  token_ciphertext TEXT,
  status TEXT NOT NULL CHECK(status IN ('healthy','error','revoked')),
  repository_json TEXT,
  last_error TEXT,
  checked_at INTEGER,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  CHECK(status != 'revoked' OR token_ciphertext IS NULL)
);
CREATE INDEX IF NOT EXISTS kb_connections_project ON kb_connections(project_id, created_at);
CREATE TABLE IF NOT EXISTS kb_connection_reads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  connection_id TEXT NOT NULL REFERENCES kb_connections(id),
  request_key TEXT NOT NULL,
  repository_json TEXT NOT NULL,
  issues_json TEXT NOT NULL,
  source_refs_json TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  issue_count INTEGER NOT NULL,
  truncated INTEGER NOT NULL DEFAULT 0,
  UNIQUE(project_id, connection_id, request_key)
);
CREATE INDEX IF NOT EXISTS kb_connection_reads_project ON kb_connection_reads(project_id, connection_id, checked_at);
