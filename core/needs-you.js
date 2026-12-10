// Needs You inbox — MuseBot v2.2 (batch A).
// Four kinds, one click each. Empty means empty; do not hide it.
//
// Status vocabulary is owned by core/status-vocabulary.js: non-PR items
// end at "decided"; PR items end at "merged"|"closed" and go through
// decidePr only (B-16 fix). decide() rejects the PR kind outright, so
// the two paths can no longer produce different shapes for one inbox kind.

import { NEEDS_YOU_STATES } from "./status-vocabulary.js";

export const NEEDS_YOU_KINDS = [
  "decisions",
  "pr-review-merge",
  "permission-requests",
  "reports-fyis",
];

export const EMPTY_INBOX_MESSAGE = "지금 결정할 것이 없어요";

export function createInbox() {
  return { decisions: [], "pr-review-merge": [], "permission-requests": [], "reports-fyis": [] };
}

export function addItem(inbox, kind, item) {
  if (!NEEDS_YOU_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  if (!item || !item.id) throw new Error("item needs an id");
  if (inbox[kind].some((existing) => existing.id === item.id)) {
    throw new Error(`duplicate item id: ${item.id} (kind: ${kind})`);
  }
  return { ...inbox, [kind]: [...inbox[kind], { ...item, status: "open" }] };
}

// One click, one decision. An already-decided item cannot be decided again.
// choice must be a non-empty string or a boolean (DeepSeek review #17:
// {} / [] / 0 must not be recorded as a decision).
// PR items are rejected here (batch A): they go through decidePr only,
// whose terminal states are "merged"|"closed" — never "decided".
export function decide(inbox, kind, itemId, choice) {
  if (!NEEDS_YOU_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  if (kind === "pr-review-merge") {
    throw new Error("PR items must be decided through decidePr, not decide");
  }
  if ((typeof choice !== "string" || choice === "") && typeof choice !== "boolean") {
    throw new Error("a choice is required (non-empty string or boolean)");
  }
  const items = inbox[kind];
  const target = items.find((i) => i.id === itemId);
  if (!target) throw new Error(`no such item: ${itemId}`);
  if (target.status !== "open") {
    throw new Error(`item ${itemId} was already decided (${target.status})`);
  }
  return {
    ...inbox,
    [kind]: items.map((i) =>
      i.id === itemId ? { ...i, status: "decided", choice, decidedAt: new Date().toISOString() } : i
    ),
  };
}

// PR review·merge: merge or close. A merged PR cannot be closed.
// Status records the outcome, not just "decided" (DeepSeek review #6,
// verified by execution: the old code set status "decided" for a merge,
// so the merged-close guard was dead code).
// Single path (batch A): only from "open"; "already decided" is thrown
// only on the merged|closed terminals. Outcome is validated against the
// shared vocabulary.
export function decidePr(inbox, itemId, action) {
  if (!["merge", "close"].includes(action)) {
    throw new Error(`unknown PR action: ${action}`);
  }
  const target = inbox["pr-review-merge"].find((i) => i.id === itemId);
  if (!target) throw new Error(`no such PR item: ${itemId}`);
  if (target.status === "merged" && action === "close") {
    throw new Error("a merged PR cannot be closed");
  }
  if (target.status !== "open") throw new Error(`PR item ${itemId} was already decided`);
  const outcome = action === "merge" ? "merged" : "closed";
  if (!NEEDS_YOU_STATES.includes(outcome)) throw new Error(`unknown PR outcome: ${outcome}`);
  return {
    ...inbox,
    "pr-review-merge": inbox["pr-review-merge"].map((i) =>
      i.id === itemId
        ? { ...i, status: outcome, choice: action, decidedAt: new Date().toISOString() }
        : i
    ),
  };
}

// Permission requests: allow or deny, one click.
export function decidePermission(inbox, itemId, allow) {
  if (typeof allow !== "boolean") throw new Error("allow must be a boolean");
  return decide(inbox, "permission-requests", itemId, allow ? "allow" : "deny");
}

// Reports·FYIs: mark read.
export function markReportRead(inbox, itemId) {
  return decide(inbox, "reports-fyis", itemId, "read");
}

export function openItems(inbox, kind) {
  if (!NEEDS_YOU_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  return inbox[kind].filter((i) => i.status === "open");
}

export function isEmpty(inbox) {
  return NEEDS_YOU_KINDS.every((k) => openItems(inbox, k).length === 0);
}

export function emptyMessage(inbox) {
  return isEmpty(inbox) ? EMPTY_INBOX_MESSAGE : null;
}
