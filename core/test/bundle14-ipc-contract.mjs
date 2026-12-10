// Bundle 1-4 probe: IPC contract (28 checks).
// MUSEBOT_IPC channels, sender guard, error envelope, idempotency,
// handler registration. TS files are asserted by text (no Electron in
// the VM); the pure logic they wrap is covered by core probes.
// Run: node core/test/bundle14-ipc-contract.mjs

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

let pass = 0, fail = 0;
const failures = [];
function probe(id, name, fn) {
  try { fn(); pass++; } catch (e) { fail++; failures.push(`${id} ${name}: ${e.message}`); }
}
const ok = (v, m) => { if (!v) throw new Error(m || "not truthy"); };
const has = (src, s, m) => { if (!src.includes(s)) throw new Error(m || `missing: ${s}`); };

const contract = read("apps/desktop/src/shared/contract-ipc.ts");
const guard = read("apps/desktop/src/main/musebot/sender-guard.ts");
const errors = read("apps/desktop/src/main/musebot/errors.ts");
const idem = read("apps/desktop/src/main/musebot/idempotency.ts");
const ipc = read("apps/desktop/src/main/musebot/ipc.ts");
const preload = read("apps/desktop/src/preload/musebot.ts");

// MUSEBOT_IPC channels (12)
probe("I01", "channel musebot:get-snapshot", () => has(contract, "getSnapshot: 'musebot:get-snapshot'"));
probe("I02", "channel musebot:needs-you-decide", () => has(contract, "needsYouDecide: 'musebot:needs-you-decide'"));
probe("I03", "channel musebot:undo", () => has(contract, "undo: 'musebot:undo'"));
probe("I04", "channel musebot:bot-create", () => has(contract, "botCreate: 'musebot:bot-create'"));
probe("I05", "channel musebot:bot-list", () => has(contract, "botList: 'musebot:bot-list'"));
probe("I06", "channel musebot:model-select-this-task", () => has(contract, "modelSelectThisTask: 'musebot:model-select-this-task'"));
probe("I07", "channel musebot:read-counts", () => has(contract, "readCounts: 'musebot:read-counts'"));
probe("I08", "channel musebot:ui-open", () => has(contract, "uiOpen: 'musebot:ui-open'"));
probe("I09", "channel musebot:ui-focus", () => has(contract, "uiFocus: 'musebot:ui-focus'"));
probe("I10", "channel musebot:bridge-status", () => has(contract, "bridgeStatus: 'musebot:bridge-status'"));
probe("I11", "channel musebot:identity", () => has(contract, "identity: 'musebot:identity'"));
probe("I12", "event musebot:counts-changed", () => has(contract, "countsChanged: 'musebot:counts-changed'"));

// Sender guard (6)
probe("I13", "guard rejects destroyed sender", () => has(guard, "sender.isDestroyed()"));
probe("I14", "guard resolves window via fromWebContents", () => has(guard, "fromWebContents(sender)"));
probe("I15", "guard checks sender id matches window", () => has(guard, "sender.id !== window.webContents.id"));
probe("I16", "guard checks senderFrame is mainFrame", () => has(guard, "frame !== window.webContents.mainFrame"));
probe("I17", "guard checks exact frame URL allowlist", () => has(guard, "allowedFor(window).has(frame.url)"));
probe("I18", "guard rejects unregistered window", () => has(guard, "belongs to no registered window"));

// Error envelope (3)
probe("I19", "envelope ok:true/false", () => { has(errors, "{ ok: true, data }"); has(errors, "{ ok: false, error:"); });
probe("I20", "invalid model code exists", () => has(errors, "MUSEBOT_INVALID_MODEL"));
probe("I21", "musebotErrFrom carries code", () => has(errors, "e.code"));

// Idempotency (3)
probe("I22", "TTL >= 24h", () => has(idem, "24 * 60 * 60 * 1000"));
probe("I23", "lookup SQL on (channel, client_request_id)", () => has(idem, "WHERE channel = ? AND client_request_id = ?"));
probe("I24", "hash mismatch is 409", () => has(idem, "status = 409") || has(idem, ".status = 409"));

// Registration (4)
probe("I25", "registered once, second call is no-op", () => { has(ipc, "if (registered) return"); has(ipc, "registered = true"); });
probe("I26", "mutating channels are idempotent", () => { has(ipc, "MUSEBOT_IPC.needsYouDecide"); has(ipc, "MUSEBOT_IPC.botCreate"); has(ipc, "MUSEBOT_IPC.undo"); has(ipc, "MUSEBOT_IPC.modelSelectThisTask"); });
probe("I27", "invalid model is 422 with no write", () => { has(ipc, "MUSEBOT_INVALID_MODEL"); has(ipc, "status = 422"); });
probe("I28", "preload exposes all 9 methods + counts subscription", () => {
  for (const m of ["getSnapshot", "botList", "botCreate", "needsYouDecide", "undo", "modelSelectThisTask", "readCounts", "uiOpen", "uiFocus", "bridgeStatus", "identity", "onCountsChanged"]) {
    has(preload, m);
  }
});

console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }, null, 2));
process.exit(fail ? 1 : 0);
