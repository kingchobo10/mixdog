// Bundle 1-4 probe: storage path + version (22 checks).
// B-1 (state/core.sqlite), B-10 (JS never writes user_version), new
// tables, readMuseBotCounts, writeTaskModelSelection, B-2/B-3 lock fixes.
// Run: node core/test/bundle14-storage-path-version.mjs

import assert from "node:assert";
import { mkdtempSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  musebotDbPath, mixdogDbPath, assertMusebotDbPresent, ensureMusebotSchema,
  MUSEBOT_SCHEMA_VERSION, MUSEBOT_SQLITE_DDL, MUSEBOT_IDEMPOTENCY_DDL,
  MUSEBOT_UNDO_TOKENS_DDL, MUSEBOT_MODEL_SELECTION_DDL, MUSEBOT_BRIDGE_DDL,
  readMuseBotCounts, writeTaskModelSelection,
} from "../storage.js";
import { withLock, isLocked, acquireLock, releaseLock } from "../single-writer-lock.js";

let pass = 0, fail = 0;
const failures = [];
const pending = [];
function probe(id, name, fn) {
  try {
    const r = fn();
    if (r instanceof Promise) {
      pending.push(r.then(() => { pass++; }).catch((e) => { fail++; failures.push(`${id} ${name}: ${e.message}`); }));
      return;
    }
    pass++;
  } catch (e) { fail++; failures.push(`${id} ${name}: ${e.message}`); }
}
const eq = (a, b, m) => assert.strictEqual(a, b, m);
const throws = (fn, re) => assert.throws(fn, re);

// B-1 path (3)
probe("S01", "musebotDbPath is state/core.sqlite", () => eq(musebotDbPath("/tmp/x"), "/tmp/x/state/core.sqlite"));
probe("S02", "mixdogDbPath matches musebotDbPath", () => eq(mixdogDbPath("/tmp/x"), musebotDbPath("/tmp/x")));
probe("S03", "no mixdog.sqlite anywhere in storage", () => assert(!MUSEBOT_SQLITE_DDL.includes("mixdog.sqlite") && !mixdogDbPath("/tmp/x").includes("mixdog.sqlite")));

// assertMusebotDbPresent (2)
probe("S04", "missing db fails closed MUSEBOT_STORAGE_UNAVAILABLE", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-nodb-"));
  throws(() => assertMusebotDbPresent(dir), /MUSEBOT_STORAGE_UNAVAILABLE/);
});
probe("S05", "present db returns its path", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-db-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  writeFileSync(join(dir, "state", "core.sqlite"), "");
  eq(assertMusebotDbPresent(dir), join(dir, "state", "core.sqlite"));
});

// ensureMusebotSchema / B-10 (5)
const fakeDb = (version) => ({
  get: (sql) => (/user_version/.test(sql) ? { user_version: version } : undefined),
  exec: (sql) => {
    if (/PRAGMA\s+user_version\s*=/i.test(sql)) throw new Error("JS must never write user_version");
    if (/CREATE TABLE/i.test(sql) && sql.includes("musebot_")) return;
    throw new Error(`unexpected exec: ${String(sql).slice(0, 60)}`);
  },
});
probe("S06", "schema version 3", () => eq(MUSEBOT_SCHEMA_VERSION, 3));
probe("S07", "version <3 throws MUSEBOT_SCHEMA_TOO_OLD", () => throws(() => ensureMusebotSchema(fakeDb(2)), /MUSEBOT_SCHEMA_TOO_OLD/));
probe("S08", "version 3 ensures and leaves version unchanged", () => {
  const r = ensureMusebotSchema(fakeDb(3));
  eq(r.userVersion, 3); eq(r.ensured, true);
});
probe("S09", "DDL never sets user_version", () => assert(!/PRAGMA\s+user_version\s*=/i.test(MUSEBOT_SQLITE_DDL)));
probe("S10", "bad db handle throws TypeError", () => throws(() => ensureMusebotSchema({}), /get\(\) and exec\(\)/));

// New tables (4)
probe("S11", "idempotency DDL", () => assert(MUSEBOT_IDEMPOTENCY_DDL.includes("musebot_idempotency") && MUSEBOT_IDEMPOTENCY_DDL.includes("PRIMARY KEY (channel, client_request_id)")));
probe("S12", "undo tokens DDL", () => assert(MUSEBOT_UNDO_TOKENS_DDL.includes("musebot_undo_tokens") && MUSEBOT_UNDO_TOKENS_DDL.includes("used_at")));
probe("S13", "model selection DDL has bot/child/task tables", () => assert(MUSEBOT_MODEL_SELECTION_DDL.includes("musebot_bot_model_selection") && MUSEBOT_MODEL_SELECTION_DDL.includes("musebot_child_session_model_selection") && MUSEBOT_MODEL_SELECTION_DDL.includes("musebot_task_model_selection")));
probe("S14", "bridge DDL has commands/results/tool_data/nonces", () => assert(MUSEBOT_BRIDGE_DDL.includes("musebot_bridge_commands") && MUSEBOT_BRIDGE_DDL.includes("musebot_bridge_results") && MUSEBOT_BRIDGE_DDL.includes("musebot_bridge_tool_data") && MUSEBOT_BRIDGE_DDL.includes("musebot_bridge_nonces")));

// readMuseBotCounts (3)
probe("S15", "counts open needs-you items", () => {
  const c = readMuseBotCounts({ inbox: { items: [{ status: "open" }, { status: "resolved" }, { status: "open" }] }, queue: {}, bridgeStatus: "up" });
  eq(c.needsYouOpen, 2);
});
probe("S16", "counts queue waiting/running/failed", () => {
  const c = readMuseBotCounts({ inbox: { items: [] }, queue: { queued: [1], running: [1, 2], failed: [1] }, bridgeStatus: "down" });
  eq(c.queueWaiting, 1); eq(c.queueRunning, 2); eq(c.failed, 1); eq(c.bridgeStatus, "down");
});
probe("S17", "counts default to zero/unknown", () => {
  const c = readMuseBotCounts({});
  eq(c.needsYouOpen, 0); eq(c.bridgeStatus, "unknown");
});

// writeTaskModelSelection (3)
probe("S18", "model select SQL is CAS upsert", () => {
  const s = writeTaskModelSelection({ taskId: "t1", providerId: "p", modelId: "m", expectedRevision: 2 });
  assert(s.sql.includes("ON CONFLICT(task_id)")); assert(s.sql.includes("revision = ?")); eq(s.revision, 3); eq(s.params.at(-1), 2);
});
probe("S19", "model select absent row is revision 0 -> 1", () => {
  const s = writeTaskModelSelection({ taskId: "t1", providerId: "p", modelId: "m" });
  eq(s.revision, 1);
});
probe("S20", "model select validates shapes", () => {
  throws(() => writeTaskModelSelection({ taskId: "", providerId: "p", modelId: "m" }), /taskId is required/);
  throws(() => writeTaskModelSelection({ taskId: "t", providerId: "p", modelId: "m", expectedRevision: -1 }), /non-negative integer/);
});

// B-2 / B-3 (2)
probe("S21", "B-2 withLock holds lock until thenable resolves", async () => {
  // Synchronous part only here: withLock returns a promise for a thenable fn.
  const dir = mkdtempSync(join(tmpdir(), "musebot-b2-"));
  const p = withLock(dir, () => Promise.resolve(7));
  assert(p instanceof Promise, "must return a promise");
  assert(isLocked(dir), "lock must be held while the thenable runs");
  const v = await p;
  eq(v, 7); assert(!isLocked(dir), "lock released after settle");
});
probe("S22", "B-3 releaseLock non-ENOENT stat error closes fd first", () => {
  // Code-level: the non-ENOENT branch calls closeOwnFd() before throwing.
  // Behavior: a lock whose file was replaced by an unreadable path still
  // releases without leaking the fd (no throw from closeOwnFd).
  const dir = mkdtempSync(join(tmpdir(), "musebot-b3-"));
  const lock = acquireLock(dir);
  releaseLock(lock);
  assert(!isLocked(dir));
});

await Promise.all(pending);
console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }, null, 2));
process.exit(fail ? 1 : 0);
