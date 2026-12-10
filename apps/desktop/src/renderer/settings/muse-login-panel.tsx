import { useState } from "react";
import { createLoginWindow, showLoginWindow } from "../../../../../core/muse-login.js";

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

  return (
    <section>
      <h2>뮤즈 로그인</h2>
      <p>
        기기: {deviceName} ({platform}) · 기기 ID: {deviceId.slice(0, 8)}…
      </p>
      {win.state === "idle" && <button onClick={onOpen}>뮤즈 로그인</button>}
      {win.state === "failed" && <p>로그인 실패: {win.failedReason}</p>}
      {error && <p>로그인 실패: {error}</p>}
    </section>
  );
}
