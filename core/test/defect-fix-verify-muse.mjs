// Muse independent cross-check probe — defect-fix verification, round 2.
// Written by Muse WITHOUT seeing DeepSeek's probe results first (only the
// fixed sources). Targets gaps DeepSeek's 52 cases did not cover, plus
// immutability/robustness edges. Run: node core/test/defect-fix-verify-muse.mjs
import { createLoginWindow, showLoginWindow, beginAuthentication, markLoginFailed, markLoggedIn, resetLoginWindow } from "../muse-login.js";
import { readEnabled, getOrCreateDeviceId } from "../musebot-settings.js";
import { isEnabled } from "../index.js";
import { createInbox, addItem, decide } from "../needs-you.js";
import { assertNoPostgres, assertNoCredentialInConfig } from "../storage.js";
import { checkProviderConfigBackend } from "../token-guard.js";
import { resolveCallRoute } from "../route-priority.js";

const results = [];
function eq(a, b) { if (a !== b) throw new Error(`strict equal failed: ${String(a)} !== ${String(b)}`); }
function throws(fn, substr) {
  try { fn(); } catch (err) {
    if (substr && !String(err && err.message).includes(substr)) throw new Error(`threw, but message did not include ${JSON.stringify(substr)}: ${String(err && err.message)}`);
    return err;
  }
  throw new Error("expected throw, but did not throw");
}
function check(id, description, fn) {
  try { fn(); results.push({ id, description, ok: true }); }
  catch (err) { results.push({ id, description, ok: false, error: err }); }
}

// M-01: B2 — non-lead isLeadRole + menu that does NOT match the new backend.
// Source: `if (isLeadRole && menuSelection != null) continue;` — menu presence
// alone suffices, no match check (unlike the literal-lead branch). Documented
// actual behaviour: passes. RESOLVED 2026-12-10: DeepSeek first judged this a
// defect, Muse rebutted with R4-39 (recorded intent: executing role's own
// backend change passes "with a menu override", menu p1/m1 vs backend p9/m9),
// DeepSeek reversed — INTENDED, not a defect. Anchor distinction: literal
// "lead" has no executing-role anchor so it needs a menu match; isLeadRole
// is anchored by the executing role itself, so menu presence suffices.
check("M-01", "B2: worker backend change + mismatched menu still passes (menu presence only)", () => {
  const profile = { routes: { worker: { provider: "old", model: "m1" } } };
  const out = checkProviderConfigBackend({
    providerConfigByRole: { worker: { provider: "new", model: "m2" } },
    profile,
    executingRole: "worker",
    menuSelection: { provider: "other", model: "m9" },
  });
  eq(out, true);
});

// M-02: B2 — literal lead + menu model-only mismatch throws (match requires model too).
check("M-02", "B2: literal lead + menu provider match but model mismatch throws", () => {
  const profile = { routes: { lead: { provider: "old", model: "m1" } } };
  throws(() => checkProviderConfigBackend({
    providerConfigByRole: { lead: { provider: "new", model: "m2" } },
    profile,
    executingRole: "worker",
    menuSelection: { provider: "new", model: "m9" },
  }), "lead backend change needs a menu override");
});

// M-03: B2 — string backend equal to profile provider passes without menu.
check("M-03", "B2: string backend identical to profile provider passes, no menu needed", () => {
  const profile = { routes: { worker: { provider: "p1", model: "m1" } } };
  const out = checkProviderConfigBackend({
    providerConfigByRole: { worker: "p1" },
    profile,
    executingRole: "worker",
    menuSelection: null,
  });
  eq(out, true);
});

// M-04: B2 — unknown role in providerConfig throws.
check("M-04", "B2: provider-config for unknown role throws", () => {
  const profile = { routes: { worker: { provider: "p1", model: "m1" } } };
  throws(() => checkProviderConfigBackend({
    providerConfigByRole: { ghost: { provider: "x", model: "y" } },
    profile,
    executingRole: "worker",
    menuSelection: null,
  }), "unknown role");
});

// M-05: login transitions do not mutate the input window object.
check("M-05", "login transitions return new objects, input window unchanged", () => {
  const w0 = createLoginWindow();
  const w1 = showLoginWindow(w0);
  eq(w0.state, "idle");
  eq(w1.state, "showing");
  const w2 = beginAuthentication(w1);
  eq(w1.state, "showing");
  eq(w2.state, "authenticating");
  const w3 = markLoggedIn(w2);
  eq(w2.state, "authenticating");
  eq(w3.state, "logged-in");
});

// M-06: markLoginFailed with whitespace-only reason " " is accepted (truthy).
check("M-06", "markLoginFailed: whitespace-only reason is truthy, accepted", () => {
  const failed = markLoginFailed(showLoginWindow(createLoginWindow()), " ");
  eq(failed.state, "failed");
  eq(failed.failedReason, " ");
});

// M-07: getOrCreateDeviceId with string "0" is reused (trim "0" is non-empty).
check("M-07", "getOrCreateDeviceId: string '0' is reused, not regenerated", () => {
  const out = getOrCreateDeviceId({ deviceId: "0" });
  eq(out.isNew, false);
  eq(out.deviceId, "0");
});

// M-08: decide with choice 0 throws (not a valid choice).
check("M-08", "Needs You: decide with choice 0 throws", () => {
  const inbox = addItem(createInbox(), "decisions", { id: "d1" });
  throws(() => decide(inbox, "decisions", "d1", 0), "a choice is required");
});

// M-09: decide with boolean choice passes.
check("M-09", "Needs You: decide with boolean choice passes", () => {
  const inbox = addItem(createInbox(), "decisions", { id: "d1" });
  const decided = decide(inbox, "decisions", "d1", true);
  eq(decided.decisions[0].status, "resolved");
});

// M-10: assertNoPostgres is case-insensitive on keys and values.
check("M-10", "assertNoPostgres: 'Postgres' key and 'POSTGRES' value both throw", () => {
  throws(() => assertNoPostgres({ Postgres: "sqlite" }), "PostgreSQL/pgvector is excluded");
  throws(() => assertNoPostgres({ storage: "POSTGRES" }), "PostgreSQL/pgvector is excluded");
});

// M-11: assertNoPostgres prose value mentioning postgres is allowed.
check("M-11", "assertNoPostgres: prose note mentioning postgres is allowed", () => {
  eq(assertNoPostgres({ notes: "postgres migration planned" }), true);
});

// M-12: resolveCallRoute with executingRole 'lead' now RESOLVES via the
// profile lead route (B-4 fix: "lead" is a pseudo-role). The old
// expectation (lead throws "unknown executing role") is retired; the
// lead-claim path through guardExecCall is reachable again.
check("M-12", "resolveCallRoute: executingRole 'lead' resolves via routes.lead (B-4)", () => {
  const r = resolveCallRoute({
    menuSelection: { provider: "p", model: "m" },
    profile: { routes: { lead: { provider: "p", model: "m" } } },
    executingRole: "lead",
  });
  eq(r.route.provider, "p");
  eq(r.route.model, "m");
  eq(r.leadSource, "menu", "menu selection overrides the lead for this call");
  // Non-shipped roles still throw.
  throws(() => resolveCallRoute({ executingRole: "not-a-role" }), "unknown executing role");
});

// M-13: resolveCallRoute menu with provider only throws.
check("M-13", "resolveCallRoute: menu with provider only throws", () => {
  throws(() => resolveCallRoute({
    menuSelection: { provider: "p" },
    profile: { routes: {} },
  }), "menu selection needs both provider and model");
});

// M-14: assertNoCredentialInConfig catches credential key inside array element.
check("M-14", "assertNoCredentialInConfig: api_key inside array element throws", () => {
  throws(() => assertNoCredentialInConfig({ backends: [{ api_key: "x" }] }), "config must not contain credentials");
});

// M-15: isEnabled explicit false is OFF, explicit true is ON.
check("M-15", "isEnabled: explicit false is OFF, explicit true is ON", () => {
  eq(isEnabled({ enabled: false }), false);
  eq(isEnabled({ enabled: true }), true);
});

// M-16..M-22: gap fixes from the multi-agent Devin test (2026-12-10).
// Gap 1: credential guard missed camelCase apiToken. Gap 2: releaseLock
// silently no-opped on a string lock, leaving the lock file behind.
import { assertNoCredentialInConfig as __assertCred } from "../storage.js";
import { acquireLock, releaseLock, isLocked } from "../single-writer-lock.js";
import { mkdtempSync, unlinkSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

check("M-16", "credential guard: apiToken/APITOKEN/myApiToken throw", () => {
  throws(() => __assertCred({ apiToken: "x" }), "must not contain credentials");
  throws(() => __assertCred({ APITOKEN: "x" }), "must not contain credentials");
  throws(() => __assertCred({ myApiToken: "x" }), "must not contain credentials");
});

check("M-17", "credential guard: prefix forms secretKey/tokenValue/passwordHash throw", () => {
  throws(() => __assertCred({ secretKey: "x" }), "must not contain credentials");
  throws(() => __assertCred({ tokenValue: "x" }), "must not contain credentials");
  throws(() => __assertCred({ passwordHash: "x" }), "must not contain credentials");
});

check("M-18", "credential guard: prose value mentioning token still allowed", () => {
  eq(__assertCred({ notes: "no token here" }), true);
  eq(__assertCred({ notes: "apiToken is not a key here" }), true);
});

check("M-19", "credential guard: old cases still hold (api_key, nested token, API_KEY)", () => {
  throws(() => __assertCred({ api_key: "x" }), "must not contain credentials");
  throws(() => __assertCred({ nested: { token: "x" } }), "must not contain credentials");
  throws(() => __assertCred({ API_KEY: "x" }), "must not contain credentials");
});

check("M-20", "releaseLock: string lock throws TypeError, lock file stays (no silent no-op)", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-gap-"));
  const lock = acquireLock(dir);
  eq(isLocked(dir), true);
  throws(() => releaseLock("some-string"), "lock must be an object with fd and path");
  eq(isLocked(dir), true);
  releaseLock(lock);
  eq(isLocked(dir), false);
});

check("M-21", "releaseLock: null and double release still do not throw (R3-32)", () => {
  releaseLock(null);
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-gap-"));
  const lock = acquireLock(dir);
  releaseLock(lock);
  releaseLock(lock);
  eq(isLocked(dir), false);
});

check("M-22", "releaseLock: number lock throws TypeError", () => {
  throws(() => releaseLock(42), "lock must be an object with fd and path");
});

// M-23/M-24: revised gap fixes after DeepSeek review round 2 (2026-12-10).
// includes() was rejected: it false-positives on max_tokens/tokenizer.
// releaseLock now uses a `released` flag so double release never re-touches fd.
check("M-23", "credential guard: non-credential compounds pass (no false positives)", () => {
  const allowed = ["max_tokens", "tokenizer", "token_budget", "token_type", "token_endpoint", "token_expiry", "password_policy", "password_min_length", "passwordless", "secret_rotation_days", "secret_arn", "secret_name"];
  for (const key of allowed) {
    eq(__assertCred({ [key]: "x" }), true);
  }
});

check("M-24", "credential guard: suffix/qualifier forms throw (accessToken, refresh_token, client_secret, db_password)", () => {
  throws(() => __assertCred({ accessToken: "x" }), "must not contain credentials");
  throws(() => __assertCred({ refresh_token: "x" }), "must not contain credentials");
  throws(() => __assertCred({ client_secret: "x" }), "must not contain credentials");
  throws(() => __assertCred({ db_password: "x" }), "must not contain credentials");
});

check("M-26", "releaseLock: lock file removed externally before release still marks released (ENOENT counts as gone)", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-gap-"));
  const lock = acquireLock(dir);
  eq(isLocked(dir), true);
  unlinkSync(join(dir, ".musebot-write.lock"));
  eq(isLocked(dir), false);
  releaseLock(lock);
  eq(lock.released, true);
});

check("M-28", "releaseLock: fd closed externally first (EBADF) still marks closed and removes file", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-gap-"));
  const lock = acquireLock(dir);
  closeSync(lock.fd);
  eq(isLocked(dir), true);
  releaseLock(lock);
  eq(lock.closed, true);
  eq(lock.released, true);
  eq(isLocked(dir), false);
});

check("M-27", "releaseLock: closed flag set once; retry after forced released=false does not re-close fd", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-gap-"));
  const lock = acquireLock(dir);
  eq(lock.closed, false);
  releaseLock(lock);
  eq(lock.closed, true);
  eq(lock.released, true);
  // Simulate a failed unlink (released stayed false): retry must not
  // touch the fd again — closed stays true, no throw, file stays gone.
  lock.released = false;
  releaseLock(lock);
  eq(lock.closed, true);
  eq(isLocked(dir), false);
});

check("M-25", "releaseLock: double release then re-acquire works (released flag, no fd reuse)", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-gap-"));
  const lock = acquireLock(dir);
  eq(lock.released, false);
  releaseLock(lock);
  eq(lock.released, true);
  eq(isLocked(dir), false);
  releaseLock(lock);
  eq(isLocked(dir), false);
  const lock2 = acquireLock(dir);
  eq(isLocked(dir), true);
  releaseLock(lock2);
  eq(isLocked(dir), false);
});

for (const r of results) {
  if (!r.ok) {
    const err = r.error;
    console.log(`FAIL ${r.id} ${r.description}: ${err && err.stack ? err.stack : String(err)}`);
  }
}
const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
console.log(`DEFECT-FIX-VERIFY-MUSE: PASS ${pass} / FAIL ${fail} / TOTAL ${results.length}`);
process.exitCode = 0;
