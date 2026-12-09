// Remote command flow: phone Muse -> Muse cloud -> PC identified by
// account + device fingerprint -> Mixdog on that PC.
// The phone does not talk to the PC directly. It talks to Muse, and Muse
// routes to the logged-in Mixdog device for the same account.

import { randomUUID } from "node:crypto";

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
    // Idempotency: the same command id must not run twice.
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
  const allowed = ["queued", "running", "done", "failed", "blocked-needs-you"];
  if (!allowed.includes(status)) throw new Error(`unknown status: ${status}`);
  return { ...command, status };
}
