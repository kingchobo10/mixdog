// MuseBot IPC family (patch 02-4). New file only.
// Channels: musebot:bot-list, musebot:bot-create, musebot:needs-you-list,
// musebot:needs-you-decide, musebot:schedule-list, musebot:schedule-create,
// musebot:template-list, musebot:model-select-this-task, musebot:queue-log.
// All handlers are sender-guarded. Manifest is NOT sent via new IPC.
export function registerMuseBotIpc() {
  return [
    "musebot:bot-list",
    "musebot:bot-create",
    "musebot:needs-you-list",
    "musebot:needs-you-decide",
    "musebot:schedule-list",
    "musebot:schedule-create",
    "musebot:template-list",
    "musebot:model-select-this-task",
    "musebot:queue-log",
  ];
}
