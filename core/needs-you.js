// Needs You inbox — MuseBot v2.2 (batch A) + unified vocabulary (Track C).
// Four kinds, one click each. Empty means empty; do not hide it.
//
// Status vocabulary is owned by core/status-vocabulary.js: every item
// ends at "resolved" (decision in "resolution"), "cancelled" (request
// withdrawn) or "expired" (TTL expiry, core/decompose.js) — the SQL v20
// vocabulary, in the inbox too (cross-track decision (b)). PR items go
// through decidePr only, whose outcomes are resolutions "merge"/"close"
// under status "resolved" — never separate "merged"/"closed" states
// (B-16 fix, kept: the two paths still cannot produce different shapes
// for one inbox kind). "choice" is kept as a compatibility alias holding
// the same value as "resolution".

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
// whose outcomes are resolutions "merge"/"close" under status "resolved".
// The decision is recorded in "resolution" (the SQL v20 field);
// "choice" keeps the same value as a compatibility alias.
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
      i.id === itemId ? { ...i, status: "resolved", choice, resolution: choice, decidedAt: new Date().toISOString() } : i
    ),
  };
}

// PR review·merge: merge or close. A merged PR cannot be closed.
// Status records the outcome, not just "decided" (DeepSeek review #6,
// verified by execution: the old code set status "decided" for a merge,
// so the merged-close guard was dead code).
// Single path (batch A): only from "open"; "already decided" is thrown
// only on the resolved terminal. Outcome is validated against the
// shared vocabulary: status "resolved" + resolution "merge"|"close",
// and the merged-close guard is a resolution check.
export function decidePr(inbox, itemId, action) {
  if (!["merge", "close"].includes(action)) {
    throw new Error(`unknown PR action: ${action}`);
  }
  const target = inbox["pr-review-merge"].find((i) => i.id === itemId);
  if (!target) throw new Error(`no such PR item: ${itemId}`);
  if (target.resolution === "merge" && action === "close") {
    throw new Error("a merged PR cannot be closed");
  }
  if (target.status !== "open") throw new Error(`PR item ${itemId} was already decided`);
  const outcome = action === "merge" ? "merge" : "close";
  // Outcome is derived from the validated action above, so it is always
  // "merge" | "close"; the status written is "resolved" (shared vocabulary).
  return {
    ...inbox,
    "pr-review-merge": inbox["pr-review-merge"].map((i) =>
      i.id === itemId
        ? { ...i, status: "resolved", choice: action, resolution: outcome, decidedAt: new Date().toISOString() }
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
