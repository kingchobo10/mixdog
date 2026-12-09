# DeepSeek 1차 리뷰 지적 처리 기록 — 실행 검증 결과

- 리뷰: `deepseek-review-result.md` (모델 pqhaz/DeepSeek-V4.1-Flash-1017-heretic,
  NanoGPT 경유). 출력 8,000토큰 한도 도달(`finish_reason: length`)로 요약표가
  #7에서 잘렸으나, 지적 본문 1~23번은 전부 present하다.
- 원칙 (과제 지시): 리뷰 지적은 실행 결과로 검증하고, 추측은 실행으로 반박한다.
  아래 "검증"은 각 지적의 반례를 실제 Node 실행으로 돌린 결과다.

| # | 심각도 | 지적 | 검증 | 처리 |
|---|---|---|---|---|
| 1 | 치명 | 가드 함수가 정상 config 오탐 (prose의 "token"/"postgres" 단어) | 실행 확인: `{notes:"no token here"}` throw, `{source:"postgres-migration-notes"}` throw | 수정. 키 이름만 정확 매칭(재귀), 값은 검사 안 함. 저장소 선택 필드만 값 검사. 테스트 ST1에 반례 추가 |
| 2 | 치명 | boundary 조용 채움 — "누락 시 FAIL" 실효성 없음 | 실행 확인: `createManifest({seam, deviceId})` → valid:true | 수정. boundary 필수 인자, toolMode 키 필수. 누락 시 throw. 테스트 F0 |
| 3 | 중요 | SHIPPED_AGENT_ROLES 하드코드, 디렉토리 검증 미구현 | 코드 대조 확인 | 수정. `agentsFromDirectoryListing()` 추가, emitter는 readdir 결과 전달. 개수 가정 금지 (Fix D). 테스트 F1에서 7개 목록 사용 |
| 4 | 중요 | detectMissedRuns 자정 경계 실패 | 실행 확인: 23:00→01:00 구간 00:30 누락 | 수정. 분 단위 변환 + 자정 wrap. 테스트 S4 |
| 5 | 중요 | shouldRun 분 단위 중복 실행 | 실행 확인: lastRunAt 같은 분인데도 true | 수정. `lastRunAt` 같은 분이면 false + `markScheduleRan()`. 테스트 S1 |
| 6 | 중요 | decidePr merged-close 가드 dead code | 실행 확인: merge 후 status "decided", close 시 잘못된 메시지 | 수정. merge→"merged", close→"closed", merged+close 가드를 open 검사보다 먼저. 테스트 N2 |
| 7 | 중요 | writeSync 실패 시 좀비 락 잔류 | 실행 확인: `ulimit -f 0` → EFBIG throw 후 `.musebot-write.lock` 잔류 | 수정. write 실패 시 close+unlink 후 재throw. 테스트 F1c (ulimit -f 0 자식 프로세스) |
| 8 | 중요 | withLock 호출자 없음 — JS 코어가 락 강제 안 함 | 코드 대조 확인 | 수정. `storage.js`에 `withMusebotWrite()` 래퍼 추가. 실제 SQLite 쓰기는 Rust 측, 패치 04가 같은 락을 잡음. 테스트 ST1 |
| 9 | 중요 | enqueueChildSessions가 순차 태스크를 running에 동시 배치 | 실행 확인: [a(x),b(y),c(x)] cap 4 → running에 a,b,c 전부 | 수정. 충돌 그룹 union-find, running에는 체인 헤드만. 테스트 C6, R1/C2 기대값 수정 |
| 10 | 중요 | resolveCallRoute가 routes.lead 리터럴 키만 탐색 | 실행 확인: routes.worker만 있는 profile → "no route" throw | 수정. `executingRole` 인자, lead = routes[executingRole] ?? routes.lead ?? leadFallback. 테스트 F3e |
| 11 | 경미 | BASE_COMMIT dead constant | 코드 대조 확인 | 수정. `assertBaseline()` 추가, DEFAULT_CONFIG에 baseCommit 포함. 테스트 G0 |
| 12 | 경미 | markMixdogMerged가 불완전 manifest로도 병합 | 실행 확인: `{schemaVersion:1, capabilities:[]}` → merged:true | 수정. `validateManifest()` 호출 후 FAIL 시 throw. 테스트 L2 |
| 13 | 경미 | checkDuplicate 확인+등록 혼합, 영속화 없음 | 코드 대조 확인 | 수정. `isDuplicate()`/`markSeen()` 분리 + `checkAndMarkDuplicate()`로 이름 변경, `seenCommandRecord()` 영속화 기록. 테스트 RC1 |
| 14 | 경미 | advanceAfterMerge가 failed 봇도 전진 | 실행 확인: status failed인데 전진 | 수정. active 봇만 전진. 테스트 R2 |
| 15 | 경미 | 템플릿 개수 검증 없음 | 코드 대조 확인 | 수정. `TEMPLATE_COUNT=6` + `validateTemplateSet()`. 테스트 T0 |
| 16 | 경미 | #1과 중복 지적 (apiKey 매칭) | DeepSeek 본인이 "중복 지적으로 통합" 명시 | #1 수정으로 통합, 별도 조치 없음 |
| 17 | 경미 | decide choice 타입 미검사 | 코드 대조 확인 | 수정. string(비어 있지 않음) 또는 boolean만 허용. 테스트 N1 |
| 18 | 경미 | validateManifest roles/agents 원소 타입 미검사 | 코드 대조 확인 | 수정. capabilities/roles/agents 원소는 string만. 테스트 F0 |
| 19 | 경미 | resolveRoleRoute null profile 메시지 오도 | 코드 대조 확인 | 수정. profile null이면 "profile is required for non-lead roles". 테스트 F3c |
| 20 | 경미 | createSchedule "99:99" 허용 | 실행 확인: "99:99" 통과 | 수정. `parseHHMM()` 범위 검증 (h≤23, m≤59). 테스트 S1 |
| 21 | 경미 | deviceName 공백 통과 | 코드 대조 확인 | 수정. `deviceFingerprint()` trim 검사 |
| 22 | 경미 | routeCommand device accountId 누락 시 전부 실패 | 실행·코드 대조: mismatch는 fail-closed 정상 동작 — 버그 아님으로 반박 | 버그 아님. 계약 문서화 + `assertDeviceRecord()` 헬퍼 추가. 테스트 RC1 |
| 23 | 경미 | 메뉴 이름이 "API 입력칸 신규 작성"과 혼동 유발 | 코드 대조 확인 | 수정. MENU_ITEMS_7을 {id, kind, target} 메타데이터 형태로 변경. API 항목 kind:"link", target:"existing-provider-settings". 테스트 G3/M1 |

## 재검증

- `node --check` core/*.js + test/*.mjs 전수 통과 (13개 파일).
- `node core/test/virtual-exec.mjs`: PASS 58 / FAIL 0 / DEFERRED 1 (S3) / VIRTUAL 6 (K1–K5, P3) / TOTAL 65, ERRORS: 0.
- 지적 23개 중 수정 21개, 중복 통합 1개(#16), 버그 아님으로 반박 1개(#22).
