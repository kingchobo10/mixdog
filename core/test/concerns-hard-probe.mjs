import * as m from "../index.js";
import assert from "node:assert/strict";
import { closeSync, existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const {
  createBot,
  splitGoal,
  enqueueChildSessions,
  planChildSessions,
  advanceAfterMerge,
  resumeBot,
  childSessionRecord,
  createInbox,
  addItem,
  decide,
  createSchedule,
  markScheduleRan,
  shouldRun,
  parseHHMM,
  acquireLock,
  releaseLock,
  withLock,
  isLocked,
  lockPath,
  deviceFingerprint,
  createCommand,
  createSeenRegistry,
  checkAndMarkDuplicate,
  isDuplicate,
  showLoginWindow,
  markLoggedIn,
  markLoginFailed,
  createLoginSession,
  markMixdogMerged,
  assertLoginClean,
  deleteSchedule,
  validateRouteProfile,
  checkMenuEffortFast,
  createManifest,
  assertNoPostgres,
  assertNoCredentialInConfig,
  monitorWorkQueue,
  monitorChildSessions,
  createMonitorSnapshot,
  validateMonitorSnapshot,
  pluginAddVerificationRecord,
  assertPluginAddNotClaimedBeforePc,
  assertPluginSystemUntouched,
} = m;

const results = [];
const tempDirs = [];

function tmpDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function probe(id, name, fn) {
  try {
    fn();
    results.push({ id, name, ok: true });
    console.log(`PASS ${id} ${name}`);
  } catch (err) {
    results.push({ id, name, ok: false, err });
    console.log(`FAIL ${id} ${name} — ${err && err.message ? err.message : String(err)}`);
  }
}

// 1. EDGE
probe("H-01", "createBot empty goal throws", () => {
  assert.throws(() => createBot({ goal: "" }), /goal must be a non-empty string/);
});

probe("H-02", "createBot null goal throws", () => {
  assert.throws(() => createBot({ goal: null }), /goal must be a string/);
});

probe("H-03", "splitGoal undefined throws", () => {
  assert.throws(() => splitGoal(undefined), /goal must be a string/);
});

probe("H-04", "goal over MAX_GOAL_LENGTH (100000) throws; 100000 accepted", () => {
  const goal = "x".repeat(1_000_000);
  assert.throws(() => createBot({ goal }), /at most 100000 characters/);
  const okBot = createBot({ goal: "x".repeat(100000) });
  assert.equal(okBot.goal.length, 100000);
});

probe("H-05", "emoji command text preserved", () => {
  const cmd = createCommand({ accountId: "a", deviceId: "d", text: "😀" });
  assert.equal(cmd.text, "😀");
});

probe("H-06", "lone surrogate fingerprint returns 32 hex", () => {
  const fp = deviceFingerprint({ deviceId: "\uD800", deviceName: "n", platform: "p" });
  assert.match(fp, /^[0-9a-f]{32}$/);
});

probe("H-07", "NUL deviceId fingerprint returns 32 hex", () => {
  const fp = deviceFingerprint({ deviceId: "\0", deviceName: "n", platform: "p" });
  assert.match(fp, /^[0-9a-f]{32}$/);
});

probe("H-08", "newline in HH:MM throws", () => {
  assert.throws(() => parseHHMM("00:\n0"), /time must be HH:MM/);
});

probe("H-09", "prototype-pollution keys are benign for credential guard", () => {
  const cfg = JSON.parse('{"__proto__":"x","constructor":"y","prototype":"z"}');
  assert.equal(assertNoCredentialInConfig(cfg), true);
});

probe("H-10", "negative zero cap throws", () => {
  assert.throws(() => createBot({ goal: "g", maxConcurrentChildSessions: -0 }), /positive integer/);
});

probe("H-11", "NaN cap throws", () => {
  assert.throws(() => createBot({ goal: "g", maxConcurrentChildSessions: NaN }), /positive integer/);
});

probe("H-12", "Infinity cap throws", () => {
  assert.throws(() => createBot({ goal: "g", maxConcurrentChildSessions: Infinity }), /positive integer/);
});

probe("H-13", "BigInt cap throws", () => {
  assert.throws(() => createBot({ goal: "g", maxConcurrentChildSessions: 4n }), /positive integer/);
});

probe("H-14", "array where boundary object expected throws", () => {
  assert.throws(() => createManifest({ seam: "agents", deviceId: "d", boundary: [] }), /boundary\.toolMode is required/);
});

probe("H-15", "object where array expected throws TypeError", () => {
  assert.throws(() => planChildSessions({}), TypeError);
});

// 2. CONCURRENCY
probe("H-16", "same-file tasks are one sequential chain", () => {
  const { running, queued } = enqueueChildSessions(
    [{ id: 1, files: ["a"] }, { id: 2, files: ["a"] }],
    4
  );
  assert.equal(running.length, 1);
  assert.equal(queued.length, 1);
  assert.equal(running[0].id, 1);
});

probe("H-17", "cap=1 with many tasks runs one and queues rest", () => {
  const tasks = Array.from({ length: 5 }, (_, i) => ({ id: i, files: [`f${i}`] }));
  const { running, queued } = enqueueChildSessions(tasks, 1);
  assert.equal(running.length, 1);
  assert.equal(queued.length, 4);
});

probe("H-18", "duplicate Needs You id in burst throws", () => {
  let inbox = createInbox();
  inbox = addItem(inbox, "decisions", { id: "x" });
  assert.throws(() => addItem(inbox, "decisions", { id: "x" }), /duplicate item id/);
});

probe("H-19", "lock acquire interleaved then release then reacquire", () => {
  const dir = tmpDir("mb-lock-19-");
  const lock1 = acquireLock(dir);
  try {
    assert.throws(() => acquireLock(dir), /another Mixdog writer is running/);
    releaseLock(lock1);
    const lock2 = acquireLock(dir);
    releaseLock(lock2);
    assert.equal(isLocked(dir), false);
  } finally {
    releaseLock(lock1);
  }
});

probe("H-20", "double release is allowed and leaves no lock", () => {
  const dir = tmpDir("mb-lock-20-");
  const lock = acquireLock(dir);
  releaseLock(lock);
  releaseLock(lock);
  assert.equal(isLocked(dir), false);
});

probe("H-21", "withLock re-entry throws busy", () => {
  const dir = tmpDir("mb-lock-21-");
  assert.throws(() => withLock(dir, () => withLock(dir, () => {})), /another Mixdog writer is running/);
  assert.equal(isLocked(dir), false);
});

probe("H-22", "Needs You decide twice throws", () => {
  let inbox = createInbox();
  inbox = addItem(inbox, "decisions", { id: "d1" });
  inbox = decide(inbox, "decisions", "d1", "yes");
  assert.throws(() => decide(inbox, "decisions", "d1", "no"), /already decided/);
});

probe("H-23", "scheduler shouldRun twice same minute is false", () => {
  const s = createSchedule({ time: "10:00", task: "t" });
  const ran = markScheduleRan(s, "2026-01-01T10:00:30Z");
  assert.equal(shouldRun(ran, "10:00", "2026-01-01"), false);
});

probe("H-24", "cap=2 three chains runs only heads", () => {
  const tasks = [
    { id: "a1", files: ["a"] }, { id: "a2", files: ["a"] },
    { id: "b1", files: ["b"] }, { id: "b2", files: ["b"] },
    { id: "c1", files: ["c"] }, { id: "c2", files: ["c"] },
  ];
  const { running, queued } = enqueueChildSessions(tasks, 2);
  assert.equal(running.length, 2);
  assert.equal(queued.length, 4);
  assert.deepEqual(running.map((x) => x.id), ["a1", "b1"]);
});

probe("H-25", "duplicate remote command is detected once", () => {
  const reg = createSeenRegistry();
  assert.equal(checkAndMarkDuplicate(reg, "c1"), false);
  assert.equal(checkAndMarkDuplicate(reg, "c1"), true);
});

probe("H-26", "failed second acquire does not release first lock", () => {
  const dir = tmpDir("mb-lock-26-");
  const lock = acquireLock(dir);
  try {
    assert.throws(() => acquireLock(dir), /another Mixdog writer is running/);
    assert.equal(isLocked(dir), true);
    releaseLock(lock);
    assert.equal(isLocked(dir), false);
  } finally {
    releaseLock(lock);
  }
});

// 3. WRONG INPUT
probe("H-27", "number deviceId to fingerprint throws", () => {
  assert.throws(
    () => deviceFingerprint({ deviceId: 123, deviceName: "n", platform: "p" }),
    /deviceId is required/
  );
});

probe("H-28", "string where login window object expected throws", () => {
  assert.throws(() => showLoginWindow("idle"), /login window can only be shown from idle/);
});

probe("H-29", "function where schedule id expected throws", () => {
  assert.throws(() => deleteSchedule([], () => {}), /no such schedule/);
});

probe("H-30", "failed -> logged-in transition throws", () => {
  assert.throws(() => markLoggedIn({ state: "failed" }), /cannot mark logged in from state: failed/);
});

probe("H-31", "stopped bot cannot advance after merge", () => {
  assert.throws(() => advanceAfterMerge({ status: "stopped" }, { prUrl: "x" }), /only an active bot/);
});

probe("H-32", "active bot cannot be resumed", () => {
  assert.throws(() => resumeBot({ status: "active" }, { byUser: true }), /cannot resume a bot in status: active/);
});

probe("H-33", "decide on missing item throws", () => {
  assert.throws(() => decide(createInbox(), "decisions", "missing", "yes"), /no such item/);
});

probe("H-34", "decide on unknown kind throws", () => {
  assert.throws(() => decide(createInbox(), "bad", "id", "yes"), /unknown kind/);
});

probe("H-35", "childSessionRecord bad status throws", () => {
  assert.throws(() => childSessionRecord({ id: "1", title: "t", status: "weird" }), /unknown child status/);
});

probe("H-36", "resume without byUser throws", () => {
  assert.throws(() => resumeBot({ status: "paused-pc-off" }), /explicit user action/);
});

probe("H-37", "advance without prUrl throws", () => {
  assert.throws(() => advanceAfterMerge({ status: "active" }, { nextGoal: "x" }), /prUrl is required/);
});

probe("H-38", "markLoggedIn from idle throws", () => {
  assert.throws(() => markLoggedIn({ state: "idle" }), /cannot mark logged in from state: idle/);
});

probe("H-39", "isDuplicate with non-Set registry throws", () => {
  assert.throws(() => isDuplicate([], "x"), /seen-registry Set/);
});

// 4. BOUNDARY
probe("H-40", "enqueue cap 0 throws", () => {
  assert.throws(() => enqueueChildSessions([], 0), /cap must be a positive integer/);
});

probe("H-41", "enqueue cap 1 works", () => {
  const r = enqueueChildSessions(
    [{ id: 1, files: ["a"] }, { id: 2, files: ["b"] }],
    1
  );
  assert.equal(r.running.length, 1);
  assert.equal(r.queued.length, 1);
});

probe("H-42", "enqueue cap 2 works", () => {
  const r = enqueueChildSessions(
    [{ id: 1, files: ["a"] }, { id: 2, files: ["b"] }, { id: 3, files: ["c"] }],
    2
  );
  assert.equal(r.running.length, 2);
  assert.equal(r.queued.length, 1);
});

probe("H-43", "enqueue MAX_SAFE_INTEGER cap runs all", () => {
  const tasks = [{ id: 1, files: ["a"] }, { id: 2, files: ["b"] }, { id: 3, files: ["c"] }];
  const r = enqueueChildSessions(tasks, Number.MAX_SAFE_INTEGER);
  assert.equal(r.running.length, 3);
  assert.equal(r.queued.length, 0);
});

probe("H-44", "effort max passes validation", () => {
  assert.equal(
    validateRouteProfile({ routes: { lead: { provider: "p", model: "m", effort: "max" } } }),
    true
  );
});

probe("H-45", "unknown effort throws", () => {
  assert.throws(
    () => validateRouteProfile({ routes: { lead: { provider: "p", model: "m", effort: "ultra" } } }),
    /unknown effort/
  );
});

probe("H-46", "null effort passes validation", () => {
  assert.equal(
    validateRouteProfile({ routes: { lead: { provider: "p", model: "m", effort: null } } }),
    true
  );
});

probe("H-47", "menu role effort above lead cap throws", () => {
  const profile = { routes: { lead: { provider: "p", model: "m", effort: "medium" } } };
  assert.throws(
    () => checkMenuEffortFast({ roles: [{ effort: "high" }] }, profile, "worker"),
    /exceeds the lead effort cap/
  );
});

probe("H-48", "menu role effort exactly at lead cap passes", () => {
  const profile = { routes: { lead: { provider: "p", model: "m", effort: "high" } } };
  assert.equal(checkMenuEffortFast({ roles: [{ effort: "high" }] }, profile, "worker"), true);
});

probe("H-49", "parseHHMM boundaries", () => {
  assert.equal(parseHHMM("00:00"), 0);
  assert.equal(parseHHMM("23:59"), 1439);
  assert.throws(() => parseHHMM("24:00"), /out of range/);
  assert.throws(() => parseHHMM("25:61"), /out of range/);
  assert.throws(() => parseHHMM("9:5"), /time must be HH:MM/);
});

probe("H-50", "deviceId length 0 throws and length 1 works", () => {
  assert.throws(
    () => createManifest({ seam: "agents", deviceId: "", boundary: { toolMode: null } }),
    /deviceId is required/
  );
  const manifest = createManifest({ seam: "agents", deviceId: "x", boundary: { toolMode: null } });
  assert.equal(manifest.deviceId, "x");
});

probe("H-51", "empty routes object throws", () => {
  assert.throws(() => validateRouteProfile({ routes: {} }), /routes가 비어 있음/);
});

probe("H-52", "goal empty throws and goal x works", () => {
  assert.throws(() => createBot({ goal: "" }), /goal must be a non-empty string/);
  const bot = createBot({ goal: "x" });
  assert.equal(bot.goal, "x");
});

// 5. FAILURE PATHS
probe("H-53", "login fail with empty reason throws", () => {
  assert.throws(() => markLoginFailed({ state: "showing" }, ""), /failure reason is required/);
});

probe("H-54", "login fail with missing reason throws", () => {
  assert.throws(() => markLoginFailed({ state: "showing" }), /failure reason is required/);
});

probe("H-55", "token guard null profile throws", () => {
  assert.throws(() => validateRouteProfile(null), /route-profile is required/);
});

probe("H-56", "token guard partial route throws", () => {
  assert.throws(
    () => validateRouteProfile({ routes: { lead: { provider: "p" } } }),
    /needs provider and model/
  );
});

probe("H-57", "Postgres guard nested array throws", () => {
  assert.throws(
    () => assertNoPostgres({ nested: [{ storage: "postgres" }] }),
    /PostgreSQL\/pgvector is excluded/
  );
});

probe("H-58", "credential guard nested array throws", () => {
  assert.throws(
    () => assertNoCredentialInConfig({ nested: [{ apiToken: "x" }] }),
    /credentials/
  );
});

probe("H-59", "lock on missing directory throws ENOENT", () => {
  const missingDir = join(tmpdir(), `mb-missing-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  assert.throws(() => acquireLock(missingDir), { code: "ENOENT" });
});

probe("H-60", "lock file already present throws busy", () => {
  const dir = tmpDir("mb-lock-60-");
  writeFileSync(lockPath(dir), "x");
  assert.throws(() => acquireLock(dir), /another Mixdog writer is running/);
});

probe("H-61", "releaseLock with manually closed fd releases", () => {
  const dir = tmpDir("mb-lock-61-");
  const lock = acquireLock(dir);
  closeSync(lock.fd);
  releaseLock(lock);
  assert.equal(lock.closed, true);
  assert.equal(lock.released, true);
  assert.equal(isLocked(dir), false);
});

probe("H-62", "releaseLock unprovable handle throws; wrong-path file untouched", () => {
  const dir = tmpDir("mb-lock-62-");
  const wrong = join(dir, "corrupt.lock");
  writeFileSync(wrong, "x");
  const bad = { fd: -1, path: wrong, released: false, closed: false };
  assert.throws(() => releaseLock(bad), /not a \.musebot-write\.lock file/);
  assert.equal(existsSync(wrong), true); // wrong-path file is NOT unlinked
  const p = lockPath(dir);
  writeFileSync(p, "x");
  const lock = { fd: -1, path: p, released: false, closed: false };
  assert.throws(() => releaseLock(lock), /cannot prove ownership/);
  assert.equal(existsSync(p), true); // unproven handle must not unlink
});

probe("H-63", "releaseLock unlink race marks released", () => {
  const dir = tmpDir("mb-lock-63-");
  const lock = acquireLock(dir);
  unlinkSync(lock.path);
  releaseLock(lock);
  assert.equal(lock.released, true);
  assert.equal(isLocked(dir), false);
});

probe("H-64", "credential key casing and positions throw", () => {
  for (const key of ["apiToken", "APITOKEN", "myApiToken", "secretKey", "passwordHash"]) {
    assert.throws(() => assertNoCredentialInConfig({ [key]: "v" }), /credentials/);
  }
});

probe("H-65", "plural credential keys throw; non-credential compounds pass", () => {
  for (const key of ["api_keys", "tokens", "apiKeys", "secrets"]) {
    assert.throws(() => assertNoCredentialInConfig({ [key]: "v" }), /must not contain credentials/);
  }
  for (const key of ["max_tokens", "tokenizer", "token_budget", "token-id", "tokens_count"]) {
    assert.equal(assertNoCredentialInConfig({ [key]: "v" }), true);
  }
});

probe("H-66", "Postgres prose value passes", () => {
  assert.equal(assertNoPostgres({ notes: "postgres migration planned" }), true);
});

probe("H-67", "Postgres array form throws", () => {
  assert.throws(() => assertNoPostgres({ storage: ["postgres"] }), /PostgreSQL\/pgvector is excluded/);
});

probe("H-68", "credential prose value passes", () => {
  assert.equal(assertNoCredentialInConfig({ notes: "no token here" }), true);
});

probe("H-69", "markLoginFailed from idle throws", () => {
  assert.throws(
    () => markLoginFailed({ state: "idle" }, "x"),
    /cannot mark login failed from state: idle/
  );
});

probe("H-70", "createLoginSession missing accountId throws", () => {
  assert.throws(
    () => createLoginSession({ deviceId: "d", deviceName: "n", platform: "p" }),
    /accountId is required/
  );
});

probe("H-71", "markMixdogMerged invalid manifest throws", () => {
  assert.throws(() => markMixdogMerged({}, { capabilities: [] }), /cannot mark merged/);
});

probe("H-72", "assertLoginClean rejects token key and allows prose", () => {
  assert.throws(() => assertLoginClean({ token: "x" }), /key material/);
  assert.equal(assertLoginClean({ description: "token" }), true);
});

// Extra monitor / plugin / edge
probe("H-73", "whitespace-only goal throws (concerns fix)", () => {
  assert.throws(() => createBot({ goal: "   " }), /goal must be a non-empty string/);
  assert.throws(() => splitGoal("   "), /goal must be a non-empty string/);
});

probe("H-74", "monitorWorkQueue both items and running throws", () => {
  assert.throws(
    () => monitorWorkQueue({ items: [], running: [{ status: "working" }] }),
    /either \{ running, queued \} or \{ items \}/
  );
});

probe("H-75", "monitorChildSessions non-array throws", () => {
  assert.throws(() => monitorChildSessions("x"), /must be an array/);
});

probe("H-76", "createMonitorSnapshot invalid now throws", () => {
  assert.throws(
    () => createMonitorSnapshot({ now: "not-a-date" }),
    /emittedAt must be an ISO 8601 string/
  );
});

probe("H-77", "validateMonitorSnapshot accepts a valid frozen snapshot", () => {
  const snap = createMonitorSnapshot({ now: "2026-01-01T00:00:00.000Z" });
  const check = validateMonitorSnapshot(snap);
  assert.equal(check.valid, true, check.errors.join("; "));
});

probe("H-78", "pluginAddVerificationRecord missing pluginId throws", () => {
  assert.throws(() => pluginAddVerificationRecord({}), /pluginId/);
});

probe("H-79", "plugin add status disagreement throws", () => {
  assert.throws(
    () => assertPluginAddNotClaimedBeforePc({ checkedOnPc: false, status: "checked-on-pc" }),
    /must not be reported as verified/
  );
});

probe("H-80", "assertPluginSystemUntouched missing file throws", () => {
  assert.throws(
    () => assertPluginSystemUntouched({}, { expectedFiles: ["a.js"] }),
    /missing: a\.js/
  );
});

for (const dir of tempDirs) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup failure
  }
}

const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
console.log(`HARD-PROBE: PASS ${pass} / FAIL ${fail} / TOTAL ${results.length}`);