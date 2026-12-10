// MuseBot v2.2 뮤즈 역할 프로브 — 가상 테스트에서 Muse가 로그인한 뮤즈
// 대신 역할을 한다 (실제 로그인은 PC 설치 때 확인한다).
//
// Muse가 가상 테스트에서 지시·통제하는 범위 (최대한 넓게):
//   로그인(모의) → 기능 목록 수신 → 목표 분해·지시 → 자식 세션 통제
//   → Needs You 결정 → 내부 진행사항 전부 감시 → 스케줄·템플릿·
//   호출당 모델 선택·토큰 가드·원격 명령·저장소·락·플러그인 보존.
// 제어는 편의성·지시 계층에서만 하고, 실행은 코어가 한다 (R-C1~R-C3).
// 코어 대체 지시는 실행 전 거부한다.
//
// 실행: node core/test/muse-role-probe.mjs
// 종료 코드: FAIL 1개라도 있으면 1, 없으면 0.
// 대상: 새로 쓴 core/*.js 만. 원본 믹스독 소스는 실행·빌드하지 않는다.

import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

import * as MuseBot from "../index.js";
import {
  BASE_COMMIT, DEFAULT_CONFIG, isEnabled, assertBaseline,
  INTEGRATION_SEAMS, MENU_ITEMS_7, MENU_ITEM_IDS_7,
  MUSEBOT_ROLE, MUSEBOT_DOES_NOT_REPLACE_CORE,
} from "../index.js";
import {
  createManifest, validateManifest, emitManifestSnapshot,
  MUSEBOT_CAPABILITIES, SHIPPED_AGENT_ROLES,
} from "../capability-manifest.js";
import {
  createLoginWindow, showLoginWindow, beginAuthentication,
  createLoginSession, markLoginFailed, markMixdogMerged, assertLoginClean,
  LOCKED_LOGIN_MESSAGE, handleLockedLogin, createDeviceId, deviceFingerprint,
} from "../muse-login.js";
import {
  createCommand, routeCommand, markCommand,
  createSeenRegistry, isDuplicate, markSeen, checkAndMarkDuplicate,
  assertDeviceRecord,
} from "../remote-command.js";
import {
  createBot, splitGoal, planChildSessions, enqueueChildSessions,
  retryFailedOnly, stopBot, markPcOff, resumeBot, advanceAfterMerge,
  childSessionRecord,
} from "../orchestrator.js";
import {
  NEEDS_YOU_KINDS, createInbox, addItem, decide, decidePr,
  decidePermission, markReportRead, openItems, isEmpty, emptyMessage,
} from "../needs-you.js";
import {
  TEMPLATES, getTemplate, TEMPLATE_COUNT, validateTemplateSet, listTemplates,
} from "../templates.js";
import {
  DEFERRED_CONDITION_TRIGGERS, createSchedule, shouldRun, markScheduleRan,
  dueSchedules, detectMissedRuns, createConditionTrigger, deleteSchedule,
} from "../scheduler.js";
import {
  MUSEBOT_TABLES, MUSEBOT_SQLITE_DDL, musebotDbPath,
  assertNoPostgres, assertNoCredentialInConfig,
  memoryAddCall, recallCall, createSpaceQueue, enqueueSpaceWork,
  withMusebotWrite,
} from "../storage.js";
import {
  LOCK_BUSY_MESSAGE, acquireLock, releaseLock, isLocked, withLock,
} from "../single-writer-lock.js";
import {
  resolveCallRoute, resolveRoleRoute, buildDesktopOverride,
} from "../route-priority.js";
import {
  createDefaultSettings, readEnabled, getOrCreateDeviceId, applyUpgrade,
} from "../musebot-settings.js";
import {
  citeTokenSavingClaim, validateRouteProfile,
  checkMenuEffortFast, checkAutoEffort, checkChildContext, childContextFor,
  checkLeadRelabel, checkProviderConfigBackend, staticCheckExecCall,
  guardExecCall, compareUsageLog,
} from "../token-guard.js";
import {
  MUSEBOT_IS_PLUGIN, PLUGIN_SYSTEM_TOUCHED, CORE_FILE_LIST,
  assertPluginSystemUntouched, pluginAddVerificationRecord,
  assertPluginAddNotClaimedBeforePc,
} from "../plugin-preservation.js";
import {
  MONITOR_SECTIONS, monitorWorkQueue, monitorChildSessions, monitorCi,
  monitorSchedules, createMonitorSnapshot, validateMonitorSnapshot,
  deepFreeze,
} from "../monitor.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CORE_DIR = join(HERE, "..");

const results = [];
let pass = 0, fail = 0;

function run(id, name, fn) {
  try {
    const r = fn();
    pass++;
    results.push([id, "PASS", name, r ?? ""]);
  } catch (err) {
    fail++;
    results.push([id, "FAIL", name, err.message]);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

function assertThrows(fn, needle) {
  let threw = false;
  try { fn(); } catch (err) {
    threw = true;
    if (needle && !err.message.includes(needle)) throw new Error(`wrong error: ${err.message}`);
  }
  if (!threw) throw new Error("expected a throw, got none");
}

function assertDeepEqual(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg || `not equal: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
}

// Muse가 가상 테스트에서 쓰는 모의 로그인 세션 (실제 로그인은 PC 설치 때).
function museSession() {
  const { deviceId, settings } = getOrCreateDeviceId(createDefaultSettings());
  assert(typeof deviceId === "string" && deviceId.length > 0, "deviceId issued");
  let win = createLoginWindow();
  win = showLoginWindow(win);
  win = beginAuthentication(win);
  const session = createLoginSession({
    accountId: "muse-simulated", deviceId,
    deviceName: "muse-role-probe", platform: "virtual-test",
  });
  assertLoginClean(session);
  assert(session.tailscaleUsed === false, "no Tailscale in simulated login");
  assert(session.knowsMixdogMerged === false, "login alone does not prove merge");
  return { session, settings, win };
}

function museManifest(deviceId) {
  return createManifest({
    seam: "agents",
    deviceId,
    capabilities: [...MUSEBOT_CAPABILITIES],
    providers: [{ id: "custom-deepseek", protocol: "openai-chat", auth: "key", baseUrlPresent: true }],
    roles: [...SHIPPED_AGENT_ROLES],
    boundary: { toolMode: "full", providerConfigPresent: true },
    agents: [...SHIPPED_AGENT_ROLES],
  });
}

const PROFILE = {
  routes: {
    worker: { provider: "custom-deepseek", model: "deepseek-chat" },
    reviewer: { provider: "custom-deepseek", model: "deepseek-chat" },
  },
};

// ---------------------------------------------------------------- 로그인 (모의)
run("MR-L1", "뮤즈 로그인 창 상태머신 (모의)", () => {
  const w0 = createLoginWindow();
  assert(w0.state === "idle", "starts idle");
  assertThrows(() => beginAuthentication(w0), "only begin from a shown");
  const w1 = showLoginWindow(w0);
  assert(w1.state === "showing", "showing after open");
  assertThrows(() => showLoginWindow(w1), "only be shown from idle");
  const w2 = beginAuthentication(w1);
  assert(w2.state === "authenticating", "authenticating after begin");
  return "idle->showing->authenticating";
});

run("MR-L2", "뮤즈 모의 로그인 세션 생성 + clean 검증", () => {
  const { session } = museSession();
  assert(session.accountId === "muse-simulated", "simulated account");
  assert(/^[0-9a-f]{32}$/.test(session.fingerprint), "fingerprint is 32 lowercase hex (sha256 slice)");
  assertThrows(() => createLoginSession({ deviceId: "d", deviceName: "n", platform: "p" }), "accountId is required");
  assertThrows(() => deviceFingerprint({ deviceId: "d", deviceName: "", platform: "p" }), "deviceName is required");
  return "session ok, no key material";
});

run("MR-L3", "기능 목록 수신 후 병합 확정 (모의 로그인)", () => {
  const { session } = museSession();
  const manifest = museManifest(session.deviceId);
  assert(validateManifest(manifest).valid === true, "manifest valid");
  const snap = emitManifestSnapshot(manifest);
  assert(snap.schemaVersion === 1, "snapshot schema 1");
  const merged = markMixdogMerged(session, manifest);
  assert(merged.knowsMixdogMerged === true, "merged after manifest");
  assertThrows(() => markMixdogMerged(session, { capabilities: "not-an-array" }), "a valid capability manifest is required");
  return "merged=true";
});

run("MR-L4", "락 걸린 로그인: raw abort 금지, 설명 문구", () => {
  const r = handleLockedLogin({ deviceId: "dev-1" });
  assert(r.blocked === true && r.message === LOCKED_LOGIN_MESSAGE, "blocked with message");
  assert(r.log.event === "login-blocked-by-lock", "log entry recorded");
  const w = markLoginFailed(beginAuthentication(showLoginWindow(createLoginWindow())), "network down");
  assert(w.state === "failed" && w.failedReason === "network down", "failure records reason only");
  assertThrows(() => assertLoginClean({ tailscaleUsed: true }), "Tailscale must not be used");
  assertThrows(() => assertLoginClean({ token: "x" }), "must not carry key material");
  return LOCKED_LOGIN_MESSAGE;
});

run("MR-L5", "deviceId 재사용 (모의 로그인)", () => {
  const first = getOrCreateDeviceId(createDefaultSettings());
  assert(first.isNew === true, "first run creates deviceId");
  const second = getOrCreateDeviceId(first.settings);
  assert(second.isNew === false && second.deviceId === first.deviceId, "deviceId reused");
  assert(createDeviceId().length > 0, "createDeviceId works");
  return "deviceId stable";
});

// ---------------------------------------------------------------- 지시·통제: 봇
run("MR-B1", "뮤즈 지시: 봇 생성 + 목표 분해", () => {
  const bot = createBot({ goal: "로그인 기능 만들어줘", template: "software-factory", maxConcurrentChildSessions: 4 });
  assert(bot.status === "active" && bot.maxConcurrentChildSessions === 4, "bot active, cap explicit");
  const sub = splitGoal(bot.goal);
  assert(sub.length === 1 && sub[0].status === "planned", "goal splits to planned sub-task");
  assertThrows(() => createBot({ goal: "" }), "goal must be a non-empty string");
  assertThrows(() => createBot({ goal: "x", maxConcurrentChildSessions: 0 }), "positive integer");
  return bot.goal;
});

run("MR-B2", "뮤즈 지시: 병렬/순차 분리 (파일 기준)", () => {
  const tasks = [
    { id: "t1", title: "a", files: ["a.ts"], status: "planned" },
    { id: "t2", title: "b", files: ["b.ts"], status: "planned" },
    { id: "t3", title: "c", files: ["a.ts"], status: "planned" },
    { id: "t4", title: "d", files: ["b.ts"], status: "planned" },
  ];
  const { parallel, sequential, sequentialChains } = planChildSessions(tasks);
  assert(parallel.length === 0, "no singleton groups: every file is shared");
  assert(sequential.length === 4 && sequentialChains.length === 2, "two chains: [t1,t3] and [t2,t4]");
  assertDeepEqual(sequentialChains.map((c) => c.map((t) => t.id)), [["t1", "t3"], ["t2", "t4"]], "chains partition by shared file");
  return `parallel=${parallel.length} sequential=${sequential.length} chains=${sequentialChains.length}`;
});

run("MR-B3", "뮤즈 통제: 동시 실행 상한 + 큐", () => {
  const tasks = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, title: `task ${i}`, files: [`f${i}.ts`], status: "planned" }));
  const { running, queued } = enqueueChildSessions(tasks, 4);
  assert(running.length === 4 && queued.length === 2, "cap 4: running 4, queued 2");
  assertDeepEqual(running.map((t) => t.id), ["t0", "t1", "t2", "t3"], "running is the first 4 in order");
  assertDeepEqual(queued.map((t) => t.id), ["t4", "t5"], "queued is the tail");
  assertThrows(() => enqueueChildSessions(tasks, 0), "cap must be a positive integer");
  return "running=4 queued=2";
});

run("MR-B4", "뮤즈 통제: 실패한 자식만 재시도", () => {
  const sessions = [
    childSessionRecord({ id: "s1", title: "a", status: "done" }),
    childSessionRecord({ id: "s2", title: "b", status: "failed" }),
    childSessionRecord({ id: "s3", title: "c", status: "working" }),
  ];
  const retry = retryFailedOnly(sessions);
  assert(retry.length === 1 && retry[0].id === "s2", "only failed retried");
  assertThrows(() => childSessionRecord({ id: "s9", title: "x", status: "exploded" }), "unknown child status");
  return "retry=1";
});

run("MR-B5", "뮤즈 통제: PC 꺼짐 → 멈춤, 재개는 사용자만", () => {
  let bot = createBot({ goal: "x" });
  bot = markPcOff(bot);
  assert(bot.status === "paused-pc-off" && bot.autoResume === false, "paused, no auto-resume");
  assertThrows(() => resumeBot(bot), "explicit user action");
  assertThrows(() => resumeBot(bot, { byUser: false }), "explicit user action");
  bot = resumeBot(bot, { byUser: true });
  assert(bot.status === "active", "resumed by user");
  const stopped = stopBot(bot);
  assert(stopped.status === "stopped", "stopped");
  assertThrows(() => advanceAfterMerge(stopped, { prUrl: "https://example/pr/1" }), "only an active bot can advance");
  return "resume=user-only";
});

run("MR-B6", "뮤즈 통제: PR 머지 후 다음 목표로 전진", () => {
  let bot = createBot({ goal: "로그인 기능 만들어줘" });
  assertThrows(() => advanceAfterMerge(bot, {}), "prUrl is required");
  bot = advanceAfterMerge(bot, { prUrl: "https://github.com/kingchobo10/mixdog/pull/2", nextGoal: "메뉴 7개 붙여줘" });
  assert(bot.goal === "메뉴 7개 붙여줘" && bot.lastMergedPr.includes("/pull/2"), "advanced after merge");
  return bot.lastMergedPr;
});

// ---------------------------------------------------------------- 지시·통제: 원격 명령
run("MR-R1", "뮤즈 지시: 폰에서 온 원격 명령 라우팅", () => {
  const device = { accountId: "muse-simulated", deviceId: "dev-1", online: true };
  assertDeviceRecord(device);
  const cmd = createCommand({ accountId: "muse-simulated", deviceId: "dev-1", text: "로그인 기능 만들어줘" });
  assert(cmd.status === "queued" && cmd.origin === "phone-muse", "command queued from phone");
  const routed = routeCommand(cmd, [device]);
  assert(routed.routed === true, "routed to logged-in device");
  assert(routeCommand(cmd, [{ ...device, online: false }]).routed === false, "offline device not routed");
  assert(routeCommand(cmd, []).routed === false, "unknown device not routed");
  assertThrows(() => createCommand({ accountId: "a", deviceId: "d", text: "" }), "text are required");
  return "routed=true";
});

run("MR-R2", "뮤즈 통제: 같은 명령 두 번 실행 금지 (멱등)", () => {
  const reg = createSeenRegistry();
  const cmd = createCommand({ accountId: "a", deviceId: "d", text: "x" });
  assert(isDuplicate(reg, cmd.id) === false, "not seen yet");
  assert(checkAndMarkDuplicate(reg, cmd.id) === false, "first run allowed");
  assert(checkAndMarkDuplicate(reg, cmd.id) === true, "second run is duplicate");
  assert(isDuplicate(reg, cmd.id) === true, "seen registry holds id");
  assert(markSeen(reg, "other") === true, "markSeen returns true");
  assert(isDuplicate(reg, "other") === true, "marked id is duplicate afterwards");
  const done = markCommand(cmd, "done");
  assert(done.status === "done", "command marked done");
  assertThrows(() => markCommand(cmd, "exploded"), "unknown status");
  return "duplicate blocked";
});

// ---------------------------------------------------------------- 지시·통제: Needs You
run("MR-N1", "뮤즈 결정: Needs You 4종 전부", () => {
  let inbox = createInbox();
  assert(NEEDS_YOU_KINDS.length === 4, "4 kinds");
  assert(isEmpty(inbox) === true && emptyMessage(inbox) === "지금 결정할 것이 없어요", "empty inbox says so");
  for (const kind of NEEDS_YOU_KINDS) {
    inbox = addItem(inbox, kind, { id: `${kind}-1`, title: kind });
    assert(openItems(inbox, kind).length === 1, `1 open item in ${kind}`);
  }
  assert(isEmpty(inbox) === false && emptyMessage(inbox) === null, "not empty after items");
  assertThrows(() => addItem(inbox, "nope", { id: "x" }), "unknown kind");
  return "4 kinds, 4 items";
});

run("MR-N2", "뮤즈 결정: 한 번 결정하면 다시 결정 불가", () => {
  let inbox = addItem(createInbox(), "decisions", { id: "d1", title: "go?" });
  inbox = decide(inbox, "decisions", "d1", "yes");
  assert(inbox.decisions[0].status === "resolved", "resolved");
  assertThrows(() => decide(inbox, "decisions", "d1", "no"), "already decided");
  assertThrows(() => decide(inbox, "decisions", "missing", "yes"), "no such item");
  assertThrows(() => decide(createInbox(), "decisions", "x", ""), "a choice is required");
  return "decide-once enforced";
});

run("MR-N3", "뮤즈 결정: PR 머지/닫기 가드", () => {
  let inbox = addItem(createInbox(), "pr-review-merge", { id: "pr1", title: "PR #2" });
  inbox = decidePr(inbox, "pr1", "merge");
  assert(inbox["pr-review-merge"][0].status === "resolved", "resolved+merge");
  assert(inbox["pr-review-merge"][0].resolution === "merge", "resolution merge");
  assertThrows(() => decidePr(inbox, "pr1", "close"), "merged PR cannot be closed");
  let inbox2 = addItem(createInbox(), "pr-review-merge", { id: "pr2", title: "PR #3" });
  inbox2 = decidePr(inbox2, "pr2", "close");
  assert(inbox2["pr-review-merge"][0].status === "resolved", "resolved+close");
  assert(inbox2["pr-review-merge"][0].resolution === "close", "resolution close");
  assertThrows(() => decidePr(inbox2, "pr2", "explode"), "unknown PR action");
  return "merge/close guarded";
});

run("MR-N4", "뮤즈 결정: 권한 허용/거부 + 보고서 읽음", () => {
  let inbox = addItem(createInbox(), "permission-requests", { id: "p1", title: "파일 쓰기?" });
  inbox = decidePermission(inbox, "p1", true);
  assert(inbox["permission-requests"][0].choice === "allow", "allowed");
  inbox = addItem(inbox, "reports-fyis", { id: "r1", title: "야간 보고" });
  inbox = markReportRead(inbox, "r1");
  assert(inbox["reports-fyis"][0].status === "resolved", "report read");
  assertThrows(() => decidePermission(inbox, "p1", "yes"), "allow must be a boolean");
  return "permission+report decided";
});

// ---------------------------------------------------------------- 감시 전부
run("MR-M1", "뮤즈 감시: 내부 진행사항 5개 섹션 스냅샷", () => {
  const bot = createBot({ goal: "감시 테스트" });
  const tasks = [
    { id: "t1", title: "a", files: ["a.ts"], status: "planned" },
    { id: "t2", title: "b", files: ["b.ts"], status: "planned" },
  ];
  const queue = enqueueChildSessions(tasks, 4);
  const sessions = [
    childSessionRecord({ id: "s1", title: "a", status: "working" }),
    childSessionRecord({ id: "s2", title: "b", status: "failed", testResult: "FAIL 1" }),
  ];
  const ciRuns = [
    { id: "ci1", status: "failed", prUrl: "https://example/pr/1" },
    { id: "ci2", status: "passed" },
  ];
  const schedules = [createSchedule({ time: "09:00", task: "아침 보고" })];
  const snap = createMonitorSnapshot({
    bot, queue, childSessions: sessions, ciRuns, schedules,
    scheduleContext: {
      nowTime: "09:00", today: "2026-12-10", windowStart: "08:00", windowEnd: "08:59",
      shouldRunFn: shouldRun, detectMissedRunsFn: detectMissedRuns,
    },
    now: "2026-12-10T09:00:00.000Z",
  });
  assert(validateMonitorSnapshot(snap).valid === true, "snapshot valid");
  assert(snap.workQueue.total === 2 && snap.childSessions.total === 2, "queue+children counted");
  assert(snap.ci.byStatus.failed === 1 && snap.ci.failed.length === 1, "CI failure listed");
  assert(snap.schedules.due.length === 1, "due schedule listed");
  assert(snap.bot.goal === "감시 테스트", "bot section present");
  // Deep-freeze walk (not just top level + ci): every nested section frozen.
  (function walk(v, seen = new Set()) {
    if (v == null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    assert(Object.isFrozen(v), `not frozen: ${JSON.stringify(v).slice(0, 60)}`);
    for (const child of Object.values(v)) walk(child, seen);
  })(snap);
  return "5 sections, valid+deeply frozen";
});

run("MR-M2", "뮤즈 감시: 스냅샷은 읽기 전용 (입력 불변)", () => {
  const sessions = [childSessionRecord({ id: "s1", title: "a", status: "working" })];
  const before = JSON.stringify(sessions);
  const snap = createMonitorSnapshot({ childSessions: sessions, now: "2026-12-10T00:00:00.000Z" });
  assert(JSON.stringify(sessions) === before, "inputs unchanged by monitor");
  assert(Object.isFrozen(snap.childSessions), "childSessions section is frozen (pre-check)");
  assertThrows(() => { snap.childSessions.total = 99; }, "read only property");
  assert(snap.childSessions.total === 1, "mutation did not stick");
  return "read-only enforced";
});

run("MR-M3", "뮤즈 감시: CI 실패가 Needs You 결정을 자동 생성하지 않음", () => {
  const inbox = createInbox();
  const before = JSON.stringify(inbox);
  const ci = monitorCi([{ id: "ci1", status: "failed", prUrl: "https://example/pr/1" }]);
  assert(ci.failed.length === 1, "failure listed in monitor");
  assert(JSON.stringify(inbox) === before, "monitor did not touch the inbox");
  assert(isEmpty(inbox) === true, "no auto decision created from CI failure");
  assertThrows(() => monitorCi([{ id: "ci9", status: "exploded" }]), "unknown CI run status");
  assertThrows(() => monitorChildSessions([{ id: "s9", status: "exploded" }]), "unknown child session status");
  return "CI failure listed only; user decides";
});

run("MR-M4", "뮤즈 감시: 큐·스케줄 판정 로직 재사용 (재구현 없음)", () => {
  const q = monitorWorkQueue({ running: [{ status: "working" }], queued: [{ status: "planned" }] });
  assert(q.total === 2 && q.byStatus.working === 1 && q.byStatus.planned === 1, "queue aggregated");
  assertThrows(
    () => monitorWorkQueue({ running: [{ status: "working" }], queued: [], items: [{ status: "working" }] }),
    "not both"
  );
  const ctx = {
    nowTime: "09:00", today: "2026-12-10", windowStart: "08:00", windowEnd: "08:59",
    shouldRunFn: shouldRun, detectMissedRunsFn: detectMissedRuns,
  };
  const s = monitorSchedules([createSchedule({ time: "09:00", task: "t" })], ctx);
  assert(s.due.length === 1 && s.missed.length === 0, "due read from scheduler judgements");
  // Window end 09:00 includes the 09:00 schedule in missed too (t <= nowMin):
  // due and missed overlap at the exact window-end minute. This is the
  // semantics pinned by virtual-exec.mjs (~line 1218: "09:00 in the
  // 08:00-09:00 gap is missed", due=1 AND missed=1) — not a probe invention.
  // MR-M1 avoids the overlap by using windowEnd 08:59; this case pins it.
  const edge = monitorSchedules([createSchedule({ time: "09:00", task: "t" })], { ...ctx, windowEnd: "09:00" });
  assert(edge.due.length === 1 && edge.missed.length === 1, "09:00 schedule is both due and missed at window end 09:00");
  assertThrows(() => monitorSchedules([], { nowTime: "9:00", today: "2026-12-10", windowStart: "08:00", windowEnd: "09:00", shouldRunFn: shouldRun, detectMissedRunsFn: detectMissedRuns }), "must be HH:MM");
  return "monitor reuses scheduler judgements";
});

// ---------------------------------------------------------------- 스케줄·템플릿
run("MR-S1", "뮤즈 지시: 스케줄 생성·실행·놓침 판정", () => {
  const s = createSchedule({ time: "09:00", task: "아침 보고" });
  assert(shouldRun(s, "09:00", "2026-12-10") === true, "due at 09:00");
  assert(shouldRun(s, "08:00", "2026-12-10") === false, "not due at 08:00");
  const ran = markScheduleRan(s, "2026-12-10T09:00:30.000Z");
  assert(shouldRun(ran, "09:00", "2026-12-10") === false, "not due twice in one minute");
  assert(dueSchedules([s], "09:00", "2026-12-10").length === 1, "due list has 1");
  const missed = detectMissedRuns([createSchedule({ time: "00:30", task: "자정 작업" })], "23:00", "01:00");
  assert(missed.length === 1, "midnight-wrap missed run found");
  assert(deleteSchedule([s], s.id).length === 0, "schedule deleted");
  assertThrows(() => createSchedule({ time: "25:00", task: "x" }), "out of range");
  return "schedule run/missed/delete ok";
});

run("MR-S2", "뮤즈 지시: 조건 트리거는 보류 — 조용히 만들지 않음", () => {
  assert(DEFERRED_CONDITION_TRIGGERS.length > 0, "deferred conditions listed");
  assertThrows(() => createConditionTrigger({ condition: "CI 실패 시", task: "알림" }), "deferred in v2.1");
  return "condition triggers deferred, loud refusal";
});

run("MR-S3", "뮤즈 지시: 템플릿 6개 전부", () => {
  assert(TEMPLATE_COUNT === 6 && TEMPLATES.length === 6, "6 templates");
  const listed = listTemplates();
  assert(listed.length === 6, "list returns 6");
  for (const t of listed) assert(getTemplate(t.id) !== null, `template ${t.id} resolvable`);
  assert(validateTemplateSet(TEMPLATES).valid === true, "template set valid");
  assert(getTemplate("no-such-template") === null, "unknown template is null");
  return "6 templates validated";
});

// ---------------------------------------------------------------- 호출당 모델 선택·토큰 가드
run("MR-T1", "뮤즈 통제: 메뉴 선택은 lead만 이긴다 (해당 호출만)", () => {
  // Deep-frozen copy: any write attempt by the callee throws instead of
  // silently passing a JSON round-trip compare.
  const frozenProfile = deepFreeze(JSON.parse(JSON.stringify(PROFILE)));
  const before = JSON.stringify(frozenProfile);
  const r = resolveCallRoute({
    menuSelection: buildDesktopOverride({ provider: "custom-deepseek", model: "deepseek-chat" }),
    profile: frozenProfile, executingRole: "worker",
  });
  assert(r.route.provider === "custom-deepseek" && r.leadSource === "menu", "menu wins this call");
  assert(r.overriddenLead !== null && r.overriddenLead.overridden === true, "profile lead recorded as overridden");
  assert(JSON.stringify(frozenProfile) === before, "profile object untouched");
  assertThrows(() => { frozenProfile.routes.worker.model = "x"; }, "read only property");
  const noMenu = resolveCallRoute({ menuSelection: null, profile: PROFILE, executingRole: "worker" });
  assert(noMenu.leadSource === "profile", "no menu -> profile lead");
  assertThrows(() => resolveCallRoute({ menuSelection: null, profile: { routes: {} }, executingRole: "worker" }), "no route");
  assert(buildDesktopOverride(null) === null, "no selection -> null override");
  assertThrows(() => buildDesktopOverride({ provider: "x" }), "needs both provider and model");
  return "menu wins one call; profile untouched";
});

run("MR-T2", "뮤즈 통제: lead 외 역할은 항상 profile에서", () => {
  const r = resolveRoleRoute("reviewer", PROFILE);
  assert(r.provider === "custom-deepseek", "reviewer from profile");
  assertThrows(() => resolveRoleRoute("no-such-role", PROFILE), "unknown role");
  assertThrows(() => resolveRoleRoute("reviewer", null), "profile is required");
  return "non-lead roles from profile only";
});

run("MR-T3", "뮤즈 통제: 토큰 가드 통과하는 호출만 실행", () => {
  const ok = guardExecCall({
    profile: PROFILE, executingRole: "worker", menuSelection: null, usageLog: true,
  });
  assert(ok.tokenGuard === "T6a-pass", "guard passes valid call");
  assert(validateRouteProfile(PROFILE) === true, "profile valid");
  return "guard pass";
});

run("MR-T4", "뮤즈 통제: 토큰 가드 위반은 전부 FAIL", () => {
  const base = { profile: PROFILE, executingRole: "worker", menuSelection: null, usageLog: true };
  assertThrows(() => guardExecCall({ ...base, profile: null }), "route-profile");
  assertThrows(() => guardExecCall({ ...base, usageLog: false }), "usage_log");
  assertThrows(() => guardExecCall({ ...base, usageLog: undefined }), "usage_log");
  assertThrows(() => guardExecCall({ ...base, autoEffortEnabled: false }), "auto reasoning effort must stay ON");
  assertThrows(() => guardExecCall({
    ...base,
    roleRoutes: { reviewer: { provider: "other", model: "x" } },
  }), "non-lead role");
  assertThrows(() => guardExecCall({
    ...base, menuSelection: { provider: "custom-deepseek", model: "deepseek-chat", effort: "max" },
  }), "must not set effort");
  assertThrows(() => checkChildContext({ fullParentContext: true }), "full parent context");
  assertThrows(() => checkChildContext({ manifestResent: true }), "full manifest resend");
  const minimal = childContextFor({ id: "t1", title: "a", files: ["a.ts"] });
  assert(checkChildContext(minimal) === true, "minimal child context passes");
  return "all guard violations FAIL";
});

run("MR-T5", "뮤즈 통제: 코어 대체 지시는 실행 전 거부", () => {
  assertThrows(() => checkLeadRelabel({
    claimedRole: "worker", claimedLead: true, executingRole: "worker", profile: PROFILE,
  }), "cannot relabel itself as lead");
  assert(checkLeadRelabel({ claimedRole: "worker", claimedLead: false, executingRole: "worker", profile: PROFILE }) === true, "worker without lead claim passes");
  assertThrows(() => checkProviderConfigBackend({
    providerConfigByRole: { reviewer: "other-backend" }, profile: PROFILE, executingRole: "worker",
  }), "must not change the backend of a non-lead role");
  assert(MUSEBOT_DOES_NOT_REPLACE_CORE === true, "role: does not replace core");
  // Positive behavioral refusal (not just invented names): a worker claiming
  // lead is refused by the guard, and a full-parent-context child is refused.
  assertThrows(() => guardExecCall({
    profile: PROFILE, executingRole: "worker", menuSelection: null, usageLog: true,
    childContext: { fullParentContext: true },
  }), "full parent context");
  // Export-surface scan: no export may be a core-replacement/bypass entry.
  const badKeys = Object.keys(MuseBot).filter((k) => /replacecore|executecore|bypassguard|directmodelcall|overrideroute/i.test(k));
  assert(badKeys.length === 0, `core-replacement exports present: ${badKeys.join(", ")}`);
  return "core-replacement instructions refused";
});

run("MR-T6", "뮤즈 통제: 토큰 비교 — 없으면 측정 안 됨으로 보고", () => {
  const nm = compareUsageLog({});
  assert(nm.status === "not-measured" && nm.isDesignError === null, "no data -> not-measured, never a pass");
  const ok = compareUsageLog({
    musebotUsage: { inputTokens: 100, outputTokens: 50 },
    mixdogAloneUsage: { inputTokens: 100, outputTokens: 50 },
  });
  assert(ok.status === "ok" && ok.isDesignError === false, "equal tokens -> ok");
  const bad = compareUsageLog({
    musebotUsage: { inputTokens: 200, outputTokens: 50 },
    mixdogAloneUsage: { inputTokens: 100, outputTokens: 50 },
  });
  assert(bad.status === "design-error" && bad.isDesignError === true, "excess tokens -> design error");
  assert(citeTokenSavingClaim().includes("독립 검증 안 됨"), "63% claim cited only as unverified");
  return "not-measured / ok / design-error";
});

// ---------------------------------------------------------------- 설정·저장소·락·플러그인
run("MR-C1", "뮤즈 통제: 기본값 ON — 설치하면 바로 켜짐", () => {
  assert(isEnabled(DEFAULT_CONFIG) === true, "default ON");
  assert(createDefaultSettings().enabled === true, "default settings ON");
  assert(readEnabled(null) === true && readEnabled({}) === true, "no file -> ON");
  assert(readEnabled({ enabled: false }) === false, "OFF only by explicit user action");
  const upgraded = applyUpgrade({ settings: { enabled: undefined }, providerConfig: { a: 1 }, routeProfile: { routes: {} } });
  assert(upgraded.settings.enabled === true, "upgrade keeps ON");
  const upgradedOff = applyUpgrade({ settings: { enabled: false }, providerConfig: null, routeProfile: null });
  assert(upgradedOff.settings.enabled === false, "explicit OFF is preserved, never force-enabled");
  assertDeepEqual(upgraded.providerConfig, { a: 1 }, "provider config untouched by upgrade");
  assertDeepEqual(upgraded.routeProfile, { routes: {} }, "route profile untouched by upgrade");
  return "default ON everywhere";
});

run("MR-C2", "뮤즈 통제: 저장소는 SQLite, Postgres 없음", () => {
  assert(MUSEBOT_TABLES.length === 5, "5 new tables");
  for (const t of MUSEBOT_TABLES) assert(MUSEBOT_SQLITE_DDL.includes(t), `DDL has ${t}`);
  assert(!/postgres|pgvector/i.test(MUSEBOT_SQLITE_DDL), "DDL has no Postgres/pgvector");
  assert(assertNoPostgres({ storage: "sqlite" }) === true, "sqlite ok");
  assertThrows(() => assertNoPostgres({ storage: "postgres" }), "PostgreSQL");
  assertThrows(() => assertNoCredentialInConfig({ api_key: "x" }), "must not contain credentials");
  assert(musebotDbPath("/tmp/x").endsWith("state/core.sqlite"), "same SQLite DB as Mixdog (state/core.sqlite, B-1)");
  const mem = memoryAddCall({ botId: "b1", text: "hello" });
  assert(mem.scope === "bot-private", "memory is bot-private");
  const rec = recallCall({ botId: "b1", query: "hello" });
  assert(rec.scope === "bot-private", "recall is bot-private");
  const q = enqueueSpaceWork(createSpaceQueue(), { id: "w1" });
  assert(q.queued.length === 1, "space work only accumulates");
  assertThrows(() => enqueueSpaceWork({ connected: true, queued: [] }, { id: "w2" }), "space is connected");
  return "SQLite only, bot-private memory, queue-only space";
});

run("MR-C3", "뮤즈 통제: 단일 작성자 락 (임시 디렉토리)", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  try {
    assert(isLocked(dir) === false, "not locked initially");
    const lock = acquireLock(dir);
    assert(isLocked(dir) === true, "locked after acquire");
    assertThrows(() => acquireLock(dir), LOCK_BUSY_MESSAGE);
    releaseLock(lock);
    assert(isLocked(dir) === false, "unlocked after release");
    const v = withLock(dir, () => 42);
    assert(v === 42 && isLocked(dir) === false, "withLock runs and releases");
    assertThrows(() => withLock(dir, () => { throw new Error("boom"); }), "boom");
    assert(isLocked(dir) === false, "lock released even on throw");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return "lock acquire/busy/release ok";
});

run("MR-C4", "뮤즈 통제: JS 측 쓰기는 락 경유", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-write-"));
  try {
    const v = withMusebotWrite(dir, () => "wrote");
    assert(v === "wrote" && isLocked(dir) === false, "write went through lock and released");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return "writes go through F1 lock";
});

run("MR-C5", "뮤즈 통제: 플러그인 시스템 손대지 않음", () => {
  assert(MUSEBOT_IS_PLUGIN === false, "MuseBot is not a plugin");
  assert(PLUGIN_SYSTEM_TOUCHED === false, "plugin system untouched");
  const sources = {};
  let skipped = 0;
  for (const f of CORE_FILE_LIST) {
    if (!existsSync(join(CORE_DIR, f))) { skipped++; continue; }
    sources[f] = readFileSync(join(CORE_DIR, f), "utf8");
  }
  assert(Object.keys(sources).length >= 10, `at least 10 core files scanned (skipped ${skipped} missing)`);
  assert(assertPluginSystemUntouched(sources) === true, "0 banned plugin patterns in core files");
  const rec = pluginAddVerificationRecord({ pluginId: "some-plugin" });
  assert(rec.status === "pc-only-pending", "plugin add not claimed before PC check");
  assertThrows(() => pluginAddVerificationRecord({}), "pluginId");
  assertThrows(
    () => assertPluginAddNotClaimedBeforePc(
      pluginAddVerificationRecord({ pluginId: "p", checkedOnPc: true, observedBeforePatch: false, observedAfterPatch: true })
    ),
    "needs before-patch and after-patch observations"
  );
  assertThrows(
    () => assertPluginAddNotClaimedBeforePc({ checkedOnPc: true, observedBeforePatch: false, observedAfterPatch: true }),
    "status and checkedOnPc disagree"
  );
  return "plugin system untouched; PC check pending";
});

// ---------------------------------------------------------------- 역할·메뉴·기능 목록
run("MR-F1", "뮤즈 역할: 편의성·지시 계층, 실행은 코어", () => {
  assert(MUSEBOT_ROLE.includes("convenience"), "role is convenience layer");
  assert(MENU_ITEM_IDS_7.length === 7, "7 menus");
  assert(new Set(MENU_ITEM_IDS_7).size === 7, "menu ids are distinct");
  const apiItem = MENU_ITEMS_7.find((m) => m.id === "api-input-provider-settings-link");
  assert(apiItem && apiItem.kind === "link" && apiItem.target === "existing-provider-settings", "API item is a link by id, not an input field");
  assertDeepEqual(INTEGRATION_SEAMS, ["agents", "exec-route", "provider-auth"], "3 seams by name");
  assert(BASE_COMMIT === "205f5580" && assertBaseline(BASE_COMMIT) === true, "baseline 205f5580 (rebase must update BASE_COMMIT + assertBaseline together)");
  // Simulated login is explicitly NOT the real login: PC install proves it.
  assert(museSession().session.accountId === "muse-simulated", "probe login is simulated; real login is PC-ONLY");
  return "7 menus, 3 seams, convenience layer, simulated login marked";
});

run("MR-F2", "뮤즈 통제: 기능 목록 스키마 고정 (누락 시 FAIL)", () => {
  const m = museManifest("dev-1");
  assert(validateManifest(m).valid === true, "full manifest valid");
  const bad = { ...m };
  delete bad.agents;
  assert(validateManifest(bad).valid === false, "omitted field FAILs");
  assertThrows(() => createManifest({ seam: "agents", deviceId: "d", boundary: {} }), "boundary.toolMode is required");
  assertThrows(() => createManifest({ seam: "nope", deviceId: "d", boundary: { toolMode: null } }), "unknown seam");
  assert(MUSEBOT_CAPABILITIES.includes("monitor.snapshot"), "monitor capabilities advertised");
  assert(!JSON.stringify(m).includes("apiKey"), "manifest never carries apiKey");
  return "fixed schema enforced";
});

// ---------------------------------------------------------------- 종단 간: 뮤즈가 한 번 지시하면 끝까지
run("MR-E2E", "뮤즈 종단 간: 로그인→지시→감시→결정→머지→전진", () => {
  // 1. 뮤즈(모의 로그인)가 로그인하고 기능 목록을 받는다.
  const { session } = museSession();
  const merged = markMixdogMerged(session, museManifest(session.deviceId));
  assert(merged.knowsMixdogMerged === true, "E2E: merged");
  // 2. 뮤즈가 지시한다: 목표 1개를 자식 3개로 쪼갠다.
  let bot = createBot({ goal: "로그인 기능 만들어줘", maxConcurrentChildSessions: 4 });
  const tasks = [
    { id: "e1", title: "패널", files: ["panel.tsx"], status: "planned" },
    { id: "e2", title: "훅", files: ["hook.ts"], status: "planned" },
    { id: "e3", title: "라우터", files: ["panel.tsx"], status: "planned" },
  ];
  const { running, queued } = enqueueChildSessions(tasks, 4);
  assert(running.length === 2 && queued.length === 1, "E2E: 2 running (chain head), 1 queued");
  // Shared state: session records are derived from the SAME enqueued tasks,
  // not fresh mocks — the queue's e2 record is the one that fails.
  const sessions = [
    ...running.map((t) => childSessionRecord({
      id: t.id, title: t.title,
      status: t.id === "e2" ? "failed" : "done",
      prUrl: t.id === "e1" ? "https://example/pr/1" : null,
      testResult: t.id === "e2" ? "FAIL 1" : null,
    })),
    ...queued.map((t) => childSessionRecord({ id: t.id, title: t.title, status: "planned" })),
  ];
  assert(sessions.find((s) => s.id === "e2").status === "failed", "E2E: queued task e2 failed in shared state");
  const snap = createMonitorSnapshot({
    bot, queue: { running, queued }, childSessions: sessions,
    ciRuns: [{ id: "ci1", status: "failed", prUrl: "https://example/pr/1" }],
    schedules: [], now: "2026-12-10T00:00:00.000Z",
  });
  assert(validateMonitorSnapshot(snap).valid === true, "E2E: snapshot valid");
  assert(snap.childSessions.failed.length === 1, "E2E: 1 failed child seen");
  // 4. 뮤즈가 결정한다: 실패한 자식만 재시도, PR은 머지.
  assert(retryFailedOnly(sessions).length === 1, "E2E: retry failed only");
  let inbox = addItem(createInbox(), "pr-review-merge", { id: "pr1", title: "PR #2" });
  inbox = decidePr(inbox, "pr1", "merge");
  assert(inbox["pr-review-merge"][0].status === "resolved", "E2E: PR merged");
  // 5. 머지 후 다음 목표로 전진한다.
  bot = advanceAfterMerge(bot, { prUrl: "https://github.com/kingchobo10/mixdog/pull/2", nextGoal: "메뉴 7개 붙여줘" });
  assert(bot.goal === "메뉴 7개 붙여줘", "E2E: advanced to next goal");
  // 6. 토큰 가드는 끝까지 켜져 있다.
  const guarded = guardExecCall({ profile: PROFILE, executingRole: "worker", menuSelection: null, usageLog: true });
  assert(guarded.tokenGuard === "T6a-pass", "E2E: token guard still on");
  return "E2E complete: login->instruct->monitor->decide->merge->advance";
});

// ---------------------------------------------------------------- 결과
console.log("--");
for (const [id, status, name, note] of results) {
  console.log(`${status} ${id} ${name}${note ? ` — ${note}` : ""}`);
}
console.log(`--\nPASS ${pass} / FAIL ${fail} / TOTAL ${results.length}`);
process.exit(fail > 0 ? 1 : 0);
