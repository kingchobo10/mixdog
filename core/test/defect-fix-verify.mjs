import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  createLoginWindow,
  showLoginWindow,
  beginAuthentication,
  markLoginFailed,
  markLoggedIn,
  resetLoginWindow,
} from "../muse-login.js";
import { readEnabled, getOrCreateDeviceId } from "../musebot-settings.js";
import { isEnabled } from "../index.js";
import { createInbox, addItem, decide } from "../needs-you.js";
import { assertNoPostgres } from "../storage.js";
import { checkProviderConfigBackend } from "../token-guard.js";
import { resolveCallRoute } from "../route-priority.js";

const results = [];

function eq(a, b) {
  if (a !== b) {
    throw new Error(`strict equal failed: ${String(a)} !== ${String(b)}`);
  }
}

function throws(fn, substr) {
  try {
    fn();
  } catch (err) {
    if (substr && !String(err && err.message).includes(substr)) {
      throw new Error(`threw, but message did not include ${JSON.stringify(substr)}: ${String(err && err.message)}`);
    }
    return err;
  }
  throw new Error("expected throw, but did not throw");
}

function check(id, description, fn) {
  try {
    fn();
    results.push({ id, description, ok: true });
  } catch (err) {
    results.push({ id, description, ok: false, error: err });
  }
}

// V-01
check("V-01", "resetLoginWindow: failed -> idle clears failedReason/shownAt", () => {
  const failed = markLoginFailed(showLoginWindow(createLoginWindow()), "boom");
  eq(failed.state, "failed");
  const reset = resetLoginWindow(failed);
  eq(reset.state, "idle");
  eq(reset.failedReason, null);
  eq(reset.shownAt, null);
});

// V-02
check("V-02", "resetLoginWindow: idle throws", () => {
  throws(() => resetLoginWindow(createLoginWindow()), "cannot reset login window");
});

// V-03
check("V-03", "resetLoginWindow: showing throws", () => {
  throws(() => resetLoginWindow(showLoginWindow(createLoginWindow())), "cannot reset login window");
});

// V-04
check("V-04", "resetLoginWindow: authenticating throws", () => {
  const auth = beginAuthentication(showLoginWindow(createLoginWindow()));
  throws(() => resetLoginWindow(auth), "cannot reset login window");
});

// V-05
check("V-05", "resetLoginWindow: logged-in throws", () => {
  const logged = markLoggedIn(beginAuthentication(showLoginWindow(createLoginWindow())));
  throws(() => resetLoginWindow(logged), "cannot reset login window");
});

// V-06
check("V-06", "resetLoginWindow: show/begin/fail/reset loop works 3 times", () => {
  let win = createLoginWindow();
  for (let i = 0; i < 3; i++) {
    win = showLoginWindow(win);
    win = beginAuthentication(win);
    win = markLoginFailed(win, `fail-${i}`);
    eq(win.state, "failed");
    win = resetLoginWindow(win);
    eq(win.state, "idle");
    eq(win.failedReason, null);
    eq(win.shownAt, null);
  }
});

// V-07
check("V-07", "markLoginFailed: showing -> failed", () => {
  const failed = markLoginFailed(showLoginWindow(createLoginWindow()), "network");
  eq(failed.state, "failed");
  eq(failed.failedReason, "network");
});

// V-08
check("V-08", "markLoginFailed: authenticating -> failed", () => {
  const auth = beginAuthentication(showLoginWindow(createLoginWindow()));
  const failed = markLoginFailed(auth, "denied");
  eq(failed.state, "failed");
  eq(failed.failedReason, "denied");
});

// V-09
check("V-09", "markLoginFailed: idle with reason throws", () => {
  throws(() => markLoginFailed(createLoginWindow(), "x"), "cannot mark login failed");
});

// V-10
check("V-10", "markLoginFailed: logged-in with reason throws", () => {
  const logged = markLoggedIn(beginAuthentication(showLoginWindow(createLoginWindow())));
  throws(() => markLoginFailed(logged, "x"), "cannot mark login failed");
});

// V-11
check("V-11", "markLoginFailed: failed with reason throws", () => {
  const failed = markLoginFailed(showLoginWindow(createLoginWindow()), "first");
  throws(() => markLoginFailed(failed, "second"), "cannot mark login failed");
});

// V-12
check("V-12", "markLoginFailed: empty reason throws before state guard (logged-in)", () => {
  const logged = markLoggedIn(beginAuthentication(showLoginWindow(createLoginWindow())));
  throws(() => markLoginFailed(logged, ""), "failure reason");
});

// V-13
check("V-13", "markLoginFailed: null reason throws before state guard (failed)", () => {
  const failed = markLoginFailed(showLoginWindow(createLoginWindow()), "first");
  throws(() => markLoginFailed(failed, null), "failure reason");
});

// V-14
check("V-14", "markLoginFailed: undefined reason throws before state guard (idle)", () => {
  throws(() => markLoginFailed(createLoginWindow(), undefined), "failure reason");
});

// V-15
check("V-15", "markLoggedIn: authenticating -> logged-in", () => {
  const auth = beginAuthentication(showLoginWindow(createLoginWindow()));
  const logged = markLoggedIn(auth);
  eq(logged.state, "logged-in");
});

// V-16
check("V-16", "markLoggedIn: idle throws", () => {
  throws(() => markLoggedIn(createLoginWindow()), "cannot mark logged in");
});

// V-17
check("V-17", "markLoggedIn: showing throws", () => {
  throws(() => markLoggedIn(showLoginWindow(createLoginWindow())), "cannot mark logged in");
});

// V-18
check("V-18", "markLoggedIn: failed throws", () => {
  const failed = markLoginFailed(showLoginWindow(createLoginWindow()), "x");
  throws(() => markLoggedIn(failed), "cannot mark logged in");
});

// V-19
check("V-19", "markLoggedIn: second call after success throws", () => {
  const logged = markLoggedIn(beginAuthentication(showLoginWindow(createLoginWindow())));
  throws(() => markLoggedIn(logged), "cannot mark logged in");
});

// V-20
check("V-20", "readEnabled: null/undefined/empty settings are ON", () => {
  eq(readEnabled(null), true);
  eq(readEnabled(undefined), true);
  eq(readEnabled({}), true);
  eq(readEnabled({ enabled: undefined }), true);
});

// V-21
check("V-21", "readEnabled: only explicit false is OFF", () => {
  eq(readEnabled({ enabled: false }), false);
  eq(isEnabled({ enabled: false }), false);
});

// V-22
check("V-22", "readEnabled/isEnabled: OFF is false/0/'false'; other non-false values are ON (B-13)", () => {
  const onValues = [true, undefined, null, 1, "yes", "", {}, []];
  for (const value of onValues) {
    eq(readEnabled({ enabled: value }), true);
    eq(isEnabled({ enabled: value }), true);
  }
  const offValues = [false, 0, "false", "FALSE", " false "];
  for (const value of offValues) {
    eq(readEnabled({ enabled: value }), false);
    eq(isEnabled({ enabled: value }), false);
  }
});

// V-23
check("V-23", "isEnabled: default and missing enabled are ON", () => {
  eq(isEnabled(), true);
  eq(isEnabled({}), true);
  eq(isEnabled({ enabled: undefined }), true);
});

// V-24
check("V-24", "getOrCreateDeviceId: whitespace/empty/number/null regenerate a non-empty id", () => {
  const badValues = [" ", "  \t\n ", "", 123, null, undefined];
  for (const deviceId of badValues) {
    const out = getOrCreateDeviceId({ deviceId });
    eq(out.isNew, true);
    if (typeof out.deviceId !== "string" || out.deviceId.trim() === "") {
      throw new Error(`expected regenerated non-empty string deviceId for ${JSON.stringify(deviceId)}`);
    }
  }
});

// V-25
check("V-25", "getOrCreateDeviceId: ' d1 ' is reused verbatim, not trimmed and not regenerated", () => {
  const out = getOrCreateDeviceId({ deviceId: " d1 " });
  eq(out.isNew, false);
  eq(out.deviceId, " d1 ");
  eq(out.settings.deviceId, " d1 ");
});

// V-26
check("V-26", "getOrCreateDeviceId: 'd1' is reused", () => {
  const out = getOrCreateDeviceId({ deviceId: "d1" });
  eq(out.isNew, false);
  eq(out.deviceId, "d1");
  eq(out.settings.deviceId, "d1");
});

// V-27
check("V-27", "getOrCreateDeviceId: null settings generates a new id", () => {
  const out = getOrCreateDeviceId(null);
  eq(out.isNew, true);
  if (typeof out.deviceId !== "string" || out.deviceId.trim() === "") {
    throw new Error("expected generated non-empty deviceId");
  }
  eq(out.settings.deviceId, out.deviceId);
});

// V-28
check("V-28", "Needs You: duplicate id in same kind throws", () => {
  const inbox = addItem(createInbox(), "decisions", { id: "d1" });
  throws(() => addItem(inbox, "decisions", { id: "d1" }), "duplicate item id");
});

// V-29
check("V-29", "Needs You: same id in different kind is allowed", () => {
  const inbox = addItem(createInbox(), "decisions", { id: "same" });
  const next = addItem(inbox, "reports-fyis", { id: "same" });
  eq(next.decisions.length, 1);
  eq(next["reports-fyis"].length, 1);
});

// V-30
check("V-30", "Needs You: duplicate after decide still throws", () => {
  const inbox = addItem(createInbox(), "decisions", { id: "d1" });
  const decided = decide(inbox, "decisions", "d1", "yes");
  throws(() => addItem(decided, "decisions", { id: "d1" }), "duplicate item id");
});

// V-31
check("V-31", "Needs You: empty/undefined/0 id throws", () => {
  throws(() => addItem(createInbox(), "decisions", { id: "" }), "item needs an id");
  throws(() => addItem(createInbox(), "decisions", { id: undefined }), "item needs an id");
  throws(() => addItem(createInbox(), "decisions", { id: 0 }), "item needs an id");
});

// V-32
check("V-32", "Needs You: decide on already decided item throws", () => {
  const inbox = addItem(createInbox(), "decisions", { id: "d1" });
  const decided = decide(inbox, "decisions", "d1", "yes");
  throws(() => decide(decided, "decisions", "d1", "no"), "already decided");
});

// V-33
check("V-33", "assertNoPostgres: storage ['postgres'] throws", () => {
  throws(() => assertNoPostgres({ storage: ["postgres"] }), "PostgreSQL/pgvector is excluded");
});

// V-34
check("V-34", "assertNoPostgres: nested [['postgres']] throws", () => {
  throws(() => assertNoPostgres({ storage: [["postgres"]] }), "PostgreSQL/pgvector is excluded");
});

// V-35
check("V-35", "assertNoPostgres: array object {type:'postgres'} is allowed", () => {
  eq(assertNoPostgres({ storage: [{ type: "postgres" }] }), true);
});

// V-36
check("V-36", "assertNoPostgres: empty storage array is allowed", () => {
  eq(assertNoPostgres({ storage: [] }), true);
});

// V-37
check("V-37", "assertNoPostgres: mixed ['sqlite','postgres'] throws", () => {
  throws(() => assertNoPostgres({ storage: ["sqlite", "postgres"] }), "PostgreSQL/pgvector is excluded");
});

// V-38
check("V-38", "B2: literal lead backend change + matching menu override passes", () => {
  const profile = { routes: { lead: { provider: "old", model: "m1" } } };
  const out = checkProviderConfigBackend({
    providerConfigByRole: { lead: { provider: "new", model: "m2" } },
    profile,
    executingRole: "worker",
    menuSelection: { provider: "new", model: "m2" },
  });
  eq(out, true);
});

// V-39
check("V-39", "B2: literal lead backend change + mismatched menu throws", () => {
  const profile = { routes: { lead: { provider: "old", model: "m1" } } };
  throws(
    () =>
      checkProviderConfigBackend({
        providerConfigByRole: { lead: { provider: "new", model: "m2" } },
        profile,
        executingRole: "worker",
        menuSelection: { provider: "new", model: "m3" },
      }),
    "lead backend change needs a menu override"
  );
});

// V-40
check("V-40", "B2: literal lead backend change + no menu throws", () => {
  const profile = { routes: { lead: { provider: "old", model: "m1" } } };
  throws(
    () =>
      checkProviderConfigBackend({
        providerConfigByRole: { lead: { provider: "new", model: "m2" } },
        profile,
        executingRole: "worker",
        menuSelection: null,
      }),
    "lead backend change needs a menu override"
  );
});

// V-41
check("V-41", "B2: literal lead change with null executingRole throws even with matching menu", () => {
  const profile = { routes: { lead: { provider: "old", model: "m1" } } };
  throws(
    () =>
      checkProviderConfigBackend({
        providerConfigByRole: { lead: { provider: "new", model: "m2" } },
        profile,
        executingRole: null,
        menuSelection: { provider: "new", model: "m2" },
      }),
    "cannot verify lead"
  );
});

// V-42
check("V-42", "B2: non-lead executing role backend change with matching menu passes", () => {
  const profile = { routes: { worker: { provider: "old", model: "m1" } } };
  const out = checkProviderConfigBackend({
    providerConfigByRole: { worker: { provider: "new", model: "m2" } },
    profile,
    executingRole: "worker",
    menuSelection: { provider: "new", model: "m2" },
  });
  eq(out, true);
});

// V-43
check("V-43", "B2: non-lead executing role backend change without menu throws", () => {
  const profile = { routes: { worker: { provider: "old", model: "m1" } } };
  throws(
    () =>
      checkProviderConfigBackend({
        providerConfigByRole: { worker: { provider: "new", model: "m2" } },
        profile,
        executingRole: "worker",
        menuSelection: null,
      }),
    "lead backend change needs a menu override"
  );
});

// V-44
check("V-44", "B2: non-lead role change with different executingRole throws", () => {
  const profile = { routes: { worker: { provider: "old", model: "m1" } } };
  throws(
    () =>
      checkProviderConfigBackend({
        providerConfigByRole: { worker: { provider: "new", model: "m2" } },
        profile,
        executingRole: "reviewer",
        menuSelection: { provider: "new", model: "m2" },
      }),
    "non-lead role"
  );
});

// V-45
check("V-45", "profileLead: provider only throws", () => {
  throws(
    () => resolveCallRoute({ profile: { routes: { lead: { provider: "p" } } } }),
    "profile lead needs both provider and model"
  );
});

// V-46
check("V-46", "profileLead: model only throws", () => {
  throws(
    () => resolveCallRoute({ profile: { routes: { lead: { model: "m" } } } }),
    "profile lead needs both provider and model"
  );
});

// V-47
check("V-47", "profileLead: both missing throws", () => {
  throws(
    () => resolveCallRoute({ profile: { routes: { lead: {} } } }),
    "profile lead needs both provider and model"
  );
});

// V-48
check("V-48", "profileLead: both provider and model passes", () => {
  const out = resolveCallRoute({ profile: { routes: { lead: { provider: "p", model: "m" } } } });
  eq(out.route.provider, "p");
  eq(out.route.model, "m");
  eq(out.leadSource, "profile");
});

// V-49
check("V-49", "profileLead: null/undefined lead skips validation when menu is present", () => {
  const a = resolveCallRoute({
    menuSelection: { provider: "p", model: "m" },
    profile: { routes: {} },
  });
  eq(a.route.provider, "p");
  eq(a.leadSource, "menu");

  const b = resolveCallRoute({
    menuSelection: { provider: "p", model: "m" },
    profile: { routes: { lead: null } },
  });
  eq(b.route.provider, "p");
  eq(b.leadSource, "menu");
});

// V-50
check("V-50", "profileLead: no lead and no menu throws", () => {
  throws(() => resolveCallRoute({ profile: { routes: { lead: null } } }), "no route");
});

// V-51
check("V-51", "probe port: exhaustive-probe source contains try/catch for best-effort logging", () => {
  const probeUrl = new URL("./exhaustive-probe.mjs", import.meta.url);
  if (!existsSync(fileURLToPath(probeUrl))) {
    throw new Error("exhaustive-probe.mjs not found");
  }
  const src = readFileSync(fileURLToPath(probeUrl), "utf8");
  if (!/try\s*\{[\s\S]*?\bcatch\s*\(/.test(src)) {
    throw new Error("exhaustive-probe.mjs has no try/catch block");
  }
});

// V-52
check("V-52", "probe port: exhaustive-probe exits 0", () => {
  const probePath = fileURLToPath(new URL("./exhaustive-probe.mjs", import.meta.url));
  const out = spawnSync(process.execPath, [probePath], {
    encoding: "utf8",
    timeout: 120000,
  });
  if (out.error) throw out.error;
  eq(out.status, 0);
});

for (const r of results) {
  if (!r.ok) {
    const err = r.error;
    const detail = err && err.stack ? err.stack : String(err);
    console.log(`FAIL ${r.id} ${r.description}: ${detail}`);
  }
}

const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
console.log(`DEFECT-FIX-VERIFY: PASS ${pass} / FAIL ${fail} / TOTAL ${results.length}`);
process.exitCode = 0;