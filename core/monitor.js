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

import { parseHHMM } from "./scheduler.js";

export const MONITOR_SECTIONS = ["work-queue", "child-sessions", "ci", "schedules", "bot"];

export const CI_RUN_STATUSES = ["queued", "running", "passed", "failed", "cancelled"];
export const CHILD_SESSION_STATUSES = ["planned", "working", "reviewing", "done", "failed"];

function isIsoString(v) {
  return typeof v === "string" && !Number.isNaN(Date.parse(v));
}

// 재귀 동결 (DeepSeek 모니터 리뷰 #2). Object.freeze는 얕으므로,
// 스냅샷 전체를 재귀적으로 동결한다. 동결되지 않은 하위 객체가
// 남아 있으면 "읽기 전용 스냅샷" 주장이 거짓이 된다.
export function deepFreeze(value) {
  if (value == null || typeof value !== "object") return value;
  for (const v of Object.values(value)) deepFreeze(v);
  return Object.freeze(value);
}

function isDeepFrozen(value, seen = new Set()) {
  if (value == null || typeof value !== "object") return true;
  if (seen.has(value)) return true;
  seen.add(value);
  if (!Object.isFrozen(value)) return false;
  return Object.values(value).every((v) => isDeepFrozen(v, seen));
}

// ---------------------------------------------------------------- 작업 큐·로그
// 큐 기록 형태: { running: [...], queued: [...] } (enqueueChildSessions
// 반환 형태) 또는 { items: [...] } (각 항목에 status 포함).
// 두 형태를 동시에 주면 계약 위반으로 FAIL이다 (DeepSeek 모니터 리뷰
// #6: items만 쓰면서 running/queued 길이를 따로 보고하면 total과
// 합이 불일치한다). 항목의 status가 없으면 FAIL이다 — 참조 동일성으로
// running/queued 소속을 추측하지 않는다 (DeepSeek 모니터 리뷰 #1:
// 별도 객체로 주면 매칭이 실패해 대기 항목이 working으로 오판됐다).
// 빈 배열은 "없음"으로 본다 (R3-48, 의도된 규칙): { items, running: [],
// queued: [] }는 items 형태이며 throw하지 않는다. B-12는 이 점을
// 지적했지만, 빈 배열을 "있음"으로 바꾸면 R3-48이 정한 의도와
// 어긋나므로 동작은 바꾸지 않고 규칙을 여기에 명시한다.
// 로그는 "기록"이다 — 모니터는 로그를 쓰지 않고 읽어서 집계만 한다.
export function monitorWorkQueue(queue) {
  if (queue == null || typeof queue !== "object") {
    throw new Error("monitor: work queue record is required");
  }
  const hasItems = Array.isArray(queue.items);
  const hasRunningQueued = (Array.isArray(queue.running) && queue.running.length > 0)
    || (Array.isArray(queue.queued) && queue.queued.length > 0);
  if (hasItems && hasRunningQueued) {
    throw new Error("monitor: work queue must be given as either { running, queued } or { items }, not both (동시 제공 시 total과 합이 불일치한다)");
  }
  const running = Array.isArray(queue.running) ? queue.running : [];
  const queued = Array.isArray(queue.queued) ? queue.queued : [];
  const items = hasItems ? queue.items : [...running, ...queued];
  const byStatus = { planned: 0, working: 0, reviewing: 0, done: 0, failed: 0 };
  for (const item of items) {
    if (!item || typeof item !== "object" || !CHILD_SESSION_STATUSES.includes(item.status)) {
      throw new Error(`monitor: work queue item needs a valid status (planned|working|reviewing|done|failed), got: ${String(item?.status)}`);
    }
    byStatus[item.status] += 1;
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
// status는 CI_RUN_STATUSES 5개 중 하나만 허용한다 (B-9 fix: the old
// comment said 6, the list has 5 — queued, running, passed, failed,
// cancelled).
// MuseBot은 CI를 실행하지 않는다 — 기록을 읽어서 상태를 보여줄 뿐이다.
// "읽는다"의 정확한 의미: 이 함수는 호출자가 넘긴 CI 실행 기록 배열
// (caller-supplied CI run records, PR/exec 결과 기록)을 받아서 집계할
// 뿐, CI 제공자에서 직접 조회(fetch)하지 않는다. 호출자가 빈 배열을
// 넘기면 total:0이다 — 실제 CI 실패가 있어도 보이지 않는다. 이는
// 설계상 허용(호출자 책임)이며, 모니터가 CI를 조회한다는 오해를
// 막기 위해 note에 명시한다 (DeepSeek 모니터 리뷰 #5).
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
    note: "read-only: caller-supplied CI run records (monitor does not fetch from any CI provider); MuseBot does not run CI and has no live CI-provider connection in v2",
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
  // 시간 인자는 모니터가 먼저 검증한다 (DeepSeek 모니터 리뷰 #4).
  // windowStart/windowEnd가 없으면 scheduler.js의 parseHHMM이 스택
  // 트레이스로 실패한다. 모니터 계약상 명확한 오류를 먼저 던진다.
  // today는 YYYY-MM-DD, 나머지는 HH:MM 형식이어야 한다.
  for (const [name, value, pattern] of [
    ["nowTime", nowTime, /^\d{2}:\d{2}$/],
    ["windowStart", windowStart, /^\d{2}:\d{2}$/],
    ["windowEnd", windowEnd, /^\d{2}:\d{2}$/],
  ]) {
    if (typeof value !== "string" || !pattern.test(value)) {
      throw new Error(`monitor: ${name} must be HH:MM (got: ${String(value)})`);
    }
    parseHHMM(value); // 범위 검증 (h≤23, m≤59)
  }
  if (typeof today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error(`monitor: today must be YYYY-MM-DD (got: ${String(today)})`);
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
    // missedRuns 배열은 복사한다 (DeepSeek 모니터 리뷰 #7). 입력 스케줄
    // 객체의 배열 참조를 그대로 넘기면 스냅샷 밖에서 바뀔 수 있다.
    missed: missed.map((m) => ({ id: m.id ?? null, task: m.task ?? null, missedRuns: [...(m.missedRuns ?? [])] })),
    note: "read-only: due/missed are read from scheduler.js judgements; the monitor creates or runs no schedule",
  };
}

// ---------------------------------------------------------------- 전체 스냅샷
// 모든 내부 진행사항을 한 번에 담은 읽기 전용 스냅샷.
// 입력은 변경하지 않고, 결과는 deepFreeze로 재귀 동결한다
// (DeepSeek 모니터 리뷰 #2: 얕은 freeze로는 bot, workQueue.byStatus,
// schedules.due/missed 원소가 가변으로 남았다).
// emittedAt이 스냅샷 시점이다. "실시간 스트림"이 아니라 호출 시점의
// 스냅샷임을 숨기지 않는다.
// now 옵션 (DeepSeek 모니터 리뷰 #8): 테스트 결정성을 위해 시간 소스를
// 주입할 수 있다. now는 Date, ISO 문자열, 또는 Date를 반환하는 함수.
// 기본값은 현재 시각이다.
export function createMonitorSnapshot({ bot = null, queue = null, childSessions = [], ciRuns = [], schedules = [], scheduleContext = null, now = null } = {}) {
  const nowValue = now == null ? new Date() : (typeof now === "function" ? now() : now);
  const emittedAt = nowValue instanceof Date ? nowValue.toISOString() : String(nowValue);
  if (!isIsoString(emittedAt)) {
    throw new Error(`monitor: emittedAt must be an ISO 8601 string (got: ${String(emittedAt)})`);
  }
  // bot.lastActivityAt가 있으면 ISO 형식이어야 한다 (DeepSeek 모니터
  // 리뷰 #8). 잘못된 문자열을 스냅샷에 그대로 실지 않는다.
  if (bot != null && bot.lastActivityAt != null && !isIsoString(bot.lastActivityAt)) {
    throw new Error(`monitor: bot.lastActivityAt must be an ISO 8601 string (got: ${String(bot.lastActivityAt)})`);
  }
  const snapshot = {
    schemaVersion: 1,
    emittedAt,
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
  return deepFreeze(snapshot);
}

export function validateMonitorSnapshot(snapshot) {
  const errors = [];
  if (!snapshot || typeof snapshot !== "object") return { valid: false, errors: ["snapshot must be an object"] };
  if (snapshot.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (typeof snapshot.emittedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(snapshot.emittedAt)) {
    errors.push("emittedAt must be an ISO 8601 UTC string");
  }
  if (snapshot.kind !== "monitor-snapshot") errors.push("kind must be monitor-snapshot");
  for (const section of ["workQueue", "childSessions", "ci", "schedules"]) {
    if (!(section in snapshot)) errors.push(`missing section: ${section}`);
  }
  if (!Object.isFrozen(snapshot)) errors.push("snapshot must be frozen (read-only)");
  // 하위 섹션도 재귀 동결돼 있어야 한다 (DeepSeek 모니터 리뷰 #3).
  // 최상위만 frozen이면 얕은 동결을 잡지 못한다. null 섹션은 허용한다.
  if (!isDeepFrozen(snapshot)) errors.push("snapshot must be deeply frozen (all nested sections read-only)");
  return { valid: errors.length === 0, errors };
}
