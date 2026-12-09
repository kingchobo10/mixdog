// Muse direct login — MuseBot v2.1, modification point (a).
//
// One Muse login window + one auth hook. No Tailscale, no SSH, no
// `mixdogd exec` bypass. The Muse login is independent of Mixdog's OAuth
// stack (mixdog-ai/src/oauth/ + src/accounts/): to Mixdog, MuseBot is
// visible only as an API key / custom-* provider, never as an OAuth account.
//
// Token rules: a token supplied through the official login flow is stored
// by the caller through the existing secret channel
// (apps/desktop/src/main/session-secrets.ts / secret-requests.ts) with
// mode 0600. It is NEVER written to logs, manifests, or any file this
// module touches. This module never sees a raw token value.

import { randomUUID, createHash } from "node:crypto";
import { validateManifest } from "./capability-manifest.js";

// Shown when a login is attempted while another Mixdog writer holds the
// F1 lock (DeepSeek 4-5차 Fix A). A raw abort is forbidden: the login
// screen shows this explanation and the event is logged.
export const LOCKED_LOGIN_MESSAGE = "다른 Mixdog가 실행 중입니다";

// Locked login: no throw, no raw abort. Returns the explanation + log
// entry for the login screen to display.
export function handleLockedLogin({ deviceId = null } = {}) {
  const entry = {
    at: new Date().toISOString(),
    event: "login-blocked-by-lock",
    deviceId,
    message: LOCKED_LOGIN_MESSAGE,
  };
  return { blocked: true, message: LOCKED_LOGIN_MESSAGE, log: entry };
}

export function createDeviceId() {
  return randomUUID();
}

export function deviceFingerprint({ deviceId, deviceName, platform }) {
  for (const [name, value] of [["deviceId", deviceId], ["deviceName", deviceName], ["platform", platform]]) {
    if (typeof value !== "string" || value.trim() === "") {
      throw new Error(`${name} is required (non-empty string)`);
    }
  }
  return createHash("sha256")
    .update([deviceId, deviceName, platform].join("|"))
    .digest("hex")
    .slice(0, 32);
}

// Login window state machine. Exactly one window.
// idle -> showing -> authenticating -> logged-in | failed -> idle
export const LOGIN_STATES = ["idle", "showing", "authenticating", "logged-in", "failed"];

export function createLoginWindow() {
  return { state: "idle", shownAt: null, failedReason: null };
}

export function showLoginWindow(window) {
  if (!window || window.state !== "idle") {
    throw new Error("login window can only be shown from idle");
  }
  return { ...window, state: "showing", shownAt: new Date().toISOString(), failedReason: null };
}

export function beginAuthentication(window) {
  if (!window || window.state !== "showing") {
    throw new Error("authentication can only begin from a shown login window");
  }
  return { ...window, state: "authenticating" };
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
    // Login alone does not prove Mixdog is merged. The core must send a
    // capability manifest (capability-manifest.js) so Muse learns that
    // this device is a MuseBot-controlled Mixdog device.
    knowsMixdogMerged: false,
    // No Tailscale anywhere in v2.1. This field exists so a reviewer can
    // grep for it: any truthy value is a defect.
    tailscaleUsed: false,
  };
}

export function markLoginFailed(window, reason) {
  if (!window) throw new Error("login window is required");
  if (!reason) throw new Error("a failure reason is required");
  // Failure records the reason only. No credential, token, or key material
  // is ever recorded here.
  return { ...window, state: "failed", failedReason: reason };
}

export function markMixdogMerged(session, manifest) {
  if (!manifest || !Array.isArray(manifest.capabilities)) {
    throw new Error("a valid capability manifest is required");
  }
  // The merge must not bypass F2 (DeepSeek review #12, verified by
  // execution): an incomplete manifest must FAIL here, not set merged.
  const check = validateManifest(manifest);
  if (!check.valid) {
    throw new Error(`cannot mark merged: invalid manifest (${check.errors.join("; ")})`);
  }
  return { ...session, knowsMixdogMerged: true, manifestSchemaVersion: manifest.schemaVersion };
}

// Guard used by tests and by the auth hook: a session that claims a
// Tailscale transport, or that carries any key material, is rejected.
// Only key NAMES are scanned (a bare "token"/"apiKey"/... key means a value
// is being carried); prose values are not scanned, so this cannot false-hit
// on a description string.
export function assertLoginClean(session) {
  if (!session || typeof session !== "object") {
    throw new Error("session is required");
  }
  if (session.tailscaleUsed) {
    throw new Error("Tailscale must not be used for Muse login (v2.1)");
  }
  const keys = Object.keys(session);
  for (const bad of ["apiKey", "api_key", "token", "secret", "password"]) {
    if (keys.includes(bad)) {
      throw new Error(`login session must not carry key material (${bad})`);
    }
  }
  return true;
}
