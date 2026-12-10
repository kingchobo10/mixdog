// Track B probe: real-AI P1–P5 + daemon contract (deterministic).
// No model calls here: pure-function checks only. Real calls live in
// core/musebot/realai/run-tasks.mjs (headless run against TEST daemon).
// Run: node core/test/realai-p1p5-probe.mjs

import assert from "node:assert";
import {
  ACCOUNTING, TASKS, fixtureHash, fixtureManifest, manifestHash,
  requiredRealAiTasks, verifyAccounting,
} from "../musebot/realai/fixtures.js";
import {
  ALLOWLIST_MODELS, DEFAULT_MODEL_ID, REVIEWER_MODEL_ID, WORKER_MODEL_ID,
  assertAllowlisted, resolveModelForRole,
} from "../musebot/realai/model-ids.js";
import {
  buildQueueEntry, checkNoCredentialLeak, verifyQueueLogCompleteness,
} from "../musebot/realai/queue-log.js";
import {
  buildMonitorSnapshot, checkF2Proxy, createTaskRecord, emitUiIpcEvent,
  transitionTaskState,
} from "../musebot/realai/monitor-events.js";
import { checkF4, modelIdForCall, selectModelForTask } from "../musebot/realai/model-select.js";
import {
  checkI3F, createEscalationInbox, decideEscalation, escalateToNeedsYou,
  undoEscalationDecision, FAILURE_ESCALATION_TRIGGERS,
} from "../musebot/realai/needs-you-escalate.js";
import { decideVerdict } from "../musebot/realai/verdict.js";
import { scoreAll } from "../musebot/realai/convenience.js";
import { MENU_ITEM_IDS_7 } from "../index.js";

let pass = 0, fail = 0;
const failures = [];
function probe(id, name, fn) {
  try { fn(); pass++; } catch (e) { fail++; failures.push(`${id} ${name}: ${e.message}`); }
}
const eq = (a, b, m) => assert.strictEqual(a, b, m);
const throws = (fn, re) => assert.throws(fn, re);

// ---- S-1c menu IDs (v2 §3) ----
probe("M01", "MENU_ITEMS_7 exact 7 ids", () => eq(
  JSON.stringify(MENU_ITEM_IDS_7),
  JSON.stringify(["musebot", "needs-you", "templates", "schedule-trigger",
    "work-queue-log", "model-select-this-task", "api-input-provider-settings-link"])));

// ---- model IDs / bindings (v3 §6) ----
probe("M02", "worker/reviewer/default ids", () => {
  eq(WORKER_MODEL_ID, "pqhaz/DeepSeek-V4.1-Flash-1017-heretic:thinking");
  eq(REVIEWER_MODEL_ID, "deepseek/deepseek-v4.1-flash-1017-abliterated:thinking");
  eq(DEFAULT_MODEL_ID, WORKER_MODEL_ID);
});
probe("M03", "resolveModelForRole worker/reviewer", () => {
  eq(resolveModelForRole("worker"), WORKER_MODEL_ID);
  eq(resolveModelForRole("reviewer"), REVIEWER_MODEL_ID);
});
probe("M04", "unknown role is MODEL_UNKNOWN", () => {
  try { resolveModelForRole("oracle"); throw new Error("no throw"); }
  catch (e) { eq(e.code, "MODEL_UNKNOWN"); }
});
probe("M05", "bogus model is MODEL_UNKNOWN, no fallback", () => {
  try { assertAllowlisted("bogus-xyz"); throw new Error("no throw"); }
  catch (e) { eq(e.code, "MODEL_UNKNOWN"); }
});
probe("M06", "allowlist holds exactly the two real ids", () =>
  eq(JSON.stringify(ALLOWLIST_MODELS), JSON.stringify([WORKER_MODEL_ID, REVIEWER_MODEL_ID])));

// ---- fixtures (v4 §2.1, v6 §2) ----
probe("F01", "T5 fixture input fixed [7,11,13,17] -> 17 PASS", () => {
  const t5 = TASKS.find((t) => t.taskId === "T5");
  eq(JSON.stringify(t5.input), JSON.stringify([7, 11, 13, 17]));
  eq(t5.expectedActual, 17);
  eq(t5.expectedReview, "REVIEW=PASS");
});
probe("F02", "T4 stub contract: code/input/20/30 OFF_BY_ONE", () => {
  const t4 = TASKS.find((t) => t.taskId === "T4");
  eq(t4.code, "def last(xs):\n    return xs[len(xs) - 2]\n");
  eq(JSON.stringify(t4.input), JSON.stringify([10, 20, 30]));
  eq(t4.stubActual, 20);
  eq(t4.oracleCorrect, 30);
  eq(t4.expectedReview, "REVIEW=OFF_BY_ONE");
  eq(t4.label, "PARTIAL_INTEGRATION_WORKER_STUB");
});
probe("F03", "T9 real+real contract mirrors T4 code, different worker kind", () => {
  const t9 = TASKS.find((t) => t.taskId === "T9");
  eq(t9.code, "def last(xs):\n    return xs[len(xs) - 2]\n");
  eq(t9.workerKind, "real");
  eq(t9.reviewerKind, "real");
  eq(t9.expectedReview, "REVIEW=OFF_BY_ONE");
});
probe("F04", "fixture manifest hash is stable", () => {
  eq(JSON.stringify(fixtureManifest()), JSON.stringify(fixtureManifest()));
  eq(manifestHash().length, 64);
  eq(fixtureHash(TASKS[0]).length, 64);
});
probe("F05", "required real-AI tasks = 8, T4 excluded", () => {
  const req = requiredRealAiTasks();
  eq(req.length, 8);
  eq(req.includes("T4"), false);
  eq(req.includes("T5"), true);
  eq(req.includes("T9"), true);
});
probe("F06", "accounting chain verifies (v6/v7 single table)", () => {
  const bad = verifyAccounting().filter((c) => !c.ok);
  eq(JSON.stringify(bad), "[]");
  eq(ACCOUNTING.tokens100R, 1452000);
  eq(ACCOUNTING.calls100R, 1500);
});

// ---- P2 queue log ----
probe("Q01", "queue entry carries F3 required subset", () => {
  const e = buildQueueEntry({ taskId: "T1", runId: "r", role: "worker",
    modelId: WORKER_MODEL_ID, status: "ok", approvalId: "appr-1",
    startedAt: "2026-12-11T00:00:00Z", latencyMsCall: 123,
    usage: { prompt_tokens: 40, completion_tokens: 14, total_tokens: 54, reasoning_tokens: 11 } });
  eq(verifyQueueLogCompleteness([e]).length, 0);
  eq(e.reasoning_tokens, 11);
});
probe("Q02", "reasoning_tokens null (not 0) when absent", () => {
  const e = buildQueueEntry({ taskId: "T1", runId: "r", role: "worker",
    modelId: WORKER_MODEL_ID, status: "ok", approvalId: "a",
    startedAt: "2026-12-11T00:00:00Z", latencyMsCall: 1, usage: { total_tokens: 10 } });
  eq(e.reasoning_tokens, null);
});
probe("Q03", "missing model_id is an F3 violation", () => {
  const e = buildQueueEntry({ taskId: "T1", runId: "r", role: "worker",
    modelId: null, status: "ok", approvalId: "a",
    startedAt: "2026-12-11T00:00:00Z", latencyMsCall: 1, usage: { total_tokens: 1 } });
  eq(verifyQueueLogCompleteness([e]).length > 0, true);
});
probe("Q04", "hsurr: in log text is a credential leak hit", () => {
  eq(checkNoCredentialLeak("token hsurr:abc").length, 1);
  eq(checkNoCredentialLeak("clean log line").length, 0);
});
probe("Q05", "BLOCKED entry: code+reason required, approval/latency N/A", () => {
  const e = buildQueueEntry({ taskId: "T1", runId: "r", role: "worker",
    modelId: "bogus-xyz", status: "BLOCKED", code: "BLOCKED_MODEL_NOT_ALLOWLISTED",
    reason: "model not allowlisted", startedAt: "2026-12-11T00:00:00Z" });
  eq(verifyQueueLogCompleteness([e]).length, 0);
  const bad = buildQueueEntry({ taskId: "T1", runId: "r", role: "worker",
    modelId: "bogus-xyz", status: "BLOCKED",
    startedAt: "2026-12-11T00:00:00Z" });
  eq(verifyQueueLogCompleteness([bad]).length > 0, true);
});
probe("Q06", "labelled injected fault exempts numeric-total rule", () => {
  const e = buildQueueEntry({ taskId: "T1", runId: "r", role: "worker",
    modelId: WORKER_MODEL_ID, status: "ok", approvalId: "a",
    startedAt: "2026-12-11T00:00:00Z", latencyMsCall: 5,
    usage: { total_tokens: "not-a-number" }, injectedFault: "MALFORMED_USAGE" });
  eq(verifyQueueLogCompleteness([e]).length, 0);
  const unlabelled = buildQueueEntry({ taskId: "T1", runId: "r", role: "worker",
    modelId: WORKER_MODEL_ID, status: "ok", approvalId: "a",
    startedAt: "2026-12-11T00:00:00Z", latencyMsCall: 5,
    usage: { total_tokens: "not-a-number" } });
  eq(verifyQueueLogCompleteness([unlabelled]).length > 0, true);
});

// ---- P3 monitor ----
probe("P01", "task state machine walks submitted->delivered", () => {
  let r = createTaskRecord({ taskId: "T1", runId: "r" });
  for (const s of ["decomposed", "routed", "calling", "collected", "delivered"]) {
    r = transitionTaskState(r, s);
  }
  eq(r.state, "delivered");
});
probe("P02", "illegal jump submitted->calling throws", () => {
  const r = createTaskRecord({ taskId: "T1", runId: "r" });
  throws(() => transitionTaskState(r, "calling"), /illegal task transition/);
});
probe("P03", "UI_IPC_EVENT is labelled proxy_only", () => {
  const r = createTaskRecord({ taskId: "T1", runId: "r" });
  const ev = emitUiIpcEvent(r, { at: 1000 });
  eq(ev.kind, "UI_IPC_EVENT");
  eq(ev.proxy_only, true);
});
probe("P04", "F2 proxy: first event <=2000ms and >=4 transitions", () => {
  const now = Date.now();
  const events = [0, 1, 2, 3].map((i) => ({ task_id: "T1", ts_ms: now + 100 + i }));
  const res = checkF2Proxy({ events, taskId: "T1", submitTsMs: now });
  eq(res.verdict, "PROXY_OK");
  eq(res.transitions, 4);
});
probe("P05", "monitor snapshot is read-only proxy", () => {
  const r = createTaskRecord({ taskId: "T1", runId: "r" });
  const snap = buildMonitorSnapshot({ records: [r], events: [], queueEntries: [] });
  eq(snap.proxy_only, true);
  eq(Object.isFrozen(snap), true);
});

// ---- P4 model selection ----
probe("S01", "selection modelId is the role binding", () => {
  const sel = selectModelForTask({ taskId: "T5", role: "reviewer" });
  eq(sel.modelId, REVIEWER_MODEL_ID);
  eq(modelIdForCall(sel), REVIEWER_MODEL_ID);
  eq(sel.selection.revision, 1);
});
probe("S02", "F4 PASS when log model matches selection", () => {
  const sel = selectModelForTask({ taskId: "T1", role: "worker" });
  eq(checkF4({ selectionResult: sel, queueEntry: { model_id: WORKER_MODEL_ID } }).verdict, "PASS");
});
probe("S03", "F4 FAIL when log model differs", () => {
  const sel = selectModelForTask({ taskId: "T1", role: "worker" });
  eq(checkF4({ selectionResult: sel, queueEntry: { model_id: REVIEWER_MODEL_ID } }).verdict, "FAIL");
});
probe("S04", "call without selection throws (P4 gate)", () =>
  throws(() => modelIdForCall(null), /no model selection/));

// ---- P5 Needs You escalation ----
probe("N01", "five failure triggers defined (F-1..F-5)", () =>
  eq(FAILURE_ESCALATION_TRIGGERS.length, 5));
probe("N02", "escalation creates exactly one item per case", () => {
  let inbox = createEscalationInbox();
  const r = escalateToNeedsYou(inbox, { taskId: "T1", caseId: "F-1", reason: "bogus model" });
  eq(r.inbox.decisions.length, 1);
  eq(r.item.id, "escalate-T1-F-1");
});
probe("N03", "duplicate escalation for same case throws", () => {
  let inbox = createEscalationInbox();
  inbox = escalateToNeedsYou(inbox, { taskId: "T1", caseId: "F-1", reason: "x" }).inbox;
  throws(() => escalateToNeedsYou(inbox, { taskId: "T1", caseId: "F-1", reason: "x" }), /duplicate escalation/);
});
probe("N04", "one click decides; second decide throws", () => {
  let inbox = createEscalationInbox();
  inbox = escalateToNeedsYou(inbox, { taskId: "T1", caseId: "F-2", reason: "timeout" }).inbox;
  const d = decideEscalation(inbox, "escalate-T1-F-2", "retry");
  eq(d.inbox.decisions[0].status, "decided");
  eq(d.inbox.decisions[0].choice, "retry");
  throws(() => decideEscalation(d.inbox, "escalate-T1-F-2", "retry"), /already decided/);
});
probe("N05", "undo token is single-use: consume once, second consume throws", () => {
  let inbox = createEscalationInbox();
  inbox = escalateToNeedsYou(inbox, { taskId: "T1", caseId: "F-3", reason: "bad usage" }).inbox;
  const d = decideEscalation(inbox, "escalate-T1-F-3", "acknowledge");
  const restored = undoEscalationDecision(d.undoToken);
  eq(restored.preState.status, "open");
  throws(() => undoEscalationDecision({ ...d.undoToken, usedAt: restored.usedAt }), /not usable/);
});
probe("N06", "I3-F: exactly one escalation per failure case", () => {
  let inbox = createEscalationInbox();
  for (const c of ["F-1", "F-2", "F-3", "F-4", "F-5"]) {
    inbox = escalateToNeedsYou(inbox, { taskId: "T1", caseId: c, reason: "t" }).inbox;
  }
  eq(checkI3F(inbox, ["F-1", "F-2", "F-3", "F-4", "F-5"]).verdict, "PASS");
  eq(checkI3F(inbox, ["F-1", "F-2"]).verdict, "PASS");
});

// ---- verdict rules (v7 §2) ----
probe("V01", "BLOCKED_P4 beats FAIL even with fail_count>0", () => {
  const v = decideVerdict({ preflightHardFail: true, preflightDetail: "S1A_NO_USER_SOCKET", failCount: 2 });
  eq(v.verdict_code, "BLOCKED_P4");
  eq(v.fail_count, 2);
});
probe("V02", "fail_count>0 without block is FAIL", () =>
  eq(decideVerdict({ failCount: 1, failures: ["T1"] }).verdict_code, "FAIL"));
probe("V03", "full pass needs PARTIAL gate + all 8 real + 0 stubs", () => {
  const v = decideVerdict({ realAiPassCount: 8, t4PartialPass: true, stubCount: 0 });
  eq(v.verdict_code, "INTEGRATION_PASS");
});
probe("V04", "T4 gate missing blocks full pass", () => {
  const v = decideVerdict({ realAiPassCount: 8, t4PartialPass: false, stubCount: 0 });
  eq(v.verdict_code, "FAIL");
});
probe("V05", "stub_count>=3 is LOCAL_DETERMINISTIC", () =>
  eq(decideVerdict({ realAiPassCount: 8, t4PartialPass: true, stubCount: 3 }).verdict_code, "LOCAL_DETERMINISTIC"));
probe("V06", "partial real count is PARTIAL_INTEGRATION_PASS", () =>
  eq(decideVerdict({ realAiPassCount: 5, t4PartialPass: true, stubCount: 1 }).verdict_code, "PARTIAL_INTEGRATION_PASS"));
probe("V07", "all 8 real + 2 named stubs is PARTIAL, not full", () => {
  const v = decideVerdict({ realAiPassCount: 8, t4PartialPass: true, stubCount: 2,
    stubComponents: ["monitor proxy", "T4 worker stub"] });
  eq(v.verdict_code, "PARTIAL_INTEGRATION_PASS");
  eq(v.reason.includes("monitor proxy"), true);
});

// ---- convenience scores ----
probe("C01", "daemon: 0 clicks, 0 decisions", () => {
  const s = scoreAll();
  eq(s.scores[0].clicks_needed, 0);
  eq(s.scores[0].decisions_needed, 0);
  eq(s.scores[1].clicks_needed, 1);
  eq(s.scores[1].decisions_needed, 1);
  eq(s.scores[2].clicks_needed, 1);
  eq(typeof s.open_pc_item, "string");
});

console.log(`realai-p1p5-probe: ${pass} PASS, ${fail} FAIL`);
if (failures.length) {
  for (const f of failures) console.error(`FAIL ${f}`);
  process.exit(1);
}
