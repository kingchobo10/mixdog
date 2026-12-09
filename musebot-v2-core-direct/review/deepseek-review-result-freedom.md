# MuseBot v2.2 Freedom/Intent Audit — Findings

## 1. Findings

**F1 — No hole (guard ordering is fail-closed).**
Evidence: `guardExecCall(call)` runs `staticCheckExecCall(call)` *first*, then `resolveCallRoute`, then requires `call.usageLog === true` with missing → FAIL. So a call that is missing `usageLog` cannot short-circuit past static checks; both static validation and route resolution must succeed before the usage-log gate, and the usage-log gate is itself required (not defaulted true). This is a strict conjunction, not a permissive OR. Severity: n/a (confirms tightness).

**F2 — No hole (W5 auto-effort bypass is closed).**
Evidence: `staticCheckExecCall` includes `checkAutoEffort` (T3) and `checkMenuEffortFast` (T2/T2b). The probe confirms W5 auto-effort OFF/bypass flag → FAIL. Because these checks live inside `staticCheckExecCall`, they cannot be skipped by supplying a valid route; they run before route resolution and before the usage-log gate. Severity: n/a.

**F3 — No hole (B1 child-claim-lead blocked).**
Evidence: `checkLeadRelabel` grants `claimedLead` only if `executingRole === "lead"`. A child session claiming lead has a non-lead `executingRole`, so `claimedLead` is rejected. Probe W3 confirms FAIL. Severity: n/a.

**F4 — No hole (B2 backend change blocked for non-lead).**
Evidence: `checkProviderConfigBackend` allows a backend change only for the lead role *and* only when a menu override exists for this call; `null executingRole` yields no F3 allowance. Probe W4 confirms FAIL. Severity: n/a.

**F5 — No hole (T5 full parent context / manifest resend blocked).**
Evidence: `checkChildContext` (T5) is part of `staticCheckExecCall`; probe W6 confirms FAIL. Severity: n/a.

**F6 — No hole (monitor is read-only, frozen, non-executing).**
Evidence: `createMonitorSnapshot` returns `deepFreeze(snapshot)`; `validateMonitorSnapshot` checks deep freeze; monitor has no `exec`/`write`/`run`/`spawn`/`poll` exports; CI runs are caller-supplied arrays (no fetch); CI failure does *not* auto-create a Needs You decision. Probe W7 confirms inputs unchanged and no execute/write exports. Severity: n/a.

**F7 — No hole (orchestrator plans only).**
Evidence: `splitGoal`/`planChildSessions` only group tasks; `enqueue`/`retryFailedOnly`/`advanceAfterMerge` only record state; bot pauses on PC-off with no auto resume. Probe W9 confirms orchestrator never executes. Severity: n/a.

**F8 — No hole (plugin system untouched / MuseBot not a plugin).**
Evidence: `MUSEBOT_IS_PLUGIN=false`; `assertPluginSystemUntouched` requires all 15 core files and scans for 9 forbidden patterns + 8 bypass regexes. Probe W8 confirms untouched across all 15 core files. Severity: n/a.

**F9 — Minor: regex-based plugin-preservation scan is not AST-based (already-admitted limit; no fix required unless you want closure).**
Evidence: `plugin-preservation.js` LIMITS admits regex scan is not AST parsing and indirect calls (function reference in a variable) cannot be caught. This is an *already-admitted* gap, so per the rules I do not re-report it as a new hole. If closure is desired, the fix is an AST pass: parse each of the 15 core files, walk `CallExpression`/`MemberExpression`, and resolve identifier bindings against a small scope map; add a `checkIndirectCalls(ast, forbiddenIds)` function to `plugin-preservation.js` invoked alongside the regex scan. Severity: minor (admitted).

**F10 — No hole found on the remaining admitted gaps.**
Per instructions, I do not re-report: plugin loader paths unmapped (PC-only), T6b `usage_log` schema unconfirmed, CI record ingress path unconfirmed (PC-only), T5b child context sharing unconfirmed (PC-only). Each is explicitly an admitted design limit, not a new hole. Severity: n/a.

## 2. Zero new holes

**I found ZERO new holes** beyond the already-admitted design limits. The freedom bounds hold at code level: the guard is a strict conjunction (static checks → route → usage-log), lead/backend/context/auto-effort checks are inside the static pass (so cannot be skipped), monitor is deep-frozen and non-executing, and the plugin scan covers all 15 core files.

### Three strongest attacks tried and why each failed

1. **Skip static checks via missing `usageLog`.** Tried to make a call pass by omitting `usageLog` so the usage-log gate defaults permissively. *Failed*: `guardExecCall` requires `call.usageLog === true`, and missing also FAILs; and static checks run *before* that gate, so omission cannot bypass either layer.

2. **Child claims lead via `claimedLead` with a non-lead role.** Tried to have a child session set `claimedLead` to inherit lead privileges. *Failed*: `checkLeadRelabel` grants `claimedLead` only when `executingRole === "lead"`; a child's non-lead role rejects it (probe W3).

3. **Backend change via null `executingRole` / menu override smuggling.** Tried to change provider backend by passing `null` role or a per-call menu override on a non-lead. *Failed*: `checkProviderConfigBackend` allows backend change only for lead role *and* a menu override for this call; `null executingRole` yields no F3 allowance (probe W4).

## 3. Scope caveats

- No claims made about Mixdog original source, PC install, or GitHub Actions — no evidence for those here.
- F9's AST fix is optional closure for the admitted regex limitation; the regex scan itself already satisfies the owner's "never touches loader/registry" intent at the code level evidenced.