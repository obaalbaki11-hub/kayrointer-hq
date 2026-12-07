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
