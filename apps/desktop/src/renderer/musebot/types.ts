// MuseBot renderer types (bundle 1-4).
//
// Status priority (round 7): blocked > failed > bridge down > stale >
// working > idle. Needs You staleness (5 min) applies only when items exist.

export type MuseBotTaskStatus = 'planned' | 'working' | 'blocked-needs-you' | 'reviewing' | 'done' | 'failed';
export type MuseBotQueueStatus = 'queued' | 'running' | 'done' | 'failed';
export type MuseBotBridgeStatus = 'up' | 'down' | 'unknown';

/** Avatar animation state (v3 video standard, round 8). Distinct from
 *  TaskStatus.done: the celebrate is a one-shot, the badge stays. */
export type AvatarAnimState = 'idle' | 'working' | 'waiting' | 'speaking' | 'doneCelebrate';

export type MuseBotViewId =
  | 'musebot'
  | 'needs-you'
  | 'templates'
  | 'schedule-trigger'
  | 'work-queue-log'
  | 'model-select-this-task'
  | 'api-input-provider-settings-link';

export interface MuseBotCounts {
  needsYouOpen: number;
  queueWaiting: number;
  queueRunning: number;
  failed: number;
  bridgeStatus: MuseBotBridgeStatus;
  updatedAt: string;
}

export interface MuseBotNeedsYouItem {
  id: string;
  kind: 'decisions' | 'pr-review-merge' | 'permission-requests' | 'reports-fyis';
  title: string;
  status: 'open' | 'decided' | 'merged' | 'closed';
  decidedAt?: string | null;
}

export interface MuseBotBot {
  id: string;
  goal: string;
  template?: string | null;
  status: string;
  createdAt: string;
  lastActivityAt?: string | null;
}

export function museBotStatusPriority(counts: MuseBotCounts): 'blocked' | 'failed' | 'bridge-down' | 'stale' | 'working' | 'idle' {
  if (counts.needsYouOpen > 0) return 'blocked';
  if (counts.failed > 0) return 'failed';
  if (counts.bridgeStatus === 'down') return 'bridge-down';
  const ageMs = Date.now() - new Date(counts.updatedAt).getTime();
  if (Number.isFinite(ageMs) && ageMs > 5 * 60 * 1000) return 'stale';
  if (counts.queueRunning > 0) return 'working';
  return 'idle';
}

/** Avatar state from the status priority. doneCelebrate is set by the
 *  caller on a task completion event and lasts 5s (one-shot). */
export function avatarStateForStatus(
  status: ReturnType<typeof museBotStatusPriority>,
  opts: { speaking?: boolean } = {},
): AvatarAnimState {
  if (opts.speaking) return 'speaking';
  switch (status) {
    case 'blocked':
      return 'waiting';
    case 'working':
      return 'working';
    case 'failed':
    case 'bridge-down':
    case 'stale':
      return 'idle';
    default:
      return 'idle';
  }
}
