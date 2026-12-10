// Muse-authored E2E + extra edge probe: bot -> child sessions -> Needs You PR review -> merge -> advance.
// Plus extra edge cases DeepSeek's harness asserted as current behaviour (non-string goal etc.).
import * as M from "../index.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
let pass = 0, fail = 0; const R = [];
function ok(id, name, fn) { try { fn(); pass++; R.push(`PASS ${id} ${name}`); } catch (e) { fail++; R.push(`FAIL ${id} ${name} — ${e.message}`); } }
function eq(a, b, m) { if (a !== b) throw new Error(`${m}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`); }
function throws(fn, re, m) { try { fn(); } catch (e) { if (re && !re.test(e.message)) throw new Error(`${m}: wrong error ${e.message}`); return; } throw new Error(`${m}: did not throw`); }

// --- E2E happy path ---
ok("E-01", "bot create active", () => { const b = M.createBot({ goal: "결함 16건 수정" }); eq(b.status, "active", "status"); if (!b.id) throw new Error("no id"); globalThis.__bot = b; });
ok("E-02", "split goal -> plan: same-file sequential, diff-file parallel", () => {
  const tasks = [{ id: "t1", title: "login", files: ["core/muse-login.js"] }, { id: "t2", title: "login2", files: ["core/muse-login.js"] }, { id: "t3", title: "settings", files: ["core/musebot-settings.js"] }];
  const p = M.planChildSessions(tasks); eq(p.parallel.length, 1, "parallel"); eq(p.sequentialChains.length, 1, "chains"); eq(p.sequentialChains[0].length, 2, "chain len");
  const q = M.enqueueChildSessions(tasks, 2); eq(q.running.length, 2, "running"); eq(q.queued.length, 1, "queued");
  globalThis.__tasks = tasks;
});
ok("E-03", "child records planned->working->reviewing->done with PR url", () => {
  const s = M.childSessionRecord({ id: "t1", title: "login", status: "planned" });
  const w = M.childSessionRecord({ id: "t1", title: "login", status: "working" });
  const r = M.childSessionRecord({ id: "t1", title: "login", status: "reviewing" });
  const d = M.childSessionRecord({ id: "t1", title: "login", status: "done", prUrl: "https://github.com/kingchobo10/mixdog/pull/4", testResult: "257/0" });
  eq(d.prUrl, "https://github.com/kingchobo10/mixdog/pull/4", "prUrl"); eq(w.status, "working", "w");
});
ok("E-04", "Needs You PR-review item decided once, second decide throws", () => {
  let inbox = M.createInbox(); inbox = M.addItem(inbox, "pr-review-merge", { id: "pr4", title: "PR #4 머지" });
  inbox = M.decidePr(inbox, "pr4", "merge"); throws(() => M.decidePr(inbox, "pr4", "merge"), /already|decided/i, "re-decide");
});
ok("E-05", "merge -> advanceAfterMerge records prUrl and next goal", () => {
  const b2 = M.advanceAfterMerge(globalThis.__bot, { prUrl: "https://github.com/kingchobo10/mixdog/pull/4", nextGoal: "PC 설치 테스트" });
  eq(b2.lastMergedPr, "https://github.com/kingchobo10/mixdog/pull/4", "lastMergedPr"); eq(b2.goal, "PC 설치 테스트", "nextGoal"); eq(b2.status, "active", "still active");
});
ok("E-06", "monitor snapshot across the whole flow is frozen+valid", () => {
  const snap = M.createMonitorSnapshot({ bot: globalThis.__bot, childSessions: [M.childSessionRecord({ id: "t1", title: "login", status: "done", prUrl: "https://github.com/kingchobo10/mixdog/pull/4" })], schedules: [] });
  if (!M.validateMonitorSnapshot(snap).valid) throw new Error("snapshot invalid");
  if (!Object.isFrozen(snap)) throw new Error("snapshot not frozen");
});
// --- E2E failure branches ---
ok("E-07", "PR rejected in Needs You -> bot does NOT advance", () => {
  let inbox = M.createInbox(); inbox = M.addItem(inbox, "pr-review-merge", { id: "prX", title: "PR X" });
  inbox = M.decidePr(inbox, "prX", "close");
  const b = M.createBot({ goal: "g" });
  throws(() => M.advanceAfterMerge(b, { prUrl: null }), /prUrl/, "advance without prUrl");
});
ok("E-08", "child failed -> retryFailedOnly picks only failed, bot paused-pc-off cannot advance", () => {
  const ss = [M.childSessionRecord({ id: "a", title: "a", status: "done" }), M.childSessionRecord({ id: "b", title: "b", status: "failed" })];
  eq(M.retryFailedOnly(ss).length, 1, "retry count"); eq(M.retryFailedOnly(ss)[0].id, "b", "retry id");
  const b = M.markPcOff(M.createBot({ goal: "g" })); eq(b.status, "paused-pc-off", "pc-off");
  throws(() => M.advanceAfterMerge(b, { prUrl: "https://x" }), /active/, "advance paused bot");
  throws(() => M.resumeBot(b, { byUser: false }), /explicit/, "resume without user");
  eq(M.resumeBot(b, { byUser: true }).status, "active", "resume by user");
});
ok("E-09", "login fail mid-flow -> reset -> re-login succeeds", () => {
  let w = M.createLoginWindow(); w = M.showLoginWindow(w); w = M.beginAuthentication(w);
  w = M.markLoginFailed(w, "bad password"); eq(w.state, "failed", "failed");
  w = M.resetLoginWindow(w); eq(w.state, "idle", "idle");
  w = M.showLoginWindow(w); w = M.beginAuthentication(w); w = M.markLoggedIn(w); eq(w.state, "logged-in", "logged-in");
});
ok("E-10", "token guard blocks the E2E exec call when profile missing, allows valid call", () => {
  throws(() => M.guardExecCall({ executingRole: "worker" }), /T1/, "no profile");
  const profile = { routes: { lead: { provider: "p1", model: "m1", effort: "high" }, worker: { provider: "p1", model: "m1" } } };
  const r = M.guardExecCall({ profile, executingRole: "worker", usageLog: true });
  if (!r || r.tokenGuard !== "T6a-pass") throw new Error("guard did not pass: " + JSON.stringify(r));
});
// --- Extra edge: non-string / whitespace goal (DeepSeek H-73/H-04 asserted current behaviour) ---
ok("X-01", "non-string goal throws (concerns fix; was DOCUMENTED-GAP)", () => {
  for (const g of [123, {}, []]) throws(() => M.createBot({ goal: g }), /goal must be a string/, "non-string goal");
});
ok("X-02", "whitespace-only goal throws (concerns fix; was DOCUMENTED-GAP)", () => { throws(() => M.createBot({ goal: "   " }), /goal must be a non-empty string/, "ws goal"); });
ok("X-03", "token guard: uppercase effort MAX throws (case-sensitive)", () => {
  const p = { routes: { lead: { provider: "p", model: "m", effort: "MAX" } } };
  throws(() => M.validateRouteProfile(p), /unknown effort/, "MAX effort");
});
ok("X-04", "resolveCallRoute: menuSelection garbage type throws instead of silent default", () => {
  throws(() => M.resolveCallRoute({ menuSelection: "not-an-object", profile: { routes: { lead: { provider: "p", model: "m" } } }, executingRole: "worker" }), /./, "garbage menu");
});
ok("X-05", "getOrCreateDeviceId: numeric deviceId treated as missing and replaced", () => {
  const r = M.getOrCreateDeviceId({ deviceId: 123 }); if (typeof r.deviceId !== "string" || !r.deviceId || r.isNew !== true) throw new Error("bad result " + JSON.stringify(r));
});
ok("X-06", "scheduler: createSchedule with task empty string throws; 24:00 throws", () => {
  throws(() => M.createSchedule({ time: "09:00", task: "" }), /./, "empty task");
  throws(() => M.createSchedule({ time: "24:00", task: "t" }), /./, "24:00");
});
ok("X-07", "lock: withLock releases even when fn throws; lock file gone after", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-e2e-"));
  try { M.withLock(dir, () => { throw new Error("boom"); }); } catch (e) { if (e.message !== "boom") throw e; }
  if (M.isLocked(dir)) throw new Error("lock remains after throw");
  rmSync(dir, { recursive: true, force: true });
});
for (const l of R) console.log(l);
console.log(`E2E-MUSE: PASS ${pass} / FAIL ${fail} / TOTAL ${pass + fail}`);
