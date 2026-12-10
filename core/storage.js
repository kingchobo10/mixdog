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
import { defaultDataDir, withLock } from "./single-writer-lock.js";

// Every JS-side MuseBot write goes through the F1 lock. The real SQLite
// writes happen on the Rust side (mixdog-store), where patch 04 acquires
// the same lock file; this wrapper is the JS-side entry point so a write
// without a lock cannot happen by accident (DeepSeek review #8).
export function withMusebotWrite(dataDir, fn) {
  if (typeof fn !== "function" && typeof dataDir === "function") {
    fn = dataDir;
    dataDir = undefined;
  }
  return withLock(dataDir, fn);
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

export const MUSEBOT_SQLITE_DDL = `
-- MuseBot v2.1 tables. New tables only; no existing Mixdog table is altered.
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

export function musebotDbPath(dataDir = defaultDataDir()) {
  // Same SQLite database Mixdog already uses; MuseBot adds tables to it.
  return join(dataDir, "mixdog.sqlite");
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
// Credential-key fragments: a key NAME containing one of these is a
// credential key. Matching rule (gap-fix 2026-12-10, revised after DeepSeek
// review of the first includes() version): normalize the leaf (lowercase,
// strip separators), then throw if a fragment occurs at the END of the name
// or is immediately followed by a credential qualifier (key/value/hash).
// This catches apiToken, secretKey, tokenValue, passwordHash, accessToken,
// refresh_token — while allowing non-credential compounds such as
// max_tokens, tokenizer, token_budget, token_type, password_policy,
// passwordless, secret_arn. Bare includes() was rejected: it false-positives
// on max_tokens/tokenizer. Only key names are checked; prose VALUES
// mentioning "token" are still allowed (see exhaustive R3).
// Known limitation (documented, not chased): this is a heuristic guard,
// not a secret scanner. It does not cover privateKey/accessKey/signingKey/
// passwd/pwd/jwt/cookie/sessionId, plural forms (apiKeys/tokens/secrets),
// or *Algorithm/*Type/*Id metadata keys. None of those appear as MuseBot
// config keys in this repo (verified 2026-12-10 by grep), and expanding the
// list further trades new misses for new false positives — see the
// includes() rejection above. Revisit only with evidence of a real key.
const CREDENTIAL_FRAGMENTS = ["apikey", "secret", "token", "password"];
const CREDENTIAL_QUALIFIERS = ["key", "value", "hash"];

function isCredentialKey(leaf) {
  const normalized = leaf.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const f of CREDENTIAL_FRAGMENTS) {
    let idx = normalized.indexOf(f);
    while (idx !== -1) {
      const rest = normalized.slice(idx + f.length);
      if (rest === "" || CREDENTIAL_QUALIFIERS.some((q) => rest.startsWith(q))) return true;
      idx = normalized.indexOf(f, idx + 1);
    }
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
