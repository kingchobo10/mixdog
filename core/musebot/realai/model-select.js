// P4 — model-selection wiring. MuseBot real-AI (v2 §8 P4, v2 D1/D9).
//
// Before P4, model selection was data-only: writeTaskModelSelection
// wrote a row and nothing read it back. P4 closes the loop: the
// selection record's modelId is the exact --model argument handed to
// the P1 call. F4 checks the queue log's model_id against the selection.
//
// F4 measures WIRING only (v2 D1). Reviewer independence is NOT
// claimed from F4; it is diagnosed separately by the T8 correlation
// probe (shared_blind_spot_catch_rate).
import { writeTaskModelSelection } from "../../storage.js";
import { assertAllowlisted, resolveModelForRole } from "./model-ids.js";

export function selectModelForTask({ taskId, role, providerId = "nano-gpt",
  expectedRevision = 0, selectedBy = "user" } = {}) {
  const modelId = resolveModelForRole(role); // throws MODEL_UNKNOWN on bad role
  assertAllowlisted(modelId); // fail-fast, no default fallback
  const selection = writeTaskModelSelection({
    taskId, providerId, modelId, expectedRevision, selectedBy,
  });
  return { selection, modelId, role, taskId };
}

// The model actually passed to P1 must be the selection's modelId.
// Any override path must go through selectModelForTask again — there is
// no back-door parameter that swaps the model after selection.
export function modelIdForCall(selectionResult) {
  if (!selectionResult || !selectionResult.modelId) {
    throw new Error("no model selection: refusing to call (P4 gate)");
  }
  return selectionResult.modelId;
}

// F4: the logged model_id of the call must equal the selected modelId.
export function checkF4({ selectionResult, queueEntry }) {
  const selected = selectionResult?.modelId ?? null;
  const logged = queueEntry?.model_id ?? null;
  if (!selected || !logged) {
    return { verdict: "FAIL", reason: "missing selection or log model_id", selected, logged };
  }
  return selected === logged
    ? { verdict: "PASS", selected, logged }
    : { verdict: "FAIL", reason: `selection ${selected} != logged ${logged}`, selected, logged };
}
