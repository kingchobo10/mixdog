# 지적 목록 (8개)

| # | 심각도 | 위치 | 요지 |
|---|---|---|---|
| 1 | 중요 | monitorWorkQueue | status 없는 항목 판정이 `queued.includes(item)`(참조 동일성)에 의존, 이중 집계 |
| 2 | 중요 | createMonitorSnapshot | 동결이 1~2단계만 — `workQueue.byStatus`, `schedules.missed[].missedRuns`, `bot` 객체, `schedules.due[]` 원소가 가변 |
| 3 | 중요 | validateMonitorSnapshot | frozen 검사가 최상위만, `workQueue:null`/`schedules:null`을 통과시킴 |
| 4 | 치명 | monitorSchedules | `windowStart`/`windowEnd` 미검증 → detectMissedRuns에 `undefined` 전달 (미확인 추측: throw) |
| 5 | 경미 | monitorCi | "기록 읽기"라 하지만 입력 배열만 받음 — 주석·API 경계가 코드로 강제되지 않음(문서상 자기모순 아님, 다만 오해 소지) |
| 6 | 중요 | monitorWorkQueue | `items`와 `running/queued`를 둘 다 주면 이중 집계 — 스펙이 "또는"인데 코드는 fallback만 |
| 7 | 경미 | monitorSchedules | `due`/`missed` 원소가 frozen 아님 + `missedRuns` 배열 참조 공유(입력 spread로 생성된 detectMissedRuns 결과를 그대로 `m.missedRuns`로 참조) |
| 8 | 경미 | createMonitorSnapshot | `bot`에 `createdAt`/`updatedAt` 등 ISO 검증 없음, `emittedAt`은 `new Date()` — 시간 소스 주입 불가로 테스트 결정성 저하(미확인 추측: MO 테스트는 통과) |

---

## 상세

### 지적 1 — monitorWorkQueue status 판정 (중요)
- 근거: `core/monitor.js` `monitorWorkQueue`. status 없는 항목의 fallback이 `queued.includes(item) ? "planned" : "working"`.
- 문제: (a) `includes`는 **참조 동일성**. 입력이 `{ queued: [{id:1}] }`만 주어지면 `items = [...running, ...queued]`이므로 같은 참조라 OK. 하지만 호출자가 `queued: [{id:1}]`, `items: [{id:1, status:"working"}]`처럼 **별도 객체**로 주면 매칭 실패 → status 없는 쪽은 `"working"`으로 오판. (b) `items`가 있고 status가 없는데 그 항목이 `queued`/`running` 어느 쪽에도 참조로 없으면 무조건 `"working"` — 큐 대기 항목이 working으로 집계됨.
- 입력 예: `monitorWorkQueue({ queued: [{id:"a"}], items: [{id:"a"}] })` → `byStatus.working = 1`, `planned = 0`. 기대는 planned=1.
- 수정안: status 없으면 (1) `queue.running.includes(item)` 먼저 확인해 `"working"`, (2) `queue.queued.includes(item)` 확인해 `"planned"`, (3) 둘 다 아니면 명시적 기본값(예: `"planned"`) 또는 `unknown` 카운터로 분리. 참조 동일성 의존을 문서화하거나 id 기반 매칭 추가.

### 지적 2 — createMonitorSnapshot 동결 불충분 (중요)
- 근거: `createMonitorSnapshot` 마지막 `Object.freeze({...snapshot, childSessions: ..., ci: ...})`.
- 문제: `Object.freeze`는 얕다.
  - `snapshot.workQueue`는 동결 안 됨 → `snap.workQueue.byStatus.planned = 999` 가능. `workQueue`가 `null`이면 통과.
  - `snapshot.schedules` 동결 안 됨 → `snap.schedules.due.push(...)`, `snap.schedules.missed[0].missedRuns.push(...)` 가능.
  - `snapshot.bot` 동결 안 됨 → `snap.bot.status = "x"` 가능.
  - `childSessions.byStatus`, `ci.byStatus`도 동결 안 됨(records/failed만 동결).
  - `schedules.missed` 배열 자체도 동결 안 됨.
- 입력 예: `const s = createMonitorSnapshot({ bot:{id:1}, schedules:[...], scheduleContext:{...} }); s.workQueue && (s.workQueue.byStatus.planned = 999);` → 성공(무예외).
- 수정안: 각 하위 섹션을 재귀적으로 동결하는 `deepFreeze` 적용. 또는 `structuredClone` 후 `deepFreeze`. 최소한 `bot`, `workQueue`(있으면), `schedules`(있으면), 각 `byStatus`, `schedules.due[i]`, `schedules.missed`, `schedules.missed[i].missedRuns`를 freeze.

### 지적 3 — validateMonitorSnapshot frozen 검사 (중요)
- 근거: `validateMonitorSnapshot`의 `if (!Object.isFrozen(snapshot))`.
- 문제:
  - `workQueue: null`(queue 미제공)을 통과 — 스펙상 허용이지만 "section 존재"만 보고 하위가 frozen인지 안 봄.
  - `schedules: null`도 통과. `schedules`가 있는데 하위가 가변이어도 최상위만 frozen이면 valid=true → 지적 2의 얕은 동결을 잡지 못함.
  - `bot: null`도 당연히 통과(허용이지만 frozen 검사 대상 아님).
  - `emittedAt`는 `isIsoString`(Date.parse)만 봄 — `"2020-13-45"` 같은 값도 환경에 따라 통과할 수 있음(미확인 추측: V8에서 `Date.parse("2020-13-45")`는 NaN이지만 파서 의존).
- 입력 예: `validateMonitorSnapshot({...frozen, workQueue: { section:"work-queue", byStatus:{planned:0,...} } })` → 최상위 frozen이면 valid=true, 하위 가변인데도 통과.
- 수정안: 섹션별 frozen 검사 추가 — `childSessions.records`/`failed`, `ci.records`/`failed`가 `Object.isFrozen`, `schedules`/`workQueue`가 있으면 최소한 그 객체도 frozen. `byStatus`도 frozen이면 더 좋음. `emittedAt`는 정규식 `^\d{4}-\d{2}-\d{2}T...Z$`로 강화.

### 지적 4 — monitorSchedules windowStart/End 미검증 (치명)
- 근거: `monitorSchedules(schedules, { nowTime, today, windowStart, windowEnd, shouldRunFn, detectMissedRunsFn })`. `detectMissedRunsFn(schedules, windowStart, windowEnd)`를 그대로 호출.
- 문제: `windowStart`/`windowEnd`가 `undefined`면 scheduler.js `detectMissedRuns`가 `parseHHMM(undefined)`에서 throw하거나 조용히 `null` 반환. 배경 설명에 "detectMissedRuns(schedules, lastCheckHHMM, nowHHMM)"라고 되어 있는데 호출부는 `windowStart, windowEnd`로 이름만 다르고 **값 검증 없음**. 호출자가 `{ nowTime, today, shouldRunFn, detectMissedRunsFn }`만 넘기면 `scheduleContext`가 non-null이라 `monitorSchedules`가 실행되고, `windowStart/windowEnd`는 `undefined` → scheduler.js 내부에서 throw. 모니터 계약("읽기 전용, 실패 시 명확한 오류")에 비추어 **모니터가 사전에 검증해야** 함.
- 입력 예: `createMonitorSnapshot({ schedules:[{id:"s1",time:"09:00"}], scheduleContext:{ nowTime:"10:00", today:"2026-12-10", shouldRunFn, detectMissedRunsFn } })` → `windowStart/windowEnd` undefined로 detectMissedRuns 호출.
- (미확인 추측) scheduler.js `parseHHMM(undefined)`가 throw하는지, 조용히 통과하는지는 코드 미제시 — 다만 어느 쪽이든 "조용히 통과"면 missed 판정이 오염되고, throw면 monitorSchedules가 스택 트레이스로 실패. 두 경우 모두 모니터 계약 위반.
- 수정안: `monitorSchedules` 진입 시 `nowTime`, `today`, `windowStart`, `windowEnd`가 `HH:MM` 형식인지 `shouldRunFn`/`detectMissedRunsFn`처럼 명시 검증 후 없으면 명확한 Error. 또는 `windowStart`/`windowEnd` 없으면 `missed = []`로 조용히 스킵하고 note에 표기 — 계약을 명문화.

### 지적 5 — monitorCi "기록 읽기" 경계 (경미)
- 근거: `monitorCi(ciRuns)` 주석 "MuseBot은 CI를 실행하지 않는다 — 기록을 읽어서 상태를 보여줄 뿐".
- 문제: 함수는 **배열을 받기만** 함 — "읽어서"의 출처(PR 상태, exec 결과)를 모니터가 가져오지 않음. 주석·note는 정확하나, "읽기"라는 표현이 "모니터가 CI 기록을 스스로 조회한다"로 오해될 수 있음. 배경 설명과 코드 경계가 코드로 강제되지 않음(문서-코드 불일치는 아니고 표현 이슈).
- 입력 예: 호출자가 `ciRuns=[]`을 넘기면 `total:0` — 실제 CI 실패가 있어도 보이지 않음. 이는 설계상 허용(호출자 책임)이지만 계약에 명시 필요.
- 수정안: note를 "caller-supplied CI run records (monitor does not fetch)"로 강화하고, 함수 JSDoc에 "출처는 호출자(PR/exec 결과 기록)이며 모니터는 조회하지 않는다" 명시.

### 지적 6 — monitorWorkQueue 이중 집계 (중요)
- 근거: `monitorWorkQueue`의 `items = Array.isArray(queue.items) ? queue.items : [...running, ...queued]`.
- 문제: `queue`에 `items`와 `running`/`queued`가 **동시에** 있으면 `items`만 사용. `running.length`/`queued.length`는 그대로 보고되지만 `total`은 `items.length` — 세 수치가 서로 불일치할 수 있음(합 ≠ total). 스펙 주석은 "또는"이지만 코드는 우선순위 fallback.
- 입력 예: `monitorWorkQueue({ running:[{status:"working"}], queued:[{status:"planned"}], items:[{status:"done"}] })` → `total=1`, `running=1`, `queued=1` — `total ≠ running+queued`, byStatus는 done만 카운트.
- 수정안: `items`와 `running/queued` 동시 제공 시 명시적 Error(계약 위반) 또는 `items` 우선임을 문서화하고 `total`을 `Math.max(items.length, running.length+queued.length)`가 아닌 **items 기준임을 note에 표기**. 개인적으론 동시 제공 시 Error가 안전.

### 지적 7 — monitorSchedules due/missed 원소 가변 + missedRuns 참조 공유 (경미)
- 근거: `monitorSchedules` 반환 `due`, `missed`.
- 문제: `due.push({id, task, time})` — 원소 가변. `missed.map(m => ({ id, task, missedRuns: m.missedRuns ?? [] }))` — `m.missedRuns`가 **입력 스케줄 객체의 배열 참조**를 그대로 전달(spread 결과에서 온 것). `detectMissedRuns`가 `{...schedule, missedRuns}`로 새 배열을 만들더라도, 이후 호출자가 `snap.schedules.missed[0].missedRuns.push(...)` 하면 원본과 공유될 수 있음(미확인 추측: detectMissedRuns 구현 미제시).
- 입력 예: `const m = monitorSchedules([{id:"s", missedRuns:[]}], {...}); m.missed[0].missedRuns.push("x")`.
- 수정안: `missedRuns: [...(m.missedRuns ?? [])]`로 복사, `due`/`missed` 원소도 freeze(지적 2와 통합).

### 지적 8 — bot 필드 검증 및 emittedAt 결정성 (경미)
- 근거: `createMonitorSnapshot`의 `bot` 매핑, `emittedAt: new Date().toISOString()`.
- 문제: `bot.lastActivityAt` ISO 검증 없음 — 잘못된 문자열도 그대로 스냅샷에 실림(`validateMonitorSnapshot`은 bot 하위 미검사). `emittedAt`는 시간 소스 주입 불가 → 테스트에서 시각 고정 불가(MO 테스트가 통과했다는 진술과 상충 없음, 다만 결정성 저하).
- (미확인 추측) MO1~MO6이 `emittedAt`을 정규식/범위로만 검증해 통과했을 가능성.
- 수정안: `bot.lastActivityAt`가 있으면 `isIsoString` 검증(아니면 `null` 또는 Error — 계약 선택). `createMonitorSnapshot`에 `now = () => new Date()` 옵션 주입 허용.

---

## 질문 요약 답

1. **status 판정 부정확** — 참조 동일성 의존, items/running/queued 이중 집계 시 total≠합. (지적 1·6)
2. **동결 불충분** — byStatus, missed[].missedRuns, bot, due 원소 가변. (지적 2·7)
3. **frozen 검사는 최상위만**, `null` 섹션 통과 — 하위 가변 미탐지. (지적 3)
4. **windowStart/End 없으면 그대로 detectMissedRuns에 전달** — throw 또는 조용 통과(미확인 추측). 모니터가 사전 검증해야. (지적 4)
5. **경계는 코드에 약하게 드러남** — 주석은 정확하나 함수는 배열만 받음. 오해 소지, 계약 명문화 필요. (지적 5)