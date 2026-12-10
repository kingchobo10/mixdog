// MuseBot IPC registration (bundle 1-4). Registered ONCE at app start;
// a second call is a no-op (Electron throws on a duplicate ipcMain.handle).
// Per-window deps come from BrowserWindow.fromWebContents(event.sender)
// plus the allowed-window registry — never from a captured window.
//
// Channels (MUSEBOT_IPC in shared/contract-ipc.ts):
//   musebot:get-snapshot, musebot:needs-you-decide, musebot:undo,
//   musebot:bot-create, musebot:bot-list, musebot:model-select-this-task,
//   musebot:read-counts, musebot:ui-open, musebot:ui-focus,
//   musebot:bridge-status, musebot:identity
// Event: musebot:counts-changed (main -> renderer, on snapshot change).
//
// Every handler returns the error envelope, never a bare throw.
// Mutating channels are idempotent on (channel, client_request_id);
// a replay returns the stored response, a hash mismatch is a 409.

import type { BrowserWindow, IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';

import { MUSEBOT_IPC } from '../../shared/contract-ipc';
import { createMuseBotSenderGuard, type MuseBotWindowLike } from './sender-guard';
import { musebotOk, musebotErr, musebotErrFrom } from './errors';
import { createMuseBotIdempotencyTable, hashMuseBotRequest } from './idempotency';
import { getMuseBotStore, type MuseBotStore } from './store';
import { getOrCreateMusebotDeviceId } from '../ipc-musebot';

export interface MuseBotIpcMain {
  handle: IpcMain['handle'];
  removeHandler: IpcMain['removeHandler'];
}

export interface MuseBotIpcOptions {
  ipcMain: MuseBotIpcMain;
  store?: MuseBotStore;
  /** Exact sender-frame URLs allowed (file://: exact path only). A
   *  function is evaluated per call against the resolved window. */
  allowedFrameUrls?: readonly string[] | ((window: BrowserWindow) => readonly string[]);
  /** Windows the guard accepts; defaults to BrowserWindow.getAllWindows. */
  getWindows?: () => BrowserWindow[];
  /** Validates a (providerId, modelId) pair; must return false, not throw, for unknown pairs. */
  isKnownModel?: (providerId: string, modelId: string) => boolean;
  /** Emits a renderer event (ui.open / ui.focus / counts-changed). */
  sendToRenderer?: (window: BrowserWindow, channel: string, payload: unknown) => void;
  fromWebContents?: (sender: WebContents) => BrowserWindow | null;
}

const MUTATING_CHANNELS = new Set<string>([
  MUSEBOT_IPC.needsYouDecide,
  MUSEBOT_IPC.undo,
  MUSEBOT_IPC.botCreate,
  MUSEBOT_IPC.modelSelectThisTask,
]);

let registered = false;

export function isMuseBotIpcRegistered(): boolean {
  return registered;
}

/** Test hook: resets the once-guard (tests only — never call in prod). */
export function resetMuseBotIpcRegistrationForTests(): void {
  registered = false;
}

export function registerMuseBotIpc({
  ipcMain,
  store = getMuseBotStore(),
  allowedFrameUrls = [],
  getWindows,
  isKnownModel = () => true,
  sendToRenderer = (window, channel, payload) => {
    window.webContents.send(channel, payload);
  },
  fromWebContents,
}: MuseBotIpcOptions): () => void {
  if (registered) return () => undefined;
  registered = true;

  const idempotency = createMuseBotIdempotencyTable();
  const resolveWindow =
    fromWebContents ??
    ((sender: WebContents): BrowserWindow | null => {
      // Electron's real lookup; replaced by a fake in probes.
      const electron = require('electron') as typeof import('electron');
      return electron.BrowserWindow.fromWebContents(sender);
    });
  const guard = createMuseBotSenderGuard({
    fromWebContents: (sender) => resolveWindow(sender as unknown as WebContents) as unknown as MuseBotWindowLike | null,
    allowedFrameUrls: (window) =>
      typeof allowedFrameUrls === 'function'
        ? allowedFrameUrls(window as unknown as BrowserWindow)
        : allowedFrameUrls,
  });

  const windows = getWindows ?? (() => {
    const electron = require('electron') as typeof import('electron');
    return electron.BrowserWindow.getAllWindows();
  });
  const primaryWindow = (): BrowserWindow | null => windows()[0] ?? null;

  const emitCountsChanged = (): void => {
    const win = primaryWindow();
    if (!win || win.isDestroyed()) return;
    sendToRenderer(win, MUSEBOT_IPC.countsChanged, store.readCounts());
  };

  type Handler = (event: IpcMainInvokeEvent, args: Record<string, unknown>) => unknown;
  const wrap = (channel: string, handler: Handler) => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, args: unknown) => {
      try {
        guard(event as never);
      } catch (error) {
        return musebotErr('MUSEBOT_SENDER_REJECTED', (error as Error).message);
      }
      const body = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
      const clientRequestId = typeof body.client_request_id === 'string' ? body.client_request_id : null;
      try {
        if (MUTATING_CHANNELS.has(channel) && clientRequestId) {
          const hash = hashMuseBotRequest(body);
          const replayed = idempotency.lookup(channel, clientRequestId, hash);
          if (replayed !== null) return JSON.parse(replayed) as unknown;
          const result = handler(event, body);
          const envelope = musebotOk(result);
          idempotency.store(channel, clientRequestId, hash, JSON.stringify(envelope));
          if (channel === MUSEBOT_IPC.needsYouDecide || channel === MUSEBOT_IPC.botCreate || channel === MUSEBOT_IPC.undo) {
            emitCountsChanged();
          }
          return envelope;
        }
        return musebotOk(handler(event, body));
      } catch (error) {
        return musebotErrFrom(error);
      }
    });
  };

  wrap(MUSEBOT_IPC.getSnapshot, () => store.snapshot());
  wrap(MUSEBOT_IPC.botList, () => store.getBots());
  wrap(MUSEBOT_IPC.readCounts, () => store.readCounts());
  wrap(MUSEBOT_IPC.bridgeStatus, () => store.getBridgeStatus());
  wrap(MUSEBOT_IPC.identity, () => ({ deviceId: getOrCreateMusebotDeviceId() }));
  wrap(MUSEBOT_IPC.botCreate, (_event, body) => {
    const goal = body.goal;
    if (typeof goal !== 'string' || goal.trim() === '') {
      throw Object.assign(new Error('goal is required'), { code: 'MUSEBOT_INVALID_REQUEST' });
    }
    const template = typeof body.template === 'string' ? body.template : null;
    return store.createBot({ goal, template });
  });
  wrap(MUSEBOT_IPC.needsYouDecide, (_event, body) => {
    const kind = body.kind;
    const itemId = body.itemId;
    const choice = body.choice;
    if (typeof kind !== 'string' || typeof itemId !== 'string') {
      throw Object.assign(new Error('kind and itemId are required'), { code: 'MUSEBOT_INVALID_REQUEST' });
    }
    if ((typeof choice !== 'string' || choice === '') && typeof choice !== 'boolean') {
      throw Object.assign(new Error('a choice is required (non-empty string or boolean)'), { code: 'MUSEBOT_INVALID_REQUEST' });
    }
    return store.decideNeedsYou({ kind, itemId, choice });
  });
  wrap(MUSEBOT_IPC.undo, (_event, body) => {
    if (typeof body.token !== 'string' || body.token === '') {
      throw Object.assign(new Error('undo token is required'), { code: 'MUSEBOT_INVALID_REQUEST' });
    }
    return store.undo({ token: body.token });
  });
  wrap(MUSEBOT_IPC.modelSelectThisTask, (_event, body) => {
    const taskId = body.taskId;
    const providerId = body.providerId;
    const modelId = body.modelId;
    if (typeof taskId !== 'string' || typeof providerId !== 'string' || typeof modelId !== 'string') {
      throw Object.assign(new Error('taskId, providerId and modelId are required'), { code: 'MUSEBOT_INVALID_REQUEST' });
    }
    // Invalid model: 422, no write. The native refresh runs after the
    // commit; a refresh failure leaves the selection as `deferred`.
    if (!isKnownModel(providerId, modelId)) {
      const err = new Error(`unknown model: ${providerId}/${modelId}`);
      (err as Error & { code?: string; status?: number }).code = 'MUSEBOT_INVALID_MODEL';
      (err as Error & { code?: string; status?: number }).status = 422;
      throw err;
    }
    const expectedRevision = typeof body.expectedRevision === 'number' ? body.expectedRevision : 0;
    return store.selectModelForTask({ taskId, providerId, modelId, expectedRevision });
  });
  wrap(MUSEBOT_IPC.uiOpen, (event, body) => {
    const view = typeof body.view === 'string' ? body.view : 'musebot';
    const win = (resolveWindow(event.sender as unknown as WebContents) as unknown as BrowserWindow | null) ?? primaryWindow();
    if (!win || win.isDestroyed()) {
      return { queued: true, view };
    }
    sendToRenderer(win, MUSEBOT_IPC.uiOpen, { view });
    return { queued: false, view };
  });
  wrap(MUSEBOT_IPC.uiFocus, (event, body) => {
    const view = typeof body.view === 'string' ? body.view : 'musebot';
    const win = (resolveWindow(event.sender as unknown as WebContents) as unknown as BrowserWindow | null) ?? primaryWindow();
    if (!win || win.isDestroyed()) {
      return { queued: true, view };
    }
    sendToRenderer(win, MUSEBOT_IPC.uiFocus, { view });
    return { queued: false, view };
  });

  return () => {
    for (const channel of Object.values(MUSEBOT_IPC)) {
      if (channel === MUSEBOT_IPC.countsChanged) continue;
      ipcMain.removeHandler(channel);
    }
    registered = false;
  };
}
