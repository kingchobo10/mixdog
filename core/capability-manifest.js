// Capability manifest — MuseBot v2.1 (설계 루프 F2).
//
// Fixed schema. Every field is always present: an absent value is an empty
// array or null, never omitted. A manifest missing a field FAILS validation.
// The same schema is emitted at all three seams (R2):
//   (a) "agents"       — session-sidebar-agents.ts agents reference
//   (b) "exec-route"   — run_exec / RouteProfile interpretation time
//   (c) "provider-auth"— normalizeCustomProviderConfig / ApiKeyStore time
// No new IPC. Emission happens post-normalize, once per interpretation.

export const MANIFEST_SCHEMA_VERSION = 1;

export const MANIFEST_SEAMS = ["agents", "exec-route", "provider-auth"];

export const MANIFEST_PROTOCOLS = [
  "openai-chat",
  "openai-responses",
  "anthropic",
];

// boundary.toolMode comes from exec/mod.rs ExecOptions.tool_mode.
// Only these two values exist; null means "not applicable at this seam".
// (DeepSeek 4-5차 Fix D.)
export const TOOL_MODES = ["full", "readonly"];

// "env" = key supplied through an environment variable (ApiKeyStore:
// env value wins over the stored value). "key" = stored key, "none" = no auth.
export const MANIFEST_AUTHS = ["key", "none", "env"];

// The 7 env vars ApiKeyStore reads (registry/keys.rs AGENT_PROVIDER_ENV).
export const AGENT_PROVIDER_ENV_VARS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "DEEPSEEK_API_KEY",
  "XAI_API_KEY",
  "OPENROUTER_API_KEY",
  "STEPFUN_API_KEY",
];

// The 9 shipped agents as of the v2.1 snapshot — REFERENCE ONLY.
// Role names MUST come from the src/agents/ directory names at emission
// time; the emitter must call agentsFromDirectoryListing(readdirSync(...))
// and pass the result in. Never assume the count is 9 (DeepSeek 4-5차
// Fix D, review #3): if the directory gains or loses a role, the manifest
// content changes and schemaVersion stays 1.
export const SHIPPED_AGENT_ROLES = [
  "advisor",
  "explore",
  "front-worker",
  "heavy-worker",
  "maintainer",
  "reviewer",
  "security",
  "worker",
  "writer",
];

// Validate a src/agents/ directory listing and return it as the roles /
// agents value. No count is assumed — 7, 9, or 12 names are all fine.
// Names must be non-empty unique strings.
export function agentsFromDirectoryListing(names) {
  if (!Array.isArray(names)) {
    throw new Error("agent directory listing must be an array");
  }
  const seen = new Set();
  for (const name of names) {
    if (typeof name !== "string" || name.trim() === "") {
      throw new Error("agent directory names must be non-empty strings");
    }
    if (seen.has(name)) {
      throw new Error(`duplicate agent directory name: ${name}`);
    }
    seen.add(name);
  }
  return [...names];
}

const MANIFEST_FIELDS = [
  "schemaVersion",
  "emittedAt",
  "seam",
  "deviceId",
  "capabilities",
  "providers",
  "roles",
  "boundary",
  "agents",
];

export function createManifest({
  seam,
  deviceId,
  capabilities = [],
  providers = [],
  roles = [],
  boundary,
  agents = [],
  emittedAt = new Date().toISOString(),
} = {}) {
  if (!MANIFEST_SEAMS.includes(seam)) {
    throw new Error(`unknown seam: ${String(seam)}`);
  }
  if (!deviceId || typeof deviceId !== "string") {
    throw new Error("deviceId is required");
  }
  // "Missing field FAILs" must be real (DeepSeek review #2, verified by
  // execution): boundary is REQUIRED. An absent toolMode is expressed by
  // passing toolMode: null explicitly — never by omitting boundary.
  if (boundary === undefined || boundary === null || typeof boundary !== "object") {
    throw new Error("boundary is required (pass toolMode: null explicitly when not applicable)");
  }
  if (!("toolMode" in boundary)) {
    throw new Error("boundary.toolMode is required (pass null explicitly when not applicable)");
  }
  if (boundary.toolMode !== null && !TOOL_MODES.includes(boundary.toolMode)) {
    throw new Error(`boundary.toolMode must be "full", "readonly", or null, got: ${String(boundary.toolMode)}`);
  }
  if (!Array.isArray(capabilities) || !Array.isArray(providers)
    || !Array.isArray(roles) || !Array.isArray(agents)) {
    throw new Error("capabilities, providers, roles and agents must be arrays");
  }
  for (const field of [capabilities, roles, agents]) {
    for (const el of field) {
      if (typeof el !== "string") {
        throw new Error("capabilities, roles and agents must contain only strings");
      }
    }
  }
  for (const p of providers) {
    if (!p || typeof p.id !== "string" || !p.id) {
      throw new Error("each provider needs a string id");
    }
    if (!MANIFEST_PROTOCOLS.includes(p.protocol)) {
      throw new Error(`provider ${p.id}: unknown protocol ${String(p.protocol)}`);
    }
    if (!MANIFEST_AUTHS.includes(p.auth)) {
      throw new Error(`provider ${p.id}: unknown auth ${String(p.auth)}`);
    }
    if (typeof p.baseUrlPresent !== "boolean") {
      throw new Error(`provider ${p.id}: baseUrlPresent must be boolean`);
    }
  }
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    emittedAt,
    seam,
    deviceId,
    capabilities: [...capabilities],
    providers: providers.map((p) => ({
      id: p.id,
      protocol: p.protocol,
      auth: p.auth,
      baseUrlPresent: p.baseUrlPresent,
    })),
    roles: [...roles],
    // Absent values are null / false, never omitted.
    boundary: {
      toolMode: boundary.toolMode ?? null,
      providerConfigPresent: Boolean(boundary.providerConfigPresent),
    },
    agents: [...agents],
  };
}

// Capabilities MuseBot actually advertises in v2.1 scope (R1):
// (i) model I/O via custom-* providers, (ii) one-shot routed exec,
// (iii) desktop display + dispatch via existing IPC.
// "All Mixdog features" is NOT claimed. Daemon session state is out of scope.
export const MUSEBOT_CAPABILITIES = [
  "model.io.custom-provider",
  "exec.routed-one-shot",
  "menu.display",
  "bot.create",
  "bot.list",
  "bot.status",
  "bot.stop",
  "child-session.start",
  "child-session.list",
  "child-session.retry-failed-only",
  "needs-you.list",
  "needs-you.decide",
  "schedule.create.time-based-only",
  "template.list",
  "memory.recall",
  // 내부 진행사항 감시 (v2.2 추가 지시) — 읽기 전용 스냅샷만. 모니터는
  // 아무것도 실행·쓰지 않는다. "monitor.*"는 감시(읽기) capability다.
  "monitor.snapshot",
  "monitor.work-queue",
  "monitor.child-sessions",
  "monitor.ci",
  "monitor.schedules",
];

export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") {
    return { valid: false, errors: ["manifest must be an object"] };
  }
  for (const field of MANIFEST_FIELDS) {
    if (!(field in manifest)) {
      errors.push(`missing field: ${field}`);
    }
  }
  if (errors.length > 0) return { valid: false, errors };
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${MANIFEST_SCHEMA_VERSION}`);
  }
  if (typeof manifest.emittedAt !== "string" || Number.isNaN(Date.parse(manifest.emittedAt))) {
    errors.push("emittedAt must be an ISO 8601 string");
  }
  if (!MANIFEST_SEAMS.includes(manifest.seam)) {
    errors.push(`unknown seam: ${String(manifest.seam)}`);
  }
  if (typeof manifest.deviceId !== "string" || !manifest.deviceId) {
    errors.push("deviceId must be a non-empty string");
  }
  for (const field of ["capabilities", "roles", "agents"]) {
    if (!Array.isArray(manifest[field])) {
      errors.push(`${field} must be an array`);
    } else {
      // Element types are part of the fixed schema (review #18).
      for (const el of manifest[field]) {
        if (typeof el !== "string") {
          errors.push(`${field} must contain only strings`);
          break;
        }
      }
    }
  }
  if (Array.isArray(manifest.providers)) {
    for (const p of manifest.providers) {
      if (!p || typeof p.id !== "string" || !p.id) errors.push("provider: missing id");
      if (!MANIFEST_PROTOCOLS.includes(p?.protocol)) errors.push(`provider ${p?.id}: bad protocol`);
      if (!MANIFEST_AUTHS.includes(p?.auth)) errors.push(`provider ${p?.id}: bad auth`);
      if (typeof p?.baseUrlPresent !== "boolean") errors.push(`provider ${p?.id}: bad baseUrlPresent`);
    }
  }
  if (!manifest.boundary || typeof manifest.boundary !== "object") {
    errors.push("boundary must be an object");
  } else {
    if (!("toolMode" in manifest.boundary)) errors.push("boundary.toolMode missing");
    else if (manifest.boundary.toolMode !== null
      && !TOOL_MODES.includes(manifest.boundary.toolMode)) {
      errors.push(`boundary.toolMode must be "full", "readonly", or null`);
    }
    if (typeof manifest.boundary.providerConfigPresent !== "boolean") {
      errors.push("boundary.providerConfigPresent must be boolean");
    }
  }
  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------- emit
// Manifest emit is a READ-ONLY SNAPSHOT (DeepSeek 4-5차 Fix C).
// Emitting writes NOTHING to ~/.mixdog/data and takes NO lock: the manifest
// is built in memory and handed to the existing IPC / session channel.
// There is no fs import in this file by design — the G2b test scans for it.
// A snapshot is a frozen copy of one interpretation moment (emittedAt
// marks the point in time); it is never a torn view of a concurrent writer
// because emit performs no write at all.
export function emitManifestSnapshot(manifest) {
  const check = validateManifest(manifest);
  if (!check.valid) {
    throw new Error(`refusing to emit an invalid manifest: ${check.errors.join("; ")}`);
  }
  return Object.freeze({
    ...manifest,
    capabilities: Object.freeze([...manifest.capabilities]),
    providers: Object.freeze(manifest.providers.map((p) => Object.freeze({ ...p }))),
    roles: Object.freeze([...manifest.roles]),
    boundary: Object.freeze({ ...manifest.boundary }),
    agents: Object.freeze([...manifest.agents]),
  });
}

// exec-route seam: values are the POST-override effective route — the route
// AFTER the menu override has been merged at exec route interpretation
// time (exec/run.rs + exec/route.rs validate_explicit_route()). The
// effective provider/model is what actually ran, not what the profile said.
export function manifestFromEffectiveRoute({
  deviceId,
  effectiveRoute,
  roles = [],
  toolMode = null,
  providerConfigPresent = false,
  capabilities = [],
} = {}) {
  if (!effectiveRoute || !effectiveRoute.provider || !effectiveRoute.model) {
    throw new Error("effectiveRoute with provider and model is required");
  }
  // Protocol/auth are known at exec time from the provider config — they
  // are required here, never defaulted, so a snapshot cannot invent them.
  if (!MANIFEST_PROTOCOLS.includes(effectiveRoute.protocol)) {
    throw new Error(`effectiveRoute.protocol must be one of ${MANIFEST_PROTOCOLS.join(", ")}`);
  }
  if (!MANIFEST_AUTHS.includes(effectiveRoute.auth)) {
    throw new Error(`effectiveRoute.auth must be one of ${MANIFEST_AUTHS.join(", ")}`);
  }
  return createManifest({
    seam: "exec-route",
    deviceId,
    capabilities,
    providers: [{
      id: effectiveRoute.provider,
      protocol: effectiveRoute.protocol,
      auth: effectiveRoute.auth,
      baseUrlPresent: Boolean(effectiveRoute.baseUrlPresent),
    }],
    roles: [...roles],
    boundary: { toolMode, providerConfigPresent },
    agents: [],
  });
}

// agents seam: values are the registry values AT EMIT TIME — the caller
// passes the current directory listing (agentsFromDirectoryListing) and
// the current provider registry. Nothing is cached from an earlier emit.
// B-15 fix: providerConfigPresent is caller-measured, never inferred.
// It used to be `providers.length > 0` — presence of providers in the
// array, not presence of an actual provider config. A non-empty providers
// list with no config (or vice versa) reported the wrong value. The
// caller passes providerConfigPresent explicitly (default false = "no
// config measured/present"); the providers array no longer decides it.
// Mirrors manifestFromEffectiveRoute, which already takes it explicitly.
export function agentsSnapshotFromRegistry({
  deviceId,
  registryAgents,
  providers = [],
  capabilities = [],
  providerConfigPresent = false,
} = {}) {
  const agents = agentsFromDirectoryListing(registryAgents);
  return createManifest({
    seam: "agents",
    deviceId,
    capabilities,
    providers,
    roles: agents,
    boundary: { toolMode: null, providerConfigPresent },
    agents,
  });
}
