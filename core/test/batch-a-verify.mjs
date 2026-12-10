// Batch A verification — MuseBot v2.2 (2026-12-11).
// Login retry/logout (B-6), status vocabulary normalization (B-8/B-16),
// login attempt epoch + PKCE + callback validation + ordered commit
// with rollback. Transition tables are fixed FIRST here; the probes
// match the tables (agreed 2026-12-11, Heretic-high + A-high).

import { createHash } from "node:crypto";
import {
  BLOCKED_NEEDS_YOU,
  SESSION_STATES,
  COMMAND_STATES,
  NEEDS_YOU_STATES,
  TERMINAL_STATES,
  canTransitionSession,
  canTransitionCommand,
} from "../status-vocabulary.js";
import {
  createLoginWindow,
  showLoginWindow,
  beginAuthentication,
  markLoginFailed,
  markLoggedIn,
  resetLoginWindow,
  logoutLoginWindow,
  createLoginAttempt,
  validateLoginCallback,
  commitLoginSteps,
} from "../muse-login.js";
import { childSessionRecord, transitionChildSession } from "../orchestrator.js";
import { createCommand, markCommand, transitionCommand } from "../remote-command.js";
import { createInbox, addItem, decide, decidePr } from "../needs-you.js";

const results = [];

function eq(a, b) {
  if (a !== b) {
    throw new Error(`strict equal failed: ${String(a)} !== ${String(b)}`);
  }
}

function throws(fn, substr) {
  try {
    fn();
  } catch (err) {
    if (substr && !String(err && err.message).includes(substr)) {
      throw new Error(`threw, but message did not include ${JSON.stringify(substr)}: ${String(err && err.message)}`);
    }
    return err;
  }
  throw new Error("expected throw, but did not throw");
}

function check(id, description, fn) {
  try {
    fn();
    results.push({ id, description, ok: true });
  } catch (err) {
    results.push({ id, description, ok: false, error: err });
  }
}

function loginWindowIn(state) {
  let w = createLoginWindow();
  if (state === "idle") return w;
  w = showLoginWindow(w);
  if (state === "showing") return w;
  w = beginAuthentication(w);
  if (state === "authenticating") return w;
  w = markLoggedIn(w);
  if (state === "logged-in") return w;
  throw new Error(`unknown target state: ${state}`);
}

// A-01
check("A-01", "vocabulary: 6 session / 6 command / 4 needs-you / 5 terminal states", () => {
  eq(SESSION_STATES.length, 6);
  eq(COMMAND_STATES.length, 6);
  eq(NEEDS_YOU_STATES.length, 4);
  eq(TERMINAL_STATES.length, 5);
  eq(BLOCKED_NEEDS_YOU, "blocked-needs-you");
  eq(SESSION_STATES.includes("blocked-needs-you"), true);
  eq(COMMAND_STATES.includes("blocked-needs-you"), true);
});

// A-02
check("A-02", "childSessionRecord accepts blocked-needs-you (B-8 fix)", () => {
  const r = childSessionRecord({ title: "t", status: "blocked-needs-you" });
  eq(r.status, "blocked-needs-you");
  throws(() => childSessionRecord({ title: "t", status: "sleeping" }), "unknown child status");
});

// A-03
check("A-03", "transitionChildSession: legal edges pass, illegal/terminal edges throw", () => {
  const rec = (status) => childSessionRecord({ title: "t", status });
  eq(transitionChildSession(rec("planned"), "working").status, "working");
  eq(transitionChildSession(rec("working"), "reviewing").status, "reviewing");
  eq(transitionChildSession(rec("working"), "blocked-needs-you").status, "blocked-needs-you");
  eq(transitionChildSession(rec("blocked-needs-you"), "working").status, "working");
  eq(transitionChildSession(rec("reviewing"), "done").status, "done");
  eq(transitionChildSession(rec("blocked-needs-you"), "failed").status, "failed");
  throws(() => transitionChildSession(rec("done"), "working"), "invalid session transition");
  throws(() => transitionChildSession(rec("planned"), "done"), "invalid session transition");
  throws(() => transitionChildSession(rec("failed"), "working"), "invalid session transition");
  eq(canTransitionSession("working", "blocked-needs-you"), true);
  eq(canTransitionSession("done", "failed"), false);
});

// A-04
check("A-04", "transitionCommand: legal edges pass, illegal/terminal edges throw", () => {
  const cmd = (status) => ({ ...createCommand({ accountId: "a", deviceId: "d", text: "x" }), status });
  eq(transitionCommand(cmd("queued"), "running").status, "running");
  eq(transitionCommand(cmd("running"), "blocked-needs-you").status, "blocked-needs-you");
  eq(transitionCommand(cmd("blocked-needs-you"), "running").status, "running");
  eq(transitionCommand(cmd("blocked-needs-you"), "failed").status, "failed");
  eq(transitionCommand(cmd("running"), "done").status, "done");
  throws(() => transitionCommand(cmd("done"), "running"), "invalid command transition");
  throws(() => transitionCommand(cmd("queued"), "done"), "invalid command transition");
  eq(canTransitionCommand("running", "blocked-needs-you"), true);
  eq(canTransitionCommand("failed", "queued"), false);
});

// A-05
check("A-05", "markCommand still allows blocked-needs-you (membership preserved)", () => {
  const c = createCommand({ accountId: "a", deviceId: "d", text: "x" });
  eq(markCommand(c, "blocked-needs-you").status, "blocked-needs-you");
  throws(() => markCommand(c, "weird"), "unknown status");
});

// A-06
check("A-06", "decide() rejects the PR kind (B-16 fix)", () => {
  let ib = createInbox();
  ib = addItem(ib, "pr-review-merge", { id: "p1" });
  throws(() => decide(ib, "pr-review-merge", "p1", "merge"), "decidePr");
  eq(ib["pr-review-merge"][0].status, "open");
});

// A-07
check("A-07", "decide() sets resolved + resolution (non-PR); decidePr is open-only, resolved + merge/close resolution", () => {
  let ib = createInbox();
  ib = addItem(ib, "decisions", { id: "d1" });
  ib = addItem(ib, "pr-review-merge", { id: "p1" });
  ib = decide(ib, "decisions", "d1", "yes");
  eq(ib.decisions[0].status, "resolved");
  eq(ib.decisions[0].resolution, "yes");
  eq(ib.decisions[0].choice, "yes");
  ib = decidePr(ib, "p1", "merge");
  eq(ib["pr-review-merge"][0].status, "resolved");
  eq(ib["pr-review-merge"][0].resolution, "merge");
  throws(() => decidePr(ib, "p1", "close"), "cannot be closed");
  throws(() => decidePr(ib, "p1", "merge"), "already decided");
  let ib2 = createInbox();
  ib2 = addItem(ib2, "pr-review-merge", { id: "p1" });
  ib2 = decidePr(ib2, "p1", "close");
  eq(ib2["pr-review-merge"][0].status, "resolved");
  eq(ib2["pr-review-merge"][0].resolution, "close");
  throws(() => decidePr(ib2, "p1", "merge"), "already decided");
});

// A-08
check("A-08", "logoutLoginWindow: logged-in -> idle only, epoch bumped (B-6 fix)", () => {
  const logged = loginWindowIn("logged-in");
  const out = logoutLoginWindow(logged);
  eq(out.state, "idle");
  eq(out.attemptEpoch, logged.attemptEpoch + 1);
  eq(out.failedReason, null);
  throws(() => logoutLoginWindow(createLoginWindow()), "cannot log out");
  throws(() => logoutLoginWindow(markLoginFailed(showLoginWindow(createLoginWindow()), "x")), "cannot log out");
  throws(() => logoutLoginWindow(showLoginWindow(createLoginWindow())), "cannot log out");
  throws(() => logoutLoginWindow(beginAuthentication(showLoginWindow(createLoginWindow()))), "cannot log out");
});

// A-09
check("A-09", "resetLoginWindow stays failed-only; logged-in throws", () => {
  throws(() => resetLoginWindow(loginWindowIn("logged-in")), "cannot reset login window");
  throws(() => resetLoginWindow(createLoginWindow()), "cannot reset login window");
  const failed = markLoginFailed(showLoginWindow(createLoginWindow()), "boom");
  eq(resetLoginWindow(failed).state, "idle");
});

// A-10
check("A-10", "beginAuthentication bumps attemptEpoch every time", () => {
  const w1 = beginAuthentication(showLoginWindow(createLoginWindow()));
  eq(w1.attemptEpoch, 1);
  const failed = markLoginFailed(w1, "x");
  const w2 = beginAuthentication(showLoginWindow(resetLoginWindow(failed)));
  eq(w2.attemptEpoch, 2);
});

// A-11
check("A-11", "createLoginAttempt: PKCE S256 challenge matches node crypto", () => {
  const attempt = createLoginAttempt({ epoch: 3, origin: "https://localhost:4319" });
  eq(attempt.epoch, 3);
  eq(attempt.codeChallengeMethod, "S256");
  const expected = createHash("sha256").update(attempt.codeVerifier).digest("base64url");
  eq(attempt.codeChallenge, expected);
  eq(typeof attempt.state, "string");
  eq(attempt.state.length > 0, true);
  eq(attempt.state === attempt.nonce, false);
  throws(() => createLoginAttempt({ epoch: 0, origin: "https://localhost:4319" }), "epoch");
  throws(() => createLoginAttempt({ epoch: 1, origin: "" }), "origin");
});

// A-12
check("A-12", "validateLoginCallback: accept match; reject stale epoch / state / origin / missing code", () => {
  const attempt = createLoginAttempt({ epoch: 2, origin: "https://localhost:4319" });
  eq(validateLoginCallback(attempt, { epoch: 2, code: "abc", state: attempt.state, origin: attempt.origin }).code, "abc");
  throws(() => validateLoginCallback(attempt, { epoch: 1, code: "abc", state: attempt.state, origin: attempt.origin }), "stale");
  throws(() => validateLoginCallback(attempt, { epoch: 2, code: "abc", state: "wrong", origin: attempt.origin }), "state mismatch");
  throws(() => validateLoginCallback(attempt, { epoch: 2, code: "abc", state: attempt.state, origin: "https://evil.example" }), "origin mismatch");
  throws(() => validateLoginCallback(attempt, { epoch: 2, code: "", state: attempt.state, origin: attempt.origin }), "missing a code");
});

// A-13
check("A-13", "commitLoginSteps: order kept; failure rolls back in reverse; original error wins", () => {
  const log = [];
  const steps = [
    { name: "secret", do: () => log.push("secret"), undo: () => log.push("undo-secret") },
    { name: "manifest", do: () => { log.push("manifest"); throw new Error("manifest boom"); }, undo: () => log.push("undo-manifest") },
    { name: "session", do: () => log.push("session"), undo: () => log.push("undo-session") },
  ];
  throws(() => commitLoginSteps(steps), "manifest boom");
  eq(log.join(","), "secret,manifest,undo-secret");
  const ok = commitLoginSteps([
    { name: "secret", do: () => log.push("s2"), undo: () => log.push("u2") },
    { name: "manifest", do: () => log.push("m2") },
  ]);
  eq(ok, true);
  throws(() => commitLoginSteps([{ do: "not-a-function" }]), "do() function");
  eq(commitLoginSteps([]), true);
  eq(commitLoginSteps(null), true);
});

// A-14
check("A-14", "createLoginWindow starts with attemptEpoch 0; show preserves it", () => {
  eq(createLoginWindow().attemptEpoch, 0);
  eq(showLoginWindow(createLoginWindow()).attemptEpoch, 0);
});

const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"} ${r.id} ${r.description}${r.ok ? "" : ` — ${r.error}`}`);
}
console.log(`--\nPASS ${pass} / FAIL ${fail} / TOTAL ${results.length}`);
if (fail > 0) {
  console.log("ERRORS: " + fail);
  process.exit(1);
}
console.log("ERRORS: 0");
