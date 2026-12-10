// P5 — Needs You escalation. MuseBot real-AI (v2 §8 P5, v2 §8, v3 §5 C6).
//
// Failure / timeout / garbage / empty / partial results escalate to
// Needs You: exactly ONE item per failure case (I3-F), and the user
// decides it with exactly ONE click; an undo token is issued with the
// decision (core/musebot/undo.js, kind needs-you-decide, 8-minute
// window, single-use CAS). Normal tasks never auto-escalate: they get
// their one delivery decision (I3) and nothing else.
//
// Convenience contract (convenience-criteria.md): Needs You = exactly
// 1 click, with undo. This module is where that is enforced in code:
// decide() throws on an already-decided item, so a second click for
// the same decision is impossible; the undo token is the only way back.
import { addItem, createInbox, decide } from "../../needs-you.js";
import { consumeUndoToken, createUndoToken, isUndoTokenUsable } from "../../musebot/undo.js";

export const FAILURE_ESCALATION_TRIGGERS = Object.freeze([
  { caseId: "F-1", trigger: "MODEL_UNKNOWN", when: "bogus model id, no fallback",
    route: "route -> MODEL_UNKNOWN -> needs-you (<=3 transitions)", modelCalls: 0 },
  { caseId: "F-2", trigger: "TIMEOUT", when: "spawn timeout 1ms, child killed before completion",
    route: "retry 1 -> needs-you", modelCalls: 0 },
  { caseId: "F-3", trigger: "MALFORMED_USAGE", when: "usage payload fails schema validation",
    route: "validation fail -> needs-you", modelCalls: 1 },
  { caseId: "F-4", trigger: "TRANSPORT_KILL", when: "child killed after first byte",
    route: "transport-real kill -> needs-you", modelCalls: 1 },
  { caseId: "F-5", trigger: "DELIVERY_WRITE_FAIL", when: "output path unwritable (EISDIR)",
    route: "delivery fail -> needs-you", modelCalls: 1 },
]);

export function escalationItemId(taskId, caseId) {
  return `escalate-${taskId}-${caseId}`;
}

// Exactly one inbox item per failure case. A duplicate escalation for
// the same case is an error, never a second item for the user to clear.
export function escalateToNeedsYou(inbox, { taskId, caseId, reason, detail = null } = {}) {
  const trigger = FAILURE_ESCALATION_TRIGGERS.find((t) => t.caseId === caseId);
  if (!trigger) throw new Error(`unknown failure case: ${caseId}`);
  const id = escalationItemId(taskId, caseId);
  const existing = (inbox.decisions ?? []).some((i) => i.id === id);
  if (existing) throw new Error(`duplicate escalation for ${id}`);
  const item = {
    id, taskId, caseId, kind: "failure-escalation",
    title: `${taskId} ${caseId} ${trigger.trigger}: ${reason}`,
    detail, trigger: trigger.trigger,
  };
  return { inbox: addItem(inbox, "decisions", item), item };
}

// One click: decide() flips open -> decided and records the choice.
// Returns the new inbox plus the undo token for that decision.
export function decideEscalation(inbox, itemId, choice) {
  const target = (inbox.decisions ?? []).find((i) => i.id === itemId);
  if (!target) throw new Error(`no such escalation item: ${itemId}`);
  const next = decide(inbox, "decisions", itemId, choice);
  const undoToken = createUndoToken({
    kind: "needs-you-decide", targetId: itemId,
    preState: { status: "open" },
    postState: { status: "decided", choice },
  });
  return { inbox: next, undoToken };
}

// Undo: single-use CAS consume; returns the pre-state to restore.
// A second consume throws (MUSEBOT_UNDO_ALREADY_USED) — undo cannot
// be applied twice, and it cannot resurrect an expired token.
export function undoEscalationDecision(token, now = Date.now()) {
  if (!isUndoTokenUsable(token, now)) {
    throw new Error("undo token is not usable (used or expired)");
  }
  return consumeUndoToken(token, now);
}

export function createEscalationInbox() {
  return createInbox();
}

// I3-F check: exactly one open-or-decided escalation per failure case.
export function checkI3F(inbox, expectedCases) {
  const items = inbox.decisions ?? [];
  const counts = {};
  for (const c of expectedCases) counts[c] = items.filter((i) => i.caseId === c).length;
  const bad = Object.entries(counts).filter(([, n]) => n !== 1);
  return bad.length === 0
    ? { verdict: "PASS", counts }
    : { verdict: "FAIL", reason: `escalation counts != 1: ${JSON.stringify(counts)}`, counts };
}
