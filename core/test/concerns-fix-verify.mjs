// Concerns-fix verification probe — MuseBot staging, 2026-12-10.
//
// Verifies the 6 approved fixes from musebot-concerns-test-20261210.md §5:
//   1. releaseLock ownership (dev/ino/mtimeMs) — stale/forged handle cannot
//      delete another writer's lock.
//   2. credential guard allowlist-first + deny fragments + plural handling.
//   3. withLock async guard + withLockAsync.
//   4. createBot/splitGoal goal validation, MAX_GOAL_LENGTH = 100000.
//   5. releaseLock fd-leak: ERR_INVALID_ARG_TYPE treated as closed.
//   6. acquireLock diagnostics preserve err.code and name the path.
// Run: node core/test/concerns-fix-verify.mjs

import assert from "node:assert";
import { mkdtempSync, writeFileSync, existsSync, unlinkSync, readFileSync, openSync, closeSync, fstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireLock, releaseLock, isLocked, lockPath, withLock, withLockAsync,
  LOCK_FILE_NAME,
} from "../single-writer-lock.js";
import {
  assertNoCredentialInConfig, withMusebotWrite, withMusebotWriteAsync,
} from "../storage.js";
import { createBot, splitGoal, MAX_GOAL_LENGTH } from "../orchestrator.js";

let pass = 0, fail = 0;
const failures = [];
function probe(id, name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === "function") throw new Error("probe must be sync; use async probe runner");
    pass++;
    console.log(`PASS ${id} ${name}`);
  } catch (e) {
    fail++;
    failures.push(id);
    console.log(`FAIL ${id} ${name} — ${e.message}`);
  }
}
async function aprobe(id, name, fn) {
  try {
    await fn();
    pass++;
    console.log(`PASS ${id} ${name}`);
  } catch (e) {
    fail++;
    failures.push(id);
    console.log(`FAIL ${id} ${name} — ${e.message}`);
  }
}
const dir = (p) => mkdtempSync(join(tmpdir(), p));

// --- 1. releaseLock ownership ---
probe("F1-01", "stale handle cannot delete a new writer's lock", () => {
  const d = dir("cf-lock-01-");
  const a = acquireLock(d);
  const aPath = a.path, aFd = a.fd;
  // Simulate A's file being removed by hand and B acquiring a new lock.
  // (Directly: release A properly, then B acquires, then try A's copy.)
  releaseLock(a);
  assert.equal(isLocked(d), false);
  // Sleep so B's lock file gets a different mtimeMs even if the inode is
  // reused — otherwise the stale handle could pass the ownership check.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  const b = acquireLock(d);
  const staleA = { path: aPath, fd: aFd, released: false, closed: true, dev: a.dev, ino: a.ino, mtimeMs: a.mtimeMs };
  assert.throws(() => releaseLock(staleA), /does not own this lock file/);
  assert.equal(isLocked(d), true, "B lock must survive the stale release");
  releaseLock(b);
  assert.equal(isLocked(d), false);
});

probe("F1-02", "forged handle with wrong dev/ino throws and leaves lock", () => {
  const d = dir("cf-lock-02-");
  const a = acquireLock(d);
  const forged = { path: a.path, fd: a.fd, released: false, closed: false, dev: a.dev + 999999, ino: a.ino + 999999 };
  assert.throws(() => releaseLock(forged), /does not own this lock file/);
  assert.equal(isLocked(d), true);
  releaseLock(a);
});

probe("F1-03", "releaseLock with missing file marks released (ENOENT)", () => {
  const d = dir("cf-lock-03-");
  const a = acquireLock(d);
  unlinkSync(a.path);
  releaseLock(a);
  assert.equal(a.released, true);
  assert.equal(isLocked(d), false);
});

probe("F1-04", "double release stays allowed; released handle skips checks", () => {
  const d = dir("cf-lock-04-");
  const a = acquireLock(d);
  releaseLock(a);
  releaseLock(a); // must not throw
  assert.equal(a.released, true);
});

probe("F1-05", "handle without dev/ino and dead fd cannot prove ownership (hardened)", () => {
  const d = dir("cf-lock-05-");
  const a = acquireLock(d);
  const legacy = { path: a.path, fd: -1, released: false, closed: false };
  assert.throws(() => releaseLock(legacy), /cannot prove ownership/);
  assert.equal(isLocked(d), true, "lock survives the unproven release");
  releaseLock(a);
  assert.equal(isLocked(d), false);
});

probe("F1-07", "forged handle with COPIED dev/ino but wrong fd throws (fstat check)", () => {
  const d = dir("cf-lock-07-");
  const a = acquireLock(d);
  // Attacker stats the live file and copies the metadata, but holds a
  // different fd (here: an fd opened on another file).
  const other = join(d, "other.txt");
  writeFileSync(other, "x");
  const wrongFd = openSync(other, "r");
  try {
    const forged = { path: a.path, fd: wrongFd, released: false, closed: false, dev: a.dev, ino: a.ino, mtimeMs: a.mtimeMs };
    assert.throws(() => releaseLock(forged), /does not own this lock file/);
    assert.equal(isLocked(d), true);
  } finally { try { closeSync(wrongFd); } catch { /* releaseLock may already have closed it */ } }
  releaseLock(a);
});

probe("F1-08", "ownership mismatch still closes the handle's own fd", () => {
  const d = dir("cf-lock-08-");
  const a = acquireLock(d);
  const forged = { path: a.path, fd: a.fd, released: false, closed: false, dev: a.dev + 999999, ino: a.ino };
  assert.throws(() => releaseLock(forged), /does not own this lock file/);
  assert.equal(forged.closed, true, "rejected handle must not leak its fd");
  assert.equal(isLocked(d), true);
  releaseLock(a);
});

probe("F1-09", "retry after close-then-unlink-failed: reused fd number must not block retry (R4)", () => {
  const d = dir("cf-lock-09-");
  const a = acquireLock(d);
  // Simulate close-succeeded-but-unlink-failed: close the fd by hand,
  // mark closed, leave released=false and the file in place.
  closeSync(a.fd);
  a.closed = true;
  // Force fd-number reuse: open another file right away (the OS hands
  // out the lowest free number, i.e. a.fd's old number).
  const other = join(d, "other.txt");
  writeFileSync(other, "x");
  const reuseFd = openSync(other, "r");
  try {
    assert.equal(reuseFd, a.fd, "fd number must be reused for this test to bite");
    releaseLock(a); // must NOT throw on the reused fd number
    assert.equal(a.released, true);
    assert.equal(isLocked(d), false);
  } finally { try { closeSync(reuseFd); } catch { /* already closed */ } }
});

probe("F1-10", "invalid-path handle closes its own fd before throwing (R4)", () => {
  const d = dir("cf-lock-10-");
  const other = join(d, "other.txt");
  writeFileSync(other, "x");
  const fd = openSync(other, "r");
  const bad = { fd, path: join(d, "wrong.txt"), released: false, closed: false };
  assert.throws(() => releaseLock(bad), /not a \.musebot-write\.lock file/);
  assert.equal(bad.closed, true, "rejected handle must not leak its fd");
  assert.throws(() => fstatSync(fd), /EBADF/, "fd must actually be closed");
});

probe("F1-06", "wrong basename handle throws and does not unlink", () => {
  const d = dir("cf-lock-06-");
  const other = join(d, "other.txt");
  writeFileSync(other, "x");
  assert.throws(() => releaseLock({ fd: -1, path: other }), /not a \.musebot-write\.lock file/);
  assert.equal(existsSync(other), true);
});

// --- 2. credential guard ---
probe("F2-01", "deny: 10 previously missed keys now throw", () => {
  for (const k of ["apiKeys", "tokens", "privateKey", "jwt", "passwd", "pwd", "accessKey", "signingKey", "cookie", "sessionId"]) {
    assert.throws(() => assertNoCredentialInConfig({ [k]: "v" }), /must not contain credentials/, k);
  }
});
probe("F2-02", "deny: auth / authorization bare keys throw", () => {
  assert.throws(() => assertNoCredentialInConfig({ auth: "ghp_x" }), /must not contain credentials/);
  assert.throws(() => assertNoCredentialInConfig({ headers: { Authorization: "Bearer x" } }), /must not contain credentials/);
});
probe("F2-03", "allow: max_token/total_token/context_token pass (no false positive)", () => {
  for (const k of ["max_token", "max_tokens", "total_token", "context_token", "prompt_tokens", "completion_tokens"]) {
    assert.equal(assertNoCredentialInConfig({ [k]: 1 }), true, k);
  }
});
probe("F2-04", "allow: tokenizer/token_budget/password_policy/passwordless/secret_arn pass", () => {
  for (const k of ["tokenizer", "tokenize", "token_budget", "token_type", "password_policy", "passwordless", "secret_arn", "token-id", "tokens_count"]) {
    assert.equal(assertNoCredentialInConfig({ [k]: "v" }), true, k);
  }
});
probe("F2-05", "deny: original credential keys still throw", () => {
  for (const k of ["apiToken", "APITOKEN", "myApiToken", "api_key", "secretKey", "tokenValue", "passwordHash", "accessToken", "refresh_token", "mySecretKey123", "apiTokenValue", "x-token"]) {
    assert.throws(() => assertNoCredentialInConfig({ [k]: "v" }), /must not contain credentials/, k);
  }
});
probe("F2-06", "prose values mentioning token still pass", () => {
  assert.equal(assertNoCredentialInConfig({ notes: "no token here" }), true);
});

// --- 3. withLock async ---
await aprobe("F3-01", "withLock async fn throws TypeError and releases lock", async () => {
  const d = dir("cf-lock-31-");
  let threw = null;
  try {
    withLock(d, async () => { await new Promise((r) => setTimeout(r, 10)); return 1; });
  } catch (e) { threw = e; }
  assert.ok(threw instanceof TypeError, "must be TypeError");
  assert.match(threw.message, /withLockAsync/);
  assert.equal(isLocked(d), false, "lock released after async rejection");
});
await aprobe("F3-02", "withLockAsync holds lock until promise settles", async () => {
  const d = dir("cf-lock-32-");
  let heldDuring = null;
  const p = withLockAsync(d, async () => {
    await new Promise((r) => setTimeout(r, 20));
    heldDuring = isLocked(d);
    return 42;
  });
  assert.equal(isLocked(d), true, "lock held while async runs");
  assert.equal(await p, 42);
  assert.equal(heldDuring, true);
  assert.equal(isLocked(d), false);
});
await aprobe("F3-03", "withLockAsync releases on async throw", async () => {
  const d = dir("cf-lock-33-");
  await assert.rejects(() => withLockAsync(d, async () => { throw new Error("boom"); }), /boom/);
  assert.equal(isLocked(d), false);
});
await aprobe("F3-05", "async function passed to withLock never starts executing", async () => {
  const d = dir("cf-lock-35-");
  let started = false;
  const fn = async () => { started = true; await new Promise((r) => setTimeout(r, 10)); };
  assert.throws(() => withLock(d, fn), /withLockAsync/);
  assert.equal(started, false, "async fn must not run at all");
  assert.equal(isLocked(d), false, "no lock was even acquired");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(started, false);
});

await aprobe("F3-04", "withMusebotWrite async throws; withMusebotWriteAsync works", async () => {
  const d = dir("cf-lock-34-");
  assert.throws(() => withMusebotWrite(d, async () => 1), /withMusebotWriteAsync/);
  assert.equal(isLocked(d), false);
  assert.equal(await withMusebotWriteAsync(d, async () => "ok"), "ok");
  assert.equal(isLocked(d), false);
  assert.equal(withMusebotWrite(d, () => "sync-ok"), "sync-ok");
  // Single-arg form uses the default data dir; it must at least route to
  // withLock (here the VM has no ~/.mixdog/data, so it throws ENOENT
  // with the wrapped message — that routing, not success, is asserted).
  assert.throws(() => withMusebotWrite(() => "x"), /failed to acquire lock at/);
});

// --- 4. goal validation ---
probe("F4-01", "createBot rejects non-string / blank / over-long goals", () => {
  for (const g of [123, {}, [], null, undefined, "", "   "]) {
    assert.throws(() => createBot({ goal: g }), /goal must be/, JSON.stringify(g));
  }
  assert.throws(() => createBot({ goal: "x".repeat(MAX_GOAL_LENGTH + 1) }), /at most 100000/);
  assert.throws(() => splitGoal("   "), /non-empty string/);
  assert.throws(() => splitGoal(42), /goal must be a string/);
});
probe("F4-03", "whitespace-padded over-long goal throws (raw length counts)", () => {
  assert.throws(() => createBot({ goal: " ".repeat(100000) + "x" }), /at most 100000/);
  assert.throws(() => splitGoal(" ".repeat(100000) + "x"), /at most 100000/);
});

probe("F4-02", "createBot accepts boundary 100000 and stores goal unchanged", () => {
  assert.equal(MAX_GOAL_LENGTH, 100000);
  const b = createBot({ goal: "x".repeat(100000) });
  assert.equal(b.goal.length, 100000);
  const b2 = createBot({ goal: "  hello  " });
  assert.equal(b2.goal, "  hello  ", "stored goal is not trimmed");
});

// --- 5. fd leak: ERR_INVALID_ARG_TYPE treated as closed ---
probe("F5-01", "releaseLock with non-numeric fd marks closed, no leak", () => {
  const d = dir("cf-lock-51-");
  const a = acquireLock(d);
  const bad = { path: a.path, fd: "not-a-fd", released: false, closed: false, dev: a.dev, ino: a.ino, mtimeMs: a.mtimeMs };
  releaseLock(bad);
  assert.equal(bad.closed, true);
  assert.equal(bad.released, true);
  assert.equal(isLocked(d), false);
  // The real handle now points at a removed file: releasing it is a no-op
  // via the ENOENT path, and must not throw.
  releaseLock(a);
});

// --- 6. acquireLock diagnostics ---
probe("F6-01", "acquireLock on missing dir throws wrapped error WITH code ENOENT", () => {
  const missing = join(tmpdir(), `cf-missing-${Date.now()}`);
  let err = null;
  try { acquireLock(missing); } catch (e) { err = e; }
  assert.ok(err, "must throw");
  assert.equal(err.code, "ENOENT");
  assert.match(err.message, /failed to acquire lock at/);
  assert.match(err.message, /check dataDir exists/);
  assert.doesNotMatch(err.message, /another Mixdog writer/);
});
probe("F6-02", "acquireLock on file-as-dir throws with code ENOTDIR", () => {
  const d = dir("cf-lock-61-");
  const f = join(d, "afile");
  writeFileSync(f, "x");
  let err = null;
  try { acquireLock(join(f, "sub")); } catch (e) { err = e; }
  assert.ok(err, "must throw");
  assert.equal(err.code, "ENOTDIR");
  assert.match(err.message, /failed to acquire lock at/);
});

console.log(`\nCONCERNS-FIX-VERIFY: PASS ${pass} / FAIL ${fail} / TOTAL ${pass + fail}`);
if (fail > 0) { console.log("FAILED: " + failures.join(", ")); process.exitCode = 1; }
