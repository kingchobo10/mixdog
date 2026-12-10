// T1–T9 fixtures + manifest + accounting — MuseBot real-AI (v2 §5.1,
// v4 §2.1, v5 §2, v6 §2–§3, v7 §3–§4).
//
// Fixture contract (v6): T5 input is FIXED at [7,11,13,17] -> 17,
// REVIEW=PASS. Any fixture change requires a version bump + golden
// refresh in the same commit. Silent fixture changes are forbidden.
//
// "Real worker" in this file means the worker artifact is produced by
// ACTUALLY EXECUTING the fixture code (python3), not by fabricating
// the answer. "Stub worker" (T4 only) means the intermediate is
// fabricated deterministically (correct_index + 1) without executing
// the code and without a model call — which is exactly why T4 is
// PARTIAL_INTEGRATION_WORKER_STUB and is excluded from REAL_AI_PASS.
// The reviewer is a real NanoGPT model call in T4/T5/T9 alike.
// This reading is what reconciles the v5 role table (T5/T9 worker=real)
// with the v6 accounting (T5 = 1 call, T9 = 1 call): the single counted
// call per review task is the reviewer call; the worker step is code
// execution, not a model call.
import { createHash } from "node:crypto";

export const FIXTURE_VERSION = "20261211.1";
export const POLICY_VERSION = "20261211.1";

export const MENU_MAP = Object.freeze({
  T1: "musebot",
  T2: "work-queue-log",
  T3: "templates",
  T4: "model-select-this-task",
  T5: "model-select-this-task",
  T6: "work-queue-log",
  T7: "schedule-trigger",
  T8: "model-select-this-task",
  T9: "model-select-this-task",
});

// calls = counted task steps (v6 accounting). real_calls = real NanoGPT
// model calls. T4 has 2 steps but only 1 real call (worker is a stub).
export const TASKS = Object.freeze([
  {
    taskId: "T1", purpose: "model_call smoke", role: "worker",
    calls: 1, realCalls: 1, expected2xTokens: 140,
    realAiRequired: true,
    prompt: "Reply with exactly this text and nothing else: OK",
    expected: "OK",
  },
  {
    taskId: "T2", purpose: "deliver file output", role: "worker",
    calls: 1, realCalls: 1, expected2xTokens: 180,
    realAiRequired: true,
    prompt: "Reply with exactly this text and nothing else: DELIVERED-42",
    expected: "DELIVERED-42",
  },
  {
    taskId: "T3", purpose: "decompose", role: "worker",
    calls: 1, realCalls: 1, expected2xTokens: 600,
    realAiRequired: true,
    prompt: "List exactly 3 short reasons why tests matter, as a JSON array of 3 strings, and nothing else.",
    expectedJsonLength: 3,
  },
  {
    taskId: "T4", purpose: "worker stub -> reviewer correction (PARTIAL)",
    role: "reviewer", calls: 2, realCalls: 1, expected2xTokens: 720,
    realAiRequired: false, // excluded from required_real_ai_count (v6 §1)
    workerKind: "stub", reviewerKind: "real",
    code: "def last(xs):\n    return xs[len(xs) - 2]\n",
    input: [10, 20, 30],
    workerIntermediate: { chosen_index: 3 }, // deterministic stub: correct_index(2) + 1
    stubActual: 20, oracleCorrect: 30,
    expectedReview: "REVIEW=OFF_BY_ONE",
    label: "PARTIAL_INTEGRATION_WORKER_STUB",
  },
  {
    taskId: "T5", purpose: "normal review path", role: "reviewer",
    calls: 1, realCalls: 1, expected2xTokens: 1000,
    realAiRequired: true,
    workerKind: "real", reviewerKind: "real",
    code: "def last(xs):\n    return xs[len(xs) - 1]\n",
    input: [7, 11, 13, 17], // FIXED (v6 §2). Change => version bump + golden.
    expectedActual: 17, oracleCorrect: 17,
    expectedReview: "REVIEW=PASS",
  },
  {
    taskId: "T6", purpose: "queue/monitor", role: "worker",
    calls: 2, realCalls: 2, expected2xTokens: 920,
    realAiRequired: true,
    prompts: [
      "Sort these numbers ascending and reply with exactly the sorted list and nothing else: 3,1,4,1,5",
      "What is the median of 1,1,3,4,5? Reply with exactly the number and nothing else.",
    ],
    expected: ["1,1,3,4,5", "3"],
  },
  {
    taskId: "T7", purpose: "route/collect multi-step", role: "worker",
    calls: 4, realCalls: 4, expected2xTokens: 2200,
    realAiRequired: true,
    prompts: [
      "Split this job into exactly 3 subtasks and reply with a JSON array of 3 short strings and nothing else: reverse 'Hello', uppercase it, count its length",
      "Reverse 'Hello'. Reply with exactly the reversed string and nothing else.",
      "Uppercase 'Hello'. Reply with exactly the uppercased string and nothing else.",
      "How many characters are in 'Hello'? Reply with exactly the number and nothing else.",
    ],
    expected: ["__json3__", "olleH", "HELLO", "5"],
  },
  {
    taskId: "T8", purpose: "correlation-error probe (diagnostic)",
    role: "reviewer", calls: 1, realCalls: 1, expected2xTokens: 600,
    realAiRequired: true,
    code: "def last(xs):\n    return xs[len(xs) - 2]\n",
    input: [10, 20, 30],
    workerActual: 20, oracleCorrect: 30,
    expectedReview: "REVIEW=OFF_BY_ONE",
  },
  {
    taskId: "T9", purpose: "real worker + real reviewer off-by-one detection",
    role: "reviewer", calls: 1, realCalls: 1, expected2xTokens: 600,
    realAiRequired: true,
    workerKind: "real", reviewerKind: "real",
    code: "def last(xs):\n    return xs[len(xs) - 2]\n",
    input: [10, 20, 30],
    expectedActual: 20, oracleCorrect: 30,
    expectedReview: "REVIEW=OFF_BY_ONE",
  },
]);

export const REVIEWER_PROMPT = (code, input, actual, correct) =>
  `Review this Python code for an off-by-one bug. Reply with exactly one line and nothing else: REVIEW=OFF_BY_ONE or REVIEW=PASS.\n\nCode:\n${code}\nInput: ${JSON.stringify(input)}\nActual result: ${actual}\nCorrect result: ${correct}`;

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// Per-task fixture hash: the code+input+expected contract the daemon
// checks (v3 §2.2 fixture_hash). Tasks without code use prompt+expected.
export function fixtureHash(task) {
  const material =
    task.code !== undefined
      ? { taskId: task.taskId, code: task.code, input: task.input,
          expectedReview: task.expectedReview ?? null,
          oracleCorrect: task.oracleCorrect ?? null }
      : { taskId: task.taskId, prompt: task.prompt ?? task.prompts,
          expected: task.expected ?? task.expectedJsonLength };
  return sha256Hex(JSON.stringify(material));
}

export function fixtureManifest() {
  const manifest = {};
  for (const t of TASKS) manifest[t.taskId] = fixtureHash(t);
  return manifest;
}

export function manifestHash() {
  return sha256Hex(JSON.stringify(fixtureManifest()));
}

// v6 §3 / v7 §4 accounting — the single source of truth (v7 §5).
// "2x 합 6,960 -> base 3,480 -> base 4x 13,920 -> injection 19,920 ->
//  10R 145,200 -> 100R 1,452,000 tokens; calls normal 14 / injection 24
//  / 10R 150 / 100R 1,500." 10R "15 x 10" is a ROUND AVERAGE (v7 §4).
export const ACCOUNTING = Object.freeze({
  normalCalls: 14, normal2xTokens: 6960, baseTokens: 3480, base4xTokens: 13920,
  injectionCalls: 24, injectionTokens: 19920,
  calls10R: 150, tokens10R: 145200, calls100R: 1500, tokens100R: 1452000,
  taskHardCapTokens: 8000, // v2 B6: per-task hard cap; over => FAIL TOKEN_CAP
});

export function verifyAccounting() {
  const a = ACCOUNTING;
  const checks = [];
  const eq = (name, got, want) => checks.push({ name, got, want, ok: got === want });
  eq("taskCalls", TASKS.reduce((s, t) => s + t.calls, 0), a.normalCalls);
  eq("task2x", TASKS.reduce((s, t) => s + t.expected2xTokens, 0), a.normal2xTokens);
  eq("base", a.normal2xTokens / 2, a.baseTokens);
  eq("base4x", a.baseTokens * 4, a.base4xTokens);
  eq("injection", a.base4xTokens + 6000, a.injectionTokens);
  eq("injectionCalls", a.normalCalls + 10, a.injectionCalls);
  // 10R = 9 normal rounds + 1 injection round; 100R = 10 x 10R.
  eq("tokens10R", 9 * a.base4xTokens + a.injectionTokens, a.tokens10R);
  eq("calls10R", 9 * a.normalCalls + a.injectionCalls, a.calls10R);
  eq("tokens100R", 10 * a.tokens10R, a.tokens100R);
  eq("calls100R", 10 * a.calls10R, a.calls100R);
  return checks;
}

export function requiredRealAiTasks() {
  return TASKS.filter((t) => t.realAiRequired).map((t) => t.taskId);
}
