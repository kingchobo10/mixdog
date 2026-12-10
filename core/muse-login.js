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
//
// Browser-safe: this module is imported by the renderer
// (apps/desktop/src/renderer/settings/muse-login-panel.tsx), so it must
// NOT import any Node built-in module — Vite turns those
// into "__vite-browser-external" stubs and the desktop build fails
// (Release Gate #30). Random IDs come from WebCrypto
// (globalThis.crypto.randomUUID / getRandomValues) and the fingerprint
// hash is a synchronous pure-JS SHA-256 below, because WebCrypto's
// subtle.digest is async while deviceFingerprint() is a synchronous API.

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

// Synchronous SHA-256 (FIPS 180-4), pure JS. Output is identical to
// createHash("sha256").digest("hex") for the same input (the virtual-exec
// tests assert the fingerprint is 32 lowercase hex chars, i.e. a sha256
// slice). Inputs here are short device strings, so the 64-bit length
// field never overflows 32 bits.
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256Bytes(message) {
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;
  const paddedLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const data = new Uint8Array(paddedLen);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(paddedLen - 8, 0, false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (s0 + w[i - 7] + s1 + w[i - 16]) | 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const t1 =
        (h +
          (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) +
          ((e & f) ^ (~e & g)) +
          SHA256_K[i] +
          w[i]) |
        0;
      const t2 =
        ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + h) | 0;
  }
  const out = new Uint8Array(32);
  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  words.forEach((word, i) => {
    out[i * 4] = (word >>> 24) & 0xff;
    out[i * 4 + 1] = (word >>> 16) & 0xff;
    out[i * 4 + 2] = (word >>> 8) & 0xff;
    out[i * 4 + 3] = word & 0xff;
  });
  return out;
}

function sha256Hex(message) {
  return [...sha256Bytes(message)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Base64url without padding (RFC 4648 §5), pure JS — no Buffer/btoa,
// so it works in the renderer too. Used for the PKCE code challenge.
function base64UrlEncode(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += alphabet[((b1 & 0x0f) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += alphabet[b2 & 0x3f];
  }
  return out;
}

export function createDeviceId() {
  const webCrypto = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function deviceFingerprint({ deviceId, deviceName, platform }) {
  for (const [name, value] of [["deviceId", deviceId], ["deviceName", deviceName], ["platform", platform]]) {
    if (typeof value !== "string" || value.trim() === "") {
      throw new Error(`${name} is required (non-empty string)`);
    }
  }
  return sha256Hex([deviceId, deviceName, platform].join("|")).slice(0, 32);
}

// Login window state machine. Exactly one window.
// idle -> showing -> authenticating -> logged-in | failed -> idle
// (batch A, v2.2): logged-in -> idle is logoutLoginWindow only;
// resetLoginWindow stays failed -> idle only. attemptEpoch bumps on
// every beginAuthentication, so an in-flight OAuth callback from an
// older attempt is stale and discarded by validateLoginCallback.
export const LOGIN_STATES = ["idle", "showing", "authenticating", "logged-in", "failed"];

export function createLoginWindow() {
  return { state: "idle", shownAt: null, failedReason: null, attemptEpoch: 0 };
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
  return { ...window, state: "authenticating", attemptEpoch: (window.attemptEpoch ?? 0) + 1 };
}

// One OAuth login attempt: epoch + state + nonce + PKCE (S256).
// The main process opens a single BrowserWindow with the authorization
// URL built from these values; the renderer never sees a raw token.
// codeVerifier is kept by the main process only and sent with the code
// exchange; the challenge is what travels in the URL.
export function createLoginAttempt({ epoch, origin }) {
  if (!Number.isInteger(epoch) || epoch < 1) throw new Error("epoch must be a positive integer");
  if (typeof origin !== "string" || origin.trim() === "") {
    throw new Error("origin is required (non-empty string)");
  }
  const randomToken = () => {
    const bytes = new Uint8Array(32);
    const webCrypto = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
    if (webCrypto && typeof webCrypto.getRandomValues === "function") {
      webCrypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 32; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return base64UrlEncode(bytes);
  };
  const codeVerifier = randomToken();
  return {
    epoch,
    origin,
    state: randomToken(),
    nonce: randomToken(),
    codeVerifier,
    codeChallenge: base64UrlEncode(sha256Bytes(codeVerifier)),
    codeChallengeMethod: "S256",
    createdAt: new Date().toISOString(),
  };
}

// Callback validation (batch A): a callback is accepted only if it
// matches the attempt's epoch (stale callbacks from an older attempt,
// e.g. after retry/logout, are discarded), state, and origin, and it
// carries a code. Anything else throws — the window state is unchanged.
export function validateLoginCallback(attempt, { epoch, code, state, origin }) {
  if (!attempt || typeof attempt !== "object") throw new Error("a login attempt is required");
  if (epoch !== attempt.epoch) throw new Error("stale login callback (epoch mismatch)");
  if (!code) throw new Error("login callback is missing a code");
  if (state !== attempt.state) throw new Error("login callback state mismatch");
  if (origin !== attempt.origin) throw new Error("login callback origin mismatch");
  return { code };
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

// Transitions (defect fix 2026-12-10; batch A 2026-12-11): markLoggedIn
// (authenticating -> logged-in), markLoginFailed (showing|authenticating
// -> failed), resetLoginWindow (failed -> idle ONLY), logoutLoginWindow
// (logged-in -> idle ONLY). reset and logout are separate owners: a
// logged-in window must never be reset, and a failed window must never
// be logged out. Logout bumps the epoch so any in-flight OAuth callback
// from the ended session is stale; the secret/manifest/session cleanup
// itself is the main process's job (muse-login-auth.ts), which calls
// this after its cleanup commits. Cleanup is idempotent: calling logout
// on an already-idle window throws, so the caller cannot double-clean.
export function markLoginFailed(window, reason) {
  if (!window) throw new Error("login window is required");
  if (!reason) throw new Error("a failure reason is required");
  if (window.state !== "showing" && window.state !== "authenticating") {
    throw new Error(`cannot mark login failed from state: ${window.state}`);
  }
  // Failure records the reason only. No credential, token, or key material
  // is ever recorded here.
  return { ...window, state: "failed", failedReason: reason };
}

export function markLoggedIn(window) {
  if (!window) throw new Error("login window is required");
  if (window.state !== "authenticating") {
    throw new Error(`cannot mark logged in from state: ${window.state}`);
  }
  return { ...window, state: "logged-in" };
}

export function resetLoginWindow(window) {
  if (!window) throw new Error("login window is required");
  if (window.state !== "failed") {
    throw new Error(`cannot reset login window from state: ${window.state}`);
  }
  return { ...window, state: "idle", failedReason: null, shownAt: null };
}

export function logoutLoginWindow(window) {
  if (!window) throw new Error("login window is required");
  if (window.state !== "logged-in") {
    throw new Error(`cannot log out from state: ${window.state}`);
  }
  return {
    ...window,
    state: "idle",
    failedReason: null,
    shownAt: null,
    attemptEpoch: (window.attemptEpoch ?? 0) + 1,
  };
}

// Ordered commit with rollback (batch A): steps run in order
// (secret -> manifest -> session durable -> push). If any step's do()
// throws, every completed step's undo() runs in reverse order and the
// original error is rethrown — no partial commit is ever left behind.
// Each step is { name, do, undo }; undo is optional (a step with no
// undo simply has nothing to roll back). Synchronous by design: the
// secret slot, manifest write, and session save it orchestrates are
// synchronous stores; the renderer push is the caller's job after this
// returns true.
export function commitLoginSteps(steps) {
  const done = [];
  try {
    for (const step of steps || []) {
      if (!step || typeof step.do !== "function") throw new Error("each commit step needs a do() function");
      step.do();
      done.push(step);
    }
    return true;
  } catch (error) {
    for (const step of done.reverse()) {
      try {
        if (typeof step.undo === "function") step.undo();
      } catch {
        // Rollback is best-effort: the original error is what the
        // caller must see. A failed undo is logged by the caller.
      }
    }
    throw error;
  }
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
