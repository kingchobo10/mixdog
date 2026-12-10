// MuseBot global status bar (bundle 1-4). One line, always visible:
// status (priority order) + Needs You count + queue counts + bridge.
// Status priority: blocked > failed > bridge down > stale > working > idle.

import { museBotStatusPriority, type MuseBotCounts } from './types';

const STATUS_LABEL: Record<ReturnType<typeof museBotStatusPriority>, string> = {
  blocked: '결정 대기',
  failed: '실패 있음',
  'bridge-down': '브리지 끊김',
  stale: '오래된 정보',
  working: '작업 중',
  idle: '대기 중',
};

export function MuseBotStatusBar({ counts }: { counts: MuseBotCounts | null }) {
  if (!counts) return null;
  const status = museBotStatusPriority(counts);
  return (
    <div className="musebot-status-bar" role="status" data-status={status}>
      <span className="musebot-status-label">{STATUS_LABEL[status]}</span>
      {counts.needsYouOpen > 0 ? <span>Needs You {counts.needsYouOpen}개</span> : null}
      <span>큐 {counts.queueWaiting}개 대기 · {counts.queueRunning}개 실행 중</span>
      {counts.failed > 0 ? <span>실패 {counts.failed}개</span> : null}
      <span>브리지 {counts.bridgeStatus}</span>
    </div>
  );
}
