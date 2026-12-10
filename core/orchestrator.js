// Resident bot + child-session orchestration — MuseBot v2.1.
//
// A bot owns a goal, not a single task. It keeps going until the PR is
// merged, or until the user tells it to stop. If the PC is off, it stops:
// status becomes "paused-pc-off" and there is NO automatic resume —
// resuming requires an explicit user action (resumeBot).
//
// Child sessions: different files run in parallel, the same file runs in
// sequence. Only failed children are retried. Concurrency cap: the spec
// leaves the number open ("PC 사양·토큰 비용 보고 정할 것"); the default
// cap is 4 and MUST be set explicitly at bot creation so the choice is
// visible, not silent.

import { randomUUID } from "node:crypto";
import { SESSION_STATES, assertTransitionSession } from "./status-vocabulary.js";
import { getTemplate } from "./templates.js";

export const DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS = 4;

// A goal is the bot's whole reason to exist; a non-string, blank, or
// absurdly long goal would create a bot that loops on nothing meaningful
// (concerns fix 2026-12-10, MAJOR). Max length 100,000 chars (user-approved
// 2026-12-10); the stored goal value itself is not changed, only validated.
export const MAX_GOAL_LENGTH = 100000;

function assertValidGoal(goal) {
  if (typeof goal !== "string") throw new TypeError("goal must be a string");
  const trimmed = goal.trim();
  if (trimmed.length < 1) throw new TypeError("goal must be a non-empty string");
  // The cap counts the RAW length, not the trimmed length: a goal of
  // 100,000 spaces plus one character must not pass (DeepSeek review
  // round 2). The stored goal value itself is still not changed.
  if (goal.length > MAX_GOAL_LENGTH) {
    throw new TypeError(`goal must be at most ${MAX_GOAL_LENGTH} characters`);
  }
}

export function createBot({ goal, template = null, maxConcurrentChildSessions = DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS }) {
  assertValidGoal(goal);
  // B-7 fix: validate the template id against the known set. A bot
  // created against a nonexistent template used to pass silently.
  if (template !== null && template !== undefined && !getTemplate(template)) {
    throw new Error(`unknown template: ${String(template)}`);
  }
  if (!Number.isInteger(maxConcurrentChildSessions) || maxConcurrentChildSessions < 1) {
    throw new Error("maxConcurrentChildSessions must be a positive integer");
  }
  return {
    id: randomUUID(),
    goal,
    template,
    status: "active",
    isPrivateByDefault: true,
    maxConcurrentChildSessions,
    // B-20 fix: autoResume is defined on every bot, not only after a
    // PC-off event. Default false: there is no automatic resume —
    // resuming requires an explicit user action (resumeBot).
    autoResume: false,
    createdAt: new Date().toISOString(),
    lastActivityAt: null,
    childSessions: [],
  };
}

// The split itself is done by the orchestrator model in the real system.
// This enforces the shape: a goal becomes a list of sub-tasks.
export function splitGoal(goal) {
  assertValidGoal(goal);
  return [{ id: randomUUID(), title: goal, files: [], status: "planned" }];
}

// Rule from the spec: different files run in parallel, the same file runs
// in sequence. This function only groups; it does not run anything.
// Returns { parallel, sequential, sequentialChains }.
// Conflict groups partition ALL tasks by shared files (union-find): tasks
// sharing a file — directly or transitively — are one group. A singleton
// group is "parallel"; a multi-task group is one "sequential chain" whose
// tasks must never run together (DeepSeek review #9, verified by
// execution: the old code put a sequential task into `running` next to
// the parallel task it clashed with).
export function planChildSessions(subTasks) {
  const tasks = subTasks || [];
  const parent = tasks.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a, b) => { parent[find(a)] = find(b); };
  const fileOwner = new Map();
  tasks.forEach((task, i) => {
    for (const f of task.files || []) {
      if (fileOwner.has(f)) union(i, fileOwner.get(f));
      else fileOwner.set(f, i);
    }
  });
  const groups = new Map();
  tasks.forEach((task, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(task);
  });
  const parallel = [];
  const sequential = [];
  const sequentialChains = [];
  for (const group of groups.values()) {
    if (group.length === 1) parallel.push(group[0]);
    else {
      sequential.push(...group);
      sequentialChains.push(group);
    }
  }
  return { parallel, sequential, sequentialChains };
}

// Enforce the concurrency cap: at most `cap` sessions run at once, the
// rest wait in a queue. Running holds all parallel tasks plus the HEAD of
// each sequential chain only — never two tasks from one chain, or the
// "same file runs in sequence" rule breaks. Returns { running, queued }.
export function enqueueChildSessions(subTasks, cap = DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS) {
  if (!Number.isInteger(cap) || cap < 1) {
    throw new Error("cap must be a positive integer");
  }
  const { parallel, sequentialChains } = planChildSessions(subTasks);
  const heads = sequentialChains.map((chain) => chain[0]);
  const queued = [];
  for (const chain of sequentialChains) queued.push(...chain.slice(1));
  const running = [...parallel, ...heads].slice(0, cap);
  const overflow = [...parallel, ...heads].slice(cap);
  return { running, queued: [...overflow, ...queued] };
}

export function retryFailedOnly(sessions) {
  return (sessions || []).filter((s) => s.status === "failed");
}

export function stopBot(bot) {
  return { ...bot, status: "stopped", lastActivityAt: new Date().toISOString() };
}

// PC off / asleep: the bot stops and records it. No auto-resume.
export function markPcOff(bot) {
  return {
    ...bot,
    status: "paused-pc-off",
    lastActivityAt: new Date().toISOString(),
    autoResume: false,
  };
}

// Resume is an explicit user action only. A bot in "paused-pc-off" cannot
// resume itself, and markPcOff never sets a timer or a catch-up.
export function resumeBot(bot, { byUser = false } = {}) {
  if (!byUser) {
    throw new Error("resuming a bot requires an explicit user action");
  }
  if (bot.status !== "paused-pc-off" && bot.status !== "stopped") {
    throw new Error(`cannot resume a bot in status: ${bot.status}`);
  }
  return { ...bot, status: "active", lastActivityAt: new Date().toISOString() };
}

// After a PR merges, the bot advances to the next sub-goal. The merge link
// is recorded; without a merged PR the bot does not advance. Only an
// ACTIVE bot advances (DeepSeek review #14, verified by execution: a
// failed/stopped bot used to advance on a bare prUrl string).
export function advanceAfterMerge(bot, { prUrl, nextGoal = null }) {
  if (!bot || bot.status !== "active") {
    throw new Error(`only an active bot can advance after a merge (status: ${bot?.status})`);
  }
  if (!prUrl) throw new Error("prUrl is required to advance after a merge");
  return {
    ...bot,
    goal: nextGoal ?? bot.goal,
    lastActivityAt: new Date().toISOString(),
    lastMergedPr: prUrl,
  };
}

// Bot registry accessors (bundle 1-4): the IPC layer and the bridge call
// these, never the bot objects directly. Pure: the caller owns the list.
// Newest first (createdAt desc) so the latest bot is always on top.
export function listBots(bots = []) {
  return [...(bots || [])].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

export function getBot(bots = [], id) {
  if (!id) throw new Error("bot id is required");
  return (bots || []).find((b) => b && b.id === id) ?? null;
}

export function assertBotExists(bots = [], id) {
  const bot = getBot(bots, id);
  if (!bot) throw new Error(`no bot with id: ${id}`);
  return bot;
}

// One child session's display record: status, PR link, test result.
// Statuses are owned by core/status-vocabulary.js (batch A): six states,
// including "blocked-needs-you" — a child blocked by a Needs You decision
// can now be represented (B-8 fix; it used to throw "unknown child status").
export function childSessionRecord({ id, title, status, prUrl = null, testResult = null }) {
  if (!SESSION_STATES.includes(status)) throw new Error(`unknown child status: ${status}`);
  return { id: id ?? randomUUID(), title, status, prUrl, testResult };
}

// Single-owner compare-and-set transition (batch A): the record's current
// status is the source; a mismatch or an illegal edge is rejected, never
// silently coerced. Terminals (done|failed) have no outgoing transitions.
export function transitionChildSession(record, nextStatus) {
  if (!record || typeof record !== "object") throw new Error("a child session record is required");
  assertTransitionSession(record.status, nextStatus);
  return { ...record, status: nextStatus };
}
