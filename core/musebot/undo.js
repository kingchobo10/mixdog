// Undo tokens — MuseBot v2.1 bundle 1-4.
//
// One undo token per reversible action. Single-use compare-and-set:
// consuming a token succeeds only when it has not been used and has not
// expired; a second consume is rejected, never silently re-applied.
// After a merge, undo is disabled (the merged state cannot be rewound);
// the caller enforces that by not issuing a token for merged targets.
//
// Wording (round 7): "되돌리기" = reversible only; "중지 후 재큐" and
// "다시 열기" are compensation actions, not undo. This module only
// implements the reversible kind.
//
// Pure functions only — the caller executes the SQL against SQLite.

import { randomUUID } from "node:crypto";

export const UNDO_KINDS = Object.freeze([
  "bot-create",
  "needs-you-decide",
  "model-select",
  "template-apply",
  "schedule-toggle",
]);

export const UNDO_DEFAULT_TTL_MS = 8 * 60 * 1000; // 8s hold is for approval; undo window is 8 min

export function createUndoToken({ kind, targetId, preState, postState, version = 1, ttlMs = UNDO_DEFAULT_TTL_MS, now = Date.now() } = {}) {
  if (!UNDO_KINDS.includes(kind)) throw new Error(`unknown undo kind: ${kind}`);
  if (!targetId || typeof targetId !== "string") throw new Error("targetId is required");
  if (!Number.isInteger(version) || version < 1) throw new Error("version must be a positive integer");
  if (!Number.isInteger(ttlMs) || ttlMs < 1) throw new Error("ttlMs must be a positive integer");
  return {
    token: randomUUID(),
    kind,
    targetId,
    preStateJson: JSON.stringify(preState ?? null),
    postStateJson: JSON.stringify(postState ?? null),
    version,
    expiresAt: new Date(now + ttlMs).toISOString(),
    usedAt: null,
  };
}

export function isUndoTokenUsable(token, now = Date.now()) {
  if (!token || typeof token !== "object") return false;
  if (token.usedAt) return false;
  return new Date(token.expiresAt).getTime() > now;
}

// Single-use CAS consume: returns the pre-state (parsed) the caller must
// restore. Throws when the token is already used or expired — the caller
// must surface that, never pretend the undo happened.
export function consumeUndoToken(token, now = Date.now()) {
  if (!token || typeof token !== "object") throw new Error("an undo token is required");
  if (token.usedAt) {
    const err = new Error(`undo token already used at ${token.usedAt}`);
    err.code = "MUSEBOT_UNDO_ALREADY_USED";
    throw err;
  }
  if (new Date(token.expiresAt).getTime() <= now) {
    const err = new Error(`undo token expired at ${token.expiresAt}`);
    err.code = "MUSEBOT_UNDO_EXPIRED";
    throw err;
  }
  return {
    ...token,
    usedAt: new Date(now).toISOString(),
    preState: JSON.parse(token.preStateJson),
    postState: JSON.parse(token.postStateJson),
  };
}

// SQL the caller runs (single-use CAS in the database: the UPDATE only
// applies when used_at IS NULL, so two concurrent consumes cannot both win).
export const UNDO_CONSUME_SQL = `UPDATE musebot_undo_tokens SET used_at = ? WHERE token = ? AND used_at IS NULL`;
export const UNDO_INSERT_SQL = `INSERT INTO musebot_undo_tokens (token, kind, target_id, pre_state_json, post_state_json, version, expires_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`;

// Expiry worker (pure): splits a token list into kept and expired. The
// caller deletes the expired rows; tokens are never resurrected.
export function sweepExpiredUndoTokens(tokens, now = Date.now()) {
  const kept = [];
  const expired = [];
  for (const t of tokens || []) {
    if (t && !t.usedAt && new Date(t.expiresAt).getTime() <= now) expired.push(t);
    else kept.push(t);
  }
  return { kept, expired };
}
