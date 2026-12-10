// P2 — task queue / call log (JSONL). MuseBot real-AI (v2 §8 P2, v2 D7).
//
// One JSON line per AI call. F3 checks the minimum required subset:
// model_id, timestamp_start, usage.total_tokens (or component tokens),
// latency_ms. reasoning_tokens is present-or-null (never silently 0).
// inject_phase is logged on every injected call (v2 D10 enum:
// before_spawn | after_spawn_before_first_byte | after_first_byte |
// after_output_flush). Only after_first_byte counts as transport-real.
import { promises as fs } from "node:fs";

export const QUEUE_LOG_REQUIRED_FIELDS = Object.freeze([
  "task_id", "run_id", "role", "model_id", "timestamp_start",
  "latency_ms_call", "status", "approval_id",
]);

export const INJECT_PHASES = Object.freeze([
  "before_spawn", "after_spawn_before_first_byte",
  "after_first_byte", "after_output_flush",
]);

export function buildQueueEntry(call) {
  const usage = call.usage ?? null;
  return {
    ts: call.startedAt ?? new Date().toISOString(),
    timestamp_start: call.startedAt ?? new Date().toISOString(),
    run_id: call.runId ?? null,
    task_id: call.taskId,
    role: call.role,
    model_id: call.modelId,
    model_reported: call.modelReported ?? null,
    approval_id: call.approvalId ?? null,
    policy_version: call.policyVersion ?? null,
    prompt_hash: call.promptHash ?? null,
    fixture_hash: call.fixtureHash ?? null,
    status: call.status, // ok | BLOCKED | failed
    code: call.code ?? null,
    reason: call.reason ?? null,
    input_tokens: usage?.prompt_tokens ?? null,
    output_tokens: usage?.completion_tokens ?? null,
    reasoning_tokens: usage?.reasoning_tokens ?? null, // null when absent, never 0-by-default
    total_tokens: usage?.total_tokens ?? null,
    latency_ms: call.latencyMsCall ?? null,
    latency_ms_call: call.latencyMsCall ?? null,
    latency_ms_task: call.latencyMsTask ?? null,
    latency_ms_e2e: call.latencyMsE2e ?? null,
    finish_reason: call.finishReason ?? null,
    inject_phase: call.injectPhase ?? null,
    injected_fault: call.injectedFault ?? null, // labelled fault (F-3); see verifyQueueLogCompleteness
    output_chars: typeof call.outputText === "string" ? call.outputText.length : null,
  };
}

export async function appendQueueLog(logPath, entry) {
  await fs.appendFile(logPath, JSON.stringify(entry) + "\n", "utf8");
  return entry;
}

export async function parseQueueLog(logPath) {
  const text = await fs.readFile(logPath, "utf8");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

// F3: every call entry must carry the required subset. Returns the list
// of violations (empty = PASS). A missing field is a FAIL, not a gap
// to be papered over with an estimate.
//
// Status-aware (a BLOCKED call has no approval and no latency BY DESIGN
// — no approval was issued and no child was spawned — so those fields
// are N/A for it, while code+reason are required instead):
//   ok:     all QUEUE_LOG_REQUIRED_FIELDS + numeric total (or parts).
//   failed: all required fields except approval_id is required only
//           when approval was granted (it is, for spawn failures);
//           latency required (a spawned child always yields one).
//   BLOCKED: task/run/role/model/timestamp/status/code/reason required;
//           approval_id, latency and usage are N/A (recorded null).
// An entry labelled injected_fault (F-3 MALFORMED_USAGE) is exempt
// from the numeric-total rule: the malformation IS the recorded fault,
// and the exemption is visible in the entry itself, not hidden.
export function verifyQueueLogCompleteness(entries) {
  const violations = [];
  for (const [i, e] of entries.entries()) {
    const missing = (f) => e[f] === undefined || e[f] === null || e[f] === "";
    if (e.status === "BLOCKED") {
      for (const f of ["task_id", "run_id", "role", "model_id", "timestamp_start", "status", "code", "reason"]) {
        if (missing(f)) violations.push({ index: i, task_id: e.task_id ?? null, field: f });
      }
      continue;
    }
    for (const f of QUEUE_LOG_REQUIRED_FIELDS) {
      if (missing(f)) violations.push({ index: i, task_id: e.task_id ?? null, field: f });
    }
    if (e.status === "ok" && !e.injected_fault) {
      const hasTotal = typeof e.total_tokens === "number";
      const hasParts = typeof e.input_tokens === "number" &&
        typeof e.output_tokens === "number";
      if (!hasTotal && !hasParts) {
        violations.push({ index: i, task_id: e.task_id, field: "usage.total_tokens" });
      }
    }
    if (e.inject_phase !== null && e.inject_phase !== undefined &&
        !INJECT_PHASES.includes(e.inject_phase)) {
      violations.push({ index: i, task_id: e.task_id, field: "inject_phase" });
    }
  }
  return violations;
}

// A1 check #1: no credential material in Mixdog env/argv/log text.
// The only credential-shaped string the helper ever holds is the
// hsurr: surrogate; the real key is swapped at the provider boundary.
export function checkNoCredentialLeak(text) {
  const hits = [];
  if (typeof text !== "string") return hits;
  if (text.includes("hsurr:")) hits.push("hsurr:");
  if (/sk-[A-Za-z0-9]{16,}/.test(text)) hits.push("sk-... key pattern");
  return hits;
}
