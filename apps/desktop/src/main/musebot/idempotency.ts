// MuseBot idempotency (bundle 1-4). A mutating channel (bot-create,
// needs-you-decide, undo, model-select-this-task) replays the stored
// response when the same (channel, clientRequestId) arrives again, and
// never re-executes. TTL >= 24h.
//
// Pure in-memory table for the probe/PC-less path + the SQL the caller
// runs against SQLite (musebot_idempotency table, storage.js).

import { createHash } from 'node:crypto';

export const MUSEBOT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export function hashMuseBotRequest(args: unknown): string {
  return createHash('sha256').update(JSON.stringify(args ?? null)).digest('hex');
}

export interface MuseBotIdempotencyEntry {
  channel: string;
  clientRequestId: string;
  requestHash: string;
  responseJson: string;
  createdAt: number;
  expiresAt: number;
}

export function createMuseBotIdempotencyTable(now: () => number = Date.now) {
  const entries = new Map<string, MuseBotIdempotencyEntry>();
  const key = (channel: string, clientRequestId: string) => `${channel}\0${clientRequestId}`;
  return {
    // Returns the stored response when the same request replays; throws
    // on a hash mismatch (same id, different payload = conflict, 409).
    lookup(channel: string, clientRequestId: string, requestHash: string): string | null {
      const entry = entries.get(key(channel, clientRequestId));
      if (!entry) return null;
      if (entry.requestHash !== requestHash) {
        const err = new Error(`client_request_id ${clientRequestId} already used with a different payload`);
        (err as Error & { code?: string; status?: number }).code = 'MUSEBOT_CONFLICT';
        (err as Error & { code?: string; status?: number }).status = 409;
        throw err;
      }
      if (entry.expiresAt <= now()) {
        entries.delete(key(channel, clientRequestId));
        return null;
      }
      return entry.responseJson;
    },
    store(channel: string, clientRequestId: string, requestHash: string, responseJson: string, ttlMs: number = MUSEBOT_IDEMPOTENCY_TTL_MS): void {
      const at = now();
      entries.set(key(channel, clientRequestId), {
        channel,
        clientRequestId,
        requestHash,
        responseJson,
        createdAt: at,
        expiresAt: at + ttlMs,
      });
    },
    sweep(): number {
      let removed = 0;
      for (const [k, entry] of entries) {
        if (entry.expiresAt <= now()) {
          entries.delete(k);
          removed += 1;
        }
      }
      return removed;
    },
    size(): number {
      return entries.size;
    },
  };
}

export type MuseBotIdempotencyTable = ReturnType<typeof createMuseBotIdempotencyTable>;

export const MUSEBOT_IDEMPOTENCY_LOOKUP_SQL =
  'SELECT response_json, request_hash, expires_at FROM musebot_idempotency WHERE channel = ? AND client_request_id = ?';

export const MUSEBOT_IDEMPOTENCY_STORE_SQL =
  'INSERT INTO musebot_idempotency (channel, client_request_id, request_hash, response_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(channel, client_request_id) DO NOTHING';
