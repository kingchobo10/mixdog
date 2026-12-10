// Storage — MuseBot v2.1.
//
// CORRECTED (design loop §1-4): the store is SQLite under ~/.mixdog/data,
// NOT PostgreSQL + pgvector. The v2 spec §5 claim of "local PostgreSQL +
// pgvector long-term memory" is deleted. `Migrate` in the CLI means SQLite
// schema migration.
//
//   data dir: MIXDOG_DATA_DIR || (MIXDOG_HOME || ~/.mixdog)/data
//             (mixdog-store/src/paths.rs; default ~/.mixdog/data)
//
// MuseBot state lives in the SAME SQLite database (new tables only —
// `musebot_bots`, `musebot_child_sessions`, `musebot_needs_you`,
// `musebot_schedules`, `musebot_runs`). No existing table is altered.
// This JS module does NOT open SQLite itself (no driver is bundled here);
// it owns the paths, the DDL, and the guards. The Rust side
// (mixdog-store) executes the DDL — see patches/06-sqlite-storage.patch.md.
//
// Memory: the `memory` / `recall` tools + Cycle 1 summary
// (docs/memory-cycles.md, default 10-minute interval). Standing memory is
// managed directly with the `memory` tool; `recall` searches it.
// There is no separate vector store in v2.1.
//
// Space link: the space shows a SCREEN ONLY. Until the PC engine is
// connected, PC work only accumulates in the queue (spaceQueue). No work
// is executed from the space side.

import { join } from "node:path";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { defaultDataDir, withLock, withLockAsync } from "./single-writer-lock.js";

// Every JS-side MuseBot write goes through the F1 lock. The real SQLite
// writes happen on the Rust side (mixdog-store), where patch 04 acquires
// the same lock file; this wrapper is the JS-side entry point so a write
// without a lock cannot happen by accident (DeepSeek review #8).
// Async functions are rejected before they are called; use
// withMusebotWriteAsync. A sync function that returns a thenable is held
// under the lock until it settles (B-2 fix in single-writer-lock.js).
export function withMusebotWrite(dataDir, fn) {
  if (typeof fn !== "function" && typeof dataDir === "function") {
    fn = dataDir;
    dataDir = undefined;
  }
  if (fn && fn.constructor && fn.constructor.name === "AsyncFunction") {
    throw new TypeError("withMusebotWrite does not support async functions; use withMusebotWriteAsync");
  }
  return withLock(dataDir, fn);
}

export async function withMusebotWriteAsync(dataDir, fn) {
  if (typeof fn !== "function" && typeof dataDir === "function") {
    fn = dataDir;
    dataDir = undefined;
  }
  return withLockAsync(dataDir, fn);
}

// Idempotency persistence: a seen command id is recorded as a musebot_runs
// row (kind "seen-command") so a process restart does not lose it
// (DeepSeek review #13). The row is a record shape; SQLite writes it.
export function seenCommandRecord(commandId) {
  if (!commandId) throw new Error("commandId is required");
  return {
    kind: "seen-command",
    record: JSON.stringify({ commandId, seenAt: new Date().toISOString() }),
  };
}

export const MUSEBOT_TABLES = [
  "musebot_bots",
  "musebot_child_sessions",
  "musebot_needs_you",
  "musebot_schedules",
  "musebot_runs",
];

// Schema version owned by Rust (mixdog-store migration v3). JS NEVER writes
// user_version: it only reads it (ensureMusebotSchema). B-10 fix — the old
// DDL embedded `PRAGMA user_version = 3`, which contradicted the ownership
// rule (JS writing the version Rust owns).
export const MUSEBOT_SCHEMA_VERSION = 3;

export const MUSEBOT_SQLITE_DDL = `
-- MuseBot v2.1 tables. New tables only; no existing Mixdog table is altered.
-- No PRAGMA user_version here: the version is owned by the Rust migration
-- (mixdog-store state_v3_delta.sql). JS reads it, never writes it.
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
`.trim();

// Bundle 1-4 tables (separate from MUSEBOT_TABLES so the 5-table contract
// above is not broken). JS-additive; Rust DDL diff test must stay 0 for the
// tables Rust owns, and these tables are documented as JS-owned.
export const MUSEBOT_BRIDGE_TABLES = [
  "musebot_bridge_commands",
  "musebot_bridge_results",
  "musebot_bridge_tool_data",
  "musebot_bridge_nonces",
];

export const MUSEBOT_IDEMPOTENCY_DDL = `
CREATE TABLE IF NOT EXISTS musebot_idempotency (
  channel TEXT NOT NULL,
  client_request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (channel, client_request_id)
);
`.trim();

export const MUSEBOT_UNDO_TOKENS_DDL = `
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
`.trim();

export const MUSEBOT_MODEL_SELECTION_DDL = `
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
`.trim();

export const MUSEBOT_BRIDGE_DDL = `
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
`.trim();

// The real Mixdog database: <dataDir>/state/core.sqlite (mixdog-store
// state.rs; FORMAT.md §8.3). B-1 fix — the old musebotDbPath() returned
// <dataDir>/mixdog.sqlite, a wrong, empty database nothing else uses.
export function mixdogDbPath(dataDir = defaultDataDir()) {
  return join(dataDir, "state", "core.sqlite");
}

export function musebotDbPath(dataDir = defaultDataDir()) {
  // Same SQLite database Mixdog already uses; MuseBot adds tables to it.
  return mixdogDbPath(dataDir);
}

// Fail closed when the database file does not exist: JS must never create
// core.sqlite itself (the Rust store owns creation/migration).
export function assertMusebotDbPresent(dataDir = defaultDataDir()) {
  const path = mixdogDbPath(dataDir);
  if (!existsSync(path)) {
    const err = new Error(`MUSEBOT_STORAGE_UNAVAILABLE: database not found at ${path}`);
    err.code = "MUSEBOT_STORAGE_UNAVAILABLE";
    throw err;
  }
  return path;
}

// Schema guard (B-10). `db` is a duck-typed handle the caller supplies
// ({ get(sql) -> row, exec(sql) }); this module bundles no SQLite driver.
// Reads user_version only — never writes it. < 3 fails closed so the Rust
// migration runs first; >= 3 runs CREATE IF NOT EXISTS only, then verifies
// user_version is unchanged.
export function ensureMusebotSchema(db) {
  if (!db || typeof db.get !== "function" || typeof db.exec !== "function") {
    throw new TypeError("ensureMusebotSchema requires a db handle with get() and exec()");
  }
  const row = db.get("PRAGMA user_version");
  const version = row ? row.user_version : 0;
  if (typeof version !== "number" || version < MUSEBOT_SCHEMA_VERSION) {
    const err = new Error(`MUSEBOT_SCHEMA_TOO_OLD: user_version ${version}, need ${MUSEBOT_SCHEMA_VERSION} (run the Rust migration first)`);
    err.code = "MUSEBOT_SCHEMA_TOO_OLD";
    throw err;
  }
  db.exec(MUSEBOT_SQLITE_DDL);
  db.exec(MUSEBOT_IDEMPOTENCY_DDL);
  db.exec(MUSEBOT_UNDO_TOKENS_DDL);
  db.exec(MUSEBOT_MODEL_SELECTION_DDL);
  db.exec(MUSEBOT_BRIDGE_DDL);
  const after = db.get("PRAGMA user_version");
  if (!after || after.user_version !== version) {
    throw new Error(`user_version changed during MuseBot schema ensure (${version} -> ${after ? after.user_version : "?"})`);
  }
  return { userVersion: version, ensured: true };
}

// Single-source counts for the status bar / Needs You badge / queue counts.
// Takes ONE snapshot object (items + counts read in the same transaction by
// the caller) so the badge and the list can never disagree.
export function readMuseBotCounts({ inbox = null, queue = null, bridgeStatus = null, updatedAt = null } = {}) {
  const openItems = inbox && Array.isArray(inbox.items) ? inbox.items.filter((i) => i && i.status === "open") : [];
  const queued = queue && Array.isArray(queue.queued) ? queue.queued : [];
  const running = queue && Array.isArray(queue.running) ? queue.running : [];
  const failed = queue && Array.isArray(queue.failed) ? queue.failed : [];
  return {
    needsYouOpen: openItems.length,
    queueWaiting: queued.length,
    queueRunning: running.length,
    failed: failed.length,
    bridgeStatus: bridgeStatus || "unknown",
    updatedAt: updatedAt || new Date().toISOString(),
  };
}

// Per-task model selection record + CAS statement (the caller executes it;
// this module bundles no SQLite driver). Row absent means revision 0.
// Invalid provider/model must be rejected by the caller BEFORE calling this
// (422, no write); this builder only validates shapes.
export function writeTaskModelSelection({ taskId, providerId, modelId, expectedRevision = 0, selectedBy = "user" } = {}) {
  if (!taskId || typeof taskId !== "string") throw new Error("taskId is required");
  if (!providerId || typeof providerId !== "string") throw new Error("providerId is required");
  if (!modelId || typeof modelId !== "string") throw new Error("modelId is required");
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
    throw new Error("expectedRevision must be a non-negative integer (0 when the row is absent)");
  }
  const now = new Date().toISOString();
  return {
    taskId,
    providerId,
    modelId,
    revision: expectedRevision + 1,
    selectedBy,
    updatedAt: now,
    sql: `INSERT INTO musebot_task_model_selection (task_id, provider_id, model_id, revision, selected_by, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET provider_id = excluded.provider_id, model_id = excluded.model_id, revision = excluded.revision, selected_by = excluded.selected_by, updated_at = excluded.updated_at WHERE musebot_task_model_selection.revision = ?`,
    params: [taskId, providerId, modelId, expectedRevision + 1, selectedBy, now, expectedRevision],
  };
}

// Guard: any config that SELECTS PostgreSQL / pgvector as its storage is a
// v2.1 defect. Only storage-selection fields are inspected — a prose note
// mentioning "postgres" (e.g. "postgres migration planned") is NOT a
// storage selection and must not fail (DeepSeek review #1, verified by
// execution: the old substring scan over the whole JSON false-positived).
const POSTGRES_STORAGE_KEYS = ["storage", "engine", "database", "db", "dialect"];

function collectEntries(value, entries = [], path = "") {
  if (value && typeof value === "object") {
    if (Array.isArray(value)) {
      for (const element of value) {
        entries.push([path, element]);
        collectEntries(element, entries, path);
      }
      return entries;
    }
    for (const [k, v] of Object.entries(value)) {
      entries.push([path ? `${path}.${k}` : k, v]);
      collectEntries(v, entries, path ? `${path}.${k}` : k);
    }
  }
  return entries;
}

export function assertNoPostgres(config) {
  for (const [key, value] of collectEntries(config || {})) {
    const leaf = key.split(".").pop().toLowerCase();
    if (leaf === "postgres" || leaf === "pgvector" || leaf === "pg_vector") {
      throw new Error(`PostgreSQL/pgvector is excluded in v2.1 (key: ${key})`);
    }
    if (POSTGRES_STORAGE_KEYS.includes(leaf) && typeof value === "string") {
      const v = value.toLowerCase();
      if (v.includes("postgres") || v.includes("pgvector") || v.includes("pg_vector")) {
        throw new Error(`PostgreSQL/pgvector is excluded in v2.1 (field: ${key})`);
      }
    }
  }
  return true;
}

// Guard: configs must not contain credentials. Only KEY NAMES are checked
// (exact match, case-insensitive, recursive) — a prose VALUE mentioning
// "token" (e.g. notes: "no token here") is NOT a credential and must not
// fail (DeepSeek review #1, verified by execution).
// Matching rule (gap-fix 2026-12-10, revised after DeepSeek review of the
// first includes() version; hardened again in the concerns fix 2026-12-10):
// normalize the leaf (lowercase, strip separators), then:
//   (a) ALLOWLIST FIRST — non-credential compounds such as max_tokens,
//       tokenizer, token_budget, token_type, password_policy, passwordless,
//       secret_arn are never credentials, even though they contain a deny
//       fragment. The allowlist must run before the deny check, or
//       max_tokens would false-positive.
//   (b) DENY — strip ONE trailing "s" from the normalized name (plural
//       forms: apiKeys -> apikey, tokens -> token, secrets -> secret),
//       then throw if a fragment occurs at the END of the name, equals the
//       whole name, or is immediately followed by a credential qualifier
//       (key/value/hash). Fragments: apikey, secret, token, password,
//       privatekey, accesskey, signingkey, jwt, passwd, pwd, cookie,
//       sessionid. A leaf that IS exactly "auth" or "authorization" also
//       throws (value-only credentials in an auth field are credentials).
// This catches apiToken, secretKey, tokenValue, passwordHash, accessToken,
// refresh_token — while allowing non-credential compounds such as
// max_tokens, tokenizer, token_budget, token_type, password_policy,
// passwordless, secret_arn. Bare includes() was rejected: it false-positives
// on max_tokens/tokenizer. Only key names are checked; prose VALUES
// mentioning "token" are still allowed (see exhaustive R3).
// Known limitation (documented, not chased): this is a heuristic guard,
// not a secret scanner. It does not cover credential-looking VALUES under
// innocent key names, or *Algorithm/*Type/*Id metadata keys. Revisit only
// with evidence of a real key.
const CREDENTIAL_FRAGMENTS = [
  "apikey", "secret", "token", "password",
  "privatekey", "accesskey", "signingkey", "jwt", "passwd", "pwd",
  "cookie", "sessionid",
];
const CREDENTIAL_QUALIFIERS = ["key", "value", "hash"];
const CREDENTIAL_ALLOWLIST = new Set([
  "maxtoken", "maxtokens", "totaltoken", "totaltokens",
  "contexttoken", "contexttokens", "prompttoken", "prompttokens",
  "completiontoken", "completiontokens",
  "tokenize", "tokenizer", "tokenbudget", "tokentype",
  "passwordpolicy", "passwordless", "secretarn",
]);

function isCredentialKey(leaf) {
  const normalized = leaf.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (CREDENTIAL_ALLOWLIST.has(normalized)) return false;
  // Plural forms: strip one trailing "s" before fragment matching.
  const stripped = normalized.endsWith("s") ? normalized.slice(0, -1) : normalized;
  if (stripped === "auth" || stripped === "authorization") return true;
  for (const f of CREDENTIAL_FRAGMENTS) {
    if (stripped === f || stripped.endsWith(f)) return true;
    if (CREDENTIAL_QUALIFIERS.some((q) => stripped.includes(f + q))) return true;
  }
  return false;
}

export function assertNoCredentialInConfig(config) {
  for (const [key] of collectEntries(config || {})) {
    const leaf = key.split(".").pop().toLowerCase();
    if (isCredentialKey(leaf)) {
      throw new Error(`config must not contain credentials (${leaf})`);
    }
  }
  return true;
}

// Memory tool call shapes (memory / recall tools, Cycle 1 summary).
// These are records of what the core asks the tools to do, not storage.
export function memoryAddCall({ botId, text }) {
  if (!botId || !text) throw new Error("botId and text are required");
  return { tool: "memory", action: "add", botId, text, scope: "bot-private" };
}

export function recallCall({ botId, query }) {
  if (!botId || !query) throw new Error("botId and query are required");
  return { tool: "recall", action: "search", botId, query, scope: "bot-private" };
}

// Space queue: until the PC engine is connected, work only accumulates.
// Nothing in this queue executes by itself.
export function createSpaceQueue() {
  return { connected: false, queued: [] };
}

export function enqueueSpaceWork(queue, work) {
  if (queue.connected) throw new Error("space is connected; queueing is not the path");
  if (!work || !work.id) throw new Error("work needs an id");
  return { ...queue, queued: [...queue.queued, work] };
}
