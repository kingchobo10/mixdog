-- state/core.sqlite, user_version 2 -> 3: MuseBot v2.1 tables.
-- New tables only; no existing Mixdog table is altered. Applied by
-- CoreState::open via upgrade_v2 (state.rs), and included in STATE_DDL
-- for a fresh file (sql.rs). Same SQLite database as the rest of core
-- state (state/core.sqlite); no separate database file.
CREATE TABLE IF NOT EXISTS musebot_bots (
  id TEXT PRIMARY KEY,
  goal TEXT NOT NULL,
  template TEXT,
  status TEXT NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_activity_at TEXT
);
CREATE TABLE IF NOT EXISTS musebot_child_sessions (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES musebot_bots(id),
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  pr_url TEXT,
  test_result TEXT
);
CREATE TABLE IF NOT EXISTS musebot_needs_you (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS musebot_schedules (
  id TEXT PRIMARY KEY,
  time TEXT NOT NULL,
  task TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  missed_runs TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS musebot_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL
);
PRAGMA user_version = 3;
