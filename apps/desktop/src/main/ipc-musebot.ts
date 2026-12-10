// MuseBot IPC family (patch 02-4, superseded by bundle 1-4).
//
// DEPRECATED shim: the real registration now lives in
// ./musebot/ipc.ts (registerMuseBotIpc — sender-guarded handlers,
// registered once at app start). This file keeps getOrCreateMusebotDeviceId
// (the persistent device id in ~/.musebot/settings.json) and re-exports
// the registration for old import paths. Do not add new channels here.

export { registerMuseBotIpc, isMuseBotIpcRegistered } from './musebot/ipc';
export type { MuseBotIpcOptions } from './musebot/ipc';

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * MuseBot device id (Fix D, Q5): the persistent id in
 * ~/.musebot/settings.json, created once and reused forever. The
 * renderer reads it through the `musebot:identity` channel
 * (MUSEBOT_IPC.identity) — the old session randomUUID is gone.
 * The settings file holds only {version, enabled, deviceId} — never a
 * token. Written with mode 0600.
 */
export function getOrCreateMusebotDeviceId(): string {
  const dir = join(homedir(), '.musebot');
  const file = join(dir, 'settings.json');
  let existing: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('not an object');
      }
      existing = parsed as Record<string, unknown>;
    } catch {
      // A corrupt file is not silently overwritten with a new id — that
      // would orphan the old device identity, so fail instead.
      throw new Error('~/.musebot/settings.json is unparsable; fix or remove it by hand');
    }
    if (typeof existing.deviceId === 'string' && existing.deviceId !== '') {
      return existing.deviceId;
    }
  }
  const deviceId = randomUUID();
  mkdirSync(dir, { recursive: true });
  // Keep whatever the file already had (e.g. enabled); only add the id.
  const settings = { version: '2.1.0', enabled: true, ...existing, deviceId };
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  return deviceId;
}
