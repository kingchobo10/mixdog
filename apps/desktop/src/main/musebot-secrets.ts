// MuseBot login token, stored through the existing secret surface (Q5).
//
// There is NO registerSecretChannel / secretFile.store in this codebase:
// secret-requests.ts is only createSecretRequests, an in-memory slot
// system (provide/take/has, one-shot, expiring). This module wraps that
// existing surface — it does not invent a parallel secret path, and it
// does not write a token to disk. A token handed to a slot is taken once
// and dropped at its deadline by createSecretRequests itself.
//
// The request id must match SECRET_REQUEST_ID (/^secret_[A-Za-z0-9-]{8,80}$/,
// shared/secret-slots.ts): 'secret_musebot-login-token' does.
// MAX_SECRET_LENGTH is 4,096 (UTF-16 units); longer values are refused
// by provide() and return false here.
//
// Persistent 0600 storage: no 0600/chmod secret-store API exists in
// main (verified in secret-requests.ts). If one is needed later, it
// belongs in this module, reusing the same request id — not in a new
// channel.

import { createSecretRequests } from './secret-requests';

/** The MuseBot login token's secret request id. */
export const MUSEBOT_LOGIN_TOKEN_REQUEST_ID = 'secret_musebot-login-token';

/** The secret-requests instance type, so callers pass the real one. */
export type MusebotSecretRequests = ReturnType<typeof createSecretRequests>;

/** Store a Muse login token in the existing slot. False = refused (bad id/value). */
export function storeMusebotLoginToken(requests: MusebotSecretRequests, token: string): boolean {
  if (typeof token !== 'string' || token === '') return false;
  return requests.provide(MUSEBOT_LOGIN_TOKEN_REQUEST_ID, token);
}

/** Whether a Muse login token is currently held in the slot. */
export function hasMusebotLoginToken(requests: MusebotSecretRequests): boolean {
  return requests.has(MUSEBOT_LOGIN_TOKEN_REQUEST_ID);
}

/** One-shot take: the value is gone from the slot once taken. */
export function takeMusebotLoginToken(requests: MusebotSecretRequests): string {
  return requests.take(MUSEBOT_LOGIN_TOKEN_REQUEST_ID);
}

/** Drop the token slot unused. */
export function discardMusebotLoginToken(requests: MusebotSecretRequests): void {
  requests.discard(MUSEBOT_LOGIN_TOKEN_REQUEST_ID);
}
