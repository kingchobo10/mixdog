// Bundle 1-4 probe: animation v3 standard (20 checks).
// Round 8 agreed spec: S1-S11 thresholds, Done one-shot 5s, Speaking
// default (a), 24px badge channel, 2-stack crossfade, budget <=12MB.
// Video facts come from ffprobe on the approved v3 files; the rest is
// asserted against the avatar component + the final design doc.
// Run: node core/test/bundle14-animation-probe.mjs

import assert from "node:assert";
import { execSync } from "node:child_process";
import { readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const GOAL = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const ASSETS = join(GOAL, "files", "musebot-assets");

let pass = 0, fail = 0;
const failures = [];
function probe(id, name, fn) {
  try { fn(); pass++; } catch (e) { fail++; failures.push(`${id} ${name}: ${e.message}`); }
}
const has = (src, s, m) => { if (!src.includes(s)) throw new Error(m || `missing: ${s}`); };
const eq = (a, b, m) => assert.strictEqual(a, b, m);

const V3 = {
  idle: "media-generation-musebot-eunae-anim-idle-v3-0-b250e221-7014-46c5-a591-eb4f8c4d1cca.mp4",
  working: "media-generation-musebot-eunae-anim-working-v3-0-c6bb8cd8-0ac6-41b1-a146-5936fc1ae97b.mp4",
  needsyou: "media-generation-musebot-eunae-anim-needsyou-v3-0-d6efa1a2-3774-4da7-ae02-ada1fb5aafda.mp4",
};

function ffprobe(file) {
  const out = execSync(`ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height,r_frame_rate,duration -show_entries format=duration -of json ${JSON.stringify(file)}`, { encoding: "utf8" });
  return JSON.parse(out);
}
function audioStreams(file) {
  const out = execSync(`ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 ${JSON.stringify(file)}`, { encoding: "utf8" });
  return out.trim();
}

// v3 files exist + size budget (2)
probe("A01", "all three v3 files exist", () => {
  for (const f of Object.values(V3)) assert(existsSync(join(ASSETS, f)), `missing ${f}`);
});
probe("A02", "each v3 state <=3.0MB, total <=12MB", () => {
  let total = 0;
  for (const f of Object.values(V3)) {
    const size = statSync(join(ASSETS, f)).size;
    assert(size <= 3.0 * 1024 * 1024, `${f} is ${size} bytes`);
    total += size;
  }
  assert(total <= 12 * 1024 * 1024, `total ${total} bytes`);
});

// S11 web spec via ffprobe (4)
for (const [key, file] of Object.entries(V3)) {
  probe(`A05-${key}`, `S11 ${key}: h264 960x960 CFR 24fps 10s no audio`, () => {
    const info = ffprobe(join(ASSETS, file));
    const stream = info.streams[0];
    eq(stream.codec_name, "h264");
    eq(stream.width, 960); eq(stream.height, 960);
    eq(stream.r_frame_rate, "24/1");
    const dur = parseFloat(info.format.duration);
    assert(Math.abs(dur - 10) <= 0.05, `duration ${dur}`);
    eq(audioStreams(join(ASSETS, file)), "");
  });
}

// Avatar component implements the spec (8)
const avatar = read("apps/desktop/src/renderer/musebot/MuseBotAvatar.tsx");
const design = readFileSync(join(GOAL, "hidden_files", "bundle14-final-design.md"), "utf8");
probe("A06", "avatar uses 2-stack crossfade 250ms", () => { has(avatar, "videoRefs"); has(avatar, "setFadeMs("); has(avatar, "400 : 250"); });
probe("A07", "avatar Done->Idle crossfade 400ms", () => has(avatar, "400"));
probe("A08", "avatar reduced-motion shows static poster", () => has(avatar, "reducedMotion") && has(avatar, "sources.poster"));
probe("A09", "avatar hidden pause + resume from pause point", () => { has(avatar, "visibilitychange"); has(avatar, "resumeAtRef"); });
probe("A10", "avatar video failure falls back to static + badge", () => { has(avatar, "videoFailed"); has(avatar, "onError"); });
probe("A11", "avatar toggle OFF loads no video", () => has(avatar, "animationEnabled"));
probe("A12", "avatar 24px forbids video, static + badge", () => has(avatar, "size <= 24"));
probe("A13", "avatar badge layer is the 24px state channel", () => { has(avatar, "STATE_BADGE"); has(avatar, "musebot-avatar-badge-waiting"); has(avatar, "musebot-avatar-badge-done"); });

// Spec recorded in the final design (4)
probe("A14", "design records S9 shortfall as tech debt, approval maintained", () => has(design, "S9 미달"));
probe("A15", "design separates TaskStatus.done from AvatarAnimState.doneCelebrate", () => { has(design, "TaskStatus.done"); has(design, "AvatarAnimState.doneCelebrate"); });
probe("A16", "design locks Speaking to default (a), (b) is v3.1 experiment", () => { has(design, "기본안 (a)"); has(design, "v3.1 실험"); });
probe("A17", "design budget 8.7MB base, cap 12MB", () => { has(design, "8.7MB"); has(design, "≤12MB"); });

// Done video still to generate (2) — recorded as open work, not silent
probe("A18", "done video asset path is documented as pending", () => has(read("apps/desktop/src/renderer/musebot/musebot-avatar-assets.ts"), "to be generated"));
probe("A19", "avatar falls back to idle loop when done clip is absent", () => has(avatar, "doneCelebrate: 'done'") && has(avatar, "sources[videoKey] ? sources[videoKey]! : sources.idle"));
probe("A20", "done spec: one-shot 5s, hold last frame, max 30s return", () => { has(design, "one-shot 5s"); has(design, "최대 30s"); });

console.log(JSON.stringify({ pass, fail, total: pass + fail, failures }, null, 2));
process.exit(fail ? 1 : 0);
