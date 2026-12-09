# 패치 01 — 뮤즈 직접 로그인창 1개 + 인증 훅 (수정 지점 (a))

- 기준 커밋: `4f516f0e` (v1.5.4)
- 적용 시점: PC에서 주인님이 직접 적용·빌드. 적용 전 원본 파일과 이 문서의
  앵커(함수·심볼명)를 대조해라. 아래 "변경 전"은 원본 코드의 verbatim 복사가
  아니라 앵커 설명이다 — 원본 코드를 그대로 복사하지 않는다. 실제 unified diff는
  적용 시점에 `4f516f0e` 기준으로 생성해라.
- 기본값: ON. 설치하면 로그인창이 바로 동작한다. OFF 기본값 코드 없음.

## 01-1. 새 파일: 로그인 패널 (신규 작성, 기존 파일 수정 없음)

- 대상(신규): `apps/desktop/src/renderer/settings/muse-login-panel.tsx`
- 내용: 뮤즈 직접 로그인창 1개. 기존 `auth-panel.tsx` / `oauth-login-flow.tsx`를
  수정하지 않는다 — Muse 로그인은 Mixdog OAuth 스택과 무관하므로 별도 패널이다.
- 새 JS 코어 연결: `core/muse-login.js` — `createLoginWindow()` /
  `showLoginWindow()` / `beginAuthentication()` / `createLoginSession()` /
  `markLoginFailed()` / `markMixdogMerged()` / `assertLoginClean()`.

```tsx
// muse-login-panel.tsx (신규 파일 전체 골격 — TSX, 기존 설정 패널 패턴 따름)
import { useState } from "react";
import {
  createLoginWindow, showLoginWindow, beginAuthentication,
  createLoginSession, markLoginFailed, markMixdogMerged, assertLoginClean,
} from "../../../../core/muse-login.js"; // 경로는 적용 시점에 맞춘다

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

  // onSubmit: 공식 로그인 플로우가 계정을 반환하면 세션 생성.
  // 토큰 값은 이 컴포넌트가 절대 들고 있지 않는다 — 저장만 기존 비밀
  // 채널(01-2)이 mode 0600으로 한다. 실패 시 이유만 표시한다.
  function onAuthenticated(accountId: string) {
    try {
      const session = createLoginSession({ accountId, deviceId, deviceName, platform });
      assertLoginClean(session);
      setWin((w) => ({ ...w, state: "logged-in" }));
      // manifest 수신 후 markMixdogMerged(session, manifest) 호출.
    } catch (e) {
      setWin((w) => markLoginFailed(w, String(e)));
    }
  }

  return (
    <section>
      <h2>뮤즈 로그인</h2>
      {win.state === "idle" && <button onClick={onOpen}>뮤즈 로그인</button>}
      {win.state === "failed" && <p>로그인 실패: {win.failedReason}</p>}
      {/* showing/authenticating 상태는 공식 로그인 폼을 렌더링한다. */}
    </section>
  );
}
```

- 변경 이유: Tailscale·SSH·`mixdogd exec` 우회 없이, 사용자가 직접 자신의 Muse
  계정으로 로그인하는 유일한 창. 로그인만으로는 Mixdog 병합을 알 수 없으므로
  capability manifest 수신 후 `markMixdogMerged`로 확정한다.

## 01-2. 인증 훅: 기존 비밀 채널 경유 (기존 파일에 추가만)

- 대상: `apps/desktop/src/main/secret-requests.ts` (앵커: 비밀 요청 채널 패밀리)
- 변경 전(앵커 설명): 비밀 요청 채널은 승인 게이트와 연결된 기존 채널들만
  처리한다. MuseBot 비밀 요청 종류는 없다.
- 변경 후(추가할 코드 — 채널 1개 추가, 기존 채널 수정 없음):

```ts
// secret-requests.ts — 기존 채널 등록부 끝에 추가만 한다.
// MuseBot 로그인 토큰 저장 요청: 기존 비밀 저장 경로를 재사용한다.
// 저장 권한 0600. 토큰 값은 로그에 절대 남기지 않는다.
registerSecretChannel("musebot-login-token", {
  store: (token) => secretFile.store("musebot-login-token", token, { mode: 0o600 }),
  // 읽기는 ApiKeyStore / 로그인 훅만 호출한다. 렌더러 직접 읽기 금지.
});
```

- 변경 이유: 비밀 저장을 새로 만들지 않고 기존 `secret-file.ts` /
  `session-secrets.ts` 경로를 재사용한다. 키체인 우회가 아니다.

## 01-2b. 락 걸린 로그인 — raw abort 금지 (Fix A)

- 로그인 시도 시 F1 잠금이 잡혀 있으면 raw abort(그냥 죽기)가 아니라
  화면에 `"다른 Mixdog가 실행 중입니다"` 설명 문구를 표시하고 로그에 남긴다
  (`core/muse-login.js` `handleLockedLogin()` / `LOCKED_LOGIN_MESSAGE`).
  두 개 Mixdog 인스턴스가 한 PC에서 동시에 뜨면 첫 실행 UX에서 이 문구가 보인다.
- `deviceId`는 MuseBot 설정 파일(`~/.musebot/settings.json`)에 저장해 재사용한다
  (Fix D, `core/musebot-settings.js` `getOrCreateDeviceId()`). Mixdog 저장소가 아니다.

## 01-3. 설정 라우터 등록 (값 추가만)

- 대상: `apps/desktop/src/renderer/app-root/use-app-settings-router.ts`
  (앵커: `openSettings(section)`, `SettingsSection` 타입)
- 변경 전(앵커 설명): `SettingsSection`에 MuseBot 섹션 값이 없다.
- 변경 후: `SettingsSection`에 `"musebot"` 값 1개 추가 + `SettingsView`에
  `MuseLoginPanel` 패널 1개 추가. 기존 섹션 값·라우팅은 수정하지 않는다.
- 변경 이유: 로그인창 진입점이 설정 1곳에서만 열린다.

## 검증 (PC 설치 테스트)

- L1 로그인창 표시, L2 직접 로그인 왕복 1회, L3 실패 표시·키 미기록,
  L4 Tailscale 없이 동작. 가상실행에서는 `core/test/virtual-exec.mjs` L1–L4가
  같은 로직을 검증한다.
