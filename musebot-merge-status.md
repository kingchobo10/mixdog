# MuseBot 합치기 상태 — musebot-v2-merged (부분 합침, 솔직 기록)

- 기준: 포크 HEAD `f184fcd8` (설계 기준 `4f516f0e`와 구조가 다름 — 아래 MISSING 참조)
- 브랜치: `musebot-v2-merged`
- 날짜: 2026-12-10

## 적용 완료 (새 파일만, 원본 수정 없음)

| 커밋 | 내용 |
|---|---|
| `1f219388` | `apps/desktop/src/renderer/settings/muse-login-panel.tsx` (1,167바이트, 패치 01-1) |
| `9788527b` | `apps/desktop/src/main/ipc-musebot.ts` (671바이트, 패치 02-4 신규 파일; 핸들러 본체는 아직 없음 — 채널 목록만 반환) |
| `caa26c8a` | `core/*.js` 15개 (93,878바이트, 패치 01-09 코어) |
| `be852a64` | `core/test/virtual-exec.mjs` (72KB) |
| `97363c96` | `core/test/freedom-probe.mjs`, `muse-role-probe.mjs`, `zombie-lock-check.mjs` |

합친 새 파일: 21개. 원본 파일 수정: 0개.

## 적용 못 한 것 — 앵커 MISSING (지어내지 않음)

설계 문서가 가정한 앵커·API가 포크 HEAD에 없음. 실제 파일에서 확인함:

1. **패치 01-2** `secret-requests.ts`: `registerSecretChannel` / `secretFile.store` 없음.
   실제 파일(SHA `c191b676…`)은 `createSecretRequests` 슬롯 시스템임.
2. **패치 01-3 / 02-3** 설정 라우터: `use-app-settings-router.ts`에 `SettingsSection` 열거형 없음.
   실제 `SettingsSection`은 `settings-items.ts`의 `SETTINGS_ITEMS`에서 파생되고,
   렌더링은 `CapabilitySettings` → `CategoryPanel` 카테고리별임. `musebot` 섹션 패널을
   그리려면 `CategoryPanel`에 새 케이스가 필요하며, 패치 문서에 그 내용이 없음.
3. **패치 02-1** 사이드바: `session-sidebar.tsx`에 `openMuseBotView` 없음.
   에이전트 목록 렌더링은 `session-sidebar-render` 경유로 위임됨. 패치의
   `<section aria-label="MuseBot">` 스니펫을 붙일 인라인 JSX 앵커가 없음.
4. **패치 02-2 / 03-1** `session-sidebar-agents.ts`: `agents`는 코어 상태
   (`useSidebarReferences`, `agentContacts`) 경유. 패치의 `sendManifestToMuse`라는
   기존 경로는 없음. `core/capability-manifest.js`의 `emitManifestSnapshot`은 있으나
   보내는 쪽 함수가 원본에 없음.
5. **패치 03-2 / 03-3** Rust: `run_exec` 417행, `RouteProfile` 앵커는 있음.
   그러나 `musebot_manifest_from_effective_route` / `musebot_manifest`라는
   Rust 함수는 없음. 패치 문서는 의사코드만 있음 — 실제 Rust 구현이 필요함.
6. **패치 04 / 05 / 08** Rust: `run_command` (`exec/mod.rs` 278행),
   `validate_explicit_route` 호출 앵커는 있음. 그러나
   `musebot_acquire_write_lock` / `resolve_call_route` / `guardExecCall`이라는
   Rust 함수는 없음. JS 코어의 동일 로직을 Rust로 구현해야 함.
7. **패치 06** `sqlite.rs` (6,823행): `CREATE TABLE` 문자열 0개.
   테이블 생성은 이 파일이 아니므로 DDL을 붙일 마이그레이션 지점이 이 파일에 없음.
8. **패치 07** 플러그인: 원본 수정 없음이 맞음. 로더/레지스트리 경로는 미확인(PC 확인 필요).
9. **패치 09** 모니터 표시: `core/monitor.js`는 있음. 표시 지점(작업 큐·로그 화면,
   Needs You 옆 진행 화면)에 스냅샷을 붙이는 코드는 패치 문서에 구체적 앵커가 없음.

## 결론

- 새 코어 파일만으로는 MuseBot이 동작하지 않음. 원본과 연결되는 배선(위 1-9)이
  남아 있음. 이 배선은 PC에서 원본을 빌드하면서, 실제 앵커에 맞춰 Rust/TS를
  새로 구현해야 함. 이 브랜치는 "합침 완료"가 아니라 "새 파일 합침 + MISSING 목록"임.
- 로컬 가상실행(`node core/test/virtual-exec.mjs`)은 코어 JS만 검증함.
  원본 빌드(`npm test`, `npm run gate:local`)는 이 브랜치에서 검증되지 않음.
