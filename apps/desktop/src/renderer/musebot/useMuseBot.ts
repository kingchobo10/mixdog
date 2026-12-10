// MuseBot snapshot hook (bundle 1-4). Reads through
// window.mixdogDesktop.musebot (the preload bridge); subscribes to
// musebot:counts-changed. Absent bridge (web shell / remote surface) =
// null snapshot, never a crash.

import { useCallback, useEffect, useState } from 'react';

import type { MuseBotBridgeApi } from '../../shared/contract-ipc';
import type { MuseBotCounts } from './types';

export interface MuseBotSnapshotData {
  bots: unknown[];
  inbox: unknown;
  bridgeStatus: unknown;
  counts: MuseBotCounts | null;
}

function museBotBridge(): MuseBotBridgeApi | undefined {
  const host = (globalThis as { mixdogDesktop?: { musebot?: MuseBotBridgeApi }; mixdogDesktopHost?: { musebot?: MuseBotBridgeApi } }).mixdogDesktop
    ?? (globalThis as { mixdogDesktopHost?: { musebot?: MuseBotBridgeApi } }).mixdogDesktopHost;
  return host?.musebot;
}

export function useMuseBotSnapshot() {
  const [snapshot, setSnapshot] = useState<MuseBotSnapshotData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    const bridge = museBotBridge();
    if (!bridge) {
      setSnapshot(null);
      return;
    }
    void bridge
      .getSnapshot()
      .then((data) => {
        const snap = data as unknown as MuseBotSnapshotData;
        setSnapshot(snap);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    refresh();
    const bridge = museBotBridge();
    if (!bridge?.onCountsChanged) return undefined;
    return bridge.onCountsChanged((counts) => {
      setSnapshot((prev) =>
        prev ? { ...prev, counts: counts as MuseBotCounts } : prev,
      );
    });
  }, [refresh]);

  return { snapshot, error, refresh, bridgeAvailable: Boolean(museBotBridge()) };
}

/** One-click Needs You decision. Returns the undo token on success. */
export async function decideNeedsYouItem(
  kind: string,
  itemId: string,
  choice: string | boolean,
): Promise<{ undoToken?: string }> {
  const bridge = museBotBridge();
  if (!bridge) throw new Error('MuseBot bridge is not available in this window');
  const result = (await bridge.needsYouDecide({
    kind,
    itemId,
    choice,
    client_request_id: `${itemId}-${Date.now()}`,
  })) as { undoToken?: string };
  return result ?? {};
}

export async function undoMuseBotAction(token: string): Promise<unknown> {
  const bridge = museBotBridge();
  if (!bridge) throw new Error('MuseBot bridge is not available in this window');
  return bridge.undo({ token, client_request_id: `undo-${token}` });
}
