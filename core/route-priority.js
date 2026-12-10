// Route priority — MuseBot v2.1 (설계 루프 F3 + DeepSeek 4-5차 Fix B).
//
// MERGE POINT (Fix B): the ONLY place a menu selection is merged with a
// route profile is exec route interpretation time — exec/run.rs +
// exec/route.rs validate_explicit_route(). The desktop NEVER merges: it
// passes the menu selection as explicit --provider/--model override args
// through IPC (buildDesktopOverride), and the CLI passes the same args as
// direct flags, so desktop and CLI use the same merge point. A call with
// no menu selection runs the profile as-is.
//
// Rules:
//   - A per-call provider/model selection from the menu beats the route
//     profile's lead for THAT CALL ONLY.
//   - If the profile has no lead, the menu selection becomes the lead.
//   - If the profile lead conflicts, the menu selection wins and the
//     profile lead is left untouched and recorded as "overridden" in the log.
//   - Non-lead roles ALWAYS come from the profile.
//   - The profile file is NEVER modified by the menu. This module takes a
//     parsed profile object and never writes it back.
//
// RouteProfile shape (exec/profile.rs):
//   { routes: { "<role>": { provider, model, effort?, fast? } },
//     leadFallback?: { provider, model, ... } }
// The "lead" route is the EXECUTING agent's own role route (DeepSeek
// review #10): routes[executingRole]. routes.lead / leadFallback are only
// fallbacks for profiles that spell the lead out literally.

import { SHIPPED_AGENT_ROLES } from "./capability-manifest.js";

// Desktop side: build the explicit override args from a menu selection.
// Takes ONLY the menu selection — no profile is read, no merge happens
// here. Returns { provider, model } or null (no selection). The override
// travels over IPC as explicit --provider/--model args to the exec merge
// point.
export function buildDesktopOverride(menuSelection) {
  if (menuSelection == null) return null;
  if (!menuSelection.provider || !menuSelection.model) {
    throw new Error("menu selection needs both provider and model");
  }
  return { provider: menuSelection.provider, model: menuSelection.model };
}

// Exec side ONLY: resolve the route for one exec call at route
// interpretation time (exec/run.rs + exec/route.rs validate_explicit_route()).
// menuSelection: the explicit override args from buildDesktopOverride, or
// null. profile: parsed RouteProfile object | null. NEVER mutated, never
// written. executingRole: the executing agent's role name (a shipped agent
// directory name); its route is the profile lead. The literal "lead" is
// also accepted as a pseudo-role meaning "the profile's designated lead
// route" (B-4 fix): a lead claim (token-guard B1) requires
// executingRole === "lead", and rejecting it here made the lead-claim
// path unreachable end-to-end through guardExecCall. "lead" resolves via
// routes.lead / leadFallback, never via a shipped agent directory.
export function resolveCallRoute({ menuSelection = null, profile = null, executingRole = null } = {}) {
  if (menuSelection != null) {
    if (!menuSelection.provider || !menuSelection.model) {
      throw new Error("menu selection needs both provider and model");
    }
  }
  if (executingRole != null && executingRole !== "lead" && !SHIPPED_AGENT_ROLES.includes(executingRole)) {
    throw new Error(`unknown executing role: ${executingRole} (must be a shipped agent directory name, or "lead")`);
  }
  const routes = profile?.routes && typeof profile.routes === "object" ? profile.routes : {};
  const profileLead = (executingRole ? routes[executingRole] : null)
    ?? routes.lead
    ?? profile?.leadFallback
    ?? null;
  if (profileLead && (!profileLead.provider || !profileLead.model)) {
    throw new Error("profile lead needs both provider and model");
  }

  if (menuSelection) {
    const overridden = profileLead
      ? { ...profileLead, overridden: true }
      : null;
    return {
      route: { provider: menuSelection.provider, model: menuSelection.model },
      leadSource: "menu",
      overriddenLead: overridden,
      log: profileLead
        ? `profile lead ${profileLead.provider}/${profileLead.model} overridden by menu selection for this call only`
        : "menu selection used as lead (profile has no lead)",
    };
  }
  if (profileLead) {
    return {
      route: { provider: profileLead.provider, model: profileLead.model },
      leadSource: "profile",
      overriddenLead: null,
      log: null,
    };
  }
  throw new Error("no route: neither menu selection nor profile lead is set");
}

// Non-lead roles always come from the profile. The menu cannot set them.
export function resolveRoleRoute(role, profile) {
  if (!SHIPPED_AGENT_ROLES.includes(role)) {
    throw new Error(`unknown role: ${role} (must be a shipped agent directory name)`);
  }
  if (profile == null) {
    throw new Error("profile is required for non-lead roles");
  }
  const routes = profile?.routes && typeof profile.routes === "object" ? profile.routes : {};
  const route = routes[role];
  if (!route) {
    throw new Error(`profile has no route for role: ${role}`);
  }
  if (!route.provider || !route.model) {
    throw new Error(`profile route for ${role} needs provider and model`);
  }
  return { provider: route.provider, model: route.model, effort: route.effort ?? null, fast: route.fast ?? null };
}
