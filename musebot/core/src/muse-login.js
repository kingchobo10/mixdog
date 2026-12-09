// Muse login session for MuseBot.
// Direct login, no Tailscale. The user logs in with their own Muse account
// in Mixdog (or on the phone). No credential is hard-coded here.
// A token, if the user supplies one through the official login flow, must be
// stored by the caller with mode 0600 and must never be written to logs.

import { randomUUID, createHash } from "node:crypto";

export function createDeviceId() {
  return randomUUID();
}

export function deviceFingerprint({ deviceId, deviceName, platform }) {
  if (!deviceId || !deviceName || !platform) {
    throw new Error("deviceId, deviceName and platform are required");
  }
  return createHash("sha256")
    .update([deviceId, deviceName, platform].join("|"))
    .digest("hex")
    .slice(0, 32);
}

export function createLoginSession({ accountId, deviceId, deviceName, platform }) {
  if (!accountId) throw new Error("accountId is required");
  return {
    accountId,
    deviceId,
    deviceName,
    platform,
    fingerprint: deviceFingerprint({ deviceId, deviceName, platform }),
    loggedInAt: new Date().toISOString(),
    // The session knows the account. Whether Mixdog is merged is NOT known
    // from login alone; the core must send a capability manifest (see
    // capability-manifest.js) so Muse can learn that this device is a
    // MuseBot-controlled Mixdog device.
    knowsMixdogMerged: false,
  };
}

export function markMixdogMerged(session, manifest) {
  if (!manifest || !Array.isArray(manifest.capabilities)) {
    throw new Error("a valid capability manifest is required");
  }
  return { ...session, knowsMixdogMerged: true, manifestVersion: manifest.version };
}
