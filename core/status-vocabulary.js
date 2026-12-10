// Status vocabulary — MuseBot v2.2 (batch A).
//
// Single owner of every status string the MuseBot core uses. Before this
// module, statuses were inline in orchestrator.js / remote-command.js /
// needs-you.js, which is how "blocked-needs-you" ended up valid in one
// module and throwing in another (B-8), and how PR items ended up with
// two terminal vocabularies (B-16).
//
// Browser-safe: pure constants + validators only. No Node imports, no
// side effects, no plugin registry. Imported by core/*.js and by the
// desktop renderer through core/muse-login.js.
//
// Transition tables (agreed 2026-12-11, Heretic-high + A-high, no
// objections). Terminals are done|failed|merged|closed — nothing leaves
// a terminal state.
//   session: planned -> working -> reviewing -> done|failed;
//            working -> blocked-needs-you -> working;
//            reviewing -> blocked-needs-you -> reviewing;
//   command: queued -> running -> done|failed;
//            running -> blocked-needs-you -> running;
//            blocked-needs-you -> failed;
//   PR:      open -> merged|closed (decidePr single path only).
//   needs-you (non-PR): open -> decided.
// Single-owner + compare-and-set: a transition function takes the
// current record and validates its source state; a mismatch is rejected,
// never silently coerced.

export const BLOCKED_NEEDS_YOU = "blocked-needs-you";

export const SESSION_STATES = [
  "planned",
  "working",
  "reviewing",
  "blocked-needs-you",
  "done",
  "failed",
];

export const COMMAND_STATES = [
  "queued",
  "running",
  "blocked-needs-you",
  "done",
  "failed",
];

export const NEEDS_YOU_STATES = ["open", "decided", "merged", "closed"];

export const TERMINAL_STATES = ["done", "failed", "merged", "closed"];

export const SESSION_TRANSITIONS = {
  planned: ["working", "failed"],
  working: ["reviewing", "blocked-needs-you", "failed"],
  reviewing: ["done", "failed", "blocked-needs-you"],
  "blocked-needs-you": ["working", "reviewing", "failed"],
  done: [],
  failed: [],
};

export const COMMAND_TRANSITIONS = {
  queued: ["running", "failed"],
  running: ["done", "failed", "blocked-needs-you"],
  "blocked-needs-you": ["running", "failed"],
  done: [],
  failed: [],
};

export const PR_TRANSITIONS = {
  open: ["merged", "closed"],
  merged: [],
  closed: [],
};

export function isSessionState(value) {
  return SESSION_STATES.includes(value);
}

export function isCommandState(value) {
  return COMMAND_STATES.includes(value);
}

export function isNeedsYouState(value) {
  return NEEDS_YOU_STATES.includes(value);
}

export function isTerminalState(value) {
  return TERMINAL_STATES.includes(value);
}

export function canTransitionSession(from, to) {
  return isSessionState(from) && isSessionState(to) && SESSION_TRANSITIONS[from].includes(to);
}

export function canTransitionCommand(from, to) {
  return isCommandState(from) && isCommandState(to) && COMMAND_TRANSITIONS[from].includes(to);
}

export function assertTransitionSession(from, to) {
  if (!isSessionState(from)) throw new Error(`unknown child status: ${from}`);
  if (!isSessionState(to)) throw new Error(`unknown child status: ${to}`);
  if (!SESSION_TRANSITIONS[from].includes(to)) {
    throw new Error(`invalid session transition: ${from} -> ${to}`);
  }
  return true;
}

export function assertTransitionCommand(from, to) {
  if (!isCommandState(from)) throw new Error(`unknown status: ${from}`);
  if (!isCommandState(to)) throw new Error(`unknown status: ${to}`);
  if (!COMMAND_TRANSITIONS[from].includes(to)) {
    throw new Error(`invalid command transition: ${from} -> ${to}`);
  }
  return true;
}
