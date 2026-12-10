// MuseBot IPC error envelope (bundle 1-4). Every handler returns
// `{ok:true,data}` or `{ok:false,error:{code,message,details?}}` — never a
// bare throw, so the renderer always gets a structured code.

import type { MuseBotIpcResult } from '../../shared/contract-ipc';

export const MUSEBOT_ERROR_CODES = {
  senderRejected: 'MUSEBOT_SENDER_REJECTED',
  unknownChannel: 'MUSEBOT_UNKNOWN_CHANNEL',
  invalidRequest: 'MUSEBOT_INVALID_REQUEST',
  notFound: 'MUSEBOT_NOT_FOUND',
  conflict: 'MUSEBOT_CONFLICT',
  invalidModel: 'MUSEBOT_INVALID_MODEL',
  undoAlreadyUsed: 'MUSEBOT_UNDO_ALREADY_USED',
  undoExpired: 'MUSEBOT_UNDO_EXPIRED',
  bridgeUnavailable: 'MUSEBOT_BRIDGE_UNAVAILABLE',
  storageUnavailable: 'MUSEBOT_STORAGE_UNAVAILABLE',
  schemaTooOld: 'MUSEBOT_SCHEMA_TOO_OLD',
  internal: 'MUSEBOT_INTERNAL',
} as const;

export type MuseBotErrorCode = (typeof MUSEBOT_ERROR_CODES)[keyof typeof MUSEBOT_ERROR_CODES];

export function musebotOk<T>(data: T): MuseBotIpcResult<T> {
  return { ok: true, data };
}

export function musebotErr(code: string, message: string, details?: unknown): MuseBotIpcResult<never> {
  return { ok: false, error: { code, message, ...(details !== undefined ? { details } : {}) } };
}

export function musebotErrFrom(error: unknown): MuseBotIpcResult<never> {
  if (error && typeof error === 'object') {
    const e = error as { code?: unknown; status?: unknown; message?: unknown };
    const code = typeof e.code === 'string' && e.code ? e.code : MUSEBOT_ERROR_CODES.internal;
    const message = typeof e.message === 'string' && e.message ? e.message : 'MuseBot request failed';
    return musebotErr(code, message);
  }
  return musebotErr(MUSEBOT_ERROR_CODES.internal, 'MuseBot request failed');
}
