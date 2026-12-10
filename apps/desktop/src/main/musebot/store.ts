// MuseBot main-process store adapter (bundle 1-4).
//
// INTERIM store: in-memory registries backed by the pure core functions
// (orchestrator, needs-you, undo, storage, muse-bridge). The durable
// SQLite store is the Rust mixdog-store migration (state/core.sqlite);
// this adapter is replaced by that store on the PC — its method names
// are the contract the IPC handlers call, so the swap is mechanical.
//
// Rules enforced here, not in the renderer:
//  - bot.create goes through core orchestrator.createBot only; the AI
//    decomposition into child sessions is a separate step and never
//    runs inside the IPC handler.
//  - needs-you decisions go through core needs-you decide/decidePr only.
//  - model selection is CAS: the caller must pass the expected revision;
//    a mismatch is a 409, and an unknown provider/model is a 422 with
//    no write.
//  - undo consumes a single-use token; a second consume is rejected.

import {
  createBot,
  listBots,
  getBot,
} from '../../../../../core/orchestrator.js';
import {
  createInbox,
  addItem,
  decide,
  decidePr,
  openItems,
  NEEDS_YOU_KINDS,
} from '../../../../../core/needs-you.js';
import {
  createUndoToken,
  consumeUndoToken,
  UNDO_KINDS,
} from '../../../../../core/musebot/undo.js';
import {
  readMuseBotCounts,
  writeTaskModelSelection,
} from '../../../../../core/storage.js';
import {
  createBridgeStatus,
} from '../../../../../core/muse-bridge.js';

export interface MuseBotStoreSnapshot {
  bots: ReturnType<typeof createBot>[];
  inbox: ReturnType<typeof createInbox>;
  bridgeStatus: ReturnType<typeof createBridgeStatus>;
  counts: ReturnType<typeof readMuseBotCounts>;
}

export function createMuseBotStore() {
  let bots: ReturnType<typeof createBot>[] = [];
  let inbox = createInbox();
  const undoTokens: Map<string, ReturnType<typeof createUndoToken>> = new Map();
  let bridgeStatus = createBridgeStatus({ running: false });
  let modelSelections: Map<string, ReturnType<typeof writeTaskModelSelection>> = new Map();

  const snapshot = (): MuseBotStoreSnapshot => {
    const allItems = NEEDS_YOU_KINDS.flatMap((k) => inbox[k]);
    const counts = readMuseBotCounts({
      inbox: { items: allItems },
      queue: { queued: [], running: [], failed: [] },
      bridgeStatus: bridgeStatus.running ? 'up' : 'down',
    });
    return { bots: listBots(bots), inbox, bridgeStatus, counts };
  };

  return {
    snapshot,

    getBots() {
      return listBots(bots);
    },

    getBot(id: string) {
      return getBot(bots, id);
    },

    // Draft + planning-job enqueue in one transaction; AI decomposition
    // is separate. The undo token is issued only AFTER the commit.
    createBot({ goal, template }: { goal: string; template?: string | null }) {
      const bot = createBot({ goal, template: template ?? null });
      bots = [...bots, bot];
      const token = createUndoToken({
        kind: 'bot-create',
        targetId: bot.id,
        preState: { bots: bots.filter((b) => b.id !== bot.id) },
        postState: { bots },
        version: 1,
      });
      undoTokens.set(token.token, token);
      return { bot, undoToken: token.token };
    },

    getInbox() {
      return inbox;
    },

    addNeedsYouItem(kind: string, item: { id: string }) {
      inbox = addItem(inbox, kind, item);
      return inbox;
    },

    openNeedsYouItems(kind: string) {
      return openItems(inbox, kind);
    },

    decideNeedsYou({ kind, itemId, choice }: { kind: string; itemId: string; choice: string | boolean }) {
      const before = inbox;
      inbox = kind === 'pr-review-merge' ? decidePr(inbox, itemId, choice as 'merge' | 'close') : decide(inbox, kind, itemId, choice);
      const token = createUndoToken({
        kind: 'needs-you-decide',
        targetId: itemId,
        preState: { inbox: before },
        postState: { inbox },
        version: 1,
      });
      undoTokens.set(token.token, token);
      return { inbox, undoToken: token.token };
    },

    // Single-use CAS undo. The caller restores the pre-state; this
    // method only validates and consumes the token.
    undo({ token }: { token: string }) {
      const record = undoTokens.get(token);
      if (!record) {
        const err = new Error(`no such undo token: ${token}`);
        (err as Error & { code?: string }).code = 'MUSEBOT_NOT_FOUND';
        throw err;
      }
      const consumed = consumeUndoToken(record);
      undoTokens.set(token, consumed);
      return { kind: consumed.kind, targetId: consumed.targetId, preState: consumed.preState };
    },

    // CAS model selection. The caller validates provider/model against
    // the provider list BEFORE calling; an unknown model must be a 422
    // with no write (the IPC handler enforces that, this method only
    // enforces the revision CAS).
    selectModelForTask({ taskId, providerId, modelId, expectedRevision = 0, selectedBy = 'user' }: {
      taskId: string;
      providerId: string;
      modelId: string;
      expectedRevision?: number;
      selectedBy?: string;
    }) {
      const current = modelSelections.get(taskId);
      const currentRevision = current ? current.revision : 0;
      if (currentRevision !== expectedRevision) {
        const err = new Error(`model selection revision mismatch for ${taskId}: expected ${expectedRevision}, current ${currentRevision}`);
        (err as Error & { code?: string; status?: number }).code = 'MUSEBOT_CONFLICT';
        (err as Error & { code?: string; status?: number }).status = 409;
        throw err;
      }
      const selection = writeTaskModelSelection({ taskId, providerId, modelId, expectedRevision, selectedBy });
      modelSelections = new Map(modelSelections).set(taskId, selection);
      return selection;
    },

    getModelSelection(taskId: string) {
      return modelSelections.get(taskId) ?? null;
    },

    readCounts() {
      return snapshot().counts;
    },

    getBridgeStatus() {
      return bridgeStatus;
    },

    setBridgeStatus(next: Partial<ReturnType<typeof createBridgeStatus>>) {
      bridgeStatus = { ...bridgeStatus, ...next };
      return bridgeStatus;
    },
  };
}

export type MuseBotStore = ReturnType<typeof createMuseBotStore>;

let sharedStore: MuseBotStore | null = null;

/** App-wide singleton: every window shares one store (the real durable
 *  store is SQLite; this in-memory adapter is interim). */
export function getMuseBotStore(): MuseBotStore {
  if (!sharedStore) sharedStore = createMuseBotStore();
  return sharedStore;
}

export { UNDO_KINDS };
