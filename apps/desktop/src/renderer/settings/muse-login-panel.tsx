import { useState } from "react";
import {
  createLoginWindow,
  showLoginWindow,
  resetLoginWindow,
  logoutLoginWindow,
} from "../../../../../core/muse-login.js";

export function MuseLoginPanel({ deviceId, deviceName, platform }: {
  deviceId: string; deviceName: string; platform: string;
}) {
  const [win, setWin] = useState(() => createLoginWindow());
  const [error, setError] = useState<string | null>(null);

  function onOpen() {
    try {
      setWin((w) => showLoginWindow(w));
      setError(null);
    } catch (e) { setError(String(e)); }
  }

  // Failed -> retry, one click (batch A, B-6 fix): resetLoginWindow owns
  // failed -> idle only, so a failed login is never a dead end.
  function onRetry() {
    try {
      setWin((w) => resetLoginWindow(w));
      setError(null);
    } catch (e) { setError(String(e)); }
  }

  // Logged-in -> logout, one click (batch A): logoutLoginWindow owns
  // logged-in -> idle only and bumps the attempt epoch so any in-flight
  // OAuth callback from the ended session is stale. The secret /
  // manifest / session cleanup runs in the main process (muse-login-auth)
  // before this state change is pushed; this panel only owns the state.
  function onLogout() {
    try {
      setWin((w) => logoutLoginWindow(w));
      setError(null);
    } catch (e) { setError(String(e)); }
  }

  return (
    <section>
      <h2>뮤즈 로그인</h2>
      <p>
        기기: {deviceName} ({platform}) · 기기 ID: {deviceId.slice(0, 8)}…
      </p>
      {win.state === "idle" && <button onClick={onOpen}>뮤즈 로그인</button>}
      {(win.state === "showing" || win.state === "authenticating") && (
        <button disabled>로그인 중…</button>
      )}
      {win.state === "failed" && (
        <>
          <p>로그인 실패: {win.failedReason}</p>
          <button onClick={onRetry}>다시 시도</button>
        </>
      )}
      {win.state === "logged-in" && (
        <>
          <p>뮤즈 로그인됨</p>
          <button onClick={onLogout}>로그아웃</button>
        </>
      )}
      {error && <p>로그인 실패: {error}</p>}
    </section>
  );
}
