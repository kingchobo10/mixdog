// Remote command flow — MuseBot v2.1.
// Phone Muse -> Muse cloud -> PC identified by account + device fingerprint
// -> Mixdog on that PC. The phone never talks to the PC directly.
// Idempotency: the same command id must not run twice.

import { randomUUID } from "node:crypto";
import { COMMAND_STATES, assertTransitionCommand } from "./status-vocabulary.js";

export function createCommand({ accountId, deviceId, text, origin = "phone-muse" }) {
  if (!accountId || !deviceId || !text) {
    throw new Error("accountId, deviceId and text are required");
  }
  return {
    id: randomUUID(),
    accountId,
    deviceId,
    origin,
    text,
    createdAt: new Date().toISOString(),
    status: "queued",
  };
}

export function routeCommand(command, devices) {
  const device = (devices || []).find(
    (d) => d.accountId === command.accountId && d.deviceId === command.deviceId
  );
  if (!device) {
    return { routed: false, reason: "no logged-in Mixdog device matches this account and device" };
  }
  if (!device.online) {
    return { routed: false, reason: "device is offline (PC off or asleep)" };
  }
  return { routed: true, device };
}

export function markCommand(command, status) {
  if (!COMMAND_STATES.includes(status)) throw new Error(`unknown status: ${status}`);
  return { ...command, status };
}

// Single-owner compare-and-set transition (batch A): validates the
// command's current status as the source. Terminals (done|failed) have
// no outgoing transitions. Use this instead of markCommand when the
// caller is advancing a live command; markCommand stays as the
// membership-validated setter for record construction.
export function transitionCommand(command, nextStatus) {
  if (!command || typeof command !== "object") throw new Error("a command is required");
  assertTransitionCommand(command.status, nextStatus);
  return { ...command, status: nextStatus };
}

// Idempotency registry: a command id already seen is a duplicate and must
// not run again. The registry is in-memory per process; persistence of
// executed ids is the SQLite store's job (storage.js seenCommandRecord).
export function createSeenRegistry() {
  return new Set();
}

// Pure check only — no side effect (DeepSeek review #13).
export function isDuplicate(registry, commandId) {
  if (!registry || !(registry instanceof Set)) {
    throw new Error("a seen-registry Set is required");
  }
  return registry.has(commandId);
}

// Registration only — call after the duplicate check passes.
export function markSeen(registry, commandId) {
  if (!registry || !(registry instanceof Set)) {
    throw new Error("a seen-registry Set is required");
  }
  registry.add(commandId);
  return true;
}

// Check + register in one step (the old checkDuplicate behaviour, renamed
// so the side effect is visible in the name).
export function checkAndMarkDuplicate(registry, commandId) {
  if (isDuplicate(registry, commandId)) return true;
  markSeen(registry, commandId);
  return false;
}

// Device record contract (DeepSeek review #22): routing matches on
// accountId + deviceId, so a registered device MUST carry both, plus an
// online flag. A device missing accountId can never match and fails
// closed (no route), never open.
export function assertDeviceRecord(device) {
  if (!device || typeof device !== "object") throw new Error("device is required");
  if (typeof device.accountId !== "string" || device.accountId === "") {
    throw new Error("device.accountId is required");
  }
  if (typeof device.deviceId !== "string" || device.deviceId === "") {
    throw new Error("device.deviceId is required");
  }
  if (typeof device.online !== "boolean") {
    throw new Error("device.online must be a boolean");
  }
  return true;
}
