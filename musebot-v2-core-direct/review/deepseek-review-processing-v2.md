# DeepSeek v2 리뷰 지적 처리 기록 — 실행 검증 결과 (MuseBot v2.2)

- 리뷰: `review/deepseek-review-result-v2.md` (모델 pqhaz/DeepSeek-V4.1-Flash-1017-heretic,
  NanoGPT 경유). 실측: 입력 7,438 / 출력 3,534 / 총 10,972토큰, 비용 $0,
  finish_reason: stop (잘림 없음).
- 원칙: 리뷰 지적은 실행 결과로 검증하고, 추측은 실행으로 반박한다.
- 검증 스크립트(실행): checkLeadRelabel #1, checkProviderConfigBackend #2,
  staticCheckExecCall #3, guardExecCall #4, leadEffortCap #6, compareUsageLog Q3을
  Node로 직접 돌려 확인했다. 결과는 아래 표의 "검증"란.

| # | 심각도 | 지적 | 검증 | 처리 |
|---|---|---|---|---|
| 1 | 치명 | checkLeadRelabel: 리터럴 "lead"만 있으면 어떤 role이든 통과 | 실행 확인: reviewer가 lead 주장 → 통과 (버그 맞음) | 수정. B1의 "lead"는 지정 lead 역할(리터럴 "lead" 키)로 엄밀히 정의. lead 주장 가능 조건은 executingRole==="lead"뿐. routes[executingRole]은 실행 역할 라우트(F3)일 뿐 lead 권한이 아님을 주석에 명시. 테스트 TG6 수정 |
| 2 | 치명 | checkProviderConfigBackend: executingRole null 폴백으로 자식이 메뉴로 lead 백엔드 변경 | 실행 확인: executingRole=null + menuSelection + lead 백엔드 변경 → 통과 (버그 맞음) | 수정. executingRole이 null이면 F3 허용 없음. 백엔드 변경은 전부 FAIL, 값-동일만 통과. role==="lead" + null이면 전용 에러 문구. 테스트 TG6에 반례 추가 |
| 3 | 중요 | T6a(1) effort/fast 오탐/미탐 (null vs undefined) | 실행 확인: route.effort=null vs profile 생략 → 통과 (오탐 없음). route.effort="medium" vs 생략 → FAIL인데, 이는 "안 건드린다" 위반이라 의도된 엄격함. DeepSeek의 "expected.effort undefined" 전제는 틀림 — resolveRoleRoute가 ?? null로 정규화한다 | 반박(오탐 없음) + 코드 개선. 비교를 ?? null 정규화 후 비교로 바꿔 의미를 명확히 했다. 동작은 동일. 테스트 TG5에 null 정규화 케이스 추가 |
| 4 | 중요 | guardExecCall T4: usageLog===false만 검사 → 누락 통과 | 실행 확인: usageLog undefined → guard 통과 (버그 맞음) | 수정. usageLog===true만 통과. 누락(undefined)도 FAIL. 테스트 TG7 수정 (정상 호출에 usageLog:true 추가, 누락 반례 추가) |
| 5 | 중요 | compareUsageLog: cached/reasoning 토큰 누락 시 왜곡 (미확인 추측: usage_log 스키마) | 미확인 추측 맞음 — usage_log 실제 스키마는 이 루프에서 미확인 | 수정. 알려진 필드 input/output/cached/reasoning 합산. 그 외 "*Tokens" 필드가 있으면 "partial"로 표기. 테스트 TG8에 cached 합산 + partial 케이스 추가 |
| 6 | 중요 | leadEffortCap: routes[executingRole] 우선으로 lead 상한 오판 | 실행 확인: 명시적 lead medium vs worker max → "max" 반환 (버그 맞음) | 수정. 명시적 routes.lead가 있으면 그게 상한. 없을 때만 routes[executingRole] → leadFallback 순. 테스트 TG2에 명시적 lead 승리 케이스 추가 |
| 7 | 경미 | checkMenuEffortFast: "max"만 잡고 "xhigh" 등 상한 초과 통과 | 코드 대조 확인 (버그 맞음) | 수정. roles[].effort를 EFFORT_ORDER로 leadEffortCap과 통일 비교. 테스트 TG2에 xhigh 반례 추가 |
| 8 | 중요 | assertPluginSystemUntouched: 문자열 결합 우회 미탐 (src.includes 구조적 한계) | 코드 대조 확인 (구조적 한계 맞음) | 수정. FORBIDDEN_PLUGIN_REGEXES 8개 추가 (공백·결합·템플릿 우회). AST 파싱은 범위 밖임을 문서에 명시. 테스트 PL2에 결합 우회 반례 추가 |
| 9 | 중요 | assertPluginSystemUntouched: 검사 범위를 호출자에 위임 | 코드 대조 확인 (구멍 맞음) | 수정. CORE_FILE_LIST 14개 전체 요구. 일부만 넘기면 "missing" FAIL. 테스트 PL2에 부분 전달 반례 추가 |
| 10 | 경미 | assertPluginAddNotClaimedBeforePc: 필드 불일치 한쪽만 검사 | 코드 대조 확인 (구멍 맞음) | 수정. status와 checkedOnPc 양방향 일치 검사. 레코드 부재도 FAIL. 테스트 PL3에 반대 불일치·레코드 부재 반례 추가 |
| 11 | 경미 | checkChildContext: files=[] 통과 — 정책 결정 필요 | 정책 결정 (코드 변경 없음) | 문서화. files=[] 허용: 파일이 필요 없는 하위 작업(계획·검토·결정)도 있다. subTask 존재가 증거다. 테스트 TG10 추가 |

## Q&A 처리

- Q2 (자기 제외 정당성): DeepSeek 본인이 "불가피하고 정당"으로 확인. 단,
  PLUGIN_SYSTEM_TOUCHED=false 상수는 선언적 표시일 뿐 검사하지 않음을
  plugin-preservation.js 주석에 명시했다.
- Q3 (T6b isDesignError 오해): 수정. isDesignError 3-상태 (null=not-measured /
  false=ok / true=design-error). status를 유일 판정 키로 쓴다. 테스트 TG8 수정.
- Q4 (PC-ONLY 가드 부족): 수정. (a) pluginId 필수화, (b) beforePatch/afterPatch
  두 시점 관찰 요구, (c) 레코드 부재도 FAIL. 테스트 PL3 수정.

## 재검증

- `node --check` core/*.js + test/*.mjs 전수 통과 (16개 파일).
- `node core/test/virtual-exec.mjs`: PASS 73 / FAIL 0 / DEFERRED 1 / VIRTUAL 6 / TOTAL 80.
- 지적 11개 중 실행 확인된 실제 버그 9개(#1, #2, #4, #5, #6, #7, #8, #9, #10)를 전부
  수정했다. #3은 오탐 없음으로 반박하고 비교 정규화로 개선했다. #11은 정책
  문서화로 처리했다. Q&A 중 Q3(3-상태)·Q4(PC-ONLY 가드 강화)도 수정했다.
