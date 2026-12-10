// MuseBot main-process modules (bundle 1-4).

export { registerMuseBotIpc, isMuseBotIpcRegistered, resetMuseBotIpcRegistrationForTests } from './ipc';
export type { MuseBotIpcOptions, MuseBotIpcMain } from './ipc';
export { createMuseBotSenderGuard } from './sender-guard';
export type { MuseBotSenderGuardOptions, MuseBotInvokeEventLike, MuseBotWindowLike } from './sender-guard';
export { musebotOk, musebotErr, musebotErrFrom, MUSEBOT_ERROR_CODES } from './errors';
export type { MuseBotErrorCode } from './errors';
export { createMuseBotIdempotencyTable, hashMuseBotRequest, MUSEBOT_IDEMPOTENCY_TTL_MS } from './idempotency';
export type { MuseBotIdempotencyTable, MuseBotIdempotencyEntry } from './idempotency';
export { createMuseBotStore, getMuseBotStore } from './store';
export type { MuseBotStore, MuseBotStoreSnapshot } from './store';
