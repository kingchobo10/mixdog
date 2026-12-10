// Bundle 1-4 probe: Muse bridge (42 checks).
// Loopback-only config, poll-ack state machine, approval hold, lease
// redelivery, 409 on payload conflict, 422 on unknown capability,
// tool data, nonces, local remote-command shim.
// Run: node core/test/bundle14-muse-bridge.mjs

import assert from "node:assert";
import {
  createBridgeCommand, transitionBridgeCommand, approveBridgeCommand,
  cancelBridgeCommandDuringHold, claimBridgeCommand, ackBridgeCommand,
  isBridgeCommandRedeliverable, checkBridgeCommandIdConflict,
  createBridgeConfig, timingSafeEqualHex, hashBridgeToken,
  createToolDataRecord, isToolDataRecordExpired,
  createBridgeNonce, isBridgeNonceFresh, createBridgeStatus,
  BRIDGE_APPROVAL_HOLD_MS, BRIDGE_CAPABILITIES,
} from "../muse-bridge.js";
import { createLocalCommand, warnRemoteCommandDeprecated, LOCAL_COMMAND_ORIGIN } from "../remote-command.js";

let pass = 0, fail = 0;
const failures = [];
function probe(id, name, fn) {
  try { fn(); pass++; } catch (e) { fail++; failures.push(`${id} ${name}: ${e.message}`); }
}
const eq = (a, b, m) => assert.strictEqual(a, b, m);
const throws = (fn, re) => assert.throws(fn, re);
const NOW = Date.now();

// createBridgeCommand (6)
probe("B01", "new command starts received", () => eq(createBridgeCommand({ type: "bot.create", payload: {} }).state, "received"));
probe("B02", "unknown capability is 422", () => {
  try { createBridgeCommand({ type: "nope", payload: {} }); throw new Error("no throw"); }
  catch (e) { eq(e.status, 422); eq(e.code, "MUSEBOT_BRIDGE_UNKNOWN_CAPABILITY"); }
});
probe("B03", "type is required", () => throws(() => createBridgeCommand({ payload: {} }), /type is required/));
probe("B04", "requiresApproval must be boolean", () => throws(() => createBridgeCommand({ type: "bot.create", requiresApproval: "yes" }), /boolean/));
probe("B05", "payload hash is stable for same payload", () => {
  const a = createBridgeCommand({ type: "bot.create", payload: { goal: "x" } });
  const b = createBridgeCommand({ type: "bot.create", payload: { goal: "x" } });
  eq(a.payloadHash, b.payloadHash);
});
probe("B06", "commandId defaults to a UUID", () => assert(/^[0-9a-f-]{36}$/.test(createBridgeCommand({ type: "bot.create" }).commandId)));

// Legal transitions (5)
probe("B07", "received -> approved", () => eq(transitionBridgeCommand({ state: "received" }, "approved").state, "approved"));
probe("B08", "approved -> running", () => eq(transitionBridgeCommand({ state: "approved" }, "running").state, "running"));
probe("B09", "approval_hold -> running", () => eq(transitionBridgeCommand({ state: "approval_hold" }, "running").state, "running"));
probe("B10", "running -> done", () => eq(transitionBridgeCommand({ state: "running" }, "done").state, "done"));
probe("B11", "running -> failed", () => eq(transitionBridgeCommand({ state: "running" }, "failed").state, "failed"));

// Illegal transitions (3)
probe("B12", "done has no outgoing transitions", () => throws(() => transitionBridgeCommand({ state: "done" }, "running"), /illegal bridge command transition/));
probe("B13", "received cannot jump to running", () => throws(() => transitionBridgeCommand({ state: "received" }, "running"), /illegal bridge command transition/));
probe("B14", "failed has no outgoing transitions", () => throws(() => transitionBridgeCommand({ state: "failed" }, "cancelled"), /illegal bridge command transition/));

// Approval (4)
probe("B15", "no-approval command goes approved", () => eq(approveBridgeCommand(createBridgeCommand({ type: "bot.create" })).state, "approved"));
probe("B16", "destructive command goes to approval_hold for 8s", () => {
  const c = approveBridgeCommand(createBridgeCommand({ type: "bot.create" }), { destructive: true, now: NOW });
  eq(c.state, "approval_hold");
  eq(new Date(c.holdUntil).getTime() - NOW, BRIDGE_APPROVAL_HOLD_MS);
});
probe("B17", "requiresApproval command goes to hold", () => eq(approveBridgeCommand(createBridgeCommand({ type: "bot.create", requiresApproval: true })).state, "approval_hold"));
probe("B18", "approve only from received", () => throws(() => approveBridgeCommand({ state: "running" }), /only a received command/));

// Claim / ack (6)
const approvedCmd = () => approveBridgeCommand(createBridgeCommand({ type: "bot.create" }));
probe("B19", "claim sets running + lease", () => {
  const c = claimBridgeCommand(approvedCmd(), { now: NOW });
  eq(c.state, "running"); assert(c.leaseUntil); assert(c.deliveredAt);
});
probe("B20", "claim during hold throws", () => {
  const held = approveBridgeCommand(createBridgeCommand({ type: "bot.create" }), { destructive: true, now: NOW });
  throws(() => claimBridgeCommand(held, { now: NOW }), /approval hold/);
});
probe("B21", "claim after hold expiry works", () => {
  const held = approveBridgeCommand(createBridgeCommand({ type: "bot.create" }), { destructive: true, now: NOW });
  const c = claimBridgeCommand(held, { now: NOW + BRIDGE_APPROVAL_HOLD_MS + 1 });
  eq(c.state, "running");
});
probe("B22", "claim only from approved", () => throws(() => claimBridgeCommand({ state: "received" }), /only an approved command/));
probe("B23", "ack records ackedAt", () => {
  const c = ackBridgeCommand(claimBridgeCommand(approvedCmd(), { now: NOW }), NOW);
  assert(c.ackedAt);
});
probe("B24", "double ack throws", () => {
  const c = ackBridgeCommand(claimBridgeCommand(approvedCmd(), { now: NOW }), NOW);
  throws(() => ackBridgeCommand(c, NOW), /already acked/);
});

// Redelivery (4)
probe("B25", "lease-expired running command is redeliverable", () => {
  const c = claimBridgeCommand(approvedCmd(), { leaseMs: 1000, now: NOW });
  eq(isBridgeCommandRedeliverable(c, NOW + 1001), true);
});
probe("B26", "acked command never redelivers", () => {
  const c = ackBridgeCommand(claimBridgeCommand(approvedCmd(), { now: NOW }), NOW);
  eq(isBridgeCommandRedeliverable(c, NOW + 999999), false);
});
probe("B27", "done command never redelivers", () => eq(isBridgeCommandRedeliverable({ state: "done", leaseUntil: null }, NOW), false));
probe("B28", "received command with no lease is redeliverable", () => eq(isBridgeCommandRedeliverable({ state: "received", leaseUntil: null }, NOW), true));

// Conflict (2)
probe("B29", "same id same payload is fine", () => {
  const c = createBridgeCommand({ commandId: "c1", type: "bot.create", payload: { goal: "x" } });
  eq(checkBridgeCommandIdConflict(c, { goal: "x" }), true);
});
probe("B30", "same id different payload is 409", () => {
  const c = createBridgeCommand({ commandId: "c1", type: "bot.create", payload: { goal: "x" } });
  try { checkBridgeCommandIdConflict(c, { goal: "y" }); throw new Error("no throw"); }
  catch (e) { eq(e.status, 409); eq(e.code, "MUSEBOT_BRIDGE_COMMAND_CONFLICT"); }
});

// Config (3)
probe("B31", "loopback 127.0.0.1 accepted", () => eq(createBridgeConfig({ host: "127.0.0.1" }).host, "127.0.0.1"));
probe("B32", "non-loopback host rejected", () => throws(() => createBridgeConfig({ host: "0.0.0.0" }), /loopback/));
probe("B33", "port out of range rejected", () => throws(() => createBridgeConfig({ port: 70000 }), /0-65535/));

// Token compare (3)
probe("B34", "equal token hashes compare true", () => {
  const h = hashBridgeToken("secret");
  eq(timingSafeEqualHex(h, hashBridgeToken("secret")), true);
});
probe("B35", "different token compares false", () => eq(timingSafeEqualHex(hashBridgeToken("a"), hashBridgeToken("b")), false));
probe("B36", "different lengths compare false", () => eq(timingSafeEqualHex("abc", "abcd"), false));

// Tool data (2)
probe("B37", "tool data record stores JSON value", () => {
  const r = createToolDataRecord({ tool: "stocks", key: "top", value: { a: 1 } });
  eq(r.valueJson, '{"a":1}');
});
probe("B38", "expired tool data detected", () => {
  const r = createToolDataRecord({ tool: "t", key: "k", value: 1, ttlMs: 1000, now: NOW });
  eq(isToolDataRecordExpired(r, NOW + 1001), true);
  eq(isToolDataRecordExpired(r, NOW), false);
});

// Nonce (2)
probe("B39", "fresh nonce is fresh", () => eq(isBridgeNonceFresh(createBridgeNonce(NOW), NOW), true));
probe("B40", "old nonce is stale", () => eq(isBridgeNonceFresh(createBridgeNonce(NOW), NOW + 6 * 60 * 1000), false));

// Local shim (2)
probe("B41", "local command has local origin, no cloud ids", () => {
  const c = createLocalCommand({ text: "hi" });
  eq(c.origin, LOCAL_COMMAND_ORIGIN); eq(c.accountId, null); eq(c.deviceId, null); eq(c.status, "queued");
});
probe("B42", "deprecation warning fires once", () => {
  eq(warnRemoteCommandDeprecated(), true);
  eq(warnRemoteCommandDeprecated(), false);
});

console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }, null, 2));
process.exit(fail ? 1 : 0);
