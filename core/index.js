// MuseBot v2.1 — single entry point and single settings toggle.
//
// CORRECTED 2026-12-10 (user correction): new features default ON, not OFF.
// MuseBot fuses with Mixdog. Once installed, it is ON immediately by
// default. There is NO code path that defaults MuseBot to OFF, and no
// OFF-state test exists. A user can still switch it off in settings, but
// OFF is a deliberate user action, never the default.
//
// What "ON at install" actually covers here (B-18 fix — the old header
// claimed "login, the 7 menus, and the 3 capability-manifest seams work
// at once", which the code did not do): the JS core (login state machine,
// 7 menu definitions, capability-manifest seams, orchestrator, Needs You
// decisions, scheduler, monitor, token guard) is present and probed in
// this VM; the desktop IPC handlers + renderer screens that wire it to
// the running app exist (bundle 1-4) but are only proven by a live
// desktop run (PC-gated); the login authenticates nothing by itself —
// it is a JS state machine, and real auth is PC-gated. Do not read this
// header as end-to-end proof.
//
// Settings location (single place): the MuseBot settings section
// (SettingsSection "musebot", see patches/02-menu-7.patch.md).

export const BASE_COMMIT = "205f5580"; // mixdog baseline, bundle 1-4 branch base (B-5 fix: was "4f516f0e", stale since the branch moved; update on rebase, together with the probes that pin it)
// MUSEBOT_VERSION is exported from ./musebot-settings.js (single source).

// Install-time baseline check (DeepSeek review #11): the staged code is
// built for BASE_COMMIT only. Throws on any other commit.
// B-5 fix: the check itself was never called by production code, only by
// probes. It is now enforced by the probe runner
// (core/test/run-all-probes.mjs: the branch HEAD must DESCEND from
// BASE_COMMIT via git merge-base --is-ancestor, not equal it — new
// commits on top move HEAD) and must be called by the PC install path
// before the first run; until then it remains a tripwire the test path
// enforces.
export function assertBaseline(commit) {
  if (commit !== BASE_COMMIT) {
    throw new Error(`baseline mismatch: expected ${BASE_COMMIT}, got ${String(commit)}`);
  }
  return true;
}

// Default config. enabled: true — ON at install.
export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  baseCommit: BASE_COMMIT,
  maxConcurrentChildSessions: 4,
});

export function createConfig(overrides = {}) {
  return { ...DEFAULT_CONFIG, ...overrides };
}

import { readEnabled } from "./musebot-settings.js";

// Enabled check for the in-memory config. Same OFF rule as readEnabled
// (B-13): OFF is boolean false, numeric 0, or the string "false"
// (case-insensitive, trimmed). Everything else (incl.
// undefined/missing) is ON. Delegates so the two checks cannot drift
// apart again.
export function isEnabled(config = DEFAULT_CONFIG) {
  return readEnabled(config);
}

// MuseBot의 역할 — 정정 2026-12-10 (주인님).
// 모든 기능을 제어는 할 수 있지만, 엄밀히 말하면 MuseBot은 편의성을
// 위해 존재하는 거지 코어 기능을 대체하는 게 아니다. 제어는
// 편의성·지시 계층에서 하고, 실제 실행은 코어가 한다.
//   - 제어(편의성·지시 계층, MuseBot): 목표 분해·지시, 메뉴 7개,
//     Needs You 결정, 템플릿, 스케줄·트리거 화면, 작업 큐·로그 화면,
//     호출당 모델 선택(lead만), 기능 목록 보내기.
//   - 실행(코어, Mixdog): 코딩, 파일 편집, 터미널, Git, 리뷰,
//     라우팅(RouteProfile), 기억 저장소(SQLite), 토큰 절약 기술.
// MuseBot이 코어 로직을 다시 구현하거나 코어를 대체해야 하는 지시는
// 설계 오류이며 실행 전에 거부한다 (R-C3, token-guard가 exec 병합
// 지점에서 강제한다).
export const MUSEBOT_ROLE = "convenience-and-instruction layer; execution is by Mixdog core";
export const MUSEBOT_CONTROLS = "all functions via the convenience/instruction layer (menus, Needs You, templates, schedules, per-call model choice, capability manifests)";
export const MUSEBOT_DOES_NOT_REPLACE_CORE = true;

// The three integration seams (R2/F2). All three are live whenever
// MuseBot is enabled — which, by default, is immediately at install.
export const INTEGRATION_SEAMS = ["agents", "exec-route", "provider-auth"];

// Menu items carry explicit metadata (DeepSeek review #23): the API item
// is a LINK to the existing provider settings, not a new input field.
// kind "view" opens a MuseBot screen; kind "link" opens existing settings.
export const MENU_ITEMS_7 = [
  { id: "musebot", kind: "view" },
  { id: "needs-you", kind: "view" },
  { id: "templates", kind: "view" },
  { id: "schedule-trigger", kind: "view" },
  { id: "work-queue-log", kind: "view" },
  { id: "model-select-this-task", kind: "view" },
  { id: "api-input-provider-settings-link", kind: "link", target: "existing-provider-settings" },
];

export const MENU_ITEM_IDS_7 = MENU_ITEMS_7.map((m) => m.id);

export * from "./muse-login.js";
export * from "./capability-manifest.js";
export * from "./remote-command.js";
export * from "./muse-bridge.js";
export * from "./musebot/undo.js";
export * from "./orchestrator.js";
export * from "./needs-you.js";
export * from "./templates.js";
export * from "./scheduler.js";
export * from "./storage.js";
export * from "./single-writer-lock.js";
export * from "./route-priority.js";
export * from "./token-guard.js";
export * from "./plugin-preservation.js";
export * from "./monitor.js";
export * from "./musebot-settings.js";
export * from "./decompose.js";
