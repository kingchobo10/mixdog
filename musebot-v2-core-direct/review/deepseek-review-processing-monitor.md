# DeepSeek 모니터 리뷰 지적 처리 기록 — 실행 검증 결과 (MuseBot v2.2)

- 리뷰: `review/deepseek-review-result-monitor.md` (모델
  pqhaz/DeepSeek-V4.1-Flash-1017-heretic, NanoGPT 경유).
  실측: 입력 3,903 / 출력 3,506 / 총 7,409토큰, 비용 $0,
  finish_reason: stop (잘림 없음).
- 원칙: 리뷰 지적은 실행 결과로 검증하고, 추측은 실행으로 반박한다.
- 검증 스크립트(실행): monitorWorkQueue #1/#6, createMonitorSnapshot #2,
  parseHHMM/monitorSchedules #4를 Node로 직접 돌려 확인했다.

| # | 심각도 | 지적 | 검증 | 처리 |
|---|---|---|---|---|
| 1 | 중요 | monitorWorkQueue status 판정이 참조 동일성에 의존, 대기 항목이 working으로 오판 | 실행 확인: `{queued:[{id:"a"}], items:[{id:"a"}]}` → working=1, planned=0 (버그 맞음) | 수정. status 없는 항목은 FAIL. 참조 동일성으로 소속을 추측하지 않는다. 테스트 MO7에 반례 추가 |
| 2 | 중요 | createMonitorSnapshot 동결이 얕음 — bot, workQueue.byStatus, schedules.due 원소 가변 | 실행 확인: `snap.bot.status = "x"` 성공 (버그 맞음) | 수정. deepFreeze() 재귀 동결. 테스트 MO7에 동결 단언 추가 |
| 3 | 중요 | validateMonitorSnapshot frozen 검사가 최상위만, null 섹션 통과 | 코드 대조 확인 (구멍 맞음) | 수정. isDeepFrozen() 재귀 검사 + emittedAt 정규식 강화. 얕게 동결된 스냅샷은 FAIL (테스트 MO7) |
| 4 | 치명 | monitorSchedules windowStart/End 미검증 → detectMissedRuns에 undefined 전달 | 실행 확인: parseHHMM(undefined)는 throw한다 ("time must be HH:MM"). 모니터가 사전 검증하지 않으면 스케줄러의 스택 트레이스로 실패한다 (계약 위반 맞음) | 수정. nowTime/today/windowStart/windowEnd를 모니터가 먼저 검증 (HH:MM + YYYY-MM-DD + 범위). 테스트 MO7에 반례 추가 |
| 5 | 경미 | monitorCi "기록 읽기" 경계 — 함수는 배열만 받음, 오해 소지 | 코드 대조 확인 (표현 이슈 맞음) | 수정. note를 "caller-supplied CI run records (monitor does not fetch)"로 강화하고, 호출자 책임을 주석에 명시 |
| 6 | 중요 | monitorWorkQueue items+running/queued 동시 제공 시 이중 집계 | 실행 확인: total=1, running=1, queued=1 (버그 맞음) | 수정. 두 형태 동시 제공 시 계약 위반 FAIL. 테스트 MO7에 반례 추가 |
| 7 | 경미 | monitorSchedules due/missed 원소 가변 + missedRuns 참조 공유 | 코드 대조 확인 — detectMissedRuns는 missedRuns를 새 배열로 만들지만, 모니터가 그 참조를 그대로 넘기면 스냅샷 밖에서 바뀔 수 있다 (부분 확인) | 수정. missedRuns를 복사([...])하고, deepFreeze로 전체 동결. 테스트 MO7 |
| 8 | 경미 | bot 필드 검증 없음 + emittedAt 시간 소스 주입 불가 | 코드 대조 확인 (맞음) | 수정. bot.lastActivityAt가 있으면 ISO 검증, 아니면 FAIL. createMonitorSnapshot에 now 옵션 주입 (Date/ISO/함수). 테스트 MO7에서 고정 시각으로 검증 |

## 재검증

- `node --check` core/*.js + test/*.mjs 전수 통과 (17개 파일).
- `node core/test/virtual-exec.mjs`: PASS 80 / FAIL 0 / DEFERRED 1 / VIRTUAL 6 / TOTAL 87.
- 지적 8개 전부 수정했다. 수정 중 실패 2건(MO7 테스트 기대 문구
  불일치 — shouldRunFn 변수명 오기 1건, 큐 계약 에러 문구 1건)을 확인하고
  고쳐 재검증했다. 숨기지 않는다.
