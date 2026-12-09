# 패치 인덱스 — MuseBot v2.1 코어 직접 붙이기

- 기준 커밋: `4f516f0e` (v1.5.4). 포크 HEAD `f184fcd8`이 아니라 기준 커밋으로 통일.
- 적용: PC에서 주인님이 직접 적용·빌드. 이 스테이징에는 패치된 바이너리가 없다.
- 형식: 각 패치 문서는 대상 원본 경로 + 앵커(함수·심볼명) + 변경 전(앵커 설명,
  원본 코드 verbatim 복사 아님) + 변경 후 코드 + 변경 이유를 포함한다.
  실제 unified diff는 적용 시점에 `4f516f0e` 기준으로 생성하고 앵커를 대조한다.
- 기본값: **ON** (정정 2026-12-10). 설치하면 로그인·메뉴 7개·기능 목록 3개가
  바로 동작한다. OFF 기본값 코드는 없다.

| 패치 | 수정 지점 | 대상 원본 경로 | 새 JS 코어 |
|---|---|---|---|
| 01 | (a) 로그인 | `apps/desktop/src/renderer/settings/muse-login-panel.tsx` (신규), `apps/desktop/src/main/secret-requests.ts`, `apps/desktop/src/renderer/app-root/use-app-settings-router.ts` | `core/muse-login.js` |
| 02 | (b) 메뉴 7개 | `apps/desktop/src/renderer/session-sidebar.tsx`, `apps/desktop/src/renderer/session-sidebar-agents.ts`, `apps/desktop/src/renderer/app-root/use-app-settings-router.ts`, `apps/desktop/src/renderer/settings/SettingsView.tsx`, `apps/desktop/src/main/ipc.ts` (+신규 `ipc-musebot.ts`) | `core/index.js` (토글), 각 메뉴 모듈 |
| 03 | (c) 기능 목록 3개 | `apps/desktop/src/renderer/session-sidebar-agents.ts`, `native/core/crates/mixdog-cli/src/exec/run.rs`, `native/core/crates/mixdog-cli/src/exec/profile.rs`, `native/core/crates/mixdog-ai/src/providers/custom/config.rs`, `native/core/crates/mixdog-ai/src/registry/keys.rs` | `core/capability-manifest.js` |
| 04 | F1 단일 작성자 가드 | `native/core/crates/mixdog-cli/src/exec/mod.rs`, `apps/desktop/src/main/ipc-musebot.ts` | `core/single-writer-lock.js` |
| 05 | F3 우선순위 | `native/core/crates/mixdog-cli/src/exec/mod.rs`, `native/core/crates/mixdog-cli/src/exec/profile.rs` | `core/route-priority.js` |
| 06 | SQLite 저장소 | `native/core/crates/mixdog-store/src/sqlite.rs` (+`Migrate` 경유) | `core/storage.js` |
| 07 | 플러그인 보존 (do-not-touch, 원본 수정 없음) | 플러그인 로더/레지스트리 — 경로 미확인, PC 적용 시 확인해 이 문서에 적음 | `core/plugin-preservation.js` |
| 08 | 토큰 절약 가드 (§6 구현) | `native/core/crates/mixdog-cli/src/exec/run.rs`, `native/core/crates/mixdog-cli/src/exec/route.rs` (`validate_explicit_route()` — guardExecCall을 resolveCallRoute 전에 호출) | `core/token-guard.js` |
| 09 | 내부 진행사항 감시 (읽기 전용) | 표시 지점: 작업 큐·로그 메뉴 화면, Needs You 옆 진행 화면 (새 IPC 없음, 기존 기록 읽기) | `core/monitor.js` |

## 건드리지 않는 것

- `native/core/crates/mixdog-acp/src/preset.rs` (ACP 프리셋 변경 제외)
- `apps/desktop/src/main/menu.ts` (네이티브 메뉴는 부착점 아님)
- `native/core/crates/mixdog-ai/src/oauth/` + `src/accounts/` (Muse 로그인과 무관)
- 기존 메뉴·기존 테이블·기존 IPC 채널 (추가만, 수정 없음)
- `~/workspace/goals/coding-harness-setup-with-mixdog-and-a6-sol/files/mixdog-core-mod/mixdog-source/` (순정 클론, 일절 건드리지 않음)
