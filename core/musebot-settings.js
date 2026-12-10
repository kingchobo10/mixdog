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
// ON. Only an explicit `"enabled": false` turns MuseBot off. Upgrades
// apply the same rule: applyUpgrade() never touches the existing provider
// settings or RouteProfile files.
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
// enabled undefined (old file) => ON. Only explicit false => OFF.
export function readEnabled(settings) {
  if (settings == null) return true;
  if (settings.enabled === undefined) return true;
  return settings.enabled !== false;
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
export function applyUpgrade({ settings = null, providerConfig = null, routeProfile = null } = {}) {
  const nextSettings = { ...createDefaultSettings(), ...(settings ?? {}) };
  if (nextSettings.enabled === undefined) nextSettings.enabled = true;
  return {
    settings: nextSettings,
    providerConfig: providerConfig == null ? null : JSON.parse(JSON.stringify(providerConfig)),
    routeProfile: routeProfile == null ? null : JSON.parse(JSON.stringify(routeProfile)),
  };
}
