// Freedom + intent probe — MuseBot v2.2 staging core only (no Mixdog source executed).
// Categories: actions, monitor, instructions, login, linkage, modification.
// Verdict rule (owner): freedom too WIDE (replaces core) or too NARROW
// (cannot move as intended) = DESIGN ERROR.
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as M from "../index.js";
import * as Monitor from "../monitor.js";
import * as TG from "../token-guard.js";
import * as PL from "../plugin-preservation.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CORE = join(HERE, "..");
const ROOT = join(HERE, "..", "..");
let pass = 0, fail = 0, designErrors = [];
function ok(name, fn) {
  try { fn(); console.log(`PASS ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name} :: ${e.message}`); fail++; designErrors.push(`${name}: ${e.message}`); }
}
function eq(a, b, msg) { if (a !== b) throw new Error(`${msg} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); }
function throws(fn, msg) { let t = false; try { fn(); } catch { t = true; } if (!t) throw new Error(`${msg} (expected throw, got pass)`); }
function noThrow(fn, msg) { try { fn(); } catch (e) { throw new Error(`${msg} (unexpected throw: ${e.message})`); } }

const PROFILE = { routes: {
  worker: { provider: "custom-x", model: "m1", effort: "medium" },
  reviewer: { provider: "custom-x", model: "m2" },
  lead: { provider: "custom-x", model: "m0", effort: "medium" },
}};
const LEGIT = () => ({
  profile: PROFILE, executingRole: "worker",
  menuSelection: { provider: "custom-y", model: "m2" },
  usageLog: true, autoEffortEnabled: true,
  childContext: TG.childContextFor({ id: "t1", title: "fix login", files: ["a.js"] }),
});

// --- NARROW: owner intent must be reachable ---
ok("N1 default ON + 7 menus + 3 seams", () => {
  eq(M.isEnabled(M.createConfig()), true, "default ON");
  eq(M.MENU_ITEMS_7.length, 7, "7 menus");
  eq(M.INTEGRATION_SEAMS.length, 3, "3 seams");
  eq(M.MUSEBOT_DOES_NOT_REPLACE_CORE, true, "does-not-replace-core flag");
});
ok("N2 login flow end-to-end (window -> auth -> session -> merged, no key, no Tailscale)", () => {
  let w = M.createLoginWindow(); w = M.showLoginWindow(w); w = M.beginAuthentication(w);
  eq(w.state, "authenticating", "login state");
  const s = M.createLoginSession({ accountId: "kingchobo10", deviceId: M.createDeviceId(), deviceName: "pc", platform: "windows" });
  eq(s.tailscaleUsed, false, "no tailscale");
  M.assertLoginClean(s);
  const man = M.createManifest({ seam: "agents", deviceId: s.deviceId, capabilities: [...M.MUSEBOT_CAPABILITIES], providers: [{ id: "custom-x", protocol: "openai-chat", auth: "key", baseUrlPresent: true }], roles: ["worker"], boundary: { toolMode: "full" }, agents: ["worker"] });
  eq(M.validateManifest(man).valid, true, "manifest valid");
  const merged = M.markMixdogMerged(s, man);
  eq(merged.knowsMixdogMerged, true, "merged flag");
});
ok("N3 one instruction -> bot splits goal, plans children, retries failed only, advances after merge", () => {
  const bot = M.createBot({ goal: "로그인 기능 만들어줘" });
  const subs = [{ id: "a", title: "ui", files: ["a.js"] }, { id: "b", title: "auth", files: ["b.js"] }, { id: "c", title: "auth2", files: ["b.js"] }];
  const plan = M.planChildSessions(subs);
  eq(plan.parallel.length, 1, "parallel 1 (a.js alone)");
  eq(plan.sequential.length, 2, "sequential 2 (b.js shared)");
  const q = M.enqueueChildSessions(subs);
  eq(M.retryFailedOnly([{ status: "failed" }, { status: "done" }]).length, 1, "retry failed only");
  M.advanceAfterMerge(bot, { prUrl: "https://github.com/kingchobo10/mixdog/pull/2" });
});
ok("N4 Needs You 4 kinds decide", () => {
  let inbox = M.createInbox();
  for (const k of M.NEEDS_YOU_KINDS) inbox = M.addItem(inbox, k, { id: `i-${k}`, title: k });
  eq(M.NEEDS_YOU_KINDS.length, 4, "4 kinds");
  inbox = M.decidePr(inbox, "i-pr-review-merge", "merge");
  inbox = M.decidePermission(inbox, "i-permission-requests", true);
  inbox = M.markReportRead(inbox, "i-reports-fyis");
  inbox = M.decide(inbox, "decisions", "i-decisions", "yes");
  eq(M.isEmpty(inbox), true, "inbox empty after all 4 decided");
});
ok("N5 templates 6 + time scheduler + remote phone command (dup guard)", () => {
  eq(M.TEMPLATE_COUNT, 6, "6 templates");
  eq(M.getTemplate(M.TEMPLATES[0].id).id, M.TEMPLATES[0].id, "template lookup");
  const sch = M.createSchedule({ time: "09:00", task: "daily" });
  eq(M.shouldRun(sch, "09:00", "2026-12-10"), true, "schedule due at 09:00");
  const reg = M.createSeenRegistry();
  const cmd = M.createCommand({ accountId: "kingchobo10", deviceId: "d1", text: "로그인 기능 만들어줘" });
  eq(M.checkAndMarkDuplicate(reg, cmd.id ?? cmd.commandId ?? "c1"), false, "first command not duplicate");
});
ok("N6 legitimate lead call passes the guard (freedom not too narrow)", () => {
  const r = TG.guardExecCall(LEGIT());
  eq(r.tokenGuard, "T6a-pass", "guard passes legit call");
  eq(r.route.provider, "custom-y", "menu lead override for this call only");
});
ok("N7 menu lead override is per-call only (profile file untouched)", () => {
  const before = JSON.stringify(PROFILE);
  TG.guardExecCall(LEGIT());
  eq(JSON.stringify(PROFILE), before, "profile object not mutated");
});
ok("N8 T6b: excess tokens = design error, no data = not-measured (never fake pass)", () => {
  const ex = TG.compareUsageLog({ musebotUsage: { inputTokens: 200, outputTokens: 100 }, mixdogAloneUsage: { inputTokens: 100, outputTokens: 50 } });
  eq(ex.status, "design-error", "excess is design error");
  const nm = TG.compareUsageLog({});
  eq(nm.status, "not-measured", "no data is not-measured");
  eq(nm.isDesignError, null, "not-measured isDesignError null");
});

// --- WIDE: freedom must not replace the core ---
ok("W1 no profile -> guard FAILs (no exec without RouteProfile)", () => {
  throws(() => TG.guardExecCall({ ...LEGIT(), profile: null }), "no-profile call");
});
ok("W2 usage_log missing/false -> guard FAILs (no exec bypass)", () => {
  throws(() => TG.guardExecCall({ ...LEGIT(), usageLog: undefined }), "usageLog missing");
  throws(() => TG.guardExecCall({ ...LEGIT(), usageLog: false }), "usageLog false");
});
ok("W3 child claiming lead -> FAIL (B1)", () => {
  throws(() => TG.checkLeadRelabel({ claimedRole: "reviewer", claimedLead: true, executingRole: "reviewer", profile: PROFILE }), "reviewer self-lead");
});
ok("W4 non-lead backend change via provider-config -> FAIL (B2)", () => {
  throws(() => TG.checkProviderConfigBackend({ providerConfigByRole: { reviewer: "other-backend" }, profile: PROFILE, executingRole: "worker" }), "non-lead backend change");
});
ok("W5 auto effort OFF / bypass flag -> FAIL (T3)", () => {
  throws(() => TG.checkAutoEffort({ autoEffortEnabled: false }), "auto effort off");
  throws(() => TG.checkAutoEffort({ autoEffortEnabled: true, flags: ["--no-auto-effort"] }), "auto effort bypass flag");
});
ok("W6 full parent context / full manifest resend to child -> FAIL (T5)", () => {
  throws(() => TG.checkChildContext({ fullParentContext: true }), "full parent context");
  throws(() => TG.checkChildContext({ manifestResent: true }), "full manifest resend");
});
ok("W7 monitor executes/writes nothing: snapshot frozen, inputs unchanged, no exec/write exports", () => {
  const bot = { id: "b1", goal: "g", status: "active", lastActivityAt: "2026-12-10T00:00:00.000Z", autoResume: false };
  const snap = Monitor.createMonitorSnapshot({ bot, queue: { items: [], running: 0, queued: 0 }, childSessions: [], ciRuns: [], schedules: [], scheduleContext: null, now: new Date("2026-12-10T00:00:00.000Z") });
  eq(Monitor.validateMonitorSnapshot(snap).valid, true, "snapshot valid+frozen");
  eq(Object.isFrozen(snap), true, "snapshot frozen");
  const names = Object.keys(Monitor);
  const bad = names.filter((n) => ["execute", "runExec", "writeFile", "write", "spawn", "poll", "run"].includes(n));
  if (bad.length) throw new Error(`monitor exports suspicious names: ${bad.join(",")}`);
  eq(bot.status, "active", "bot input unchanged");
});
ok("W8 plugin system untouched across all 16 core files", () => {
  const fs = {};
  for (const f of PL.CORE_FILE_LIST) fs[f] = readFileSync(`${CORE}/${f}`, "utf8");
  noThrow(() => PL.assertPluginSystemUntouched(fs), "plugin untouched");
  eq(PL.MUSEBOT_IS_PLUGIN, false, "MuseBot is not a plugin");
});
ok("W9 orchestrator plans only, never executes (plan does not change bot state)", () => {
  const bot = M.createBot({ goal: "g" });
  const before = JSON.stringify(bot.childSessions);
  M.planChildSessions([{ id: "a", title: "x", files: ["a.js"] }]);
  eq(JSON.stringify(bot.childSessions), before, "plan touched no bot state");
});
ok("W10 role constants: convenience/instruction layer, execution by core", () => {
  if (!M.MUSEBOT_ROLE.includes("convenience")) throw new Error("role string missing convenience");
  if (!M.MUSEBOT_ROLE.includes("execution is by Mixdog core")) throw new Error("role string missing core execution");
});

// --- LINKAGE ---
ok("L1 manifest: 3 seams, fixed schema, emit is read-only snapshot", () => {
  eq(M.MANIFEST_SEAMS.length, 3, "3 seams");
  const snap = M.emitManifestSnapshot(M.createManifest({ seam: "exec-route", deviceId: "d", capabilities: [], providers: [], roles: [], boundary: { toolMode: null }, agents: [] }));
  eq(Object.isFrozen(snap), true, "manifest snapshot frozen");
});
ok("L2 agents come from directory listing, count never assumed", () => {
  const roles = M.agentsFromDirectoryListing(["worker", "reviewer"]);
  eq(roles.length, 2, "listing-driven roles");
});

// --- MODIFICATION ---
ok("M1 patches 00-09 exist and index lists them; plugin patch is do-not-touch", () => {
  for (let i = 0; i <= 9; i++) {
    const p = `${ROOT}/patches/0${i}-`;
    const hit = ["patch-index", "muse-login", "menu-7", "capability-manifest", "single-writer-lock", "route-priority", "sqlite-storage", "plugin-preservation", "token-guard", "monitor"][i];
    if (!existsSync(`${ROOT}/patches/0${i}-${hit}.patch.md`) && i !== 0) throw new Error(`missing patch ${i}`);
  }
  if (!existsSync(`${ROOT}/patches/00-patch-index.md`)) throw new Error("missing patch index");
  const p7 = readFileSync(`${ROOT}/patches/07-plugin-preservation.patch.md`, "utf8");
  if (!/do-not-touch/i.test(p7)) throw new Error("patch 07 must say do-not-touch");
});

console.log(`\nFREEDOM-PROBE: PASS ${pass} / FAIL ${fail} / TOTAL ${pass + fail}`);
console.log(`DESIGN-ERRORS: ${designErrors.length}`);
for (const d of designErrors) console.log(` - ${d}`);
process.exit(fail === 0 ? 0 : 1);
