// Capability manifest: what the core sends to Muse so Muse understands
// that this Mixdog can be controlled, and how.
// This is a contract, not a copy of Mixdog internals. The list is filled
// from the build spec, not from Mixdog source files.

export const MUSEBOT_CAPABILITIES = [
  "bot.create",
  "bot.list",
  "bot.status",
  "bot.stop",
  "child-session.start",
  "child-session.list",
  "child-session.retry-failed-only",
  "code.plan",
  "code.implement",
  "code.review",
  "file.search",
  "file.edit",
  "file.create",
  "terminal.run-instructed-only",
  "git.commit",
  "git.push",
  "git.open-pr",
  "needs-you.list",
  "needs-you.decide",
  "schedule.create",
  "trigger.list",
  "template.list",
  "storage.local",
  "storage.external",
];

export function createCapabilityManifest({ deviceId, version = "0.1.0" }) {
  if (!deviceId) throw new Error("deviceId is required");
  return {
    version,
    deviceId,
    bot: "musebot",
    // No plugin. The capability is built into the core.
    via: "core-direct",
    transport: "muse-login-direct",
    tailscaleRequired: false,
    capabilities: [...MUSEBOT_CAPABILITIES],
    limits: [
      "PC must be on; if the PC is off or asleep, MuseBot stops.",
      "Only commands the user instructed are run in the terminal.",
      "No stock project. No web-automation of a chat web page.",
      "No credential is hard-coded.",
    ],
  };
}
