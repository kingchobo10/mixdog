// Single-writer guard — MuseBot v2.1 (설계 루프 F1).
//
// Advisory lock file, fail-fast, shared by desktop and CLI:
//   <dataDir>/.musebot-write.lock   (default dataDir: ~/.mixdog/data)
//
// Rules: acquire at the start of any MuseBot write, release on exit.
// If the lock already exists, FAIL FAST with "another Mixdog writer is
// running" — no retry, no silent overwrite, no stale-lock auto-removal.
// A human removes a stale lock by hand after confirming no writer runs.
// SQLite concurrent writes are out of v2 scope; this guard is what makes
// that safe to defer.

import { openSync, closeSync, writeSync, unlinkSync, existsSync, fstatSync, statSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";

export const LOCK_FILE_NAME = ".musebot-write.lock";

export const LOCK_BUSY_MESSAGE = "another Mixdog writer is running";

export function defaultDataDir() {
  return process.env.MIXDOG_DATA_DIR
    || join(process.env.MIXDOG_HOME || join(homedir(), ".mixdog"), "data");
}

export function lockPath(dataDir = defaultDataDir()) {
  return join(dataDir, LOCK_FILE_NAME);
}

export function acquireLock(dataDir = defaultDataDir()) {
  const path = lockPath(dataDir);
  let fd;
  try {
    // 'wx' = exclusive create. Fails with EEXIST if the lock is held.
    fd = openSync(path, "wx", 0o600);
  } catch (err) {
    if (err && err.code === "EEXIST") {
      throw new Error(LOCK_BUSY_MESSAGE);
    }
    // Non-EEXIST failure (missing dataDir, permissions, ENOTDIR, ...):
    // say which path failed and what to check instead of a bare errno
    // (concerns fix 2026-12-10). The original err.code is preserved so
    // callers can still distinguish ENOENT/ENOTDIR/EACCES. dataDir is
    // NOT auto-created here.
    const wrapped = new Error(`failed to acquire lock at ${path}: ${err ? err.message : err} (check dataDir exists and is writable)`);
    if (err && err.code) wrapped.code = err.code;
    throw wrapped;
  }
  const record = JSON.stringify({
    pid: process.pid,
    acquiredAt: new Date().toISOString(),
  });
  try {
    writeSync(fd, record);
  } catch (err) {
    // Write failed after create (e.g. disk full): remove the lock file and
    // close the fd, or the failed acquire leaves a zombie lock that blocks
    // every later writer forever (DeepSeek review #7, verified by
    // execution with ulimit -f 0). F1 forbids stale-lock auto-removal of
    // locks held by a LIVE writer — this is not that: no writer exists.
    try { closeSync(fd); } catch { /* already closed */ }
    try { unlinkSync(path); } catch { /* already removed */ }
    throw err;
  }
  // Ownership identity (concerns fix 2026-12-10, BLOCKER): releaseLock
  // compares dev/ino/mtimeMs against the live file so a forged or stale
  // handle cannot delete another writer's lock. mtimeMs is included
  // because an unlinked inode can be reused by the next lock file.
  let ownership = {};
  try {
    const st = fstatSync(fd);
    ownership = { dev: st.dev, ino: st.ino, mtimeMs: st.mtimeMs };
  } catch (err) {
    try { closeSync(fd); } catch { /* already closed */ }
    try { unlinkSync(path); } catch { /* already removed */ }
    throw err;
  }
  return { path, fd, released: false, closed: false, ...ownership };
}

export function releaseLock(lock) {
  if (!lock) return;
  // Gap-fix 2026-12-10 (DeepSeek + review rounds 2-3): a non-object lock
  // (e.g. a string) used to silently no-op and leave the lock file behind.
  // Wrong-typed handles throw TypeError. null and double release stay
  // allowed (R3-32). Two flags: `released` (lock file gone) for early
  // return, `closed` (fd close attempted once) so a retry after a failed
  // unlink never touches the fd again — no fd-reuse hazard from double
  // close. Falsy non-null values (""/0/false) still early-return like
  // null, as before. Release is best-effort by design (F1: a stale lock
  // file is removed by hand); a failed unlink leaves released=false so a
  // later release can retry, and the caller is not told — the fail-safe
  // direction is a stale lock that blocks writers, not a silent overwrite.
  if (typeof lock !== "object" || !("fd" in lock) || !("path" in lock)) {
    throw new TypeError("lock must be an object with fd and path");
  }
  if (lock.released) return;
  // Ownership check (concerns fix 2026-12-10, BLOCKER; hardened after
  // DeepSeek review round 2): only the handle that created this lock file
  // may remove it. Two independent proofs are used because dev/ino/
  // mtimeMs are public file metadata and can be copied into a forged
  // handle — the fd itself cannot be faked:
  //   (a) stored identity: statSync(path) must match the dev/ino/mtimeMs
  //       recorded at acquire (catches stale handles after the file was
  //       replaced — including inode reuse, via mtimeMs);
  //   (b) live fd: fstatSync(lock.fd) must match statSync(path) (catches
  //       a forged handle that copied the metadata but holds a different
  //       or dead fd).
  // If the fd is dead (EBADF / not a number), proof (b) is skipped and
  // proof (a) alone decides — that is the F5-01 case. If neither proof
  // can be made (no stored identity AND no live fd), release is refused:
  // a handle that cannot prove ownership must not unlink. The old
  // "legacy path" (release without any check) was removed by this
  // hardening — acquireLock is the only handle source in this codebase.
  // fd values that can never name a live descriptor: EBADF (already
  // closed), ERR_INVALID_ARG_TYPE (not a number), ERR_OUT_OF_RANGE
  // (e.g. -1 — fstatSync validates the range before the syscall).
  const DEAD_FD_CODES = ["EBADF", "ERR_INVALID_ARG_TYPE", "ERR_OUT_OF_RANGE"];
  if (typeof lock.path !== "string" || basename(lock.path) !== LOCK_FILE_NAME) {
    // Close the handle's own fd before rejecting: an invalid-path handle
    // is unusable, and throwing first would leak its fd (review round 2).
    if (!lock.closed) {
      try { closeSync(lock.fd); lock.closed = true; }
      catch (e) { if (e && DEAD_FD_CODES.includes(e.code)) lock.closed = true; }
    }
    throw new TypeError("lock path is not a .musebot-write.lock file");
  }
  const closeOwnFd = () => {
    // Best-effort close of the handle's OWN fd (never the lock file's
    // other references). Used before throwing on mismatch so a rejected
    // handle does not leak its fd forever.
    if (!lock.closed) {
      try { closeSync(lock.fd); lock.closed = true; }
      catch (e) { if (e && DEAD_FD_CODES.includes(e.code)) lock.closed = true; }
    }
  };
  let st;
  try {
    st = statSync(lock.path);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      // File already gone (e.g. stale-lock manual removal): nothing to
      // unlink, but the handle's own fd still needs closing.
      closeOwnFd();
      if (lock.closed) lock.released = true;
      return;
    }
    // B-3 fix: a non-ENOENT stat error (e.g. EACCES) used to re-throw
    // without closing the handle's fd, leaking it. Close first, then throw.
    closeOwnFd();
    throw err;
  }
  const hasStored = lock.dev !== undefined && lock.ino !== undefined;
  if (hasStored) {
    const mtimeMismatch = lock.mtimeMs !== undefined && st.mtimeMs !== lock.mtimeMs;
    if (st.dev !== lock.dev || st.ino !== lock.ino || mtimeMismatch) {
      closeOwnFd();
      throw new TypeError("lock handle does not own this lock file");
    }
  }
  let fdVerified = false;
  let fdDead = false;
  // A closed fd proves nothing: its number may already be reused by the
  // OS for another file. The stored-identity check above is the proof
  // for a retry after a close-then-unlink-failed attempt (review round 2).
  if (typeof lock.fd === "number" && !lock.closed) {
    try {
      const fst = fstatSync(lock.fd);
      fdVerified = fst.dev === st.dev && fst.ino === st.ino && fst.mtimeMs === st.mtimeMs;
    } catch (e) {
      fdDead = Boolean(e && DEAD_FD_CODES.includes(e.code));
      if (!fdDead) throw e;
    }
  } else {
    fdDead = true;
  }
  if (lock.closed) fdDead = true;
  if (fdVerified === false && fdDead === false) {
    // Live fd, but it is not the lock file's fd.
    closeOwnFd();
    throw new TypeError("lock handle does not own this lock file");
  }
  if (!hasStored && !fdVerified) {
    // Dead fd and no stored identity: ownership cannot be proven.
    closeOwnFd();
    throw new TypeError("lock handle cannot prove ownership of this lock file");
  }
  closeOwnFd();
  let removed = false;
  try {
    unlinkSync(lock.path);
    removed = true;
  } catch (err) {
    removed = err && err.code === "ENOENT";
  }
  // released is set only when the fd is closed AND the file is gone:
  // otherwise a later releaseLock call must still be able to retry the
  // close (DeepSeek review round 2 — a close failure followed by a
  // successful unlink used to mark released=true and leak the fd).
  if (removed && lock.closed) lock.released = true;
}

export function isLocked(dataDir = defaultDataDir()) {
  return existsSync(lockPath(dataDir));
}

// Run fn while holding the lock. The lock is always released, even on throw.
// Async functions are rejected BEFORE they are called, so they never start
// executing unprotected (DeepSeek review round 2); use withLockAsync for
// explicit async work.
// B-2 fix: a sync function that returns a thenable used to throw AFTER fn()
// already started executing, while the lock was released in `finally` — the
// async work kept running unprotected. Now the lock is held until the
// thenable resolves or rejects and the promise is returned, so the work
// stays protected.
// Sync functions returning plain values are unaffected (still synchronous).
function isAsyncFunction(fn) {
  return typeof fn === "function" && fn.constructor && fn.constructor.name === "AsyncFunction";
}

export function withLock(dataDir, fn) {
  if (isAsyncFunction(fn)) {
    throw new TypeError("withLock does not support async functions; use withLockAsync");
  }
  const lock = acquireLock(dataDir);
  let result;
  try {
    result = fn();
  } catch (err) {
    releaseLock(lock);
    throw err;
  }
  if (result && typeof result.then === "function") {
    return result.then(
      (value) => { releaseLock(lock); return value; },
      (err) => { releaseLock(lock); throw err; },
    );
  }
  releaseLock(lock);
  return result;
}

// Async version of withLock: the lock is held until the promise finishes.
export async function withLockAsync(dataDir, fn) {
  const lock = acquireLock(dataDir);
  try {
    return await fn();
  } finally {
    releaseLock(lock);
  }
}
