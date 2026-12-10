// Type declarations for ../core/muse-login.js (MuseBot v2.1, login point (a)).
// The JS core has no types of its own; this sibling .d.ts is what the
// desktop typecheck (tsconfig.web.json) resolves for the
// '../../../../../core/muse-login.js' import. Keep it in sync with the JS
// exports: adding/removing an export here without changing the JS (or vice
// versa) breaks the build or the virtual-exec tests.
import type { CapabilityManifest } from "./capability-manifest.js";

export type LoginWindowState = "idle" | "showing" | "authenticating" | "logged-in" | "failed";

export interface LoginWindow {
  state: LoginWindowState;
  shownAt: string | null;
  failedReason: string | null;
  attemptEpoch: number;
}

export interface LoginAttempt {
  epoch: number;
  origin: string;
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  createdAt: string;
}

export interface LoginCommitStep {
  name: string;
  do: () => void;
  undo?: () => void;
}

export interface LoginSession {
  accountId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  fingerprint: string;
  loggedInAt: string;
  knowsMixdogMerged: boolean;
  tailscaleUsed: boolean;
  manifestSchemaVersion?: number;
}

export const LOCKED_LOGIN_MESSAGE: string;
export const LOGIN_STATES: readonly LoginWindowState[];

export function handleLockedLogin(args?: { deviceId?: string | null }): {
  blocked: boolean;
  message: string;
  log: { at: string; event: string; deviceId: string | null; message: string };
};
export function createDeviceId(): string;
export function deviceFingerprint(args: {
  deviceId: string;
  deviceName: string;
  platform: string;
}): string;
export function createLoginWindow(): LoginWindow;
export function showLoginWindow(window: LoginWindow): LoginWindow;
export function beginAuthentication(window: LoginWindow): LoginWindow;
export function createLoginSession(args: {
  accountId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
}): LoginSession;
export function markLoginFailed(window: LoginWindow, reason: string): LoginWindow;
export function markLoggedIn(window: LoginWindow): LoginWindow;
export function resetLoginWindow(window: LoginWindow): LoginWindow;
export function logoutLoginWindow(window: LoginWindow): LoginWindow;
export function createLoginAttempt(args: { epoch: number; origin: string }): LoginAttempt;
export function validateLoginCallback(
  attempt: LoginAttempt,
  args: { epoch: number; code: string; state: string; origin: string },
): { code: string };
export function commitLoginSteps(steps: LoginCommitStep[]): boolean;
export function markMixdogMerged(session: LoginSession, manifest: CapabilityManifest): LoginSession;
export function assertLoginClean(session: unknown): boolean;
