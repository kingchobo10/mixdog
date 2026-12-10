// MuseBot v2.1 가상실행 테스트 — 설계 루프 §5 전 항목 + DeepSeek 리뷰 지적
// 검증 + DeepSeek 4-5차 Fix A~D 반영 검증.
// 실행 대상: 새로 쓴 core/*.js 만. 원본 믹스독 소스는 실행·빌드하지 않는다.
//   node core/test/virtual-exec.mjs
// 종료 코드: FAIL이 1개라도 있으면 1, 없으면 0.
// 상태: PASS (검증됨) / DEFERRED (v2.1에서 보류 — 설계상 미구현)
//       VIRTUAL (실행이 아니라 디스패치 기록 형태만 검증 — PC 실측 필요)
//       PC-ONLY 항목은 이 파일에 없다 (README 미완료 목록 참조).
//
// 게이트 (정정 2026-12-10 반영):
//   G0 기준 커밋 205f5580. G1 원본 diff 존재(수정 지점 3종만).
//   G2 설치하면 바로 ON, 통합 지점 3개가 즉시 동작.
//   G3 ON 상태에서도 기존 메뉴·명령·저장 경로 무변경.
//   OFF 상태 테스트는 없다. OFF를 기본으로 두는 코드는 없다.

import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir, homedir } from "node:os";
import { execFileSync } from "node:child_process";

import {
  BASE_COMMIT, DEFAULT_CONFIG, createConfig, isEnabled, assertBaseline,
  INTEGRATION_SEAMS, MENU_ITEMS_7, MENU_ITEM_IDS_7,
  MUSEBOT_ROLE, MUSEBOT_CONTROLS, MUSEBOT_DOES_NOT_REPLACE_CORE,
} from "../index.js";
import {
  createManifest, validateManifest, MUSEBOT_CAPABILITIES,
  SHIPPED_AGENT_ROLES, AGENT_PROVIDER_ENV_VARS, TOOL_MODES,
  agentsFromDirectoryListing, emitManifestSnapshot,
  manifestFromEffectiveRoute, agentsSnapshotFromRegistry,
} from "../capability-manifest.js";
import {
  createDeviceId, createLoginWindow, showLoginWindow,
  beginAuthentication, createLoginSession, markLoginFailed,
  markMixdogMerged, assertLoginClean,
  LOCKED_LOGIN_MESSAGE, handleLockedLogin,
} from "../muse-login.js";
import {
  createCommand, routeCommand, markCommand,
  createSeenRegistry, isDuplicate, markSeen, checkAndMarkDuplicate,
  assertDeviceRecord,
} from "../remote-command.js";
import {
  createBot, splitGoal, planChildSessions, enqueueChildSessions,
  retryFailedOnly, stopBot, markPcOff, resumeBot, advanceAfterMerge,
  childSessionRecord, DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS,
} from "../orchestrator.js";
import {
  NEEDS_YOU_KINDS, EMPTY_INBOX_MESSAGE, createInbox, addItem, decide,
  decidePr, decidePermission, markReportRead, openItems, isEmpty, emptyMessage,
} from "../needs-you.js";
import {
  TEMPLATES, getTemplate, validateTemplateSpec,
  TEMPLATE_COUNT, validateTemplateSet,
} from "../templates.js";
import {
  DEFERRED_CONDITION_TRIGGERS, createSchedule, shouldRun, markScheduleRan,
  dueSchedules, detectMissedRuns, createConditionTrigger, deleteSchedule,
  parseHHMM,
} from "../scheduler.js";
import {
  MUSEBOT_TABLES, MUSEBOT_SQLITE_DDL, musebotDbPath,
  assertNoPostgres, assertNoCredentialInConfig,
  memoryAddCall, recallCall, createSpaceQueue, enqueueSpaceWork,
  withMusebotWrite, seenCommandRecord,
} from "../storage.js";
import {
  LOCK_BUSY_MESSAGE, acquireLock, releaseLock, isLocked, withLock,
} from "../single-writer-lock.js";
import {
  resolveCallRoute, resolveRoleRoute, buildDesktopOverride,
} from "../route-priority.js";
import {
  defaultMuseBotSettingsPath, createDefaultSettings, readEnabled,
  getOrCreateDeviceId, applyUpgrade,
} from "../musebot-settings.js";
import {
  EFFORTS, EFFORT_ORDER, DEFAULT_LEAD_EFFORT_CAP, TOKEN_SAVING_CLAIM,
  citeTokenSavingClaim, validateRouteProfile, leadEffortCap,
  checkMenuEffortFast, checkAutoEffort, checkChildContext, childContextFor,
  checkLeadRelabel, checkProviderConfigBackend, staticCheckExecCall,
  guardExecCall, compareUsageLog,
} from "../token-guard.js";
import {
  MUSEBOT_IS_PLUGIN, PLUGIN_SYSTEM_TOUCHED, FORBIDDEN_PLUGIN_PATTERNS,
  FORBIDDEN_PLUGIN_REGEXES, CORE_FILE_LIST,
  assertPluginSystemUntouched, pluginAddVerificationRecord,
  assertPluginAddNotClaimedBeforePc,
} from "../plugin-preservation.js";
import {
  MONITOR_SECTIONS, CI_RUN_STATUSES, CHILD_SESSION_STATUSES,
  monitorWorkQueue, monitorChildSessions, monitorCi, monitorSchedules,
  createMonitorSnapshot, validateMonitorSnapshot,
} from "../monitor.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const STAGING = join(HERE, "..", "..");
const CORE_DIR = join(HERE, "..");

const results = [];
let pass = 0, fail = 0, deferred = 0, virtual = 0;

function run(id, name, fn, statusOverride) {
  try {
    const r = fn();
    if (statusOverride === "DEFERRED") { deferred++; results.push([id, "DEFERRED", name, r ?? ""]); }
    else if (statusOverride === "VIRTUAL") { virtual++; results.push([id, "VIRTUAL", name, r ?? ""]); }
    else { pass++; results.push([id, "PASS", name, r ?? ""]); }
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
  try { fn(); } catch (err) { threw = true; if (needle && !err.message.includes(needle)) throw new Error(`wrong error: ${err.message}`); }
  if (!threw) throw new Error("expected a throw, got none");
}

// ---------------------------------------------------------------- G0–G3
run("G0", "기준 커밋 205f5580 + 설치 시 검증", () => {
  assert(BASE_COMMIT === "205f5580", `BASE_COMMIT=${BASE_COMMIT}`);
  assert(assertBaseline("205f5580") === true, "baseline check passes");
  assertThrows(() => assertBaseline("deadbeef"), "baseline mismatch");
  return "BASE_COMMIT=205f5580 (bundle 1-4 base), wrong commit rejected";
});

run("G1", "원본 diff 존재 — 수정 지점 3종 패치 문서", () => {
  for (const f of ["01-muse-login.patch.md", "02-menu-7.patch.md", "03-capability-manifest.patch.md"]) {
    assert(existsSync(join(STAGING, "patches", f)), `missing patch: ${f}`);
  }
  for (const f of ["04-single-writer-lock.patch.md", "05-route-priority.patch.md", "06-sqlite-storage.patch.md"]) {
    assert(existsSync(join(STAGING, "patches", f)), `missing patch: ${f}`);
  }
  return "patch docs 6/6 present";
});

run("G2", "설치하면 바로 ON — 기본 config enabled:true", () => {
  assert(DEFAULT_CONFIG.enabled === true, "DEFAULT_CONFIG.enabled must be true");
  assert(isEnabled(createConfig()) === true, "fresh install must be ON");
  assert(isEnabled(createConfig({})) === true, "empty overrides must stay ON");
  assert(INTEGRATION_SEAMS.length === 3, "3 seams");
  // All 3 seams emit a valid manifest immediately at install (ON).
  for (const seam of INTEGRATION_SEAMS) {
    const m = createManifest({
      seam, deviceId: "test-device",
      capabilities: MUSEBOT_CAPABILITIES,
      providers: [{ id: "custom-a6", protocol: "openai-chat", auth: "key", baseUrlPresent: true }],
      roles: SHIPPED_AGENT_ROLES,
      boundary: { toolMode: "full", providerConfigPresent: true },
      agents: SHIPPED_AGENT_ROLES,
    });
    const v = validateManifest(m);
    assert(v.valid, `seam ${seam}: ${v.errors.join("; ")}`);
  }
  return "ON at install; 3/3 seams emit valid manifests";
});

run("G2b", "OFF를 기본으로 두는 코드 없음 (core 전수 스캔)", () => {
  const files = ["index.js", "muse-login.js", "capability-manifest.js", "remote-command.js",
    "orchestrator.js", "needs-you.js", "templates.js", "scheduler.js", "storage.js",
    "single-writer-lock.js", "route-priority.js", "musebot-settings.js",
    "token-guard.js", "plugin-preservation.js", "monitor.js", "status-vocabulary.js"];
  for (const f of files) {
    const src = readFileSync(join(CORE_DIR, f), "utf8");
    assert(!/enabled:\s*false/.test(src), `${f} contains "enabled: false"`);
    assert(!/기본값 OFF/.test(src), `${f} contains "기본값 OFF"`);
    assert(!/default OFF/i.test(src), `${f} contains "default OFF"`);
  }
  // Manifest emit is a read-only snapshot (Fix C): the manifest module must
  // not import fs or the writer lock at all.
  const manifestSrc = readFileSync(join(CORE_DIR, "capability-manifest.js"), "utf8");
  assert(!manifestSrc.includes("node:fs"), "manifest module must not import fs");
  assert(!manifestSrc.includes("single-writer-lock"), "manifest module must not import the lock");
  return "0 OFF-default literals; manifest module has no fs/lock import";
});

run("G3", "ON 상태에서도 기존 메뉴·명령·저장 경로 무변경", () => {
  // Menus are additions only: the 7 ids are new, none claims to replace,
  // delete or rename an existing menu.
  assert(MENU_ITEMS_7.length === 7, "must be exactly 7 menus");
  assert(new Set(MENU_ITEM_IDS_7).size === 7, "menu ids must be unique");
  const apiItem = MENU_ITEMS_7.find((m) => m.id === "api-input-provider-settings-link");
  assert(apiItem.kind === "link" && apiItem.target === "existing-provider-settings",
    "API menu must be a link to existing provider settings, not a new input field");
  assert(!MENU_ITEM_IDS_7.some((m) => m.includes("remove") || m.includes("replace")),
    "no menu removes or replaces an existing one");
  // Storage path unchanged: same SQLite db Mixdog already uses.
  const p = musebotDbPath("/tmp/fake-home/data");
  assert(p === "/tmp/fake-home/data/state/core.sqlite", `db path=${p}`);
  // Patch docs must state addition-only.
  const menuPatch = readFileSync(join(STAGING, "patches", "02-menu-7.patch.md"), "utf8");
  assert(menuPatch.includes("추가만"), "menu patch must state addition-only");
  return "7 menus, addition-only; storage path = existing state/core.sqlite";
});

// ---------------------------------------------------------------- L1–L5 로그인
run("L1", "로그인창 표시 (idle → showing)", () => {
  const w = showLoginWindow(createLoginWindow());
  assert(w.state === "showing", `state=${w.state}`);
  assertThrows(() => showLoginWindow(w), "only be shown from idle");
  return "one window, idle→showing, double-show rejected";
});

run("L2", "직접 로그인 왕복 1회 (window → session → merged)", () => {
  const deviceId = createDeviceId();
  let w = showLoginWindow(createLoginWindow());
  w = beginAuthentication(w);
  const session = createLoginSession({
    accountId: "acct-1", deviceId, deviceName: "pc", platform: "win32",
  });
  assert(session.knowsMixdogMerged === false, "merge unknown before manifest");
  const manifest = createManifest({
    seam: "agents", deviceId, capabilities: MUSEBOT_CAPABILITIES,
    boundary: { toolMode: null, providerConfigPresent: false },
  });
  const merged = markMixdogMerged(session, manifest);
  assert(merged.knowsMixdogMerged === true, "merged after manifest");
  assertLoginClean(merged);
  // An incomplete manifest must NOT merge (review #12).
  assertThrows(() => markMixdogMerged(session, { schemaVersion: 1, capabilities: [] }),
    "invalid manifest");
  return "login round-trip OK, manifest-gated merge, incomplete manifest rejected";
});

run("L3", "로그인 실패 표시·키 미기록", () => {
  const w = markLoginFailed(showLoginWindow(createLoginWindow()), "wrong password");
  assert(w.state === "failed" && w.failedReason === "wrong password", "reason recorded");
  assertThrows(() => markLoginFailed(createLoginWindow(), ""), "reason is required");
  assertThrows(() => markMixdogMerged(createLoginSession({
    accountId: "a", deviceId: "d", deviceName: "n", platform: "p",
  }), null), "valid capability manifest");
  // A session carrying key material is rejected by the guard.
  assertThrows(() => assertLoginClean({ tailscaleUsed: false, apiKey: "x" }), "key material");
  return "failure shows reason only; no key material recorded";
});

run("L4", "Tailscale 없이 동작", () => {
  const s = createLoginSession({ accountId: "a", deviceId: "d", deviceName: "n", platform: "p" });
  assert(s.tailscaleUsed === false, "tailscaleUsed must be false");
  assertThrows(() => assertLoginClean({ ...s, tailscaleUsed: true }), "Tailscale must not be used");
  return "no Tailscale field is truthy anywhere in the login path";
});

run("L5", "락 걸린 로그인: raw abort 금지 — 설명 문구 + 로그 (Fix A)", () => {
  const res = handleLockedLogin({ deviceId: "d1" });
  assert(res.blocked === true, "blocked flag set, no throw");
  assert(res.message === LOCKED_LOGIN_MESSAGE, "exact message shown");
  assert(res.message === "다른 Mixdog가 실행 중입니다", "message text");
  assert(res.log.event === "login-blocked-by-lock" && res.log.deviceId === "d1", "logged");
  return "explanation shown + logged, no raw abort";
});

// ---------------------------------------------------------------- M1–M3 메뉴
run("M1", "7개 메뉴 표시·기존 메뉴 유지", () => {
  assert(MENU_ITEM_IDS_7.length === 7, "7 menus");
  for (const m of ["musebot", "needs-you", "templates", "schedule-trigger",
    "work-queue-log", "model-select-this-task", "api-input-provider-settings-link"]) {
    assert(MENU_ITEM_IDS_7.includes(m), `missing menu: ${m}`);
  }
  return "7/7 menus present, addition-only";
});

run("M2", "각 메뉴 화면 표시 — 모델 선택은 호출당 선택으로 디스패치", () => {
  // "이번 작업 모델 선택" dispatches through F3 resolveCallRoute, not a role table.
  const r = resolveCallRoute({
    menuSelection: { provider: "custom-a6", model: "sol" },
    profile: { routes: { lead: { provider: "custom-x", model: "opus" } } },
  });
  assert(r.route.provider === "custom-a6" && r.leadSource === "menu", "menu wins for this call");
  assert(r.overriddenLead !== null && r.overriddenLead.overridden === true, "overridden logged");
  return "model-select menu dispatches per-call via F3";
});

run("M3", "ON 상태: 설치 즉시 7개 메뉴 표시 (OFF 테스트 없음)", () => {
  assert(isEnabled(DEFAULT_CONFIG) === true, "ON at install");
  assert(MENU_ITEM_IDS_7.length === 7, "menus visible at install");
  return "menus live at install; no OFF-state behaviour is defined or tested";
});

// ---------------------------------------------------------------- R1–R4 상주 봇
run("R1", "목표 저장·분해·자식 생성", () => {
  const bot = createBot({ goal: "작은 작업 1개로 PC 설치 테스트" });
  assert(bot.status === "active" && bot.isPrivateByDefault === true, "bot active, private by default");
  const subs = splitGoal(bot.goal);
  assert(subs.length === 1 && subs[0].status === "planned", "goal split to planned sub-task");
  const planned = planChildSessions([
    { id: "t1", files: ["a.js"] }, { id: "t2", files: ["b.js"] }, { id: "t3", files: ["a.js"] },
  ]);
  assert(planned.parallel.length === 1 && planned.parallel[0].id === "t2", "t2 alone is parallel");
  assert(planned.sequential.length === 2, "t1+t3 share a.js → one chain");
  assert(planned.sequentialChains.length === 1 && planned.sequentialChains[0].length === 2, "one chain of 2");
  return "goal stored, split, conflict groups planned";
});

run("R2", "PR 머지 추적 → 다음 목표", () => {
  const bot = createBot({ goal: "goal-1" });
  const next = advanceAfterMerge(bot, { prUrl: "https://example.invalid/pr/1", nextGoal: "goal-2" });
  assert(next.goal === "goal-2" && next.lastMergedPr.endsWith("/pr/1"), "advanced after merge");
  assertThrows(() => advanceAfterMerge(bot, {}), "prUrl is required");
  // Only an active bot advances (review #14).
  assertThrows(() => advanceAfterMerge({ status: "failed", goal: "g" }, { prUrl: "https://x" }),
    "only an active bot");
  assertThrows(() => advanceAfterMerge({ status: "stopped", goal: "g" }, { prUrl: "https://x" }),
    "only an active bot");
  return "merge tracked, next goal set; no PR / non-active bot → no advance";
});

run("R3", "중단 즉시", () => {
  const bot = stopBot(createBot({ goal: "g" }));
  assert(bot.status === "stopped", "stopped immediately");
  return "stopBot → stopped";
});

run("R4", "PC 종료 시 멈춤 표시·자동 재개 없음", () => {
  const bot = markPcOff(createBot({ goal: "g" }));
  assert(bot.status === "paused-pc-off" && bot.autoResume === false, "paused, no auto-resume");
  assertThrows(() => resumeBot(bot), "explicit user action");
  assertThrows(() => resumeBot(bot, { byUser: false }), "explicit user action");
  const resumed = resumeBot(bot, { byUser: true });
  assert(resumed.status === "active", "user-triggered resume works");
  return "paused-pc-off, resume only by explicit user action";
});

// ---------------------------------------------------------------- C1–C6 자식 세션
run("C1", "다른 파일 병렬", () => {
  const { parallel } = planChildSessions([
    { id: "t1", files: ["a.js"] }, { id: "t2", files: ["b.js"] },
  ]);
  assert(parallel.length === 2, "different files → parallel");
  return "2 parallel";
});

run("C2", "같은 파일 순차 — 한 체인, 동시 실행 없음", () => {
  const { parallel, sequential, sequentialChains } = planChildSessions([
    { id: "t1", files: ["a.js"] }, { id: "t2", files: ["a.js"] },
  ]);
  assert(parallel.length === 0, "no singleton group");
  assert(sequential.length === 2, "both in the sequential chain");
  assert(sequentialChains.length === 1 && sequentialChains[0].length === 2, "one chain of 2");
  return "same file → one chain of 2";
});

run("C3", "실패한 자식만 재시도", () => {
  const sessions = [
    childSessionRecord({ title: "t1", status: "done" }),
    childSessionRecord({ title: "t2", status: "failed" }),
    childSessionRecord({ title: "t3", status: "failed" }),
  ];
  const retry = retryFailedOnly(sessions);
  assert(retry.length === 2 && retry.every((s) => s.status === "failed"), "only failed retried");
  return "2/3 failed retried, done untouched";
});

run("C4", "상태·PR 링크·테스트 결과 표시", () => {
  const rec = childSessionRecord({
    title: "t1", status: "done",
    prUrl: "https://example.invalid/pr/2", testResult: "pass 3/3",
  });
  assert(rec.prUrl && rec.testResult === "pass 3/3", "record carries PR + test result");
  assertThrows(() => childSessionRecord({ title: "x", status: "bogus" }), "unknown child status");
  return "record complete";
});

run("C5", "동시 세션 상한 대기열", () => {
  const tasks = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, files: [`f${i}.js`] }));
  const { running, queued } = enqueueChildSessions(tasks, 4);
  assert(running.length === 4 && queued.length === 2, "cap 4 → 4 running, 2 queued");
  assert(DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS === 4, "default cap is 4 (explicit, visible)");
  assertThrows(() => enqueueChildSessions(tasks, 0), "positive integer");
  return "cap enforced, overflow queued";
});

run("C6", "순차 체인 헤드만 running — 같은 파일 동시 실행 없음 (review #9)", () => {
  const { running, queued } = enqueueChildSessions([
    { id: "a", files: ["x.js"] },
    { id: "b", files: ["y.js"] },
    { id: "c", files: ["x.js"] },
  ], 4);
  const runningIds = running.map((t) => t.id);
  assert(runningIds.includes("a") && runningIds.includes("b"), "a and b run");
  assert(!runningIds.includes("c"), "c (shares x.js with a) must NOT run with a");
  assert(queued.map((t) => t.id).includes("c"), "c waits in queue");
  // Two independent chains: one head per chain may run together.
  const two = enqueueChildSessions([
    { id: "a", files: ["x.js"] }, { id: "b", files: ["x.js"] },
    { id: "c", files: ["y.js"] }, { id: "d", files: ["y.js"] },
  ], 4);
  assert(two.running.map((t) => t.id).join(",") === "a,c", "heads a and c run");
  assert(two.queued.map((t) => t.id).join(",") === "b,d", "tails b and d wait");
  return "no two tasks sharing a file ever run together";
});

// ---------------------------------------------------------------- N1–N5 Needs You
run("N1", "Decisions 1회 클릭", () => {
  let inbox = addItem(createInbox(), "decisions", { id: "d1", text: "pick A or B" });
  inbox = decide(inbox, "decisions", "d1", "A");
  assert(inbox.decisions[0].status === "resolved" && inbox.decisions[0].choice === "A", "resolved");
  assertThrows(() => decide(inbox, "decisions", "d1", "B"), "already decided");
  assertThrows(() => decide(inbox, "decisions", "nope", "A"), "no such item");
  assertThrows(() => decide(createInbox(), "decisions", "d1", {}), "non-empty string or boolean");
  return "one click, second click rejected, {} is not a choice";
});

run("N2", "PR 머지/닫기 반영", () => {
  let inbox = addItem(createInbox(), "pr-review-merge", { id: "p1", text: "PR #1" });
  inbox = decidePr(inbox, "p1", "merge");
  assert(inbox["pr-review-merge"][0].choice === "merge", "choice merge");
  assert(inbox["pr-review-merge"][0].status === "resolved", "status is resolved + resolution merge, not decided");
  assert(inbox["pr-review-merge"][0].resolution === "merge", "resolution merge");
  assertThrows(() => decidePr(inbox, "p1", "close"), "a merged PR cannot be closed");
  let inbox2 = addItem(createInbox(), "pr-review-merge", { id: "p2", text: "PR #2" });
  inbox2 = decidePr(inbox2, "p2", "close");
  assert(inbox2["pr-review-merge"][0].choice === "close", "choice close");
  assert(inbox2["pr-review-merge"][0].status === "resolved", "status is resolved + resolution close");
  assert(inbox2["pr-review-merge"][0].resolution === "close", "resolution close");
  return "merge/close recorded with real statuses";
});

run("N3", "Permission 허용/거부", () => {
  let inbox = addItem(createInbox(), "permission-requests", { id: "x1", text: "run tests?" });
  inbox = decidePermission(inbox, "x1", true);
  assert(inbox["permission-requests"][0].choice === "allow", "allowed");
  let inbox2 = addItem(createInbox(), "permission-requests", { id: "x2", text: "push?" });
  inbox2 = decidePermission(inbox2, "x2", false);
  assert(inbox2["permission-requests"][0].choice === "deny", "denied");
  return "allow/deny recorded";
});

run("N4", "Reports 읽음 처리", () => {
  let inbox = addItem(createInbox(), "reports-fyis", { id: "r1", text: "weekly report" });
  inbox = markReportRead(inbox, "r1");
  assert(inbox["reports-fyis"][0].status === "resolved", "read");
  return "report marked read";
});

run("N5", "비어 있을 때 '지금 결정할 것이 없어요'", () => {
  const inbox = createInbox();
  assert(isEmpty(inbox) === true, "empty");
  assert(emptyMessage(inbox) === EMPTY_INBOX_MESSAGE, "empty message shown");
  const full = addItem(inbox, "decisions", { id: "d1", text: "x" });
  assert(emptyMessage(full) === null, "no empty message when items exist");
  assert(NEEDS_YOU_KINDS.length === 4, "4 kinds");
  return "empty inbox shows the exact message";
});

// ---------------------------------------------------------------- T1–T6 템플릿
for (const t of TEMPLATES) {
  run(`T-${t.id}`, `템플릿 ${t.name} — 입력·출력·환경 3종 명세`, () => {
    const found = getTemplate(t.id);
    assert(found !== null, "template must exist");
    const v = validateTemplateSpec(found);
    assert(v.valid, v.errors.join("; "));
    return `${found.input} → ${found.output} @ ${found.environment}`;
  });
}
run("T0", "템플릿 6개 전부 존재 + 집합 검증", () => {
  assert(TEMPLATES.length === 6, `count=${TEMPLATES.length}`);
  assert(TEMPLATE_COUNT === 6, "TEMPLATE_COUNT is 6");
  const v = validateTemplateSet(TEMPLATES);
  assert(v.valid, v.errors.join("; "));
  assert(getTemplate("no-such-template") === null, "unknown id → null");
  assert(validateTemplateSet(TEMPLATES.slice(0, 5)).valid === false, "5 templates must fail");
  return "6/6 templates, set validated";
});

// ---------------------------------------------------------------- S1–S4 스케줄
run("S1", "아침 PR 요약 스케줄 생성·실행 판정·중복 방지", () => {
  const s = createSchedule({ time: "09:00", task: "아침 PR 요약" });
  assert(shouldRun(s, "09:00", "2026-12-10") === true, "due at 09:00");
  assert(shouldRun(s, "09:01", "2026-12-10") === false, "not due at 09:01");
  assert(dueSchedules([s], "09:00", "2026-12-10").length === 1, "due list has it");
  // Same minute, second poll: already ran → not due again (review #5).
  const ran = markScheduleRan(s, "2026-12-10T09:00:05Z");
  assert(shouldRun(ran, "09:00", "2026-12-10") === false, "already ran this minute");
  assert(shouldRun(ran, "09:00", "2026-12-11") === true, "next day it is due again");
  // Time validation (review #20).
  assertThrows(() => createSchedule({ time: "9:00", task: "x" }), "HH:MM");
  assertThrows(() => createSchedule({ time: "99:99", task: "x" }), "out of range");
  assertThrows(() => createSchedule({ time: "25:00", task: "x" }), "out of range");
  assert(parseHHMM("23:59") === 1439, "23:59 = 1439 minutes");
  return "09:00 schedule due exactly once per minute";
});

run("S2", "주 1회 Latency 스케줄 + 삭제 반영", () => {
  const s = createSchedule({ time: "10:00", task: "Latency Optimizer 주 1회" });
  const list = deleteSchedule([s], s.id);
  assert(list.length === 0, "deleted");
  assertThrows(() => deleteSchedule([], s.id), "no such schedule");
  return "create → delete reflected";
});

run("S3", "조건 기반 트리거 3개는 보류 (DEFERRED)", () => {
  assert(DEFERRED_CONDITION_TRIGGERS.length === 3, "3 deferred conditions");
  for (const c of DEFERRED_CONDITION_TRIGGERS) {
    assertThrows(() => createConditionTrigger({ condition: c, task: "x" }), "deferred in v2.1");
  }
  return "ci-failure / slack-issue / linear-blocked-ticket all refused";
}, "DEFERRED");

run("S4", "PC 꺼진 시간 스케줄은 missed 로그, 자동 재개 없음", () => {
  const s = createSchedule({ time: "09:00", task: "아침 PR 요약" });
  const missed = detectMissedRuns([s], "08:00", "12:00");
  assert(missed.length === 1, "1 missed run detected");
  assert(missed[0].missedRuns[0].action === "missed — no catch-up", "no catch-up");
  assert(detectMissedRuns([s], "12:00", "13:00").length === 0, "nothing missed after");
  // Midnight wrap (review #4): PC off 23:00 → on 01:00, 00:30 is missed.
  const night = createSchedule({ time: "00:30", task: "자정 작업" });
  const missedNight = detectMissedRuns([night], "23:00", "01:00");
  assert(missedNight.length === 1, "00:30 across midnight is missed");
  const notMissed = detectMissedRuns([night], "01:00", "02:00");
  assert(notMissed.length === 0, "00:30 is not missed after 01:00");
  return "missed logged incl. midnight wrap, never auto-run";
});

// ---------------------------------------------------------------- F0–F2 기능 목록
run("F0", "Manifest 스키마 고정 — 필드 누락 시 FAIL", () => {
  const m = createManifest({
    seam: "agents", deviceId: "d1",
    boundary: { toolMode: null, providerConfigPresent: false },
  });
  const v = validateManifest(m);
  assert(v.valid, v.errors.join("; "));
  // Missing field → FAIL.
  const broken = { ...m };
  delete broken.agents;
  const vb = validateManifest(broken);
  assert(vb.valid === false && vb.errors.some((e) => e.includes("agents")), "missing agents must FAIL");
  // boundary omitted entirely → createManifest throws (review #2).
  assertThrows(() => createManifest({ seam: "agents", deviceId: "d1" }), "boundary is required");
  // toolMode must be full|readonly|null (Fix D).
  assert(TOOL_MODES.join(",") === "full,readonly", "toolMode values");
  assertThrows(() => createManifest({
    seam: "agents", deviceId: "d1",
    boundary: { toolMode: "bogus", providerConfigPresent: false },
  }), "toolMode must be");
  assert(validateManifest({ ...m, boundary: { toolMode: "bogus", providerConfigPresent: false } }).valid === false,
    "bad toolMode fails validation");
  // Element types are part of the schema (review #18).
  assert(validateManifest({ ...m, roles: [null] }).valid === false, "roles [null] must FAIL");
  // Bad protocol / auth → FAIL.
  assertThrows(() => createManifest({
    seam: "provider-auth", deviceId: "d1",
    providers: [{ id: "x", protocol: "grpc", auth: "key", baseUrlPresent: true }],
    boundary: { toolMode: null, providerConfigPresent: true },
  }), "unknown protocol");
  assertThrows(() => createManifest({ seam: "bogus", deviceId: "d1" }), "unknown seam");
  return "schema enforced; omission and bad values FAIL";
});

run("F1", "기능 목록 (a) 세션/에이전트 광고 지점 — 디렉토리 기반", () => {
  // Agents come from the directory listing at emit time; the count is NOT
  // assumed to be 9 (Fix D). A 7-name listing is used on purpose.
  const listing = agentsFromDirectoryListing(
    ["advisor", "explore", "maintainer", "reviewer", "security", "worker", "writer"]);
  const m = agentsSnapshotFromRegistry({
    deviceId: "d1",
    registryAgents: listing,
    providers: [{ id: "custom-a6", protocol: "openai-chat", auth: "key", baseUrlPresent: true }],
    capabilities: ["model.io.custom-provider"],
  });
  const v = validateManifest(m);
  assert(v.valid, v.errors.join("; "));
  assert(m.agents.length === 7, "agents = listing, count not assumed");
  assert(m.roles.length === 7, "roles = listing");
  assertThrows(() => agentsFromDirectoryListing(["a", "a"]), "duplicate agent");
  assertThrows(() => agentsFromDirectoryListing("not-an-array"), "must be an array");
  return "agents seam: listing-driven, 7 agents, tools+providers advertised";
});

run("F2", "기능 목록 (b)(c) exec-route / provider-auth 광고 지점", () => {
  // exec-route uses POST-override effective values (Fix C).
  const route = manifestFromEffectiveRoute({
    deviceId: "d1",
    effectiveRoute: { provider: "custom-a6", model: "sol", protocol: "openai-chat", auth: "key", baseUrlPresent: true },
    roles: ["worker", "reviewer"],
    toolMode: "readonly",
    providerConfigPresent: true,
  });
  const auth = createManifest({
    seam: "provider-auth", deviceId: "d1",
    providers: [{ id: "custom-a6", protocol: "openai-responses", auth: "env", baseUrlPresent: true }],
    boundary: { toolMode: null, providerConfigPresent: false },
  });
  assert(validateManifest(route).valid, "exec-route valid");
  assert(validateManifest(auth).valid, "provider-auth valid");
  assert(AGENT_PROVIDER_ENV_VARS.length === 7, "7 env vars");
  assert(auth.boundary.toolMode === null, "absent value is null, not omitted");
  assertThrows(() => manifestFromEffectiveRoute({
    deviceId: "d1",
    effectiveRoute: { provider: "custom-a6", model: "sol" },
  }), "protocol must be");
  // Emit is a frozen in-memory snapshot (Fix C).
  const snap = emitManifestSnapshot(route);
  assert(Object.isFrozen(snap) === true, "snapshot is frozen");
  assertThrows(() => emitManifestSnapshot({ ...route, seam: "bogus" }), "invalid manifest");
  return "exec-route (POST-override) + provider-auth valid; 7 env vars";
});

// ---------------------------------------------------------------- K1–K5 기존 기능 조합 (VIRTUAL)
function smallTaskFlowRecord() {
  // Dispatch record only: what the orchestrator would ask Mixdog to do.
  // No file is read or written, no command is executed here.
  return {
    task: "작은 작업 1개",
    steps: [
      { kind: "file.search", query: "TODO", done: false },
      { kind: "file.edit", file: "a.js", done: false },
      { kind: "file.diff", file: "a.js", done: false },
      { kind: "terminal.run-instructed-only", command: "npm test", done: false },
      { kind: "git.commit", message: "chore: small task", done: false },
      { kind: "git.push", done: false },
      { kind: "git.open-pr", done: false },
      { kind: "code.review", done: false },
    ],
  };
}
run("K1", "작은 작업 1개 전체 흐름 — 디스패치 기록 형태만 검증", () => {
  const flow = smallTaskFlowRecord();
  assert(flow.steps.length === 8, "8 steps in the flow");
  assert(flow.steps[3].kind === "terminal.run-instructed-only", "terminal is instructed-only");
  return "flow record shape OK — real execution needs the PC";
}, "VIRTUAL");
run("K2", "파일 찾기·바꾸기·diff — 기록 형태", () => {
  const flow = smallTaskFlowRecord();
  const fileSteps = flow.steps.filter((s) => s.kind.startsWith("file."));
  assert(fileSteps.length === 3, "search/edit/diff present");
  return "file steps present as records";
}, "VIRTUAL");
run("K3", "터미널 지시한 명령만 — 기록 형태", () => {
  const flow = smallTaskFlowRecord();
  const term = flow.steps.find((s) => s.kind === "terminal.run-instructed-only");
  assert(term.command === "npm test", "only the instructed command is recorded");
  return "no uninstructed command in the record";
}, "VIRTUAL");
run("K4", "Git 커밋·푸시·PR·브랜치 정리 — 기록 형태", () => {
  const flow = smallTaskFlowRecord();
  const git = flow.steps.filter((s) => s.kind.startsWith("git."));
  assert(git.length === 3, "commit/push/open-pr present");
  return "git steps present as records";
}, "VIRTUAL");
run("K5", "코드 리뷰·SARIF — 기록 형태", () => {
  const flow = smallTaskFlowRecord();
  assert(flow.steps.some((s) => s.kind === "code.review"), "review step present");
  return "review step present as record (SARIF output needs the PC)";
}, "VIRTUAL");

// ---------------------------------------------------------------- P1–P3 기억·비밀·공간·토큰
run("P1", "Bot별 기억 분리·기본 비공개", () => {
  const add = memoryAddCall({ botId: "bot-1", text: "goal note" });
  assert(add.scope === "bot-private", "memory is bot-private");
  const rec = recallCall({ botId: "bot-1", query: "goal" });
  assert(rec.tool === "recall" && rec.scope === "bot-private", "recall is bot-scoped");
  assertThrows(() => memoryAddCall({ botId: "bot-1" }), "text are required");
  return "memory/recall calls are bot-private";
});

run("P2", "공간은 화면만·PC 엔진 연결 전 큐에만 쌓임", () => {
  const q = createSpaceQueue();
  assert(q.connected === false, "space not connected");
  const q2 = enqueueSpaceWork(q, { id: "w1", text: "do x on PC" });
  assert(q2.queued.length === 1, "work queued, not executed");
  return "space work queued only";
});

run("P3", "토큰·비용 측정 — 사용량 기록 형태 (실측은 DeepSeek 리뷰 파일)", () => {
  // The real token measurement is the DeepSeek review run, recorded in
  // review/token-measurement.md. Here we only verify the record shape.
  const record = { kind: "token-usage", input: 0, output: 0, costUsd: 0 };
  assert(JSON.stringify(record).length > 0, "record serializes");
  assert(MUSEBOT_TABLES.includes("musebot_runs"), "runs table exists for usage records");
  return "usage record shape OK — real numbers in review/token-measurement.md";
}, "VIRTUAL");

// ---------------------------------------------------------------- F1 단일 작성자 가드
run("F1a", "잠금 획득·해제·재획득", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  try {
    assert(isLocked(dir) === false, "not locked initially");
    const lock = acquireLock(dir);
    assert(isLocked(dir) === true, "locked after acquire");
    assertThrows(() => acquireLock(dir), LOCK_BUSY_MESSAGE);
    releaseLock(lock);
    assert(isLocked(dir) === false, "unlocked after release");
    const lock2 = acquireLock(dir);
    releaseLock(lock2);
    return "acquire → busy → release → re-acquire OK";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

run("F1b", "withLock: 예외 시에도 해제", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  try {
    assertThrows(() => withLock(dir, () => { throw new Error("boom"); }), "boom");
    assert(isLocked(dir) === false, "lock released even on throw");
    const out = withLock(dir, () => 42);
    assert(out === 42, "withLock returns fn value");
    return "lock always released";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

run("F1c", "쓰기 실패 시 좀비 락 남지 않음 (review #7, ulimit -f 0 실행)", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  try {
    const out = execFileSync("bash", ["-c",
      `ulimit -f 0; node ${join(HERE, "zombie-lock-check.mjs")} ${dir}`],
      { encoding: "utf8" });
    const res = JSON.parse(out.trim());
    assert(res.threw === true, "acquire must throw on write failure");
    assert(res.locked === false, "no zombie lock file may remain");
    return `write failed (${res.error}), lock file removed`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- F3 우선순위
run("F3a", "메뉴 선택이 profile lead를 해당 호출만 이긴다", () => {
  const profile = {
    routes: {
      lead: { provider: "custom-x", model: "opus" },
      worker: { provider: "custom-a6", model: "sol" },
    },
  };
  const before = JSON.stringify(profile);
  const r = resolveCallRoute({
    menuSelection: { provider: "custom-a6", model: "deepseek" },
    profile,
  });
  assert(r.route.provider === "custom-a6" && r.route.model === "deepseek", "menu wins");
  assert(r.overriddenLead.provider === "custom-x", "profile lead logged as overridden");
  assert(JSON.stringify(profile) === before, "profile object untouched");
  return "menu wins for this call; profile unmodified";
});

run("F3b", "profile lead 없음 → 메뉴 선택이 lead", () => {
  const r = resolveCallRoute({
    menuSelection: { provider: "custom-a6", model: "sol" },
    profile: { routes: {} },
  });
  assert(r.leadSource === "menu" && r.overriddenLead === null, "menu becomes lead");
  return "menu becomes lead when profile has none";
});

run("F3c", "lead 외 역할은 항상 profile에서", () => {
  const profile = { routes: { worker: { provider: "custom-a6", model: "sol" } } };
  const role = resolveRoleRoute("worker", profile);
  assert(role.provider === "custom-a6", "worker from profile");
  assertThrows(() => resolveRoleRoute("nonexistent-role", profile), "unknown role");
  assertThrows(() => resolveRoleRoute("worker", { routes: {} }), "no route for role");
  assertThrows(() => resolveRoleRoute("worker", null), "profile is required");
  return "non-lead roles always from profile";
});

run("F3d", "선택도 lead도 없으면 거부", () => {
  assertThrows(() => resolveCallRoute({ menuSelection: null, profile: null }), "no route");
  return "no route → error, not silent fallback";
});

run("F3e", "lead는 실행 에이전트 자신의 역할 라우트 (review #10)", () => {
  const profile = { routes: { worker: { provider: "custom-a6", model: "sol" } } };
  const r = resolveCallRoute({ profile, executingRole: "worker" });
  assert(r.route.provider === "custom-a6" && r.route.model === "sol", "worker route is the lead");
  assert(r.leadSource === "profile", "lead from profile");
  assertThrows(() => resolveCallRoute({ profile, executingRole: "nope" }), "unknown executing role");
  // No menu selection → profile as-is (Fix B).
  const r2 = resolveCallRoute({ profile, executingRole: "worker" });
  assert(r2.route.model === "sol", "menu-less call runs profile as-is");
  return "routes[executingRole] is the lead; no menu → profile as-is";
});

run("F3f", "데스크톱은 병합하지 않는다 — 명시적 오버라이드 인자만 전달 (Fix B)", () => {
  const override = buildDesktopOverride({ provider: "custom-a6", model: "deepseek" });
  assert(override.provider === "custom-a6" && override.model === "deepseek", "override args built");
  assert(buildDesktopOverride(null) === null, "no selection → null override");
  assertThrows(() => buildDesktopOverride({ provider: "custom-a6" }), "both provider and model");
  // buildDesktopOverride takes no profile argument at all: merging happens
  // only at the exec merge point.
  assert(buildDesktopOverride.length === 1, "override builder takes only the menu selection");
  return "desktop passes explicit --provider/--model args, never merges";
});

// ---------------------------------------------------------------- 원격 명령·SQLite 가드
run("RC1", "원격 명령 라우팅·멱등성", () => {
  const cmd = createCommand({ accountId: "a", deviceId: "d", text: "작은 작업 해줘" });
  const routed = routeCommand(cmd, [{ accountId: "a", deviceId: "d", online: true }]);
  assert(routed.routed === true, "routed to online device");
  const offline = routeCommand(cmd, [{ accountId: "a", deviceId: "d", online: false }]);
  assert(routed.routed === true && offline.routed === false, "offline device not routed");
  const seen = createSeenRegistry();
  assert(isDuplicate(seen, cmd.id) === false, "not seen yet (pure check)");
  markSeen(seen, cmd.id);
  assert(isDuplicate(seen, cmd.id) === true, "seen after mark");
  assert(checkAndMarkDuplicate(seen, "other-id") === false, "first time OK");
  assert(checkAndMarkDuplicate(seen, "other-id") === true, "second time is a duplicate");
  const done = markCommand(cmd, "done");
  assert(done.status === "done", "marked done");
  assert(assertDeviceRecord({ accountId: "a", deviceId: "d", online: true }) === true, "device record valid");
  assertThrows(() => assertDeviceRecord({ deviceId: "d", online: true }), "accountId is required");
  return "routing + split check/mark idempotency + device contract OK";
});

run("ST1", "SQLite 저장소 — PostgreSQL 전면 부재", () => {
  assert(MUSEBOT_TABLES.length === 5, "5 new tables only");
  assert(MUSEBOT_SQLITE_DDL.includes("CREATE TABLE IF NOT EXISTS musebot_bots"), "DDL present");
  assert(!/postgres|pgvector/i.test(MUSEBOT_SQLITE_DDL), "DDL has no Postgres");
  assertNoPostgres({ storage: "sqlite", path: "~/.mixdog/data" });
  assertThrows(() => assertNoPostgres({ storage: "postgres + pgvector" }), "excluded in v2.1");
  // Prose notes must NOT false-positive (review #1, verified by execution).
  assertNoPostgres({ source: "postgres-migration-notes" });
  assertNoCredentialInConfig({ provider: "anthropic", notes: "no token here" });
  assertNoCredentialInConfig({ provider: "custom-a6" });
  // Real credentials still rejected — by KEY NAME, not by prose value.
  assertThrows(() => assertNoCredentialInConfig({ apiKey: "x" }), "must not contain credentials");
  assertThrows(() => assertNoCredentialInConfig({ nested: { token: "x" } }), "must not contain credentials");
  // JS-side writes go through the F1 lock (review #8).
  const dir = mkdtempSync(join(tmpdir(), "musebot-write-"));
  try {
    const out = withMusebotWrite(dir, () => "wrote-under-lock");
    assert(out === "wrote-under-lock", "write ran under lock");
    assert(isLocked(dir) === false, "lock released after write");
    const rec = seenCommandRecord("cmd-1");
    assert(rec.kind === "seen-command", "seen ids persist as musebot_runs rows");
    return "SQLite only; Postgres/pgvector rejected; prose no longer false-positives";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- D1–D4 설정 파일·deviceId (Fix A + Fix D)
run("D1", "enabled 진실 원천은 MuseBot 설정 파일 1곳뿐 (Fix A)", () => {
  assert(readEnabled(null) === true, "no file yet → ON");
  assert(readEnabled({}) === true, "file without enabled → ON");
  assert(readEnabled(createDefaultSettings()) === true, "default settings → ON");
  assert(readEnabled({ enabled: true }) === true, "explicit true → ON");
  assert(readEnabled({ enabled: false }) === false, "only explicit false → OFF");
  return "single source of truth, default ON";
});

run("D2", "deviceId: 첫 실행 UUID 생성 → 설정 파일에 저장해 재사용 (Fix D)", () => {
  const first = getOrCreateDeviceId(null);
  assert(first.isNew === true, "first run generates");
  assert(typeof first.deviceId === "string" && first.deviceId.length === 36, "UUID format");
  const second = getOrCreateDeviceId(first.settings);
  assert(second.isNew === false, "second run reuses");
  assert(second.deviceId === first.deviceId, "same deviceId reused");
  return "UUID once, reused forever";
});

run("D3", "MuseBot 설정 파일은 ~/.musebot — Mixdog 저장소가 아니다 (Fix D)", () => {
  const p = defaultMuseBotSettingsPath();
  assert(p.startsWith(join(homedir(), ".musebot")), `path=${p}`);
  assert(!p.includes(".mixdog"), "settings file is not under ~/.mixdog");
  return `settings at ${p}`;
});

run("D4", "업그레이드 시에도 ON + 제공자·RouteProfile 파일 무변경 (Fix A)", () => {
  const providerConfig = { "custom-a6": { protocol: "openai-chat", baseURL: "https://example.invalid" } };
  const routeProfile = { routes: { worker: { provider: "custom-a6", model: "sol" } } };
  const before1 = JSON.stringify(providerConfig);
  const before2 = JSON.stringify(routeProfile);
  const out = applyUpgrade({ settings: null, providerConfig, routeProfile });
  assert(readEnabled(out.settings) === true, "upgrade keeps ON");
  assert(JSON.stringify(out.providerConfig) === before1, "provider config untouched");
  assert(JSON.stringify(out.routeProfile) === before2, "route profile untouched");
  assert(JSON.stringify(providerConfig) === before1, "input not mutated");
  const out2 = applyUpgrade({ settings: { enabled: false, deviceId: "d" }, providerConfig: null, routeProfile: null });
  assert(readEnabled(out2.settings) === false, "explicit user OFF survives upgrade");
  return "upgrade: ON by default, provider/route files byte-identical";
});

// ---------------------------------------------------------------- TG 토큰 절약 가드 (§6 구현, v2.2)
const TG_PROFILE = {
  routes: {
    worker: { provider: "custom-a6", model: "sol", effort: "low", fast: false },
    reviewer: { provider: "custom-a6", model: "sol", effort: "medium", fast: true },
  },
  leadFallback: { provider: "custom-x", model: "opus", effort: "high" },
};

run("TG1", "T1 route-profile 없는 호출은 실행 전 FAIL", () => {
  assertThrows(() => staticCheckExecCall({ profile: null, executingRole: "worker" }), "route-profile is required");
  assertThrows(() => staticCheckExecCall({ profile: { routes: {} }, executingRole: "worker" }), "route-profile is required");
  assert(validateRouteProfile(TG_PROFILE) === true, "valid profile passes");
  assertThrows(() => validateRouteProfile({ routes: { worker: { provider: "custom-a6" } } }), "needs provider and model");
  return "no profile → FAIL before any exec";
});

run("TG2", "T2/T2b lead effort 상한 — 생략 시 medium, 메뉴 effort/fast 금지", () => {
  assert(EFFORT_ORDER.low < EFFORT_ORDER.medium && EFFORT_ORDER.medium < EFFORT_ORDER.high
    && EFFORT_ORDER.high < EFFORT_ORDER.xhigh && EFFORT_ORDER.xhigh < EFFORT_ORDER.max,
    "effort order fixed low<medium<high<xhigh<max");
  assert(leadEffortCap(TG_PROFILE, "worker") === "low", "worker lead cap = profile effort low");
  assert(leadEffortCap({ routes: { worker: { provider: "custom-a6", model: "sol" } } }, "worker") === "medium",
    "omitted lead effort → cap medium");
  // 명시적 routes.lead가 있으면 그게 상한이다 — executingRole 라우트가
  // 아무리 높아도 lead 상한으로 오인하지 않는다 (DeepSeek v2 #6).
  assert(leadEffortCap({
    routes: { lead: { provider: "custom-x", model: "opus", effort: "medium" }, worker: { provider: "custom-a6", model: "sol", effort: "max" } },
  }, "worker") === "medium", "explicit lead effort wins over the executing role route");
  assertThrows(() => checkMenuEffortFast({ provider: "custom-a6", model: "sol", effort: "max" }, TG_PROFILE, "worker"),
    "must not set effort");
  assertThrows(() => checkMenuEffortFast({ provider: "custom-a6", model: "sol", fast: true }, TG_PROFILE, "worker"),
    "must not set fast");
  assert(checkMenuEffortFast({ provider: "custom-a6", model: "sol" }, TG_PROFILE, "worker") === true,
    "provider/model-only menu selection passes");
  // roles[].effort가 상한을 넘으면 FAIL — "max"만 잡는 것은 부족하다 (#7).
  assertThrows(() => checkMenuEffortFast(
    { provider: "custom-a6", model: "sol", roles: [{ role: "worker", effort: "xhigh" }] },
    { routes: { lead: { provider: "custom-x", model: "opus", effort: "medium" } } }, "worker"),
    "exceeds the lead effort cap");
  return "effort order fixed; omitted lead → medium; explicit lead wins; menu cannot set effort/fast";
});

run("TG3", "T3 auto effort OFF·우회 플래그 FAIL", () => {
  assert(checkAutoEffort({ autoEffortEnabled: true, flags: [] }) === true, "ON passes");
  assertThrows(() => checkAutoEffort({ autoEffortEnabled: false }), "must stay ON");
  assertThrows(() => checkAutoEffort({ autoEffortEnabled: true, flags: ["--no-auto-effort"] }), "bypass flag");
  assertThrows(() => checkAutoEffort({ autoEffortEnabled: true, flags: ["autoEffort=false"] }), "bypass flag");
  return "auto effort ON only; disable/bypass flags rejected";
});

run("TG4", "T5/T5b 자식 맥락 — 전체 부모 맥락·전체 manifest 재전송 FAIL", () => {
  const ok = childContextFor({ id: "t1", title: "fix a.js", files: ["a.js"] });
  assert(ok.fullParentContext === false && ok.manifestResent === false, "child context carries no full parent context");
  assert(checkChildContext(ok) === true, "sub-task + files only passes");
  assertThrows(() => checkChildContext({ fullParentContext: true, subTask: { id: "t1" }, files: [] }),
    "full parent context");
  assertThrows(() => checkChildContext({ manifestResent: true, subTask: { id: "t1" }, files: [] }),
    "full manifest resend");
  assertThrows(() => checkChildContext({ subTask: null, files: null }), "sub-task + needed files");
  return "child gets sub-task + files only; full context resend rejected";
});

run("TG5", "T6a 정적 검사 4개 — lead 외 역할 변경·profile 없음·auto OFF·자식 재전송", () => {
  // (1) non-lead role differs from profile → FAIL.
  assertThrows(() => staticCheckExecCall({
    profile: TG_PROFILE, executingRole: "worker",
    roleRoutes: { reviewer: { provider: "custom-expensive", model: "opus", effort: "medium", fast: true } },
  }), "non-lead role reviewer");
  // (1) non-lead role identical to profile → PASS.
  assert(staticCheckExecCall({
    profile: TG_PROFILE, executingRole: "worker",
    roleRoutes: { reviewer: { provider: "custom-a6", model: "sol", effort: "medium", fast: true } },
  }) === true, "identical non-lead route passes");
  // (1) null-vs-undefined 정규화: profile이 effort를 생략했는데 호출이
  // effort:null이면 통과한다 (DeepSeek v2 #3 — 오탐 없음, 실행 확인).
  // 단, profile이 effort를 생략했는데 호출이 명시적 effort("medium")를
  // 다는 것은 "안 건드린다" 위반이므로 FAIL이 의도된 엄격함이다.
  assert(staticCheckExecCall({
    profile: { routes: { worker: { provider: "a", model: "m" }, reviewer: { provider: "a", model: "m" } } },
    executingRole: "worker",
    roleRoutes: { reviewer: { provider: "a", model: "m", effort: null, fast: null } },
  }) === true, "null effort/fast vs omitted profile passes");
  assertThrows(() => staticCheckExecCall({
    profile: { routes: { worker: { provider: "a", model: "m" }, reviewer: { provider: "a", model: "m" } } },
    executingRole: "worker",
    roleRoutes: { reviewer: { provider: "a", model: "m", effort: "medium", fast: null } },
  }), "effort differs from the profile");
  // (2) no profile → FAIL (TG1과 별도로 T6a 경로에서도).
  assertThrows(() => staticCheckExecCall({ profile: null, executingRole: "worker" }), "route-profile");
  // (3) auto effort off → FAIL.
  assertThrows(() => staticCheckExecCall({ profile: TG_PROFILE, executingRole: "worker", autoEffortEnabled: false }), "must stay ON");
  // (4) child full-context resend → FAIL.
  assertThrows(() => staticCheckExecCall({
    profile: TG_PROFILE, executingRole: "worker",
    childContext: { fullParentContext: true, subTask: { id: "t1" }, files: [] },
  }), "full parent context");
  return "T6a: 4 checks enforced, identical non-lead route passes";
});

run("TG6", "B1 자식 lead 자칭 FAIL, B2 lead 외 백엔드 변경 FAIL", () => {
  // B1의 "lead"는 지정 lead 역할(리터럴 "lead" 키)이다. worker/reviewer가
  // lead를 주장하면 FAIL이다 (DeepSeek v2 #1 — 이전 코드는 통과시켰다).
  assertThrows(() => checkLeadRelabel({ claimedRole: "reviewer", claimedLead: true, executingRole: "reviewer", profile: TG_PROFILE }),
    "cannot relabel itself as lead");
  assertThrows(() => checkLeadRelabel({ claimedRole: "worker", claimedLead: true, executingRole: "worker", profile: TG_PROFILE }),
    "cannot relabel itself as lead");
  assert(checkLeadRelabel({
    claimedRole: "lead", claimedLead: true, executingRole: "lead",
    profile: { routes: { lead: { provider: "custom-x", model: "opus" } } },
  }) === true, "designated lead session claiming lead passes");
  assertThrows(() => checkProviderConfigBackend({
    providerConfigByRole: { reviewer: "custom-expensive" }, profile: TG_PROFILE, executingRole: "worker",
  }), "must not change the backend of a non-lead role");
  assert(checkProviderConfigBackend({
    providerConfigByRole: { worker: "custom-a6" }, profile: TG_PROFILE, executingRole: "worker",
    menuSelection: { provider: "custom-a6", model: "sol" },
  }) === true, "lead backend via menu override for this call passes");
  assertThrows(() => checkProviderConfigBackend({
    providerConfigByRole: { worker: "custom-expensive" }, profile: TG_PROFILE, executingRole: "worker",
    menuSelection: null,
  }), "lead backend change needs a menu override");
  // B2 #2: executingRole이 null이면 F3 허용이 없다. 메뉴 선택이 있어도
  // lead 백엔드 변경은 FAIL이다. 값-동일(바꾸지 않음)만 통과한다.
  assertThrows(() => checkProviderConfigBackend({
    providerConfigByRole: { lead: "custom-expensive" },
    profile: { routes: { lead: { provider: "custom-x", model: "opus" } } },
    executingRole: null, menuSelection: { provider: "custom-expensive", model: "x" },
  }), "lead backend change needs a menu override");
  assert(checkProviderConfigBackend({
    providerConfigByRole: { lead: "custom-x" },
    profile: { routes: { lead: { provider: "custom-x", model: "opus" } } },
    executingRole: null, menuSelection: null,
  }) === true, "identical backend (no change) passes even with null executingRole");
  return "B1/B2 bypass paths blocked; lead-only menu override allowed";
});

run("TG7", "guardExecCall — T6a 통과 후에만 유일 병합 지점 호출, usage_log 없는 호출 FAIL", () => {
  const ok = guardExecCall({
    profile: TG_PROFILE, executingRole: "worker",
    menuSelection: { provider: "custom-a6", model: "deepseek" },
    usageLog: true,
  });
  assert(ok.tokenGuard === "T6a-pass", "guard stamp present");
  assert(ok.leadEffortCap === "low", "lead effort cap reported");
  assert(ok.route.provider === "custom-a6", "menu override merged at the exec point");
  assertThrows(() => guardExecCall({ profile: null, executingRole: "worker", usageLog: true }), "route-profile");
  assertThrows(() => guardExecCall({
    profile: TG_PROFILE, executingRole: "worker", usageLog: false,
  }), "usage_log");
  // T4 #4: usageLog 필드 누락(undefined)도 FAIL이다.
  assertThrows(() => guardExecCall({
    profile: TG_PROFILE, executingRole: "worker",
  }), "usage_log");
  return "guarded exec only; T4 usage_log enforced (true only)";
});

run("TG8", "T6b usage_log 비교 — 초과 시 설계 오류, 데이터 없으면 not-measured", () => {
  const excess = compareUsageLog({
    musebotUsage: { inputTokens: 1200, outputTokens: 800 },
    mixdogAloneUsage: { inputTokens: 1000, outputTokens: 500 },
  });
  assert(excess.measured === true && excess.isDesignError === true && excess.excessTokens === 500,
    "excess 500 must be a design error");
  const ok = compareUsageLog({
    musebotUsage: { inputTokens: 900, outputTokens: 500 },
    mixdogAloneUsage: { inputTokens: 1000, outputTokens: 500 },
  });
  assert(ok.measured === true && ok.isDesignError === false, "no excess → ok");
  const unmeasured = compareUsageLog({ musebotUsage: null, mixdogAloneUsage: null });
  assert(unmeasured.measured === false && unmeasured.status === "not-measured", "no data → not-measured, never a fake pass");
  // Q3: not-measured의 isDesignError는 null이다 (3-상태). false가 아니다.
  assert(unmeasured.isDesignError === null, "not-measured isDesignError must be null, not false");
  // #5: cachedTokens/reasoningTokens도 합산한다. 알 수 없는 *Tokens 필드가
  // 있으면 "partial"이다 (미확인 추측: usage_log 실제 스키마는 미확인).
  const cached = compareUsageLog({
    musebotUsage: { inputTokens: 900, outputTokens: 400, cachedTokens: 300 },
    mixdogAloneUsage: { inputTokens: 1000, outputTokens: 500 },
  });
  assert(cached.musebotTotal === 1600 && cached.isDesignError === true && cached.excessTokens === 100,
    "cached tokens count toward the total");
  const partial = compareUsageLog({
    musebotUsage: { inputTokens: 900, outputTokens: 400, mysteryTokens: 50 },
    mixdogAloneUsage: { inputTokens: 1000, outputTokens: 500 },
  });
  assert(partial.status === "partial" && partial.isDesignError === null, "unknown token fields → partial, not a pass");
  return "T6b: excess = design error; no data = not-measured (isDesignError null); cached tokens counted; unknown fields = partial";
});

run("TG9", "T7 '63% 절약' 인용은 '공식 자기 측정, 독립 검증 안 됨'으로만", () => {
  assert(citeTokenSavingClaim() === TOKEN_SAVING_CLAIM, "claim citation fixed");
  assert(!TOKEN_SAVING_CLAIM.includes("증명"), "citation must not claim proof");
  assert(TOKEN_SAVING_CLAIM.includes("독립 검증 안 됨"), "citation states no independent verification");
  return "63% claim cited only as self-measured, unverified";
});

// ---------------------------------------------------------------- PL 플러그인 보존 (v2.2 추가 요구)
run("PL1", "MuseBot은 플러그인이 아니다 — 등록·개입 코드 없음", () => {
  assert(MUSEBOT_IS_PLUGIN === false, "MuseBot is not a plugin");
  assert(PLUGIN_SYSTEM_TOUCHED === false, "plugin system untouched flag");
  assert(FORBIDDEN_PLUGIN_PATTERNS.length === 9, "9 forbidden plugin patterns");
  return "not a plugin; no plugin-system intervention in the design";
});

run("PL2", "스테이징 core 전수 스캔 — 플러그인 로더·레지스트리 개입 패턴 0개", () => {
  const coreFiles = ["index.js", "muse-login.js", "capability-manifest.js", "remote-command.js",
    "orchestrator.js", "needs-you.js", "templates.js", "scheduler.js", "storage.js",
    "single-writer-lock.js", "route-priority.js", "musebot-settings.js",
    "token-guard.js", "plugin-preservation.js", "monitor.js", "status-vocabulary.js"];
  const sources = {};
  for (const f of coreFiles) sources[f] = readFileSync(join(CORE_DIR, f), "utf8");
  assert(assertPluginSystemUntouched(sources) === true, "no forbidden plugin pattern in core");
  assert(CORE_FILE_LIST.length === 16, "core file list has 16 files");
  assert(FORBIDDEN_PLUGIN_REGEXES.length >= 8, "regex bypass patterns present");
  // 반례: 금지 패턴이 실제로 있으면 FAIL을 던져야 한다.
  const directSources = { ...sources, "index.js": "registerPlugin(x);" };
  assertThrows(() => assertPluginSystemUntouched(directSources), "touches the plugin system");
  // 반례 2 (#8): 문자열 결합 우회도 잡아야 한다.
  const concatSources = { ...sources, "index.js": "const f = \"register\" + \"Plugin\"; f(x);" };
  assertThrows(() => assertPluginSystemUntouched(concatSources), "touches the plugin system");
  // 반례 3 (#9): core 파일을 일부만 넘기면 FAIL이다 — 호출자 위임 구멍 차단.
  assertThrows(() => assertPluginSystemUntouched({ "token-guard.js": sources["token-guard.js"] }), "missing");
  return "0 forbidden patterns across 16 core files; concat bypass and partial-file counter-examples throw";
});

run("PL3", "플러그인 추가 검증은 PC-ONLY — 확인 전에는 '동작한다'고 보고 금지", () => {
  const pending = pluginAddVerificationRecord({ pluginId: "example-plugin" });
  assert(pending.status === "pc-only-pending" && pending.checkedOnPc === false, "pending until PC check");
  assert(assertPluginAddNotClaimedBeforePc(pending) === true, "pending record is honest");
  assertThrows(() => assertPluginAddNotClaimedBeforePc({ checkedOnPc: false, status: "checked-on-pc" }),
    "must not be reported as verified");
  // #10: 반대 불일치(checkedOnPc:true인데 status가 pending)도 FAIL이다.
  assertThrows(() => assertPluginAddNotClaimedBeforePc(
    { checkedOnPc: true, status: "pc-only-pending", observedBeforePatch: true, observedAfterPatch: true }),
    "disagree");
  // Q4: 레코드가 아예 없어도 통과하지 않는다. pluginId 없는 기록은 무효다.
  assertThrows(() => assertPluginAddNotClaimedBeforePc(null), "record is required");
  assertThrows(() => pluginAddVerificationRecord({ pluginId: null }), "needs a pluginId");
  assertThrows(() => pluginAddVerificationRecord({}), "needs a pluginId");
  // PC 확인 기록은 before/after 두 시점 관찰이 모두 있어야 한다.
  assertThrows(() => assertPluginAddNotClaimedBeforePc(
    { checkedOnPc: true, status: "checked-on-pc", observedBeforePatch: true, observedAfterPatch: false }),
    "before-patch and after-patch");
  const checked = pluginAddVerificationRecord({
    pluginId: "example-plugin", checkedOnPc: true,
    observedBeforePatch: true, observedAfterPatch: true,
  });
  assert(checked.status === "checked-on-pc", "PC-checked record allowed");
  assert(assertPluginAddNotClaimedBeforePc(checked) === true, "complete PC record passes");
  return "plugin add is pc-only-pending; fake verification rejected";
});

run("PL4", "패치 07 플러그인 보존 문서 존재 — do-not-touch 명시", () => {
  assert(existsSync(join(STAGING, "patches", "07-plugin-preservation.patch.md")), "missing patch 07");
  const doc = readFileSync(join(STAGING, "patches", "07-plugin-preservation.patch.md"), "utf8");
  assert(doc.includes("건드리지"), "patch 07 must state do-not-touch");
  const index = readFileSync(join(STAGING, "patches", "00-patch-index.md"), "utf8");
  assert(index.includes("07"), "patch index must list 07");
  return "patch 07 present, do-not-touch stated, index lists 07";
});

run("TG10", "T5b files=[] 허용 — 파일이 필요 없는 하위 작업(계획·검토·결정)", () => {
  const ctx = childContextFor({ id: "t-plan", title: "계획 세우기", files: [] });
  assert(ctx.files.length === 0, "no files needed");
  assert(checkChildContext(ctx) === true, "file-less sub-task passes");
  return "files=[] is allowed by policy; subTask presence is the evidence";
});

// ---------------------------------------------------------------- RC 역할 정정 (v2.2, 주인님 정정)
run("RC0", "제어는 편의성·지시 계층, 실행은 코어 — MuseBot은 코어를 대체하지 않는다", () => {
  assert(MUSEBOT_ROLE.includes("convenience"), "role states convenience");
  assert(MUSEBOT_ROLE.includes("instruction"), "role states instruction layer");
  assert(MUSEBOT_ROLE.includes("Mixdog core"), "role states execution is by Mixdog core");
  assert(MUSEBOT_DOES_NOT_REPLACE_CORE === true, "does not replace core");
  assert(typeof MUSEBOT_CONTROLS === "string" && MUSEBOT_CONTROLS.includes("all functions"),
    "controls all functions via the convenience/instruction layer");
  // 오케스트레이터는 계획만 한다 — 실행하지 않는다. splitGoal은
  // 하위 작업 목록만 만들고, planChildSessions는 그룹만 나눈다.
  const subs = splitGoal("goal");
  assert(subs.length === 1 && subs[0].status === "planned", "orchestrator only plans");
  return "control at the convenience/instruction layer; execution by the core";
});

// ---------------------------------------------------------------- MO 내부 진행사항 감시 (v2.2 추가 지시)
run("MO1", "작업 큐·로그 감시 — running/queued 집계, 로그는 읽기만", () => {
  const q = monitorWorkQueue({
    running: [childSessionRecord({ title: "t1", status: "working" })],
    queued: [childSessionRecord({ title: "t2", status: "planned" })],
  });
  assert(q.section === "work-queue" && q.total === 2, "total 2");
  assert(q.running === 1 && q.queued === 1, "1 running, 1 queued");
  assert(q.byStatus.working === 1 && q.byStatus.planned === 1, "status counts");
  assert(q.logSummary.entries === 2 && q.logSummary.note.includes("read-only"), "log is read-only summary");
  assertThrows(() => monitorWorkQueue(null), "record is required");
  return "queue 2 items aggregated; monitor writes no log";
});

run("MO2", "자식 세션 진행 감시 — 상태 집계 + 실패 목록", () => {
  const m = monitorChildSessions([
    childSessionRecord({ title: "t1", status: "done", prUrl: "https://example.invalid/pr/1", testResult: "pass 3/3" }),
    childSessionRecord({ title: "t2", status: "failed" }),
    childSessionRecord({ title: "t3", status: "working" }),
  ]);
  assert(m.section === "child-sessions" && m.total === 3, "total 3");
  assert(m.byStatus.done === 1 && m.byStatus.failed === 1 && m.byStatus.working === 1, "status counts");
  assert(m.failed.length === 1 && m.failed[0].title === "t2", "failed list has t2 only");
  assert(m.records[0].prUrl && m.records[0].testResult === "pass 3/3", "PR + test result visible");
  assertThrows(() => monitorChildSessions([{ title: "x", status: "bogus" }]), "unknown child session status");
  assertThrows(() => monitorChildSessions("not-an-array"), "must be an array");
  return "3 sessions: 1 done, 1 failed, 1 working; failed list isolated";
});

run("MO3", "CI 감시 — 실행 기록 읽기만, 실패 목록, 알 수 없는 상태 FAIL", () => {
  const m = monitorCi([
    { id: "ci-1", status: "passed", prUrl: "https://example.invalid/pr/1" },
    { id: "ci-2", status: "failed", prUrl: "https://example.invalid/pr/2" },
    { id: "ci-3", status: "running" },
  ]);
  assert(m.section === "ci" && m.total === 3, "total 3");
  assert(m.byStatus.passed === 1 && m.byStatus.failed === 1 && m.byStatus.running === 1, "status counts");
  assert(m.failed.length === 1 && m.failed[0].id === "ci-2", "failed list has ci-2 only");
  assert(m.note.includes("does not run CI"), "monitor does not run CI");
  assert(CI_RUN_STATUSES.length === 5, "5 CI statuses");
  assertThrows(() => monitorCi([{ id: "x", status: "exploded" }]), "unknown CI run status");
  return "CI 3 runs observed; MuseBot runs no CI";
});

run("MO4", "스케줄 감시 — scheduler.js 판정 재사용, 만들거나 실행하지 않음", () => {
  const s1 = createSchedule({ time: "09:00", task: "아침 PR 요약" });
  const s2 = createSchedule({ time: "10:00", task: "Latency 주 1회" });
  const ctx = {
    nowTime: "09:00", today: "2026-12-10",
    windowStart: "08:00", windowEnd: "09:00",
    shouldRunFn: shouldRun, detectMissedRunsFn: detectMissedRuns,
  };
  const m = monitorSchedules([s1, s2], ctx);
  assert(m.section === "schedules" && m.total === 2, "total 2");
  assert(m.due.length === 1 && m.due[0].task === "아침 PR 요약", "09:00 due");
  assert(m.missed.length === 1 && m.missed[0].task === "아침 PR 요약", "09:00 in the 08:00-09:00 gap is missed");
  // 판정 함수 없이 호출하면 FAIL — 판정 로직 재구현 금지.
  assertThrows(() => monitorSchedules([s1], { nowTime: "09:00", today: "2026-12-10", windowStart: "08:00", windowEnd: "09:00" }),
    "must reuse scheduler.js");
  return "due 1, missed 1; judgements reused from scheduler.js";
});

run("MO5", "전체 스냅샷 — 5개 섹션, 동결, 입력 변경 없음", () => {
  const bot = createBot({ goal: "g" });
  const sessions = [childSessionRecord({ title: "t1", status: "working" })];
  const before = JSON.stringify(sessions);
  const snap = createMonitorSnapshot({
    bot,
    queue: { running: sessions, queued: [] },
    childSessions: sessions,
    ciRuns: [{ id: "ci-1", status: "passed" }],
    schedules: [createSchedule({ time: "09:00", task: "아침 PR 요약" })],
    scheduleContext: {
      nowTime: "09:00", today: "2026-12-10",
      windowStart: "08:00", windowEnd: "09:00",
      shouldRunFn: shouldRun, detectMissedRunsFn: detectMissedRuns,
    },
  });
  const v = validateMonitorSnapshot(snap);
  assert(v.valid, v.errors.join("; "));
  assert(snap.kind === "monitor-snapshot" && snap.schemaVersion === 1, "snapshot identity");
  assert(snap.bot.goal === "g" && snap.bot.status === "active", "bot section present");
  assert(snap.workQueue.total === 1 && snap.childSessions.total === 1, "queue + sessions present");
  assert(snap.ci.total === 1 && snap.schedules.total === 1, "CI + schedules present");
  assert(Object.isFrozen(snap), "snapshot frozen");
  assert(JSON.stringify(sessions) === before, "inputs unchanged — monitor is read-only");
  assert(MONITOR_SECTIONS.length === 5, "5 monitor sections");
  assert(MUSEBOT_CAPABILITIES.includes("monitor.snapshot")
    && MUSEBOT_CAPABILITIES.includes("monitor.ci")
    && MUSEBOT_CAPABILITIES.includes("monitor.schedules"), "monitor capabilities advertised");
  // 스케줄 없으면 schedules 섹션은 null이다.
  const noSched = createMonitorSnapshot({ bot, childSessions: sessions, ciRuns: [] });
  assert(noSched.schedules === null, "no schedule context → schedules null");
  assert(validateMonitorSnapshot(noSched).valid, "snapshot without schedules is valid");
  // 섹션 누락 스냅샷은 FAIL.
  const broken = { ...snap };
  delete broken.ci;
  assert(validateMonitorSnapshot(broken).valid === false, "missing ci section must FAIL");
  return "5-section frozen snapshot; inputs untouched; monitor capabilities advertised";
});

run("MO6", "감시 경계 — CI 실패가 Needs You 결정을 자동 생성하지 않음", () => {
  // CI 실패는 스냅샷의 failed 목록에만 담긴다. 조건 기반 트리거(S3
  // 보류)와 같으므로, 자동 결정 생성은 하지 않는다. 사용자가 스냅샷을
  // 보고 Needs You에서 직접 결정한다.
  const m = monitorCi([{ id: "ci-9", status: "failed", prUrl: "https://example.invalid/pr/9" }]);
  assert(m.failed.length === 1, "failed CI visible in snapshot");
  const inbox = createInbox();
  assert(isEmpty(inbox) === true, "no Needs You item is auto-created by monitoring");
  return "CI failure is visible, not auto-decided";
});

run("MO7", "딥시크 모니터 리뷰 수정 — 깊은 동결·시간 검증·큐 계약·시간 주입", () => {
  // #2: 깊은 동결 — bot, workQueue.byStatus, schedules.due 원소까지 가변 불가.
  const snap = createMonitorSnapshot({
    bot: createBot({ goal: "g" }),
    queue: { running: [childSessionRecord({ title: "t1", status: "working" })], queued: [] },
    childSessions: [childSessionRecord({ title: "t1", status: "working" })],
    ciRuns: [{ id: "ci-1", status: "passed" }],
    schedules: [createSchedule({ time: "09:00", task: "아침 PR 요약" })],
    scheduleContext: {
      nowTime: "09:00", today: "2026-12-10",
      windowStart: "08:00", windowEnd: "09:00",
      shouldRunFn: shouldRun, detectMissedRunsFn: detectMissedRuns,
    },
    now: "2026-12-10T00:00:00.000Z",
  });
  assert(snap.emittedAt === "2026-12-10T00:00:00.000Z", "injected now is used as emittedAt");
  assert(Object.isFrozen(snap.workQueue.byStatus), "workQueue.byStatus frozen");
  assert(Object.isFrozen(snap.bot), "bot frozen");
  assert(Object.isFrozen(snap.schedules.due[0]), "schedules.due element frozen");
  assert(Object.isFrozen(snap.schedules.missed[0].missedRuns), "missedRuns frozen");
  assert(validateMonitorSnapshot(snap).valid, "deep-frozen snapshot validates");
  // #3: 얕게 동결된 스냅샷은 FAIL이다.
  const shallow = { ...snap, workQueue: { ...snap.workQueue, byStatus: { ...snap.workQueue.byStatus } } };
  Object.freeze(shallow);
  assert(validateMonitorSnapshot(shallow).valid === false, "shallow-frozen snapshot must FAIL");
  // #4: windowStart/windowEnd 없으면 모니터가 명확한 오류를 먼저 던진다.
  assertThrows(() => monitorSchedules(
    [createSchedule({ time: "09:00", task: "t" })],
    { nowTime: "10:00", today: "2026-12-10", shouldRunFn: shouldRun, detectMissedRunsFn: detectMissedRuns },
  ), "windowStart must be HH:MM");
  // #1/#6: status 없는 항목은 FAIL, items+running/queued 동시 제공도 FAIL.
  assertThrows(() => monitorWorkQueue({ queued: [{ id: "a" }], items: [{ id: "a" }] }), "not both");
  assertThrows(() => monitorWorkQueue({ items: [{ id: "a" }] }), "valid status");
  assertThrows(() => monitorWorkQueue({
    running: [{ status: "working" }], queued: [{ status: "planned" }], items: [{ status: "done" }],
  }), "not both");
  // #8: bot.lastActivityAt가 ISO가 아니면 FAIL.
  assertThrows(() => createMonitorSnapshot({
    bot: { id: "b", goal: "g", status: "active", lastActivityAt: "not-a-date" },
    childSessions: [], ciRuns: [],
  }), "lastActivityAt must be an ISO");
  return "deep freeze, window validation, queue contract, time injection all enforced";
});

// ---------------------------------------------------------------- 결과
console.log("== MuseBot v2.1 virtual-exec ==");
for (const [id, status, name, detail] of results) {
  console.log(`${status.padEnd(9)} ${id.padEnd(5)} ${name}${detail ? ` — ${detail}` : ""}`);
}
console.log(`--\nPASS ${pass} / FAIL ${fail} / DEFERRED ${deferred} / VIRTUAL ${virtual} / TOTAL ${results.length}`);
if (fail > 0) {
  console.log(`ERRORS: ${fail}`);
  process.exit(1);
} else {
  console.log("ERRORS: 0");
}
