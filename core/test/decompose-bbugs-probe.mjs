// Track C B-bug probe — one assertion group per remaining B-bug
// (B-4, B-5, B-7, B-9, B-11, B-12, B-13, B-14, B-15, B-17, B-18, B-19,
// B-20) plus the cross-track vocabulary decisions (a)/(b).
// B-12 is pinned as a deliberate NON-change: empty arrays mean "absent".
//
// Output: {"pass": N, "fail": 0, "total": N, "failures": []} on stdout,
// exit 0 on all-pass, exit 1 otherwise (same shape as the bundle14 probes).

import {
  COMMAND_STATES,
  COMMAND_TRANSITIONS,
  NEEDS_YOU_STATES,
  TERMINAL_STATES,
} from "../status-vocabulary.js";
import { createBot } from "../orchestrator.js";
import { resolveCallRoute, resolveRoleRoute } from "../route-priority.js";
import { guardExecCall, leadEffortCap } from "../token-guard.js";
import { BASE_COMMIT, assertBaseline } from "../index.js";
import { createSchedule, shouldRun, localDateString, localHHMM } from "../scheduler.js";
import { monitorWorkQueue, CI_RUN_STATUSES } from "../monitor.js";
import { readEnabled, applyUpgrade } from "../musebot-settings.js";
import { agentsSnapshotFromRegistry } from "../capability-manifest.js";
import { createInbox, addItem, decide, decidePr } from "../needs-you.js";

let pass = 0;
let fail = 0;
const failures = [];
function check(name, descOrFn, maybeFn) {
  const fn = typeof descOrFn === "function" ? descOrFn : maybeFn;
  try {
    fn();
    pass++;
  } catch (e) {
    fail++;
    failures.push(`${name}: ${e.message}`);
  }
}
function eq(a, b, msg) {
  if (a !== b) throw new Error(`${msg ?? "eq"}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function deepEq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${msg ?? "deepEq"}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  }
}
function throws(fn, pattern, msg) {
  let threw = null;
  try { fn(); } catch (e) { threw = e; }
  if (!threw) throw new Error(`${msg ?? "throws"}: did not throw`);
  if (pattern && !pattern.test(threw.message)) {
    throw new Error(`${msg ?? "throws"}: message ${JSON.stringify(threw.message)} does not match ${pattern}`);
  }
}

const PROFILE = { routes: { lead: { provider: "p1", model: "m1", effort: "high" } } };
function mkCall(over = {}) {
  return {
    menuSelection: { provider: "p1", model: "m1" },
    profile: PROFILE,
    executingRole: "worker",
    usageLog: true,
    ...over,
  };
}

// B-4: lead-claim path reachable — "lead" is a pseudo-role for
// resolveCallRoute, but resolveRoleRoute (non-lead roles only) still rejects it.
check("B-04", "resolveCallRoute accepts executingRole 'lead' via routes.lead; resolveRoleRoute still rejects it", () => {
  const r = resolveCallRoute({ profile: PROFILE, executingRole: "lead" });
  eq(r.route.provider, "p1", "lead provider");
  eq(r.route.model, "m1", "lead model");
  eq(r.leadSource, "profile", "lead source is profile");
  throws(() => resolveRoleRoute("lead", PROFILE), /lead/, "role route rejects lead");
  throws(() => resolveCallRoute({ executingRole: "not-a-role" }), /unknown executing role/, "unknown role still throws");
  // End-to-end: a lead claim through guardExecCall now resolves.
  const ok = guardExecCall(mkCall({ executingRole: "lead", menuSelection: { provider: "p1", model: "m1" } }));
  eq(ok.tokenGuard, "T6a-pass", "lead claim passes guardExecCall");
});

// B-5: BASE_COMMIT is the bundle 1-4 branch base and the baseline check enforces it.
check("B-05", "BASE_COMMIT is 205f5580 (bundle 1-4 base) and assertBaseline enforces it", () => {
  eq(BASE_COMMIT, "205f5580", "BASE_COMMIT");
  if (!/^[0-9a-f]{8}$/.test(BASE_COMMIT)) throw new Error("BASE_COMMIT must be an 8-hex commit");
  eq(assertBaseline("205f5580"), true, "baseline passes");
  throws(() => assertBaseline("deadbeef"), /baseline mismatch/, "wrong commit throws");
  throws(() => assertBaseline("4f516f0e"), /baseline mismatch/, "stale 4f516f0e throws");
});

// B-7: createBot validates the template id.
check("B-07", "createBot throws on an unknown template id, accepts a known one and null", () => {
  throws(() => createBot({ goal: "g", template: "no-such-template" }), /unknown template: no-such-template/, "unknown template");
  const b = createBot({ goal: "g", template: "software-factory" });
  eq(b.template, "software-factory", "known template kept");
  eq(createBot({ goal: "g" }).template, null, "null template ok");
});

// B-9: CI_RUN_STATUSES has 5 entries (the old comment said 6).
check("B-09", "CI_RUN_STATUSES is 5 entries: queued/running/passed/failed/cancelled", () => {
  deepEq(CI_RUN_STATUSES, ["queued", "running", "passed", "failed", "cancelled"], "CI statuses");
  eq(CI_RUN_STATUSES.length, 5, "count 5");
});

// B-11: scheduler uses local date AND local HH:MM (not UTC slices).
check("B-11", "localDateString/localHHMM convert to the requested timezone; shouldRun dedups on local minute", () => {
  eq(localDateString("2026-12-11T15:30:00.000Z", "Asia/Seoul"), "2026-12-12", "15:30Z is 00:30 KST next day");
  eq(localDateString("2026-12-11T15:30:00.000Z", "UTC"), "2026-12-11", "UTC date");
  eq(localHHMM("2026-12-11T15:30:00.000Z", "Asia/Seoul"), "00:30", "KST HH:MM");
  eq(localHHMM("2026-12-11T15:30:00.000Z", "UTC"), "15:30", "UTC HH:MM");
  // Dedup: same local minute as lastRunAt does not run again; a different
  // minute does. (Runtime-local basis; the VM runs UTC.)
  const s = createSchedule({ time: "08:30", task: "t" });
  const ran = { ...s, lastRunAt: "2026-12-11T08:30:00.000Z" };
  eq(shouldRun(ran, "08:30", "2026-12-11"), false, "same local minute deduped");
  const otherMinute = { ...s, lastRunAt: "2026-12-11T08:29:00.000Z" };
  eq(shouldRun(otherMinute, "08:30", "2026-12-11"), true, "different minute runs");
  const otherDay = { ...s, lastRunAt: "2026-12-10T08:30:00.000Z" };
  eq(shouldRun(otherDay, "08:30", "2026-12-11"), true, "different day runs");
});

// B-12: deliberate NON-change. Empty running/queued arrays mean "absent"
// (R3-48's rule); only non-empty arrays together with items throw.
check("B-12", "empty running/queued + items is OK (empty means absent); non-empty + items throws", () => {
  const ok = monitorWorkQueue({
    items: [{ status: "planned" }],
    running: [],
    queued: [],
  });
  eq(ok.total, 1, "items form accepted with empty arrays");
  throws(() => monitorWorkQueue({
    items: [{ status: "planned" }],
    running: [{ status: "working" }],
    queued: [],
  }), /not both/, "non-empty running + items throws");
  throws(() => monitorWorkQueue({
    items: [{ status: "planned" }],
    running: [],
    queued: [{ status: "planned" }],
  }), /not both/, "non-empty queued + items throws");
});

// B-13: OFF is false / 0 / "false" (case-insensitive, trimmed).
check("B-13", "readEnabled: false/0/'false'/'FALSE'/' false ' are OFF; 1/'yes'/undefined/null are ON", () => {
  eq(readEnabled({ enabled: false }), false, "false OFF");
  eq(readEnabled({ enabled: 0 }), false, "0 OFF");
  eq(readEnabled({ enabled: "false" }), false, "'false' OFF");
  eq(readEnabled({ enabled: "FALSE" }), false, "'FALSE' OFF");
  eq(readEnabled({ enabled: " false " }), false, "' false ' OFF");
  eq(readEnabled({ enabled: 1 }), true, "1 ON");
  eq(readEnabled({ enabled: "yes" }), true, "'yes' ON");
  eq(readEnabled({ enabled: undefined }), true, "undefined ON");
  eq(readEnabled({}), true, "missing key ON");
  eq(readEnabled(null), true, "null settings ON");
  eq(readEnabled(undefined), true, "undefined settings ON");
});

// B-14: leadEffortCap validates the effort value.
check("B-14", "leadEffortCap throws on an unknown effort value instead of returning it", () => {
  eq(leadEffortCap(PROFILE, "worker"), "high", "explicit lead effort");
  eq(leadEffortCap({ routes: { lead: { provider: "p1", model: "m1" } } }, "worker"), "medium", "missing effort defaults medium");
  throws(() => leadEffortCap({ routes: { lead: { provider: "p1", model: "m1", effort: "turbo" } } }, "worker"),
    /unknown effort: turbo/, "bogus effort throws");
  throws(() => leadEffortCap({ routes: { lead: { provider: "p1", model: "m1", effort: "constructor" } } }, "worker"),
    /unknown effort/, "prototype-polluting effort name throws");
});

// B-15: providerConfigPresent is caller-measured, never inferred from providers.length.
check("B-15", "agentsSnapshotFromRegistry uses the explicit providerConfigPresent, not providers.length", () => {
  const withProvidersNoConfig = agentsSnapshotFromRegistry({
    deviceId: "d1",
    registryAgents: ["worker"],
    providers: [{ id: "p1", protocol: "openai-chat", auth: "key", baseUrlPresent: true }],
    providerConfigPresent: false,
  });
  eq(withProvidersNoConfig.boundary.providerConfigPresent, false, "providers present, no config -> false");
  const noProvidersWithConfig = agentsSnapshotFromRegistry({
    deviceId: "d1",
    registryAgents: ["worker"],
    providers: [],
    providerConfigPresent: true,
  });
  eq(noProvidersWithConfig.boundary.providerConfigPresent, true, "no providers, config present -> true");
  const def = agentsSnapshotFromRegistry({ deviceId: "d1", registryAgents: ["worker"], providers: [{ id: "p1", protocol: "openai-chat", auth: "key", baseUrlPresent: true }] });
  eq(def.boundary.providerConfigPresent, false, "default false");
});

// B-17: usageLog check runs before route resolution (fail fast).
check("B-17", "guardExecCall throws /usage_log/ (not a route error) when usageLog is missing and the route is unresolvable", () => {
  // The call passes staticCheck (valid profile, menu with no effort/fast)
  // but resolveCallRoute would throw "menu selection needs both provider
  // and model" (provider only, no model). The usageLog check must fire
  // FIRST, so the error is the T4 one, not the route one.
  throws(() => guardExecCall({
    menuSelection: { provider: "p1" },
    profile: PROFILE,
    executingRole: "worker",
    // no usageLog
  }), /usage_log/, "usageLog missing fails fast");
  throws(() => guardExecCall(mkCall({ usageLog: false })), /usage_log/, "usageLog false fails");
  eq(guardExecCall(mkCall()).tokenGuard, "T6a-pass", "valid call still passes");
});

// B-18: index header is factual — covered by B-05 (BASE_COMMIT pin) plus
// the default-ON export still holding.
check("B-18", "index exports the factual baseline (no overclaim in code): BASE_COMMIT + assertBaseline live", () => {
  eq(typeof assertBaseline, "function", "assertBaseline exported");
  eq(assertBaseline(BASE_COMMIT), true, "baseline self-check");
});

// B-19: applyUpgrade never throws on non-JSON values; it follows JSON clone semantics.
check("B-19", "applyUpgrade clones BigInt/functions/undefined/Date safely; circular still throws", () => {
  const out = applyUpgrade({
    providerConfig: {
      n: 10n,
      fn: () => 1,
      u: undefined,
      d: new Date("2026-12-11T00:00:00.000Z"),
      arr: [1n, undefined, () => 2, "x"],
      nested: { big: 5n, gone: undefined },
    },
  });
  eq(out.providerConfig.n, "10", "BigInt -> decimal string");
  eq("fn" in out.providerConfig, false, "function dropped");
  eq("u" in out.providerConfig, false, "undefined dropped");
  eq(out.providerConfig.d, "2026-12-11T00:00:00.000Z", "Date -> ISO string");
  deepEq(out.providerConfig.arr, ["1", null, null, "x"], "array: BigInt string, undefined/function -> null");
  eq(out.providerConfig.nested.big, "5", "nested BigInt");
  eq("gone" in out.providerConfig.nested, false, "nested undefined dropped");
  eq(applyUpgrade({ providerConfig: undefined }).providerConfig, null, "top-level undefined -> null");
  eq(applyUpgrade({}).providerConfig, null, "missing -> null");
  const circ = {};
  circ.self = circ;
  throws(() => applyUpgrade({ providerConfig: circ }), /circular/, "circular throws with a clear message");
  // Deep copy: mutating the output must not touch the input (R3-14 preserved).
  const input = { a: { b: 1 } };
  const copied = applyUpgrade({ providerConfig: input });
  copied.providerConfig.a.b = 99;
  eq(input.a.b, 1, "input not mutated");
});

// B-20: createBot defines autoResume: false from the start.
check("B-20", "createBot sets autoResume false (no automatic resume)", () => {
  eq(createBot({ goal: "g" }).autoResume, false, "autoResume false on fresh bot");
});

// Cross-track (a): COMMAND oracle 36/10/26 with 'cancelled'.
check("X-A", "COMMAND vocabulary: 6 states incl. cancelled; oracle 36 pairs / 10 valid / 26 invalid", () => {
  eq(COMMAND_STATES.length, 6, "6 command states");
  eq(COMMAND_STATES.includes("cancelled"), true, "cancelled present");
  let valid = 0;
  for (const from of COMMAND_STATES) {
    for (const to of COMMAND_STATES) {
      if ((COMMAND_TRANSITIONS[from] ?? []).includes(to)) valid++;
    }
  }
  eq(valid, 10, "10 valid edges");
  eq(COMMAND_STATES.length * COMMAND_STATES.length - valid, 26, "26 invalid edges");
  deepEq(COMMAND_TRANSITIONS.cancelled, [], "cancelled is terminal");
  eq(TERMINAL_STATES.includes("cancelled"), true, "cancelled is terminal state");
  eq(TERMINAL_STATES.length, 5, "5 terminal states");
});

// Cross-track (b): needs_you vocabulary unified on SQL open/resolved/cancelled/expired.
check("X-B", "needs-you vocabulary is SQL: open/resolved/cancelled/expired; decide/decidePr write resolved + resolution", () => {
  deepEq(NEEDS_YOU_STATES, ["open", "resolved", "cancelled", "expired"], "NEEDS_YOU_STATES");
  let ib = createInbox();
  ib = addItem(ib, "decisions", { id: "d1" });
  ib = decide(ib, "decisions", "d1", "yes");
  eq(ib.decisions[0].status, "resolved", "decide -> resolved");
  eq(ib.decisions[0].resolution, "yes", "decide -> resolution");
  ib = addItem(ib, "pr-review-merge", { id: "p1" });
  ib = decidePr(ib, "p1", "merge");
  eq(ib["pr-review-merge"][0].status, "resolved", "decidePr -> resolved");
  eq(ib["pr-review-merge"][0].resolution, "merge", "decidePr -> resolution merge");
  let ib2 = createInbox();
  ib2 = addItem(ib2, "pr-review-merge", { id: "p1" });
  ib2 = decidePr(ib2, "p1", "close");
  eq(ib2["pr-review-merge"][0].resolution, "close", "decidePr -> resolution close");
});

console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }));
process.exit(fail === 0 ? 0 : 1);
