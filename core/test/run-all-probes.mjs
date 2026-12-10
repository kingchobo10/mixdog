// Probe runner — MuseBot (Track C, FAIL 3 fix).
// Runs every core/test/*.mjs probe except this file itself, each in its
// own child process, parses the summary, and prints per-file + total.
// Exit 0 only when every probe passes; exit 1 on any failure, crash, or
// unparseable output.
//
// Parsing (probes print one of these):
//   * JSON {"pass": N, "fail": M, ...} (bundle14/decompose probes)
//   * "PASS n / FAIL m" summary lines (older probes)
//   * zombie-lock-check prints a JSON object with no pass count:
//     {"threw": true, "locked": false} means the lock was correctly
//     refused (dataDir missing) — counts as 1 pass when exit code is 0
//     and locked === false.
// A probe that exits non-zero is a failure even if its output parses.
// "Deferred" counts (exhaustive/control-routes/virtual-exec) are
// reported separately; they are neither pass nor fail.
//
// B-5 enforcement: when git is available, the runner asserts the
// working tree HEAD descends from core/index.js BASE_COMMIT ("205f5580",
// via git merge-base --is-ancestor). In a non-git directory (e.g. the
// staged Track C copy) git is unavailable and the check is skipped with
// a clear note — the probes themselves still pin BASE_COMMIT.

import { readdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, basename } from "node:path";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, "..", "..");
const SELF = basename(fileURLToPath(import.meta.url));

function gitHead() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
  if (r.status !== 0) return null;
  return r.stdout.trim();
}

function parseProbeOutput(file, out, exitCode) {
  const text = out;
  // 1. JSON summary {"pass": N, "fail": M, "deferred": D?} (bundle14/decompose/exhaustive probes)
  const jsonMatch = text.match(/\{\s*"pass"\s*:\s*(\d+)\s*,\s*"fail"\s*:\s*(\d+)/);
  if (jsonMatch) {
    const defMatch = text.match(/"deferred"\s*:\s*(\d+)/);
    return { pass: Number(jsonMatch[1]), fail: Number(jsonMatch[2]), deferred: defMatch ? Number(defMatch[1]) : 0, note: "json" };
  }
  // 2. zombie-lock-check shape: {"threw": true, "locked": false}
  if (file === "zombie-lock-check.mjs") {
    const m = text.match(/\{\s*"threw"\s*:\s*(true|false)[^}]*"locked"\s*:\s*(true|false)/);
    if (m) {
      const locked = m[2] === "true";
      return { pass: locked ? 0 : 1, fail: locked ? 1 : 0, deferred: 0, note: "zombie-lock" };
    }
  }
  // 3. "PASS n / FAIL m" summary line (take the last one).
  const lines = text.split("\n").filter((l) => /PASS\s+\d+\s*\/\s*FAIL\s+\d+/i.test(l));
  if (lines.length > 0) {
    const last = lines[lines.length - 1];
    const m = last.match(/PASS\s+(\d+)\s*\/\s*FAIL\s+(\d+)/i);
    const deferred = (text.match(/deferred[:\s]+(\d+)/i) || [])[1];
    return {
      pass: Number(m[1]),
      fail: Number(m[2]),
      deferred: deferred ? Number(deferred) : 0,
      note: "pass-fail-line",
    };
  }
  return null;
}

const files = readdirSync(TEST_DIR)
  .filter((f) => f.endsWith(".mjs") && f !== SELF)
  .sort();

// B-5: baseline enforcement when git is available. The branch must
// DESCEND from BASE_COMMIT (git merge-base --is-ancestor), not equal
// it: new commits on top of the baseline move HEAD, and pinning HEAD
// to BASE_COMMIT would fail every run after the first Track C commit.
// In a non-git directory (e.g. the staged Track C copy) git is
// unavailable and the check is skipped with a clear note — the probes
// themselves still pin BASE_COMMIT.
let baselineNote = "";
try {
  const { BASE_COMMIT } = await import("../index.js");
  const head = gitHead();
  if (head === null) {
    baselineNote = "baseline check SKIPPED: git unavailable in this directory (staged copy is not a git repo); probes still pin BASE_COMMIT";
  } else {
    const anc = spawnSync("git", ["merge-base", "--is-ancestor", BASE_COMMIT, "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
    if (anc.status !== 0) {
      throw new Error(`HEAD ${head.slice(0, 8)} does not descend from BASE_COMMIT ${BASE_COMMIT}`);
    }
    baselineNote = `baseline check OK: HEAD ${head.slice(0, 8)} descends from BASE_COMMIT ${BASE_COMMIT}`;
  }
} catch (e) {
  console.log(`BASELINE CHECK FAILED: ${e.message}`);
  process.exit(1);
}
console.log(baselineNote);

let totalPass = 0;
let totalFail = 0;
let totalDeferred = 0;
const rows = [];
let worst = 0;

for (const file of files) {
  const r = spawnSync("node", [join(TEST_DIR, file)], {
    encoding: "utf8",
    timeout: 120000,
    cwd: REPO_ROOT,
  });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  const parsed = parseProbeOutput(file, out, r.status);
  let status;
  if (r.status !== 0) {
    status = "ERROR";
    worst = 1;
  } else if (!parsed) {
    status = "UNPARSEABLE";
    worst = 1;
  } else if (parsed.fail > 0) {
    status = "FAIL";
    worst = 1;
  } else {
    status = "PASS";
  }
  const p = parsed ? parsed.pass : 0;
  const f = parsed ? parsed.fail : 0;
  const d = parsed ? parsed.deferred : 0;
  totalPass += p;
  totalFail += f;
  totalDeferred += d;
  rows.push({ file, pass: p, fail: f, deferred: d, status, exitCode: r.status });
  console.log(`${status.padEnd(11)} ${file.padEnd(44)} pass=${p} fail=${f}${d ? ` deferred=${d}` : ""} exit=${r.status}`);
  if (status !== "PASS") {
    const tail = out.trim().split("\n").slice(-12).join("\n");
    console.log(`--- tail of ${file} ---\n${tail}\n--- end ---`);
  }
}

console.log("=".repeat(72));
console.log(`TOTAL pass=${totalPass} fail=${totalFail} deferred=${totalDeferred} files=${files.length}`);
if (totalFail === 0 && worst === 0) {
  console.log("ALL PROBES PASS");
} else {
  console.log("PROBES FAILED — see rows above");
}
process.exit(worst === 0 && totalFail === 0 ? 0 : 1);
