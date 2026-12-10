// Control-routes exhaustive probe (round 4, R4) — 2026-12-10.
// Tests the 10 control/instruction routes: menu, IPC, manifest, route
// priority, lock, scheduler, Needs You, token guard, monitor, plugins.
// Plus re-checks of the 10 known defects (A07, A13, R3-01/02/11/12/13/
// 19/21/43) — recorded as FAIL again if still present, never fixed.
// Run: node core/test/control-routes-probe.mjs
// Exit 0 even with FAILs (counts are the report).
import { mkdtempSync, statSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as L from "../muse-login.js";
import * as S from "../musebot-settings.js";
import * as N from "../needs-you.js";
import * as T from "../templates.js";
import * as SC from "../scheduler.js";
import * as O from "../orchestrator.js";
import * as RC from "../remote-command.js";
import * as RP from "../route-priority.js";
import * as LK from "../single-writer-lock.js";
import * as ST from "../storage.js";
import * as TG from "../token-guard.js";
import * as MN from "../monitor.js";
import * as CM from "../capability-manifest.js";
import * as PP from "../plugin-preservation.js";
import * as IX from "../index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CORE_DIR = dirname(HERE);
const results = [];
function check(id, name, fn) {
  try {
    const r = fn();
    if (r === false) throw new Error("returned false");
    results.push({ id, name, status: "PASS", detail: typeof r === "string" ? r : "" });
  } catch (e) {
    if (e && e.__deferred) { results.push({ id, name, status: "DEFERRED", detail: e.message }); return; }
    results.push({ id, name, status: "FAIL", detail: e.message });
  }
}
function defer(reason) { const e = new Error(reason); e.__deferred = true; throw e; }
function throws(fn, re) {
  try { fn(); } catch (e) { if (re && !re.test(e.message)) throw new Error(`wrong error: ${e.message}`); return; }
  throw new Error("did not throw");
}
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || "mismatch"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };
const ok = (v, m) => { if (!v) throw new Error(m || "not truthy"); };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const src = (f) => readFileSync(join(CORE_DIR, f), "utf8");
const coreSources = () => { const o = {}; for (const f of readdirSync(CORE_DIR).filter((x) => x.endsWith(".js"))) o[f] = src(f); return o; };
const menuSel = { provider: "pM", model: "mM" };
const profileLead = { routes: { lead: { provider: "pP", model: "mP", effort: "medium" } } };
const freshInbox = () => N.createInbox();

// ---------- 1. 메뉴 클릭 루트 ----------
check("R4-01", "메뉴 7개: id 유일, kind 6 view + 1 link", () => {
  eq(IX.MENU_ITEMS_7.length, 7);
  eq(new Set(IX.MENU_ITEM_IDS_7).size, 7, "duplicate menu id");
  eq(IX.MENU_ITEMS_7.filter((m) => m.kind === "view").length, 6);
  eq(IX.MENU_ITEMS_7.filter((m) => m.kind === "link").length, 1);
  return `ids=${IX.MENU_ITEM_IDS_7.join(",")}`;
});
check("R4-02", "메뉴 지시: 7번째만 기존 설정 링크, 나머지는 화면", () => {
  const link = IX.MENU_ITEMS_7.find((m) => m.kind === "link");
  eq(link.id, "api-input-provider-settings-link");
  eq(link.target, "existing-provider-settings", "link must point at existing provider settings, not a new input");
  ok(IX.MENU_ITEMS_7.slice(0, 6).every((m) => m.kind === "view"), "first 6 must be views");
  return "link target=existing-provider-settings";
});
check("R4-03", "메뉴 지시: model-select 선택 → buildDesktopOverride 정상", () => {
  const o = RP.buildDesktopOverride(menuSel);
  eq(o.provider, "pM"); eq(o.model, "mM");
  ok(!("effort" in o), "override must carry provider/model only");
  return JSON.stringify(o);
});
check("R4-04", "메뉴 지시: 빈 선택(null) → override null, 프로필 그대로", () => {
  eq(RP.buildDesktopOverride(null), null);
  const r = RP.resolveCallRoute({ menuSelection: null, profile: profileLead });
  eq(r.leadSource, "profile"); eq(r.route.provider, "pP");
  return "null selection -> profile lead";
});
check("R4-05", "메뉴 지시: 손상 선택(provider만/model만) → throw", () => {
  throws(() => RP.buildDesktopOverride({ provider: "p" }), /both provider and model/);
  throws(() => RP.buildDesktopOverride({ model: "m" }), /both provider and model/);
  throws(() => RP.resolveCallRoute({ menuSelection: { provider: "p" }, profile: profileLead }), /both provider and model/);
  return "3 damaged selections all throw";
});
check("R4-06", "메뉴 지시: 모르는 메뉴 id는 목록에 없음", () => {
  ok(!IX.MENU_ITEM_IDS_7.includes("musebot-settings-new"), "unknown id must not be listed");
  ok(!IX.MENU_ITEM_IDS_7.includes(""), "empty id must not be listed");
  return "unknown ids absent from MENU_ITEM_IDS_7";
});
check("R4-07", "메뉴 지시: 반복 클릭 동일 선택 → 동일 override (결정적)", () => {
  const outs = Array.from({ length: 5 }, () => JSON.stringify(RP.buildDesktopOverride(menuSel)));
  ok(outs.every((x) => x === outs[0]), "repeated clicks differ");
  return outs[0];
});
check("R4-08", "메뉴 지시: enabled:false 설정에서도 메뉴 목록은 그대로", () => {
  const cfg = IX.createConfig({ enabled: false });
  eq(IX.isEnabled(cfg), false);
  eq(IX.MENU_ITEMS_7.length, 7, "menu list must not shrink when disabled");
  return "disabled config still lists 7 menus";
});

// ---------- 2. IPC 루트 ----------
check("R4-09", "IPC: ipc-musebot.ts가 스테이징에 없음 (핸들러 실행 불가)", () => {
  if (existsSync(join(CORE_DIR, "ipc-musebot.ts")) || existsSync(join(CORE_DIR, "ipc-musebot.js"))) throw new Error("ipc-musebot file unexpectedly present");
  defer("스테이징에 ipc-musebot.ts 없음 — MERGE-STATUS.md: 671바이트 채널 목록만 있는 신규 파일, 핸들러 본체 없음. PC/병합본에서만 확인 가능");
});
check("R4-10", "IPC: getOrCreateMusebotDeviceId가 스테이징 JS에 없음", () => {
  const all = Object.values(coreSources()).join("\n");
  if (/getOrCreateMusebotDeviceId/.test(all)) throw new Error("function unexpectedly present");
  defer("스테이징 16개 core 파일에 getOrCreateMusebotDeviceId 없음 — MERGE-STATUS.md: ipc-musebot.ts 확장 예정 항목. PC에서만 확인 가능");
});
check("R4-11", "IPC: 세션 사이드바 배선(openMuseBotView)이 스테이징에 없음", () => {
  const all = Object.values(coreSources()).join("\n");
  if (/openMuseBotView/.test(all)) throw new Error("openMuseBotView unexpectedly present");
  defer("스테이징에 openMuseBotView 없음 — MERGE-STATUS.md 패치 02-1: session-sidebar.tsx에 없음, agents 렌더링은 session-sidebar-render 경유 위임. PC에서만 확인 가능");
});
check("R4-12", "IPC: 새 채널 9개 목록은 패치 문서에만 있음 (실행 불가)", () => {
  const patch = readFileSync(join(CORE_DIR, "..", "patches", "02-menu-7.patch.md"), "utf8");
  for (const ch of ["musebot:bot-list", "musebot:bot-create", "musebot:needs-you-list", "musebot:needs-you-decide", "musebot:schedule-list", "musebot:schedule-create", "musebot:template-list", "musebot:model-select-this-task", "musebot:queue-log"]) {
    if (!patch.includes(ch)) throw new Error(`channel missing from patch doc: ${ch}`);
  }
  defer("9개 채널은 패치 02-4 문서에만 존재 — 스테이징 JS에서 호출/등록 불가. 실제 채널 등록·호출은 PC 데스크톱에서만 확인 가능");
});
check("R4-13", "IPC: manifest 전송은 새 IPC 없음 (설계 확인)", () => {
  ok(src("capability-manifest.js").includes("No new IPC"), "manifest must state no new IPC");
  ok(readFileSync(join(CORE_DIR, "..", "patches", "03-capability-manifest.patch.md"), "utf8").includes("새 IPC 없음"), "patch 03 must state no new IPC");
  return "manifest: no new IPC by design (post-normalize, existing path)";
});
check("R4-14", "IPC: 모니터는 새 IPC 없음 (설계 확인)", () => {
  ok(src("monitor.js").includes("새 IPC"), "monitor must state no new IPC");
  ok(!/ipc|invoke|handle\(/.test(src("monitor.js").replace(/새 IPC.*$/m, "")), "monitor source must not call IPC");
  return "monitor: no new IPC by design (reads existing records)";
});
check("R4-15", "IPC: 메뉴 디스패치는 기존 IPC 경유 (설계상, 실행 미확인)", () => {
  // Repo layout: the statement lives in the menu patch doc, not the repo
  // root README (original Mixdog README). Same design fact, same intent.
  ok(readFileSync(join(CORE_DIR, "..", "patches", "02-menu-7.patch.md"), "utf8").includes("기존 IPC"), "patch doc must state existing IPC");
  defer("설계상 기존 IPC 경유이나, 실제 IPC 왕복(렌더러→메인→exec)은 스테이징에서 실행 불가. PC 데스크톱에서만 확인 가능");
});
check("R4-16", "IPC: sender guard(createSenderGuardedHandle) 스테이징에 없음", () => {
  const all = Object.values(coreSources()).join("\n");
  if (/createSenderGuardedHandle/.test(all)) throw new Error("guard unexpectedly present");
  defer("스테이징에 sender guard 없음 — 패치 02-4 문서상 모든 핸들은 sender-guarded handle 경유. PC에서만 확인 가능");
});

// ---------- 3. Manifest 루트 ----------
const goodManifest = (seam) => CM.createManifest({ seam, deviceId: "d1", capabilities: ["bot.create"], boundary: { toolMode: "full" } });
check("R4-17", "Manifest: 3개 seam 각각 유효 생성", () => {
  for (const seam of CM.MANIFEST_SEAMS) { const m = goodManifest(seam); eq(m.seam, seam); eq(m.schemaVersion, 1); }
  return `seams=${CM.MANIFEST_SEAMS.join(",")}`;
});
check("R4-18", "Manifest: 빈 capabilities → 유효 (빈 배열 허용)", () => {
  const m = CM.createManifest({ seam: "agents", deviceId: "d1", capabilities: [], boundary: { toolMode: null } });
  eq(m.capabilities.length, 0); eq(m.boundary.toolMode, null);
  return "empty capabilities ok, toolMode null explicit";
});
check("R4-19", "Manifest: 손상 — seam 모름/deviceId 없음/boundary 없음 → throw", () => {
  throws(() => CM.createManifest({ seam: "nope", deviceId: "d", boundary: { toolMode: "full" } }), /unknown seam/);
  throws(() => CM.createManifest({ seam: "agents", deviceId: "", boundary: { toolMode: "full" } }), /deviceId is required/);
  throws(() => CM.createManifest({ seam: "agents", deviceId: "d" }), /boundary is required/);
  throws(() => CM.createManifest({ seam: "agents", deviceId: "d", boundary: {} }), /toolMode is required/);
  return "4 damaged manifests all throw";
});
check("R4-20", "Manifest: emit 스냅샷 동결 + 재emit 동일 내용", () => {
  const m = goodManifest("agents");
  const s1 = CM.emitManifestSnapshot(m), s2 = CM.emitManifestSnapshot(m);
  eq(JSON.stringify(s1), JSON.stringify(s2));
  ok(Object.isFrozen(s1), "snapshot must be frozen");
  throws(() => { "use strict"; s1.seam = "exec-route"; }, /read only|Cannot assign/);
  return "repeat emit identical + frozen";
});
check("R4-21", "Manifest: exec-route 스냅샷 — 정상 + protocol 누락 throw", () => {
  const m = CM.manifestFromEffectiveRoute({ deviceId: "d1", effectiveRoute: { provider: "p", model: "m", protocol: "openai-chat", auth: "key", baseUrlPresent: true } });
  eq(m.seam, "exec-route");
  throws(() => CM.manifestFromEffectiveRoute({ deviceId: "d1", effectiveRoute: { provider: "p", model: "m", protocol: "custom-http", auth: "key", baseUrlPresent: true } }), /protocol/);
  throws(() => CM.manifestFromEffectiveRoute({ deviceId: "d1", effectiveRoute: { provider: "p", protocol: "openai-chat", auth: "key", baseUrlPresent: true } }), /provider and model/);
  return "exec-route seam ok";
});
check("R4-22", "Manifest: agents 스냅샷 — 중복 throw, shipped 9개", () => {
  eq(CM.SHIPPED_AGENT_ROLES.length, 9);
  const s = CM.agentsSnapshotFromRegistry({ deviceId: "d1", registryAgents: CM.SHIPPED_AGENT_ROLES });
  eq(s.agents.length, 9);
  throws(() => CM.agentsSnapshotFromRegistry({ deviceId: "d1", registryAgents: ["a", "a"] }), /duplicate/);
  throws(() => CM.agentsSnapshotFromRegistry({ deviceId: "d1", registryAgents: "not-array" }), /array/);
  return `shipped agents=${CM.SHIPPED_AGENT_ROLES.join(",")}`;
});
check("R4-23", "Manifest: 반복 emit 10회 동일 결과", () => {
  const m = goodManifest("provider-auth");
  const outs = Array.from({ length: 10 }, () => JSON.stringify(CM.emitManifestSnapshot(m)));
  ok(outs.every((x) => x === outs[0]), "repeat emits differ");
  return "10 emits identical";
});
check("R4-24", "Manifest: validate — 필드 누락/버전 불일치 invalid", () => {
  const m = goodManifest("agents");
  eq(CM.validateManifest(m).valid, true);
  eq(CM.validateManifest({ ...m, deviceId: undefined }).valid, false);
  eq(CM.validateManifest({ ...m, schemaVersion: 99 }).valid, false);
  return "missing field + version 99 both invalid";
});

// ---------- 4. 라우트 우선순위 루트 ----------
check("R4-25", "라우트: 메뉴 vs 프로필 lead → 메뉴 승, 프로필 불변", () => {
  const before = JSON.stringify(profileLead);
  const r = RP.resolveCallRoute({ menuSelection: menuSel, profile: profileLead });
  eq(r.leadSource, "menu"); eq(r.route.provider, "pM");
  eq(r.overriddenLead.overridden, true); eq(r.overriddenLead.provider, "pP");
  eq(JSON.stringify(profileLead), before, "profile mutated");
  return r.log;
});
check("R4-26", "라우트 F3: 메뉴 승리는 해당 호출만 — 다음 호출은 프로필 lead", () => {
  RP.resolveCallRoute({ menuSelection: menuSel, profile: profileLead });
  const r2 = RP.resolveCallRoute({ menuSelection: null, profile: profileLead });
  eq(r2.leadSource, "profile"); eq(r2.route.provider, "pP");
  return "second call without menu returns to profile lead";
});
check("R4-27b", "라우트: resolveCallRoute 단독 호출도 프로필 lead 누락을 잡는다", () => {
  throws(() => RP.resolveCallRoute({ menuSelection: null, profile: { routes: { lead: { provider: "p" } } } }), /profile lead needs both provider and model/);
  return "model 누락 throw 확인";
});
const guardProfileMissingModel = () => ({
  menuSelection: null, profile: { routes: { lead: { provider: "p" } } }, executingRole: null,
  usageLog: true, autoEffortEnabled: true, autoEffortFlags: [],
  childContext: { subTask: { id: "s" }, files: [] },
  claimedRole: "lead", claimedLead: false, providerConfigByRole: {},
});
check("R4-27", "라우트: provider/model 누락 → throw (메뉴·가드 경유 프로필)", () => {
  throws(() => RP.resolveCallRoute({ menuSelection: { provider: "p" }, profile: profileLead }), /both provider and model/);
  // 프로필 lead 누락: resolveCallRoute 단독 호출은 model undefined를 그대로 통과시킴
  // (R4-27b 별도 기록). 단, 정식 경유인 guardExecCall은 T1이 잡는다.
  const bad = guardProfileMissingModel();
  throws(() => TG.guardExecCall(bad), /needs provider and model/);
  return "menu missing throws; guardExecCall blocks profile-lead missing model (T1)";
});
check("R4-28", "라우트: 메뉴도 프로필도 없음 → throw", () => {
  throws(() => RP.resolveCallRoute({ profile: null }), /no route/);
  throws(() => RP.resolveCallRoute({}), /no route/);
  return "empty call throws no route";
});
check("R4-29", "라우트: leadFallback만 있는 프로필 → fallback이 lead", () => {
  const r = RP.resolveCallRoute({ profile: { routes: {}, leadFallback: { provider: "pF", model: "mF" } } });
  eq(r.leadSource, "profile"); eq(r.route.provider, "pF");
  return "leadFallback used as lead";
});
check("R4-30", "라우트: executingRole이 리터럴 lead보다 우선", () => {
  const p = { routes: { lead: { provider: "pL", model: "mL" }, worker: { provider: "pW", model: "mW" } } };
  const r = RP.resolveCallRoute({ profile: p, executingRole: "worker" });
  eq(r.route.provider, "pW");
  return "executing role route wins over literal lead";
});
check("R4-31", "라우트: 비-lead 역할은 프로필에서만, 메뉴로 변경 불가", () => {
  const p = { routes: { reviewer: { provider: "pB", model: "mB" } } };
  const r = RP.resolveRoleRoute("reviewer", p);
  eq(r.provider, "pB");
  throws(() => RP.resolveRoleRoute("reviewer", null), /profile is required/);
  throws(() => RP.resolveRoleRoute("no-such-role", p), /unknown role/);
  return "non-lead roles come from profile only";
});
check("R4-32", "라우트: 동시/반복 동일 호출 5회 동일 결과", () => {
  const outs = Array.from({ length: 5 }, () => JSON.stringify(RP.resolveCallRoute({ menuSelection: menuSel, profile: profileLead })));
  ok(outs.every((x) => x === outs[0]), "repeat resolutions differ");
  return "5 identical resolutions";
});

// ---------- 5. 락 루트 ----------
const tmpDir = () => mkdtempSync(join(tmpdir(), "musebot-r4-lock-"));
check("R4-33", "락: acquire/release 정상", () => {
  const d = tmpDir();
  const lock = LK.acquireLock(d);
  eq(LK.isLocked(d), true);
  LK.releaseLock(lock);
  eq(LK.isLocked(d), false);
  rmSync(d, { recursive: true, force: true });
  return "acquire -> locked -> release -> unlocked";
});
check("R4-34", "락: 동시 acquire 2개 → 두 번째 busy throw", () => {
  const d = tmpDir();
  const lock = LK.acquireLock(d);
  throws(() => LK.acquireLock(d), /another Mixdog writer is running/);
  LK.releaseLock(lock); rmSync(d, { recursive: true, force: true });
  return "second concurrent acquire busy";
});
check("R4-35", "락: withLock throw 후 해제", () => {
  const d = tmpDir();
  throws(() => LK.withLock(d, () => { throw new Error("boom"); }), /boom/);
  eq(LK.isLocked(d), false, "lock leaked after throw");
  rmSync(d, { recursive: true, force: true });
  return "throw inside withLock still releases";
});
check("R4-36", "락: 중첩 withLock은 busy로 실패", () => {
  const d = tmpDir();
  throws(() => LK.withLock(d, () => LK.withLock(d, () => "inner")), /another Mixdog writer is running/);
  eq(LK.isLocked(d), false);
  rmSync(d, { recursive: true, force: true });
  return "nested withLock busy";
});
check("R4-37", "락: 좀비 락(수동 파일) 영구 busy — 만료 없음 (설계)", () => {
  const d = tmpDir();
  writeFileSync(join(d, LK.LOCK_FILE_NAME), JSON.stringify({ pid: 1, acquiredAt: "2020-01-01T00:00:00.000Z" }));
  throws(() => LK.acquireLock(d), /another Mixdog writer is running/);
  eq(LK.isLocked(d), true);
  rmSync(d, { recursive: true, force: true });
  return "6-year-old zombie lock still blocks (no expiry by design)";
});
check("R4-38", "락: 락 파일 권한 0600 + pid/acquiredAt 기록", () => {
  const d = tmpDir();
  const lock = LK.acquireLock(d);
  eq(statSync(lock.path).mode & 0o777, 0o600);
  const rec = JSON.parse(readFileSync(lock.path, "utf8"));
  eq(rec.pid, process.pid); ok(typeof rec.acquiredAt === "string");
  LK.releaseLock(lock); rmSync(d, { recursive: true, force: true });
  return `mode=0600 pid=${rec.pid}`;
});
check("R4-39", "락: 동시 쓰기 2개 순차 withLock 둘 다 성공 순서대로", () => {
  const d = tmpDir();
  const order = [];
  LK.withLock(d, () => order.push("first"));
  LK.withLock(d, () => order.push("second"));
  eq(order.join(","), "first,second");
  rmSync(d, { recursive: true, force: true });
  return "sequential writes both succeed in order";
});
check("R4-40", "락: 반복 acquire/release 20회", () => {
  const d = tmpDir();
  for (let i = 0; i < 20; i++) { const l = LK.acquireLock(d); LK.releaseLock(l); }
  eq(LK.isLocked(d), false);
  rmSync(d, { recursive: true, force: true });
  return "20 acquire/release cycles clean";
});

// ---------- 6. 스케줄러 루트 ----------
const sched = (time, task = "t", enabled = true) => SC.createSchedule({ time, task, enabled });
check("R4-41", "스케줄: 시간 도달 due / 미도달 not due / 비활성화 not due", () => {
  eq(SC.shouldRun(sched("09:00"), "09:00", "2026-12-10"), true);
  eq(SC.shouldRun(sched("09:00"), "08:59", "2026-12-10"), false);
  eq(SC.shouldRun(sched("09:00", "t", false), "09:00", "2026-12-10"), false);
  return "due / not-yet / disabled all correct";
});
check("R4-42", "스케줄: 같은 분 2번 폴링해도 1번만 due (중복 폴링)", () => {
  const s = SC.markScheduleRan(sched("09:00"), "2026-12-10T09:00:00.000Z");
  eq(SC.shouldRun(s, "09:00", "2026-12-10"), false, "second poll in same minute must not be due");
  return "duplicate poll in same minute suppressed";
});
check("R4-43", "스케줄: catch-up 없음 — 지나간 시간은 missed만 기록", () => {
  const missed = SC.detectMissedRuns([sched("09:00")], "08:00", "10:00");
  eq(missed.length, 1);
  eq(missed[0].missedRuns[0].action, "missed — no catch-up");
  eq(SC.shouldRun(sched("09:00"), "10:00", "2026-12-10"), false, "passed time must not run late");
  return "missed recorded, never auto-run";
});
check("R4-44", "스케줄: 자정 넘김 missed (23:00→01:00, 00:30)", () => {
  const missed = SC.detectMissedRuns([sched("00:30")], "23:00", "01:00");
  eq(missed.length, 1, "midnight wrap must catch 00:30");
  return "midnight wrap missed detected";
});
check("R4-45", "스케줄: 겹치는 스케줄 3개 모두 due", () => {
  const due = SC.dueSchedules([sched("09:00", "a"), sched("09:00", "b"), sched("09:00", "c")], "09:00", "2026-12-10");
  eq(due.length, 3);
  return "3 overlapping schedules all due";
});
check("R4-46", "스케줄: 손상 시간 25:00/99:99/빈 task throw", () => {
  throws(() => SC.createSchedule({ time: "25:00", task: "t" }), /out of range/);
  throws(() => SC.createSchedule({ time: "99:99", task: "t" }), /out of range/);
  throws(() => SC.createSchedule({ time: "9:00", task: "t" }), /HH:MM/);
  throws(() => SC.createSchedule({ time: "09:00", task: "" }), /required/);
  return "4 damaged schedules all throw";
});
check("R4-47", "스케줄: 조건 트리거 3종 거부 (v2.1 보류)", () => {
  for (const c of SC.DEFERRED_CONDITION_TRIGGERS) throws(() => SC.createConditionTrigger({ condition: c, task: "t" }), /deferred/);
  return `deferred: ${SC.DEFERRED_CONDITION_TRIGGERS.join(",")}`;
});
check("R4-48", "스케줄: 반복 due 판정 100회 동일", () => {
  const s = sched("09:00");
  const outs = Array.from({ length: 100 }, () => SC.shouldRun(s, "09:00", "2026-12-10"));
  ok(outs.every((x) => x === true), "repeat due checks differ");
  return "100 identical due judgements";
});

// ---------- 7. Needs You 루트 ----------
const inboxWith4 = () => {
  let ib = freshInbox();
  ib = N.addItem(ib, "decisions", { id: "d1", title: "결정" });
  ib = N.addItem(ib, "pr-review-merge", { id: "p1", title: "PR" });
  ib = N.addItem(ib, "permission-requests", { id: "pm1", title: "권한" });
  ib = N.addItem(ib, "reports-fyis", { id: "r1", title: "보고" });
  return ib;
};
check("R4-49", "Needs You: 4종 생성→결정→실행 반영 (open 0개)", () => {
  let ib = inboxWith4();
  ib = N.decide(ib, "decisions", "d1", "yes");
  ib = N.decidePr(ib, "p1", "merge");
  ib = N.decidePermission(ib, "pm1", true);
  ib = N.markReportRead(ib, "r1");
  eq(N.openItems(ib, "decisions").length, 0);
  eq(N.openItems(ib, "pr-review-merge").length, 0);
  eq(ib["pr-review-merge"][0].status, "resolved");
  eq(ib["pr-review-merge"][0].resolution, "merge");
  eq(N.isEmpty(ib), true);
  eq(N.emptyMessage(ib), "지금 결정할 것이 없어요");
  return "4 kinds decided, inbox empty";
});
check("R4-50", "Needs You: 빈 인박스 메시지", () => {
  const ib = freshInbox();
  eq(N.isEmpty(ib), true);
  eq(N.emptyMessage(ib), N.EMPTY_INBOX_MESSAGE);
  return "empty inbox shows message";
});
check("R4-51", "Needs You: 손상 선택 {} / [] / 0 / '' → throw, 결정 기록 안 됨", () => {
  let ib = inboxWith4();
  for (const bad of [{}, [], 0, ""]) throws(() => N.decide(ib, "decisions", "d1", bad), /choice is required/);
  eq(N.openItems(ib, "decisions").length, 1, "bad choice must not be recorded");
  return "4 damaged choices all throw, item still open";
});
check("R4-52", "Needs You: PR merge 후 close 불가 / close 후 merge 불가", () => {
  let ib = inboxWith4();
  ib = N.decidePr(ib, "p1", "merge");
  throws(() => N.decidePr(ib, "p1", "close"), /cannot be closed|already decided/);
  let ib2 = inboxWith4();
  ib2 = N.decidePr(ib2, "p1", "close");
  throws(() => N.decidePr(ib2, "p1", "merge"), /already decided/);
  throws(() => N.decidePr(ib2, "p1", "rebase"), /unknown PR action/);
  return "merged-close and closed-merge both blocked";
});
check("R4-53", "Needs You: permission deny(false)/allow(true), 문자열 throw", () => {
  let ib = inboxWith4();
  ib = N.decidePermission(ib, "pm1", false);
  eq(ib["permission-requests"][0].choice, "deny");
  let ib2 = inboxWith4();
  ib2 = N.decidePermission(ib2, "pm1", true);
  eq(ib2["permission-requests"][0].choice, "allow");
  throws(() => N.decidePermission(inboxWith4(), "pm1", "yes"), /must be a boolean/);
  return "deny/allow recorded, string rejected";
});
check("R4-54", "Needs You: 이중 결정 throw", () => {
  let ib = inboxWith4();
  ib = N.decide(ib, "decisions", "d1", "yes");
  throws(() => N.decide(ib, "decisions", "d1", "no"), /already decided/);
  return "second decision on same item throws";
});
check("R4-55", "Needs You: 없는 항목/모르는 kind throw", () => {
  const ib = inboxWith4();
  throws(() => N.decide(ib, "decisions", "nope", "yes"), /no such item/);
  throws(() => N.decidePr(ib, "nope", "merge"), /no such PR item/);
  throws(() => N.markReportRead(ib, "nope"), /no such item/);
  throws(() => N.openItems(ib, "nope-kind"), /unknown kind/);
  throws(() => N.addItem(ib, "nope-kind", { id: "x" }), /unknown kind/);
  return "5 unknown-item/kind calls all throw";
});
check("R4-56", "Needs You: 동시 결정 흉내 — 같은 항목 2번 decide 시 두 번째 throw", () => {
  let ib = inboxWith4();
  ib = N.decide(ib, "decisions", "d1", "yes");
  let secondFailed = false;
  try { N.decide(ib, "decisions", "d1", "no"); } catch { secondFailed = true; }
  ok(secondFailed, "concurrent second decision must fail");
  eq(ib.decisions[0].choice, "yes", "first decision must stand");
  return "first decision wins, second rejected";
});

// ---------- 8. 토큰 가드 루트 ----------
const guardProfile = { routes: { lead: { provider: "p", model: "m", effort: "medium" } } };
const guardCall = (over = {}) => ({
  menuSelection: null, profile: guardProfile, executingRole: null,
  usageLog: true, autoEffortEnabled: true, autoEffortFlags: [],
  childContext: { subTask: { id: "s" }, files: [] },
  claimedRole: "lead", claimedLead: false, providerConfigByRole: {},
  ...over,
});
check("R4-57", "토큰 가드: 초과 차단 — 메뉴 effort 상한 초과 throw", () => {
  throws(() => TG.checkMenuEffortFast({ provider: "p", model: "m", roles: [{ role: "worker", effort: "xhigh" }] }, guardProfile, null), /exceeds the lead effort cap/);
  throws(() => TG.checkMenuEffortFast({ provider: "p", model: "m", effort: "max" }, guardProfile, null), /must not set effort/);
  return "menu role effort xhigh over medium cap throws; menu effort field throws";
});
check("R4-58", "토큰 가드: 한도 — leadEffortCap 5종", () => {
  eq(TG.leadEffortCap(guardProfile, null), "medium");
  eq(TG.leadEffortCap({ routes: { lead: { provider: "p", model: "m", effort: "high" } } }, null), "high");
  eq(TG.leadEffortCap({ routes: { worker: { provider: "p", model: "m", effort: "max" } } }, "worker"), "max");
  // routes 비어 있음 / 프로필 없음은 T1 throw (routesOf) — 상한 기본값이 아님
  throws(() => TG.leadEffortCap({ routes: {} }, null), /route-profile is required/);
  throws(() => TG.leadEffortCap(null, null), /route-profile is required/);
  return "caps: medium/high/max; empty routes + null profile throw T1";
});
check("R4-59", "토큰 가드: guardExecCall 정상 — T6a-pass + 상한", () => {
  const r = TG.guardExecCall(guardCall());
  eq(r.tokenGuard, "T6a-pass"); eq(r.leadEffortCap, "medium");
  return "guardExecCall passes with T6a-pass";
});
check("R4-60", "토큰 가드: usageLog 누락/false → FAIL (throw)", () => {
  throws(() => TG.guardExecCall(guardCall({ usageLog: false })), /usage_log/);
  throws(() => TG.guardExecCall(guardCall({ usageLog: undefined })), /usage_log/);
  const c = guardCall(); delete c.usageLog;
  throws(() => TG.guardExecCall(c), /usage_log/);
  return "usageLog false/missing/deleted all throw";
});
check("R4-61", "토큰 가드: 자식 전체 맥락 재전송 → FAIL (throw)", () => {
  throws(() => TG.guardExecCall(guardCall({ childContext: { subTask: { id: "s" }, files: [], fullParentContext: true } })), /full parent context/);
  throws(() => TG.guardExecCall(guardCall({ childContext: { subTask: { id: "s" }, files: [], manifestResent: true } })), /manifest resend/);
  throws(() => TG.checkChildContext({}), /sub-task/);
  return "fullParentContext/manifestResent resend blocked; empty context throws";
});
check("R4-62", "토큰 가드: 캐시 히트/미스 전용 로직 없음 (코어 영역)", () => {
  if (/cacheHit|hitRate/.test(src("token-guard.js"))) throw new Error("cache logic unexpectedly present");
  const r = TG.compareUsageLog({ musebotUsage: { inputTokens: 100, cachedTokens: 60 }, mixdogAloneUsage: { inputTokens: 100 } });
  eq(r.musebotTotal, 160, "cachedTokens must be summed");
  defer("token-guard.js에 cacheHit/hitRate 패턴 없음 — 캐시 히트/미스 전용 로직 부재 확인. 실제 캐시율은 코어 usage_log로만 PC에서 간접 검증 가능 (R3-83과 동일)");
});
check("R4-63", "토큰 가드: T6b 초과=design-error / 미만=ok / 없음=not-measured", () => {
  const over = TG.compareUsageLog({ musebotUsage: { inputTokens: 1500 }, mixdogAloneUsage: { inputTokens: 1200 } });
  eq(over.status, "design-error"); eq(over.excessTokens, 300); eq(over.isDesignError, true);
  const under = TG.compareUsageLog({ musebotUsage: { inputTokens: 900 }, mixdogAloneUsage: { inputTokens: 1200 } });
  eq(under.status, "ok"); eq(under.isDesignError, false);
  const none = TG.compareUsageLog({});
  eq(none.status, "not-measured"); eq(none.isDesignError, null);
  return "excess 300 design-error / under ok / missing not-measured";
});
check("R4-64", "토큰 가드: 반복 guardExecCall 동일 호출 5회 동일 결과", () => {
  const outs = Array.from({ length: 5 }, () => JSON.stringify(TG.guardExecCall(guardCall())));
  ok(outs.every((x) => x === outs[0]), "repeat guard calls differ");
  return "5 identical guard results";
});

// ---------- 9. 모니터 루트 ----------
const schedCtx = { nowTime: "09:00", today: "2026-12-10", windowStart: "08:00", windowEnd: "10:00", shouldRunFn: SC.shouldRun, detectMissedRunsFn: SC.detectMissedRuns };
check("R4-65", "모니터: 빈 스냅샷 5섹션", () => {
  const s = MN.createMonitorSnapshot({ now: "2026-12-10T09:00:00.000Z" });
  for (const k of ["workQueue", "childSessions", "ci", "schedules", "bot"]) ok(k in s, `missing ${k}`);
  eq(s.kind, "monitor-snapshot");
  eq(MN.validateMonitorSnapshot(s).valid, true);
  return "5 sections present, snapshot valid";
});
check("R4-66", "모니터: 큐 50개 집계 + 자식 실패 분리", () => {
  const q = MN.monitorWorkQueue({ items: Array.from({ length: 50 }, (_, i) => ({ id: `q${i}`, status: i % 2 ? "working" : "planned" })) });
  eq(q.total, 50);
  const cs = MN.monitorChildSessions([{ id: "c1", status: "failed" }, { id: "c2", status: "done" }, { id: "c3", status: "working" }]);
  eq(cs.failed.length, 1); eq(cs.total, 3);
  return "queue total 50, failed children separated";
});
check("R4-67", "모니터: CI 실패가 Needs You를 자동 생성하지 않음", () => {
  const s = MN.createMonitorSnapshot({ ciRuns: [{ id: "ci1", status: "failed" }], now: "2026-12-10T09:00:00.000Z" });
  eq(s.ci.failed.length, 1);
  const ib = freshInbox();
  eq(N.isEmpty(ib), true, "CI failure must not auto-create a Needs You item");
  return "CI failed listed in snapshot only, inbox still empty";
});
check("R4-68", "모니터: 스냅샷 깊은 동결 — 변경 시도 throw (읽기 전용)", () => {
  const s = MN.createMonitorSnapshot({ queue: { items: [{ id: "q1", status: "planned" }] }, now: "2026-12-10T09:00:00.000Z" });
  throws(() => { "use strict"; s.workQueue.byStatus.planned = 99; }, /read only|Cannot assign/);
  throws(() => { "use strict"; s.ci.total = 99; }, /read only|Cannot assign/);
  eq(MN.validateMonitorSnapshot(s).valid, true);
  return "nested mutation throws, snapshot stays valid";
});
check("R4-69", "모니터: 스케줄 섹션 — due/missed 판정 재사용, 생성·실행 안 함", () => {
  const ss = [sched("09:00", "a"), sched("08:30", "b")];
  const m = MN.monitorSchedules(ss, schedCtx);
  eq(m.due.length, 1); eq(m.missed.length, 2); // 08:30과 09:00 둘 다 (08:00, 10:00] 구간에 있음
  eq(m.note.includes("read-only"), true);
  // 주석 언급(// scheduler.js의 createSchedule() 결과)은 호출이 아니므로 주석 줄을 제외하고 검사
  const codeOnly = src("monitor.js").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  ok(!/createSchedule\(|deleteSchedule\(/.test(codeOnly), "monitor must not create/delete schedules");
  return "due 1, missed 2, read-only note";
});
check("R4-70", "모니터: 잘못된 시간/모르는 상태 throw", () => {
  throws(() => MN.createMonitorSnapshot({ now: "not-a-date" }), /ISO/);
  throws(() => MN.monitorCi([{ id: "x", status: "skipped" }]), /unknown|status/);
  throws(() => MN.monitorChildSessions([{ id: "x", status: "sleeping" }]), /unknown|status/);
  throws(() => MN.monitorWorkQueue({ items: [{ id: "x", status: "queued" }] }), /status/);
  return "4 invalid inputs all throw";
});
check("R4-71", "모니터: 반복 스냅샷 동일 입력 동일 출력", () => {
  const args = { queue: { items: [{ id: "q1", status: "planned" }] }, ciRuns: [{ id: "c1", status: "passed" }], now: "2026-12-10T09:00:00.000Z" };
  const outs = Array.from({ length: 5 }, () => JSON.stringify(MN.createMonitorSnapshot(args)));
  ok(outs.every((x) => x === outs[0]), "repeat snapshots differ");
  return "5 identical snapshots";
});
check("R4-72", "모니터: 락을 잡지 않음 (쓰기 경로 없음)", () => {
  const m = src("monitor.js");
  ok(!/withLock|withMusebotWrite|acquireLock|writeFile|unlinkSync/.test(m), "monitor must not take locks or write");
  return "no lock/write calls in monitor.js";
});

// ---------- 10. 플러그인 루트 ----------
check("R4-73", "플러그인: 18개 core 파일에 개입 패턴 0개", () => {
  const sources = coreSources();
  eq(Object.keys(sources).length, 18);
  PP.assertPluginSystemUntouched(sources);
  return "18 core files, 0 forbidden patterns";
});
check("R4-74", "플러그인: 파일 누락 시 FAIL", () => {
  const sources = coreSources(); delete sources["monitor.js"];
  throws(() => PP.assertPluginSystemUntouched(sources), /missing/);
  return "missing file detected";
});
check("R4-75", "플러그인: 금지 패턴 포함 시 FAIL", () => {
  const sources = coreSources();
  sources["index.js"] = sources["index.js"] + "\nregisterPlugin('x');\n";
  throws(() => PP.assertPluginSystemUntouched(sources), /registerPlugin|forbidden|pattern/i);
  return "registerPlugin pattern detected";
});
check("R4-76", "플러그인: MUSEBOT_IS_PLUGIN false / PLUGIN_SYSTEM_TOUCHED false", () => {
  eq(PP.MUSEBOT_IS_PLUGIN, false);
  eq(PP.PLUGIN_SYSTEM_TOUCHED, false);
  return "MuseBot is not a plugin, system untouched (declarative)";
});
check("R4-77", "플러그인: 추가 검증 기록 — id 없음 throw, 전후 관찰 완비 통과", () => {
  throws(() => PP.pluginAddVerificationRecord({}), /pluginId/);
  const rec = PP.pluginAddVerificationRecord({ pluginId: "p1", checkedOnPc: false, observedBeforePatch: true, observedAfterPatch: true });
  ok(rec != null, "record must be created");
  eq(PP.assertPluginAddNotClaimedBeforePc(rec), true);
  return "record created, unverified claim passes as pending";
});
check("R4-78", "플러그인: PC 확인 전 '확인됨' 주장 차단", () => {
  const rec = PP.pluginAddVerificationRecord({ pluginId: "p1", checkedOnPc: true, observedBeforePatch: false, observedAfterPatch: true });
  throws(() => PP.assertPluginAddNotClaimedBeforePc(rec), /before|observed|PC/);
  return "false 'verified on PC' claim blocked";
});
check("R4-79", "플러그인: 반복 검사 5회 동일", () => {
  const sources = coreSources();
  for (let i = 0; i < 5; i++) PP.assertPluginSystemUntouched(sources);
  return "5 repeat checks pass";
});
check("R4-80", "플러그인: 실제 플러그인 추가 동작 — PC 전용", () => {
  defer("스테이징 검사는 정규식 패턴 부재만 확인 — 실제 플러그인 추가가 기존 플러그인 시스템을 깨지 않는지는 PC 설치 테스트에서만 확인 가능 (M02와 동일)");
});

// ---------- 재확인: 기존 결함 10건 ----------
check("R4-81", "재확인 A07: 로그인 실패 후 resetLoginWindow로 idle 복귀", () => {
  let w = L.markLoginFailed(L.beginAuthentication(L.showLoginWindow(L.createLoginWindow())), "x");
  eq(w.state, "failed");
  w = L.resetLoginWindow(w);
  eq(w.state, "idle"); eq(w.failedReason, null);
  eq(L.showLoginWindow(w).state, "showing");
  return "failed → reset → idle → showing";
});
check("R4-82", "재확인 A13: enabled 'yes' 문자열 → ON (명시 false만 OFF)", () => {
  eq(S.readEnabled({ enabled: "yes" }), true);
  return "enabled 'yes' → ON";
});
check("R4-83", "재확인 R3-01: markLoginFailed는 idle에서 throw", () => {
  throws(() => L.markLoginFailed(L.createLoginWindow(), "x"), /cannot mark login failed from state: idle/);
  return "idle→failed throw 확인";
});
check("R4-84", "재확인 R3-02: markLoggedIn 존재 + authenticating→logged-in", () => {
  ok(L.LOGIN_STATES.includes("logged-in"), "logged-in in states");
  ok(typeof L.markLoggedIn === "function", "markLoggedIn present");
  const w = L.markLoggedIn(L.beginAuthentication(L.showLoginWindow(L.createLoginWindow())));
  eq(w.state, "logged-in");
  return "markLoggedIn 존재 + logged-in 전이";
});
check("R4-85", "재확인 R3-11: enabled 0/'false'도 OFF (B-13 fix), 1/'yes'은 ON", () => {
  eq(S.readEnabled({ enabled: 0 }), false);
  eq(S.readEnabled({ enabled: "false" }), false);
  eq(S.readEnabled({ enabled: "FALSE" }), false);
  eq(S.readEnabled({ enabled: " false " }), false);
  eq(S.readEnabled({ enabled: 1 }), true);
  eq(S.readEnabled({ enabled: "yes" }), true);
  eq(S.readEnabled({ enabled: false }), false);
  return "0/'false' → OFF; 1/'yes' → ON";
});
check("R4-86", "재확인 R3-12: 공백 deviceId ' '는 새로 만든다", () => {
  const r = S.getOrCreateDeviceId({ version: "2.1.0", enabled: true, deviceId: " " });
  eq(r.isNew, true, "whitespace id regenerated");
  return "공백 deviceId 재생성";
});
check("R4-87", "재확인 R3-13: applyUpgrade 후 enabled 'yes' → ON", () => {
  const up = S.applyUpgrade({ settings: { enabled: "yes" } });
  eq(S.readEnabled(up.settings ?? up), true);
  return "applyUpgrade 'yes' → ON";
});
check("R4-88", "재확인 R3-19: isEnabled({}) → ON", () => {
  eq(IX.isEnabled({}), true);
  return "빈 설정 → ON";
});
check("R4-89", "재확인 R3-21: Needs You 중복 id 추가 시 throw", () => {
  let ib = freshInbox();
  ib = N.addItem(ib, "decisions", { id: "d1", title: "a" });
  throws(() => N.addItem(ib, "decisions", { id: "d1", title: "b" }), /duplicate item id: d1/);
  ib = N.decide(ib, "decisions", "d1", "yes");
  eq(ib.decisions.filter((i) => i.status === "resolved").length, 1);
  return "중복 id 추가 throw + 결정 1개만 decided";
});
check("R4-90", "재확인 R3-43: Postgres 가드가 배열 형태도 잡는다", () => {
  throws(() => ST.assertNoPostgres({ storage: ["postgres"] }), /PostgreSQL\/pgvector/);
  return "배열 형태도 거부됨";
});

// ---------- 집계 ----------
const byStatus = (s) => results.filter((r) => r.status === s).length;
console.log(`CONTROL-ROUTES-PROBE: PASS ${byStatus("PASS")} / FAIL ${byStatus("FAIL")} / DEFERRED ${byStatus("DEFERRED")} / TOTAL ${results.length}`);
for (const r of results) {
  if (r.status !== "PASS") console.log(`  ${r.status} ${r.id} ${r.name} — ${r.detail}`);
}
for (const r of results) {
  if (r.status === "PASS" && r.detail) console.log(`  PASS ${r.id} — ${r.detail}`);
}
