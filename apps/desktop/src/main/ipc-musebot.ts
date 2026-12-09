// MuseBot IPC family (patch 02-4). New file only.
// Channels: musebot:bot-list, musebot:bot-create, musebot:needs-you-list,
// musebot:needs-you-decide, musebot:schedule-list, musebot:schedule-create,
// musebot:template-list, musebot:model-select-this-task, musebot:queue-log.
// All handlers are sender-guarded. Manifest is NOT sent via new IPC.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function registerMuseBotIpc() {
  return [
    'musebot:bot-list',
    'musebot:bot-create',
    'musebot:needs-you-list',
    'musebot:needs-you-decide',
    'musebot:schedule-list',
    'musebot:schedule-create',
    'musebot:template-list',
    'musebot:model-select-this-task',
    'musebot:queue-log',
  ];
}

/**
 * MuseBot device id (Fix D, Q5): the persistent id in
 * ~/.musebot/settings.json, created once and reused forever. This is
 * the MAIN-process side: the renderer has no API that serves this id,
 * so the renderer settings panel uses a session id until a bridge call
 * for this function is added in the desktop bridge/contract (recorded
 * in MERGE-STATUS.md, not invented here). The settings file holds only
 * {version, enabled, deviceId} — never a token. Written with mode
 * 0600.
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
