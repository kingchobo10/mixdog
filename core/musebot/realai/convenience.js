// Convenience scoring — approval daemon + Needs You escalation.
// Standing rule: convenience-criteria.md (user order 2026-12-11 05:51 KST).
//
// Every feature reports three numbers from THE USER's side:
//   clicks needed, decisions needed, work saved vs added.
// A feature that works but makes him do more is a FAIL of intent:
// function PASS + convenience FAIL = NOT done.
//
// HONESTY LIMIT: these scores are DESIGN-TIME scores derived from the
// code paths (how many decide() calls the flow can ever ask for).
// Real convenience can only be proven in the running app on PC
// (240fps UI_VISUAL + a human using it). The PC run stays an OPEN
// verification item; nothing here claims it.
export const CONVENIENCE_OPEN_PC_ITEM =
  "PC RUN REQUIRED: prove clicks/decisions in the running app (UI_VISUAL + human use). VM scores are design-time only.";

export function scoreApprovalDaemon() {
  return {
    feature: "approval daemon (muse-approvald)",
    clicks_needed: 0,
    decisions_needed: 0,
    work_saved: "No per-call approval: in-policy real-AI calls are auto-approved by the daemon. The user never sees a prompt per call.",
    work_added: "One-time only: policy version approval (user gate, once per policy version) + install approval. Zero at runtime.",
    convenience_verdict: "PASS (design-time)",
    notes: [
      "Out-of-policy calls BLOCK instead of prompting: the user is not asked to approve each odd call mid-task.",
      "A BLOCKED call surfaces as one Needs You item (see escalation score), not as a form or a follow-up question.",
    ],
  };
}

export function scoreNeedsYouEscalation() {
  return {
    feature: "Needs You escalation (P5 failure path)",
    clicks_needed: 1,
    decisions_needed: 1,
    work_saved: "The user does not debug the failure: the item names the case (F-1..F-5), the cause, and the one choice. No digging through logs.",
    work_added: "Exactly 1 click + 1 decision, and only when a failure actually happens. Normal path adds 0 clicks.",
    convenience_verdict: "PASS (design-time)",
    undo: "Undo token issued with every decision (kind needs-you-decide, 8-min window, single-use CAS). Second click on the same item is rejected, so the decision cannot be double-applied.",
    notes: [
      "Duplicate escalations for the same case are rejected in code (escalateToNeedsYou throws) — the inbox can never show the same failure twice.",
    ],
  };
}

export function scoreNormalDelivery() {
  return {
    feature: "Normal task delivery (I3)",
    clicks_needed: 1,
    decisions_needed: 1,
    work_saved: "One instruction decomposes, routes, calls, collects and delivers. The user decides once (approve/deliver), never babysits the pieces.",
    work_added: "1 click per normal task. No auto-approval (0 clicks would be a silent execution, not a convenience win — the user must stay in control of delivery).",
    convenience_verdict: "PASS (design-time)",
    notes: ["I3 requires exactly 1 click per normal task; 0 or 2+ is a FAIL."],
  };
}

export function scoreAll() {
  return {
    scores: [scoreApprovalDaemon(), scoreNeedsYouEscalation(), scoreNormalDelivery()],
    open_pc_item: CONVENIENCE_OPEN_PC_ITEM,
    overall_design_time: "PASS: 0 clicks for approval, 1 click per delivery decision, 1 click per failure — no new forms, no new API input slot, no new layout, install default-ON.",
  };
}
