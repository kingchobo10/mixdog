// Goal decomposition + child sessions + completion rules — MuseBot v20.
//
// Implements the agreed v20 design (decompose-round1-completion.md:
// v12 base + v13–v20 deltas) as executable SQLite. The v20 spec was
// written in Postgres dialect (plpgsql, gen_random_uuid(), timestamptz,
// FOR UPDATE); the real store is SQLite (~/.mixdog/data/state/core.sqlite),
// so this module ports it faithfully:
//
//   * ids are TEXT PRIMARY KEY, caller-supplied UUIDs (node:crypto
//     randomUUID, same as core/orchestrator.js). No gen_random_uuid().
//   * timestamps are TEXT (ISO 8601 UTC, as the rest of the JS core
//     uses). created_at defaults to strftime('%Y-%m-%dT%H:%M:%fZ','now').
//   * plpgsql functions become ordered, CAS-guarded statement sequences
//     below, run by the caller inside one BEGIN IMMEDIATE transaction
//     (withTx). Same SQL, same guards, same error cases as v20.
//   * FOR UPDATE row locks become the single-writer lock (F1) +
//     BEGIN IMMEDIATE, which is how this store already serialises writers.
//   * The transition guard IS a SQLite trigger (in the DDL).
//
// Cross-track decisions (decompose-crosstrack-decisions.md, 3-person
// debate, unanimous): COMMAND has 6 states incl. 'cancelled' (oracle
// 36/10/26, same as SQL); needs_you vocabulary is unified on SQL
// open/resolved/cancelled/expired + resolution text; expiry is
// created_at + 72h TTL (NEEDS_YOU_TTL_SECONDS) with lazy expiry on read
// + a persisted sweep (S1).
//
// This module is Node-side (it executes SQL through a db handle and
// imports node:crypto). The db handle is duck-typed like
// core/storage.js ensureMusebotSchema: { prepare(sql), exec(sql) } —
// node:sqlite DatabaseSync in the probe, rusqlite on the Rust side.
// No placeholder SQL: every statement is complete and executable.
//
// NOTE — JS vs SQL child-session vocabulary (open follow-up, NOT
// unified here): the JS in-memory session vocabulary
// (core/status-vocabulary.js SESSION_STATES: planned/working/reviewing/
// blocked-needs-you/done/failed) differs from the SQL-persisted
// child_sessions.status (queued/running/reviewing/blocked-needs-you/
// done/failed/cancelled). The v20 SQL vocabulary is implemented as
// specified; unifying the two session vocabularies is a separate
// cross-track decision, not part of Track C.

import { randomUUID } from "node:crypto";

// Same statements as native/core/crates/mixdog-store/src/schema/sql/
// musebot_decompose.sql (minus that file's header comment). The
// decompose probe executes BOTH texts on real SQLite and asserts the
// identical sqlite_master object set, so drift fails loudly.
export const DECOMPOSE_SQLITE_DDL = `
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'draft',
  activated_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT goals_status_ck CHECK (
    status IN ('draft','active','completed','cancelled')
  )
);
CREATE TABLE IF NOT EXISTS goal_plans (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id),
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT goal_plans_status_ck CHECK (
    status IN ('draft','planned','active','completed','cancelled')
  )
);
CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id),
  status TEXT NOT NULL DEFAULT 'planned',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT,
  CONSTRAINT tracks_status_ck CHECK (
    status IN ('planned','active','paused','done','cancelled')
  ),
  UNIQUE (id, goal_id)
);
CREATE TABLE IF NOT EXISTS pieces (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT,
  CONSTRAINT pieces_status_ck CHECK (
    status IN (
      'pending','ready','running','verifying','blocked-needs-you',
      'retry-queued','done','waived','failed','cancelled'
    )
  ),
  CONSTRAINT pieces_track_goal_fk
    FOREIGN KEY (track_id, goal_id)
    REFERENCES tracks(id, goal_id),
  UNIQUE (track_id, id)
);
CREATE TABLE IF NOT EXISTS child_sessions (
  id TEXT PRIMARY KEY,
  piece_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  command_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  retry_of_child_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT,
  CONSTRAINT child_sessions_status_ck CHECK (
    status IN (
      'queued','running','reviewing','blocked-needs-you',
      'done','failed','cancelled'
    )
  ),
  CONSTRAINT child_sessions_attempt_no_ck CHECK (attempt_no > 0),
  CONSTRAINT child_sessions_track_id_id_key
    UNIQUE (track_id, id),
  CONSTRAINT child_sessions_track_goal_fk
    FOREIGN KEY (track_id, goal_id)
    REFERENCES tracks(id, goal_id),
  CONSTRAINT child_sessions_track_piece_fk
    FOREIGN KEY (track_id, piece_id)
    REFERENCES pieces(track_id, id),
  CONSTRAINT child_sessions_command_attempt_fk
    FOREIGN KEY (track_id, command_id, attempt_no)
    REFERENCES commands(track_id, id, attempt_no),
  CONSTRAINT child_sessions_retry_same_track_fk
    FOREIGN KEY (track_id, retry_of_child_id)
    REFERENCES child_sessions(track_id, id),
  CONSTRAINT child_sessions_retry_not_self
    CHECK (retry_of_child_id IS NULL OR retry_of_child_id <> id)
);
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  started_at TEXT,
  finished_at TEXT,
  CONSTRAINT commands_state_ck CHECK (
    state IN ('queued','running','blocked-needs-you','done','failed','cancelled')
  ),
  CONSTRAINT commands_attempt_no_ck CHECK (attempt_no > 0),
  CONSTRAINT commands_terminal_time_ck CHECK (
    (state IN ('done','failed','cancelled') AND finished_at IS NOT NULL)
    OR
    (state IN ('queued','running','blocked-needs-you') AND finished_at IS NULL)
  ),
  CONSTRAINT commands_track_goal_fk
    FOREIGN KEY (track_id, goal_id)
    REFERENCES tracks(id, goal_id),
  UNIQUE (track_id, id, attempt_no)
);
CREATE TABLE IF NOT EXISTS needs_you_decisions (
  id TEXT PRIMARY KEY,
  command_id TEXT NOT NULL,
  command_track_id TEXT NOT NULL,
  command_attempt_no INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  resolution TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CONSTRAINT needs_you_status_ck CHECK (
    status IN ('open','resolved','cancelled','expired')
  ),
  CONSTRAINT needs_you_resolution_ck CHECK (
    (status = 'resolved' AND resolution IS NOT NULL AND resolved_at IS NOT NULL)
    OR (status <> 'resolved')
  ),
  CONSTRAINT needs_you_command_fk
    FOREIGN KEY (command_track_id, command_id, command_attempt_no)
    REFERENCES commands(track_id, id, attempt_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_decision_per_command
  ON needs_you_decisions(command_id)
  WHERE status = 'open';
DROP TRIGGER IF EXISTS commands_transition_guard_trg;
CREATE TRIGGER commands_transition_guard_trg
BEFORE UPDATE OF state ON commands
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'invalid command transition')
  WHERE NOT (
    (OLD.state = 'queued' AND NEW.state IN ('running','failed','cancelled'))
    OR
    (OLD.state = 'running' AND NEW.state IN ('done','failed','cancelled','blocked-needs-you'))
    OR
    (OLD.state = 'blocked-needs-you' AND NEW.state IN ('running','failed','cancelled'))
  );
  SELECT RAISE(ABORT, 'terminal command requires finished_at')
  WHERE NEW.state IN ('done','failed','cancelled') AND NEW.finished_at IS NULL;
  SELECT RAISE(ABORT, 'nonterminal command must have finished_at NULL')
  WHERE NEW.state IN ('queued','running','blocked-needs-you') AND NEW.finished_at IS NOT NULL;
END;
`.trim();

export const DECOMPOSE_TABLES = [
  "goals",
  "goal_plans",
  "tracks",
  "pieces",
  "child_sessions",
  "commands",
  "needs_you_decisions",
];

// v20 §1 canonical vocabularies (SQL side). DECOMPOSE_-prefixed: the JS
// in-memory session vocabulary (core/status-vocabulary.js SESSION_STATES)
// is a different set — see the header note.
export const DECOMPOSE_GOAL_STATUSES = ["draft", "active", "completed", "cancelled"];
export const DECOMPOSE_GOAL_PLAN_STATUSES = ["draft", "planned", "active", "completed", "cancelled"];
export const DECOMPOSE_TRACK_STATUSES = ["planned", "active", "paused", "done", "cancelled"];
export const DECOMPOSE_PIECE_STATUSES = [
  "pending", "ready", "running", "verifying", "blocked-needs-you",
  "retry-queued", "done", "waived", "failed", "cancelled",
];
export const DECOMPOSE_CHILD_SESSION_STATUSES = [
  "queued", "running", "reviewing", "blocked-needs-you",
  "done", "failed", "cancelled",
];

// v20 §6 decision values. 'cancel' is a user cancel DECISION
// (status='resolved', resolution='cancel'); withdrawing the request
// itself is withdrawNeedsYouDecision (status='cancelled', resolution NULL).
export const NEEDS_YOU_DECISION_VALUES = [
  "approve",
  "continue",
  "approve-and-complete",
  "deny",
  "cancel",
];

// Cross-track decision (c): TTL 72h = 259,200s, lazy expiry + sweep (S1).
export const NEEDS_YOU_TTL_SECONDS = 259200;

function nowIso(now) {
  if (now === undefined || now === null) return new Date().toISOString();
  if (now instanceof Date) return now.toISOString();
  if (typeof now === "string") {
    if (Number.isNaN(Date.parse(now))) throw new Error(`now must be an ISO 8601 string (got: ${String(now)})`);
    return now;
  }
  throw new Error("now must be a Date or an ISO 8601 string");
}

function run(db, sql, params = []) {
  return db.prepare(sql).run(...params);
}

function row(db, sql, params = []) {
  return db.prepare(sql).get(...params);
}

function withTx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch { /* already rolled back */ }
    throw e;
  }
}

// Run the DDL and verify the object set. Does NOT touch user_version
// (owned by the Rust migration, same rule as core/storage.js B-10).
export function ensureDecomposeSchema(db) {
  if (!db || typeof db.exec !== "function" || typeof db.prepare !== "function") {
    throw new TypeError("ensureDecomposeSchema requires a db handle with exec() and prepare()");
  }
  db.exec(DECOMPOSE_SQLITE_DDL);
  const found = db.prepare(
    "SELECT type, name FROM sqlite_master WHERE name IN (" +
    DECOMPOSE_TABLES.map(() => "?").join(",") +
    " , 'one_open_decision_per_command', 'commands_transition_guard_trg')"
  ).all(...DECOMPOSE_TABLES).map((r) => `${r.type}:${r.name}`).sort();
  const expected = [
    ...DECOMPOSE_TABLES.map((t) => `table:${t}`),
    "index:one_open_decision_per_command",
    "trigger:commands_transition_guard_trg",
  ].sort();
  if (JSON.stringify(found) !== JSON.stringify(expected)) {
    throw new Error(`decompose schema incomplete: found [${found.join(", ")}], expected [${expected.join(", ")}]`);
  }
  return { ensured: true, tables: [...DECOMPOSE_TABLES] };
}

// v12 §7.1 — goal_is_active OR predicate, as SQL (the JS probe runs it;
// the Rust/desktop caller uses the same text).
export const GOAL_IS_ACTIVE_SQL = `
SELECT EXISTS (
  SELECT 1
  FROM tracks t
  WHERE t.goal_id = ?
    AND t.status = 'active'
)
OR EXISTS (
  SELECT 1
  FROM pieces p
  JOIN tracks t ON t.id = p.track_id
  WHERE t.goal_id = ?
    AND p.status IN ('running','verifying','blocked-needs-you','retry-queued')
) AS is_active
`.trim();

export function goalIsActive(db, goalId) {
  if (!goalId) throw new Error("goalId is required");
  const r = row(db, GOAL_IS_ACTIVE_SQL, [goalId, goalId]);
  return r ? r.is_active === 1 : false;
}

// v12 §7.2 — finalize_goal: goal row lock + tracks all done/cancelled
// check + UPDATE goals SET status='completed' WHERE status IN
// ('draft','active'). Empty goals finalise only by this explicit call.
export function finalizeGoal(db, { goalId, now } = {}) {
  if (!goalId) throw new Error("goalId is required");
  const at = nowIso(now);
  return withTx(db, () => {
    const goal = row(db, "SELECT * FROM goals WHERE id = ?", [goalId]);
    if (!goal) throw new Error(`goal not found: ${goalId}`);
    const open = row(db,
      "SELECT 1 AS x FROM tracks WHERE goal_id = ? AND status NOT IN ('done','cancelled') LIMIT 1",
      [goalId]);
    if (open) throw new Error(`goal ${goalId} has non-terminal tracks`);
    const changed = run(db,
      "UPDATE goals SET status = 'completed', completed_at = ? WHERE id = ? AND status IN ('draft','active')",
      [at, goalId]).changes;
    if (changed !== 1) throw new Error(`goal ${goalId} not finalizable (state/CAS)`);
    return { goalId, status: "completed", completedAt: at };
  });
}

// v14 §2 (+ completion doc) — finalize_track: pieces done/waived/
// cancelled + child check (queued/running/reviewing/blocked-needs-you +
// retry-less failed rejected). Uses finished_at (v12 column); the v14
// draft's updated_at does not exist on tracks.
export function finalizeTrack(db, { trackId, now } = {}) {
  if (!trackId) throw new Error("trackId is required");
  const at = nowIso(now);
  return withTx(db, () => {
    const track = row(db, "SELECT * FROM tracks WHERE id = ?", [trackId]);
    if (!track) throw new Error(`track not found: ${trackId}`);
    if (!["planned", "active", "paused"].includes(track.status)) {
      throw new Error(`track ${trackId} not finalizable from status ${track.status}`);
    }
    const badPiece = row(db,
      "SELECT 1 AS x FROM pieces WHERE track_id = ? AND status NOT IN ('done','waived','cancelled') LIMIT 1",
      [trackId]);
    if (badPiece) throw new Error(`track ${trackId} has non-terminal pieces`);
    const badChild = row(db,
      `SELECT 1 AS x FROM child_sessions c WHERE c.track_id = ? AND (
         c.status IN ('queued','running','reviewing','blocked-needs-you')
         OR (
           c.status = 'failed'
           AND NOT EXISTS (
             SELECT 1 FROM child_sessions r
             WHERE r.track_id = c.track_id
               AND r.retry_of_child_id = c.id
           )
         )
       ) LIMIT 1`,
      [trackId]);
    if (badChild) throw new Error(`track ${trackId} has non-final child sessions`);
    const changed = run(db,
      "UPDATE tracks SET status = 'done', finished_at = ? WHERE id = ? AND status = ?",
      [at, trackId, track.status]).changes;
    if (changed !== 1) throw new Error(`track ${trackId} not finalizable (state/CAS)`);
    return { trackId, status: "done", finishedAt: at };
  });
}

// The open decision for a command (unique by the partial unique index).
export function openDecisionForCommand(db, commandId) {
  if (!commandId) throw new Error("commandId is required");
  return row(db,
    "SELECT * FROM needs_you_decisions WHERE command_id = ? AND status = 'open'",
    [commandId]) ?? null;
}

// v12 §6 + v17 (a) — resolve_needs_you_decision, consolidated for all
// five decisions. Decision is recorded in resolution (text); there is no
// decision column (v17 (a) v12-faithful choice). Runs in one transaction.
//   approve: blocked-needs-you -> running.
//   continue: blocked-needs-you -> cancelled + new queued COMMAND
//     (attempt_no+1, new id, returned as newCommandId).
//   approve-and-complete: blocked->running->done in two UPDATEs (the
//     trigger forbids blocked->done directly).
//   deny: blocked-needs-you -> failed.
//   cancel (user cancel decision): blocked-needs-you -> cancelled.
//     This is NOT the withdrawal path: see withdrawNeedsYouDecision.
export function resolveNeedsYouDecision(db, { commandId, decision, now } = {}) {
  if (!commandId) throw new Error("commandId is required");
  const at = nowIso(now);
  return withTx(db, () => resolveNeedsYouDecisionTx(db, { commandId, decision, now: at }));
}

function resolveNeedsYouDecisionTx(db, { commandId, decision, now }) {
  const at = nowIso(now);
  const cmd = row(db, "SELECT * FROM commands WHERE id = ?", [commandId]);
  if (!cmd) throw new Error(`command not found: ${commandId}`);
  if (cmd.state !== "blocked-needs-you") {
    throw new Error(`command is not blocked-needs-you: ${cmd.state}`);
  }
  // Composite-key open decision lock (v19/v20): all of
  // command_track_id + command_id + command_attempt_no + status='open'.
  const dec = row(db,
    `SELECT * FROM needs_you_decisions
      WHERE command_track_id = ? AND command_id = ? AND command_attempt_no = ?
        AND status = 'open'`,
    [cmd.track_id, cmd.id, cmd.attempt_no]);
  if (!dec) throw new Error(`open needs-you decision not found for command ${commandId}`);
  if (!NEEDS_YOU_DECISION_VALUES.includes(decision)) {
    throw new Error(`invalid decision: ${String(decision)}`);
  }
  // v17 CAS: resolve only an open decision with no resolution yet.
  const resolved = run(db,
    `UPDATE needs_you_decisions
        SET status = 'resolved', resolution = ?, resolved_at = ?
      WHERE id = ? AND status = 'open' AND resolution IS NULL`,
    [decision, at, dec.id]).changes;
  if (resolved !== 1) throw new Error(`needs_you_decision CAS failed: ${decision}`);

  const cancelCommand = (to) => {
    const changed = run(db,
      "UPDATE commands SET state = ?, finished_at = ? WHERE id = ? AND state = 'blocked-needs-you'",
      [to, at, commandId]).changes;
    if (changed !== 1) throw new Error(`command ${commandId} changed before resolve`);
    return changed;
  };

  let newCommandId = null;
  if (decision === "approve") {
    const changed = run(db,
      "UPDATE commands SET state = 'running', finished_at = NULL WHERE id = ? AND state = 'blocked-needs-you'",
      [commandId]).changes;
    if (changed !== 1) throw new Error(`command ${commandId} changed before resolve`);
  } else if (decision === "continue") {
    cancelCommand("cancelled");
    newCommandId = randomUUID();
    run(db,
      "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES (?, ?, ?, ?, 'queued')",
      [newCommandId, cmd.track_id, cmd.goal_id, cmd.attempt_no + 1]);
  } else if (decision === "approve-and-complete") {
    const toRunning = run(db,
      "UPDATE commands SET state = 'running', finished_at = NULL WHERE id = ? AND state = 'blocked-needs-you'",
      [commandId]).changes;
    if (toRunning !== 1) throw new Error(`command ${commandId} changed before resolve`);
    const toDone = run(db,
      "UPDATE commands SET state = 'done', finished_at = ? WHERE id = ? AND state = 'running'",
      [at, commandId]).changes;
    if (toDone !== 1) throw new Error(`command ${commandId} changed before resolve`);
  } else if (decision === "deny") {
    cancelCommand("failed");
  } else if (decision === "cancel") {
    cancelCommand("cancelled");
  }
  return { commandId, decision, newCommandId, resolvedAt: at };
}

// v19 + v20 — continue_command full function: command lock -> open
// decision lock (composite key) -> decision resolve (status='resolved',
// resolution='continue', resolved_at=now()) -> blocked-needs-you command
// cancelled (finished_at=now()) -> new COMMAND queued (attempt_no+1,
// goal_id included) -> new id returned. Implemented as the 'continue'
// branch of resolveNeedsYouDecision (single implementation); the v19/v20
// error wording is preserved by the shared steps.
export function continueCommand(db, { commandId, now } = {}) {
  if (!commandId) throw new Error("commandId is required");
  const at = nowIso(now);
  const out = resolveNeedsYouDecision(db, { commandId, decision: "continue", now: at });
  if (!out.newCommandId) throw new Error(`continue failed for command ${commandId}`);
  return out.newCommandId;
}

// v17 — decision-request withdrawal, split from the user cancel decision:
// status='cancelled', resolution NULL. The command is left untouched
// (still blocked-needs-you); the partial unique index then frees the
// slot for a new open decision on the same command.
export function withdrawNeedsYouDecision(db, { commandId, now } = {}) {
  if (!commandId) throw new Error("commandId is required");
  const at = nowIso(now);
  return withTx(db, () => {
    const dec = openDecisionForCommand(db, commandId);
    if (!dec) throw new Error(`open needs-you decision not found for command ${commandId}`);
    const changed = run(db,
      `UPDATE needs_you_decisions
          SET status = 'cancelled', resolution = NULL, resolved_at = ?
        WHERE id = ? AND status = 'open' AND resolution IS NULL`,
      [at, dec.id]).changes;
    if (changed !== 1) throw new Error("needs_you_decision CAS failed: withdraw");
    return { decisionId: dec.id, commandId, status: "cancelled", resolvedAt: at };
  });
}

// Cross-track decision (c): expiry = created_at + TTL (no expires_at
// column, v17 (a)). Boundary: created_at + ttl <= now counts as expired.
export function isExpired(createdAt, now = new Date(), ttlSeconds = NEEDS_YOU_TTL_SECONDS) {
  const created = Date.parse(createdAt);
  const at = now instanceof Date ? now.getTime() : Date.parse(now);
  if (Number.isNaN(created) || Number.isNaN(at)) {
    throw new Error("isExpired needs ISO 8601 createdAt/now");
  }
  if (typeof ttlSeconds !== "number" || !Number.isFinite(ttlSeconds) || ttlSeconds < 0) {
    throw new Error("ttlSeconds must be a non-negative number");
  }
  return created + ttlSeconds * 1000 <= at;
}

// S1 statement form of the sweep (for callers that want raw SQL):
// expire open decisions past the TTL, then fail their blocked commands.
// Scoped to this sweep run by resolved_at = the sweep timestamp.
export function expireDueDecisionsSql(now = new Date(), ttlSeconds = NEEDS_YOU_TTL_SECONDS) {
  const at = nowIso(now);
  const cutoff = new Date(Date.parse(at) - ttlSeconds * 1000).toISOString();
  return {
    expireDecisions: {
      sql: "UPDATE needs_you_decisions SET status = 'expired', resolved_at = ? WHERE status = 'open' AND created_at <= ?",
      params: [at, cutoff],
    },
    failCommands: {
      sql: "UPDATE commands SET state = 'failed', finished_at = ? WHERE state = 'blocked-needs-you' AND id IN (SELECT command_id FROM needs_you_decisions WHERE status = 'expired' AND resolved_at = ?)",
      params: [at, at],
    },
  };
}

// S1 executor: persist the expiry (the partial unique index only frees
// the slot when status actually flips) and move each expired decision's
// blocked-needs-you command to failed (a valid oracle edge). A command
// that already left blocked-needs-you is left alone (commandFailed
// false); the decision still expires. Run by the Electron main process /
// store-open path on startup, every ~60s, and before inserting a new
// open decision for the same command.
export function expireDueNeedsYouDecisions(db, { now = new Date(), ttlSeconds = NEEDS_YOU_TTL_SECONDS } = {}) {
  const at = nowIso(now);
  const cutoff = new Date(Date.parse(at) - ttlSeconds * 1000).toISOString();
  return withTx(db, () => {
    const due = db.prepare(
      "SELECT id, command_id FROM needs_you_decisions WHERE status = 'open' AND created_at <= ? ORDER BY created_at"
    ).all(cutoff);
    const expired = [];
    for (const d of due) {
      const flipped = run(db,
        "UPDATE needs_you_decisions SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'open'",
        [at, d.id]).changes;
      if (flipped !== 1) continue;
      const failed = run(db,
        "UPDATE commands SET state = 'failed', finished_at = ? WHERE id = ? AND state = 'blocked-needs-you'",
        [at, d.command_id]).changes;
      expired.push({ decisionId: d.id, commandId: d.command_id, commandFailed: failed === 1 });
    }
    return { expired, expiredCount: expired.length, at };
  });
}
