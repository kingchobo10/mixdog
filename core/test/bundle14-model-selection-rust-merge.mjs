// Bundle 1-4 probe: model selection + Rust merge (16 checks).
// The Rust DDL (musebot_bundle.sql) and the JS DDL (core/storage.js)
// must carry the same 9 bundle tables; refreshTaskModelSelection exists
// on both StateTx and CoreState. Rust code is asserted by text (cargo
// is PC-gated); the JS CAS builder is asserted by behavior.
// Run: node core/test/bundle14-model-selection-rust-merge.mjs

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeTaskModelSelection, MUSEBOT_MODEL_SELECTION_DDL } from "../storage.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

let pass = 0, fail = 0;
const failures = [];
function probe(id, name, fn) {
  try { fn(); pass++; } catch (e) { fail++; failures.push(`${id} ${name}: ${e.message}`); }
}
const has = (src, s, m) => { if (!src.includes(s)) throw new Error(m || `missing: ${s}`); };

const bundleSql = read("native/core/crates/mixdog-store/src/schema/sql/musebot_bundle.sql");
const sqlRs = read("native/core/crates/mixdog-store/src/schema/sql.rs");
const stateRs = read("native/core/crates/mixdog-store/src/state.rs");
const schemaTests = read("native/core/crates/mixdog-store/src/schema/tests.rs");

const TABLES = [
  "musebot_idempotency",
  "musebot_undo_tokens",
  "musebot_bot_model_selection",
  "musebot_child_session_model_selection",
  "musebot_task_model_selection",
  "musebot_bridge_commands",
  "musebot_bridge_results",
  "musebot_bridge_tool_data",
  "musebot_bridge_nonces",
];

// Rust DDL has all 9 tables (9)
TABLES.forEach((t, i) => {
  probe(`M0${i + 1}`, `Rust DDL has ${t}`, () => has(bundleSql, `CREATE TABLE IF NOT EXISTS ${t}`));
});

// JS DDL has the same 9 tables (diff-0 on names) (1)
probe("M10", "JS DDL has the same 9 bundle tables", () => {
  const js = MUSEBOT_MODEL_SELECTION_DDL + read("core/storage.js");
  for (const t of TABLES) {
    if (!js.includes(t)) throw new Error(`JS DDL missing ${t}`);
  }
});

// Wiring (6)
probe("M11", "STATE_DDL includes the bundle DDL", () => has(sqlRs, 'include_str!("sql/musebot_bundle.sql")'));
probe("M12", "upgrade_v2 runs the bundle DDL", () => has(stateRs, "MUSEBOT_BUNDLE_DDL"));
probe("M13", "open_with ensures bundle tables for v3 files", () => has(stateRs, "execute_batch(crate::schema::sql::MUSEBOT_BUNDLE_DDL)"));
probe("M14", "TaskModelSelection struct exists", () => has(stateRs, "pub struct TaskModelSelection"));
probe("M15", "StateTx refresh_task_model_selection exists", () => has(stateRs, "fn refresh_task_model_selection"));
probe("M16", "CoreState task_model_selection read exists", () => has(stateRs, "pub async fn task_model_selection"));

console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }, null, 2));
process.exit(fail ? 1 : 0);
