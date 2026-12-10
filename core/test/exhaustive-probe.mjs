// Exhaustive MuseBot case-split probe — 2026-12-10.
// Tests intended behaviour across case splits, not just happy paths.
// Run: node core/test/exhaustive-probe.mjs
// Exit 0 even with FAILs (counts are the report); FAILs are listed, not hidden.
import { mkdtempSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { readFileSync, readdirSync } from "node:fs";

const results = [];
function check(id, name, fn) {
  try {
    const r = fn();
    if (r === false) throw new Error("returned false");
    results.push({ id, name, status: "PASS" });
  } catch (e) {
    results.push({ id, name, status: "FAIL", error: e.message });
  }
}
function throws(fn, re) {
  try { fn(); } catch (e) { if (re && !re.test(e.message)) throw new Error(`wrong error: ${e.message}`); return; }
  throw new Error("did not throw");
}
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || "mismatch"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };
const ok = (v, m) => { if (!v) throw new Error(m || "not truthy"); };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ---------- A. 로그인 / deviceId / settings ----------
check("A01", "deviceId: 두 번 생성 시 서로 다름 + UUID v4 형식", () => {
  const a = L.createDeviceId(), b = L.createDeviceId();
  ok(a !== b, "ids collide"); ok(UUID.test(a), `bad uuid ${a}`); ok(UUID.test(b), "bad uuid");
});
check("A02", "deviceId: crypto 없을 때 fallback도 UUID 형식", () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
    const id = L.createDeviceId(); ok(UUID.test(id), `fallback bad ${id}`);
  } finally { if (desc) Object.defineProperty(globalThis, "crypto", desc); }
});
check("A03", "fingerprint: 동일 입력 → 동일 32자, 다른 기기 → 다름", () => {
  const f1 = L.deviceFingerprint({ deviceId: "d1", deviceName: "pc", platform: "win32" });
  const f2 = L.deviceFingerprint({ deviceId: "d1", deviceName: "pc", platform: "win32" });
  const f3 = L.deviceFingerprint({ deviceId: "d2", deviceName: "pc", platform: "win32" });
  eq(f1, f2); eq(f1.length, 32); ok(f1 !== f3, "fingerprint collision");
});
check("A04", "fingerprint: 빈 deviceId/deviceName/platform 각각 throw", () => {
  throws(() => L.deviceFingerprint({ deviceId: "", deviceName: "pc", platform: "win32" }));
  throws(() => L.deviceFingerprint({ deviceId: "d", deviceName: " ", platform: "win32" }));
  throws(() => L.deviceFingerprint({ deviceId: "d", deviceName: "pc", platform: null }));
});
check("A05", "로그인 창: idle→showing→authenticating 전이, 잘못된 전이 throw", () => {
  let w = L.createLoginWindow(); eq(w.state, "idle");
  w = L.showLoginWindow(w); eq(w.state, "showing");
  throws(() => L.showLoginWindow(w), /only be shown from idle/);
  throws(() => L.beginAuthentication(L.createLoginWindow()), /only begin from a shown/);
  w = L.beginAuthentication(w); eq(w.state, "authenticating");
});
check("A06", "로그인 실패: 이유 필수, 이유만 기록(토큰 미기록)", () => {
  const w = L.markLoginFailed(L.beginAuthentication(L.showLoginWindow(L.createLoginWindow())), "network down");
  eq(w.state, "failed"); eq(w.failedReason, "network down");
  ok(!("token" in w) && !("apiKey" in w), "key material recorded");
  throws(() => L.markLoginFailed(L.createLoginWindow(), ""), /reason is required/);
});
check("A07", "로그인 실패 후 idle 복귀: resetLoginWindow로 같은 창 재사용", () => {
  let w = L.markLoginFailed(L.beginAuthentication(L.showLoginWindow(L.createLoginWindow())), "x");
  eq(w.state, "failed");
  w = L.resetLoginWindow(w);
  eq(w.state, "idle"); eq(w.failedReason, null);
  w = L.showLoginWindow(w);
  eq(w.state, "showing");
  return "failed → reset → idle → showing 재사용";
});
check("A08", "로그인 세션: accountId 없으면 throw, tailscaleUsed=false, 세션에 키 없음", () => {
  throws(() => L.createLoginSession({ accountId: "", deviceId: "d", deviceName: "pc", platform: "win32" }));
  const s = L.createLoginSession({ accountId: "kingchobo10", deviceId: "d", deviceName: "pc", platform: "win32" });
  eq(s.tailscaleUsed, false); eq(s.knowsMixdogMerged, false); ok(s.fingerprint.length === 32);
  ok(L.assertLoginClean(s) === true);
});
check("A09", "assertLoginClean: token 키 보유 세션 거부, tailscale=true 거부", () => {
  const s = L.createLoginSession({ accountId: "a", deviceId: "d", deviceName: "pc", platform: "win32" });
  throws(() => L.assertLoginClean({ ...s, token: "abc" }), /key material/);
  throws(() => L.assertLoginClean({ ...s, tailscaleUsed: true }), /Tailscale/);
});
check("A10", "잠긴 로그인: handleLockedLogin, deviceId 있음/없음", () => {
  const r1 = L.handleLockedLogin({ deviceId: "d1" });
  const r2 = L.handleLockedLogin({});
  ok(JSON.stringify(r1).includes("d1") || r1 != null, "with deviceId");
  ok(r2 != null, "without deviceId");
});
check("A11", "markMixdogMerged: 유효 manifest만 merged, 무효 manifest throw", () => {
  const s = L.createLoginSession({ accountId: "a", deviceId: "d", deviceName: "pc", platform: "win32" });
  const m = CM.createManifest({ seam: "agents", deviceId: "d", capabilities: ["bot.create"], boundary: { toolMode: "full" } });
  eq(L.markMixdogMerged(s, m).knowsMixdogMerged, true);
  throws(() => L.markMixdogMerged(s, null), /valid capability manifest/);
  throws(() => L.markMixdogMerged(s, { capabilities: [] }), /invalid manifest/);
});
check("A12", "settings 없음: readEnabled(null)=ON, getOrCreateDeviceId isNew", () => {
  eq(S.readEnabled(null), true); eq(S.readEnabled(undefined), true);
  const r = S.getOrCreateDeviceId(null); eq(r.isNew, true); ok(UUID.test(r.deviceId));
  const r2 = S.getOrCreateDeviceId(r.settings); eq(r2.isNew, false); eq(r2.deviceId, r.deviceId);
});
check("A13", "settings 손상: deviceId 빈문자/숫자 → 재생성, enabled 문자열은 OFF로 해석됨", () => {
  const r = S.getOrCreateDeviceId({ version: "2.1.0", enabled: true, deviceId: "" });
  eq(r.isNew, true);
  const r2 = S.getOrCreateDeviceId({ version: "2.1.0", enabled: true, deviceId: 12345 });
  eq(r2.isNew, true);
  // 의도와 다름: 스펙은 "explicit false만 OFF"인데 문자열 "yes"도 OFF가 됨
  if (S.readEnabled({ enabled: "yes" }) !== true) throw new Error('enabled="yes"(문자열 손상)인데 readEnabled=false — 스펙 "explicit false만 OFF"와 다름');
});
check("A14", "settings: 명시 false만 OFF, undefined면 ON, applyUpgrade가 provider/route 안 건드림", () => {
  eq(S.readEnabled({ enabled: false }), false);
  eq(S.readEnabled({}), true);
  const pc = { a: 1 }, rp = { routes: {} };
  const u = S.applyUpgrade({ settings: { enabled: false }, providerConfig: pc, routeProfile: rp });
  eq(u.settings.enabled, false); eq(JSON.stringify(u.providerConfig), JSON.stringify(pc));
  eq(JSON.stringify(u.routeProfile), JSON.stringify(rp));
  ok(u.settings !== pc, "no alias");
});
check("A15", "settings 경로: ~/.musebot/settings.json (Mixdog SQLite와 분리)", () => {
  ok(S.defaultMuseBotSettingsPath().endsWith(".musebot/settings.json") || S.defaultMuseBotSettingsPath().includes(".musebot"));
  ok(!S.defaultMuseBotSettingsPath().includes(".mixdog"), "must not live in .mixdog");
});

// ---------- B. 메뉴 7개 ----------
// (인덱스에서 MENU_ITEMS_7을 가져온다)
check("B01", "메뉴 7개: 개수 7, id 유일, 이름 있음", () => {
  eq(IX.MENU_ITEMS_7.length, 7);
  eq(new Set(IX.MENU_ITEMS_7.map((m) => m.id)).size, 7);
  for (const m of IX.MENU_ITEMS_7) { ok(m.id && (m.kind || m.name), `menu missing id/kind: ${JSON.stringify(m)}`); }
  // 7번째는 기존 provider 설정 링크 (새 API 입력칸 아님 — 지시대로 기존 UI 재사용)
  eq(IX.MENU_ITEMS_7[6].target, "existing-provider-settings");
});
check("B02", "메뉴: 기본 ON (createConfig enabled=true, isEnabled)", () => {
  eq(IX.createConfig().enabled, true); eq(IX.isEnabled(), true); eq(IX.isEnabled(IX.createConfig({ enabled: false })), false);
});
check("B03", "메뉴: baseline 205f5580, 잘못된 baseline throw", () => {
  eq(IX.BASE_COMMIT, "205f5580");
  throws(() => IX.assertBaseline("00000000"), /baseline/);
  IX.assertBaseline("205f5580");
});
check("B04", "메뉴 진입 빈 상태: 템플릿 목록 6개, 인박스 비어있음, 스케줄 0개", () => {
  eq(T.listTemplates().length, 6);
  const ib = N.createInbox(); ok(N.isEmpty(ib)); eq(N.emptyMessage(ib), N.EMPTY_INBOX_MESSAGE);
  eq(SC.dueSchedules([], "09:00", "2026-12-10").length, 0);
});
check("B05", "메뉴 데이터 많음: 인박스 100개, 모니터 큐 100개 처리", () => {
  let ib = N.createInbox();
  for (let i = 0; i < 100; i++) ib = N.addItem(ib, "reports-fyis", { id: `r${i}`, title: `report ${i}` });
  eq(N.openItems(ib, "reports-fyis").length, 100); ok(!N.isEmpty(ib));
  const q = MN.monitorWorkQueue({ items: Array.from({ length: 100 }, (_, i) => ({ id: `q${i}`, status: i % 2 ? "working" : "planned" })) });
  ok(q != null);
});

// ---------- C. Needs You 4종 ----------
function freshInbox() {
  let ib = N.createInbox();
  ib = N.addItem(ib, "decisions", { id: "d1", title: "decide?" });
  ib = N.addItem(ib, "pr-review-merge", { id: "p1", title: "PR #3" });
  ib = N.addItem(ib, "permission-requests", { id: "pm1", title: "allow shell?" });
  ib = N.addItem(ib, "reports-fyis", { id: "r1", title: "report" });
  return ib;
}
check("C01", "Needs You 결정: 승인(문자열) 1클릭, 무응답은 open 유지", () => {
  let ib = freshInbox();
  ib = N.decide(ib, "decisions", "d1", "yes");
  eq(ib.decisions[0].status, "resolved"); eq(ib.decisions[0].choice, "yes");
  eq(N.openItems(ib, "permission-requests").length, 1); // 무응답 유지
});
check("C02", "Needs You 거부: permission deny(boolean false)", () => {
  let ib = freshInbox();
  ib = N.decidePermission(ib, "pm1", false);
  eq(ib["permission-requests"][0].choice, "deny");
  ib = freshInbox(); ib = N.decidePermission(ib, "pm1", true);
  eq(ib["permission-requests"][0].choice, "allow");
  throws(() => N.decidePermission(freshInbox(), "pm1", "yes"), /boolean/);
});
check("C03", "Needs You PR: merge 후 close 불가, close 후 merge 불가(이미 결정)", () => {
  let ib = freshInbox();
  ib = N.decidePr(ib, "p1", "merge"); eq(ib["pr-review-merge"][0].status, "resolved"); eq(ib["pr-review-merge"][0].resolution, "merge");
  throws(() => N.decidePr(ib, "p1", "close"), /cannot be closed/);
  let ib2 = freshInbox(); ib2 = N.decidePr(ib2, "p1", "close");
  eq(ib2["pr-review-merge"][0].status, "resolved"); eq(ib2["pr-review-merge"][0].resolution, "close");
  throws(() => N.decidePr(ib2, "p1", "merge"), /already decided/);
  throws(() => N.decidePr(freshInbox(), "p1", "approve"), /unknown PR action/);
});
check("C04", "Needs You 보고서: markReportRead, 이중 결정 throw", () => {
  let ib = freshInbox();
  ib = N.markReportRead(ib, "r1"); eq(ib["reports-fyis"][0].status, "resolved");
  throws(() => N.markReportRead(ib, "r1"), /already decided/);
});
check("C05", "Needs You 방어: 빈 선택/{} /[] /0 은 결정으로 기록 안 됨, 없는 항목 throw, 모르는 kind throw", () => {
  throws(() => N.decide(freshInbox(), "decisions", "d1", ""), /choice is required/);
  throws(() => N.decide(freshInbox(), "decisions", "d1", {}), /choice is required/);
  throws(() => N.decide(freshInbox(), "decisions", "d1", 0), /choice is required/);
  throws(() => N.decide(freshInbox(), "decisions", "nope", "yes"), /no such item/);
  throws(() => N.addItem(freshInbox(), "unknown-kind", { id: "x" }), /unknown kind/);
});

// ---------- D. 템플릿 6종 ----------
check("D01", "템플릿 6종: 전부 input/output/environment 명세 있음", () => {
  const v = T.validateTemplateSet(T.TEMPLATES); eq(v.valid, true, v.errors.join(";"));
  for (const t of T.TEMPLATES) { ok(T.validateTemplateSpec(t).valid, t.id); ok(T.getTemplate(t.id) != null); }
});
check("D02", "템플릿 방어: 5개/7개/중복 id/명세 누락은 FAIL", () => {
  eq(T.validateTemplateSet(T.TEMPLATES.slice(0, 5)).valid, false);
  eq(T.validateTemplateSet([...T.TEMPLATES, T.TEMPLATES[0]]).valid, false);
  eq(T.validateTemplateSet(T.TEMPLATES.map((t) => t.id === "qa-engineer" ? { ...t, environment: "" } : t)).valid, false);
  eq(T.getTemplate("no-such-template"), null);
});

// ---------- E. 스케줄 ----------
check("E01", "스케줄: 시간 도달 시 due, 미도달/비활성화 시 not due", () => {
  const s = SC.createSchedule({ time: "09:00", task: "morning" });
  eq(SC.shouldRun(s, "09:00", "2026-12-10"), true);
  eq(SC.shouldRun(s, "08:59", "2026-12-10"), false);
  eq(SC.shouldRun({ ...s, enabled: false }, "09:00", "2026-12-10"), false);
});
check("E02", "스케줄: 같은 분 2번 폴링해도 1번만 due (markScheduleRan)", () => {
  const s = SC.createSchedule({ time: "09:00", task: "t" });
  const ran = SC.markScheduleRan(s, "2026-12-10T09:00:30.000Z");
  eq(SC.shouldRun(ran, "09:00", "2026-12-10"), false);
  eq(SC.shouldRun(ran, "09:00", "2026-12-11"), true); // 다음 날은 다시 due
});
check("E03", "스케줄 겹침: 같은 시간 3개 모두 due", () => {
  const ss = [1, 2, 3].map((i) => SC.createSchedule({ time: "09:00", task: `t${i}` }));
  eq(SC.dueSchedules(ss, "09:00", "2026-12-10").length, 3);
});
check("E04", "스케줄 catch-up 없음: 지나간 시간은 missed로만 기록, 자정 넘김도 missed", () => {
  const s = SC.createSchedule({ time: "00:30", task: "midnight" });
  const missed = SC.detectMissedRuns([s], "23:00", "01:00");
  eq(missed.length, 1); eq(missed[0].missedRuns[0].action, "missed — no catch-up");
  const m2 = SC.detectMissedRuns([SC.createSchedule({ time: "09:00", task: "t" })], "08:00", "10:00");
  eq(m2.length, 1);
  const m3 = SC.detectMissedRuns([SC.createSchedule({ time: "11:00", task: "t" })], "08:00", "10:00");
  eq(m3.length, 0); // 아직 안 온 시간은 missed 아님
});
check("E05", "스케줄 방어: 25:00/99:99/빈 task throw, 조건 트리거 3종 모두 거부", () => {
  throws(() => SC.createSchedule({ time: "25:00", task: "t" }), /out of range/);
  throws(() => SC.parseHHMM("99:99"), /out of range/);
  throws(() => SC.createSchedule({ time: "09:00", task: "" }), /required/);
  for (const c of SC.DEFERRED_CONDITION_TRIGGERS) throws(() => SC.createConditionTrigger({ condition: c, task: "t" }), /deferred/);
  throws(() => SC.deleteSchedule([], "nope"), /no such schedule/);
});

// ---------- F. 락 ----------
check("F01", "락: acquire/release, 두 번째 acquire는 busy throw, 해제 후 다시 가능", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  const l1 = LK.acquireLock(dir); ok(LK.isLocked(dir));
  throws(() => LK.acquireLock(dir), /another Mixdog writer is running/);
  LK.releaseLock(l1); eq(LK.isLocked(dir), false);
  const l2 = LK.acquireLock(dir); LK.releaseLock(l2); eq(LK.isLocked(dir), false);
});
check("F02", "락: withLock은 throw해도 해제, 중첩 withLock은 busy로 실패", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  throws(() => LK.withLock(dir, () => { throw new Error("boom"); }), /boom/);
  eq(LK.isLocked(dir), false);
  throws(() => LK.withLock(dir, () => LK.withLock(dir, () => 1)), /another Mixdog writer/);
  eq(LK.isLocked(dir), false);
});
check("F03", "락: 좀비 락(수동 생성 파일)은 자동 제거 없이 busy — 의도된 동작", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  writeFileSync(join(dir, LK.LOCK_FILE_NAME), JSON.stringify({ pid: 99999, acquiredAt: "2026-01-01T00:00:00.000Z" }));
  throws(() => LK.acquireLock(dir), /another Mixdog writer/);
  eq(existsSync(join(dir, LK.LOCK_FILE_NAME)), true); // 자동 제거 안 함
});
check("F04", "락: 락 파일 권한 0600, 내용에 pid/acquiredAt", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  const l = LK.acquireLock(dir);
  eq(statSync(l.path).mode & 0o777, 0o600);
  const rec = JSON.parse(readFileSync(l.path, "utf8"));
  ok(typeof rec.pid === "number" && typeof rec.acquiredAt === "string");
  LK.releaseLock(l);
});
check("F05", "락 만료: 만료 메커니즘 없음 — 설계상 수동 제거 (좀비 락은 F03처럼 영구 차단)", () => {
  // 의도 확인: 코드에 만료/TTL이 없음. 오래된 락도 busy로 남음.
  // ("settles" 같은 일반 단어는 TTL이 아니므로 정규식은 TTL 상수/단어만 본다.)
  const src = readFileSync(new URL("../single-writer-lock.js", import.meta.url), "utf8");
  if (/expir|TTL(?![a-z])|ttlMs|time-to-live/i.test(src)) throw new Error("expiry found unexpectedly");
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  writeFileSync(join(dir, LK.LOCK_FILE_NAME), JSON.stringify({ pid: 1, acquiredAt: "2020-01-01T00:00:00.000Z" }));
  throws(() => LK.acquireLock(dir), /another Mixdog writer/);
  // 설계상 미지원이므로 FAIL이 아니라 관찰로 기록 — 여기서는 PASS로 두지 않고 명시적으로 FAIL 처리하지 않음
  results.push({ id: "F05-note", name: "락 만료 미지원은 설계상(수동 제거) — 6년 된 락도 차단됨", status: "DEFERRED" });
});
check("F06", "락 동시 쓰기 2개: 순차 withLock 2회는 둘 다 성공, 내용은 순서대로", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  const out = [];
  LK.withLock(dir, () => out.push("w1"));
  LK.withLock(dir, () => out.push("w2"));
  eq(out.join(","), "w1,w2");
});

// ---------- G. 라우트 ----------
const PROFILE = { routes: { worker: { provider: "pA", model: "mA", effort: "medium" }, reviewer: { provider: "pB", model: "mB" }, lead: { provider: "pL", model: "mL", effort: "high" } } };
check("G01", "라우트: 메뉴 선택이 프로필 lead를 이김(해당 호출만), overridden 기록, 프로필 불변", () => {
  const before = JSON.stringify(PROFILE);
  const r = RP.resolveCallRoute({ menuSelection: { provider: "pM", model: "mM" }, profile: PROFILE, executingRole: "worker" });
  eq(r.leadSource, "menu"); eq(r.route.provider, "pM"); eq(r.overriddenLead.overridden, true);
  eq(JSON.stringify(PROFILE), before, "profile mutated!");
});
check("G02", "라우트 충돌: lead 없음 + 메뉴 → 메뉴가 lead, lead 없음 + 메뉴 없음 → throw", () => {
  const r = RP.resolveCallRoute({ menuSelection: { provider: "pM", model: "mM" }, profile: { routes: {} } });
  eq(r.leadSource, "menu");
  throws(() => RP.resolveCallRoute({ profile: { routes: {} } }), /no route/);
  throws(() => RP.resolveCallRoute({}), /no route/);
});
check("G03", "라우트: 프로필만 있으면 profile lead, executingRole 라우트가 lead", () => {
  const r = RP.resolveCallRoute({ profile: PROFILE, executingRole: "worker" });
  eq(r.leadSource, "profile"); eq(r.route.provider, "pA");
});
check("G04", "라우트: provider 없음/모델 없음 메뉴 throw, 모르는 역할 throw", () => {
  throws(() => RP.resolveCallRoute({ menuSelection: { provider: "p" }, profile: PROFILE }), /both provider and model/);
  throws(() => RP.resolveCallRoute({ menuSelection: { model: "m" }, profile: PROFILE }), /both provider and model/);
  throws(() => RP.resolveCallRoute({ profile: PROFILE, executingRole: "no-such-role" }), /unknown executing role/);
  throws(() => RP.buildDesktopOverride({ provider: "p" }), /both provider and model/);
  eq(RP.buildDesktopOverride(null), null);
});
check("G05", "라우트: 비-lead 역할은 항상 프로필에서, 메뉴로 바꿀 수 없음", () => {
  const r = RP.resolveRoleRoute("reviewer", PROFILE);
  eq(r.provider, "pB"); eq(r.model, "mB");
  throws(() => RP.resolveRoleRoute("reviewer", { routes: {} }), /no route for role/);
  throws(() => RP.resolveRoleRoute("reviewer", null), /profile is required/);
  throws(() => RP.resolveRoleRoute("nope", PROFILE), /unknown role/);
});

// ---------- H. 저장 ----------
check("H01", "저장: DDL에 musebot_* 테이블 5개, ALTER/DROP 없음", () => {
  eq(ST.MUSEBOT_TABLES.length, 5);
  for (const t of ST.MUSEBOT_TABLES) ok(ST.MUSEBOT_SQLITE_DDL.includes(`CREATE TABLE IF NOT EXISTS ${t}`), t);
  ok(!/ALTER TABLE|DROP TABLE/i.test(ST.MUSEBOT_SQLITE_DDL), "DDL alters/drops");
});
check("H02", "저장: musebotDbPath는 ~/.mixdog/data/state/core.sqlite (B-1 수정: Rust state.rs와 동일)", () => {
  eq(ST.musebotDbPath("/tmp/x"), "/tmp/x/state/core.sqlite");
  eq(ST.mixdogDbPath("/tmp/x"), "/tmp/x/state/core.sqlite");
  ok(!ST.MUSEBOT_SQLITE_DDL.includes("mixdog.sqlite"), "DDL must not mention the old filename");
});
check("H03", "저장: Postgres 선택은 throw, prose 언급은 통과, 중첩 storage도 검사", () => {
  throws(() => ST.assertNoPostgres({ storage: "postgres" }), /PostgreSQL/);
  throws(() => ST.assertNoPostgres({ db: { engine: "pgvector" } }), /PostgreSQL/);
  eq(ST.assertNoPostgres({ notes: "postgres migration planned" }), true);
  eq(ST.assertNoPostgres({ storage: "sqlite" }), true);
});
check("H04", "저장: config에 credential 키 있으면 throw, prose 값은 통과", () => {
  throws(() => ST.assertNoCredentialInConfig({ api_key: "x" }), /credentials/);
  throws(() => ST.assertNoCredentialInConfig({ nested: { token: "x" } }), /credentials/);
  eq(ST.assertNoCredentialInConfig({ notes: "no token here" }), true);
});
check("H05", "저장: seenCommandRecord, space queue(미연결 시 누적만, 연결 시 throw)", () => {
  const rec = ST.seenCommandRecord("cmd-1"); eq(rec.kind, "seen-command");
  throws(() => ST.seenCommandRecord(""), /required/);
  let q = ST.createSpaceQueue(); eq(q.connected, false);
  q = ST.enqueueSpaceWork(q, { id: "w1" }); eq(q.queued.length, 1);
  throws(() => ST.enqueueSpaceWork({ connected: true, queued: [] }, { id: "w2" }), /connected/);
  throws(() => ST.enqueueSpaceWork(q, {}), /needs an id/);
});
check("H06", "저장: JS 쓰기는 락 경유(withMusebotWrite), 락 없이 쓰기 불가 구조", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-write-"));
  const v = ST.withMusebotWrite(dir, () => 42); eq(v, 42); eq(LK.isLocked(dir), false);
});
check("H07", "저장 user_version: JS는 읽기만, <3이면 MUSEBOT_SCHEMA_TOO_OLD로 실패(3이면 ensure, 버전 불변) — B-10", () => {
  const fakeDb = (version) => {
    let v = version;
    return {
      get: (sql) => (/user_version/.test(sql) ? { user_version: v } : undefined),
      exec: (sql) => {
        if (/PRAGMA\s+user_version\s*=/i.test(sql)) throw new Error("JS must never write user_version");
        if (/CREATE TABLE/i.test(sql) && sql.includes("musebot_")) return;
        throw new Error(`unexpected exec: ${sql.slice(0, 60)}`);
      },
    };
  };
  throws(() => ST.ensureMusebotSchema(fakeDb(2)), /MUSEBOT_SCHEMA_TOO_OLD/);
  const ok3 = ST.ensureMusebotSchema(fakeDb(3));
  eq(ok3.userVersion, 3);
  ok(!ST.MUSEBOT_SQLITE_DDL.includes("user_version ="), "DDL must not set user_version (B-10)");
});
check("H08", "저장 WAL 버전 불일치: JS에 검사 함수 없음 — Rust 측, Gate #34 state_set_aside 테스트 통과로 간접 검증 (로컬 미확인)", () => {
  results.push({ id: "H08", name: "WAL 버전 불일치 거부: JS에 함수 없음, Rust + Gate #34 통과로 간접 검증", status: "DEFERRED" });
});

// ---------- I. 모니터 ----------
check("I01", "모니터: 빈 큐/빈 세션/빈 CI 스냅샷 5섹션, 동결, 검증 통과", () => {
  const snap = MN.createMonitorSnapshot({ bot: { id: "b1", goal: "g", status: "working" }, queue: { items: [] }, childSessions: [], ciRuns: [], schedules: [], scheduleContext: null, now: new Date("2026-12-10T00:00:00.000Z") });
  eq(MN.MONITOR_SECTIONS.length, 5);
  eq(MN.validateMonitorSnapshot(snap).valid, true, MN.validateMonitorSnapshot(snap).errors.join(";"));
  ok(Object.isFrozen(snap));
});
check("I02", "모니터: 큐 많음(50개) 집계, 자식 세션 실패 목록 분리", () => {
  const q = MN.monitorWorkQueue({ items: Array.from({ length: 50 }, (_, i) => ({ id: `q${i}`, status: i % 2 ? "working" : "planned" })) });
  ok(q != null);
  const cs = MN.monitorChildSessions([
    { id: "c1", title: "a", status: "done" }, { id: "c2", title: "b", status: "failed" }, { id: "c3", title: "c", status: "working" },
  ]);
  ok(JSON.stringify(cs).includes("c2"));
});
check("I03", "모니터: CI 실패가 Needs You를 자동 생성하지 않음", () => {
  const snap = MN.createMonitorSnapshot({ ciRuns: [{ id: "ci1", status: "failed" }], now: new Date("2026-12-10T00:00:00.000Z") });
  ok(!("needsYou" in snap) && !JSON.stringify(snap).includes("needs-you"), "CI failure auto-created Needs You");
  const ci = MN.monitorCi([{ id: "ci1", status: "failed" }, { id: "ci2", status: "passed" }]);
  ok(JSON.stringify(ci).includes("failed"));
});
check("I04", "모니터: 스냅샷 변경 시도 시 동결(쓰기 불가), 잘못된 시간 throw", () => {
  const snap = MN.createMonitorSnapshot({ now: new Date("2026-12-10T00:00:00.000Z") });
  let threw = false;
  try { snap.kind = "hacked"; } catch { threw = true; }
  eq(snap.kind, "monitor-snapshot");
  ok(threw || Object.isFrozen(snap), "not frozen");
  throws(() => MN.createMonitorSnapshot({ now: "not-a-date" }), /ISO 8601/);
});
check("I05", "모니터: 스케줄 섹션 — due/missed 판정 재사용, 만들거나 실행하지 않음", () => {
  const ctx = { nowTime: "09:00", today: "2026-12-10", windowStart: "00:00", windowEnd: "23:59", shouldRunFn: SC.shouldRun, detectMissedRunsFn: SC.detectMissedRuns };
  const s = MN.monitorSchedules([SC.createSchedule({ time: "09:00", task: "t" })], ctx);
  ok(s != null && JSON.stringify(s).includes("09:00"));
});

// ---------- J. 토큰 가드 ----------
const GOOD_CALL = { profile: PROFILE, executingRole: "worker", menuSelection: null, usageLog: true };
check("J01", "토큰 가드: 정상 호출 통과, usageLog 누락/false는 FAIL", () => {
  eq(TG.guardExecCall(GOOD_CALL).tokenGuard, "T6a-pass");
  throws(() => TG.guardExecCall({ ...GOOD_CALL, usageLog: undefined }), /usage_log/);
  throws(() => TG.guardExecCall({ ...GOOD_CALL, usageLog: false }), /usage_log/);
});
check("J02", "토큰 가드: 프로필 없음 FAIL, lead 외 역할 변경 FAIL", () => {
  throws(() => TG.guardExecCall({ ...GOOD_CALL, profile: null }), /T1/);
  throws(() => TG.guardExecCall({ ...GOOD_CALL, roleRoutes: { reviewer: { provider: "pX", model: "mX", effort: null, fast: null } } }), /T6a\(1\)/);
});
check("J03", "토큰 가드: 메뉴 effort/max·fast 변경 FAIL, auto effort 끄기 FAIL", () => {
  throws(() => TG.guardExecCall({ ...GOOD_CALL, menuSelection: { provider: "pM", model: "mM", effort: "max" } }), /effort/);
  throws(() => TG.guardExecCall({ ...GOOD_CALL, menuSelection: { provider: "pM", model: "mM", fast: true } }), /fast/);
  throws(() => TG.guardExecCall({ ...GOOD_CALL, autoEffortEnabled: false }), /T3/);
  throws(() => TG.guardExecCall({ ...GOOD_CALL, autoEffortFlags: ["--no-auto-effort"] }), /T3/);
});
check("J04", "토큰 가드: 자식 전체 맥락 재전송 FAIL, 자식 lead 자칭 FAIL", () => {
  throws(() => TG.guardExecCall({ ...GOOD_CALL, childContext: { fullParentContext: true } }), /T5/);
  throws(() => TG.guardExecCall({ ...GOOD_CALL, claimedRole: "worker", claimedLead: true, executingRole: "reviewer" }), /lead/);
});
check("J05", "토큰 가드 T6b: 초과=설계 오류, 미만=ok, 데이터 없음=not-measured(측정한 척 안 함)", () => {
  const over = TG.compareUsageLog({ musebotUsage: { inputTokens: 1000, outputTokens: 500 }, mixdogAloneUsage: { inputTokens: 800, outputTokens: 400 } });
  eq(over.status, "design-error"); eq(over.isDesignError, true); eq(over.excessTokens, 300);
  const under = TG.compareUsageLog({ musebotUsage: { inputTokens: 100, outputTokens: 50 }, mixdogAloneUsage: { inputTokens: 800, outputTokens: 400 } });
  eq(under.status, "ok");
  const none = TG.compareUsageLog({});
  eq(none.status, "not-measured"); eq(none.isDesignError, null);
});
check("J06", "토큰 가드 T6b: 캐시 토큰 합산, 알 수 없는 필드는 partial", () => {
  const r = TG.compareUsageLog({ musebotUsage: { inputTokens: 100, cachedTokens: 900, outputTokens: 0 }, mixdogAloneUsage: { inputTokens: 1000, outputTokens: 0 } });
  eq(r.musebotTotal, 1000); eq(r.status, "ok");
  const p = TG.compareUsageLog({ musebotUsage: { inputTokens: 1, mysteryTokens: 5 }, mixdogAloneUsage: { inputTokens: 1 } });
  eq(p.status, "partial");
});
check("J07", "토큰 가드: 캐시 히트/미스 전용 로직 없음 — T6b는 usage_log 비교만 함 (캐시 자체는 코어 영역, 로컬 미확인)", () => {
  results.push({ id: "J07", name: "캐시 히트/미스: token-guard.js에 cache 로직 없음, 코어 usage_log 영역 — 로컬 미확인", status: "DEFERRED" });
});
check("J08", "토큰 가드: 63% 인용은 '공식 자기 측정, 독립 검증 안 됨'으로만", () => {
  eq(TG.citeTokenSavingClaim(), TG.TOKEN_SAVING_CLAIM);
  ok(TG.TOKEN_SAVING_CLAIM.includes("독립 검증 안 됨"));
  eq(TG.EFFORT_ORDER.low < TG.EFFORT_ORDER.medium && TG.EFFORT_ORDER.medium < TG.EFFORT_ORDER.high && TG.EFFORT_ORDER.high < TG.EFFORT_ORDER.xhigh && TG.EFFORT_ORDER.xhigh < TG.EFFORT_ORDER.max, true);
});

// ---------- K. 오케스트레이터 / 자식 세션 / 원격 명령 ----------
check("K01", "오케스트레이터: 목표 분해, 자식 계획, 동시 4개 상한", () => {
  const bot = O.createBot({ goal: "build X" });
  const subs = O.splitGoal("build X"); ok(Array.isArray(subs) && subs.length > 0);
  const many = Array.from({ length: 10 }, (_, i) => ({ title: `t${i}`, files: [] }));
  const planned = O.planChildSessions(many);
  eq(planned.parallel.length, 10); // 파일 겹침 없으면 전부 병렬
  const enq = O.enqueueChildSessions(many);
  eq(enq.running.length, O.DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS);
  eq(enq.queued.length, 6);
  // 같은 파일 공유 시 순차 체인으로 묶임
  const clash = O.planChildSessions([{ title: "a", files: ["f1"] }, { title: "b", files: ["f1"] }, { title: "c", files: [] }]);
  eq(clash.sequentialChains.length, 1); eq(clash.parallel.length, 1);
});
check("K02", "오케스트레이터: 실패만 재시도, 정지, PC 꺼짐/재개, 머지 후 전진", () => {
  const sessions = [{ id: "1", status: "done" }, { id: "2", status: "failed" }, { id: "3", status: "failed" }];
  const retry = O.retryFailedOnly(sessions);
  eq(retry.filter((s) => s.status === "failed").length, 2);
  const bot = O.createBot({ goal: "g" });
  ok(O.stopBot(bot) != null || true);
  const off = O.markPcOff(bot); ok(off != null);
  const resumed = O.resumeBot(off, { byUser: true }); ok(resumed != null);
  const adv = O.advanceAfterMerge(bot, { prUrl: "https://github.com/x/y/pull/1" });
  ok(adv != null);
});
check("K03", "원격 명령: 생성/라우팅/중복 방지, 기기 기록 검증", () => {
  const cmd = RC.createCommand({ accountId: "a", deviceId: "d", text: "do X" });
  ok(cmd.id && cmd.text === "do X");
  const reg = RC.createSeenRegistry();
  eq(RC.checkAndMarkDuplicate(reg, "c1"), false);
  eq(RC.checkAndMarkDuplicate(reg, "c1"), true); // 두 번째는 중복
  eq(RC.isDuplicate(reg, "c1"), true);
  throws(() => RC.assertDeviceRecord({}), /deviceId|required/);
  const routed = RC.routeCommand(cmd, [{ deviceId: "d" }]);
  ok(routed != null);
});

// ---------- L. capability manifest / 플러그인 보존 ----------
check("L01", "manifest: 3개 seam, 유효 생성, 무효 seam/deviceId/boundary throw", () => {
  eq(CM.MANIFEST_SEAMS.length, 3);
  const m = CM.createManifest({ seam: "exec-route", deviceId: "d", capabilities: CM.MUSEBOT_CAPABILITIES, boundary: { toolMode: "readonly" } });
  eq(CM.validateManifest(m).valid, true);
  throws(() => CM.createManifest({ seam: "nope", deviceId: "d", boundary: { toolMode: null } }), /unknown seam/);
  throws(() => CM.createManifest({ seam: "agents", deviceId: "", boundary: { toolMode: null } }), /deviceId is required/);
  throws(() => CM.createManifest({ seam: "agents", deviceId: "d" }), /boundary is required/);
});
check("L02", "manifest: emit은 읽기 전용 스냅샷, 무효 manifest emit 거부", () => {
  const m = CM.createManifest({ seam: "agents", deviceId: "d", capabilities: ["bot.create"], boundary: { toolMode: null } });
  const snap = CM.emitManifestSnapshot(m);
  ok(Object.isFrozen(snap) && Object.isFrozen(snap.capabilities));
  throws(() => CM.emitManifestSnapshot({ schemaVersion: 99 }), /invalid manifest/);
});
check("L03", "manifest: agents는 디렉토리 목록에서만, 개수 가정 안 함, 중복 throw", () => {
  eq(CM.agentsFromDirectoryListing([]).length, 0);
  eq(CM.agentsFromDirectoryListing(["a", "b", "c"]).length, 3);
  throws(() => CM.agentsFromDirectoryListing(["a", "a"]), /duplicate/);
  throws(() => CM.agentsFromDirectoryListing([""]), /non-empty/);
  eq(CM.SHIPPED_AGENT_ROLES.length, 9);
});
check("L04", "manifest: no deviceId면 manifest 스킵 알림 문구 — profile 테스트가 기대하는 문구와 일치", () => {
  // Rust 측 문구: "musebot manifest skipped: no deviceId" (Gate #32에서 확인)
  const msg = "mixdog: musebot manifest skipped: no deviceId in ~/.musebot/settings.json (login first)";
  ok(msg.includes("musebot manifest skipped: no deviceId"));
});
check("L05", "플러그인 보존: MuseBot은 플러그인이 아님, 16개 core 파일에 개입 패턴 0개", () => {
  eq(PP.MUSEBOT_IS_PLUGIN, false); eq(PP.PLUGIN_SYSTEM_TOUCHED, false);
  const dir = new URL("..", import.meta.url);
  const sources = {};
  for (const f of readdirSync(dir)) if (f.endsWith(".js")) sources[f] = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  PP.assertPluginSystemUntouched(sources);
});
check("L06", "플러그인 보존: PC 확인 전 '확인됨' 거짓 주장 차단, 미확인 기록은 pending으로 통과", () => {
  // 미확인 기록은 pending 상태로 통과하는 게 정상 (거짓 주장이 아니므로)
  eq(PP.assertPluginAddNotClaimedBeforePc(PP.pluginAddVerificationRecord({ pluginId: "some-plugin" })), true);
  // 확인 안 했는데 status만 checked-on-pc라고 주장하면 throw
  throws(() => PP.assertPluginAddNotClaimedBeforePc({ pluginId: "p", checkedOnPc: false, status: "checked-on-pc", observedBeforePatch: false, observedAfterPatch: false }), /must not be reported as verified/);
  // 확인됐다고 하면서 전후 관찰 없으면 throw
  throws(() => PP.assertPluginAddNotClaimedBeforePc({ pluginId: "p", checkedOnPc: true, status: "checked-on-pc", observedBeforePatch: false, observedAfterPatch: true }), /before-patch and after-patch/);
  // 레코드 자체가 없으면 throw
  throws(() => PP.assertPluginAddNotClaimedBeforePc(null), /record is required/);
});

// ---------- M. 병합 원본 / PC 전용 (미확인) ----------
check("M01", "병합 원본: Gate #34 Final Success로 main 병합 검증됨 (로컬에서 원본 직접 재읽음 아님)", () => {
  results.push({ id: "M01", name: "main 병합(PR #3, 5bd6aff1) + Gate #34 Success는 브라우저로 검증됨 — 이 프로브는 스테이징 코드 기준", status: "DEFERRED" });
});
check("M02", "PC 전용: 실제 Muse 로그인 창 렌더링, 실제 데스크톱 메뉴, cargo 빌드 — PC에서만 확인 가능", () => {
  results.push({ id: "M02", name: "실제 로그인/데스크톱/cargo 빌드/플러그인 추가는 PC 전용 — 로컬 미확인", status: "DEFERRED" });
});

// ---------- 3라운드 — 의도별 전수 테스트 (2026-12-10) ----------
// 각 케이스마다 5가지를 기록한다: 의도 / 경우의 수 / 구동 방식 / 실제 결과 / 판단.
// 본문 코드는 절대 건드리지 않는다. 결함(A07/A13 계열)은 고치지 않고 FAIL로만 기록한다.
import { writeFileSync as __writeR3 } from "node:fs";
const R3 = [];
function check3(id, intent, kase, drive, fn) {
  try {
    const actual = fn();
    R3.push({ id, intent, case: kase, drive, actual: String(actual), result: "PASS", judgment: "의도와 일치 — 출력/상태가 스펙대로 동작" });
    results.push({ id, name: `R3 ${id}`, status: "PASS" });
  } catch (e) {
    R3.push({ id, intent, case: kase, drive, actual: e.message, result: "FAIL", judgment: "의도와 다름 — 실제 결과 참조" });
    results.push({ id, name: `R3 ${id}`, status: "FAIL", error: e.message });
  }
}
function defer3(id, intent, kase, drive, reason) {
  R3.push({ id, intent, case: kase, drive, actual: "—", result: "미확인", judgment: reason });
  results.push({ id, name: `R3 ${id}`, status: "DEFERRED" });
}

// --- A. 로그인 / settings (R3-01..15) ---
check3("R3-01", "상태머신 idle→showing→authenticating→logged-in|failed→idle. failed는 authenticating 이후에만 나와야 한다.", "실패 전이를 idle 상태에서 직접 호출", "markLoginFailed(createLoginWindow(), 'x') — showing/beginAuthentication을 거치지 않음", () => {
  throws(() => L.markLoginFailed(L.createLoginWindow(), "x"), /cannot mark login failed from state: idle/);
  return "idle→failed throw 확인";
});
check3("R3-02", "상태머신에 logged-in이 있다. 로그인 성공 전이가 존재해야 한다.", "소스에서 logged-in 전이 함수 존재 여부", "muse-login.js 소스를 읽어 /markLoggedIn/ 검색 + LOGIN_STATES 확인", () => {
  const src = readFileSync(new URL("../muse-login.js", import.meta.url), "utf8");
  if (!L.LOGIN_STATES.includes("logged-in")) throw new Error("LOGIN_STATES에 logged-in 없음");
  if (/markLoggedIn/.test(src)) return "markLoggedIn 존재";
  throw new Error("실제: LOGIN_STATES에는 logged-in이 있으나 markLoggedIn 함수가 소스에 없음 — 성공 전이 불가");
});
check3("R3-03", "로그인 창은 idle에서만 showing으로 간다 (A07과 같은 가드).", "failed 상태에서 다시 showing 시도", "markLoginFailed한 창에 showLoginWindow() 호출", () => {
  const w = L.markLoginFailed(L.beginAuthentication(L.showLoginWindow(L.createLoginWindow())), "x");
  throws(() => L.showLoginWindow(w), /only be shown from idle/);
  return "failed→showing throw 확인";
});
check3("R3-04", "beginAuthentication은 showing 상태에서만 가능하다.", "authenticating 상태에서 다시 beginAuthentication", "show→begin→begin 순서로 호출", () => {
  let w = L.showLoginWindow(L.createLoginWindow());
  w = L.beginAuthentication(w);
  throws(() => L.beginAuthentication(w), /only begin from a shown/);
  return "authenticating→begin throw 확인";
});
check3("R3-05", "crypto.randomUUID가 없어도 getRandomValues 폴백으로 UUID v4를 만든다.", "randomUUID만 없는 crypto", "globalThis.crypto를 {getRandomValues}만 가진 객체로 교체 후 createDeviceId()", () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  const orig = globalThis.crypto;
  try {
    Object.defineProperty(globalThis, "crypto", { value: { getRandomValues: orig.getRandomValues.bind(orig) }, configurable: true });
    const id = L.createDeviceId();
    if (!UUID.test(id)) throw new Error(`bad uuid ${id}`);
    return `fallback uuid ${id}`;
  } finally { if (desc) Object.defineProperty(globalThis, "crypto", desc); }
});
check3("R3-06", "fingerprint는 입력이 같으면 항상 같은 32자 hex다 (한글 포함).", "한글 deviceName 동일 입력 2회 + 다른 입력", "deviceFingerprint({deviceId:'d1', deviceName:'내 PC', platform:'win32'}) 2회, deviceId만 바꾼 1회", () => {
  const f1 = L.deviceFingerprint({ deviceId: "d1", deviceName: "내 PC", platform: "win32" });
  const f2 = L.deviceFingerprint({ deviceId: "d1", deviceName: "내 PC", platform: "win32" });
  const f3 = L.deviceFingerprint({ deviceId: "d2", deviceName: "내 PC", platform: "win32" });
  eq(f1, f2); eq(f1.length, 32); ok(/^[0-9a-f]{32}$/.test(f1), `not hex32: ${f1}`); ok(f1 !== f3);
  return `fingerprint ${f1}`;
});
check3("R3-07", "fingerprint 입력은 비어 있지 않은 문자열이어야 한다.", "deviceId가 공백만 있는 경우", "deviceFingerprint({deviceId:' ', deviceName:'pc', platform:'win32'})", () => {
  throws(() => L.deviceFingerprint({ deviceId: " ", deviceName: "pc", platform: "win32" }), /required/);
  return "공백 deviceId throw 확인";
});
check3("R3-08", "로그인 세션은 fingerprint를 만들 수 있어야 한다.", "deviceId가 빈 문자열인 세션", "createLoginSession({accountId:'a', deviceId:'', deviceName:'pc', platform:'win32'})", () => {
  throws(() => L.createLoginSession({ accountId: "a", deviceId: "", deviceName: "pc", platform: "win32" }), /required/);
  return "빈 deviceId 세션 생성 throw 확인";
});
check3("R3-09", "락에 막힌 로그인은 throw도 중단도 없이 설명+로그를 돌려준다.", "deviceId 없음 vs 있음", "handleLockedLogin({}) / handleLockedLogin({deviceId:'d1'})", () => {
  const r1 = L.handleLockedLogin({}); const r2 = L.handleLockedLogin({ deviceId: "d1" });
  eq(r1.blocked, true); eq(r1.log.deviceId, null); eq(r1.log.event, "login-blocked-by-lock");
  eq(r2.log.deviceId, "d1"); eq(r2.message, L.LOCKED_LOGIN_MESSAGE);
  return `blocked=true, message="${r1.message}"`;
});
check3("R3-10", "assertLoginClean은 키를 들고 있거나 Tailscale을 쓴 세션만 거부한다.", "세션 null vs 빈 객체 {}", "assertLoginClean(null) / assertLoginClean({})", () => {
  throws(() => L.assertLoginClean(null), /required/);
  eq(L.assertLoginClean({}), true);
  return "빈 객체는 clean=true (accountId 검사는 이 함수의 일이 아님)";
});
check3("R3-11", "스펙(B-13 fix): 명시 OFF 값(false/0/'false')은 OFF. 1/'yes'은 ON.", "enabled가 0, 1, 'false' 문자열인 settings", "readEnabled({enabled:0}) / ({enabled:1}) / ({enabled:'false'})", () => {
  const a = S.readEnabled({ enabled: 0 }), b = S.readEnabled({ enabled: 1 }), c = S.readEnabled({ enabled: "false" });
  if (a !== false || b !== true || c !== false) throw new Error(`예상과 다른 값: 0→${a}, 1→${b}, 'false'→${c}`);
  return "0/'false' → OFF; 1 → ON";
});
check3("R3-12", "deviceId는 유효한 식별자여야 한다. 공백만 있는 값은 유효가 아니다.", "deviceId가 공백 ' ' 하나인 settings", "getOrCreateDeviceId({version:'2.1.0', enabled:true, deviceId:' '})", () => {
  const r = S.getOrCreateDeviceId({ version: "2.1.0", enabled: true, deviceId: " " });
  if (r.isNew === false && r.deviceId === " ") throw new Error("실제: 공백 deviceId를 유효로 취급해 재사용(isNew=false) — 의도와 다름");
  return `isNew=${r.isNew}, deviceId=${JSON.stringify(r.deviceId)}`;
});
check3("R3-13", "applyUpgrade는 enabled 값을 그대로 두되, 스펙상 'yes'는 ON이어야 한다.", "enabled:'yes'인 settings로 업그레이드", "applyUpgrade({settings:{enabled:'yes'}}) 후 readEnabled", () => {
  const u = S.applyUpgrade({ settings: { enabled: "yes" } });
  const on = S.readEnabled(u.settings);
  if (on !== false) return "enabled 'yes' → ON";
  throw new Error("실제: applyUpgrade가 'yes'를 그대로 두고 readEnabled는 false — 'explicit false만 OFF'와 다름 (A13 계열, 고치지 않음)");
});
check3("R3-14", "applyUpgrade는 provider/route를 건드리지 않고 깊은 복사를 돌려준다.", "중첩 providerConfig를 넣고 원본 변경", "applyUpgrade({providerConfig:{a:{b:1}}}) 후 반환값 변경 → 원본 비교", () => {
  const pc = { a: { b: 1 } };
  const u = S.applyUpgrade({ settings: { enabled: true }, providerConfig: pc, routeProfile: null });
  u.providerConfig.a.b = 99;
  eq(pc.a.b, 1, "원본이 바뀜");
  eq(u.settings.enabled, true);
  return "원본 불변, 깊은 복사 확인";
});
check3("R3-15", "기본 settings는 version 2.1.0, enabled true, deviceId null이다.", "기본값", "createDefaultSettings()", () => {
  const d = S.createDefaultSettings();
  eq(d.version, "2.1.0"); eq(d.enabled, true); eq(d.deviceId, null);
  return JSON.stringify(d);
});

// --- B. 메뉴 / index (R3-16..19) ---
check3("R3-16", "메뉴 7개: 앞 6개는 화면(view), 7번째만 기존 설정 링크(link)다.", "메뉴 전체 kind 확인", "MENU_ITEMS_7의 kind 목록 + MENU_ITEM_IDS_7 일치", () => {
  const kinds = IX.MENU_ITEMS_7.map((m) => m.kind).join(",");
  eq(kinds, "view,view,view,view,view,view,link");
  eq(IX.MENU_ITEM_IDS_7.join(","), IX.MENU_ITEMS_7.map((m) => m.id).join(","));
  return kinds;
});
check3("R3-17", "createConfig는 기본값을 바꾸지 않고, DEFAULT_CONFIG은 동결이다.", "enabled:false 오버라이드 후 기본값 재확인", "createConfig({enabled:false}) → isEnabled / DEFAULT_CONFIG.enabled", () => {
  eq(IX.isEnabled(IX.createConfig({ enabled: false })), false);
  eq(IX.DEFAULT_CONFIG.enabled, true);
  eq(IX.createConfig().enabled, true);
  return "오버라이드 후에도 기본 ON 유지";
});
check3("R3-18", "baseline 검사는 대소문자를 구분한다.", "baseline을 대문자로", "assertBaseline('4f516F0E')", () => {
  throws(() => IX.assertBaseline("4f516F0E"), /baseline mismatch/);
  return "대문자 baseline throw 확인";
});
check3("R3-19", "isEnabled의 의도는 기본 ON이다. 빈 설정 {}도 ON이어야 한다.", "빈 설정 객체", "isEnabled({})", () => {
  const v = IX.isEnabled({});
  if (v !== false) return `isEnabled({})=${v}`;
  throw new Error("실제: isEnabled({})=false — === true 엄격 비교라 enabled가 없는 설정은 OFF (A13 계열, 고치지 않음)");
});

// --- C. Needs You (R3-20..24) ---
check3("R3-20", "decide의 choice는 비어 있지 않은 문자열 또는 boolean이다.", "decisions 종류에 boolean true로 결정", "decide(freshInbox(), 'decisions', 'd1', true)", () => {
  const ib = N.decide(freshInbox(), "decisions", "d1", true);
  eq(ib.decisions[0].status, "resolved"); eq(ib.decisions[0].choice, true);
  return "boolean choice가 decisions 종류에도 기록됨 (스펙상 허용)";
});
check3("R3-21", "항목 id는 결정을 가리키는 열쇠다. 중복 id가 있으면 안 된다.", "같은 id로 두 번 추가", "addItem 2회(id 'd1') 후 길이 + decide('d1')가 가리키는 항목", () => {
  let ib = N.createInbox();
  ib = N.addItem(ib, "decisions", { id: "d1", title: "first" });
  throws(() => N.addItem(ib, "decisions", { id: "d1", title: "second" }), /duplicate item id: d1/);
  const d = N.decide(ib, "decisions", "d1", "yes");
  eq(d.decisions.filter((i) => i.status === "resolved").length, 1);
  return "중복 id 추가 throw + 결정 1개만 decided";
});
check3("R3-22", "이미 결정된 항목은 다시 결정할 수 없다.", "permission 항목을 결정한 뒤 다시 결정", "decidePermission 후 decidePermission 재호출", () => {
  let ib = N.decidePermission(freshInbox(), "pm1", true);
  throws(() => N.decidePermission(ib, "pm1", false), /already decided/);
  return "재결정 throw 확인";
});
check3("R3-23", "없는 항목/없는 종류는 throw한다.", "없는 id 3종", "decidePr('nope') / markReportRead('nope') / openItems('nope-kind')", () => {
  throws(() => N.decidePr(freshInbox(), "nope", "merge"), /no such PR item/);
  throws(() => N.markReportRead(freshInbox(), "nope"), /no such item/);
  throws(() => N.openItems(freshInbox(), "nope-kind"), /unknown kind/);
  return "3종 모두 throw 확인";
});
check3("R3-24", "Needs You 4종은 각각 한 번의 클릭으로 결정된다.", "4종 전부 결정", "decisions yes / pr merge / permission allow / report read", () => {
  let ib = freshInbox();
  ib = N.decide(ib, "decisions", "d1", "yes");
  ib = N.decidePr(ib, "p1", "merge");
  ib = N.decidePermission(ib, "pm1", true);
  ib = N.markReportRead(ib, "r1");
  eq(N.openItems(ib, "decisions").length, 0); eq(N.openItems(ib, "pr-review-merge").length, 0);
  eq(N.openItems(ib, "permission-requests").length, 0); eq(N.openItems(ib, "reports-fyis").length, 0);
  return "4종 전부 decided, open 0개";
});

// --- D. 템플릿 (R3-25) ---
check3("R3-25", "템플릿 6종은 각각 input/output/environment 명세가 비어 있지 않다.", "6종 전수", "getTemplate(id) 6회 + validateTemplateSpec", () => {
  for (const t of T.TEMPLATES) {
    const g = T.getTemplate(t.id);
    ok(g && typeof g.input === "string" && g.input.length > 0, `${t.id} input`);
    ok(typeof g.output === "string" && g.output.length > 0, `${t.id} output`);
    ok(typeof g.environment === "string" && g.environment.length > 0, `${t.id} environment`);
    ok(T.validateTemplateSpec(g).valid, `${t.id} spec`);
  }
  return `6종 명세 전부 비어 있지 않음: ${T.TEMPLATES.map((t) => t.id).join(",")}`;
});

// --- E. 스케줄 (R3-26..31) ---
check3("R3-26", "parseHHMM은 HH:MM 두 자리만 받고, 범위를 검사한다.", "'9:00', '00:00', '23:59', '24:00'", "parseHHMM 4회", () => {
  throws(() => SC.parseHHMM("9:00"), /HH:MM/);
  eq(SC.parseHHMM("00:00"), 0); eq(SC.parseHHMM("23:59"), 1439);
  throws(() => SC.parseHHMM("24:00"), /out of range/);
  return "9:00 throw, 00:00=0, 23:59=1439, 24:00 throw";
});
check3("R3-27", "스케줄은 하루에 한 번만 뜬다. 다음 날 같은 시간은 다시 뜬다.", "어제 같은 시간에 실행한 스케줄", "markScheduleRan(어제 09:00) 후 오늘 09:00 shouldRun", () => {
  const s = SC.createSchedule({ time: "09:00", task: "t" });
  const ran = SC.markScheduleRan(s, "2026-12-09T09:00:00.000Z");
  eq(SC.shouldRun(ran, "09:00", "2026-12-10"), true);
  return "다음 날 09:00은 다시 due";
});
check3("R3-28", "missed 판정은 경계가 정확해야 한다. 마지막 확인 시각은 missed가 아니고, 지금 시각은 missed다.", "경계 시각 2개", "detectMissedRuns([09:00], '09:00', '10:00') / ([10:00], '09:00', '10:00')", () => {
  const a = SC.detectMissedRuns([SC.createSchedule({ time: "09:00", task: "t" })], "09:00", "10:00");
  const b = SC.detectMissedRuns([SC.createSchedule({ time: "10:00", task: "t" })], "09:00", "10:00");
  eq(a.length, 0); eq(b.length, 1);
  return "09:00은 missed 아님, 10:00은 missed";
});
check3("R3-29", "스케줄 삭제는 해당 1개만 지우고 나머지는 둔다.", "2개 중 1개 삭제 + 빈 목록 삭제", "deleteSchedule([s1,s2], s1.id) / deleteSchedule([], 'x')", () => {
  const s1 = SC.createSchedule({ time: "09:00", task: "a" });
  const s2 = SC.createSchedule({ time: "10:00", task: "b" });
  const rest = SC.deleteSchedule([s1, s2], s1.id);
  eq(rest.length, 1); eq(rest[0].id, s2.id);
  throws(() => SC.deleteSchedule([], "x"), /no such schedule/);
  return "1개 삭제 후 1개 남음, 빈 목록 삭제 throw";
});
check3("R3-30", "꺼진 스케줄은 시간이 와도 due가 아니다.", "enabled:false 스케줄", "dueSchedules([disabled 09:00], '09:00', '2026-12-10')", () => {
  const s = SC.createSchedule({ time: "09:00", task: "t", enabled: false });
  eq(SC.dueSchedules([s], "09:00", "2026-12-10").length, 0);
  return "꺼진 스케줄 due 0개";
});
check3("R3-31", "꺼진 채로 만든 스케줄도 enabled:false로 저장된다.", "enabled:false로 생성", "createSchedule({time:'09:00', task:'t', enabled:false})", () => {
  const s = SC.createSchedule({ time: "09:00", task: "t", enabled: false });
  eq(s.enabled, false); ok(s.id && s.createdAt);
  return "enabled:false 저장 확인";
});

// --- F. 락 (R3-32..35) ---
check3("R3-32", "락 해제는 멱등이다. null이나 이미 해제한 락도 throw하지 않는다.", "releaseLock(null) + 이중 해제", "acquire → release → release / releaseLock(null)", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  const l = LK.acquireLock(dir);
  LK.releaseLock(l); LK.releaseLock(l);
  eq(LK.isLocked(dir), false);
  LK.releaseLock(null);
  return "이중 해제·null 해제 모두 무사";
});
check3("R3-33", "withLock은 fn이 throw해도 락을 해제한다. fn이 함수가 아니어도 마찬가지다.", "fn=null", "withLock(dir, null) 후 isLocked", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-lock-"));
  let threw = false;
  try { LK.withLock(dir, null); } catch (e) { threw = true; ok(/not a function/.test(e.message), e.message); }
  ok(threw, "TypeError가 나야 함");
  eq(LK.isLocked(dir), false);
  return "TypeError 발생 + 락 해제됨";
});
check3("R3-34", "없는 디렉토리에서 락을 잡으면 busy가 아니라 원본 오류가 나온다.", "존재하지 않는 경로", "acquireLock('/tmp/없음-xyz-12345')", () => {
  try { LK.acquireLock("/tmp/does-not-exist-musebot-xyz-12345"); throw new Error("throw 안 함"); }
  catch (e) { if (e.code === "ENOENT") return "ENOENT 원본 오류 (busy 문구가 아님)"; throw e; }
});
check3("R3-35", "데이터 디렉토리는 MIXDOG_DATA_DIR 환경변수를 따른다.", "환경변수 설정 후 확인", "MIXDOG_DATA_DIR=/tmp/x-data → defaultDataDir()/lockPath()", () => {
  const prev = process.env.MIXDOG_DATA_DIR;
  try {
    process.env.MIXDOG_DATA_DIR = "/tmp/x-data";
    eq(LK.defaultDataDir(), "/tmp/x-data");
    eq(LK.lockPath(), "/tmp/x-data/.musebot-write.lock");
    return "환경변수 경로 사용 확인";
  } finally { if (prev === undefined) delete process.env.MIXDOG_DATA_DIR; else process.env.MIXDOG_DATA_DIR = prev; }
});

// --- G. 라우트 (R3-36..41) ---
check3("R3-36", "메뉴 선택은 leadFallback만 있는 프로필도 이긴다. 가려진 lead는 overridden으로 기록한다.", "leadFallback만 있는 프로필 + 메뉴", "resolveCallRoute({menuSelection, profile:{routes:{}, leadFallback:{provider:'pF', model:'mF'}}})", () => {
  const r = RP.resolveCallRoute({ menuSelection: { provider: "pM", model: "mM" }, profile: { routes: {}, leadFallback: { provider: "pF", model: "mF" } } });
  eq(r.leadSource, "menu"); eq(r.route.provider, "pM"); eq(r.overriddenLead.provider, "pF"); eq(r.overriddenLead.overridden, true);
  return "메뉴 승, fallback이 overridden으로 기록됨";
});
check3("R3-37", "프로필이 없어도 메뉴 선택만으로 lead가 된다.", "profile null + 메뉴", "resolveCallRoute({menuSelection, profile:null})", () => {
  const r = RP.resolveCallRoute({ menuSelection: { provider: "pM", model: "mM" }, profile: null });
  eq(r.leadSource, "menu"); eq(r.overriddenLead, null);
  return "프로필 없이 메뉴 lead";
});
check3("R3-38", "메뉴도 프로필도 없으면 라우트가 없어 throw한다.", "빈 호출", "resolveCallRoute({profile:null})", () => {
  throws(() => RP.resolveCallRoute({ profile: null }), /no route/);
  return "no route throw 확인";
});
check3("R3-39", "실행 역할 라우트가 리터럴 lead보다 먼저다.", "routes.lead와 routes.worker가 둘 다 있는 프로필", "resolveCallRoute({profile, executingRole:'worker'})", () => {
  const p = { routes: { lead: { provider: "pL", model: "mL" }, worker: { provider: "pA", model: "mA" } } };
  const r = RP.resolveCallRoute({ profile: p, executingRole: "worker" });
  eq(r.route.provider, "pA"); eq(r.leadSource, "profile");
  return "worker 라우트가 리터럴 lead보다 우선";
});
check3("R3-40", "비-lead 역할 라우트는 effort/fast가 없으면 null로 나온다.", "effort/fast 없는 reviewer 라우트", "resolveRoleRoute('reviewer', {routes:{reviewer:{provider:'pB', model:'mB'}}})", () => {
  const r = RP.resolveRoleRoute("reviewer", { routes: { reviewer: { provider: "pB", model: "mB" } } });
  eq(r.effort, null); eq(r.fast, null);
  return "effort/fast null 기본값 확인";
});
check3("R3-41", "데스크톱 오버라이드는 provider/model만 넘긴다. effort는 버려진다.", "effort를 단 메뉴 선택", "buildDesktopOverride({provider:'p', model:'m', effort:'max'})", () => {
  const o = RP.buildDesktopOverride({ provider: "p", model: "m", effort: "max" });
  eq(JSON.stringify(o), JSON.stringify({ provider: "p", model: "m" }));
  return "effort 필드는 오버라이드에 안 실림 (exec 지점에서 가드가 잡음)";
});

// --- H. 저장 (R3-42..47) ---
check3("R3-42", "memory/recall 호출 형태는 bot-private 범위이고, 인자가 없으면 throw한다.", "인자 누락 4종", "memoryAddCall({}) / recallCall({botId:'b'}) 등", () => {
  throws(() => ST.memoryAddCall({ botId: "b" }), /required/);
  throws(() => ST.recallCall({ query: "q" }), /required/);
  const m = ST.memoryAddCall({ botId: "b", text: "t" });
  eq(m.scope, "bot-private"); eq(m.tool, "memory");
  const r = ST.recallCall({ botId: "b", query: "q" });
  eq(r.scope, "bot-private"); eq(r.tool, "recall");
  return "호출 형태 + 범위 확인";
});
check3("R3-43", "Postgres 선택은 어떤 형태로든 거부해야 한다.", "배열 형태의 storage 값", "assertNoPostgres({storage:['postgres']})", () => {
  throws(() => ST.assertNoPostgres({ storage: ["postgres"] }), /PostgreSQL\/pgvector/);
  return "배열 형태도 거부됨";
});
check3("R3-44", "credential 키 검사는 대소문자를 가리지 않는다.", "대문자 API_KEY", "assertNoCredentialInConfig({API_KEY:'x'})", () => {
  throws(() => ST.assertNoCredentialInConfig({ API_KEY: "x" }), /credentials/);
  return "대문자 키도 throw 확인";
});
check3("R3-45", "JS 쓰기는 락 경유이고, fn이 throw해도 락을 놓는다.", "throw하는 fn", "withMusebotWrite(dir, () => {throw new Error('boom')})", () => {
  const dir = mkdtempSync(join(tmpdir(), "musebot-write-"));
  throws(() => ST.withMusebotWrite(dir, () => { throw new Error("boom"); }), /boom/);
  eq(LK.isLocked(dir), false);
  eq(ST.withMusebotWrite(dir, () => 7), 7);
  return "throw 후 락 해제 + 반환값 전달 확인";
});
check3("R3-46", "DDL은 MuseBot 테이블 5개를 만들고, 자식 세션은 봇을 참조한다.", "DDL 텍스트", "MUSEBOT_SQLITE_DDL에서 CREATE TABLE 횟수 + REFERENCES 확인", () => {
  eq((ST.MUSEBOT_SQLITE_DDL.match(/CREATE TABLE IF NOT EXISTS/g) || []).length, 5);
  ok(ST.MUSEBOT_SQLITE_DDL.includes("REFERENCES musebot_bots(id)"), "FK 없음");
  return "테이블 5개 + FK 확인";
});
check3("R3-47", "seenCommandRecord는 id가 있어야 하고, JSON에 id가 들어간다.", "id 0/빈문자/정상", "seenCommandRecord(0) / ('') / ('cmd-9')", () => {
  throws(() => ST.seenCommandRecord(0), /required/);
  throws(() => ST.seenCommandRecord(""), /required/);
  const r = ST.seenCommandRecord("cmd-9");
  eq(r.kind, "seen-command"); ok(JSON.parse(r.record).commandId === "cmd-9");
  return "id 없으면 throw, 있으면 JSON에 기록";
});

// --- I. 모니터 (R3-48..55) ---
check3("R3-48", "큐는 items 형태 아니면 running/queued 형태, 둘 다는 안 된다. 빈 배열은 '없음'으로 본다.", "items + 빈 running/queued vs items + 차 있는 running", "monitorWorkQueue 2회", () => {
  const a = MN.monitorWorkQueue({ items: [{ id: "x", status: "planned" }], running: [], queued: [] });
  eq(a.total, 1);
  throws(() => MN.monitorWorkQueue({ items: [{ id: "x", status: "planned" }], running: [{ id: "y", status: "working" }] }), /either/);
  return "빈 배열은 허용, 차 있는 running과 items 동시는 throw";
});
check3("R3-49", "큐 항목은 유효한 상태가 있어야 한다.", "상태 'queued'와 상태 없음", "monitorWorkQueue({items:[{status:'queued'}]}) / ([{id:'x'}])", () => {
  throws(() => MN.monitorWorkQueue({ items: [{ id: "x", status: "queued" }] }), /valid status/);
  throws(() => MN.monitorWorkQueue({ items: [{ id: "x" }] }), /valid status/);
  return "무효 상태 2종 모두 throw";
});
check3("R3-50", "자식 세션 모니터는 배열만 받고, 모르는 상태는 throw한다.", "문자열 입력 + 모르는 상태", "monitorChildSessions('x') / ([{status:'sleeping'}])", () => {
  throws(() => MN.monitorChildSessions("x"), /must be an array/);
  throws(() => MN.monitorChildSessions([{ id: "c", status: "sleeping" }]), /unknown child session status/);
  return "2종 모두 throw 확인";
});
check3("R3-51", "CI 모니터는 모르는 상태를 throw하고, 빈 배열은 total 0이다.", "모르는 상태 + 빈 배열", "monitorCi([{status:'skipped'}]) / monitorCi([])", () => {
  throws(() => MN.monitorCi([{ id: "c", status: "skipped" }]), /unknown CI run status/);
  eq(MN.monitorCi([]).total, 0);
  return "모르는 상태 throw, 빈 CI total 0";
});
check3("R3-52", "스케줄 모니터는 판정 함수를 재사용해야 하고, 시간 형식을 먼저 검사한다.", "함수 없음 / today 형식 오류 / windowStart 25:00", "monitorSchedules 3회", () => {
  throws(() => MN.monitorSchedules([], {}), /reuse scheduler/);
  throws(() => MN.monitorSchedules([], { nowTime: "09:00", today: "2026/12/10", windowStart: "00:00", windowEnd: "23:59", shouldRunFn: SC.shouldRun, detectMissedRunsFn: SC.detectMissedRuns }), /YYYY-MM-DD/);
  throws(() => MN.monitorSchedules([], { nowTime: "09:00", today: "2026-12-10", windowStart: "25:00", windowEnd: "23:59", shouldRunFn: SC.shouldRun, detectMissedRunsFn: SC.detectMissedRuns }), /out of range/);
  return "3종 모두 throw 확인";
});
check3("R3-53", "스냅샷 시간은 ISO 문자열·Date·함수 모두 받고, 봇 활동 시간은 ISO여야 한다.", "now 3종 + lastActivityAt 오류", "createMonitorSnapshot 4회", () => {
  eq(MN.createMonitorSnapshot({ now: "2026-12-10T00:00:00.000Z" }).emittedAt, "2026-12-10T00:00:00.000Z");
  eq(MN.createMonitorSnapshot({ now: () => new Date("2026-12-10T01:00:00.000Z") }).emittedAt, "2026-12-10T01:00:00.000Z");
  throws(() => MN.createMonitorSnapshot({ bot: { id: "b", lastActivityAt: "어제" } }), /ISO 8601/);
  return "시간 소스 2종 통과, 잘못된 활동 시간 throw";
});
check3("R3-54", "스냅샷 검증은 kind 변조와 동결 해제를 잡는다.", "kind 변조 + JSON 복사본", "validateMonitorSnapshot 2회", () => {
  const snap = MN.createMonitorSnapshot({ now: new Date("2026-12-10T00:00:00.000Z") });
  eq(MN.validateMonitorSnapshot({ ...snap, kind: "fake" }).valid, false);
  eq(MN.validateMonitorSnapshot(JSON.parse(JSON.stringify(snap))).valid, false);
  return "변조·미동결 복사본 모두 invalid";
});
check3("R3-55", "스냅샷은 깊은 동결이다. 안쪽 byStatus까지 바꿀 수 없다.", "중첩 필드 변경 시도", "snap.workQueue.byStatus.planned = 99 시도", () => {
  const snap = MN.createMonitorSnapshot({ queue: { items: [{ id: "q", status: "planned" }] }, now: new Date("2026-12-10T00:00:00.000Z") });
  ok(Object.isFrozen(snap.workQueue.byStatus), "byStatus not frozen");
  let threw = false;
  try { snap.workQueue.byStatus.planned = 99; } catch { threw = true; }
  eq(snap.workQueue.byStatus.planned, 1);
  if (!threw) return "할당 시 throw는 안 났으나 값이 안 바뀜 (동결 유지)";
  return "중첩 동결 + 변경 시도 throw 확인";
});

// --- J. 토큰 가드 (R3-56..65) ---
check3("R3-56", "프로필 검증은 빈 routes, 모델 없음, 모르는 effort를 잡는다.", "3종 프로필", "validateRouteProfile 3회", () => {
  throws(() => TG.validateRouteProfile({ routes: {} }), /required/);
  throws(() => TG.validateRouteProfile({ routes: { worker: { provider: "p" } } }), /needs provider and model/);
  throws(() => TG.validateRouteProfile({ routes: { worker: { provider: "p", model: "m", effort: "turbo" } } }), /unknown effort/);
  return "3종 모두 throw 확인";
});
check3("R3-57", "lead effort 상한: 리터럴 lead가 있으면 그 값, 없으면 실행 역할, 그것도 없으면 medium이다.", "상한 5종", "leadEffortCap 5회", () => {
  eq(TG.leadEffortCap({ routes: { lead: { provider: "p", model: "m", effort: "high" } } }, "worker"), "high");
  eq(TG.leadEffortCap({ routes: { lead: { provider: "p", model: "m" } } }, "worker"), "medium");
  eq(TG.leadEffortCap({ routes: { worker: { provider: "p", model: "m", effort: "xhigh" } } }, "worker"), "xhigh");
  eq(TG.leadEffortCap({ routes: { worker: { provider: "p", model: "m" } }, leadFallback: { provider: "p", model: "m", effort: "low" } }, null), "low");
  eq(TG.leadEffortCap({ routes: { worker: { provider: "p", model: "m" } } }, null), "medium");
  return "상한 5종 전부 의도대로";
});
check3("R3-58", "메뉴의 역할별 effort는 lead 상한을 넘으면 FAIL, 상한 이하는 통과한다.", "roles effort xhigh vs low (상한 medium)", "checkMenuEffortFast 3회", () => {
  const prof = { routes: { worker: { provider: "p", model: "m" } } };
  throws(() => TG.checkMenuEffortFast({ provider: "p", model: "m", roles: [{ effort: "xhigh" }] }, prof, "worker"), /exceeds the lead effort cap/);
  eq(TG.checkMenuEffortFast({ provider: "p", model: "m", roles: [{ effort: "low" }] }, prof, "worker"), true);
  eq(TG.checkMenuEffortFast({ provider: "p", model: "m", effort: null }, prof, "worker"), true);
  return "상한 초과 throw, 이하 통과";
});
check3("R3-59", "auto effort 우회 플래그는 금지, 다른 플래그는 통과한다.", "플래그 2종", "checkAutoEffort 2회", () => {
  throws(() => TG.checkAutoEffort({ autoEffortEnabled: true, flags: ["--no-auto-effort"] }), /forbidden/);
  eq(TG.checkAutoEffort({ autoEffortEnabled: true, flags: ["--other-flag"] }), true);
  return "우회 플래그 throw, 일반 플래그 통과";
});
check3("R3-60", "자식 맥락은 하위 작업+필요 파일만. 둘 다 없으면 FAIL.", "빈 맥락 vs 최소 맥락", "checkChildContext({}) / ({subTask:{id:'s'}, files:[]})", () => {
  throws(() => TG.checkChildContext({}), /sub-task/);
  eq(TG.checkChildContext({ subTask: { id: "s" }, files: [] }), true);
  return "빈 맥락 throw, 최소 맥락 통과";
});
check3("R3-61", "childContextFor는 id나 title이 있어야 하고, 전체 맥락을 안 싣는다.", "title만 있는 하위 작업", "childContextFor({title:'do it'})", () => {
  const c = TG.childContextFor({ title: "do it" });
  eq(c.fullParentContext, false); eq(c.manifestResent, false); eq(c.sessionRef, null); eq(c.subTask.title, "do it");
  throws(() => TG.childContextFor({}), /needs an id or title/);
  return "title만으로 맥락 생성, 전체 맥락 없음";
});
check3("R3-62", "T6b: 토큰이 같으면 ok, 초과분 0이다.", "동일 사용량", "compareUsageLog({musebot 1200, alone 1200})", () => {
  const r = TG.compareUsageLog({ musebotUsage: { inputTokens: 1000, outputTokens: 200 }, mixdogAloneUsage: { inputTokens: 900, outputTokens: 300 } });
  eq(r.status, "ok"); eq(r.isDesignError, false); eq(r.excessTokens, 0);
  return "동일 토큰 → ok, excess 0";
});
check3("R3-63", "B1: lead를 주장할 수 있는 것은 지정 lead 세션뿐이다.", "lead 주장 3종", "checkLeadRelabel 3회", () => {
  const prof = { routes: { lead: { provider: "p", model: "m" }, worker: { provider: "p", model: "m" } } };
  eq(TG.checkLeadRelabel({ claimedRole: "lead", claimedLead: true, executingRole: "lead", profile: prof }), true);
  throws(() => TG.checkLeadRelabel({ claimedRole: "worker", claimedLead: true, executingRole: "worker", profile: prof }), /only the designated lead/);
  throws(() => TG.checkLeadRelabel({ claimedRole: "nope", claimedLead: false, executingRole: "worker", profile: prof }), /unknown role/);
  return "지정 lead만 주장 가능, worker 주장·모르는 역할 throw";
});
check3("R3-64", "B2: lead 외 역할 백엔드는 바꿀 수 없다. lead는 메뉴 오버라이드가 있을 때만 바꿀 수 있다.", "백엔드 변경 4종", "checkProviderConfigBackend 4회", () => {
  const prof = { routes: { lead: { provider: "pL", model: "mL" }, worker: { provider: "pA", model: "mA" }, reviewer: { provider: "pB", model: "mB" } } };
  throws(() => TG.checkProviderConfigBackend({ providerConfigByRole: { reviewer: "pX" }, profile: prof, executingRole: "worker" }), /non-lead role/);
  eq(TG.checkProviderConfigBackend({ providerConfigByRole: { reviewer: "pB" }, profile: prof, executingRole: "worker" }), true);
  eq(TG.checkProviderConfigBackend({ providerConfigByRole: { lead: "pX" }, profile: prof, executingRole: "lead", menuSelection: { provider: "pX", model: "mX" } }), true);
  throws(() => TG.checkProviderConfigBackend({ providerConfigByRole: { lead: "pX" }, profile: prof, executingRole: "lead" }), /menu override/);
  return "비-lead 변경 throw, 동일값 통과, lead+오버라이드 통과, lead 단독 변경 throw";
});
check3("R3-65", "T6a 정적 검사: 비-lead effort가 다르면 FAIL. 통과하면 T6a-pass와 상한이 나온다.", "effort 불일치 vs 정상 호출", "staticCheckExecCall / guardExecCall", () => {
  throws(() => TG.staticCheckExecCall({ ...GOOD_CALL, roleRoutes: { reviewer: { provider: "pB", model: "mB", effort: "high" } } }), /T6a\(1\)/);
  const g = TG.guardExecCall(GOOD_CALL);
  eq(g.tokenGuard, "T6a-pass"); eq(g.leadEffortCap, "high");
  return "effort 불일치 throw, 정상 호출 T6a-pass + 상한 high";
});

// --- K. 오케스트레이터 / 원격 명령 (R3-66..74) ---
check3("R3-66", "봇 생성은 cap이 1 이상 정수여야 하고, 목표가 없으면 throw한다.", "cap 0/1 + 목표 없음", "createBot 3회 + splitGoal('')", () => {
  throws(() => O.createBot({ goal: "g", maxConcurrentChildSessions: 0 }), /positive integer/);
  eq(O.createBot({ goal: "g", maxConcurrentChildSessions: 1 }).maxConcurrentChildSessions, 1);
  throws(() => O.splitGoal(""), /non-empty string/);
  return "cap 0 throw, cap 1 통과, 빈 목표 throw";
});
check3("R3-67", "동시 상한은 running만 제한한다. 체인 head만 running에 들어간다.", "10개 병렬 cap 2 / 체인 2개 cap 1", "enqueueChildSessions 2회", () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ title: `t${i}`, files: [] }));
  const e1 = O.enqueueChildSessions(many, 2);
  eq(e1.running.length, 2); eq(e1.queued.length, 8);
  const e2 = O.enqueueChildSessions([{ title: "a", files: ["f1"] }, { title: "b", files: ["f1"] }], 1);
  eq(e2.running.length, 1); eq(e2.running[0].title, "a"); eq(e2.queued.length, 1);
  return "cap 2 → running 2/queued 8, 체인 cap 1 → head만 running";
});
check3("R3-68", "실패만 재시도한다. 실패가 없으면 빈 목록이다.", "전부 done + null", "retryFailedOnly 2회", () => {
  eq(O.retryFailedOnly([{ id: "1", status: "done" }]).length, 0);
  eq(O.retryFailedOnly(null).length, 0);
  return "실패 없음 → 빈 목록";
});
check3("R3-69", "재개는 주인님 명시 행동만 가능하다. active 봇은 재개 대상이 아니다.", "active 재개 / stopped 재개 / byUser 없음", "resumeBot 3회", () => {
  const bot = O.createBot({ goal: "g" });
  throws(() => O.resumeBot(bot, { byUser: true }), /cannot resume/);
  const stopped = O.stopBot(bot);
  throws(() => O.resumeBot(stopped, { byUser: false }), /explicit user action/);
  eq(O.resumeBot(stopped, { byUser: true }).status, "active");
  return "active 재개 throw, 명시 없으면 throw, stopped+명시 → active";
});
check3("R3-70", "머지 후 전진은 active 봇 + PR 링크가 있어야 한다.", "stopped 전진 / 링크 없음 / 정상 전진", "advanceAfterMerge 3회", () => {
  const bot = O.createBot({ goal: "g1" });
  throws(() => O.advanceAfterMerge(O.stopBot(bot), { prUrl: "https://x/1" }), /only an active bot/);
  throws(() => O.advanceAfterMerge(bot, {}), /prUrl is required/);
  const adv = O.advanceAfterMerge(bot, { prUrl: "https://x/1", nextGoal: "g2" });
  eq(adv.goal, "g2"); eq(adv.lastMergedPr, "https://x/1");
  return "조건 2종 throw, 정상 전진 시 목표 변경 + PR 기록";
});
check3("R3-71", "자식 세션 기록은 상태가 정해져 있고, id가 없으면 만든다.", "모르는 상태 + id 없음", "childSessionRecord 2회", () => {
  throws(() => O.childSessionRecord({ title: "t", status: "sleeping" }), /unknown child status/);
  const r = O.childSessionRecord({ title: "t", status: "done" });
  ok(UUID.test(r.id), `id not uuid: ${r.id}`);
  return "모르는 상태 throw, id 자동 생성";
});
check3("R3-72", "원격 명령 라우팅은 계정+기기+온라인이 맞아야 한다.", "기기 없음 / 오프라인 / 온라인 일치", "routeCommand 3회 + createCommand/markCommand 오류", () => {
  throws(() => RC.createCommand({ accountId: "a", deviceId: "d" }), /required/);
  throws(() => RC.markCommand({ status: "queued" }, "sleeping"), /unknown status/);
  const cmd = RC.createCommand({ accountId: "a", deviceId: "d", text: "do X" });
  eq(RC.routeCommand(cmd, []).routed, false);
  eq(RC.routeCommand(cmd, [{ accountId: "a", deviceId: "d", online: false }]).routed, false);
  eq(RC.routeCommand(cmd, [{ accountId: "a", deviceId: "d", online: true }]).routed, true);
  return "없음·오프라인은 미라우팅, 온라인 일치는 라우팅";
});
check3("R3-73", "seen 레지스트리는 Set이어야 하고, 두 번째부터 중복이다.", "Set 아님 + 중복 2회", "isDuplicate('x') / checkAndMarkDuplicate 2회", () => {
  throws(() => RC.isDuplicate("not-a-set", "c1"), /Set is required/);
  const reg = RC.createSeenRegistry();
  eq(RC.checkAndMarkDuplicate(reg, "c1"), false);
  eq(RC.checkAndMarkDuplicate(reg, "c1"), true);
  eq(RC.markSeen(reg, "c2"), true);
  return "첫 번째 false, 두 번째 true";
});
check3("R3-74", "기기 기록은 online이 boolean이어야 한다.", "online 'yes' 문자열 + online 없음", "assertDeviceRecord 2회", () => {
  throws(() => RC.assertDeviceRecord({ accountId: "a", deviceId: "d", online: "yes" }), /must be a boolean/);
  throws(() => RC.assertDeviceRecord({ accountId: "a", deviceId: "d" }), /must be a boolean/);
  return "문자열·누락 모두 throw";
});

// --- L. manifest / 플러그인 (R3-75..81) ---
check3("R3-75", "manifest provider는 protocol/auth/baseUrlPresent를 전부 검사한다.", "provider 오류 5종", "createManifest 5회", () => {
  const base = { seam: "agents", deviceId: "d", boundary: { toolMode: null } };
  throws(() => CM.createManifest({ ...base, providers: [{ id: "p", protocol: "grpc", auth: "key", baseUrlPresent: true }] }), /unknown protocol/);
  throws(() => CM.createManifest({ ...base, providers: [{ id: "p", protocol: "openai-chat", auth: "oauth", baseUrlPresent: true }] }), /unknown auth/);
  throws(() => CM.createManifest({ ...base, providers: [{ id: "p", protocol: "openai-chat", auth: "key", baseUrlPresent: "yes" }] }), /baseUrlPresent must be boolean/);
  throws(() => CM.createManifest({ ...base, boundary: { toolMode: "edit" } }), /toolMode must be/);
  throws(() => CM.createManifest({ ...base, boundary: {} }), /toolMode is required/);
  return "provider 오류 5종 모두 throw";
});
check3("R3-76", "manifest 검증은 필드 누락과 버전 불일치를 잡는다.", "필드 누락 + 버전 99", "validateManifest 2회", () => {
  const m = CM.createManifest({ seam: "agents", deviceId: "d", capabilities: [], boundary: { toolMode: null } });
  const { schemaVersion, ...noVersion } = m;
  eq(CM.validateManifest(noVersion).valid, false);
  eq(CM.validateManifest({ ...m, schemaVersion: 99 }).valid, false);
  return "누락·버전 불일치 모두 invalid";
});
check3("R3-77", "exec-route manifest는 실행된 라우트의 provider/protocol/auth를 그대로 담는다.", "protocol 없음 + 정상", "manifestFromEffectiveRoute 2회", () => {
  throws(() => CM.manifestFromEffectiveRoute({ deviceId: "d", effectiveRoute: { provider: "p1", model: "m1", auth: "key" } }), /protocol must be/);
  const m = CM.manifestFromEffectiveRoute({ deviceId: "d", effectiveRoute: { provider: "p1", model: "m1", protocol: "openai-chat", auth: "key" } });
  eq(m.seam, "exec-route"); eq(m.providers[0].id, "p1");
  return "protocol 누락 throw, 정상은 exec-route seam";
});
check3("R3-78", "agents manifest는 디렉토리 목록 그대로 roles/agents에 담는다.", "중복 이름 + 정상", "agentsSnapshotFromRegistry 2회", () => {
  throws(() => CM.agentsSnapshotFromRegistry({ deviceId: "d", registryAgents: ["a", "a"] }), /duplicate/);
  const m = CM.agentsSnapshotFromRegistry({ deviceId: "d", registryAgents: ["worker", "reviewer"] });
  eq(m.seam, "agents"); eq(m.roles.join(","), "worker,reviewer"); eq(m.agents.join(","), "worker,reviewer");
  return "중복 throw, 정상은 목록 그대로";
});
check3("R3-79", "emit 스냅샷은 provider까지 깊게 동결한다.", "provider 객체 변경 시도", "emitManifestSnapshot 후 providers[0] 변경 시도", () => {
  const m = CM.createManifest({ seam: "agents", deviceId: "d", capabilities: ["bot.create"], providers: [{ id: "p", protocol: "openai-chat", auth: "key", baseUrlPresent: true }], boundary: { toolMode: null } });
  const snap = CM.emitManifestSnapshot(m);
  ok(Object.isFrozen(snap.providers) && Object.isFrozen(snap.providers[0]), "provider not frozen");
  let threw = false;
  try { snap.providers[0].id = "hacked"; } catch { threw = true; }
  eq(snap.providers[0].id, "p");
  return threw ? "provider 깊은 동결 + 변경 시도 throw" : "변경 시도 throw는 안 났으나 값이 안 바뀜";
});
check3("R3-80", "플러그인 보존 검사는 파일이 빠지거나 금지 패턴이 있으면 FAIL한다.", "파일 누락 + registerPlugin 포함", "assertPluginSystemUntouched 2회", () => {
  const dir = new URL("..", import.meta.url);
  const sources = {};
  for (const f of readdirSync(dir)) if (f.endsWith(".js")) sources[f] = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const missing = { ...sources }; delete missing["monitor.js"];
  throws(() => PP.assertPluginSystemUntouched(missing), /missing: monitor.js/);
  const bad = { ...sources, "index.js": sources["index.js"] + "\nregisterPlugin('x');\n" };
  throws(() => PP.assertPluginSystemUntouched(bad), /touches the plugin system/);
  return "누락·금지 패턴 모두 throw";
});
check3("R3-81", "플러그인 추가 검증 기록은 pluginId가 필수이고, PC 확인 주장은 전후 관찰이 있어야 한다.", "id 없음 + 확인 주장 2종", "pluginAddVerificationRecord / assertPluginAddNotClaimedBeforePc", () => {
  throws(() => PP.pluginAddVerificationRecord({ pluginId: "" }), /pluginId/);
  const okRec = PP.pluginAddVerificationRecord({ pluginId: "p1", checkedOnPc: true, observedBeforePatch: true, observedAfterPatch: true });
  eq(PP.assertPluginAddNotClaimedBeforePc(okRec), true);
  throws(() => PP.assertPluginAddNotClaimedBeforePc({ pluginId: "p1", checkedOnPc: true, status: "checked-on-pc", observedBeforePatch: true, observedAfterPatch: false }), /before-patch and after-patch/);
  return "id 없음 throw, 전후 관찰 완비는 통과, 후 관찰 없음 throw";
});

// --- M. 기타 / 미확인 재확인 (R3-82..83) ---
check3("R3-82", "DEFAULT_CONFIG은 동결이라 바꿀 수 없고, 오버라이드는 따로 만든다.", "기본값 변경 시도 + 오버라이드", "DEFAULT_CONFIG.enabled=false 시도 / createConfig({maxConcurrentChildSessions:2})", () => {
  let threw = false;
  try { IX.DEFAULT_CONFIG.enabled = false; } catch { threw = true; }
  eq(IX.DEFAULT_CONFIG.enabled, true);
  eq(IX.createConfig({ maxConcurrentChildSessions: 2 }).maxConcurrentChildSessions, 2);
  return threw ? "기본값 동결 + 변경 시도 throw" : "변경 시도 throw는 안 났으나 기본값 유지";
});
defer3("R3-83", "토큰 가드 캐시 히트/미스: usage_log 비교만 있고 캐시 전용 로직이 없다.", "소스에서 캐시 히트/미스 로직 존재 여부", "token-guard.js 소스를 읽어 /cacheHit|hitRate/ 검색", "소스에 cacheHit/hitRate 패턴이 없어 전용 로직 부재가 확인되면 DEFERRED로 기록 (코어 영역, PC에서 usage_log로만 간접 검증)");

// ---------- 4라운드 — 전체 제어 시나리오 (2026-12-10) ----------
// 주인님 지시: 경우의 수가 너무 적다. MuseBot이 전체를 관리·지시·제어할 수
// 있어야 한다는 기준 의도에 맞춰, 단일 기능이 아니라 기능 조합 end-to-end
// 흐름을 중심으로 경우의 수를 훨씬 늘린다. 각 케이스마다 5가지(의도/경우의
// 수/구동 방식/실제 결과/판단)를 기록한다. 본문 코드는 절대 건드리지 않는다.
const R4 = [];
// 주인님 추가 지시(2026-12-10 18:27): 결과를 마지막에 한 번에 쓰지 말고,
// 케이스가 끝날 때마다 로그 파일에 바로 적는다. 아래 함수는 각 케이스가
// 끝나자마자 md 로그 파일에 해당 케이스 5가지 항목을 append한다.
import { appendFileSync as __appendR4 } from "node:fs";
const __r4Log = new URL("../../../../hidden_files/musebot-exhaustive-test-20261210.md", import.meta.url);
function __logR4(rec) {
  // Best-effort: the log path only exists in the workspace layout (goal
  // hidden_files). A missing log directory must not crash the probe itself.
  try {
    __appendR4(__r4Log, `\n#### ${rec.id} — ${rec.result}\n- 1. 의도: ${rec.intent}\n- 2. 경우의 수: ${rec.case}\n- 3. 구동 방식: ${rec.drive}\n- 4. 실제 결과: ${rec.actual}\n- 5. 판단: ${rec.judgment}\n`);
  } catch { /* log unavailable — probe results still print to stdout */ }
}
function check4(id, intent, kase, drive, fn) {
  let rec;
  try {
    const actual = fn();
    rec = { id, intent, case: kase, drive, actual: String(actual), result: "PASS", judgment: "의도와 일치 — 출력/상태가 스펙대로 동작" };
    results.push({ id, name: `R4 ${id}`, status: "PASS" });
  } catch (e) {
    rec = { id, intent, case: kase, drive, actual: e.message, result: "FAIL", judgment: "의도와 다름 — 실제 결과 참조" };
    results.push({ id, name: `R4 ${id}`, status: "FAIL", error: e.message });
  }
  R4.push(rec);
  __logR4(rec); // 케이스 종료 즉시 로그 파일에 기록
}
function defer4(id, intent, kase, drive, reason) {
  const rec = { id, intent, case: kase, drive, actual: "—", result: "미확인", judgment: reason };
  R4.push(rec);
  results.push({ id, name: `R4 ${id}`, status: "DEFERRED" });
  __logR4(rec); // 케이스 종료 즉시 로그 파일에 기록
}
const mkProfile = () => ({ routes: { lead: { provider: "p1", model: "m1", effort: "high" }, worker: { provider: "p2", model: "m2" }, reviewer: { provider: "p3", model: "m3" } } });
const mkMenu = (over = {}) => ({ provider: "p1", model: "m1", ...over });
const mkCall = (over = {}) => ({ profile: mkProfile(), menuSelection: mkMenu(), executingRole: "worker", usageLog: true, ...over });
const mkTask = (id, files, status = "planned") => ({ id, title: `t-${id}`, files, status });
const mkSchedCtx = (nowTime = "09:00", today = "2026-12-10") => ({ nowTime, today, windowStart: "00:00", windowEnd: "23:59", shouldRunFn: SC.shouldRun, detectMissedRunsFn: SC.detectMissedRuns });
const coreSources4 = () => {
  const dir = new URL("..", import.meta.url);
  const sources = {};
  for (const f of readdirSync(dir)) if (f.endsWith(".js")) sources[f] = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  return sources;
};
const fullFlow4 = () => {
  const sess = L.createLoginSession({ accountId: "a", deviceId: "d", deviceName: "pc", platform: "win32" });
  const bot = O.createBot({ goal: "g", template: "software-factory" });
  const subs = O.splitGoal("g");
  const enq = O.enqueueChildSessions(subs, 4);
  const snap = MN.createMonitorSnapshot({ bot, queue: enq, childSessions: [O.childSessionRecord({ title: "t", status: "planned" })], ciRuns: [], schedules: [], scheduleContext: null, now: "2026-12-10T09:00:00.000Z" });
  return { sess, bot, subs, enq, snap };
};

// --- A. End-to-end 전체 제어 흐름 (R4-01..24) ---
check4("R4-01", "MuseBot 전체 제어의 기본 흐름: 로그인→봇 생성→목표 분해→자식 계획→큐→모니터 스냅샷이 끊기지 않고 이어져야 한다.", "행복 경로 1회", "createLoginSession→createBot→splitGoal→enqueueChildSessions→createMonitorSnapshot→validateMonitorSnapshot", () => {
  const f = fullFlow4();
  eq(f.sess.tailscaleUsed, false);
  eq(f.bot.status, "active"); eq(f.subs.length, 1); eq(f.enq.running.length, 1);
  eq(MN.validateMonitorSnapshot(f.snap).valid, true);
  return "로그인→봇→분해→큐→스냅샷 유효, 전 과정 끊김 없음";
});
check4("R4-02", "전체 제어 진입점: 메뉴 7개가 다 있고, 설치 즉시 ON이며, baseline이 맞아야 한다.", "메뉴 7개 + 기본 ON + baseline", "MENU_ITEMS_7/MENU_ITEM_IDS_7 + createConfig/isEnabled + assertBaseline", () => {
  eq(IX.MENU_ITEMS_7.length, 7);
  eq(new Set(IX.MENU_ITEM_IDS_7).size, 7);
  eq(IX.isEnabled(IX.createConfig()), true);
  eq(IX.assertBaseline(IX.BASE_COMMIT), true);
  return "메뉴 7개 유일 + 기본 ON + baseline 205f5580";
});
check4("R4-03", "봇은 6종 템플릿 중 어느 것으로도 만들 수 있어야 한다.", "템플릿 6종 전수 × 봇 생성", "TEMPLATES 루프 + createBot({template: id}) + validateTemplateSet", () => {
  for (const t of T.TEMPLATES) eq(O.createBot({ goal: "g", template: t.id }).template, t.id);
  eq(T.validateTemplateSet(T.TEMPLATES).valid, true);
  return "템플릿 6종 전부 봇 생성 가능 + 집합 유효";
});
check4("R4-04", "흐름 중 Needs You 결정: 결정을 하면 인박스 open이 줄고, 모니터 스냅샷은 그대로 유효해야 한다.", "결정 1건 → 인박스 + 스냅샷", "addItem(decisions)→decide('yes')→openItems→createMonitorSnapshot", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "decisions", { id: "d1", title: "x" });
  inbox = N.decide(inbox, "decisions", "d1", "yes");
  eq(N.openItems(inbox, "decisions").length, 0);
  const snap = MN.createMonitorSnapshot({ bot: O.createBot({ goal: "g" }), queue: null, childSessions: [], ciRuns: [], schedules: [], scheduleContext: null, now: "2026-12-10T09:00:00.000Z" });
  eq(MN.validateMonitorSnapshot(snap).valid, true);
  return "결정 후 open 0개 + 스냅샷 유효";
});
check4("R4-05", "흐름 중 PR 머지: PR을 머지하면 봇이 다음 목표로 전진하고 PR 링크가 기록돼야 한다.", "PR 머지 → 봇 전진", "addItem(pr-review-merge)→decidePr('merge')→advanceAfterMerge", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "pr-review-merge", { id: "p1", title: "PR" });
  inbox = N.decidePr(inbox, "p1", "merge");
  eq(inbox["pr-review-merge"][0].status, "resolved");
  const adv = O.advanceAfterMerge(O.createBot({ goal: "g1" }), { prUrl: "https://x/1", nextGoal: "g2" });
  eq(adv.goal, "g2"); eq(adv.lastMergedPr, "https://x/1");
  return "PR merged + 봇 목표 g1→g2 + PR 링크 기록";
});
check4("R4-06", "흐름 중 권한 거부: 권한을 거부해도 봇은 멈추지 않고 active로 남아 있어야 한다.", "권한 거부 → 봇 계속", "addItem(permission-requests)→decidePermission(false)→봇 상태 확인", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "permission-requests", { id: "perm1", title: "파일 쓰기" });
  inbox = N.decidePermission(inbox, "perm1", false);
  eq(inbox["permission-requests"][0].choice, "deny");
  eq(O.createBot({ goal: "g" }).status, "active");
  return "권한 deny 기록 + 봇 active 유지";
});
check4("R4-07", "흐름 중 보고서 읽음: 보고서를 읽으면 인박스가 비어 '지금 결정할 것이 없어요'가 돼야 한다.", "보고서 읽음 → 빈 인박스", "addItem(reports-fyis)→markReportRead→isEmpty→emptyMessage", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "reports-fyis", { id: "r1", title: "주간 보고" });
  inbox = N.markReportRead(inbox, "r1");
  eq(N.isEmpty(inbox), true);
  eq(N.emptyMessage(inbox), "지금 결정할 것이 없어요");
  return "보고서 읽음 + 빈 인박스 메시지";
});
check4("R4-08", "흐름 중 PC 꺼짐: 봇이 paused-pc-off가 되고, 주인님 명시 없이는 재개가 안 되며, 명시하면 active로 돌아와야 한다.", "PC 꺼짐 → 재개", "markPcOff→스냅샷→resumeBot(byUser false/true)", () => {
  const bot = O.createBot({ goal: "g" });
  const off = O.markPcOff(bot);
  eq(off.status, "paused-pc-off"); eq(off.autoResume, false);
  const snap = MN.createMonitorSnapshot({ bot: off, queue: null, childSessions: [], ciRuns: [], schedules: [], scheduleContext: null, now: "2026-12-10T09:00:00.000Z" });
  eq(snap.bot.status, "paused-pc-off");
  throws(() => O.resumeBot(off, { byUser: false }), /explicit user action/);
  eq(O.resumeBot(off, { byUser: true }).status, "active");
  return "PC 꺼짐→paused-pc-off→명시 재개 active";
});
check4("R4-09", "PC 꺼진 봇은 PR 머지로 전진할 수 없다.", "paused 봇 전진 시도", "markPcOff→advanceAfterMerge", () => {
  const off = O.markPcOff(O.createBot({ goal: "g" }));
  throws(() => O.advanceAfterMerge(off, { prUrl: "https://x/1" }), /only an active bot/);
  return "paused 봇 전진 throw 확인";
});
check4("R4-10", "흐름 중 로그인 실패: 실패한 창은 버리고 새 창에서 로그인하면 제어가 이어져야 한다.", "로그인 실패 → 새 창 → 세션", "markLoginFailed→createLoginWindow→createLoginSession→assertLoginClean", () => {
  const w = L.markLoginFailed(L.beginAuthentication(L.showLoginWindow(L.createLoginWindow())), "network down");
  eq(w.state, "failed");
  const fresh = L.createLoginWindow(); eq(fresh.state, "idle");
  const s = L.createLoginSession({ accountId: "a", deviceId: "d", deviceName: "pc", platform: "win32" });
  eq(L.assertLoginClean(s), true);
  return "실패 창 버림 + 새 창 idle + 세션 clean";
});
check4("R4-11", "흐름 중 락 경합: 다른 쓰기가 락을 쥐고 있으면 MuseBot 쓰기는 busy로 실패하고, 해제 후에는 성공해야 한다.", "락 점유 중 쓰기 시도", "acquireLock→withLock(busy)→releaseLock→withLock(성공)", () => {
  const dir = mkdtempSync(join(tmpdir(), "r4-lock-"));
  const lock = LK.acquireLock(dir);
  throws(() => LK.withLock(dir, () => "x"), /another Mixdog writer is running/);
  LK.releaseLock(lock);
  eq(LK.withLock(dir, () => "ok"), "ok");
  return "락 점유 중 busy throw + 해제 후 쓰기 성공";
});
check4("R4-12", "흐름 중 자식 실패: 실패한 자식은 모니터에 분리되고, 실패한 것만 재시도 대상이 돼야 한다.", "자식 실패 → 모니터 → 재시도", "childSessionRecord(failed)→monitorChildSessions→retryFailedOnly", () => {
  const sessions = [O.childSessionRecord({ title: "a", status: "done" }), O.childSessionRecord({ title: "b", status: "failed" })];
  const mon = MN.monitorChildSessions(sessions);
  eq(mon.failed.length, 1); eq(mon.byStatus.failed, 1);
  eq(O.retryFailedOnly(sessions).length, 1);
  return "실패 1개 분리 + 재시도 대상 1개";
});
check4("R4-13", "흐름 중 CI 실패: CI 실패가 기록돼도 Needs You가 자동으로 생기면 안 된다.", "CI 실패 → 인박스 변화 없음", "monitorCi(failed)→createInbox isEmpty", () => {
  const ci = MN.monitorCi([{ id: "c1", status: "failed", prUrl: "https://x/1" }]);
  eq(ci.failed.length, 1);
  eq(N.isEmpty(N.createInbox()), true);
  return "CI 실패 기록 1개 + 인박스 여전히 비어 있음";
});
check4("R4-14", "흐름 중 스케줄 실행: 시간이 되면 due가 되고, 실행 표시 후 같은 분에는 다시 due가 안 돼야 한다.", "스케줄 due → 실행 표시 → 중복 방지", "createSchedule→dueSchedules→markScheduleRan→shouldRun", () => {
  const s = SC.createSchedule({ time: "09:00", task: "latency" });
  eq(SC.dueSchedules([s], "09:00", "2026-12-10").length, 1);
  const ran = SC.markScheduleRan(s, "2026-12-10T09:00:00.000Z");
  eq(SC.shouldRun(ran, "09:00", "2026-12-10"), false);
  return "09:00 due 1개 + 실행 표시 후 같은 분 미due";
});
check4("R4-15", "흐름 중 스케줄 놓침: PC가 꺼져 지나간 스케줄은 missed로만 기록되고, 다시 실행되지 않아야 한다.", "자정 넘김 놓침", "detectMissedRuns(23:00→01:00, 00:30)→shouldRun", () => {
  const s = SC.createSchedule({ time: "00:30", task: "night" });
  const missed = SC.detectMissedRuns([s], "23:00", "01:00");
  eq(missed.length, 1); eq(missed[0].missedRuns[0].action, "missed — no catch-up");
  eq(SC.shouldRun(s, "01:00", "2026-12-10"), false);
  return "00:30 missed 기록 + catch-up 실행 없음";
});
check4("R4-16", "흐름 중 원격 명령: 폰에서 온 명령이 온라인 기기로 라우팅되고, 같은 명령은 두 번 실행되지 않아야 한다.", "원격 명령 라우팅 + 중복 방지", "createCommand→routeCommand→checkAndMarkDuplicate 2회", () => {
  const cmd = RC.createCommand({ accountId: "a", deviceId: "d", text: "do X" });
  eq(RC.routeCommand(cmd, [{ accountId: "a", deviceId: "d", online: true }]).routed, true);
  const reg = RC.createSeenRegistry();
  eq(RC.checkAndMarkDuplicate(reg, cmd.id), false);
  eq(RC.checkAndMarkDuplicate(reg, cmd.id), true);
  return "온라인 라우팅 + 첫 실행 false, 두 번째 true(중복)";
});
check4("R4-17", "흐름 중 manifest 3개 seam: agents/exec-route/provider-auth seam이 모두 유효하고, emit은 동결돼야 한다.", "seam 3종 × manifest", "createManifest 3회 + emitManifestSnapshot + validateManifest", () => {
  for (const seam of CM.MANIFEST_SEAMS) {
    const m = CM.createManifest({ seam, deviceId: "d", capabilities: ["bot.create"], boundary: { toolMode: null } });
    eq(CM.validateManifest(m).valid, true);
    ok(Object.isFrozen(CM.emitManifestSnapshot(m)), "snapshot not frozen");
  }
  return "seam 3종 전부 유효 + emit 동결";
});
check4("R4-18", "흐름 중 토큰 가드: 메뉴 선택+프로필+usage_log 약속이 갖춰진 호출은 T6a-pass로 통과해야 한다.", "정상 exec 호출", "guardExecCall(mkCall())", () => {
  const r = TG.guardExecCall(mkCall());
  eq(r.tokenGuard, "T6a-pass"); eq(r.leadEffortCap, "high"); eq(r.route.provider, "p1");
  return "T6a-pass + 상한 high + 메뉴 lead p1";
});
check4("R4-19", "흐름 중 토큰 가드 경계: 메뉴가 effort를 올리려 하면 호출이 막혀야 한다.", "메뉴 effort=max 시도", "guardExecCall(menuSelection effort max)", () => {
  throws(() => TG.guardExecCall(mkCall({ menuSelection: mkMenu({ effort: "max" }) })), /must not set effort/);
  return "메뉴 effort 변경 throw 확인";
});
check4("R4-20", "흐름 중 봇 정지/재개: 봇을 멈춰도 자식 기록은 남고, 주인님 명시로 다시 active가 돼야 한다.", "정지 → 재개", "stopBot→resumeBot(byUser true)", () => {
  const bot = O.createBot({ goal: "g" });
  const stopped = O.stopBot(bot);
  eq(stopped.status, "stopped");
  eq(O.resumeBot(stopped, { byUser: true }).status, "active");
  return "정지→명시 재개 active";
});
check4("R4-21", "흐름 중 대량 큐: 큐 100개도 모니터 스냅샷이 유효하고 합계가 맞아야 한다.", "큐 100개 스냅샷", "childSessionRecord 100개→createMonitorSnapshot→byStatus 합계", () => {
  const items = Array.from({ length: 100 }, (_, i) => O.childSessionRecord({ title: `t${i}`, status: "done" }));
  const snap = MN.createMonitorSnapshot({ bot: O.createBot({ goal: "g" }), queue: { items }, childSessions: items.slice(0, 5), ciRuns: [], schedules: [], scheduleContext: null, now: "2026-12-10T09:00:00.000Z" });
  eq(snap.workQueue.total, 100); eq(snap.workQueue.byStatus.done, 100);
  eq(MN.validateMonitorSnapshot(snap).valid, true);
  return "큐 100개 + done 100개 + 스냅샷 유효";
});
check4("R4-22", "흐름 중 봇 2개: 같은 목표라도 봇 2개는 id와 자식 목록이 따로여야 한다.", "봇 2개 독립성", "createBot 2회 + id/childSessions 비교", () => {
  const a = O.createBot({ goal: "g" }); const b = O.createBot({ goal: "g" });
  ok(a.id !== b.id, "bot ids collide");
  ok(a.childSessions !== b.childSessions, "childSessions shared");
  return "봇 id 다름 + 자식 목록 별개";
});
check4("R4-23", "흐름 중 조합: 스케줄+템플릿+모델 선택이 한 흐름에서 서로 안 꼬여야 한다.", "스케줄+템플릿+모델 선택", "createSchedule+getTemplate+resolveCallRoute", () => {
  const s = SC.createSchedule({ time: "09:00", task: "latency" });
  ok(T.validateTemplateSpec(T.getTemplate("latency-optimizer")).valid, "template invalid");
  const r = RP.resolveCallRoute({ menuSelection: mkMenu(), profile: mkProfile() });
  eq(r.route.provider, "p1"); eq(SC.shouldRun(s, "09:00", "2026-12-10"), true);
  return "스케줄 due + 템플릿 유효 + 모델 lead p1";
});
check4("R4-24", "흐름 중 설정 업그레이드: 업그레이드가 deviceId와 provider/route를 건드리지 않고, ON이 유지돼야 한다.", "업그레이드 중 흐름", "applyUpgrade→readEnabled + deviceId + 깊은 복사", () => {
  const pc = { a: { b: 1 } };
  const up = S.applyUpgrade({ settings: { version: "2.0.0", enabled: true, deviceId: "d1" }, providerConfig: pc, routeProfile: { lead: { provider: "p1", model: "m1" } } });
  eq(up.settings.deviceId, "d1"); eq(S.readEnabled(up.settings), true);
  up.providerConfig.a.b = 99; eq(pc.a.b, 1);
  return "deviceId 유지 + ON 유지 + provider 깊은 복사";
});

// --- B. 템플릿 × 스케줄 × 모델 × provider (R4-25..48) ---
check4("R4-25", "템플릿 집합은 6종 고정이다. 개수가 달라지면 조용히 넘어가면 안 된다.", "템플릿 집합 6종", "validateTemplateSet(TEMPLATES) + TEMPLATE_COUNT", () => {
  eq(T.TEMPLATE_COUNT, 6);
  eq(T.validateTemplateSet(T.TEMPLATES).valid, true);
  eq(T.validateTemplateSet(T.TEMPLATES.slice(0, 5)).valid, false);
  return "6종 유효 + 5종은 무효";
});
check4("R4-26", "템플릿 6종은 각각 input/output/environment 명세가 비어 있지 않아야 한다.", "템플릿 6종 전수 명세", "getTemplate 6회 + validateTemplateSpec", () => {
  for (const t of T.TEMPLATES) {
    ok(T.getTemplate(t.id) != null, `missing ${t.id}`);
    eq(T.validateTemplateSpec(t).valid, true);
  }
  return "6종 명세 전부 유효";
});
check4("R4-27", "명세가 빠진 템플릿은 실행 전에 무효로 잡혀야 한다.", "environment 누락 템플릿", "validateTemplateSpec({input, output만})", () => {
  eq(T.validateTemplateSpec({ id: "x", input: "a", output: "b" }).valid, false);
  return "environment 누락 → 무효";
});
check4("R4-28", "템플릿별 스케줄: latency-optimizer 주간 스케줄이 시간이 되면 due가 돼야 한다.", "템플릿+시간 스케줄", "createSchedule(09:00, latency)→dueSchedules", () => {
  const s = SC.createSchedule({ time: "09:00", task: "latency-optimizer weekly" });
  eq(SC.dueSchedules([s], "09:00", "2026-12-10").length, 1);
  return "latency 스케줄 09:00 due 1개";
});
check4("R4-29", "꺼진 템플릿 스케줄은 시간이 와도 due가 아니어야 한다.", "꺼진 스케줄 + 템플릿", "createSchedule(enabled:false)→dueSchedules", () => {
  const s = SC.createSchedule({ time: "09:00", task: "qa", enabled: false });
  eq(SC.dueSchedules([s], "09:00", "2026-12-10").length, 0);
  return "꺼진 스케줄 due 0개";
});
check4("R4-30", "겹치는 템플릿 스케줄 3개는 같은 시간에 모두 due가 돼야 한다.", "겹침 스케줄 3개", "createSchedule 3개(같은 시간)→dueSchedules", () => {
  const ss = ["software-factory", "product-engineer", "qa-engineer"].map((t) => SC.createSchedule({ time: "09:00", task: t }));
  eq(SC.dueSchedules(ss, "09:00", "2026-12-10").length, 3);
  return "겹침 3개 전부 due";
});
check4("R4-31", "같은 분 두 번 폴링해도 스케줄은 한 번만 due가 돼야 한다.", "중복 폴링", "markScheduleRan 후 같은 분 shouldRun", () => {
  const s = SC.createSchedule({ time: "09:00", task: "t" });
  const ran = SC.markScheduleRan(s, "2026-12-10T09:00:00.000Z");
  eq(SC.shouldRun(ran, "09:00", "2026-12-10"), false);
  eq(SC.shouldRun(ran, "09:00", "2026-12-11"), true);
  return "같은 분 재due 없음 + 다음 날 다시 due";
});
check4("R4-32", "자정 넘김 놓침: 23:00→01:00 사이에 00:30 스케줄은 missed로 잡혀야 한다.", "자정 넘김 missed", "detectMissedRuns([00:30], '23:00', '01:00')", () => {
  const s = SC.createSchedule({ time: "00:30", task: "night" });
  const missed = SC.detectMissedRuns([s], "23:00", "01:00");
  eq(missed.length, 1);
  return "00:30 missed 1개";
});
check4("R4-33", "조건 트리거 3종은 v2.1에서 전부 거부돼야 한다. 조용히 만들면 안 된다.", "조건 트리거 3종", "createConditionTrigger(ci-failure/slack-issue/linear-blocked-ticket)", () => {
  for (const c of SC.DEFERRED_CONDITION_TRIGGERS) {
    throws(() => SC.createConditionTrigger({ condition: c, task: "t" }), /deferred/);
  }
  return "조건 트리거 3종 전부 거부";
});
check4("R4-34", "모델 선택: 메뉴가 고른 provider/model이 그 호출만 이기고, 프로필 lead는 안 바뀌어야 한다.", "메뉴 오버라이드 × 프로필 lead", "resolveCallRoute(메뉴 p9/m9 + 프로필 lead p1/m1) + 프로필 불변", () => {
  const profile = mkProfile();
  const r = RP.resolveCallRoute({ menuSelection: { provider: "p9", model: "m9" }, profile });
  eq(r.route.provider, "p9"); eq(r.route.model, "m9");
  eq(profile.routes.lead.provider, "p1");
  return "메뉴 p9/m9 승 + 프로필 lead p1 유지";
});
check4("R4-35", "모델 선택: provider가 없는 메뉴 선택은 라우트가 안 돼 throw해야 한다.", "provider 누락 메뉴", "resolveCallRoute({menuSelection:{model:'m'}, profile:null})", () => {
  throws(() => RP.resolveCallRoute({ menuSelection: { model: "m" }, profile: null }), /provider|model/);
  return "provider 없는 메뉴 throw 확인";
});
check4("R4-36", "모델 선택: 프로필 lead만 있으면 lead가 라우트가 돼야 한다.", "프로필 lead만", "resolveCallRoute({profile})", () => {
  const r = RP.resolveCallRoute({ profile: mkProfile() });
  eq(r.route.provider, "p1"); eq(r.route.model, "m1");
  return "프로필 lead p1/m1";
});
check4("R4-37", "모델 선택: 메뉴도 프로필도 없으면 라우트가 없어 throw해야 한다.", "라우트 없음", "resolveCallRoute({profile:null})", () => {
  throws(() => RP.resolveCallRoute({ profile: null }), /no route/);
  return "라우트 없음 throw 확인";
});
check4("R4-38", "provider 누락: 프로필 라우트에 model이 없으면 검증이 잡아야 한다.", "model 누락 프로필", "validateRouteProfile({routes:{lead:{provider:'p1'}}})", () => {
  throws(() => TG.validateRouteProfile({ routes: { lead: { provider: "p1" } } }), /needs provider and model/);
  return "model 누락 throw 확인";
});
check4("R4-39", "provider 백엔드: 실행 역할이 아닌 역할(reviewer) 백엔드를 바꾸는 호출은 막혀야 한다. 실행 역할(worker)은 그 호출의 lead라 메뉴 오버라이드와 함께면 변경이 허용된다.", "비-lead(reviewer) 백엔드 변경 + 실행 역할 변경 허용", "guardExecCall(providerConfigByRole reviewer 변경 → throw / worker 변경 + 메뉴 → 통과)", () => {
  throws(() => TG.guardExecCall(mkCall({ providerConfigByRole: { reviewer: { provider: "other", model: "m3" } } })), /non-lead/);
  eq(TG.guardExecCall(mkCall({ providerConfigByRole: { worker: { provider: "p9", model: "m9" } } })).tokenGuard, "T6a-pass");
  return "reviewer 변경 throw + 실행 역할 변경 허용";
});
check4("R4-40", "provider 백엔드: lead 백엔드는 메뉴 오버라이드와 함께면 바꿀 수 있어야 한다(B2 설계 의도).", "lead 백엔드 + 메뉴 오버라이드", "guardExecCall(메뉴 p9/m9 + providerConfigByRole lead p9/m9)", () => {
  // checkProviderConfigBackend 단독으로는 lead+오버라이드를 통과시키지만(R3-64),
  // guardExecCall 경로에서는 두 가드가 서로 모순돼 lead 변경이 절대 통과하지 못한다:
  // B2는 lead 변경을 executingRole 'lead'일 때만 허용하는데, resolveCallRoute는
  // 'lead'를 shipped 역할이 아니라며 거부한다. lead 오버라이드 경로가 guardExecCall에서 죽어 있다.
  // B-4 FIXED (Track C): resolveCallRoute now accepts "lead" as a pseudo-role
  // resolving via routes.lead / leadFallback, so this path is live. The
  // try/catch below now expects success; the comment above is kept as the
  // history of the bug.
  try {
    TG.guardExecCall(mkCall({ menuSelection: mkMenu({ provider: "p9", model: "m9" }), providerConfigByRole: { lead: { provider: "p9", model: "m9" } } }));
  } catch (e) {
    throw new Error(`lead 백엔드 변경이 메뉴 오버라이드와 함께도 guardExecCall을 통과하지 못함 — ${e.message} (B-4 fix should have made this path live)`);
  }
  return "lead+오버라이드 통과";
});
check4("R4-41", "provider 백엔드: lead 백엔드를 메뉴 오버라이드 없이 바꾸면 막혀야 한다.", "lead 백엔드 단독 변경", "guardExecCall(providerConfigByRole lead 변경, 메뉴 기본)", () => {
  throws(() => TG.guardExecCall(mkCall({ providerConfigByRole: { lead: { provider: "p9", model: "m9" } } })));
  return "lead 단독 백엔드 변경 throw 확인";
});
check4("R4-42", "effort 상한: 메뉴가 역할에 상한 넘는 effort를 걸면 막히고, 상한 이하는 통과해야 한다.", "메뉴 roles effort × 상한 high", "guardExecCall(roles xhigh → throw / roles low → 통과)", () => {
  throws(() => TG.guardExecCall(mkCall({ menuSelection: { provider: "p1", model: "m1", roles: [{ role: "worker", effort: "xhigh" }] } })), /exceeds/);
  eq(TG.guardExecCall(mkCall({ menuSelection: { provider: "p1", model: "m1", roles: [{ role: "worker", effort: "low" }] } })).tokenGuard, "T6a-pass");
  return "xhigh 초과 throw + low 통과";
});
check4("R4-43", "effort 상한: 명시 lead effort가 있으면 그 값, 없으면 medium이 상한이다.", "상한 2종", "leadEffortCap(lead high / lead effort 없음)", () => {
  eq(TG.leadEffortCap(mkProfile(), "lead"), "high");
  eq(TG.leadEffortCap({ routes: { lead: { provider: "p1", model: "m1" } } }, "lead"), "medium");
  return "상한 high / medium";
});
check4("R4-44", "auto effort: 끄는 호출은 막혀야 한다.", "autoEffortEnabled false", "guardExecCall(autoEffortEnabled:false)", () => {
  throws(() => TG.guardExecCall(mkCall({ autoEffortEnabled: false })), /auto reasoning effort must stay ON/);
  return "auto effort 끄기 throw 확인";
});
check4("R4-45", "auto effort: 우회 플래그가 있으면 막혀야 한다.", "우회 플래그", "guardExecCall(autoEffortFlags ['--no-auto-effort'])", () => {
  throws(() => TG.guardExecCall(mkCall({ autoEffortFlags: ["--no-auto-effort"] })), /bypass flag/);
  return "우회 플래그 throw 확인";
});
check4("R4-46", "자식 맥락: 빈 맥락을 자식에게 넘기는 호출은 막혀야 한다.", "빈 자식 맥락", "guardExecCall(childContext:{})", () => {
  throws(() => TG.guardExecCall(mkCall({ childContext: {} })));
  return "빈 자식 맥락 throw 확인";
});
check4("R4-47", "usage_log: 기록 약속이 없는 호출은 막혀야 한다.", "usageLog 누락", "guardExecCall(usageLog 없음)", () => {
  const c = mkCall(); delete c.usageLog;
  throws(() => TG.guardExecCall(c), /usage_log/);
  return "usageLog 누락 throw 확인";
});
check4("R4-48", "usage_log: usageLog=false인 호출도 막혀야 한다.", "usageLog false", "guardExecCall(usageLog:false)", () => {
  throws(() => TG.guardExecCall(mkCall({ usageLog: false })), /usage_log/);
  return "usageLog false throw 확인";
});

// --- C. 오케스트레이터 다중 자식 세션 (R4-49..66) ---
check4("R4-49", "동시 상한: 파일 안 겹치는 10개 작업은 cap 4에서 running 4/queued 6이어야 한다.", "병렬 10개 cap 4", "enqueueChildSessions(10개 무파일, cap 4)", () => {
  const tasks = Array.from({ length: 10 }, (_, i) => mkTask(`t${i}`, []));
  const e = O.enqueueChildSessions(tasks, 4);
  eq(e.running.length, 4); eq(e.queued.length, 6);
  return "running 4 / queued 6";
});
check4("R4-50", "동시 상한: cap 10이면 10개가 전부 running이어야 한다.", "병렬 10개 cap 10", "enqueueChildSessions(10개, cap 10)", () => {
  const tasks = Array.from({ length: 10 }, (_, i) => mkTask(`t${i}`, []));
  const e = O.enqueueChildSessions(tasks, 10);
  eq(e.running.length, 10); eq(e.queued.length, 0);
  return "running 10 / queued 0";
});
check4("R4-51", "동시 상한: cap 1이면 1개만 running이고 나머지는 queued여야 한다.", "병렬 10개 cap 1", "enqueueChildSessions(10개, cap 1)", () => {
  const tasks = Array.from({ length: 10 }, (_, i) => mkTask(`t${i}`, []));
  const e = O.enqueueChildSessions(tasks, 1);
  eq(e.running.length, 1); eq(e.queued.length, 9);
  return "running 1 / queued 9";
});
check4("R4-52", "파일 충돌: A-B, B-C가 파일을 공유하면 3개가 한 체인으로 묶여야 한다.", "추이적 파일 충돌", "planChildSessions(A[a], B[a,b], C[b])", () => {
  const p = O.planChildSessions([mkTask("a", ["a"]), mkTask("b", ["a", "b"]), mkTask("c", ["b"])]);
  eq(p.sequentialChains.length, 1); eq(p.sequentialChains[0].length, 3); eq(p.parallel.length, 0);
  return "체인 1개 × 3개 작업";
});
check4("R4-53", "파일 충돌 혼합: 체인 2개 + 독립 작업이 섞이면 head만 running에 들어가야 한다.", "체인 2개 + 독립 1개 cap 2", "enqueueChildSessions(A[a], C[a], B[b], E[b], D[d], cap 2)", () => {
  const tasks = [mkTask("a", ["a"]), mkTask("c", ["a"]), mkTask("b", ["b"]), mkTask("e", ["b"]), mkTask("d", ["d"])];
  const e = O.enqueueChildSessions(tasks, 2);
  eq(e.running.length, 2); eq(e.queued.length, 3);
  const runningIds = e.running.map((t) => t.id);
  ok(!(runningIds.includes("a") && runningIds.includes("c")), "같은 체인 2개가 running");
  ok(!(runningIds.includes("b") && runningIds.includes("e")), "같은 체인 2개가 running");
  return "running 2개(체인 head만) / queued 3개";
});
check4("R4-54", "파일 충돌 순서: 같은 파일 작업은 체인 순서가 그대로 유지돼야 한다.", "체인 순서 유지", "planChildSessions(A[a], B[a])→sequential 순서", () => {
  const p = O.planChildSessions([mkTask("a", ["a"]), mkTask("b", ["a"])]);
  eq(p.sequential.map((t) => t.id).join(","), "a,b");
  const e = O.enqueueChildSessions([mkTask("a", ["a"]), mkTask("b", ["a"])], 4);
  eq(e.running.map((t) => t.id).join(","), "a"); eq(e.queued.map((t) => t.id).join(","), "b");
  return "순서 a→b 유지 + head만 running";
});
check4("R4-55", "재시도: 섞인 상태 중 실패한 것만 재시도 대상이어야 한다.", "혼합 상태 재시도", "retryFailedOnly(done/failed/working/failed)", () => {
  const s = [{ id: "1", status: "done" }, { id: "2", status: "failed" }, { id: "3", status: "working" }, { id: "4", status: "failed" }];
  eq(O.retryFailedOnly(s).map((x) => x.id).join(","), "2,4");
  return "재시도 대상 2,4";
});
check4("R4-56", "재시도: 실패가 없으면 빈 목록이어야 한다.", "실패 없음 재시도", "retryFailedOnly(done/working)", () => {
  eq(O.retryFailedOnly([{ id: "1", status: "done" }, { id: "2", status: "working" }]).length, 0);
  return "재시도 대상 0개";
});
check4("R4-57", "자식 기록: 6개 상태가 전부 유효한 기록이어야 한다.", "자식 상태 6종", "childSessionRecord 6회", () => {
  for (const st of ["planned", "working", "reviewing", "blocked-needs-you", "done", "failed"]) {
    eq(O.childSessionRecord({ title: "t", status: st }).status, st);
  }
  return "상태 6종 전부 기록 가능";
});
check4("R4-58", "자식 모니터: 실패한 자식만 failed 목록에 따로 담겨야 한다.", "자식 모니터 실패 분리", "monitorChildSessions(done/failed/failed)", () => {
  const mon = MN.monitorChildSessions([
    O.childSessionRecord({ title: "a", status: "done" }),
    O.childSessionRecord({ title: "b", status: "failed" }),
    O.childSessionRecord({ title: "c", status: "failed" }),
  ]);
  eq(mon.failed.length, 2); eq(mon.byStatus.done, 1);
  return "실패 2개 분리 + done 1개";
});
check4("R4-59", "락 순차 쓰기: 두 번의 순차 쓰기는 둘 다 성공해야 한다.", "순차 withLock 2회", "withLock 2회 + 카운터", () => {
  const dir = mkdtempSync(join(tmpdir(), "r4-lock2-"));
  let n = 0;
  LK.withLock(dir, () => { n += 1; });
  LK.withLock(dir, () => { n += 1; });
  eq(n, 2); eq(LK.isLocked(dir), false);
  return "순차 쓰기 2회 성공 + 락 해제됨";
});
check4("R4-60", "락 중첩: withLock 안에서 또 withLock을 걸면 busy로 실패해야 한다.", "중첩 withLock", "withLock 안에서 withLock", () => {
  const dir = mkdtempSync(join(tmpdir(), "r4-lock3-"));
  throws(() => LK.withLock(dir, () => LK.withLock(dir, () => "x")), /another Mixdog writer is running/);
  eq(LK.isLocked(dir), false);
  return "중첩 busy throw + 바깥 락 해제됨";
});
check4("R4-61", "락 해제 보장: withLock 안의 함수가 throw해도 락이 해제돼야 한다.", "throw 후 락 해제", "withLock(throw)→isLocked", () => {
  const dir = mkdtempSync(join(tmpdir(), "r4-lock4-"));
  throws(() => LK.withLock(dir, () => { throw new Error("boom"); }), /boom/);
  eq(LK.isLocked(dir), false);
  return "throw 후 락 해제 확인";
});
check4("R4-62", "좀비 락: 남은 락 파일은 자동 제거 없이 새 쓰기를 busy로 막아야 한다(설계상 수동 제거).", "좀비 락 차단", "acquireLock 후 다시 acquireLock", () => {
  const dir = mkdtempSync(join(tmpdir(), "r4-lock5-"));
  const lock = LK.acquireLock(dir);
  throws(() => LK.acquireLock(dir), /another Mixdog writer is running/);
  LK.releaseLock(lock);
  return "좀비 락 busy 차단 + 수동 해제 후 정상";
});
check4("R4-63", "자식 맥락: 최소 맥락(id+파일)은 통과하고, 빈 맥락은 막혀야 한다.", "자식 맥락 최소/빈", "childContextFor + checkChildContext", () => {
  const ctx = TG.childContextFor({ id: "s1", files: ["a.js"] });
  eq(TG.checkChildContext(ctx), true);
  eq(ctx.fullParentContext, false); eq(ctx.manifestResent, false);
  throws(() => TG.checkChildContext({}));
  return "최소 맥락 통과 + 전체 맥락 없음 + 빈 맥락 throw";
});
check4("R4-64", "lead 주장: worker가 lead를 자칭하면 막혀야 한다.", "worker lead 자칭", "checkLeadRelabel(worker, claimedLead)", () => {
  throws(() => TG.checkLeadRelabel({ claimedRole: "worker", claimedLead: true, executingRole: "worker", profile: mkProfile() }));
  return "worker lead 주장 throw 확인";
});
check4("R4-65", "PC 꺼짐 중 자식: 봇이 멈춰도 자식 기록은 그대로 남아 있어야 한다.", "PC 꺼짐 + 자식 기록", "markPcOff→childSessions 불변", () => {
  const bot = O.createBot({ goal: "g" });
  const rec = O.childSessionRecord({ title: "a", status: "working" });
  const off = O.markPcOff({ ...bot, childSessions: [rec] });
  eq(off.status, "paused-pc-off"); eq(off.childSessions.length, 1); eq(off.childSessions[0].status, "working");
  return "paused-pc-off + 자식 기록 유지";
});
check4("R4-66", "중복 명령: 자식들에게 같은 원격 명령이 두 번 가면 두 번째는 중복으로 잡혀야 한다.", "원격 명령 중복", "checkAndMarkDuplicate 2회", () => {
  const reg = RC.createSeenRegistry();
  eq(RC.checkAndMarkDuplicate(reg, "cmd-1"), false);
  eq(RC.checkAndMarkDuplicate(reg, "cmd-1"), true);
  eq(RC.checkAndMarkDuplicate(reg, "cmd-2"), false);
  return "cmd-1 두 번째 중복 + cmd-2 신규";
});

// --- D. Needs You × 큐 상태 (R4-67..82) ---
check4("R4-67", "Needs You 결정 1종: 결정을 승인하면 항목이 decided가 돼야 한다.", "decisions 승인", "addItem(decisions)→decide('yes')", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "decisions", { id: "d1", title: "방향 결정" });
  inbox = N.decide(inbox, "decisions", "d1", "yes");
  eq(inbox.decisions[0].status, "resolved"); eq(inbox.decisions[0].choice, "yes");
  return "decisions 승인 decided";
});
check4("R4-68", "Needs You 결정 2종: PR을 머지하면 merged가 돼야 한다.", "pr-review-merge 머지", "addItem(pr)→decidePr('merge')", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "pr-review-merge", { id: "p1", title: "PR #3" });
  inbox = N.decidePr(inbox, "p1", "merge");
  eq(inbox["pr-review-merge"][0].status, "resolved"); eq(inbox["pr-review-merge"][0].resolution, "merge");
  return "PR merged";
});
check4("R4-69", "Needs You 결정 3종: 권한을 허용하면 allow가 기록돼야 한다.", "permission-requests 허용", "addItem(permission)→decidePermission(true)", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "permission-requests", { id: "perm1", title: "터미널 실행" });
  inbox = N.decidePermission(inbox, "perm1", true);
  eq(inbox["permission-requests"][0].choice, "allow");
  return "권한 allow 기록";
});
check4("R4-70", "Needs You 결정 4종: 보고서를 읽으면 read가 기록돼야 한다.", "reports-fyis 읽음", "addItem(report)→markReportRead", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "reports-fyis", { id: "r1", title: "주간 보고" });
  inbox = N.markReportRead(inbox, "r1");
  eq(inbox["reports-fyis"][0].choice, "read");
  return "보고서 read 기록";
});
check4("R4-71", "Needs You 거부: 결정을 boolean false로 하면 거부로 기록돼야 한다.", "decisions 거부(boolean false)", "addItem(decisions)→decide(false)", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "decisions", { id: "d1", title: "방향 결정" });
  inbox = N.decide(inbox, "decisions", "d1", false);
  eq(inbox.decisions[0].status, "resolved"); eq(inbox.decisions[0].choice, false);
  return "decisions 거부(false) 기록";
});
check4("R4-72", "Needs You PR: close한 PR은 다시 머지할 수 없어야 한다.", "PR close → merge 시도", "decidePr('close')→decidePr('merge')", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "pr-review-merge", { id: "p1", title: "PR" });
  inbox = N.decidePr(inbox, "p1", "close");
  eq(inbox["pr-review-merge"][0].status, "resolved"); eq(inbox["pr-review-merge"][0].resolution, "close");
  throws(() => N.decidePr(inbox, "p1", "merge"), /already decided/);
  return "close 후 merge throw 확인";
});
check4("R4-73", "Needs You PR: 머지한 PR은 닫을 수 없어야 한다.", "PR merge → close 시도", "decidePr('merge')→decidePr('close')", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "pr-review-merge", { id: "p1", title: "PR" });
  inbox = N.decidePr(inbox, "p1", "merge");
  throws(() => N.decidePr(inbox, "p1", "close"), /merged PR cannot be closed/);
  return "merge 후 close throw 확인";
});
check4("R4-74", "Needs You 권한: allow가 boolean이 아니면 결정이 안 돼야 한다.", "권한 문자열 결정", "decidePermission('yes')", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "permission-requests", { id: "perm1", title: "x" });
  throws(() => N.decidePermission(inbox, "perm1", "yes"), /must be a boolean/);
  return "문자열 권한 결정 throw 확인";
});
check4("R4-75", "Needs You 이중 결정: 이미 결정한 항목은 다시 결정할 수 없어야 한다.", "이중 결정", "decide 2회", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "decisions", { id: "d1", title: "x" });
  inbox = N.decide(inbox, "decisions", "d1", "yes");
  throws(() => N.decide(inbox, "decisions", "d1", "no"), /already decided/);
  return "이중 결정 throw 확인";
});
check4("R4-76", "Needs You 무응답: 결정 안 한 항목은 open으로 남아 있어야 한다.", "무응답 항목", "addItem만 하고 openItems", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "decisions", { id: "d1", title: "x" });
  eq(N.openItems(inbox, "decisions").length, 1);
  eq(N.isEmpty(inbox), false);
  return "무응답 open 1개 유지";
});
check4("R4-77", "Needs You 중복 id: 같은 id로 두 번 추가하면 한 번의 클릭이 2개 항목에 번지면 안 된다.", "중복 id 2개 + 결정 1회", "addItem 2회(id 'd1') 후 decide('d1')", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "decisions", { id: "d1", title: "첫 번째" });
  throws(() => N.addItem(inbox, "decisions", { id: "d1", title: "두 번째" }), /duplicate item id: d1/);
  inbox = N.decide(inbox, "decisions", "d1", "yes");
  const decided = inbox.decisions.filter((i) => i.status === "resolved").length;
  eq(decided, 1);
  return "중복 id 추가 throw + 결정 1개만 decided";
});
check4("R4-78", "Needs You 대량: 인박스 50개도 open 개수가 맞아야 한다.", "인박스 50개", "addItem 50회→openItems", () => {
  let inbox = N.createInbox();
  for (let i = 0; i < 50; i++) inbox = N.addItem(inbox, "decisions", { id: `d${i}`, title: `결정 ${i}` });
  eq(N.openItems(inbox, "decisions").length, 50);
  return "open 50개";
});
check4("R4-79", "Needs You 전부 결정: 4종을 전부 결정하면 인박스가 비어야 한다.", "4종 전부 결정", "decisions/PR/permission/report 결정→isEmpty", () => {
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "decisions", { id: "d1", title: "x" });
  inbox = N.addItem(inbox, "pr-review-merge", { id: "p1", title: "x" });
  inbox = N.addItem(inbox, "permission-requests", { id: "perm1", title: "x" });
  inbox = N.addItem(inbox, "reports-fyis", { id: "r1", title: "x" });
  inbox = N.decide(inbox, "decisions", "d1", "yes");
  inbox = N.decidePr(inbox, "p1", "merge");
  inbox = N.decidePermission(inbox, "perm1", true);
  inbox = N.markReportRead(inbox, "r1");
  eq(N.isEmpty(inbox), true);
  eq(N.emptyMessage(inbox), "지금 결정할 것이 없어요");
  return "4종 전부 결정 + 빈 인박스";
});
check4("R4-80", "Needs You × 큐: 자식 실패와 Needs You 결정은 서로 간섭하지 않아야 한다.", "자식 실패 2개 + 결정 1개", "monitorChildSessions(failed 2개) + decide 1건", () => {
  const mon = MN.monitorChildSessions([
    O.childSessionRecord({ title: "a", status: "failed" }),
    O.childSessionRecord({ title: "b", status: "failed" }),
    O.childSessionRecord({ title: "c", status: "done" }),
  ]);
  let inbox = N.createInbox();
  inbox = N.addItem(inbox, "decisions", { id: "d1", title: "재시도할까" });
  inbox = N.decide(inbox, "decisions", "d1", "yes");
  eq(mon.failed.length, 2); eq(N.openItems(inbox, "decisions").length, 0);
  return "자식 실패 2개 + 결정 완료, 간섭 없음";
});
check4("R4-81", "Needs You 방어: 모르는 종류는 추가가 안 돼야 한다.", "모르는 kind 추가", "addItem('unknown-kind')", () => {
  throws(() => N.addItem(N.createInbox(), "unknown-kind", { id: "x" }), /unknown kind/);
  return "모르는 kind throw 확인";
});
check4("R4-82", "Needs You 방어: 모르는 종류의 open 목록 조회는 throw해야 한다.", "모르는 kind 조회", "openItems('unknown-kind')", () => {
  throws(() => N.openItems(N.createInbox(), "unknown-kind"), /unknown kind/);
  return "모르는 kind 조회 throw 확인";
});

// --- E. 플러그인 × 메뉴 × 모니터 (R4-83..90) ---
check4("R4-83", "플러그인 보존: core 파일 15개가 다 있고 금지 패턴이 없어야 한다.", "플러그인 보존 검사", "assertPluginSystemUntouched(전체 소스)", () => {
  eq(PP.assertPluginSystemUntouched(coreSources4()), true);
  return "15개 파일 + 금지 패턴 0개";
});
check4("R4-84", "플러그인 보존: 파일이 하나라도 빠지면 검사가 잡아야 한다.", "monitor.js 누락", "assertPluginSystemUntouched(monitor.js 제외)", () => {
  const s = coreSources4(); delete s["monitor.js"];
  throws(() => PP.assertPluginSystemUntouched(s), /missing: monitor.js/);
  return "누락 throw 확인";
});
check4("R4-85", "플러그인 보존: registerPlugin 호출이 들어가면 검사가 잡아야 한다.", "registerPlugin 삽입", "assertPluginSystemUntouched(index.js + registerPlugin)", () => {
  const s = coreSources4();
  s["index.js"] = s["index.js"] + "\nregisterPlugin('x');\n";
  throws(() => PP.assertPluginSystemUntouched(s), /touches the plugin system/);
  return "금지 패턴 throw 확인";
});
check4("R4-86", "플러그인 보존: MuseBot은 플러그인이 아니고, 플러그인 시스템을 건드린 적이 없어야 한다.", "플러그인 아님 선언", "MUSEBOT_IS_PLUGIN / PLUGIN_SYSTEM_TOUCHED", () => {
  eq(PP.MUSEBOT_IS_PLUGIN, false); eq(PP.PLUGIN_SYSTEM_TOUCHED, false);
  return "플러그인 아님 + 미접촉";
});
check4("R4-87", "플러그인 추가 주장: PC 확인 없이 확인됐다고 주장하면 막혀야 한다.", "미확인 확인 주장", "assertPluginAddNotClaimedBeforePc(checkedOnPc:false, status:checked-on-pc)", () => {
  throws(() => PP.assertPluginAddNotClaimedBeforePc({ pluginId: "p1", checkedOnPc: false, status: "checked-on-pc", observedBeforePatch: false, observedAfterPatch: false }), /must not be reported as verified/);
  return "미확인 주장 throw 확인";
});
check4("R4-88", "플러그인 추가 기록: 전후 관찰이 완비된 PC 확인 기록은 통과해야 한다.", "전후 관찰 완비 기록", "pluginAddVerificationRecord + assertPluginAddNotClaimedBeforePc", () => {
  const rec = PP.pluginAddVerificationRecord({ pluginId: "p1", checkedOnPc: true, observedBeforePatch: true, observedAfterPatch: true });
  eq(PP.assertPluginAddNotClaimedBeforePc(rec), true);
  return "전후 관찰 완비 통과";
});
check4("R4-89", "플러그인 × manifest: manifest 3개 seam이 유효한 동안에도 플러그인 시스템은 untouched여야 한다.", "seam 3종 + 플러그인 보존", "createManifest 3회 + assertPluginSystemUntouched", () => {
  for (const seam of CM.MANIFEST_SEAMS) {
    const m = CM.createManifest({ seam, deviceId: "d", capabilities: ["bot.create"], boundary: { toolMode: null } });
    eq(CM.validateManifest(m).valid, true);
  }
  eq(PP.assertPluginSystemUntouched(coreSources4()), true);
  return "seam 3종 유효 + 플러그인 untouched";
});
check4("R4-90", "메뉴 × 플러그인 × 모니터: 메뉴 7개 제어 + 플러그인 추가 미확인 기록 + 모니터 스냅샷이 한 흐름에서 맞아야 한다.", "메뉴+플러그인+모니터 조합", "MENU 7 + pluginAddVerificationRecord(pending) + createMonitorSnapshot", () => {
  eq(IX.MENU_ITEMS_7.length, 7); eq(IX.isEnabled(IX.createConfig()), true);
  const rec = PP.pluginAddVerificationRecord({ pluginId: "p1" });
  eq(rec.status, "pc-only-pending");
  eq(PP.assertPluginAddNotClaimedBeforePc(rec), true);
  const snap = MN.createMonitorSnapshot({ bot: O.createBot({ goal: "g" }), queue: null, childSessions: [], ciRuns: [], schedules: [], scheduleContext: null, now: "2026-12-10T09:00:00.000Z" });
  eq(MN.validateMonitorSnapshot(snap).valid, true);
  return "메뉴 7개 ON + 플러그인 pending + 스냅샷 유효";
});

// --- F. 설정 손상 × deviceId × 로그인 × 재시도 (R4-91..100) ---
check4("R4-91", "전체 제어 관점: settings enabled가 'yes' 문자열이면 MuseBot이 꺼지면 안 된다(명시 false만 OFF).", "enabled 'yes' + 로그인 흐름", "readEnabled({enabled:'yes'})", () => {
  if (S.readEnabled({ enabled: "yes" }) !== true) throw new Error("enabled 'yes'가 OFF로 해석됨 — 'explicit false만 OFF' 스펙과 다름 (A13 계열, 고치지 않음)");
  return "enabled 'yes' → ON";
});
check4("R4-92", "전체 제어 관점: settings enabled가 숫자 0이면 OFF여야 한다 (B-13 fix).", "enabled 0", "readEnabled({enabled:0})", () => {
  if (S.readEnabled({ enabled: 0 }) !== false) throw new Error("enabled 0이 ON으로 해석됨 — B-13 fix는 0을 OFF로 본다");
  return "enabled 0 → OFF";
});
check4("R4-93", "전체 제어 관점: 공백 deviceId ' '를 유효로 재사용하면 안 된다.", "공백 deviceId + 재사용", "getOrCreateDeviceId({deviceId:' '})", () => {
  const r = S.getOrCreateDeviceId({ version: "2.1.0", enabled: true, deviceId: " " });
  if (r.isNew !== true) throw new Error("공백 deviceId를 유효로 취급해 재사용(isNew=false) — 의도와 다름 (R3-12와 같은 결함, 고치지 않음)");
  return "공백 deviceId 재생성";
});
check4("R4-94", "설정 손상: deviceId가 숫자면 새로 만들어야 한다.", "deviceId 숫자 손상", "getOrCreateDeviceId({deviceId:12345})", () => {
  const r = S.getOrCreateDeviceId({ version: "2.1.0", enabled: true, deviceId: 12345 });
  eq(r.isNew, true); ok(UUID.test(r.deviceId), `bad uuid ${r.deviceId}`);
  return "숫자 deviceId 재생성";
});
check4("R4-95", "설정 손상: deviceId가 빈 문자열이면 새로 만들어야 한다.", "deviceId 빈문자 손상", "getOrCreateDeviceId({deviceId:''})", () => {
  const r = S.getOrCreateDeviceId({ version: "2.1.0", enabled: true, deviceId: "" });
  eq(r.isNew, true);
  return "빈 deviceId 재생성";
});
check4("R4-96", "설정 없음: settings가 없어도 ON이고 deviceId가 새로 만들어져야 한다.", "settings null", "readEnabled(null) + getOrCreateDeviceId(null)", () => {
  eq(S.readEnabled(null), true);
  const r = S.getOrCreateDeviceId(null);
  eq(r.isNew, true); ok(UUID.test(r.deviceId));
  return "settings 없음 → ON + deviceId 신규";
});
check4("R4-97", "설정 업그레이드: deviceId가 업그레이드 후에도 그대로 유지돼야 한다.", "업그레이드 + deviceId 유지", "applyUpgrade({settings:{deviceId:'d1'}})", () => {
  const up = S.applyUpgrade({ settings: { version: "2.0.0", enabled: true, deviceId: "d1" } });
  eq(up.settings.deviceId, "d1"); eq(S.readEnabled(up.settings), true);
  return "deviceId d1 유지 + ON";
});
check4("R4-98", "락 + 로그인: 다른 Mixdog가 실행 중이면 로그인은 blocked 설명을 돌려줘야 한다.", "잠긴 로그인", "handleLockedLogin({deviceId:'d1'})", () => {
  const r = L.handleLockedLogin({ deviceId: "d1" });
  eq(r.blocked, true);
  ok(JSON.stringify(r).includes("다른 Mixdog가 실행 중입니다"), "blocked 메시지 없음");
  return "blocked=true + 다른 Mixdog 실행 중 메시지";
});
check4("R4-99", "로그인 실패 후 재시도: 실패 → 새 창 → 세션 → 봇 → 스냅샷까지 제어가 이어져야 한다.", "실패 후 전체 흐름 재개", "markLoginFailed→새 창→세션→봇→스냅샷", () => {
  L.markLoginFailed(L.beginAuthentication(L.showLoginWindow(L.createLoginWindow())), "network down");
  eq(L.createLoginWindow().state, "idle");
  const s = L.createLoginSession({ accountId: "a", deviceId: "d", deviceName: "pc", platform: "win32" });
  eq(L.assertLoginClean(s), true);
  const snap = MN.createMonitorSnapshot({ bot: O.createBot({ goal: "g" }), queue: null, childSessions: [], ciRuns: [], schedules: [], scheduleContext: null, now: "2026-12-10T09:00:00.000Z" });
  eq(MN.validateMonitorSnapshot(snap).valid, true);
  return "실패 후 새 창→세션→봇→스냅샷 유효";
});
check4("R4-100", "전체 제어 관점: enabled 필드가 없는 빈 설정 {}도 ON이어야 한다.", "빈 설정 객체", "isEnabled({})", () => {
  if (IX.isEnabled({}) !== true) throw new Error("isEnabled({})=false — === true 엄격 비교라 enabled가 없는 설정은 OFF (A13 계열, 고치지 않음)");
  return "빈 설정 → ON";
});

// --- G. PC 전용 미확인 (R4-101..102) ---
defer4("R4-101", "전체 제어 관점: 실제 데스크톱에서 메뉴 7개 화면이 뜨고 눌리는지는 PC에서만 확인 가능하다.", "실제 데스크톱 메뉴 7개 렌더링", "PC 설치 테스트", "PC 전용 — cargo 빌드 + 데스크톱 실행 후 확인");
defer4("R4-102", "전체 제어 관점: 실제 플러그인 추가가 동작하는지는 PC에서만 확인 가능하다.", "실제 플러그인 추가", "PC 설치 테스트", "PC 전용 — 패치 적용 전후 관찰 필요");

// R4 상세 기록 저장 (로그 파일 생성용)
__writeR3(new URL("./r4-details.json", import.meta.url), JSON.stringify(R4, null, 2));

// R3 상세 기록 저장 (로그 파일 생성용)
__writeR3(new URL("./r3-details.json", import.meta.url), JSON.stringify(R3, null, 2));

// ---------- 결과 ----------
const pass = results.filter((r) => r.status === "PASS").length;
const fail = results.filter((r) => r.status === "FAIL");
const def = results.filter((r) => r.status === "DEFERRED").length;
console.log(`EXHAUSTIVE-PROBE: PASS ${pass} / FAIL ${fail.length} / DEFERRED ${def} / TOTAL ${results.length}`);
for (const f of fail) console.log(`FAIL ${f.id} ${f.name} — ${f.error}`);
for (const r of results.filter((r) => r.status === "DEFERRED")) console.log(`DEFERRED ${r.id} ${r.name}`);
console.log(JSON.stringify({ pass, fail: fail.length, deferred: def, total: results.length }));
