-- Kayro Build, D1 schema. Apply with:  wrangler d1 execute kayro_build --local --file=schema.sql
-- (drop --local for the real database). Safe to run twice.

CREATE TABLE IF NOT EXISTS projects (
  id          TEXT PRIMARY KEY,
  owner_hash  TEXT NOT NULL,          -- sha256 of the owner token kept in the visitor's browser
  prompt      TEXT NOT NULL,
  title       TEXT,
  lang        TEXT,
  plan        TEXT,                   -- JSON from the planning call
  head_n      INTEGER NOT NULL DEFAULT 0,
  ip_hash     TEXT,
  fp          TEXT,
  cost_usd    REAL NOT NULL DEFAULT 0,
  tokens_in   INTEGER NOT NULL DEFAULT 0,
  tokens_out  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS versions (
  project_id  TEXT NOT NULL,
  n           INTEGER NOT NULL,
  kind        TEXT NOT NULL,          -- generate | edit | manual | restore
  label       TEXT,
  doc         TEXT NOT NULL,          -- JSON document (see build/doc.js)
  cost_usd    REAL NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (project_id, n)
);

CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  TEXT NOT NULL,
  role        TEXT NOT NULL,          -- user | assistant
  text        TEXT NOT NULL,
  version_n   INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_project ON messages(project_id, id);

CREATE TABLE IF NOT EXISTS shares (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  version_n   INTEGER NOT NULL,
  views       INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,      -- done_for_you | self_serve | save | waitlist
  project_id      TEXT,
  share_id        TEXT,
  name            TEXT,
  email           TEXT,
  phone           TEXT,
  business        TEXT,
  project_type    TEXT,
  brief           TEXT,
  status          TEXT NOT NULL,      -- new | checkout | paid | subscribed | waitlist
  stripe_session  TEXT,
  amount          INTEGER,
  currency        TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at);

CREATE TABLE IF NOT EXISTS usage_daily (
  day    TEXT NOT NULL,
  key    TEXT NOT NULL,               -- ip:<hash> or fp:<device id>
  gens   INTEGER NOT NULL DEFAULT 0,
  edits  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);

CREATE TABLE IF NOT EXISTS spend_daily (
  day    TEXT PRIMARY KEY,
  usd    REAL NOT NULL DEFAULT 0,
  calls  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ai_calls (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   TEXT,
  purpose      TEXT NOT NULL,         -- plan | generate | route | edit | repair
  model        TEXT NOT NULL,
  speed        TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cache_read INTEGER, cache_write INTEGER,
  cost_usd     REAL NOT NULL,
  ms           INTEGER,
  stop_reason  TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_calls_project ON ai_calls(project_id);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  project_id  TEXT,
  props       TEXT,
  fp          TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_name ON events(name, created_at);

-- Paid usage (added 2026-12-10). A wallet belongs to one browser (its token lives in localStorage).
CREATE TABLE IF NOT EXISTS wallets (
  id                  TEXT PRIMARY KEY,
  token_hash          TEXT NOT NULL UNIQUE,
  fp                  TEXT,
  email               TEXT,
  pack_changes        INTEGER NOT NULL DEFAULT 0,   -- one-off packs, never expire
  pack_previews       INTEGER NOT NULL DEFAULT 0,
  plan_status         TEXT,                         -- active | canceling | canceled
  plan_subscription   TEXT,
  plan_customer       TEXT,
  plan_period_end     INTEGER,                      -- ms; the monthly allowance resets after it
  plan_changes_used   INTEGER NOT NULL DEFAULT 0,
  plan_previews_used  INTEGER NOT NULL DEFAULT 0,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS purchases (
  session_id  TEXT PRIMARY KEY,                     -- Stripe Checkout session; makes crediting idempotent
  wallet_id   TEXT NOT NULL,
  kind        TEXT NOT NULL,                        -- pack | plan
  amount      INTEGER,
  currency    TEXT,
  email       TEXT,
  livemode    INTEGER,
  created_at  INTEGER NOT NULL
);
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

-- Owner-approved business knowledge. Each successful save appends an immutable revision.
CREATE TABLE IF NOT EXISTS kb_project_knowledge (
  project_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, revision)
);

CREATE TABLE IF NOT EXISTS enquiry_state (
  enquiry_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('new', 'contacted', 'closed')),
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS enquiry_state_project ON enquiry_state(project_id);
CREATE TABLE IF NOT EXISTS browser_checks (
  project_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  report TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, n)
);
CREATE TABLE IF NOT EXISTS browser_check_locks (
  project_id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS browser_check_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
