// P3 — monitor display events (VM proxy). MuseBot real-AI (v2 §8 P3,
// v3 §7 E3).
//
// State machine (v2 §6.1): submitted -> decomposed -> routed -> calling
// -> collected -> delivered, plus collected_partial -> delivered_partial
// for partial results (v2 D5).
//
// VM HONESTY LABEL: events emitted here are UI_IPC_EVENT records — the
// app emitted a UI event over IPC. That is NOT a measured on-screen
// display. P3 PASS is PC-gated UI_VISUAL only (240fps capture, p95
// <=200ms to first visible pixel, v3 §7). In the VM this module reports
// proxy latency + transition counts and its verdict is PROXY ONLY,
// never P3 PASS.
import { MENU_MAP } from "./fixtures.js";

export const TASK_STATES = Object.freeze([
  "submitted", "decomposed", "routed", "calling",
  "collected", "collected_partial", "delivered", "delivered_partial",
]);

export const TASK_TRANSITIONS = Object.freeze({
  submitted: ["decomposed"],
  decomposed: ["routed"],
  routed: ["calling"],
  calling: ["collected", "collected_partial"],
  collected: ["delivered"],
  collected_partial: ["delivered_partial", "collected"],
  delivered: [],
  delivered_partial: [],
});

export function transitionTaskState(record, next) {
  if (!TASK_STATES.includes(next)) throw new Error(`unknown task state: ${next}`);
  const allowed = TASK_TRANSITIONS[record.state] ?? [];
  if (!allowed.includes(next)) {
    throw new Error(`illegal task transition: ${record.state} -> ${next}`);
  }
  return { ...record, state: next, updatedAt: new Date().toISOString() };
}

export function createTaskRecord({ taskId, runId, menuId = MENU_MAP[taskId] ?? null } = {}) {
  if (!taskId) throw new Error("taskId is required");
  return { taskId, runId: runId ?? null, menuId, state: "submitted",
           createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
}

// A UI_IPC_EVENT: the app emitted this state over IPC at `ts`. The
// `proxy_only` flag is structural — no consumer may read this as a
// measured display time.
export function emitUiIpcEvent(record, { at = Date.now() } = {}) {
  return {
    kind: "UI_IPC_EVENT",
    task_id: record.taskId,
    menu_id: record.menuId,
    state: record.state,
    ts: new Date(at).toISOString(),
    ts_ms: at,
    proxy_only: true,
    note: "P3-VM PROXY ONLY, actual display time unmeasurable in VM; P3 PASS is PC-gated UI_VISUAL",
  };
}

// Read-only snapshot (same posture as core/monitor.js): assemble from
// existing records, never execute or mutate anything.
export function buildMonitorSnapshot({ records = [], events = [], queueEntries = [] } = {}) {
  const byTask = {};
  for (const r of records) {
    byTask[r.taskId] = {
      task_id: r.taskId, menu_id: r.menuId, state: r.state,
      transitions: events.filter((e) => e.task_id === r.taskId).length,
      queue_calls: queueEntries.filter((q) => q.task_id === r.taskId).length,
    };
  }
  return Object.freeze({ tasks: byTask, at: new Date().toISOString(), proxy_only: true });
}

// F2 (proxy): first UI_IPC_EVENT latency + transition count. PASS here
// means "proxy within budget", recorded as PROXY — it is not P3 PASS.
export function checkF2Proxy({ events, taskId, submitTsMs }) {
  const taskEvents = events.filter((e) => e.task_id === taskId);
  if (taskEvents.length === 0) {
    return { verdict: "PROXY_FAIL", reason: "no UI_IPC_EVENT", firstEventMs: null, transitions: 0 };
  }
  const firstEventMs = taskEvents[0].ts_ms - submitTsMs;
  const transitions = taskEvents.length;
  const ok = firstEventMs <= 2000 && transitions >= 4;
  return { verdict: ok ? "PROXY_OK" : "PROXY_FAIL", firstEventMs, transitions,
           reason: ok ? null : `firstEventMs=${firstEventMs} transitions=${transitions}` };
}
