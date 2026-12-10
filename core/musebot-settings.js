// MuseBot settings file — MuseBot v2.1 (DeepSeek 4-5차 Fix A + Fix D).
//
// The `enabled` flag's SINGLE source of truth is this file, and only this
// file. The desktop UI and the daemon read the same file. No other place
// (env var, provider config, route profile) decides whether MuseBot is on.
//
//   path: ~/.musebot/settings.json   (NOT ~/.mixdog — Mixdog storage is
//   SQLite under ~/.mixdog/data; the MuseBot settings file is separate.)
//
// default-ON (Fix A): a missing file, or a file without `enabled`, means
// ON. Only an explicit OFF value turns MuseBot off: boolean false,
// numeric 0, or the string "false" (B-13). Upgrades apply the same rule:
// applyUpgrade() never touches the existing provider settings or
// RouteProfile files.
//
// deviceId (Fix D): the fork has no deviceId source, so deviceId is a
// MuseBot-side definition. On first run a UUID is generated and stored in
// THIS settings file, then reused forever (never regenerated, never stored
// in Mixdog storage). This module is pure: it takes/returns settings
// objects; the caller does the file read/write.

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { homedir } from "node:os";

export const MUSEBOT_SETTINGS_DIR_NAME = ".musebot";
export const MUSEBOT_SETTINGS_FILE_NAME = "settings.json";
export const MUSEBOT_VERSION = "2.1.0";

export function defaultMuseBotSettingsDir() {
  return join(homedir(), MUSEBOT_SETTINGS_DIR_NAME);
}

export function defaultMuseBotSettingsPath() {
  return join(defaultMuseBotSettingsDir(), MUSEBOT_SETTINGS_FILE_NAME);
}

export function createDefaultSettings() {
  return { version: MUSEBOT_VERSION, enabled: true, deviceId: null };
}

// The ONLY enabled check. settings null/undefined (no file yet) => ON.
// enabled undefined (old file) => ON. OFF is boolean false, numeric 0,
// or the string "false" (case-insensitive, trimmed) — B-13 fix: a
// settings file written by another tool with 0 / "false" used to read as
// ON, silently meaning ON when OFF was meant. Other values (incl.
// "yes", 1, "", null) stay ON: only an explicit OFF value turns it off.
export function readEnabled(settings) {
  if (settings == null) return true;
  if (settings.enabled === undefined) return true;
  if (settings.enabled === false || settings.enabled === 0) return false;
  if (typeof settings.enabled === "string" && settings.enabled.trim().toLowerCase() === "false") return false;
  return true;
}

// First run: generate a UUID deviceId and return updated settings.
// Later runs: reuse the stored deviceId. Never touches Mixdog storage.
export function getOrCreateDeviceId(settings) {
  const base = settings ?? createDefaultSettings();
  if (typeof base.deviceId === "string" && base.deviceId.trim() !== "") {
    return { deviceId: base.deviceId, settings: { ...base }, isNew: false };
  }
  const deviceId = randomUUID();
  return { deviceId, settings: { ...base, deviceId }, isNew: true };
}

// Upgrade path (Fix A): default-ON applies to upgrades too, and the
// existing provider settings and RouteProfile files are NEVER modified.
// Returns deep copies; the inputs are not mutated.
// B-19 fix: the old JSON.parse(JSON.stringify(...)) round-trip threw on
// non-JSON values (top-level undefined, functions, BigInt), crashing the
// upgrade path instead of copying. cloneJsonSafe follows JSON semantics
// (functions/undefined/symbols dropped in objects, null in arrays) but
// never throws on them; BigInt becomes its decimal string; Dates become
// ISO strings. Circular references still throw (a real error, not a
// value-shape issue).
function cloneJsonSafe(value, seen = new WeakSet()) {
  if (value === null || typeof value !== "object") {
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "function" || typeof value === "undefined" || typeof value === "symbol") return undefined;
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) throw new Error("applyUpgrade: providerConfig/routeProfile must not contain circular references");
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((v) => {
      const c = cloneJsonSafe(v, seen);
      return c === undefined ? null : c;
    });
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const c = cloneJsonSafe(v, seen);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

export function applyUpgrade({ settings = null, providerConfig = null, routeProfile = null } = {}) {
  const nextSettings = { ...createDefaultSettings(), ...(settings ?? {}) };
  if (nextSettings.enabled === undefined) nextSettings.enabled = true;
  return {
    settings: nextSettings,
    providerConfig: providerConfig == null ? null : (cloneJsonSafe(providerConfig) ?? null),
    routeProfile: routeProfile == null ? null : (cloneJsonSafe(routeProfile) ?? null),
  };
}
