// Smoke test for OUR MuseBot core only (GitHub v1).
// It does not import, load or run Mixdog source.
// No model-role table: roles are decided per task, not fixed in the spec.
import assert from "node:assert/strict";
import { createLoginSession, markMixdogMerged, createDeviceId } from "../src/muse-login.js";
import { createCapabilityManifest } from "../src/capability-manifest.js";
import { createCommand, routeCommand, markCommand } from "../src/remote-command.js";
import { createBot, planChildSessions, retryFailedOnly, stopBot } from "../src/orchestrator.js";
import { createInbox, addItem, decide, isEmpty } from "../src/needs-you.js";
import { getTemplate, TEMPLATES } from "../src/templates.js";
import { getAdapter, assertNoCredentialInConfig } from "../src/storage.js";
import { createSchedule, shouldRun } from "../src/scheduler.js";
import { createDelegation, combineReports, markDelegation } from "../src/collaboration.js";

const deviceId = createDeviceId();
const session = createLoginSession({ accountId: "test-account", deviceId, deviceName: "test-pc", platform: "linux" });
assert.equal(session.knowsMixdogMerged, false);
const manifest = createCapabilityManifest({ deviceId });
assert.equal(manifest.tailscaleRequired, false);
assert.ok(manifest.capabilities.includes("bot.create"));
assert.ok(manifest.capabilities.includes("needs-you.decide"));
const merged = markMixdogMerged(session, manifest);
assert.equal(merged.knowsMixdogMerged, true);

const cmd = createCommand({ accountId: "test-account", deviceId, text: "믹스독에 테스트해줘" });
assert.equal(routeCommand(cmd, [{ accountId: "test-account", deviceId, online: true }]).routed, true);
assert.equal(routeCommand(cmd, [{ accountId: "test-account", deviceId, online: false }]).routed, false);
assert.equal(routeCommand(cmd, []).routed, false);
assert.equal(markCommand(cmd, "done").status, "done");
assert.throws(() => markCommand(cmd, "nope"), /unknown status/);

const bot = createBot({ goal: "test goal", template: "software-factory" });
assert.equal(bot.isPrivateByDefault, true);
const planned = planChildSessions([
  { id: "a", files: ["a.js"] },
  { id: "b", files: ["b.js"] },
  { id: "c", files: ["a.js"] },
]);
assert.equal(planned.parallel.length, 2);
assert.equal(planned.sequential.length, 1);
assert.equal(retryFailedOnly([{ status: "failed" }, { status: "done" }]).length, 1);
assert.equal(stopBot(bot).status, "stopped");

let inbox = createInbox();
assert.equal(isEmpty(inbox), true);
inbox = addItem(inbox, "decisions", { id: "d1", title: "choose" });
inbox = decide(inbox, "decisions", "d1", "option-a");
assert.equal(inbox.decisions[0].status, "decided");
assert.throws(() => addItem(inbox, "unknown-kind", { id: "x" }), /unknown kind/);

assert.equal(TEMPLATES.length, 6);
assert.equal(getTemplate("qa-engineer").name, "QA Engineer");
assert.equal(getTemplate("nope"), null);
assert.equal(getAdapter("google-drive").name, "Google Drive");
assert.equal(getAdapter("nope"), null);
assert.equal(assertNoCredentialInConfig({ model: "deepseek" }), true);
assert.throws(() => assertNoCredentialInConfig({ api_key: "x" }), /must not contain credentials/);

const sched = createSchedule({ time: "09:00", task: "morning summary" });
assert.equal(shouldRun(sched, "09:00"), true);
assert.equal(shouldRun(sched, "10:00"), false);
assert.equal(shouldRun({ ...sched, enabled: false }, "09:00"), false);

const del = createDelegation({ fromBotId: "bot-a", toBotId: "bot-b", task: "review", files: ["a.js"] });
assert.equal(del.status, "delegated");
assert.equal(markDelegation(del, "done").status, "done");
assert.equal(del.status, "delegated"); // markDelegation must not mutate input
assert.throws(() => markDelegation(del, "nope"), /unknown status/);
assert.throws(() => createDelegation({ fromBotId: "bot-a" }), /required/);
const combined = combineReports([
  { botId: "bot-b", result: "ok", status: "done" },
  { botId: "bot-c", result: "bad", status: "failed" },
]);
assert.equal(combined.count, 2);
assert.equal(combined.done, 1);
assert.equal(combined.failed, 1);
assert.equal(combined.summary, "ok");
assert.throws(() => combineReports("nope"), /must be an array/);

console.log("smoke: PASS (our core only; Mixdog source not used)");
