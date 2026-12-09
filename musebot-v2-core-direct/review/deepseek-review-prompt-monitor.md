# DeepSeek 코드 리뷰 요청 — MuseBot 모니터 모듈 (v2.2 추가 지시)

당신은 코드 리뷰어다. 추측하지 말고, 아래 코드를 읽고 실행 가능한 결함만 지적하라.
지적마다 번호, 심각도(치명/중요/경미), 근거(파일명+함수명+구체적 입력 예시), 수정안을 적어라.
실행으로 확인되지 않은 추측은 "미확인 추측"으로 표시하라.

## 배경 (설계 요약, 코드가 아니다)
- MuseBot은 믹스독 코어 위의 지시·편의성 계층이다. 실행은 코어가 한다.
  모니터는 읽기 전용이다: 아무것도 실행하지 않고, 아무것도 쓰지 않으며,
  ~/.mixdog/data에 쓰지 않고, 락을 잡지 않는다. 스냅샷은 호출 시점의 값이다
  ("실시간 스트림"이 아니라 "호출 시점의 읽기 전용 스냅샷").
- 감시 대상 5개: 작업 큐·로그, 자식 세션 진행, CI, 스케줄, 봇 상태.
- CI: MuseBot은 CI를 실행하지 않는다. CI 실행 기록을 읽어서 상태를 보여줄 뿐이다.
  CI 제공자 API 실시간 연동은 v2 범위가 아니며 PC 적용 시 확인한다.
- 스케줄: 판정 로직(shouldRun/detectMissedRuns)은 scheduler.js를 재사용한다.
  모니터는 스케줄을 만들거나 실행하지 않는다.
- CI 실패가 Needs You 결정을 자동 생성하지 않는다. 조건 기반 트리거는 v2.1에서
  보류(S3)됐기 때문이다. 실패는 스냅샷의 failed 목록에만 담긴다.
- scheduler.js의 detectMissedRuns(schedules, lastCheckHHMM, nowHHMM)는
  missed 항목으로 전체 스케줄 객체를 spread한 뒤 missedRuns 배열을 붙여서 반환한다.
  shouldRun(schedule, nowHHMM, today)는 enabled가 false면 false를 반환한다.
- 가상실행 테스트 MO1~MO6이 PASS했다 (전체 PASS 79 / FAIL 0 / TOTAL 86).

## 검토 대상 — core/monitor.js (전문)
```js
// Internal progress monitor — MuseBot v2.2 (주인님 추가 지시 2026-12-10).
//
// "물론 뮤즈봇은 내부의 모든 진행사항을 전부 감시할 수 있어야 한다.
//  작업 큐·로그, 자식 세션 진행, CI, 스케줄까지 내부 진행사항 전부를
//  감시할 수 있게 설계해라."
//
// 설계 원칙 — 감시는 읽기 전용이다:
//   - 모니터는 아무것도 실행하지 않는다. 코딩·파일 편집·터미널·Git·
//     CI 실행을 하지 않는다. 실행은 코어가 한다 (R-C1~R-C3, 역할 정정:
//     제어는 편의성·지시 계층, 실행은 코어).
//   - 모니터는 아무것도 쓰지 않는다. ~/.mixdog/data에 쓰지 않고,
//     단일 작성자 락을 잡지 않으며, 스케줄·큐·세션을 변경하지 않는다.
//     Manifest emit과 같은 읽기 전용 스냅샷이다 (Fix C와 같은 형태).
//   - 모니터는 기존 기록을 읽는다. 오케스트레이터의 자식 세션 기록,
//     원격 명령 seen 레지스트리, 스케줄러의 due/missed 판정, PR·CI
//     실행 기록이 이미 있는 것을 모아서 스냅샷으로 만든다.
//     새 IPC, 새 백그라운드 감시 엔진, 새 폴링 루프는 만들지 않는다.
//     스냅샷은 요청 시점(호출 시점)의 값이다. "실시간 스트림"이 아니라
//     "호출 시점의 읽기 전용 스냅샷"이다 — 이 차이를 숨기지 않는다.
//   - CI: MuseBot은 CI를 실행하지 않는다. CI 실행 기록(PR·CI 실행
//     결과)을 읽어서 상태를 보여줄 뿐이다. CI 제공자 API와 실시간
//     연동은 v2 범위가 아니다. CI 실행 기록이 어떤 경로로 들어오는지
//     (PR 상태, exec 결과)는 PC 적용 시 확인해야 하며, 그 전까지
//     CI 감시는 "기록 형태"로만 검증한다 (VIRTUAL과 같은 취급).
//     CI 실패를 Needs You 결정으로 자동 전환하는 것은 조건 기반
//     트리거(S3 보류)와 같으므로 v2.1에서 보류된 항목이다. 모니터는
//     실패 목록을 스냅샷에 담을 뿐, 자동으로 결정을 만들지 않는다.
//     사용자가 스냅샷을 보고 Needs You에서 직접 결정한다.
//   - 스케줄: 스케줄러는 디스패처만 한다 (R-C1 주의). 모니터는
//     스케줄의 due/missed/ran 상태를 읽을 뿐, 스케줄을 만들거나
//     실행하지 않는다. 스케줄 생성·삭제는 기존 scheduler.js가 한다.

export const MONITOR_SECTIONS = ["work-queue", "child-sessions", "ci", "schedules", "bot"];

export const CI_RUN_STATUSES = ["queued", "running", "passed", "failed", "cancelled"];
export const CHILD_SESSION_STATUSES = ["planned", "working", "reviewing", "done", "failed"];

function isIsoString(v) {
  return typeof v === "string" && !Number.isNaN(Date.parse(v));
}

// ---------------------------------------------------------------- 작업 큐·로그
// 큐 기록 형태: { running: [...], queued: [...] } (enqueueChildSessions
// 반환 형태) 또는 { items: [...] } (각 항목에 status 포함).
// 로그는 "기록"이다 — 모니터는 로그를 쓰지 않고 읽어서 집계만 한다.
export function monitorWorkQueue(queue) {
  if (queue == null || typeof queue !== "object") {
    throw new Error("monitor: work queue record is required");
  }
  const running = Array.isArray(queue.running) ? queue.running : [];
  const queued = Array.isArray(queue.queued) ? queue.queued : [];
  const items = Array.isArray(queue.items) ? queue.items : [...running, ...queued];
  const byStatus = { planned: 0, working: 0, reviewing: 0, done: 0, failed: 0 };
  for (const item of items) {
    const status = item?.status ?? (queued.includes(item) ? "planned" : "working");
    if (status in byStatus) byStatus[status] += 1;
  }
  return {
    section: "work-queue",
    total: items.length,
    running: running.length,
    queued: queued.length,
    byStatus,
    // 로그는 읽은 기록의 요약이다. 모니터가 로그를 새로 쓰지 않는다.
    logSummary: {
      entries: items.length,
      failed: byStatus.failed,
      note: "read-only summary of existing queue/log records; the monitor writes no log",
    },
  };
}

// ---------------------------------------------------------------- 자식 세션 진행
// 자식 세션 기록 형태: childSessionRecord() — { id, title, status,
// prUrl, testResult }. 모니터는 상태를 집계하고, 실패한 것만 따로
// 담는다 (retryFailedOnly와 같은 기준). 재시도는 모니터가 하지 않는다.
export function monitorChildSessions(sessions) {
  if (!Array.isArray(sessions)) {
    throw new Error("monitor: child sessions must be an array");
  }
  const byStatus = { planned: 0, working: 0, reviewing: 0, done: 0, failed: 0 };
  const failed = [];
  const records = sessions.map((s) => {
    if (!s || typeof s !== "object") throw new Error("monitor: child session record must be an object");
    if (!CHILD_SESSION_STATUSES.includes(s.status)) {
      throw new Error(`monitor: unknown child session status: ${String(s.status)}`);
    }
    byStatus[s.status] += 1;
    if (s.status === "failed") failed.push({ id: s.id ?? null, title: s.title ?? null, prUrl: s.prUrl ?? null, testResult: s.testResult ?? null });
    return { id: s.id ?? null, title: s.title ?? null, status: s.status, prUrl: s.prUrl ?? null, testResult: s.testResult ?? null };
  });
  return { section: "child-sessions", total: records.length, byStatus, failed, records };
}

// ---------------------------------------------------------------- CI
// CI 실행 기록 형태: { id, status, prUrl?, startedAt?, finishedAt? }.
// status는 CI_RUN_STATUSES 6개 중 하나만 허용한다.
// MuseBot은 CI를 실행하지 않는다 — 기록을 읽어서 상태를 보여줄 뿐이다.
// CI 제공자 API 실시간 연동은 v2 범위가 아니며, PC 적용 시 확인한다.
export function monitorCi(ciRuns) {
  if (!Array.isArray(ciRuns)) {
    throw new Error("monitor: CI runs must be an array");
  }
  const byStatus = { queued: 0, running: 0, passed: 0, failed: 0, cancelled: 0 };
  const failed = [];
  const records = ciRuns.map((r) => {
    if (!r || typeof r !== "object") throw new Error("monitor: CI run record must be an object");
    if (!CI_RUN_STATUSES.includes(r.status)) {
      throw new Error(`monitor: unknown CI run status: ${String(r.status)}`);
    }
    byStatus[r.status] += 1;
    if (r.status === "failed") failed.push({ id: r.id ?? null, prUrl: r.prUrl ?? null });
    return {
      id: r.id ?? null,
      status: r.status,
      prUrl: r.prUrl ?? null,
      startedAt: r.startedAt ?? null,
      finishedAt: r.finishedAt ?? null,
    };
  });
  return {
    section: "ci",
    total: records.length,
    byStatus,
    failed,
    records,
    note: "read-only: CI runs are observed from existing PR/CI records; MuseBot does not run CI and has no live CI-provider connection in v2",
  };
}

// ---------------------------------------------------------------- 스케줄
// 스케줄 기록 형태: scheduler.js의 createSchedule() 결과.
// 모니터는 due/missed/ran 상태를 읽을 뿐, 스케줄을 만들거나 실행하지
// 않는다. due 판정은 scheduler.js의 shouldRun, missed 판정은
// detectMissedRuns를 그대로 쓴다 (판정 로직 재구현 금지).
export function monitorSchedules(schedules, { nowTime, today, windowStart, windowEnd, shouldRunFn, detectMissedRunsFn } = {}) {
  if (!Array.isArray(schedules)) {
    throw new Error("monitor: schedules must be an array");
  }
  if (typeof shouldRunFn !== "function" || typeof detectMissedRunsFn !== "function") {
    throw new Error("monitor: schedule monitoring must reuse scheduler.js shouldRun/detectMissedRuns (판정 로직 재구현 금지)");
  }
  const due = [];
  const missed = detectMissedRunsFn(schedules, windowStart, windowEnd);
  for (const s of schedules) {
    if (!s || typeof s !== "object" || !s.id) throw new Error("monitor: schedule record needs an id");
    if (shouldRunFn(s, nowTime, today)) due.push({ id: s.id, task: s.task ?? null, time: s.time ?? null });
  }
  return {
    section: "schedules",
    total: schedules.length,
    due,
    missed: missed.map((m) => ({ id: m.id ?? null, task: m.task ?? null, missedRuns: m.missedRuns ?? [] })),
    note: "read-only: due/missed are read from scheduler.js judgements; the monitor creates or runs no schedule",
  };
}

// ---------------------------------------------------------------- 전체 스냅샷
// 모든 내부 진행사항을 한 번에 담은 읽기 전용 스냅샷.
// 입력은 변경하지 않고, 결과는 frozen(동결)이다.
// emittedAt이 스냅샷 시점이다. "실시간 스트림"이 아니라 호출 시점의
// 스냅샷임을 숨기지 않는다.
export function createMonitorSnapshot({ bot = null, queue = null, childSessions = [], ciRuns = [], schedules = [], scheduleContext = null } = {}) {
  const snapshot = {
    schemaVersion: 1,
    emittedAt: new Date().toISOString(),
    kind: "monitor-snapshot",
    bot: bot == null ? null : {
      id: bot.id ?? null,
      goal: bot.goal ?? null,
      status: bot.status ?? null,
      lastActivityAt: bot.lastActivityAt ?? null,
      autoResume: bot.autoResume ?? null,
    },
    workQueue: queue == null ? null : monitorWorkQueue(queue),
    childSessions: monitorChildSessions(childSessions),
    ci: monitorCi(ciRuns),
    schedules: scheduleContext == null ? null : monitorSchedules(schedules, scheduleContext),
  };
  return Object.freeze({
    ...snapshot,
    childSessions: Object.freeze({ ...snapshot.childSessions, records: Object.freeze([...snapshot.childSessions.records]), failed: Object.freeze([...snapshot.childSessions.failed]) }),
    ci: Object.freeze({ ...snapshot.ci, records: Object.freeze([...snapshot.ci.records]), failed: Object.freeze([...snapshot.ci.failed]) }),
  });
}

export function validateMonitorSnapshot(snapshot) {
  const errors = [];
  if (!snapshot || typeof snapshot !== "object") return { valid: false, errors: ["snapshot must be an object"] };
  if (snapshot.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (!isIsoString(snapshot.emittedAt)) errors.push("emittedAt must be an ISO 8601 string");
  if (snapshot.kind !== "monitor-snapshot") errors.push("kind must be monitor-snapshot");
  for (const section of ["workQueue", "childSessions", "ci", "schedules"]) {
    if (!(section in snapshot)) errors.push(`missing section: ${section}`);
  }
  if (!Object.isFrozen(snapshot)) errors.push("snapshot must be frozen (read-only)");
  return { valid: errors.length === 0, errors };
}

```

## 질문
1. monitorWorkQueue에서 status가 없는 항목의 판정이 맞는가? (queued.includes(item)
   객체 동일성 의존, running/queued와 items가 따로 주어졌을 때 이중 집계 여부)
2. createMonitorSnapshot의 동결이 충분한가? (중첩 객체 — workQueue.byStatus,
   schedules.missed[].missedRuns, bot 객체 — 가 변경 가능한 채로 남아 있는가)
3. validateMonitorSnapshot이 frozen이 아닌 스냅샷을 잡는가? workQueue/childSessions/
   ci/schedules 중 하나가 null이면 어떻게 되는가?
4. monitorSchedules에서 windowStart/windowEnd가 없으면 어떻게 되는가?
   (detectMissedRuns가 parseHHMM(undefined)로 throw하는가, 아니면 조용히 통과하는가)
5. monitorCi의 "기록 읽기" 주장과 실제 코드가 모순되지 않는가? (이 모듈은 기록을
   받는 것이지, CI 제공자에서 가져오는 것이 아니다 — 그 경계가 코드에 드러나는가)
6. 그 외 치명/중요 결함을 전부 적어라. 각 지적에 수정안을 붙여라.

출력 형식: 먼저 "지적 N개" 목록, 그 다음 각 지적 상세. 추측은 "미확인 추측"으로 표시.
답은 8000토큰 안에 끝내라. 요약표가 잘리면 안 되니, 지적 목록을 먼저 쓰고 상세를 간결하게 써라.
