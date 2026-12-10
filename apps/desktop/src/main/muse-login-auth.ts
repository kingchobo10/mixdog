// Muse direct-login auth controller — main process (batch A).
//
// One OAuth BrowserWindow per login attempt, guarded by epoch. The
// attempt math (state/nonce/PKCE, callback validation, commit order)
// lives in core/muse-login.js and is probe-tested there; this module
// owns only the main-process shell: the single window, the timeout /
// close handling, and the ordered commit / idempotent logout cleanup.
//
// No Tailscale, no cloud relay, no parallel secret path: the token goes
// through the existing secret slot (musebot-secrets.ts) and is never
// written to disk by this module. deviceId is an install identifier in
// ~/.musebot/settings.json (getOrCreateMusebotDeviceId) — logout keeps
// it; only the login session / manifest state is cleared (agreed
// 2026-12-11).
//
// All stores are injected: the controller orchestrates order and
// rollback, it does not invent store APIs. The real wiring (BrowserWindow
// factory, secret slot, manifest writer, session store, renderer push)
// is done by the caller in the IPC batch.

import {
  createLoginAttempt,
  validateLoginCallback,
  commitLoginSteps,
} from '../../../../core/muse-login.js';

type LoginAttempt = ReturnType<typeof createLoginAttempt>;

/** The smallest window surface the controller needs. */
export interface MuseAuthWindow {
  close(): void;
  isDestroyed(): boolean;
}

export interface MuseLoginStores {
  /** Store the token in the existing secret slot. Must return false (not throw) when refused. */
  storeToken(token: string): boolean;
  /** Drop the token slot unused. */
  discardToken(): void;
  /** Record the logged-in Muse capability in the manifest. */
  recordLoginCapability(input: { deviceId: string; fingerprint: string }): void;
  /** Remove the logged-in Muse capability from the manifest. */
  removeLoginCapability(): void;
  /** Persist the login session durably. */
  saveSession(session: { accountId: string; deviceId: string; fingerprint: string }): void;
  /** Clear the persisted login session. */
  clearSession(): void;
  /** Push the new login state to the renderer. */
  pushState(state: string): void;
}

export interface MuseLoginAuthDeps {
  stores: MuseLoginStores;
  /** Open the single OAuth window for this URL. The controller closes it. */
  openWindow(url: string): MuseAuthWindow;
  /** Login attempt timeout in ms. Default 10 minutes. */
  timeoutMs?: number;
}

export interface MuseLoginAttemptHandle {
  epoch: number;
  authorizationUrl: string;
  codeChallenge: string;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export function createMuseLoginAuthController(deps: MuseLoginAuthDeps) {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let epoch = 0;
  let active: { attempt: LoginAttempt; window: MuseAuthWindow; timer: ReturnType<typeof setTimeout> } | null = null;

  function invalidateActive(): void {
    if (!active) return;
    clearTimeout(active.timer);
    try {
      if (!active.window.isDestroyed()) active.window.close();
    } catch {
      // Window already gone; the epoch bump below is what invalidates
      // any in-flight callback, not the close itself.
    }
    active = null;
  }

  function beginLogin(input: { origin: string; deviceId: string; authorizationBaseUrl: string }): MuseLoginAttemptHandle {
    // Single window: a new attempt bumps the epoch and invalidates the
    // old window + its callbacks (stale callbacks are discarded by
    // validateLoginCallback on epoch mismatch).
    epoch += 1;
    invalidateActive();
    const attempt = createLoginAttempt({ epoch, origin: input.origin });
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'musebot',
      redirect_uri: `${input.origin}/muse-login/callback`,
      scope: 'muse:login',
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: attempt.codeChallenge,
      code_challenge_method: attempt.codeChallengeMethod,
    });
    const authorizationUrl = `${input.authorizationBaseUrl}?${params.toString()}`;
    const win = deps.openWindow(authorizationUrl);
    const timer = setTimeout(() => {
      // Timeout closes the window and invalidates the attempt; the
      // renderer shows the failed state with a retry button.
      invalidateActive();
    }, timeoutMs);
    active = { attempt, window: win, timer };
    return { epoch: attempt.epoch, authorizationUrl, codeChallenge: attempt.codeChallenge };
  }

  function handleCallback(input: { epoch: number; code: string; state: string; origin: string }): { accepted: boolean; code?: string; reason?: string } {
    if (!active) return { accepted: false, reason: 'no active login attempt' };
    try {
      const { code } = validateLoginCallback(active.attempt, input);
      return { accepted: true, code };
    } catch (error) {
      // Stale / mismatched callbacks are discarded, never applied.
      return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  function completeLogin(input: { epoch: number; token: string; accountId: string; deviceId: string; fingerprint: string }): boolean {
    if (!active || active.attempt.epoch !== input.epoch) return false;
    const { stores } = deps;
    const committed = commitLoginSteps([
      {
        name: 'secret',
        do: () => {
          if (!stores.storeToken(input.token)) throw new Error('secret slot refused the token');
        },
        undo: () => stores.discardToken(),
      },
      {
        name: 'manifest',
        do: () => stores.recordLoginCapability({ deviceId: input.deviceId, fingerprint: input.fingerprint }),
        undo: () => stores.removeLoginCapability(),
      },
      {
        name: 'session',
        do: () =>
          stores.saveSession({ accountId: input.accountId, deviceId: input.deviceId, fingerprint: input.fingerprint }),
        undo: () => stores.clearSession(),
      },
      { name: 'push', do: () => stores.pushState('logged-in') },
    ]);
    if (committed) {
      invalidateActive();
    }
    return committed;
  }

  function cancelLogin(inputEpoch: number): boolean {
    if (!active || active.attempt.epoch !== inputEpoch) return false;
    invalidateActive();
    epoch += 1;
    return true;
  }

  // Idempotent logout cleanup (batch A): epoch bump first so any
  // in-flight callback is stale, then secret discard, manifest removal,
  // session clear, durable save, push. Each step is best-effort and the
  // function never throws — a half-cleaned logout must not strand the
  // user in a logged-in UI. deviceId is NOT touched (install identifier).
  function logout(): void {
    epoch += 1;
    invalidateActive();
    const { stores } = deps;
    const steps: Array<() => void> = [
      () => stores.discardToken(),
      () => stores.removeLoginCapability(),
      () => stores.clearSession(),
      () => stores.pushState('idle'),
    ];
    for (const step of steps) {
      try {
        step();
      } catch {
        // Best-effort: continue with the remaining cleanup steps.
      }
    }
  }

  function currentEpoch(): number {
    return epoch;
  }

  return { beginLogin, handleCallback, completeLogin, cancelLogin, logout, currentEpoch };
}
