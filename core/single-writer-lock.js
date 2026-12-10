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

import { openSync, closeSync, writeSync, unlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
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
    throw err;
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
  return { path, fd };
}

export function releaseLock(lock) {
  if (!lock) return;
  try {
    closeSync(lock.fd);
  } catch {
    // Already closed; still try to remove the file.
  }
  try {
    unlinkSync(lock.path);
  } catch {
    // Already removed; releasing is idempotent.
  }
}

export function isLocked(dataDir = defaultDataDir()) {
  return existsSync(lockPath(dataDir));
}

// Run fn while holding the lock. The lock is always released, even on throw.
export function withLock(dataDir, fn) {
  const lock = acquireLock(dataDir);
  try {
    return fn();
  } finally {
    releaseLock(lock);
  }
}
