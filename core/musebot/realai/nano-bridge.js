// P1 — real-call path: Mixdog core -> muse-approvald -> nano_gpt.py.
// MuseBot real-AI (v2 §8 P1, v3 §2.2, v4 §1.2).
//
// Flow (v3 model — daemon approves only, worker executes):
//   1. Build the approve request (run/task/role/model/prompt_hash/
//      fixture_hash/token_budget/nonce) and ask the daemon over its
//      Unix socket. No credential is ever in this request.
//   2. On APPROVED, spawn nano_gpt.py chat (prompt file, model,
//      --reasoning-effort high, --max-tokens 32000, --timeout 600).
//      The credential surrogate exchange happens inside nano_gpt.py at
//      the provider boundary; this process never holds the real key.
//   3. Parse the usage JSON from nano_gpt.py stdout
//      ({model, usage, chars, finish_reason}; usage.reasoning_tokens
//      present-or-null, S-1b). Latency L_call_process_ms is measured
//      spawn -> output flush/close (v2 D3, CLI startup included).
//
// On BLOCKED (daemon down, deny, nonce replay, chain mismatch) the call
// returns {status:"BLOCKED"} and NEVER falls back to a stub. A silent
// stub fallback would be a false integration report.
// Test-only hooks (inject* options) exist ONLY for the P5 failure
// matrix and are labelled in every log line they touch.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

export const NANO_GPT_DEFAULT = join(
  homedir(), "workspace", "custom-connectors", "custom.nano-gpt",
  "bin", "nano_gpt.py");
export const REASONING_EFFORT = "high";
export const MAX_TOKENS = 32000;
export const CLI_TIMEOUT_S = 600;

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function requestApproval({ socketPath, runId, taskId, round = 0,
  role, modelId, promptHash, fixtureHash, tokenBudget, requestedBy = "worker",
  timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = {
      op: "approve", run_id: runId, task_id: taskId, round, role,
      model_id: modelId, prompt_hash: promptHash, fixture_hash: fixtureHash,
      token_budget: tokenBudget, requested_by: requestedBy,
      nonce: randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""),
    };
    const sock = connect(socketPath);
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`approval daemon timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    let buf = "";
    sock.on("connect", () => sock.write(JSON.stringify(req) + "\n"));
    sock.on("data", (chunk) => {
      buf += chunk.toString();
      if (buf.endsWith("\n")) {
        clearTimeout(timer);
        try { resolve(JSON.parse(buf)); } catch (e) { reject(e); }
        sock.end();
      }
    });
    sock.on("error", (err) => { clearTimeout(timer); reject(err); });
  });
}

export function daemonStatus(socketPath, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const sock = connect(socketPath);
    const timer = setTimeout(() => { sock.destroy(); reject(new Error("status timeout")); }, timeoutMs);
    let buf = "";
    sock.on("connect", () => sock.write('{"op":"status"}\n'));
    sock.on("data", (chunk) => {
      buf += chunk.toString();
      if (buf.endsWith("\n")) {
        clearTimeout(timer);
        try { resolve(JSON.parse(buf)); } catch (e) { reject(e); }
        sock.end();
      }
    });
    sock.on("error", (err) => { clearTimeout(timer); reject(err); });
  });
}

// options.inject: { killAfterFirstByte: true } (F-4 transport kill),
//   { malformedUsage: true } (F-3: corrupt parsed usage, test-only),
//   spawnTimeoutMs (F-2: 1ms timeout kills the child before first byte).
export async function runRealCall({
  socketPath, runId, taskId, round = 0, role, modelId, promptText,
  fixtureHash, tokenBudget = 8000, workDir, callIndex = 0,
  nanoGptPy = process.env.NANO_GPT_PY || NANO_GPT_DEFAULT,
  spawnTimeoutMs = CLI_TIMEOUT_S * 1000, inject = null,
} = {}) {
  if (!promptText || typeof promptText !== "string") {
    throw new Error("promptText is required");
  }
  const promptHash = sha256Hex(promptText);
  const startedAt = new Date().toISOString();
  let approval;
  try {
    approval = await requestApproval({
      socketPath, runId, taskId, round, role, modelId, promptHash,
      fixtureHash, tokenBudget,
    });
  } catch (err) {
    return { status: "BLOCKED", code: "BLOCKED_DAEMON_UNREACHABLE",
             reason: `daemon unreachable: ${err.message}`,
             taskId, role, modelId, promptHash, startedAt };
  }
  if (!approval || approval.decision !== "APPROVED") {
    return { status: "BLOCKED", code: approval?.code || "BLOCKED_UNKNOWN",
             reason: approval?.reason || "daemon did not approve",
             taskId, role, modelId, promptHash, startedAt,
             policyVersion: approval?.policy_version ?? null };
  }
  const promptPath = join(workDir, `prompt-${taskId}-${callIndex}.md`);
  const outputPath = join(workDir, `output-${taskId}-${callIndex}.md`);
  await fs.mkdir(workDir, { recursive: true });
  await fs.writeFile(promptPath, promptText, "utf8");
  const spawnStarted = Date.now();
  const result = await new Promise((resolve) => {
    const child = spawn("python3", [
      nanoGptPy, "chat", "--prompt-file", promptPath,
      "--model", modelId, "--reasoning-effort", REASONING_EFFORT,
      "--max-tokens", String(MAX_TOKENS), "--timeout", String(CLI_TIMEOUT_S),
      "--output", outputPath,
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", firstByteSeen = false, killed = false;
    const killTimer = setTimeout(() => {
      killed = true;
      try { child.kill("SIGKILL"); } catch { /* already gone */ }
    }, spawnTimeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
      if (!firstByteSeen) {
        firstByteSeen = true;
        if (inject?.killAfterFirstByte) {
          killed = true;
          try { child.kill("SIGKILL"); } catch { /* already gone */ }
        }
      }
    });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (err) => {
      clearTimeout(killTimer);
      resolve({ spawnError: err.message, stdout, stderr, killed });
    });
    child.on("close", async (code) => {
      clearTimeout(killTimer);
      // L_call_process_ms: spawn -> output flush/close (v2 D3).
      const latencyMsCall = Date.now() - spawnStarted;
      let outputText = null;
      try { outputText = await fs.readFile(outputPath, "utf8"); } catch { /* no output */ }
      resolve({ code, stdout, stderr, killed, latencyMsCall, outputText });
    });
  });
  const latencyMsCall = result.latencyMsCall ?? (Date.now() - spawnStarted);
  if (result.spawnError || result.code !== 0 || result.killed) {
    return { status: "failed", code: "CALL_FAILED",
             reason: result.spawnError || `exit=${result.code} killed=${result.killed}`,
             stderrTail: (result.stderr || "").slice(-500),
             taskId, role, modelId, promptHash, approvalId: approval.approval_id,
             latencyMsCall, startedAt,
             injectPhase: result.killed
               ? (inject?.killAfterFirstByte ? "after_first_byte" : "before_spawn")
               : "after_output_flush" };
  }
  let usage = null, usageRaw = null;
  try {
    usageRaw = JSON.parse(result.stdout.trim());
    usage = usageRaw.usage ?? null;
  } catch {
    usage = null;
  }
  if (inject?.malformedUsage) usage = { total_tokens: "not-a-number" };
  return {
    status: "ok", taskId, role, modelId, promptHash,
    approvalId: approval.approval_id,
    policyVersion: approval.policy_version,
    latencyMsCall, startedAt,
    outputText: result.outputText, usage, usageRaw,
    finishReason: usageRaw?.finish_reason ?? null,
    modelReported: usageRaw?.model ?? null,
  };
}
