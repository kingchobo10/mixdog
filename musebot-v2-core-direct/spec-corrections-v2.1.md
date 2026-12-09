# v2 명세 문서 정정 부록 (설계 루프 §4-5 반영)

- 대상 문서: `musebot-build-spec-20261209-v2.md` (원본은 수정하지 않고 이 부록으로 정정한다)
- 반영일: 2026-12-10, 설계 루프 `musebot-design-loop-20261210.md` §4-5 기준
- 추가 정정: 2026-12-10 주인님 정정 — 새 기능 기본값 ON (아래 8번)

## 1. §3 모델 역할 표 — 삭제

역할별 기본 모델 표(오케스트레이터 Opus / 워커 Sol·딥시크 / 리뷰어 Astra /
관리봇 Muse)는 삭제한다. v2.1에서는 역할 고정 없는 "이번 작업 모델 1개 선택"
(호출당 provider/model) + route-profile만 있다. F3 우선순위가 적용된다.

## 2. §4 API 입력칸 — 삭제, 기존 제공자 설정 사용으로 교체

API 입력칸 신규 작성은 삭제한다. A6/NanoGPT/Anthropic/OpenAI/외부 모델/
자유 입력 칸은 만들지 않는다. 대신 메뉴 7개 중 1개가 기존 제공자 설정 연결
링크 1개(`openProviderSettings()` 재사용)다. 제공자 설정 UI는 이미 존재한다
(`provider-panel.tsx`, `custom-provider-key-fields.tsx`).

## 3. §5 Tailscale 연결 — 삭제

연결 "Tailscale + SSH + `mixdogd exec`"에서 Tailscale·SSH를 삭제한다.
뮤즈 직접 로그인 1개만 남는다. `mixdogd exec`은 우회 수단이 아니라
(ii) 라우팅 일회성 실행의 정식 진입점이다.

## 4. §5 저장소 — "PostgreSQL+pgvector" → "SQLite ~/.mixdog/data"

"장기 기억 로컬 PostgreSQL + pgvector"는 틀렸다. 전면 삭제.
실제는 SQLite (`mixdog-store/src/sqlite.rs`), 데이터 `~/.mixdog/data`.
기억은 `memory`/`recall` 도구 + Cycle 1 요약 경로다.

## 5. §2-1 "PC 꺼지면 멈춤" 명시 추가

상주 봇은 PC가 꺼지면 멈춘다. 24시간 동작 불가. 재개는 사용자 명시적 동작으로만
하고 자동 재개·catch-up이 없다. 꺼진 시간의 스케줄은 "missed" 로그만 남긴다.

## 6. "기능 목록 보내기 3개" 정의 추가

설계 루프 §4-3 정의 + F2 고정 스키마를 추가한다. 해석 시점(post-normalize)에
1회씩, 같은 스키마로, 새 IPC 없이 보낸다:
(a) `session-sidebar-agents.ts` agents 참조, (b) `run_exec`/`RouteProfile` 해석
시점, (c) `normalizeCustomProviderConfig`/`ApiKeyStore` 해석 시점.

## 7. §6 코어 수정 범위 — ACP 프리셋 제외·단일 작성자 가드 추가

- `preset.rs` 건드리지 않음 (ACP 프리셋 변경 제외).
- 단일 작성자 가드 F1 추가: `~/.mixdog/data/.musebot-write.lock` 자문 잠금,
  fail-fast 중단, 데스크톱·CLI 공통.

## 8. 기본값 ON 정정 (2026-12-10 주인님 정정)

- §6의 "새 기능은 기본값 OFF opt-in 권장"은 틀렸다. 삭제.
- 정정: 새 기능 기본값은 ON (`enabled: true`). 설치하면 로그인·메뉴 7개·
  기능 목록 보내기 3개 통합 지점이 바로 동작한다. OFF가 기본이 아니다.
- 테스트 게이트도 바뀐다: G2 "설치하면 바로 ON, 통합 지점 3개가 즉시 동작",
  G3 "ON 상태에서도 기존 메뉴·명령·저장 경로 무변경". OFF 상태 테스트는 하지
  않는다. OFF를 기본으로 두는 코드는 넣지 않는다.
- OFF 전환은 설정 1곳에서만 가능하며, OFF는 사용자의 명시적 선택이다.

## 9. DeepSeek 4~5차 Fix A~D (2026-12-10, 설계 루프 §3-4/§3-5 — 전부 PASS)

- Fix A (default-ON 보완): 업그레이드 시에도 ON이 적용되며, 그때 기존 제공자
  설정이나 RouteProfile 파일은 건드리지 않는다. `enabled` 플래그의 진실 원천은
  MuseBot 설정 파일(`~/.musebot/settings.json`) 1곳뿐이다 (데스크톱 UI와 데몬이
  같은 파일을 읽는다). 락이 걸린 상태에서 로그인하면 raw abort가 아니라
  "다른 Mixdog가 실행 중입니다"라는 설명 문구를 화면에 표시하고 로그에 남긴다.
- Fix B (병합 지점 확정): 병합의 유일한 지점은 exec 라우트 해석 시점이다
  (`exec/run.rs` / `exec/route.rs` `validate_explicit_route()`). 데스크톱은
  병합하지 않는다. 메뉴 선택은 IPC를 통해 명시적 `--provider`/`--model`
  오버라이드 인자로 exec 호출에 전달된다. CLI 경로는 `--provider`/`--model`을
  직접 주므로 같은 병합 지점을 쓰며, 데스크톱과 CLI가 갈라지지 않는다.
  메뉴 선택이 없는 호출은 profile 그대로 동작한다.
- Fix C (Manifest emit은 읽기 전용 스냅샷): Manifest emit은 `~/.mixdog/data`에
  쓰지 않으며, 단일 작성자 락을 잡지 않는다. emit은 인메모리로 기존 IPC/세션
  채널을 통해 Muse에게 전달되는 읽기 전용 스냅샷이다. `exec-route` 지점의 값은
  메뉴 오버라이드를 적용한 후(POST-override)의 effective route 값이다
  (emittedAt으로 시점 표시). `agents` 지점은 emit 시점의 레지스트리 값이다.
- Fix D (빌드 불가 해소): `deviceId`는 포크 파일에서 확인된 출처가 없다.
  따라서 `deviceId`는 MuseBot 측 정의로 한다: 첫 실행 시 생성한 UUID를 MuseBot
  설정 파일에 저장해 계속 재사용한다 (Mixdog 저장소가 아니다). `agents`는
  디렉토리명에서 가져오며, 개수는 9개로 가정하지 않는다 (디렉토리 추가/삭제 시
  내용만 바뀌고 schemaVersion은 그대로). `boundary.toolMode`는 `exec/mod.rs`의
  `ExecOptions.tool_mode`에서 가져온다 (`full`|`readonly`).

## 10. v2.2 추가 정정 (2026-12-10, 주인님 추가 요구 + 정정)

- **역할 정정:** 모든 기능을 제어는 할 수 있지만, 엄밀히 말하면 MuseBot은
  편의성을 위해 존재하는 거지 코어 기능을 대체하는 게 아니다. 제어는
  편의성·지시 계층에서 하고, 실제 실행은 코어가 한다. 설계 §7(R-C1~R-C3)에
  명시하고, `core/index.js`의 `MUSEBOT_ROLE`과 테스트 RC0에도 명시했다.
- **플러그인 보존 정정:** 플러그인 추가가 아니라, 믹스독에 원래 플러그인
  추가가 된다. 무결성을 해치지 않는다. MuseBot이 믹스독 원래 플러그인 추가
  기능을 깨지 않게 해라. 플러그인 시스템을 새로 만드는 게 아니라, 원래
  있는 플러그인 추가가 그대로 동작하게 해라. 패치 07(do-not-touch),
  `core/plugin-preservation.js` 참조. 단, 로더 실제 경로는 미확인이라
  PC 적용 시 확인해야 한다.
- **§6 토큰 규칙 코드 구현:** 설계에만 있던 T1~T7·T6a/T6b·B1/B2를
  `core/token-guard.js`로 구현했다. 가드는 exec 병합 지점에서만 동작한다.
  패치 08 참조.
