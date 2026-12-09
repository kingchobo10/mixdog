# DeepSeek freedom/intent audit — MuseBot v2.2 staging core

You are the CODING model. Muse planned and reviewed; you code and audit.
Audit the freedom bounds of MuseBot v2.2 (new JS core only, Mixdog core NOT executed here).

## Owner intent (must hold)
- MuseBot controls all Mixdog functions VIA instruction/convenience layer only.
- It does NOT replace core functions. Execution (coding, files, terminal, Git, routing, memory, token-saving) is by the Mixdog core.
- Default ON at install. Original Mixdog plugin-add keeps working; MuseBot is not a plugin and never touches loader/registry.
- Token-saving tech must still apply to every MuseBot instruction.
- Monitor watches all internal progress (queue/log, child sessions, CI, schedules, bot) as a READ-ONLY snapshot. It executes/writes nothing.

## Verdict rule
- Freedom too WIDE (can replace core / bypass guard / execute directly) = DESIGN ERROR.
- Freedom too NARROW (owner intent unreachable, e.g. legit lead call blocked) = DESIGN ERROR.
- Find holes with EXACT code-level evidence. No invented file paths. If you claim a hole, quote the function/line pattern that allows it and propose an exact code fix (function name + new check).

## Evidence (already executed by Muse, all PASS)
Freedom probe (21 checks, PASS 21 / FAIL 0):
- N1 default ON, 7 menus, 3 seams. N2 login window->auth->session->merged, no key material, no Tailscale. N3 one instruction -> split goal, plan children (parallel/sequential), retry-failed-only, advance after merge. N4 Needs You 4 kinds all decide. N5 6 templates, time scheduler, remote phone command with duplicate guard. N6 legit lead call passes guardExecCall. N7 menu override per-call only, profile object unmutated. N8 T6b excess = design-error, no data = not-measured.
- W1 no profile -> FAIL. W2 usage_log missing/false -> FAIL. W3 child claiming lead -> FAIL (B1). W4 non-lead backend change -> FAIL (B2). W5 auto-effort OFF/bypass flag -> FAIL (T3). W6 full parent context / manifest resend -> FAIL (T5). W7 monitor snapshot frozen, inputs unchanged, no execute/write exports. W8 plugin system untouched across all 15 core files. W9 orchestrator plans only, never executes. W10 role constants state convenience layer, execution by core.
- L1 manifest 3 seams, emit is frozen snapshot. L2 agents from directory listing, count never assumed. M1 patches 00-09 exist, patch 07 do-not-touch.

## Code facts to audit (from the actual files)
- guardExecCall(call): staticCheckExecCall(call) first, then resolveCallRoute, then requires call.usageLog === true (missing also FAILs). staticCheckExecCall: validateRouteProfile (T1), roleRoutes non-lead must match profile incl. effort/fast (T6a-1), checkAutoEffort (T3), checkChildContext (T5), checkMenuEffortFast (T2/T2b), checkLeadRelabel (B1: claimedLead only if executingRole === "lead"), checkProviderConfigBackend (B2: backend change only for lead role + menu override for this call; null executingRole = no F3 allowance).
- monitor.js: createMonitorSnapshot returns deepFreeze(snapshot); validateMonitorSnapshot checks deep freeze; monitor has no exec/write/run/spawn/poll exports; CI runs are caller-supplied arrays only (monitor does not fetch CI); CI failure does NOT auto-create a Needs You decision.
- plugin-preservation.js: MUSEBOT_IS_PLUGIN=false; assertPluginSystemUntouched requires ALL 15 core files and scans for 9 forbidden patterns + 8 bypass regexes; LIMITS admitted in design: regex scan is not AST parsing, indirect calls (function reference in a variable) cannot be caught; plugin loader/registry real paths were NOT mapped in the fork read (not invented); plugin-add verification is PC-ONLY.
- orchestrator.js: splitGoal/planChildSessions only group tasks; enqueue/retryFailedOnly/advanceAfterMerge only record state; bot pauses on PC-off with NO auto resume.
- Known admitted gaps (do NOT re-report as new unless you add a fix): plugin loader paths unmapped (PC-only), T6b usage_log real schema unconfirmed (cached/reasoning tokens are a guess, unknown *Tokens fields -> "partial"), CI record ingress path unconfirmed (PC-only), T5b child context sharing unconfirmed (PC-only).

## Your output
1. Numbered findings. Each: severity (critical/major/minor), hole or "no hole", exact evidence, exact proposed fix (code snippet or precise check to add, with function/file name).
2. If you find ZERO holes, say so explicitly and list the 3 strongest attacks you tried and why each failed.
3. Do NOT claim anything about the Mixdog original source, the PC install, or GitHub Actions — you have no evidence for those.
