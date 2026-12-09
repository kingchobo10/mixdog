import { useState } from "react";
import {
  createLoginWindow, showLoginWindow, beginAuthentication,
  createLoginSession, markLoginFailed, markMixdogMerged, assertLoginClean,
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

  function onAuthenticated(accountId: string) {
    try {
      const session = createLoginSession({ accountId, deviceId, deviceName, platform });
      assertLoginClean(session);
      setWin((w) => ({ ...w, state: "logged-in" }));
    } catch (e) {
      setWin((w) => markLoginFailed(w, String(e)));
    }
  }

  return (
    <section>
      <h2>뮤즈 로그인</h2>
      {win.state === "idle" && <button onClick={onOpen}>뮤즈 로그인</button>}
      {win.state === "failed" && <p>로그인 실패: {win.failedReason}</p>}
    </section>
  );
}
