// PC-side Muse bridge — MuseBot v2.1 bundle 1-4.
//
// v1 is same-PC local-only: the bridge binds loopback (127.0.0.1, or ::1
// when IPv6 is needed). No Tailscale, no cloud route. The phone Muse
// reaches the PC only through the user's Muse account + the local bridge
// token; the bridge itself never leaves the PC.
//
// This module is pure protocol + state machine + validation. It binds no
// socket and serves no HTTP: the Electron main process owns the listener
// (loopback bind, token auth, body limit, rate limit) and calls these
// functions for every command. `bot.create` goes through core functions
// only (orchestrator.createBot); an unknown capability is 422.
//
// Poll-ack: durable state is recorded BEFORE the ack is sent. A command
// carries delivered_at / acked_at / lease_until; a crashed consumer's
// lease expires and the command is redelivered. Same commandId with a
// different payload is a 409, never a silent overwrite.

import { randomUUID, createHash, timingSafeEqual } from "node:crypto";

export const BRIDGE_PROTOCOL_VERSION = "1";

// Loopback only. Anything else is rejected at config time.
export const BRIDGE_LOOPBACK_HOSTS = Object.freeze(["127.0.0.1", "::1"]);

export const BRIDGE_COMMAND_STATES = Object.freeze([
  "received",
  "approved",
  "approval_hold",
  "running",
  "done",
  "failed",
  "cancelled",
]);

// received -> approved | cancelled
// approved -> approval_hold (destructive) | running | cancelled
// approval_hold -> running | cancelled
// running -> done | failed | cancelled
export const BRIDGE_COMMAND_TRANSITIONS = Object.freeze({
  received: ["approved", "cancelled"],
  approved: ["approval_hold", "running", "cancelled"],
  approval_hold: ["running", "cancelled"],
  running: ["done", "failed", "cancelled"],
  done: [],
  failed: [],
  cancelled: [],
});

export const BRIDGE_APPROVAL_HOLD_MS = 8000;
export const BRIDGE_DEFAULT_LEASE_MS = 30000;
export const BRIDGE_DEFAULT_BODY_LIMIT_BYTES = 1024 * 1024; // 1MB
export const BRIDGE_DEFAULT_RATE_LIMIT_PER_MINUTE = 60;
export const BRIDGE_NONCE_TTL_MS = 5 * 60 * 1000;

export const BRIDGE_CAPABILITIES = Object.freeze([
  "bot.create",
  "bot.list",
  "bot.get",
  "needs-you.decide",
  "needs-you.list",
  "task.list",
  "model.select",
  "ui.open",
  "ui.focus",
  "bridge.status",
]);

export function assertBridgeTransition(from, to) {
  const allowed = BRIDGE_COMMAND_TRANSITIONS[from];
  if (!allowed) throw new Error(`unknown bridge command state: ${from}`);
  if (!allowed.includes(to)) {
    throw new Error(`illegal bridge command transition: ${from} -> ${to}`);
  }
  return true;
}

export function transitionBridgeCommand(command, nextState) {
  if (!command || typeof command !== "object") throw new Error("a bridge command is required");
  assertBridgeTransition(command.state, nextState);
  return { ...command, state: nextState };
}

export function canonicalPayloadHash(payload) {
  return createHash("sha256").update(JSON.stringify(payload ?? null)).digest("hex");
}

export function createBridgeCommand({ commandId = randomUUID(), type, payload = {}, requiresApproval = false, now = Date.now() } = {}) {
  if (!type || typeof type !== "string") throw new Error("type is required");
  if (!BRIDGE_CAPABILITIES.includes(type)) {
    const err = new Error(`unknown bridge capability: ${type}`);
    err.code = "MUSEBOT_BRIDGE_UNKNOWN_CAPABILITY";
    err.status = 422;
    throw err;
  }
  if (typeof requiresApproval !== "boolean") throw new Error("requiresApproval must be a boolean");
  return {
    commandId,
    type,
    payload,
    payloadHash: canonicalPayloadHash(payload),
    requiresApproval,
    state: "received",
    deliveredAt: null,
    ackedAt: null,
    leaseUntil: null,
    holdUntil: null,
    resultJson: null,
    createdAt: new Date(now).toISOString(),
  };
}

// Same commandId, different payload: 409, never a silent overwrite.
export function checkBridgeCommandIdConflict(existing, payload) {
  if (!existing) return false;
  const hash = canonicalPayloadHash(payload);
  if (existing.payloadHash !== hash) {
    const err = new Error(`commandId ${existing.commandId} already exists with a different payload`);
    err.code = "MUSEBOT_BRIDGE_COMMAND_CONFLICT";
    err.status = 409;
    throw err;
  }
  return true;
}

// Approval: no-approval commands go received -> approved -> running.
// Destructive commands (requiresApproval) go approved -> approval_hold
// (8s) -> running; undo during the hold cancels.
export function approveBridgeCommand(command, { destructive = false, now = Date.now() } = {}) {
  if (!command || command.state !== "received") {
    throw new Error(`only a received command can be approved (state: ${command?.state})`);
  }
  const approved = { ...command, state: "approved" };
  if (destructive || command.requiresApproval) {
    return { ...approved, state: "approval_hold", holdUntil: new Date(now + BRIDGE_APPROVAL_HOLD_MS).toISOString() };
  }
  return approved;
}

export function cancelBridgeCommandDuringHold(command, now = Date.now()) {
  if (!command || command.state !== "approval_hold") {
    throw new Error(`only an approval_hold command can be cancelled this way (state: ${command?.state})`);
  }
  return { ...command, state: "cancelled", holdUntil: null, cancelledAt: new Date(now).toISOString() };
}

// Claim for execution: sets the visibility lease. The caller must persist
// the claimed state BEFORE acking the poller.
export function claimBridgeCommand(command, { leaseMs = BRIDGE_DEFAULT_LEASE_MS, now = Date.now() } = {}) {
  if (!command || (command.state !== "approved" && command.state !== "approval_hold")) {
    throw new Error(`only an approved command can be claimed (state: ${command?.state})`);
  }
  if (command.state === "approval_hold" && new Date(command.holdUntil).getTime() > now) {
    throw new Error("command is still in its approval hold");
  }
  return {
    ...command,
    state: "running",
    deliveredAt: new Date(now).toISOString(),
    leaseUntil: new Date(now + leaseMs).toISOString(),
  };
}

// Ack after durable state is recorded. Acking a lease-expired command is
// rejected: the command is already eligible for redelivery.
export function ackBridgeCommand(command, now = Date.now()) {
  if (!command || typeof command !== "object") throw new Error("a bridge command is required");
  if (command.ackedAt) {
    const err = new Error(`command ${command.commandId} already acked`);
    err.code = "MUSEBOT_BRIDGE_ALREADY_ACKED";
    throw err;
  }
  if (command.leaseUntil && new Date(command.leaseUntil).getTime() <= now && command.state === "running") {
    const err = new Error(`command ${command.commandId} lease expired; it will be redelivered`);
    err.code = "MUSEBOT_BRIDGE_LEASE_EXPIRED";
    throw err;
  }
  return { ...command, ackedAt: new Date(now).toISOString() };
}

// Crash / stall redelivery: lease expired and not acked means the command
// may be delivered again. Done/failed/cancelled commands never redeliver.
export function isBridgeCommandRedeliverable(command, now = Date.now()) {
  if (!command || typeof command !== "object") return false;
  if (command.ackedAt) return false;
  if (command.state === "done" || command.state === "failed" || command.state === "cancelled") return false;
  if (!command.leaseUntil) return command.state === "received" || command.state === "approved";
  return new Date(command.leaseUntil).getTime() <= now;
}

// Bridge config: loopback bind only, 1MB body limit, rate limit. A
// non-loopback host is rejected at config time, never at bind time.
export function createBridgeConfig({ host = "127.0.0.1", port = 0, bodyLimitBytes = BRIDGE_DEFAULT_BODY_LIMIT_BYTES, rateLimitPerMinute = BRIDGE_DEFAULT_RATE_LIMIT_PER_MINUTE } = {}) {
  if (!BRIDGE_LOOPBACK_HOSTS.includes(host)) {
    throw new Error(`bridge host must be loopback (${BRIDGE_LOOPBACK_HOSTS.join(" or ")}), got ${host}`);
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("port must be an integer 0-65535 (0 = ephemeral)");
  }
  if (!Number.isInteger(bodyLimitBytes) || bodyLimitBytes < 1) {
    throw new Error("bodyLimitBytes must be a positive integer");
  }
  if (!Number.isInteger(rateLimitPerMinute) || rateLimitPerMinute < 1) {
    throw new Error("rateLimitPerMinute must be a positive integer");
  }
  return { host, port, bodyLimitBytes, rateLimitPerMinute, protocolVersion: BRIDGE_PROTOCOL_VERSION };
}

// Token auth: constant-time compare of hex digests. Different lengths
// return false without leaking timing (no early throw on length).
export function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function hashBridgeToken(token) {
  if (!token || typeof token !== "string") throw new Error("a bridge token string is required");
  return createHash("sha256").update(token, "utf8").digest("hex");
}

// Tool data delivery: Muse-side tool results the PC can pull. value is
// stored as JSON; expiresAt null means no expiry.
export function createToolDataRecord({ tool, key, value, ttlMs = null, now = Date.now() } = {}) {
  if (!tool || typeof tool !== "string") throw new Error("tool is required");
  if (!key || typeof key !== "string") throw new Error("key is required");
  return {
    tool,
    key,
    valueJson: JSON.stringify(value ?? null),
    expiresAt: ttlMs ? new Date(now + ttlMs).toISOString() : null,
    createdAt: new Date(now).toISOString(),
  };
}

export function isToolDataRecordExpired(record, now = Date.now()) {
  if (!record || !record.expiresAt) return false;
  return new Date(record.expiresAt).getTime() <= now;
}

// Replay protection nonce (5 min TTL). The main process stores used
// nonces in musebot_bridge_nonces and rejects replays.
export function createBridgeNonce(now = Date.now()) {
  return { nonce: randomUUID(), createdAt: new Date(now).toISOString() };
}

export function isBridgeNonceFresh(nonceRecord, now = Date.now()) {
  if (!nonceRecord || typeof nonceRecord.nonce !== "string") return false;
  return new Date(nonceRecord.createdAt).getTime() + BRIDGE_NONCE_TTL_MS > now;
}

export function createBridgeStatus({ running = false, host = "127.0.0.1", port = null, uptimeMs = 0, lastCommandAt = null, pendingCommands = 0 } = {}) {
  return {
    running,
    host,
    port,
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
    uptimeMs,
    lastCommandAt,
    pendingCommands,
    checkedAt: new Date().toISOString(),
  };
}
