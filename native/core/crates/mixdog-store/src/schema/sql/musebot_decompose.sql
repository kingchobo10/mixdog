-- MuseBot goal decomposition tables + state machines (v20 agreed design).
-- New tables only; no existing Mixdog table is altered. Single source of
-- truth for these tables on the Rust side; the JS side (core/decompose.js
-- DECOMPOSE_SQLITE_DDL) must carry the same table names, columns,
-- constraints, index and trigger — the decompose probe executes BOTH
-- texts on real SQLite and asserts the identical sqlite_master object set.
-- Applied: fresh files via STATE_DDL, v2 files via upgrade_v2, already-v3
-- files via the open-time ensure in CoreState::open_with. All CREATEs are
-- IF NOT EXISTS, so re-running is a no-op. user_version is NOT touched
-- here: it stays 3, owned by the v3 migration.
--
-- Postgres -> SQLite port notes (v20 was written in Postgres dialect):
--   * gen_random_uuid() / uuid columns: ids are TEXT PRIMARY KEY and the
--     caller supplies the UUID (JS randomUUID). No DEFAULT on id.
--   * timestamptz / now(): timestamps are TEXT (ISO 8601 UTC, as the JS
--     core already uses). created_at defaults to
--     strftime('%Y-%m-%dT%H:%M:%fZ','now').
--   * plpgsql functions (resolve_needs_you_decision, continue_command,
--     finalize_goal, finalize_track, goal_is_active): SQLite has no
--     stored procedures. They are implemented as ordered, CAS-guarded
--     statement sequences in core/decompose.js (same SQL, same guards,
--     same error cases), executed by the caller inside one
--     BEGIN IMMEDIATE transaction. The transition guard IS a trigger
--     (SQLite can enforce it); the multi-statement CAS functions are
--     enforced by their WHERE clauses + row-count checks in JS.
--   * FOR UPDATE row locks: replaced by the single-writer lock
--     (core/single-writer-lock.js, F1) + BEGIN IMMEDIATE, which is how
--     this store already serialises writers.
--   * Foreign keys are declared here and verified by the probe with
--     PRAGMA foreign_keys = ON. NOTE: the Rust store opens connections
--     with foreign_keys OFF (sqlite.rs), as does SQLite by default — the
--     FKs are enforced only on connections that enable the pragma.
--     The JS probe enables it; the desktop/Rust open path should too
--     before relying on FK enforcement (out of scope for this file).
--   * finalize_track uses finished_at (v12 column). The v14 draft wrote
--     updated_at, which does not exist on tracks — corrected here.
--   * pieces has NO terminal_time_ck (v12 §2 has none; v13's draft added
--     one listing only done/failed/cancelled, which would wrongly force
--     finished_at NULL on waived). tracks/child_sessions likewise follow
--     v12 §2 (status CHECK only).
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
