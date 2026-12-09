# MuseBot v2.2 — 코어 직접 붙이기 (스테이징)

- 기준: 설계 루프 `musebot-design-loop-20261210.md` 최종 확정 설계 v2.1
  + 추가 요구 반영 루프 `musebot-design-loop-20261210-v2.md`.
  기준 커밋 `4f516f0e` (v1.5.4).
- 상태: 스테이징 제작 + 가상실행 테스트 완료. **패치된 바이너리 없음.**
  깃허브 푸시·PR·브랜치 0개. 로컬 VM에서 믹스독 원본 소스 실행·빌드·테스트 0건.
  기존 클론(`mixdog-core-mod/mixdog-source/`) 건드리지 않음.

## 정정 2026-12-10 (주인님) — 기본값 ON

새 기능 기본값 OFF는 틀렸다. MuseBot은 믹스독과 융합적으로 동작한다.
설치하면 바로 켜져서 로그인·메뉴 7개·기능 목록 보내기 3개 통합 지점이 바로 동작한다.

- config 기본값은 `enabled: true` (ON). OFF가 기본이 아니다.
- 가상실행 게이트: G2는 "설치하면 바로 ON, 통합 지점 3개가 즉시 동작",
  G3은 "ON 상태에서도 기존 메뉴·명령·저장 경로 무변경".
- OFF 상태 테스트는 하지 않는다. OFF를 기본으로 두는 코드는 넣지 않는다.
- 나머지 설계(v2.1 범위, 수정 지점 3종, F1 잠금, F2 스키마, F3 우선순위,
  SQLite, 제외 목록)는 그대로 유지한다.

## 범위 (R1)

"믹스독 기능을 전부 제어한다"고 주장하지 않는다. v2 범위 3가지:
(i) 모델 I/O — `custom-*` 제공자 경유, (ii) 라우팅 일회성 실행 —
`mixdogd exec --provider-config/--route-profile` 경유,
(iii) 데스크톱 메뉴·사이드바·설정은 표시 + (i)/(ii)로 디스패치, 기존 IPC 경유.
데몬 세션 상태는 v2 범위 밖이다.

## DeepSeek 리뷰 지적 반영 (1차 리뷰 23개, 실행 검증)

- 리뷰 결과: `review/deepseek-review-result.md` (출력 8,000토큰 한도 도달로
  요약표 #7에서 잘림 — 지적 본문 1~23번은 전부 present).
- 처리 기록: `review/deepseek-review-processing.md`.
- 실행으로 확인된 실제 버그 10개(#1 오탐, #2 boundary 조용 채움, #4 자정 경계,
  #5 중복 실행, #6 merged 가드 dead code, #7 좀비 락, #9 순차 체인 동시 실행,
  #10 lead 리터럴 키, #12 불완전 manifest 병합, #14 failed 봇 전진, #20 99:99)를
  전부 고치고 가상실행 테스트에 반례 테스트를 추가했다. 나머지는 계약·가드로
  처리했다 (#16은 #1과 중복, #22는 fail-closed 정상 동작으로 반박하고 계약
  헬퍼만 추가).
- 재검증: `node core/test/virtual-exec.mjs` — PASS 58 / FAIL 0 / DEFERRED 1 / VIRTUAL 6.

## v2.2 추가 요구 반영 (2026-12-10, 주인님)

- **§6 토큰 규칙 코드 구현 (v2.1 미완료 해소):** `core/token-guard.js` 신규.
  T1~T7, T6a 정적 검사 4개, T6b usage_log 비교, B1/B2 우회 차단 전부 구현.
  가드는 exec 병합 지점(`guardExecCall` → `resolveCallRoute`)에서만 동작한다.
  패치 문서: `patches/08-token-guard.patch.md`.
- **플러그인 보존 (정정 반영):** 플러그인 추가가 아니라, 믹스독에 원래
  플러그인 추가가 된다. 무결성을 해치지 않는다. MuseBot이 믹스독 원래
  플러그인 추가 기능을 깨지 않게 해라. 플러그인 시스템을 새로 만드는 게
  아니라, 원래 있는 플러그인 추가가 그대로 동작하게 해라.
  `core/plugin-preservation.js` 신규 (금지 패턴 9개 + 우회 정규식 8개,
  core 15개 파일 전체 요구, PC-ONLY 검증 기록). 패치 문서:
  `patches/07-plugin-preservation.patch.md` (do-not-touch, 원본 수정 없음).
  단, 플러그인 로더/레지스트리 실제 경로는 v2.1 매핑에서 확인되지 않았다.
  경로를 지어내지 않았으며, PC 적용 시 확인해 패치 07에 적는다.
- **역할 정정:** 모든 기능을 제어는 할 수 있지만, 엄밀히 말하면 MuseBot은
  편의성을 위해 존재하는 거지 코어 기능을 대체하는 게 아니다. 제어는
  편의성·지시 계층에서 하고, 실제 실행은 코어가 한다.
  (`core/index.js`의 `MUSEBOT_ROLE`, 테스트 RC0.)
- **DeepSeek v2 리뷰:** 지적 11개, 실행 확인된 실제 버그 9개 전부 수정,
  #3 반박+개선, #11 정책 문서화. 처리 기록:
  `review/deepseek-review-processing-v2.md`. 토큰 실측:
  `review/token-measurement.md` 참조.
- **재검증:** `node core/test/virtual-exec.mjs` — PASS 73 / FAIL 0 / DEFERRED 1 / VIRTUAL 6 / TOTAL 80.
  (모니터 MO1~MO7 추가 후 최종 PASS 80 / TOTAL 87 — 아래 참조.)

## v2.2 내부 진행사항 감시 추가 (2026-12-10, 주인님 추가 지시)

- **모니터 신규:** `core/monitor.js` 신규. 작업 큐·로그, 자식 세션 진행,
  CI, 스케줄, 봇 상태까지 내부 진행사항 전부를 감시한다.
  감시는 읽기 전용 스냅샷이다. 아무것도 실행하지 않고, 아무것도 쓰지
  않으며, 새 IPC·새 백그라운드 감시 엔진·새 폴링 루프를 만들지 않는다.
  패치 문서: `patches/09-monitor.patch.md`.
- **경계:** CI는 실행하지 않고 기록만 읽는다. CI 제공자 API 실시간
  연동은 v2 범위가 아니다. CI 실패가 Needs You 결정을 자동 생성하지
  않는다 (조건 기반 트리거 S3 보류와 같음). 스케줄 판정은 scheduler.js를
  재사용한다 (재구현 금지).
- **DeepSeek 모니터 리뷰:** 지적 8개 전부 수정. 처리 기록:
  `review/deepseek-review-processing-monitor.md`. 토큰 실측:
  `review/token-measurement.md` 참조.
- **재검증:** `node core/test/virtual-exec.mjs` — PASS 80 / FAIL 0 / DEFERRED 1 / VIRTUAL 6 / TOTAL 87.

## DeepSeek 4~5차 Fix A~D 반영 (설계 루프 §3-4/§3-5, 전부 PASS)

- Fix A (default-ON 보완): 업그레이드 시에도 ON, 제공자·RouteProfile 파일
  무변경, `enabled` 진실 원천은 MuseBot 설정 파일(`~/.musebot/settings.json`)
  1곳뿐, 락 걸린 로그인 시 `"다른 Mixdog가 실행 중입니다"` 설명 문구 + 로그.
  (`core/musebot-settings.js`, 테스트 D1–D4, L5)
- Fix B (병합 지점 확정): 유일한 병합 지점은 exec 라우트 해석 시점
  (`exec/run.rs` / `exec/route.rs` `validate_explicit_route()`). 데스크톱은
  병합하지 않고 IPC로 명시적 `--provider`/`--model` 오버라이드 인자 전달.
  메뉴 선택 없는 호출은 profile 그대로. (`core/route-priority.js`,
  테스트 F3e–F3f)
- Fix C (Manifest emit은 읽기 전용 스냅샷): `~/.mixdog/data`에 쓰지 않고 락도
  안 잡는다. 인메모리 frozen 스냅샷, 기존 IPC/세션 채널 경유. exec-route는
  POST-override effective 값, agents는 emit 시점 레지스트리 값.
  (`core/capability-manifest.js`, 테스트 F1–F2, G2b)
- Fix D (빌드 불가 해소): `deviceId`는 MuseBot 측 정의 (첫 실행 UUID를 MuseBot
  설정 파일에 저장해 재사용, Mixdog 저장소 아님). `agents`는 디렉토리명에서,
  개수 9개 가정 금지. `boundary.toolMode`는 `ExecOptions.tool_mode`
  (`full`|`readonly`). (`core/musebot-settings.js`,
  `core/capability-manifest.js`, 테스트 D2–D3, F0–F1)

## 구조

```
musebot-v2-core-direct/
  README.md                  # 이 파일
  patches/                   # 원본 파일별 패치 문서 (diff 형태, 적용은 PC에서)
    00-patch-index.md
    01-muse-login.patch.md   # (a) 로그인
    02-menu-7.patch.md       # (b) 메뉴 7개
    03-capability-manifest.patch.md  # (c) 기능 목록 3개
    04-single-writer-lock.patch.md   # F1
    05-route-priority.patch.md       # F3
    06-sqlite-storage.patch.md       # SQLite
  core/                      # 새로 쓴 MuseBot JS 코어 (Node 실행 가능)
    index.js                 # 단일 토글, 기본값 ON
    muse-login.js            # 로그인창 + 인증 훅
    capability-manifest.js   # F2 고정 스키마 + 검증
    remote-command.js        # 원격 명령 라우팅·멱등성
    orchestrator.js          # 상주 봇 + 자식 세션
    needs-you.js             # Needs You 인박스 4종
    templates.js             # 템플릿 6개 (입력·출력·환경 명세)
    scheduler.js             # 시간 기반만, 무catch-up, 조건 기반 보류
    storage.js               # SQLite ~/.mixdog/data, memory/recall
    single-writer-lock.js    # F1 자문 잠금
    route-priority.js        # F3 호출당 우선순위 (유일 병합 지점은 exec 해석 시점)
    token-guard.js           # §6 토큰 절약 가드 (v2.2 신규: T1~T7, T6a/T6b, B1/B2)
    plugin-preservation.js   # 플러그인 보존 (v2.2 신규: 원래 플러그인 추가 무결성)
    monitor.js               # 내부 진행사항 감시 (v2.2 신규: 큐·자식·CI·스케줄·봇, 읽기 전용)
    musebot-settings.js      # Fix A/D: enabled 진실 원천 1곳, deviceId, 업그레이드
    test/virtual-exec.mjs    # 가상실행 테스트 (설계 루프 §5 전 항목 + TG/PL/RC0)
    test/zombie-lock-check.mjs  # F1c 좀비 락 검증 헬퍼 (ulimit -f 0)
  review/
    deepseek-review-prompt.md
    deepseek-review-result.md
    deepseek-review-processing.md  # 지적 23개 처리 기록 (실행 검증)
    deepseek-review-prompt-v2.md
    deepseek-review-result-v2.md
    deepseek-review-processing-v2.md  # v2 지적 11개 처리 기록 (실행 검증)
    deepseek-review-prompt-monitor.md
    deepseek-review-result-monitor.md
    deepseek-review-processing-monitor.md  # 모니터 지적 8개 처리 기록 (실행 검증)
    token-measurement.md
  spec-corrections-v2.1.md  # v2 명세 문서에 반영할 정정 (설계 루프 §4-5)
```

## 제외 목록 (v2.1)

주식, GPT 웹 자동화, Tailscale, 플러그인, 클라우드, 모델 역할 표,
API 입력칸 신규 작성, 봇 협업, 조건 기반 트리거 3개, ACP 프리셋 변경,
스케줄 무catch-up(PC 꺼진 시간은 missed 로그, 자동 재개 없음).

## 가상실행 테스트

```sh
node core/test/virtual-exec.mjs
# PASS 80 / FAIL 0 / DEFERRED 1 (S3 조건 기반 트리거 보류) / VIRTUAL 6 (K1–K5, P3) / TOTAL 87
# (v2.1: PASS 58 / TOTAL 65 → v2.2 본편: PASS 73 / TOTAL 80 → 모니터 포함: PASS 80 / TOTAL 87)
```

새로 쓴 코드만 Node로 실행한다. 결과는 `review/` 참조.
`npm test` / `npm run gate:local`은 원본이 있어야 하므로 여기서 돌리지 않고
PC 설치 테스트 항목으로 남긴다.

## 미완료 항목 (솔직한 목록)

1. 패치된 바이너리 없음 — 패치는 문서 형태이며, 적용·빌드는 PC에서 주인님이 직접 한다.
2. `npm test` + `npm run gate:local` 미실시 — 원본 소스 필요, PC 설치 테스트 항목.
3. PC 설치 테스트 미실시 — 작은 작업 1개로 주인님이 PC에서 직접 테스트한다.
4. GitHub 푸시·PR·브랜치 없음 — 부모가 따로 결정한다.
5. K1–K5, P3는 가상실행에서 VIRTUAL (디스패치 기록 형태만 검증, 실제 실행 아님).
6. S3 조건 기반 트리거 3개는 DEFERRED (v2.1에서 보류).
7. 설계 루프 §1-5 미확인 8개 중 도구 전체 목록·임베딩 상세·워크스페이스 멤버
   전수 대조는 제작 중에도 확인하지 않았다 (원본 소스 실행 금지 범위 안에서는
   확인할 수 없는 항목 — PC 적용 시 확인 필요).
8. 플러그인 로더/레지스트리 실제 경로는 v2.2에서도 미확인이다. 경로를
   지어내지 않았으며, 원래 플러그인 추가 동작 검증은 PC-ONLY 항목으로 남는다
   (패치 적용 전후 관찰 2회 필요).
9. T6b usage_log 비교의 실제 스키마(cachedTokens·reasoningTokens 존재 여부)는
   미확인이다. 비교 로직은 알려진 필드 합산 + 알 수 없는 필드 "partial"로
   처리한다. PC에서 usage_log 실제 필드를 확인해야 한다.
10. 역할 정정(제어는 편의성·지시 계층, 실행은 코어)은 설계·코드·테스트에
    명시했다 (`MUSEBOT_ROLE`, RC0). 단, 실제 실행이 코어에서만 일어나는지는
    PC 설치 테스트에서 확인해야 한다.
