# DeepSeek 코드 리뷰 요청 — MuseBot v2.1 새 JS 코어 (1회)

당신은 코드 리뷰어다. 아래는 믹스독(Mixdog) 코어에 직접 붙일 MuseBot v2.1의 새로 쓴 JS 코어 전문이다.
설계 문서가 아니라 코드 자체를 대조해서 리뷰해라. 추측이 아니라 코드에 근거한 지적만 해라.

## 설계 v2.1 핵심 규칙 (이 규칙 위반이 곧 결함이다)
1. 기본값 ON: config 기본값은 enabled:true. 설치하면 로그인·메뉴 7개·기능 목록 3개가 바로 동작한다. OFF를 기본으로 두는 코드는 결함이다.
2. 범위: (i) custom-* 제공자 경유 모델 I/O, (ii) mixdogd exec 라우팅 일회성 실행, (iii) 데스크톱 표시 + 기존 IPC 디스패치. '모든 기능 제어' 주장은 결함이다.
3. F1 단일 작성자 가드: ~/.mixdog/data/.musebot-write.lock 자문 잠금, 이미 잠기면 fail-fast('another Mixdog writer is running'), 재시도·조용한 덮어쓰기·stale 자동제거 없음.
4. F2 Manifest 고정 스키마: {schemaVersion:1, emittedAt, seam:'agents'|'exec-route'|'provider-auth', deviceId, capabilities:[], providers:[{id, protocol, auth, baseUrlPresent}], roles:[], boundary:{toolMode, providerConfigPresent}, agents:[]}. 해당 없는 필드는 빈 배열/null, 생략 금지. 누락 시 검증 FAIL이어야 한다.
5. F3 우선순위: 메뉴의 호출당 provider/model 선택이 해당 호출의 profile lead를 이긴다. profile 파일은 절대 수정하지 않는다. lead 외 역할은 항상 profile에서.
6. 저장소: SQLite ~/.mixdog/data. PostgreSQL/pgvector는 전면 제외. 기억은 memory/recall 도구 + Cycle 1 요약.
7. 제외: 주식, GPT 웹 자동화, Tailscale, 플러그인, 클라우드, 모델 역할 표, API 입력칸 신규 작성, 봇 협업, 조건 기반 트리거 3개, ACP 프리셋 변경, 스케줄 무catch-up(PC 꺼진 시간은 missed 로그, 자동 재개 없음).
8. 보안: API 키·토큰 하드코딩 금지, 저장 시 권한 600, 토큰·키는 어떤 로그·manifest·파일에도 남기지 않는다.
9. PC 꺼지면 멈춤. 자동 재개·자동 catch-up이 있으면 결함이다.

## 리뷰 방식
- 각 지적은 번호, 심각도(치명/중요/경미), 파일명+함수명, 코드 근거(인용), 왜 결함인지, 고치는 방법을 적어라.
- 실제로 실행해볼 수 있는 반례(실패하는 입력)가 있으면 같이 적어라. 없는 지적은 '추측'이라고 밝혀라.
- 규칙을 지키고 있는 부분은 칭찬하지 말고, 결함만 나열해라. 결함이 없으면 '결함 없음'이라고만 적어라.
- 한국어 반말이 아니라, 기술 리뷰 문체(존댓말)로 적어라.

## 파일: core/index.js
```js
// MuseBot v2.1 — single entry point and single settings toggle.
//
// CORRECTED 2026-12-10 (user correction): new features default ON, not OFF.
// MuseBot fuses with Mixdog. Once installed, it is ON immediately:
// login, the 7 menus, and the 3 capability-manifest seams work at once.
// There is NO code path that defaults MuseBot to OFF, and no OFF-state
// test exists. A user can still switch it off in settings, but OFF is a
// deliberate user action, never the default.
//
// Settings location (single place): the MuseBot settings section
// (SettingsSection "musebot", see patches/02-menu-7.patch.md).

export const BASE_COMMIT = "4f516f0e"; // mixdog baseline, v1.5.4
export const MUSEBOT_VERSION = "2.1.0";

// Default config. enabled: true — ON at install.
export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  maxConcurrentChildSessions: 4,
});

export function createConfig(overrides = {}) {
  return { ...DEFAULT_CONFIG, ...overrides };
}

export function isEnabled(config = DEFAULT_CONFIG) {
  return config.enabled === true;
}

// The three integration seams (R2/F2). All three are live whenever
// MuseBot is enabled — which, by default, is immediately at install.
export const INTEGRATION_SEAMS = ["agents", "exec-route", "provider-auth"];

export const MENU_ITEMS_7 = [
  "musebot",
  "needs-you",
  "templates",
  "schedule-trigger",
  "work-queue-log",
  "model-select-this-task",
  "api-input-provider-settings-link",
];

export * from "./muse-login.js";
export * from "./capability-manifest.js";
export * from "./remote-command.js";
export * from "./orchestrator.js";
export * from "./needs-you.js";
export * from "./templates.js";
export * from "./scheduler.js";
export * from "./storage.js";
export * from "./single-writer-lock.js";
export * from "./route-priority.js";

```

## 파일: core/muse-login.js
```js
// Muse direct login — MuseBot v2.1, modification point (a).
//
// One Muse login window + one auth hook. No Tailscale, no SSH, no
// `mixdogd exec` bypass. The Muse login is independent of Mixdog's OAuth
// stack (mixdog-ai/src/oauth/ + src/accounts/): to Mixdog, MuseBot is
// visible only as an API key / custom-* provider, never as an OAuth account.
//
// Token rules: a token supplied through the official login flow is stored
// by the caller through the existing secret channel
// (apps/desktop/src/main/session-secrets.ts / secret-requests.ts) with
// mode 0600. It is NEVER written to logs, manifests, or any file this
// module touches. This module never sees a raw token value.

import { randomUUID, createHash } from "node:crypto";

export function createDeviceId() {
  return randomUUID();
}

export function deviceFingerprint({ deviceId, deviceName, platform }) {
  if (!deviceId || !deviceName || !platform) {
    throw new Error("deviceId, deviceName and platform are required");
  }
  return createHash("sha256")
    .update([deviceId, deviceName, platform].join("|"))
    .digest("hex")
    .slice(0, 32);
}

// Login window state machine. Exactly one window.
// idle -> showing -> authenticating -> logged-in | failed -> idle
export const LOGIN_STATES = ["idle", "showing", "authenticating", "logged-in", "failed"];

export function createLoginWindow() {
  return { state: "idle", shownAt: null, failedReason: null };
}

export function showLoginWindow(window) {
  if (!window || window.state !== "idle") {
    throw new Error("login window can only be shown from idle");
  }
  return { ...window, state: "showing", shownAt: new Date().toISOString(), failedReason: null };
}

export function beginAuthentication(window) {
  if (!window || window.state !== "showing") {
    throw new Error("authentication can only begin from a shown login window");
  }
  return { ...window, state: "authenticating" };
}

export function createLoginSession({ accountId, deviceId, deviceName, platform }) {
  if (!accountId) throw new Error("accountId is required");
  return {
    accountId,
    deviceId,
    deviceName,
    platform,
    fingerprint: deviceFingerprint({ deviceId, deviceName, platform }),
    loggedInAt: new Date().toISOString(),
    // Login alone does not prove Mixdog is merged. The core must send a
    // capability manifest (capability-manifest.js) so Muse learns that
    // this device is a MuseBot-controlled Mixdog device.
    knowsMixdogMerged: false,
    // No Tailscale anywhere in v2.1. This field exists so a reviewer can
    // grep for it: any truthy value is a defect.
    tailscaleUsed: false,
  };
}

export function markLoginFailed(window, reason) {
  if (!window) throw new Error("login window is required");
  if (!reason) throw new Error("a failure reason is required");
  // Failure records the reason only. No credential, token, or key material
  // is ever recorded here.
  return { ...window, state: "failed", failedReason: reason };
}

export function markMixdogMerged(session, manifest) {
  if (!manifest || !Array.isArray(manifest.capabilities)) {
    throw new Error("a valid capability manifest is required");
  }
  return { ...session, knowsMixdogMerged: true, manifestSchemaVersion: manifest.schemaVersion };
}

// Guard used by tests and by the auth hook: a session that claims a
// Tailscale transport, or that carries any key material, is rejected.
// Only key NAMES are scanned (a bare "token"/"apiKey"/... key means a value
// is being carried); prose values are not scanned, so this cannot false-hit
// on a description string.
export function assertLoginClean(session) {
  if (!session || typeof session !== "object") {
    throw new Error("session is required");
  }
  if (session.tailscaleUsed) {
    throw new Error("Tailscale must not be used for Muse login (v2.1)");
  }
  const keys = Object.keys(session);
  for (const bad of ["apiKey", "api_key", "token", "secret", "password"]) {
    if (keys.includes(bad)) {
      throw new Error(`login session must not carry key material (${bad})`);
    }
  }
  return true;
}

```

## 파일: core/capability-manifest.js
```js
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

// The 9 shipped agents — role names MUST come from the src/agents/
// directory names, never hard-coded elsewhere. This list is the v2.1
// snapshot of that directory; the emitter must read the directory at
// emission time and FAIL if it differs.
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
  boundary = {},
  agents = [],
  emittedAt = new Date().toISOString(),
} = {}) {
  if (!MANIFEST_SEAMS.includes(seam)) {
    throw new Error(`unknown seam: ${String(seam)}`);
  }
  if (!deviceId || typeof deviceId !== "string") {
    throw new Error("deviceId is required");
  }
  if (!Array.isArray(capabilities) || !Array.isArray(providers)
    || !Array.isArray(roles) || !Array.isArray(agents)) {
    throw new Error("capabilities, providers, roles and agents must be arrays");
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
  for (const field of ["capabilities", "providers", "roles", "agents"]) {
    if (!Array.isArray(manifest[field])) {
      errors.push(`${field} must be an array`);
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
    if (typeof manifest.boundary.providerConfigPresent !== "boolean") {
      errors.push("boundary.providerConfigPresent must be boolean");
    }
  }
  return { valid: errors.length === 0, errors };
}

```

## 파일: core/remote-command.js
```js
// Remote command flow — MuseBot v2.1.
// Phone Muse -> Muse cloud -> PC identified by account + device fingerprint
// -> Mixdog on that PC. The phone never talks to the PC directly.
// Idempotency: the same command id must not run twice.

import { randomUUID } from "node:crypto";

export function createCommand({ accountId, deviceId, text, origin = "phone-muse" }) {
  if (!accountId || !deviceId || !text) {
    throw new Error("accountId, deviceId and text are required");
  }
  return {
    id: randomUUID(),
    accountId,
    deviceId,
    origin,
    text,
    createdAt: new Date().toISOString(),
    status: "queued",
  };
}

export function routeCommand(command, devices) {
  const device = (devices || []).find(
    (d) => d.accountId === command.accountId && d.deviceId === command.deviceId
  );
  if (!device) {
    return { routed: false, reason: "no logged-in Mixdog device matches this account and device" };
  }
  if (!device.online) {
    return { routed: false, reason: "device is offline (PC off or asleep)" };
  }
  return { routed: true, device };
}

export function markCommand(command, status) {
  const allowed = ["queued", "running", "done", "failed", "blocked-needs-you"];
  if (!allowed.includes(status)) throw new Error(`unknown status: ${status}`);
  return { ...command, status };
}

// Idempotency registry: a command id already seen is a duplicate and must
// not run again. The registry is in-memory per process; persistence of
// executed ids is the SQLite store's job (storage.js).
export function createSeenRegistry() {
  return new Set();
}

export function checkDuplicate(registry, commandId) {
  if (!registry || !(registry instanceof Set)) {
    throw new Error("a seen-registry Set is required");
  }
  if (registry.has(commandId)) return true;
  registry.add(commandId);
  return false;
}

```

## 파일: core/orchestrator.js
```js
// Resident bot + child-session orchestration — MuseBot v2.1.
//
// A bot owns a goal, not a single task. It keeps going until the PR is
// merged, or until the user tells it to stop. If the PC is off, it stops:
// status becomes "paused-pc-off" and there is NO automatic resume —
// resuming requires an explicit user action (resumeBot).
//
// Child sessions: different files run in parallel, the same file runs in
// sequence. Only failed children are retried. Concurrency cap: the spec
// leaves the number open ("PC 사양·토큰 비용 보고 정할 것"); the default
// cap is 4 and MUST be set explicitly at bot creation so the choice is
// visible, not silent.

import { randomUUID } from "node:crypto";

export const DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS = 4;

export function createBot({ goal, template = null, maxConcurrentChildSessions = DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS }) {
  if (!goal) throw new Error("goal is required");
  if (!Number.isInteger(maxConcurrentChildSessions) || maxConcurrentChildSessions < 1) {
    throw new Error("maxConcurrentChildSessions must be a positive integer");
  }
  return {
    id: randomUUID(),
    goal,
    template,
    status: "active",
    isPrivateByDefault: true,
    maxConcurrentChildSessions,
    createdAt: new Date().toISOString(),
    lastActivityAt: null,
    childSessions: [],
  };
}

// The split itself is done by the orchestrator model in the real system.
// This enforces the shape: a goal becomes a list of sub-tasks.
export function splitGoal(goal) {
  if (!goal) throw new Error("goal is required");
  return [{ id: randomUUID(), title: goal, files: [], status: "planned" }];
}

// Rule from the spec: different files run in parallel, the same file runs
// in sequence. This function only groups; it does not run anything.
export function planChildSessions(subTasks) {
  const parallel = [];
  const sequential = [];
  const seenFiles = new Set();
  for (const task of subTasks || []) {
    const files = task.files || [];
    const clash = files.some((f) => seenFiles.has(f));
    if (clash) sequential.push(task);
    else parallel.push(task);
    files.forEach((f) => seenFiles.add(f));
  }
  return { parallel, sequential };
}

// Enforce the concurrency cap: at most `cap` sessions run at once, the
// rest wait in a queue. Returns { running, queued }.
export function enqueueChildSessions(subTasks, cap = DEFAULT_MAX_CONCURRENT_CHILD_SESSIONS) {
  if (!Number.isInteger(cap) || cap < 1) {
    throw new Error("cap must be a positive integer");
  }
  const { parallel, sequential } = planChildSessions(subTasks);
  const ordered = [...parallel, ...sequential];
  return {
    running: ordered.slice(0, cap),
    queued: ordered.slice(cap),
  };
}

export function retryFailedOnly(sessions) {
  return (sessions || []).filter((s) => s.status === "failed");
}

export function stopBot(bot) {
  return { ...bot, status: "stopped", lastActivityAt: new Date().toISOString() };
}

// PC off / asleep: the bot stops and records it. No auto-resume.
export function markPcOff(bot) {
  return {
    ...bot,
    status: "paused-pc-off",
    lastActivityAt: new Date().toISOString(),
    autoResume: false,
  };
}

// Resume is an explicit user action only. A bot in "paused-pc-off" cannot
// resume itself, and markPcOff never sets a timer or a catch-up.
export function resumeBot(bot, { byUser = false } = {}) {
  if (!byUser) {
    throw new Error("resuming a bot requires an explicit user action");
  }
  if (bot.status !== "paused-pc-off" && bot.status !== "stopped") {
    throw new Error(`cannot resume a bot in status: ${bot.status}`);
  }
  return { ...bot, status: "active", lastActivityAt: new Date().toISOString() };
}

// After a PR merges, the bot advances to the next sub-goal. The merge link
// is recorded; without a merged PR the bot does not advance.
export function advanceAfterMerge(bot, { prUrl, nextGoal = null }) {
  if (!prUrl) throw new Error("prUrl is required to advance after a merge");
  return {
    ...bot,
    goal: nextGoal ?? bot.goal,
    lastActivityAt: new Date().toISOString(),
    lastMergedPr: prUrl,
  };
}

// One child session's display record: status, PR link, test result.
export function childSessionRecord({ id, title, status, prUrl = null, testResult = null }) {
  const allowed = ["planned", "working", "reviewing", "done", "failed"];
  if (!allowed.includes(status)) throw new Error(`unknown child status: ${status}`);
  return { id: id ?? randomUUID(), title, status, prUrl, testResult };
}

```

## 파일: core/needs-you.js
```js
// Needs You inbox — MuseBot v2.1.
// Four kinds, one click each. Empty means empty; do not hide it.

export const NEEDS_YOU_KINDS = [
  "decisions",
  "pr-review-merge",
  "permission-requests",
  "reports-fyis",
];

export const EMPTY_INBOX_MESSAGE = "지금 결정할 것이 없어요";

export function createInbox() {
  return { decisions: [], "pr-review-merge": [], "permission-requests": [], "reports-fyis": [] };
}

export function addItem(inbox, kind, item) {
  if (!NEEDS_YOU_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  if (!item || !item.id) throw new Error("item needs an id");
  return { ...inbox, [kind]: [...inbox[kind], { ...item, status: "open" }] };
}

// One click, one decision. An already-decided item cannot be decided again.
export function decide(inbox, kind, itemId, choice) {
  if (!NEEDS_YOU_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  if (choice === undefined || choice === null || choice === "") {
    throw new Error("a choice is required");
  }
  const items = inbox[kind];
  const target = items.find((i) => i.id === itemId);
  if (!target) throw new Error(`no such item: ${itemId}`);
  if (target.status !== "open") {
    throw new Error(`item ${itemId} was already decided (${target.status})`);
  }
  return {
    ...inbox,
    [kind]: items.map((i) =>
      i.id === itemId ? { ...i, status: "decided", choice, decidedAt: new Date().toISOString() } : i
    ),
  };
}

// PR review·merge: merge or close. Closing a merged PR is rejected.
export function decidePr(inbox, itemId, action) {
  if (!["merge", "close"].includes(action)) {
    throw new Error(`unknown PR action: ${action}`);
  }
  const target = inbox["pr-review-merge"].find((i) => i.id === itemId);
  if (!target) throw new Error(`no such PR item: ${itemId}`);
  if (target.status !== "open") throw new Error(`PR item ${itemId} was already decided`);
  if (target.status === "merged" && action === "close") {
    throw new Error("a merged PR cannot be closed");
  }
  return decide(inbox, "pr-review-merge", itemId, action);
}

// Permission requests: allow or deny, one click.
export function decidePermission(inbox, itemId, allow) {
  if (typeof allow !== "boolean") throw new Error("allow must be a boolean");
  return decide(inbox, "permission-requests", itemId, allow ? "allow" : "deny");
}

// Reports·FYIs: mark read.
export function markReportRead(inbox, itemId) {
  return decide(inbox, "reports-fyis", itemId, "read");
}

export function openItems(inbox, kind) {
  if (!NEEDS_YOU_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  return inbox[kind].filter((i) => i.status === "open");
}

export function isEmpty(inbox) {
  return NEEDS_YOU_KINDS.every((k) => openItems(inbox, k).length === 0);
}

export function emptyMessage(inbox) {
  return isEmpty(inbox) ? EMPTY_INBOX_MESSAGE : null;
}

```

## 파일: core/templates.js
```js
// Templates (6) — MuseBot v2.1.
// Prompt / playbook level only. Each template carries its input, output
// and environment spec, so a template can be checked (T1–T6) before it runs.
// No bot collaboration template: bot-to-bot handoff is excluded in v2.1.

export const TEMPLATES = [
  {
    id: "software-factory",
    name: "Software Factory",
    does: "Find backlog items and make small PRs, one at a time.",
    input: "backlog source + item filter",
    output: "one small PR per item, with tests",
    environment: "repo checkout + CI",
  },
  {
    id: "android-engineer",
    name: "Android Engineer",
    does: "Take a Kotlin feature through tests to an internal test build.",
    input: "feature description + target module",
    output: "Kotlin implementation + tests + internal test build",
    environment: "Android SDK + Gradle",
  },
  {
    id: "chief-of-staff",
    name: "Chief of Staff",
    does: "Watch a channel, delegate work, track it to completion.",
    input: "channel + delegation rules",
    output: "delegated tasks + completion tracking",
    environment: "channel access (read-only watch)",
  },
  {
    id: "latency-optimizer",
    name: "Latency Optimizer",
    does: "Find the slowest endpoint/job/query, fix the worst one weekly, with before/after measurement in the PR.",
    input: "latency data source + weekly schedule",
    output: "PR fixing the single worst item, with before/after numbers",
    environment: "metrics access + repo checkout",
  },
  {
    id: "product-engineer",
    name: "Product Engineer",
    does: "Take a ticket through implementation, tests and PR review.",
    input: "ticket id + acceptance criteria",
    output: "implementation + tests + reviewed PR",
    environment: "repo checkout + CI",
  },
  {
    id: "qa-engineer",
    name: "QA Engineer",
    does: "Test each PR in a real browser and report video evidence with pass/fail.",
    input: "PR url + test scenarios",
    output: "pass/fail report + video evidence",
    environment: "real browser + PR preview deployment",
  },
];

export function getTemplate(id) {
  return TEMPLATES.find((t) => t.id === id) || null;
}

export function listTemplates() {
  return TEMPLATES.map((t) => ({ id: t.id, name: t.name, does: t.does }));
}

// A template is usable only when input, output and environment are all
// specified (T1–T6 check this before any run).
export function validateTemplateSpec(template) {
  const errors = [];
  if (!template) return { valid: false, errors: ["template is required"] };
  for (const field of ["input", "output", "environment"]) {
    if (!template[field] || typeof template[field] !== "string") {
      errors.push(`template ${template.id}: missing ${field} spec`);
    }
  }
  return { valid: errors.length === 0, errors };
}

```

## 파일: core/scheduler.js
```js
// Schedule / trigger — MuseBot v2.1.
//
// TIME-BASED ONLY. Condition-based triggers (CI failure, Slack issue,
// Linear blocked ticket) are DEFERRED in v2.1: createConditionTrigger()
// refuses, and the test suite marks S3 as DEFERRED, not passed.
//
// NO CATCH-UP: a schedule whose time passed while the PC was off is
// recorded as "missed" in the log and is NEVER run automatically after
// restart. The user re-runs it by hand if they still want it.

import { randomUUID } from "node:crypto";

export const DEFERRED_CONDITION_TRIGGERS = [
  "ci-failure",
  "slack-issue",
  "linear-blocked-ticket",
];

export function createSchedule({ time, task, enabled = true }) {
  if (!time || !task) throw new Error("time and task are required");
  if (typeof time !== "string" || !/^\d{2}:\d{2}$/.test(time)) {
    throw new Error("time must be HH:MM");
  }
  return {
    id: randomUUID(),
    time,
    task,
    enabled,
    createdAt: new Date().toISOString(),
    lastRunAt: null,
    missedRuns: [],
  };
}

export function shouldRun(schedule, nowHHMM) {
  if (!schedule.enabled) return false;
  return schedule.time === nowHHMM;
}

// Which enabled schedules are due at `now` (HH:MM, same-day check).
export function dueSchedules(schedules, nowHHMM) {
  return (schedules || []).filter((s) => shouldRun(s, nowHHMM));
}

// Missed-run detection: schedules whose time fell between lastCheck and
// now (PC was off / scheduler was down) are MISSED, not queued.
// Returns the schedules annotated with a missed-run log entry; nothing is
// executed. Callers must present the missed entries in the schedule log.
export function detectMissedRuns(schedules, lastCheckHHMM, nowHHMM) {
  const missed = [];
  for (const s of schedules || []) {
    if (!s.enabled) continue;
    if (s.time > lastCheckHHMM && s.time <= nowHHMM) {
      missed.push({
        ...s,
        missedRuns: [
          ...(s.missedRuns || []),
          { scheduledTime: s.time, detectedAt: new Date().toISOString(), action: "missed — no catch-up" },
        ],
      });
    }
  }
  return missed;
}

// Condition-based triggers are deferred in v2.1. Refusing loudly is
// better than silently creating a trigger that can never fire.
export function createConditionTrigger({ condition, task } = {}) {
  throw new Error(
    `condition-based triggers are deferred in v2.1 (condition: ${condition ?? "?"}, task: ${task ?? "?"}). ` +
    `Deferred conditions: ${DEFERRED_CONDITION_TRIGGERS.join(", ")}.`
  );
}

export function deleteSchedule(schedules, id) {
  const next = (schedules || []).filter((s) => s.id !== id);
  if (next.length === (schedules || []).length) {
    throw new Error(`no such schedule: ${id}`);
  }
  return next;
}

```

## 파일: core/storage.js
```js
// Storage — MuseBot v2.1.
//
// CORRECTED (design loop §1-4): the store is SQLite under ~/.mixdog/data,
// NOT PostgreSQL + pgvector. The v2 spec §5 claim of "local PostgreSQL +
// pgvector long-term memory" is deleted. `Migrate` in the CLI means SQLite
// schema migration.
//
//   data dir: MIXDOG_DATA_DIR || (MIXDOG_HOME || ~/.mixdog)/data
//             (mixdog-store/src/paths.rs; default ~/.mixdog/data)
//
// MuseBot state lives in the SAME SQLite database (new tables only —
// `musebot_bots`, `musebot_child_sessions`, `musebot_needs_you`,
// `musebot_schedules`, `musebot_runs`). No existing table is altered.
// This JS module does NOT open SQLite itself (no driver is bundled here);
// it owns the paths, the DDL, and the guards. The Rust side
// (mixdog-store) executes the DDL — see patches/06-sqlite-storage.patch.md.
//
// Memory: the `memory` / `recall` tools + Cycle 1 summary
// (docs/memory-cycles.md, default 10-minute interval). Standing memory is
// managed directly with the `memory` tool; `recall` searches it.
// There is no separate vector store in v2.1.
//
// Space link: the space shows a SCREEN ONLY. Until the PC engine is
// connected, PC work only accumulates in the queue (spaceQueue). No work
// is executed from the space side.

import { join } from "node:path";
import { homedir } from "node:os";
import { defaultDataDir } from "./single-writer-lock.js";

export const MUSEBOT_TABLES = [
  "musebot_bots",
  "musebot_child_sessions",
  "musebot_needs_you",
  "musebot_schedules",
  "musebot_runs",
];

export const MUSEBOT_SQLITE_DDL = `
-- MuseBot v2.1 tables. New tables only; no existing Mixdog table is altered.
CREATE TABLE IF NOT EXISTS musebot_bots (
  id TEXT PRIMARY KEY,
  goal TEXT NOT NULL,
  template TEXT,
  status TEXT NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_activity_at TEXT
);
CREATE TABLE IF NOT EXISTS musebot_child_sessions (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES musebot_bots(id),
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  pr_url TEXT,
  test_result TEXT
);
CREATE TABLE IF NOT EXISTS musebot_needs_you (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS musebot_schedules (
  id TEXT PRIMARY KEY,
  time TEXT NOT NULL,
  task TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  missed_runs TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS musebot_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`.trim();

export function musebotDbPath(dataDir = defaultDataDir()) {
  // Same SQLite database Mixdog already uses; MuseBot adds tables to it.
  return join(dataDir, "mixdog.sqlite");
}

// Guard: any config mentioning PostgreSQL / pgvector is a v2.1 defect.
// The v2 spec §5 wording must not survive into code or config.
export function assertNoPostgres(config) {
  const text = JSON.stringify(config || {}).toLowerCase();
  for (const bad of ["postgres", "pgvector", "pg_vector"]) {
    if (text.includes(bad)) {
      throw new Error(`PostgreSQL/pgvector is excluded in v2.1 (found: ${bad})`);
    }
  }
  return true;
}

// Guard: configs must not contain credentials (same rule as v1).
export function assertNoCredentialInConfig(config) {
  const text = JSON.stringify(config || {}).toLowerCase();
  for (const key of ["api_key", "apiKey", "secret", "token", "password"]) {
    if (text.includes(key.toLowerCase())) {
      throw new Error(`config must not contain credentials (${key})`);
    }
  }
  return true;
}

// Memory tool call shapes (memory / recall tools, Cycle 1 summary).
// These are records of what the core asks the tools to do, not storage.
export function memoryAddCall({ botId, text }) {
  if (!botId || !text) throw new Error("botId and text are required");
  return { tool: "memory", action: "add", botId, text, scope: "bot-private" };
}

export function recallCall({ botId, query }) {
  if (!botId || !query) throw new Error("botId and query are required");
  return { tool: "recall", action: "search", botId, query, scope: "bot-private" };
}

// Space queue: until the PC engine is connected, work only accumulates.
// Nothing in this queue executes by itself.
export function createSpaceQueue() {
  return { connected: false, queued: [] };
}

export function enqueueSpaceWork(queue, work) {
  if (queue.connected) throw new Error("space is connected; queueing is not the path");
  if (!work || !work.id) throw new Error("work needs an id");
  return { ...queue, queued: [...queue.queued, work] };
}

```

## 파일: core/single-writer-lock.js
```js
// Single-writer guard — MuseBot v2.1 (설계 루프 F1).
//
// Advisory lock file, fail-fast, shared by desktop and CLI:
//   <dataDir>/.musebot-write.lock   (default dataDir: ~/.mixdog/data)
//
// Rules: acquire at the start of any MuseBot write, release on exit.
// If the lock already exists, FAIL FAST with "another Mixdog writer is
// running" — no retry, no silent overwrite, no stale-lock auto-removal.
// A human removes a stale lock by hand after confirming no writer runs.
// SQLite concurrent writes are out of v2 scope; this guard is what makes
// that safe to defer.

import { openSync, closeSync, writeSync, unlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const LOCK_FILE_NAME = ".musebot-write.lock";

export const LOCK_BUSY_MESSAGE = "another Mixdog writer is running";

export function defaultDataDir() {
  return process.env.MIXDOG_DATA_DIR
    || join(process.env.MIXDOG_HOME || join(homedir(), ".mixdog"), "data");
}

export function lockPath(dataDir = defaultDataDir()) {
  return join(dataDir, LOCK_FILE_NAME);
}

export function acquireLock(dataDir = defaultDataDir()) {
  const path = lockPath(dataDir);
  let fd;
  try {
    // 'wx' = exclusive create. Fails with EEXIST if the lock is held.
    fd = openSync(path, "wx", 0o600);
  } catch (err) {
    if (err && err.code === "EEXIST") {
      throw new Error(LOCK_BUSY_MESSAGE);
    }
    throw err;
  }
  const record = JSON.stringify({
    pid: process.pid,
    acquiredAt: new Date().toISOString(),
  });
  writeSync(fd, record);
  return { path, fd };
}

export function releaseLock(lock) {
  if (!lock) return;
  try {
    closeSync(lock.fd);
  } catch {
    // Already closed; still try to remove the file.
  }
  try {
    unlinkSync(lock.path);
  } catch {
    // Already removed; releasing is idempotent.
  }
}

export function isLocked(dataDir = defaultDataDir()) {
  return existsSync(lockPath(dataDir));
}

// Run fn while holding the lock. The lock is always released, even on throw.
export function withLock(dataDir, fn) {
  const lock = acquireLock(dataDir);
  try {
    return fn();
  } finally {
    releaseLock(lock);
  }
}

```

## 파일: core/route-priority.js
```js
// Route priority — MuseBot v2.1 (설계 루프 F3).
//
// A per-call provider/model selection from the menu beats the route
// profile's lead for THAT CALL ONLY.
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
// The "lead" route must be the executing agent itself; other roles must be
// shipped agent names (see capability-manifest.js SHIPPED_AGENT_ROLES).

import { SHIPPED_AGENT_ROLES } from "./capability-manifest.js";

// Resolve the route for one exec call.
// menuSelection: { provider, model } | null — "이번 작업 모델 선택" menu.
// profile: parsed RouteProfile object | null. NEVER mutated, never written.
export function resolveCallRoute({ menuSelection = null, profile = null } = {}) {
  if (menuSelection != null) {
    if (!menuSelection.provider || !menuSelection.model) {
      throw new Error("menu selection needs both provider and model");
    }
  }
  const routes = profile?.routes && typeof profile.routes === "object" ? profile.routes : {};
  const profileLead = routes.lead ?? profile?.leadFallback ?? null;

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

```
