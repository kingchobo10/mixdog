// Real-AI model IDs and role bindings — MuseBot real-AI (v3 §6, v6 E2).
//
// Single source of truth for the JS side. The daemon policy
// (allowlist_models / role_bindings) MUST match these IDs exactly;
// S-1d checks registry presence + binding match + daemon allowlist.
// A6 Sol (worker) / Astra (reviewer) are PC-gated: they have no live
// connector in this VM, so they never appear here. When A6 lands, this
// file gains a second provider entry — it does not silently fall back.
export const WORKER_MODEL_ID =
  "pqhaz/DeepSeek-V4.1-Flash-1017-heretic:thinking";
export const REVIEWER_MODEL_ID =
  "deepseek/deepseek-v4.1-flash-1017-abliterated:thinking";
// Default role (no override) uses the worker model (v3 §6).
export const DEFAULT_MODEL_ID = WORKER_MODEL_ID;

export const ROLE_MODEL_BINDINGS = Object.freeze({
  worker: WORKER_MODEL_ID,
  reviewer: REVIEWER_MODEL_ID,
  default: DEFAULT_MODEL_ID,
});

export const ALLOWLIST_MODELS = Object.freeze([WORKER_MODEL_ID, REVIEWER_MODEL_ID]);

export const MODEL_ROLES = Object.freeze(["worker", "reviewer"]);

export function resolveModelForRole(role) {
  if (!Object.prototype.hasOwnProperty.call(ROLE_MODEL_BINDINGS, role)) {
    const err = new Error(`unknown model role: ${role}`);
    err.code = "MODEL_UNKNOWN";
    throw err;
  }
  return ROLE_MODEL_BINDINGS[role];
}

// Any model ID outside the allowlist is fail-fast MODEL_UNKNOWN (v2 D9):
// no default-model fallback, no silent substitution. The caller must
// escalate to Needs You (P5) instead.
export function assertAllowlisted(modelId) {
  if (!ALLOWLIST_MODELS.includes(modelId)) {
    const err = new Error(`model not allowlisted: ${modelId}`);
    err.code = "MODEL_UNKNOWN";
    throw err;
  }
  return true;
}
