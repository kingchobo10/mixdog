// Bundle 1-4 probe: renderer screens (34 checks).
// MuseBot avatar (v3), sidebar section, Needs You, bottom tabs, status
// bar, main panel, side-view wiring. TSX asserted by text (no Electron
// in the VM); behavior lives behind the IPC bridge, covered by probe 1.
// Run: node core/test/bundle14-renderer-screens.mjs

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

let pass = 0, fail = 0;
const failures = [];
function probe(id, name, fn) {
  try { fn(); pass++; } catch (e) { fail++; failures.push(`${id} ${name}: ${e.message}`); }
}
const has = (src, s, m) => { if (!src.includes(s)) throw new Error(m || `missing: ${s}`); };

const avatar = read("apps/desktop/src/renderer/musebot/MuseBotAvatar.tsx");
const sidebar = read("apps/desktop/src/renderer/musebot/MuseBotSidebarSection.tsx");
const needsYou = read("apps/desktop/src/renderer/musebot/NeedsYouPanel.tsx");
const tabs = read("apps/desktop/src/renderer/musebot/MuseBotBottomTabs.tsx");
const statusBar = read("apps/desktop/src/renderer/musebot/MuseBotStatusBar.tsx");
const panel = read("apps/desktop/src/renderer/musebot/MuseBotPanel.tsx");
const model = read("apps/desktop/src/renderer/workbench-side-view-model.ts");
const descriptors = read("apps/desktop/src/renderer/app-side-view-descriptors.ts");
const views = read("apps/desktop/src/renderer/app-root/use-app-workbench-views.tsx");
const deferred = read("apps/desktop/src/renderer/first-screen-deferred.ts");

// Avatar (8)
probe("R01", "avatar video muted playsinline", () => { has(avatar, "muted"); has(avatar, "playsInline"); });
probe("R02", "avatar preload metadata", () => has(avatar, 'preload="metadata"'));
probe("R03", "avatar 2-stack crossfade", () => { has(avatar, "videoRefs"); has(avatar, "transition: `opacity"); });
probe("R04", "avatar crossfade 250ms, Done->Idle 400ms", () => { has(avatar, "setFadeMs("); has(avatar, "400 : 250"); });
probe("R05", "avatar hidden pause + resume from pause point", () => { has(avatar, "visibilitychange"); has(avatar, "resumeAtRef"); });
probe("R06", "avatar 24px static + badge, no video", () => has(avatar, "size <= 24"));
probe("R07", "avatar done one-shot 5s", () => { has(avatar, "5000"); has(avatar, "doneCelebrate"); });
probe("R08", "avatar speaking reuses idle + glow, no speaking.mp4", () => { has(avatar, "speaking: 'idle'"); has(avatar, "musebot-avatar-glow"); });

// Sidebar section (4)
probe("R09", "sidebar has 7 menu rows", () => { for (const id of ["musebot", "needs-you", "templates", "schedule-trigger", "work-queue-log", "model-select-this-task", "api-input-provider-settings-link"]) has(sidebar, id); });
probe("R10", "sidebar Needs You pinned with count", () => has(sidebar, "musebot-sidebar-needs-you"));
probe("R11", "sidebar API item is a link kind", () => has(sidebar, "kind: 'link'"));
probe("R12", "sidebar rows are buttons with labels", () => { has(sidebar, "<button"); has(sidebar, "musebot-sidebar-row-label"); });

// Needs You (5)
probe("R13", "needs-you empty message", () => has(needsYou, "지금 결정할 것이 없어요"));
probe("R14", "needs-you one-click decide", () => has(needsYou, "decideNeedsYouItem"));
probe("R15", "needs-you PR merge/close", () => { has(needsYou, "'merge'"); has(needsYou, "'close'"); });
probe("R16", "needs-you permission allow/deny", () => { has(needsYou, "'allow'"); has(needsYou, "'deny'"); });
probe("R17", "needs-you undo wording 되돌리기", () => has(needsYou, "되돌리기"));

// Bottom tabs (5)
probe("R18", "queue tab kanban 3 columns", () => { has(tabs, "진행 중"); has(tabs, "대기"); has(tabs, "완료·실패"); });
probe("R19", "log tab unified timeline with detail", () => { has(tabs, "musebot-timeline"); has(tabs, "musebot-log-detail"); });
probe("R20", "monitor tab shows bridge status", () => has(tabs, "브리지:"));
probe("R21", "bottom tabs export all three", () => { has(tabs, "MuseBotQueueTab"); has(tabs, "MuseBotLogTab"); has(tabs, "MuseBotMonitorTab"); });
probe("R22", "log kinds cover shell/edit/test/browser", () => has(tabs, "'shell' | 'edit' | 'test' | 'browser'"));

// Status bar (3)
probe("R23", "status bar priority order", () => has(statusBar, "blocked") && has(statusBar, "failed") && has(statusBar, "bridge-down"));
probe("R24", "status bar shows counts", () => { has(statusBar, "needsYouOpen"); has(statusBar, "queueWaiting"); });
probe("R25", "status bar role=status", () => has(statusBar, 'role="status"'));

// Main panel (4)
probe("R26", "panel renders avatar + status + needs-you + bots", () => { has(panel, "MuseBotAvatar"); has(panel, "MuseBotStatusBar"); has(panel, "NeedsYouPanel"); has(panel, "bots.map"); });
probe("R27", "panel animation toggle", () => has(panel, "아바타 애니메이션"));
probe("R28", "panel bridge-absent message", () => has(panel, "이 창에서 사용할 수 없어요"));
probe("R29", "panel celebrates done via avatar state", () => has(panel, "doneCelebrate"));

// Side-view wiring (5)
probe("R30", "view id musebot in model", () => has(model, "'musebot'"));
probe("R31", "musebot in default left layout", () => has(model, "['musebot']"));
probe("R32", "musebot descriptor exists", () => has(descriptors, "'musebot'"));
probe("R33", "musebot render case in workbench views", () => has(views, "id === 'musebot'"));
probe("R34", "musebot deferred module", () => has(deferred, "musebotPanelModule"));

console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }, null, 2));
process.exit(fail ? 1 : 0);
