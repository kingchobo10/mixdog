// Decomposition probe — MuseBot v20 (Track C).
// Runs the v20 design on REAL SQLite (node:sqlite, in-memory): DDL,
// lifecycle scenarios, the transition-guard trigger, CAS functions,
// finalize rules, goal_is_active, expiry, FK enforcement, and the
// JS-vs-Rust DDL drift check (both texts must build the same
// sqlite_master object set).
//
// Output: {"pass": N, "fail": 0, "total": N, "failures": []} on stdout,
// exit 0 on all-pass, exit 1 otherwise (same shape as the bundle14 probes).

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {
  DECOMPOSE_SQLITE_DDL,
  DECOMPOSE_TABLES,
  DECOMPOSE_GOAL_STATUSES,
  DECOMPOSE_GOAL_PLAN_STATUSES,
  DECOMPOSE_TRACK_STATUSES,
  DECOMPOSE_PIECE_STATUSES,
  DECOMPOSE_CHILD_SESSION_STATUSES,
  NEEDS_YOU_DECISION_VALUES,
  NEEDS_YOU_TTL_SECONDS,
  ensureDecomposeSchema,
  GOAL_IS_ACTIVE_SQL,
  goalIsActive,
  finalizeGoal,
  finalizeTrack,
  openDecisionForCommand,
  resolveNeedsYouDecision,
  continueCommand,
  withdrawNeedsYouDecision,
  isExpired,
  expireDueDecisionsSql,
  expireDueNeedsYouDecisions,
} from "../decompose.js";
import { COMMAND_STATES, COMMAND_TRANSITIONS } from "../status-vocabulary.js";

let pass = 0;
let fail = 0;
const failures = [];
function check(name, descOrFn, maybeFn) {
  const fn = typeof descOrFn === "function" ? descOrFn : maybeFn;
  try {
    fn();
    pass++;
  } catch (e) {
    fail++;
    failures.push(`${name}: ${e.message}`);
  }
}
function eq(a, b, msg) {
  if (a !== b) throw new Error(`${msg ?? "eq"}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function deepEq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${msg ?? "deepEq"}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  }
}
function throws(fn, pattern, msg) {
  let threw = null;
  try { fn(); } catch (e) { threw = e; }
  if (!threw) throw new Error(`${msg ?? "throws"}: did not throw`);
  if (pattern && !pattern.test(threw.message)) {
    throw new Error(`${msg ?? "throws"}: message ${JSON.stringify(threw.message)} does not match ${pattern}`);
  }
}

function freshDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  ensureDecomposeSchema(db);
  return db;
}
function run(db, sql, ...params) { return db.prepare(sql).run(...params); }
function get(db, sql, ...params) { return db.prepare(sql).get(...params); }
function all(db, sql, ...params) { return db.prepare(sql).all(...params); }

function seedGoalTrack(db, goalId = "g1", trackId = "t1") {
  run(db, "INSERT INTO goals (id, status) VALUES (?, 'active')", goalId);
  run(db, "INSERT INTO tracks (id, goal_id, status) VALUES (?, ?, 'active')", trackId, goalId);
  return { goalId, trackId };
}
// A blocked-needs-you command with an open decision on it.
function seedBlocked(db, { goalId = "g1", trackId = "t1", commandId = "c1", attemptNo = 1, decisionId = "d1", createdAt = null } = {}) {
  if (!get(db, "SELECT 1 FROM goals WHERE id = ?", goalId)) {
    seedGoalTrack(db, goalId, trackId);
  }
  run(db,
    "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES (?, ?, ?, ?, 'blocked-needs-you')",
    commandId, trackId, goalId, attemptNo);
  if (createdAt) {
    run(db,
      "INSERT INTO needs_you_decisions (id, command_id, command_track_id, command_attempt_no, created_at) VALUES (?, ?, ?, ?, ?)",
      decisionId, commandId, trackId, attemptNo, createdAt);
  } else {
    run(db,
      "INSERT INTO needs_you_decisions (id, command_id, command_track_id, command_attempt_no) VALUES (?, ?, ?, ?)",
      decisionId, commandId, trackId, attemptNo);
  }
  return { goalId, trackId, commandId, attemptNo, decisionId };
}

// ---------------------------------------------------------------- DDL
check("D01", "ensureDecomposeSchema creates 7 tables + partial index + trigger, idempotent", () => {
  const db = freshDb();
  const names = all(db, "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
    .map((r) => r.name);
  for (const t of DECOMPOSE_TABLES) {
    if (!names.includes(t)) throw new Error(`missing table ${t}`);
  }
  if (!names.includes("one_open_decision_per_command")) throw new Error("missing partial unique index");
  if (!names.includes("commands_transition_guard_trg")) throw new Error("missing transition trigger");
  // Idempotent: run the DDL again, same object set.
  const before = JSON.stringify(names);
  ensureDecomposeSchema(db);
  const after = JSON.stringify(all(db, "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name));
  eq(after, before, "second ensure same object set");
});

check("D02", "JS DDL and Rust DDL build the identical sqlite_master object set (drift check)", () => {
  const rustSql = readFileSync(
    new URL("../../native/core/crates/mixdog-store/src/schema/sql/musebot_decompose.sql", import.meta.url),
    "utf8",
  );
  const norm = (sql) => String(sql ?? "").replace(/\s+/g, " ").trim();
  const snapshot = (db) => all(db,
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
    .map((r) => ({ type: r.type, name: r.name, tbl_name: r.tbl_name, sql: norm(r.sql) }));
  const a = new DatabaseSync(":memory:");
  a.exec(DECOMPOSE_SQLITE_DDL);
  const b = new DatabaseSync(":memory:");
  b.exec(rustSql);
  deepEq(snapshot(a), snapshot(b), "JS vs Rust sqlite_master");
});

check("D03", "vocabulary constants match the v20 spec counts", () => {
  deepEq(DECOMPOSE_GOAL_STATUSES, ["draft", "active", "completed", "cancelled"], "goal statuses");
  deepEq(DECOMPOSE_GOAL_PLAN_STATUSES, ["draft", "planned", "active", "completed", "cancelled"], "goal_plan statuses");
  deepEq(DECOMPOSE_TRACK_STATUSES, ["planned", "active", "paused", "done", "cancelled"], "track statuses");
  eq(DECOMPOSE_PIECE_STATUSES.length, 10, "piece statuses");
  deepEq(DECOMPOSE_CHILD_SESSION_STATUSES,
    ["queued", "running", "reviewing", "blocked-needs-you", "done", "failed", "cancelled"], "child statuses");
  deepEq(NEEDS_YOU_DECISION_VALUES, ["approve", "continue", "approve-and-complete", "deny", "cancel"], "decision values");
  eq(NEEDS_YOU_TTL_SECONDS, 259200, "TTL 72h");
  // Cross-track (a): JS COMMAND oracle is 36 pairs / 10 valid / 26 invalid, same as SQL.
  const states = COMMAND_STATES;
  eq(states.length, 6, "COMMAND states incl. cancelled");
  let valid = 0;
  for (const from of states) for (const to of states) {
    if ((COMMAND_TRANSITIONS[from] ?? []).includes(to)) valid++;
  }
  eq(valid, 10, "valid COMMAND edges");
  eq(states.length * states.length - valid, 26, "invalid COMMAND edges");
});

// ---------------------------------------------------------------- CHECKs + FKs
check("D04", "status CHECKs reject bad values on every table", () => {
  const db = freshDb();
  throws(() => run(db, "INSERT INTO goals (id, status) VALUES ('gx', 'bogus')"), /CHECK/, "goals status");
  throws(() => run(db, "INSERT INTO goal_plans (id, goal_id, status) VALUES ('px', 'g1', 'bogus')"), /CHECK|FOREIGN KEY/, "goal_plans status");
  throws(() => run(db, "INSERT INTO tracks (id, goal_id, status) VALUES ('tx', 'g1', 'bogus')"), /CHECK|FOREIGN KEY/, "tracks status");
  seedGoalTrack(db);
  throws(() => run(db, "INSERT INTO pieces (id, track_id, goal_id, status) VALUES ('pcx', 't1', 'g1', 'bogus')"), /CHECK/, "pieces status");
  throws(() => run(db, "INSERT INTO child_sessions (id, piece_id, track_id, goal_id, command_id, attempt_no, status) VALUES ('csx', 'pc1', 't1', 'g1', 'c1', 1, 'bogus')"), /CHECK/, "child_sessions status");
  throws(() => run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES ('cx', 't1', 'g1', 1, 'bogus')"), /CHECK/, "commands state");
  throws(() => run(db, "INSERT INTO needs_you_decisions (id, command_id, command_track_id, command_attempt_no, status) VALUES ('dx', 'c1', 't1', 1, 'bogus')"), /CHECK/, "needs_you status");
});

check("D05", "FKs enforced with PRAGMA foreign_keys=ON: wrong goal on piece, dangling command FK", () => {
  const db = freshDb();
  seedGoalTrack(db);
  run(db, "INSERT INTO goals (id) VALUES ('g2')");
  throws(() => run(db, "INSERT INTO pieces (id, track_id, goal_id) VALUES ('pc1', 't1', 'g2')"),
    /FOREIGN KEY/, "piece (track_id,goal_id) must match tracks");
  throws(() => run(db, "INSERT INTO child_sessions (id, piece_id, track_id, goal_id, command_id, attempt_no) VALUES ('cs1', 'pc1', 't1', 'g1', 'c-missing', 1)"),
    /FOREIGN KEY/, "child_sessions command FK");
  throws(() => run(db, "INSERT INTO needs_you_decisions (id, command_id, command_track_id, command_attempt_no) VALUES ('d1', 'c-missing', 't1', 1)"),
    /FOREIGN KEY/, "needs_you command FK");
});

check("D06", "commands_terminal_time_ck: terminal state needs finished_at, non-terminal must have NULL", () => {
  const db = freshDb();
  seedGoalTrack(db);
  throws(() => run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES ('c1', 't1', 'g1', 1, 'done')"),
    /CHECK/, "done without finished_at");
  throws(() => run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state, finished_at) VALUES ('c1', 't1', 'g1', 1, 'running', '2026-12-11T00:00:00.000Z')"),
    /CHECK/, "running with finished_at");
  run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state, finished_at) VALUES ('c1', 't1', 'g1', 1, 'done', '2026-12-11T00:00:00.000Z')");
  eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, "done", "done insert ok");
});

check("D07", "transition-guard trigger: queued->running->done is a valid path; queued->done is not", () => {
  const db = freshDb();
  seedGoalTrack(db);
  run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES ('c1', 't1', 'g1', 1, 'queued')");
  throws(() => run(db, "UPDATE commands SET state = 'done', finished_at = '2026-12-11T00:00:00.000Z' WHERE id = 'c1'"),
    /invalid command transition/, "queued->done forbidden");
  run(db, "UPDATE commands SET state = 'running' WHERE id = 'c1'");
  eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, "running", "queued->running");
  run(db, "UPDATE commands SET state = 'done', finished_at = '2026-12-11T00:00:00.000Z' WHERE id = 'c1'");
  eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, "done", "running->done");
});

check("D07b", "transition-guard trigger: blocked-needs-you -> done is forbidden, -> running is allowed", () => {
  const db = freshDb();
  seedGoalTrack(db);
  run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES ('c1', 't1', 'g1', 1, 'queued')");
  run(db, "UPDATE commands SET state = 'running' WHERE id = 'c1'");
  run(db, "UPDATE commands SET state = 'blocked-needs-you' WHERE id = 'c1'");
  throws(() => run(db, "UPDATE commands SET state = 'done', finished_at = '2026-12-11T00:00:00.000Z' WHERE id = 'c1'"),
    /invalid command transition/, "blocked->done forbidden");
  run(db, "UPDATE commands SET state = 'running' WHERE id = 'c1'");
  run(db, "UPDATE commands SET state = 'done', finished_at = '2026-12-11T00:00:00.000Z' WHERE id = 'c1'");
  eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, "done", "blocked->running->done");
  throws(() => run(db, "UPDATE commands SET state = 'running', finished_at = NULL WHERE id = 'c1'"),
    /invalid command transition/, "done is terminal");
});

check("D08", "partial unique index: one open decision per command; a second open insert fails, a new one after resolve succeeds", () => {
  const db = freshDb();
  seedBlocked(db);
  throws(() => run(db, "INSERT INTO needs_you_decisions (id, command_id, command_track_id, command_attempt_no) VALUES ('d2', 'c1', 't1', 1)"),
    /UNIQUE/, "second open decision");
  resolveNeedsYouDecision(db, { commandId: "c1", decision: "approve", now: "2026-12-11T06:00:00.000Z" });
  run(db, "INSERT INTO needs_you_decisions (id, command_id, command_track_id, command_attempt_no) VALUES ('d2', 'c1', 't1', 1)");
  eq(get(db, "SELECT COUNT(*) AS n FROM needs_you_decisions WHERE command_id = 'c1' AND status = 'open'").n, 1, "one open after re-insert");
});

check("D09", "needs_you_resolution_ck: resolved requires resolution AND resolved_at", () => {
  const db = freshDb();
  seedBlocked(db);
  throws(() => run(db, "UPDATE needs_you_decisions SET status = 'resolved' WHERE id = 'd1'"),
    /CHECK/, "resolved without resolution/resolved_at");
  throws(() => run(db, "UPDATE needs_you_decisions SET status = 'resolved', resolution = 'approve' WHERE id = 'd1'"),
    /CHECK/, "resolved without resolved_at");
});

// ---------------------------------------------------------------- resolve branches
for (const [decision, expectState] of [
  ["approve", "running"],
  ["deny", "failed"],
  ["cancel", "cancelled"],
]) {
  check(`D10-${decision}`, `resolve ${decision}: decision resolved + command ${expectState}`, () => {
    const db = freshDb();
    seedBlocked(db);
    const out = resolveNeedsYouDecision(db, { commandId: "c1", decision, now: "2026-12-11T06:00:00.000Z" });
    eq(out.decision, decision, "returned decision");
    eq(get(db, "SELECT status FROM needs_you_decisions WHERE id = 'd1'").status, "resolved", "decision resolved");
    eq(get(db, "SELECT resolution FROM needs_you_decisions WHERE id = 'd1'").resolution, decision, "resolution recorded");
    eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, expectState, "command state");
    if (expectState === "running") {
      eq(get(db, "SELECT finished_at FROM commands WHERE id = 'c1'").finished_at, null, "running has no finished_at");
    } else {
      eq(get(db, "SELECT finished_at FROM commands WHERE id = 'c1'").finished_at, "2026-12-11T06:00:00.000Z", "terminal finished_at");
    }
    throws(() => resolveNeedsYouDecision(db, { commandId: "c1", decision: "approve" }), /not blocked-needs-you|not found/, "second resolve fails");
  });
}

check("D11", "resolve approve-and-complete: blocked->running->done in two steps, one finished_at", () => {
  const db = freshDb();
  seedBlocked(db);
  resolveNeedsYouDecision(db, { commandId: "c1", decision: "approve-and-complete", now: "2026-12-11T06:00:00.000Z" });
  const c = get(db, "SELECT state, finished_at FROM commands WHERE id = 'c1'");
  eq(c.state, "done", "done");
  eq(c.finished_at, "2026-12-11T06:00:00.000Z", "finished_at");
});

check("D12", "resolve continue: old command cancelled, new queued COMMAND attempt_no+1, new id returned", () => {
  const db = freshDb();
  seedBlocked(db);
  const out = resolveNeedsYouDecision(db, { commandId: "c1", decision: "continue", now: "2026-12-11T06:00:00.000Z" });
  if (!out.newCommandId || out.newCommandId === "c1") throw new Error("new command id missing");
  eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, "cancelled", "old cancelled");
  const nc = get(db, "SELECT * FROM commands WHERE id = ?", out.newCommandId);
  eq(nc.state, "queued", "new queued");
  eq(nc.attempt_no, 2, "attempt_no+1");
  eq(nc.track_id, "t1", "same track");
  eq(nc.goal_id, "g1", "same goal");
});

check("D13", "continueCommand full function: same as the continue branch, returns only the new id", () => {
  const db = freshDb();
  seedBlocked(db);
  const newId = continueCommand(db, { commandId: "c1", now: "2026-12-11T06:00:00.000Z" });
  eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, "cancelled", "old cancelled");
  eq(get(db, "SELECT state FROM commands WHERE id = ?", newId).state, "queued", "new queued");
  eq(get(db, "SELECT resolution FROM needs_you_decisions WHERE id = 'd1'").resolution, "continue", "resolution continue");
});

check("D14", "resolve errors: unknown command, non-blocked command, invalid decision, no open decision", () => {
  const db = freshDb();
  seedBlocked(db);
  throws(() => resolveNeedsYouDecision(db, { commandId: "nope", decision: "approve" }), /command not found/, "unknown command");
  throws(() => resolveNeedsYouDecision(db, { commandId: "c1", decision: "explode" }), /invalid decision/, "invalid decision");
  run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES ('c2', 't1', 'g1', 1, 'queued')");
  throws(() => resolveNeedsYouDecision(db, { commandId: "c2", decision: "approve" }), /not blocked-needs-you/, "non-blocked");
  // Open decision deleted -> "open decision not found" (decision row gone,
  // command still blocked). Use a fresh db: blocked command, no decision row.
  const db2 = freshDb();
  seedGoalTrack(db2);
  run(db2, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES ('c9', 't1', 'g1', 1, 'blocked-needs-you')");
  throws(() => resolveNeedsYouDecision(db2, { commandId: "c9", decision: "approve" }), /open needs-you decision not found/, "no open decision");
});

check("D15", "withdraw: decision cancelled + resolution NULL, command untouched, slot freed for a new open decision", () => {
  const db = freshDb();
  seedBlocked(db);
  const out = withdrawNeedsYouDecision(db, { commandId: "c1", now: "2026-12-11T06:00:00.000Z" });
  eq(out.status, "cancelled", "withdrawn status");
  const d = get(db, "SELECT status, resolution FROM needs_you_decisions WHERE id = 'd1'");
  eq(d.status, "cancelled", "row cancelled");
  eq(d.resolution, null, "resolution NULL");
  eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, "blocked-needs-you", "command untouched");
  run(db, "INSERT INTO needs_you_decisions (id, command_id, command_track_id, command_attempt_no) VALUES ('d2', 'c1', 't1', 1)");
  eq(openDecisionForCommand(db, "c1").id, "d2", "new open decision found");
  throws(() => withdrawNeedsYouDecision(db, { commandId: "nope" }), /not found/, "withdraw without open decision");
});

// ---------------------------------------------------------------- finalize / active
check("D16", "finalizeGoal: throws with non-terminal tracks; succeeds when all done/cancelled; second call throws", () => {
  const db = freshDb();
  seedGoalTrack(db);
  throws(() => finalizeGoal(db, { goalId: "g1" }), /non-terminal tracks/, "active track blocks");
  run(db, "UPDATE tracks SET status = 'done' WHERE id = 't1'");
  const out = finalizeGoal(db, { goalId: "g1", now: "2026-12-11T06:00:00.000Z" });
  eq(out.status, "completed", "completed");
  eq(get(db, "SELECT status, completed_at FROM goals WHERE id = 'g1'").completed_at, "2026-12-11T06:00:00.000Z", "completed_at");
  throws(() => finalizeGoal(db, { goalId: "g1" }), /not finalizable/, "already completed");
  throws(() => finalizeGoal(db, { goalId: "nope" }), /goal not found/, "unknown goal");
});

check("D17", "finalizeTrack: throws with non-terminal pieces; succeeds when pieces done/waived/cancelled", () => {
  const db = freshDb();
  seedGoalTrack(db);
  run(db, "INSERT INTO pieces (id, track_id, goal_id, status) VALUES ('p1', 't1', 'g1', 'pending')");
  throws(() => finalizeTrack(db, { trackId: "t1" }), /non-terminal pieces/, "pending piece blocks");
  run(db, "UPDATE pieces SET status = 'waived' WHERE id = 'p1'");
  const out = finalizeTrack(db, { trackId: "t1", now: "2026-12-11T06:00:00.000Z" });
  eq(out.status, "done", "done");
  eq(get(db, "SELECT finished_at FROM tracks WHERE id = 't1'").finished_at, "2026-12-11T06:00:00.000Z", "finished_at");
});

check("D18", "finalizeTrack child check: retry-less failed child blocks; retried failed child passes; queued child blocks", () => {
  const db = freshDb();
  seedGoalTrack(db);
  run(db, "INSERT INTO pieces (id, track_id, goal_id, status) VALUES ('p1', 't1', 'g1', 'done')");
  run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state, finished_at) VALUES ('c1', 't1', 'g1', 1, 'failed', '2026-12-11T00:00:00.000Z')");
  run(db, "INSERT INTO child_sessions (id, piece_id, track_id, goal_id, command_id, attempt_no, status, finished_at) VALUES ('cs1', 'p1', 't1', 'g1', 'c1', 1, 'failed', '2026-12-11T00:00:00.000Z')");
  throws(() => finalizeTrack(db, { trackId: "t1" }), /non-final child sessions/, "retry-less failed blocks");
  run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state) VALUES ('c2', 't1', 'g1', 2, 'queued')");
  run(db, "INSERT INTO child_sessions (id, piece_id, track_id, goal_id, command_id, attempt_no, retry_of_child_id, status) VALUES ('cs2', 'p1', 't1', 'g1', 'c2', 2, 'cs1', 'queued')");
  throws(() => finalizeTrack(db, { trackId: "t1" }), /non-final child sessions/, "queued retry blocks");
  run(db, "UPDATE child_sessions SET status = 'done', finished_at = '2026-12-11T01:00:00.000Z' WHERE id = 'cs2'");
  run(db, "UPDATE commands SET state = 'running' WHERE id = 'c2'");
  run(db, "UPDATE commands SET state = 'done', finished_at = '2026-12-11T01:00:00.000Z' WHERE id = 'c2'");
  const out = finalizeTrack(db, { trackId: "t1", now: "2026-12-11T06:00:00.000Z" });
  eq(out.status, "done", "retried failed + done retry finalises");
});

check("D19", "goalIsActive: active track true; running piece true; all terminal false", () => {
  const db = freshDb();
  run(db, "INSERT INTO goals (id, status) VALUES ('g1', 'draft')");
  eq(goalIsActive(db, "g1"), false, "draft goal, no tracks");
  run(db, "INSERT INTO tracks (id, goal_id, status) VALUES ('t1', 'g1', 'active')");
  eq(goalIsActive(db, "g1"), true, "active track");
  run(db, "UPDATE tracks SET status = 'paused' WHERE id = 't1'");
  eq(goalIsActive(db, "g1"), false, "paused track, no active pieces");
  run(db, "INSERT INTO pieces (id, track_id, goal_id, status) VALUES ('p1', 't1', 'g1', 'running')");
  eq(goalIsActive(db, "g1"), true, "running piece");
  run(db, "UPDATE pieces SET status = 'done' WHERE id = 'p1'");
  eq(goalIsActive(db, "g1"), false, "done piece");
  eq(GOAL_IS_ACTIVE_SQL.includes("blocked-needs-you"), true, "SQL covers blocked pieces");
  throws(() => goalIsActive(db, ""), /goalId is required/, "empty goalId");
});

// ---------------------------------------------------------------- expiry
check("D20", "isExpired: boundary created+TTL <= now counts as expired; TTL override works", () => {
  eq(isExpired("2026-12-08T06:00:00.000Z", "2026-12-11T06:00:00.000Z"), true, "exactly 72h = expired");
  eq(isExpired("2026-12-08T06:00:01.000Z", "2026-12-11T06:00:00.000Z"), false, "1s short = not expired");
  eq(isExpired("2026-12-11T05:00:00.000Z", "2026-12-11T06:00:00.000Z", 3600), true, "custom TTL 1h");
  eq(isExpired("2026-12-11T05:00:01.000Z", "2026-12-11T06:00:00.000Z", 3600), false, "custom TTL 1s short");
  throws(() => isExpired("not-a-date"), /ISO 8601/, "bad createdAt");
  throws(() => isExpired("2026-12-11T00:00:00.000Z", "2026-12-11T01:00:00.000Z", -1), /non-negative/, "negative TTL");
});

check("D21", "expireDueNeedsYouDecisions: flips open past-TTL to expired, fails its blocked command, leaves fresh ones", () => {
  const db = freshDb();
  seedBlocked(db, { commandId: "c1", decisionId: "d1", createdAt: "2026-12-08T05:00:00.000Z" });
  seedBlocked(db, { commandId: "c2", decisionId: "d2", createdAt: "2026-12-11T05:00:00.000Z" });
  const out = expireDueNeedsYouDecisions(db, { now: "2026-12-11T06:00:00.000Z" });
  eq(out.expiredCount, 1, "one expired");
  eq(out.expired[0].decisionId, "d1", "old decision expired");
  eq(out.expired[0].commandFailed, true, "blocked command failed");
  eq(get(db, "SELECT status FROM needs_you_decisions WHERE id = 'd1'").status, "expired", "d1 expired");
  eq(get(db, "SELECT state FROM commands WHERE id = 'c1'").state, "failed", "c1 failed");
  eq(get(db, "SELECT status FROM needs_you_decisions WHERE id = 'd2'").status, "open", "d2 still open");
  eq(get(db, "SELECT state FROM commands WHERE id = 'c2'").state, "blocked-needs-you", "c2 still blocked");
  eq(openDecisionForCommand(db, "c1"), null, "no open decision for expired command");
});

check("D22", "expireDueDecisionsSql: returns both statements with the sweep timestamp and cutoff", () => {
  const out = expireDueDecisionsSql("2026-12-11T06:00:00.000Z");
  eq(out.expireDecisions.params[0], "2026-12-11T06:00:00.000Z", "resolved_at = sweep time");
  eq(out.expireDecisions.params[1], "2026-12-08T06:00:00.000Z", "cutoff = now - 72h");
  if (!/status = 'expired'/.test(out.expireDecisions.sql)) throw new Error("expire SQL must set expired");
  if (!/state = 'failed'/.test(out.failCommands.sql)) throw new Error("fail SQL must set failed");
  eq(out.failCommands.params[0], "2026-12-11T06:00:00.000Z", "fail finished_at = sweep time");
});

check("D23", "child_sessions retry_not_self CHECK and same-track retry FK", () => {
  const db = freshDb();
  seedGoalTrack(db);
  run(db, "INSERT INTO pieces (id, track_id, goal_id, status) VALUES ('p1', 't1', 'g1', 'done')");
  run(db, "INSERT INTO commands (id, track_id, goal_id, attempt_no, state, finished_at) VALUES ('c1', 't1', 'g1', 1, 'failed', '2026-12-11T00:00:00.000Z')");
  throws(() => run(db, "INSERT INTO child_sessions (id, piece_id, track_id, goal_id, command_id, attempt_no, retry_of_child_id, status) VALUES ('cs1', 'p1', 't1', 'g1', 'c1', 1, 'cs1', 'failed')"),
    /CHECK/, "retry of self rejected");
  throws(() => run(db, "INSERT INTO child_sessions (id, piece_id, track_id, goal_id, command_id, attempt_no, retry_of_child_id, status) VALUES ('cs1', 'p1', 't1', 'g1', 'c1', 1, 'cs-missing', 'failed')"),
    /FOREIGN KEY/, "retry of missing child rejected");
});

console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }));
process.exit(fail === 0 ? 0 : 1);
