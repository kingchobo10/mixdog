-- MuseBot bundle 1-4 tables (IPC wiring, undo, model select, bridge).
-- New tables only; no existing Mixdog table is altered. Single source of
-- truth for these tables on the Rust side; the JS side (core/storage.js
-- MUSEBOT_IDEMPOTENCY_DDL / MUSEBOT_UNDO_TOKENS_DDL /
-- MUSEBOT_MODEL_SELECTION_DDL / MUSEBOT_BRIDGE_DDL) must carry the same
-- table names and columns — the schema test asserts the name set.
-- Applied: fresh files via STATE_DDL, v2 files via upgrade_v2, already-v3
-- files via the open-time ensure in CoreState::open_with. All CREATEs are
-- IF NOT EXISTS, so re-running is a no-op. user_version is NOT touched
-- here: it stays 3, owned by the v3 migration.
CREATE TABLE IF NOT EXISTS musebot_idempotency (
  channel TEXT NOT NULL,
  client_request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (channel, client_request_id)
);
CREATE TABLE IF NOT EXISTS musebot_undo_tokens (
  token TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  pre_state_json TEXT NOT NULL,
  post_state_json TEXT NOT NULL,
  version INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS musebot_bot_model_selection (
  bot_id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS musebot_child_session_model_selection (
  child_session_id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS musebot_task_model_selection (
  task_id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  selected_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS musebot_bridge_commands (
  command_id TEXT PRIMARY KEY,
  payload_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  delivered_at TEXT,
  acked_at TEXT,
  lease_until TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS musebot_bridge_results (
  command_id TEXT PRIMARY KEY,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS musebot_bridge_tool_data (
  tool TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY (tool, key)
);
CREATE TABLE IF NOT EXISTS musebot_bridge_nonces (
  nonce TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);
