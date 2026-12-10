// MuseBot sender guard (bundle 1-4). Pure — no Electron import at the
// top level, so probes can import it in plain Node with fakes.
//
// A call is accepted only when ALL of these hold:
//  - the sender WebContents is not destroyed
//  - BrowserWindow.fromWebContents(sender) finds a registered window
//  - that window is not destroyed
//  - sender.id === window.webContents.id
//  - senderFrame === window.webContents.mainFrame
//  - senderFrame.url is on the exact allowlist (file:// URLs: exact path
//    only — no prefix matching, no wildcards)
//
// `fromWebContents` is injected so the guard is testable without Electron.

export interface MuseBotSenderLike {
  id: number;
  isDestroyed(): boolean;
}

export interface MuseBotFrameLike {
  url: string;
}

export interface MuseBotWindowLike {
  isDestroyed(): boolean;
  webContents: MuseBotSenderLike & { mainFrame: MuseBotFrameLike };
}

export interface MuseBotInvokeEventLike {
  sender: MuseBotSenderLike;
  senderFrame: MuseBotFrameLike | null;
}

export interface MuseBotSenderGuardOptions {
  fromWebContents: (sender: MuseBotSenderLike) => MuseBotWindowLike | null;
  /** Exact frame URLs allowed (file://: exact path only). A function is
   *  evaluated per call against the resolved window, so a window that
   *  navigates keeps its own current URL allowed. */
  allowedFrameUrls: readonly string[] | ((window: MuseBotWindowLike) => readonly string[]);
}

export function createMuseBotSenderGuard({ fromWebContents, allowedFrameUrls }: MuseBotSenderGuardOptions) {
  const allowedFor = (window: MuseBotWindowLike): Set<string> =>
    new Set(typeof allowedFrameUrls === 'function' ? allowedFrameUrls(window) : allowedFrameUrls);
  return (event: MuseBotInvokeEventLike): MuseBotWindowLike => {
    const sender = event.sender;
    if (!sender || sender.isDestroyed()) {
      throw new Error("MuseBot IPC call rejected: sender is destroyed.");
    }
    const window = fromWebContents(sender);
    if (!window) {
      throw new Error("MuseBot IPC call rejected: sender belongs to no registered window.");
    }
    if (window.isDestroyed()) {
      throw new Error("MuseBot IPC call rejected: window is destroyed.");
    }
    if (sender.id !== window.webContents.id) {
      throw new Error("MuseBot IPC call rejected: sender id does not match the window.");
    }
    const frame = event.senderFrame;
    if (!frame || frame !== window.webContents.mainFrame) {
      throw new Error("MuseBot IPC call rejected: sender frame is not the window main frame.");
    }
    if (!allowedFor(window).has(frame.url)) {
      throw new Error("MuseBot IPC call rejected: sender frame URL is not allowed.");
    }
    return window;
  };
}
