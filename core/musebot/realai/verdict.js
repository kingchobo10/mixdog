// Verdict / label rules — MuseBot real-AI (v5 §5, v6 §5, v7 §2).
//
// Priority (v6/v7, overrides v5's FAIL-first order):
//   BLOCKED_P4 > FAIL > PASS
// A preflight hard fail wins even when fail_count > 0; the fail_count
// is preserved in the detail, but the final label is BLOCKED_P4 alone.
//
// Labels:
//   INTEGRATION_PASS           PARTIAL_PASS && real == required, stub 0
//   PARTIAL_INTEGRATION_PASS   1-2 stubs, or 0 < real < required
//   LOCAL_DETERMINISTIC        stub_count >= 3 (v2 C3)
//   FAIL                       fail_count > 0 (and no preflight block)
//   BLOCKED_P4                 preflight_hard_fail (env/preflight block)
import { requiredRealAiTasks } from "./fixtures.js";

export function decideVerdict({
  preflightHardFail = false, preflightDetail = null,
  failCount = 0, failures = [],
  realAiPassCount = 0, t4PartialPass = false, partialFailCount = 0,
  stubCount = 0, stubComponents = [], localDeterministicPass = false,
} = {}) {
  const required = requiredRealAiTasks().length; // T5/T9 in, T4 out (v6 §1)
  const partialPass = t4PartialPass && partialFailCount === 0;
  if (preflightHardFail) {
    return { verdict_code: "BLOCKED_P4", reason: preflightDetail || "preflight_hard_fail",
             fail_count: failCount, required_real_ai_count: required,
             real_ai_pass_count: realAiPassCount };
  }
  if (failCount > 0) {
    return { verdict_code: "FAIL", reason: `fail_count=${failCount}: ${failures.join("; ")}`,
             fail_count: failCount, required_real_ai_count: required,
             real_ai_pass_count: realAiPassCount };
  }
  if (stubCount >= 3) {
    return { verdict_code: "LOCAL_DETERMINISTIC", reason: `stub_count=${stubCount} >= 3`,
             fail_count: 0, required_real_ai_count: required,
             real_ai_pass_count: realAiPassCount };
  }
  if (partialPass && realAiPassCount === required && stubCount === 0) {
    return { verdict_code: "INTEGRATION_PASS", reason: "all required real-AI tasks pass",
             fail_count: 0, required_real_ai_count: required,
             real_ai_pass_count: realAiPassCount };
  }
  // 1-2 stubs (v2 C3): a run with all required real-AI tasks passing but
  // named stubs (e.g. VM monitor proxy, T4 worker stub) is PARTIAL, not
  // full integration and not a failure.
  if (partialPass && realAiPassCount > 0 && realAiPassCount <= required &&
      stubCount >= 0 && stubCount <= 2) {
    return { verdict_code: "PARTIAL_INTEGRATION_PASS",
             reason: stubCount > 0
               ? `real ${realAiPassCount}/${required}, stubs (${stubCount}): ${(stubComponents ?? []).join("; ")}`
               : `real ${realAiPassCount}/${required}`,
             fail_count: 0, required_real_ai_count: required,
             real_ai_pass_count: realAiPassCount };
  }
  if (realAiPassCount === 0 && localDeterministicPass) {
    return { verdict_code: "LOCAL_DETERMINISTIC", reason: "no real-AI pass; local only",
             fail_count: 0, required_real_ai_count: required,
             real_ai_pass_count: 0 };
  }
  return { verdict_code: "FAIL", reason: "no rule matched (partial gate or real count unsatisfied)",
           fail_count: failCount, required_real_ai_count: required,
           real_ai_pass_count: realAiPassCount };
}
