# 패치 02 — 메뉴 7개 추가만 (수정 지점 (b))

- 기준 커밋: `4f516f0e` (v1.5.4)
- 적용 시점: PC에서 주인님이 직접 적용·빌드. 적용 전 원본 파일과 이 문서의
  앵커(함수·심볼명)를 대조해라. 아래 "변경 전"은 원본 코드의 verbatim 복사가
  아니라 앵커 설명이다. 실제 unified diff는 적용 시점에 `4f516f0e` 기준으로 생성해라.
- 원칙: **추가만.** 기존 메뉴 삭제·이동·이름 변경 금지. 네이티브 메뉴
  (`apps/desktop/src/main/menu.ts`)는 부착점이 아니므로 건드리지 않는다.
- 기본값: ON. 설치하면 7개 메뉴가 바로 표시되고 동작한다. OFF 기본값 코드 없음.

## 메뉴 7개

| # | 메뉴 id | 화면 | 디스패치 |
|---|---|---|---|
| 1 | `musebot` | Bot 목록, 새 Bot 만들기, Bot 상태 | (i)/(ii) 경유, 기존 IPC |
| 2 | `needs-you` | Decisions / PR review·merge / Permission requests / Reports·FYIs, 4개 탭 | `core/needs-you.js` |
| 3 | `templates` | 템플릿 6개 목록·상세 | `core/templates.js` |
| 4 | `schedule-trigger` | 스케줄 목록, 새 스케줄 만들기 (시간 기반만) | `core/scheduler.js` |
| 5 | `work-queue-log` | 자식 세션 상태·로그 | `core/orchestrator.js` |
| 6 | `model-select-this-task` | 이번 작업에 쓸 모델 1개 선택 (역할 고정 없음) | F3 `core/route-priority.js` |
| 7 | `api-input-provider-settings-link` | 기존 제공자 설정 연결 링크 1개 (신규 입력칸 없음) | `openProviderSettings()` 재사용 |

## 02-1. 사이드바 MuseBot 섹션 (기존 파일에 추가만)

- 대상: `apps/desktop/src/renderer/session-sidebar.tsx` (앵커: `SessionSidebar`)
- 변경 전(앵커 설명): 세션 목록 옆 에이전트/봇 섹션에 MuseBot 행이 없다.
- 변경 후(추가할 코드 — 섹션 1개 추가, 기존 행 수정 없음):

```tsx
// session-sidebar.tsx — SessionSidebar 렌더링부에 MuseBot 섹션 추가.
// 기존 세션/에이전트 행은 그대로 둔다.
<section aria-label="MuseBot">
  <h3>뮤즈봇</h3>
  <ul>
    <li><button onClick={() => openMuseBotView("musebot")}>뮤즈봇</button></li>
    <li><button onClick={() => openMuseBotView("needs-you")}>Needs You</button></li>
    <li><button onClick={() => openMuseBotView("templates")}>템플릿</button></li>
    <li><button onClick={() => openMuseBotView("schedule-trigger")}>스케줄·트리거</button></li>
    <li><button onClick={() => openMuseBotView("work-queue-log")}>작업 큐·로그</button></li>
    <li><button onClick={() => openMuseBotView("model-select-this-task")}>이번 작업 모델 선택</button></li>
    <li><button onClick={() => openProviderSettings()}>API 입력 (제공자 설정)</button></li>
  </ul>
</section>
```

- 변경 이유: 메뉴 진입점은 사이드바 섹션 1곳. 7번째 항목은 입력칸이 아니라
  기존 제공자 설정으로 가는 링크다 (`open-provider-settings-event.ts`의
  `openProviderSettings()` 재사용 — `openSettings('providers')` 디스패치만 한다).

## 02-2. 사이드바 에이전트 참조 (manifest seam (a) 연결)

- 대상: `apps/desktop/src/renderer/session-sidebar-agents.ts`
  (앵커: `useSidebarAgents()`, `agents` 참조, `useBotOrder()`)
- 변경 전(앵커 설명): `agents` 참조는 코어 상태 스냅샷 경유로만 오며, MuseBot
  봇 등록이 없다.
- 변경 후: 코어에 MuseBot 봇이 등록되면(패치 03 seam (a) 참조) `agents` 참조에
  MuseBot 봇 행이 포함된다. UI만으로 봇을 만들지 않는다 — 코어 등록이 선행돼야 한다.
- 변경 이유: 사이드바 룸 노출은 코어의 `agents` 참조가 결정한다. UI 단독 추가는
  v1의 실패(연결 0개)를 반복한다.

## 02-3. 설정 라우터 + 설정 뷰 (값·패널 추가만)

- 대상: `apps/desktop/src/renderer/app-root/use-app-settings-router.ts`
  (앵커: `openSettings(section)`, `SettingsSection`) 및
  `apps/desktop/src/renderer/settings/SettingsView.tsx` (앵커: `SettingsView`)
- 변경 후: `SettingsSection`에 `"musebot"` 값 1개 추가. `SettingsView`에
  MuseBot 설정 패널 1개 추가. **단일 토글 위치는 여기 1곳이다.**
  기본값 `enabled: true` (ON). 설정 파일이 없으면 ON으로 동작한다.
- 변경 이유: ON/OFF 전환은 설정 1곳에서만. 기본값은 ON이다.

## 02-4. IPC 채널 패밀리 (신규 파일, 기존 ipc.ts는 등록 1줄만)

- 대상(신규): `apps/desktop/src/main/ipc-musebot.ts`
- 대상(기존): `apps/desktop/src/main/ipc.ts` (앵커: `registerDesktopIpc()`)
- 변경 후: 새 IPC 채널은 `ipc-musebot.ts` 패밀리 파일에 두고,
  `registerDesktopIpc()`에 `registerMuseBotIpc()` 호출 1줄만 추가한다.
  모든 핸들은 sender-guarded handle(`createSenderGuardedHandle`) 경유 —
  가드 우회 금지.
- 새 채널: `musebot:bot-list`, `musebot:bot-create`, `musebot:needs-you-list`,
  `musebot:needs-you-decide`, `musebot:schedule-list`, `musebot:schedule-create`,
  `musebot:template-list`, `musebot:model-select-this-task`,
  `musebot:queue-log`. 새 IPC는 manifest 전송용이 아니다 (manifest는 해석
  시점에 기존 경로로 보내며, 새 IPC 없음 — 패치 03 참조).
- 변경 이유: 메뉴 디스패치는 (i) custom-* 제공자 경유 모델 I/O와
  (ii) `mixdogd exec` 라우팅 일회성 실행으로만 나가며, 그 외는 기존 IPC다.
- 병합 지점 (Fix B): 데스크톱은 메뉴 선택을 병합하지 않는다.
  `musebot:model-select-this-task` 채널은 메뉴 선택을 명시적
  `--provider`/`--model` 오버라이드 인자로 exec 호출에 전달할 뿐이다
  (`core/route-priority.js` `buildDesktopOverride()`). 병합은 exec 라우트
  해석 시점(`exec/run.rs` + `exec/route.rs` `validate_explicit_route()`)에서만
  일어난다 (패치 05 참조). 메뉴 선택이 없는 호출은 profile 그대로 동작한다.

## 검증 (PC 설치 테스트)

- M1 7개 표시·기존 메뉴 유지, M2 각 메뉴 화면 표시, M3 설치 즉시 표시.
  가상실행에서는 `core/test/virtual-exec.mjs` M1–M3이 같은 로직을 검증한다.
  OFF 상태 테스트는 하지 않는다 (정정 2026-12-10).
