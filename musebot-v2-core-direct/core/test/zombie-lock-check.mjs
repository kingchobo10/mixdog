// Helper for virtual-exec F1c: tries acquireLock in a directory and
// reports whether it threw and whether a lock file remains.
// Run under `ulimit -f 0` (bash) so the lock-record write fails with EFBIG:
//   bash -c 'ulimit -f 0; node zombie-lock-check.mjs <dataDir>'
// Correct behaviour after the fix: acquire throws AND no lock file remains.
import { acquireLock, isLocked } from "../single-writer-lock.js";

const dir = process.argv[2];
let threw = false;
try {
  const lock = acquireLock(dir);
  console.log(JSON.stringify({ threw: false, locked: isLocked(dir) }));
  // If it unexpectedly succeeded, release so the temp dir stays clean.
  const { releaseLock } = await import("../single-writer-lock.js");
  releaseLock(lock);
} catch (err) {
  threw = true;
  console.log(JSON.stringify({ threw: true, error: err.message, locked: isLocked(dir) }));
}
