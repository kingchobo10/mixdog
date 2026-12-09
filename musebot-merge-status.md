# MuseBot 합치기 상태 — musebot-v2-merged (배선 구현됨, 솔직 기록)

- 기준: 포크 HEAD `f184fcd8` (설계 기준 `4f516f0e`와 구조가 다름)
- 브랜치: `musebot-v2-merged`, PR #3 open
- 날짜: 2026-12-10 (배선 커밋 추가됨)

## 적용 완료 (이전: 새 파일 23개)

| 커밋 | 내용 |
|---|---|
| `1f219388` | `apps/desktop/src/renderer/settings/muse-login-panel.tsx` (패치 01-1) |
| `9788527b` | `apps/desktop/src/main/ipc-musebot.ts` (패치 02-4, 채널 목록만) |
| `caa26c8a` | `core/*.js` 15개 (93,878바이트, 패치 01-09 코어) |
| `be852a64` | `core/test/virtual-exec.mjs` |
| `97363c96` | `core/test/freedom-probe.mjs`, `muse-role-probe.mjs`, `zombie-lock-check.mjs` |

## 배선 구현 (이번 커밋, 원본 수정 포함)

Q1 락 — `native/core/crates/mixdog-cli/src/exec/lock.rs` (신규):
`OpenOptions::create_new(true)` 원자적 파일 `<dataDir>/.musebot-write.lock`,
Drop이 핸들을 먼저 닫고 파일을 지움. `run_command`에서 `--route-profile`이
있는 MuseBot 실행만, executor 시작 전에 획득. 이미 잡혀 있으면
"another Mixdog writer is running"으로 fail-fast 종료(1), 재시도 없음.

Q2 메뉴 오버라이드 — 검증됨, 새 Rust 함수 없음:
`profile::parse` (boundary.rs 404행에서 호출)는 profile `lead`가 실행의
자신의 `--provider/--model/effort/fast`와 같아야 한다고 강제함. 즉 메뉴
선택이 곧 실행 route이고, profile lead는 다를 수 없음 — 메뉴가 이기는 게
구조상 보장됨. DeepSeek의 "profile lead가 run_exec에 온다, 미확인/거의
거짓"은 틀렸음: Boundary::create가 parse를 호출해 검증함. `run_exec`에
새 `resolve_call_route`를 만들지 않았음 (validate_explicit_route와
route-priority.js에서 갈라질 수 있어서). 대신 override 기록은 Q3 매니페스트
라인에 남음.

Q3 매니페스트 — `native/core/crates/mixdog-cli/src/exec/manifest.rs` (신규):
Rust `JsRuntime`은 프로그램 설명자일 뿐 살아있는 JS 엔진이 아니라서,
JS `emitManifestSnapshot`을 Rust에서 직접 부를 수 없음. 그래서 F2 스키마
(schemaVersion 1, 9개 필드 전부)를 그대로 미러링하는 Rust 빌더를 만듦.
`run_exec`에서 route 검증 직후, route-profile이 있을 때만 stderr에
`mixdog-manifest: <json>` 1줄로 emit. stdout은 답 그대로, 디스크 쓰기 없음,
락 없음. protocol/auth는 모르면 절대 기본값을 안 넣음 (providers는 `[]`).
deviceId는 `~/.musebot/settings.json`에서 읽고, 없으면 스킵하고 지어내지 않음.
JS `validateManifest`가 스키마 주인이고, Rust 단위 테스트가 9개 필드를 검사함.
에이전트 seam (a): `session-sidebar-agents.ts`에 `musebotAgentsManifest()`
추가 — 이미 읽는 agents 참조를 검증된 frozen 스냅샷으로 만듦. `sendManifestToMuse`
는 코드베이스에 없으므로, 스냅샷을 반환만 하고 보내는 경로는 지어내지 않음.

Q4 스키마 — DDL 위치 찾음: `native/core/crates/mixdog-store/src/schema/sql/`
(`sql.rs`가 `include_str!`로 임베드). `sqlite.rs`에는 CREATE TABLE이 없음이 맞음.
- 신규 `schema/sql/state_v3_delta.sql`: MuseBot 테이블 5개 + `PRAGMA user_version = 3`.
- `schema/sql.rs`: `STATE_V3_DELTA` 추가, `STATE_USER_VERSION` 2→3,
  `STATE_DDL`에 v3 델타 포함 (새 파일도 v3으로 생성됨).
- `state.rs`: `upgrade_v1`을 그대로 본뜬 `upgrade_v2` 추가,
  `open_with`에서 `upgrade_v1` 다음에 호출. 기존 테이블 변경 없음.

Q5 비밀 저장 + 설정 — 실제 API로 구현함:
- 비밀: `registerSecretChannel`/`secretFile.store`는 없음이 맞음.
  `secret-requests.ts`는 `createSecretRequests` 인메모리 슬롯만 있음.
  신규 `apps/desktop/src/main/musebot-secrets.ts`가 그 슬롯을 감쌈
  (request id `secret_musebot-login-token`, SECRET_REQUEST_ID 패턴 만족).
  디스크에 토큰을 쓰지 않음. 0600 영구 비밀 저장 API는 main에 없음.
- 설정: `settings-items.ts`에 `musebot` 항목 추가 → `SettingsSection`
  타입에 자동 포함됨 (SettingsView가 SETTINGS_ITEMS에서 파생).
  `SettingsCategory`에 `musebot` 추가, SETTINGS_CATEGORIES에
  Integrations 그룹 항목 추가.
- `capability-panels.tsx`: `CategoryPanel`에 `musebot` 케이스 추가.
  `MuseLoginPanel`은 `MuseBotSettingsPanel` 래퍼가 부름 (deviceName은
  `getRemoteAccessSettings`에서, platform은 navigator에서).
- `ipc-musebot.ts`: main에서 `getOrCreateMusebotDeviceId()` 추가
  (`~/.musebot/settings.json`, 0600, 기존 필드 보존, 손상 시 실패).
- 로그인 패널 import 경로 버그 수정: `muse-login-panel.tsx`가
  `../../../../core/muse-login.js`를 가리켰는데, settings/ 깊이에서는
  `apps/core`가 됨. `../../../../../core/muse-login.js`로 수정.
- 사이드바: `openMuseBotView` / 인라인 JSX 앵커는 여전히 없음.
  대신 `src/agents/musebot/agent.json` + `AGENT.md` 추가 — musebot이
  shipped agent가 되어, `profile::parse`가 `musebot` 역할을 받아들이고,
  사이드바는 기존 `useSidebarAgents` 경유로 목록에 오름 (코어 스냅샷에
  shipped agent가 포함된다는 전제 — PC에서 확인 필요).

## 아직 남은 것 (지어내지 않음, PC 확인 필요)

1. **Rust/TS 빌드 미검증**: 이 VM에는 cargo/rustc가 없어서 Rust를
   컴파일하지 못했음. `cargo test -p mixdog-cli` / `npm test` /
   `npm run gate:local`은 PC에서 돌려야 함. 가상실행은 JS 코어만 검증함.
2. **모니터 표시**: `core/monitor.js` 스냅샷은 있음. 표시 지점은 기존
   'needs'/'working' 사이드바 섹션이 surfaces이나, 모니터 전용 화면
   배선은 새로 만들지 않음 (앵커 없음).
3. **플러그인 로더 경로**: 여전히 미확인. 원본 수정 없음이 맞음.
4. **Renderer deviceId 브릿지**: 설정 패널의 deviceId는 세션 범위
   (crypto.randomUUID). 영구 id는 main의 `getOrCreateMusebotDeviceId`
   가 준비됨. Renderer가 main 함수를 부르는 브릿지 호출은 아직 없음.
5. **GitHub Actions**: 0회. 워크플로우 푸시 403 (App에 workflows 권한 없음).
   웹에서 직접 추가하거나 권한을 줘야 함.

## 테스트

- 로컬 가상실행 `node core/test/virtual-exec.mjs` (스테이징 복사본):
  PASS 80 / FAIL 0 / DEFERRED 1 / VIRTUAL 6 / TOTAL 87, Node v24.22.1.
  JS 코어는 이번 커밋에서 건드리지 않았음.
- Rust 단위 테스트 (lock.rs, manifest.rs): PC에서 `cargo test`로 돌려야 함.
  이 VM에서는 컴파일러가 없어 실행하지 못했음.
