// Bundle 1-4 probe: undo + template + status (24 checks).
// Single-use CAS undo tokens, bot registry accessors, Needs You
// decisions, status vocabulary, store adapter rules.
// Run: node core/test/bundle14-undo-template-status.mjs

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createUndoToken, consumeUndoToken, isUndoTokenUsable,
  UNDO_CONSUME_SQL, UNDO_INSERT_SQL, sweepExpiredUndoTokens,
} from "../musebot/undo.js";
import { createBot, listBots, getBot, assertBotExists } from "../orchestrator.js";
import { createInbox, addItem, decide, decidePr, openItems } from "../needs-you.js";
import { SESSION_STATES, COMMAND_STATES, NEEDS_YOU_STATES, assertTransitionCommand } from "../status-vocabulary.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

let pass = 0, fail = 0;
const failures = [];
function probe(id, name, fn) {
  try { fn(); pass++; } catch (e) { fail++; failures.push(`${id} ${name}: ${e.message}`); }
}
const eq = (a, b, m) => assert.strictEqual(a, b, m);
const throws = (fn, re) => assert.throws(fn, re);
const NOW = Date.now();

// Undo create (4)
probe("U01", "undo token has uuid + kind + target", () => {
  const t = createUndoToken({ kind: "bot-create", targetId: "b1", preState: { a: 1 }, postState: { a: 2 } });
  assert(/^[0-9a-f-]{36}$/.test(t.token)); eq(t.kind, "bot-create"); eq(t.usedAt, null);
});
probe("U02", "undo token unknown kind throws", () => throws(() => createUndoToken({ kind: "nope", targetId: "b1" }), /unknown undo kind/));
probe("U03", "undo token expiry is set", () => {
  const t = createUndoToken({ kind: "bot-create", targetId: "b1", ttlMs: 60000, now: NOW });
  eq(new Date(t.expiresAt).getTime() - NOW, 60000);
});
probe("U04", "fresh token is usable", () => eq(isUndoTokenUsable(createUndoToken({ kind: "bot-create", targetId: "b1", now: NOW }), NOW), true));

// Undo consume (4)
probe("U05", "consume returns the pre-state", () => {
  const t = createUndoToken({ kind: "bot-create", targetId: "b1", preState: { a: 1 }, postState: { a: 2 } });
  const c = consumeUndoToken(t, NOW);
  eq(c.preState.a, 1); assert(c.usedAt);
});
probe("U06", "double consume throws ALREADY_USED", () => {
  const t = createUndoToken({ kind: "bot-create", targetId: "b1" });
  const c = consumeUndoToken(t, NOW);
  try { consumeUndoToken(c, NOW); throw new Error("no throw"); }
  catch (e) { eq(e.code, "MUSEBOT_UNDO_ALREADY_USED"); }
});
probe("U07", "expired consume throws EXPIRED", () => {
  const t = createUndoToken({ kind: "bot-create", targetId: "b1", ttlMs: 1000, now: NOW });
  try { consumeUndoToken(t, NOW + 1001); throw new Error("no throw"); }
  catch (e) { eq(e.code, "MUSEBOT_UNDO_EXPIRED"); }
});
probe("U08", "used token is not usable", () => {
  const t = createUndoToken({ kind: "bot-create", targetId: "b1" });
  const c = consumeUndoToken(t, NOW);
  eq(isUndoTokenUsable(c, NOW), false);
});

// Undo SQL (2)
probe("U09", "consume SQL is single-use CAS", () => assert(UNDO_CONSUME_SQL.includes("used_at IS NULL")));
probe("U10", "insert SQL stores pre/post state", () => assert(UNDO_INSERT_SQL.includes("pre_state_json") && UNDO_INSERT_SQL.includes("post_state_json")));

// Sweep (2)
probe("U11", "sweep splits expired from kept", () => {
  const expired = createUndoToken({ kind: "bot-create", targetId: "b1", ttlMs: 1000, now: NOW });
  const kept = createUndoToken({ kind: "bot-create", targetId: "b2", ttlMs: 60000, now: NOW });
  const { kept: k, expired: e } = sweepExpiredUndoTokens([expired, kept], NOW + 2000);
  eq(k.length, 1); eq(e.length, 1);
});
probe("U12", "sweep keeps used tokens out of expired", () => {
  const used = consumeUndoToken(createUndoToken({ kind: "bot-create", targetId: "b1", ttlMs: 1000, now: NOW }), NOW);
  const { expired } = sweepExpiredUndoTokens([used], NOW + 2000);
  eq(expired.length, 0);
});

// Bot registry (4)
probe("U13", "listBots returns newest first", () => {
  const b1 = createBot({ goal: "g1" });
  const b2 = { ...createBot({ goal: "g2" }), createdAt: "2999-01-01T00:00:00.000Z" };
  const list = listBots([b1, b2]);
  eq(list[0].id, b2.id);
});
probe("U14", "getBot finds by id", () => {
  const b1 = createBot({ goal: "g1" });
  eq(getBot([b1], b1.id)?.goal, "g1");
});
probe("U15", "getBot missing returns null", () => eq(getBot([], "nope"), null));
probe("U16", "assertBotExists throws on missing", () => throws(() => assertBotExists([], "nope"), /no bot with id/));

// Needs You decisions (4)
probe("U17", "decide sets resolved + resolution + choice alias", () => {
  let inbox = addItem(createInbox(), "decisions", { id: "i1", title: "t" });
  inbox = decide(inbox, "decisions", "i1", "approve");
  eq(inbox.decisions[0].status, "resolved"); eq(inbox.decisions[0].resolution, "approve"); eq(inbox.decisions[0].choice, "approve");
});
probe("U18", "double decide throws", () => {
  let inbox = addItem(createInbox(), "decisions", { id: "i1", title: "t" });
  inbox = decide(inbox, "decisions", "i1", "approve");
  throws(() => decide(inbox, "decisions", "i1", "approve"), /already decided/);
});
probe("U19", "PR items rejected by decide, go through decidePr", () => {
  let inbox = addItem(createInbox(), "pr-review-merge", { id: "p1", title: "pr" });
  throws(() => decide(inbox, "pr-review-merge", "p1", "merge"), /decidePr/);
  inbox = decidePr(inbox, "p1", "merge");
  eq(inbox["pr-review-merge"][0].status, "resolved");
  eq(inbox["pr-review-merge"][0].resolution, "merge");
});
probe("U20", "openItems only returns open", () => {
  let inbox = addItem(createInbox(), "decisions", { id: "i1", title: "t" });
  inbox = addItem(inbox, "decisions", { id: "i2", title: "t" });
  inbox = decide(inbox, "decisions", "i1", "approve");
  eq(openItems(inbox, "decisions").length, 1);
});

// Status vocabulary (4)
probe("U21", "session states include blocked-needs-you", () => assert(SESSION_STATES.includes("blocked-needs-you")));
probe("U22", "command states cover queued..failed", () => assert(COMMAND_STATES.includes("queued") && COMMAND_STATES.includes("failed")));
probe("U23", "needs-you states cover resolved/cancelled/expired", () => assert(NEEDS_YOU_STATES.includes("resolved") && NEEDS_YOU_STATES.includes("cancelled") && NEEDS_YOU_STATES.includes("expired")));
probe("U24", "illegal command transition throws", () => throws(() => assertTransitionCommand("done", "running"), /illegal|no outgoing|transition/));

console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }, null, 2));
process.exit(fail ? 1 : 0);
