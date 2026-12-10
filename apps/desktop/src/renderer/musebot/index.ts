// MuseBot renderer module (bundle 1-4).

export { MuseBotAvatar } from './MuseBotAvatar';
export type { MuseBotAvatarSources } from './MuseBotAvatar';
export { MuseBotSidebarSection, MUSEBOT_MENU_ROWS } from './MuseBotSidebarSection';
export { NeedsYouPanel } from './NeedsYouPanel';
export { MuseBotQueueTab, MuseBotLogTab, MuseBotMonitorTab } from './MuseBotBottomTabs';
export type { MuseBotQueueEntry, MuseBotLogEntry } from './MuseBotBottomTabs';
export { MuseBotStatusBar } from './MuseBotStatusBar';
export { MuseBotPanel } from './MuseBotPanel';
export { useMuseBotSnapshot, decideNeedsYouItem, undoMuseBotAction } from './useMuseBot';
export type { MuseBotSnapshotData } from './useMuseBot';
export { museBotStatusPriority, avatarStateForStatus } from './types';
export type {
  MuseBotTaskStatus,
  MuseBotQueueStatus,
  MuseBotBridgeStatus,
  AvatarAnimState,
  MuseBotViewId,
  MuseBotCounts,
  MuseBotNeedsYouItem,
  MuseBotBot,
} from './types';
