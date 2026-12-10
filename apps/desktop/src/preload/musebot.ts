// MuseBot preload bridge (bundle 1-4).
//
// Exposed as `mixdogDesktopHost.musebot` (merged into preload/index.ts —
// the app exposes one host object; there is no second exposeInMainWorld
// call). Every method returns the error envelope's data or throws an
// Error carrying the envelope's code, via the shared invokeIpc.
//
// Channels: MUSEBOT_IPC in shared/contract-ipc.ts. The renderer never
// touches ipcRenderer directly.

import { MUSEBOT_IPC } from '../shared/contract-ipc';
import type { MuseBotBridgeApi, MuseBotIpcResult } from '../shared/contract-ipc';

export interface MuseBotPreloadDeps {
  invokeIpc: <T>(channel: string, ...args: unknown[]) => Promise<T>;
  subscribeIpc: <Args extends unknown[]>(channel: string, listener: (...args: Args) => void) => () => void;
}

export interface MuseBotSnapshot {
  bots: unknown[];
  inbox: unknown;
  bridgeStatus: unknown;
  counts: unknown;
}

function unwrap<T>(result: MuseBotIpcResult<T>): T {
  if (result && typeof result === 'object' && 'ok' in result) {
    if (result.ok) return result.data;
    const error = new Error(result.error.message) as Error & { code?: string; details?: unknown };
    error.code = result.error.code;
    if (result.error.details !== undefined) error.details = result.error.details;
    throw error;
  }
  return result as unknown as T;
}

export function createMuseBotBridge({ invokeIpc, subscribeIpc }: MuseBotPreloadDeps): MuseBotBridgeApi {
  const invoke = <T>(channel: string, body?: Record<string, unknown>): Promise<T> =>
    invokeIpc<MuseBotIpcResult<T>>(channel, body ?? {}).then(unwrap);
  return Object.freeze({
    getSnapshot: (): Promise<MuseBotSnapshot> => invoke<MuseBotSnapshot>(MUSEBOT_IPC.getSnapshot),
    botList: (): Promise<unknown[]> => invoke<unknown[]>(MUSEBOT_IPC.botList),
    botCreate: (body: { goal: string; template?: string | null; client_request_id?: string }): Promise<{ bot: unknown; undoToken: string }> =>
      invoke(MUSEBOT_IPC.botCreate, body),
    needsYouDecide: (body: { kind: string; itemId: string; choice: string | boolean; client_request_id?: string }): Promise<unknown> =>
      invoke(MUSEBOT_IPC.needsYouDecide, body),
    undo: (body: { token: string; client_request_id?: string }): Promise<unknown> =>
      invoke(MUSEBOT_IPC.undo, body),
    modelSelectThisTask: (body: { taskId: string; providerId: string; modelId: string; expectedRevision?: number; client_request_id?: string }): Promise<unknown> =>
      invoke(MUSEBOT_IPC.modelSelectThisTask, body),
    readCounts: (): Promise<unknown> => invoke(MUSEBOT_IPC.readCounts),
    uiOpen: (body: { view: string }): Promise<unknown> => invoke(MUSEBOT_IPC.uiOpen, body),
    uiFocus: (body: { view: string }): Promise<unknown> => invoke(MUSEBOT_IPC.uiFocus, body),
    bridgeStatus: (): Promise<unknown> => invoke(MUSEBOT_IPC.bridgeStatus),
    identity: (): Promise<{ deviceId: string }> => invoke(MUSEBOT_IPC.identity),
    /** Subscribes to counts-changed; returns the unsubscribe. */
    onCountsChanged: (listener: (counts: unknown) => void): (() => void) =>
      subscribeIpc<unknown[]>(MUSEBOT_IPC.countsChanged, (counts) => listener(counts)),
    /** Subscribes to ui.open requests from main/bridge; returns the unsubscribe. */
    onUiOpen: (listener: (payload: { view: string }) => void): (() => void) =>
      subscribeIpc<{ view: string }[]>(MUSEBOT_IPC.uiOpen, (payload) => listener(payload)),
    /** Subscribes to ui.focus requests from main/bridge; returns the unsubscribe. */
    onUiFocus: (listener: (payload: { view: string }) => void): (() => void) =>
      subscribeIpc<{ view: string }[]>(MUSEBOT_IPC.uiFocus, (payload) => listener(payload)),
  });
}

export type MuseBotBridge = MuseBotBridgeApi;
