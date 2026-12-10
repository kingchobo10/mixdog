// MuseBot sidebar section (bundle 1-4).
//
// The 7 menus as compact rows inside the existing sidebar — no new
// top-level tab, no layout change. Needs You is pinned at the top of the
// section with its open count. Rows are buttons; the API item is a link
// to the existing provider settings, not a new input field.
//
// Responsive (round 7): >=1280px labels + right panel open;
// 1024-1279px sidebar icons + tooltips, Needs You fixed; <1024px Needs
// You fixed, right panel becomes a drawer. The section itself only
// renders the rows; the shell owns the responsive rules.

import type { MuseBotCounts, MuseBotViewId } from './types';

export const MUSEBOT_MENU_ROWS: readonly { id: MuseBotViewId; label: string; kind: 'view' | 'link' }[] = [
  { id: 'musebot', label: 'MuseBot', kind: 'view' },
  { id: 'needs-you', label: 'Needs You', kind: 'view' },
  { id: 'templates', label: '템플릿', kind: 'view' },
  { id: 'schedule-trigger', label: '스케줄·트리거', kind: 'view' },
  { id: 'work-queue-log', label: '작업 큐·로그', kind: 'view' },
  { id: 'model-select-this-task', label: '이 작업 모델 선택', kind: 'view' },
  { id: 'api-input-provider-settings-link', label: 'API 입력 (제공자 설정)', kind: 'link' },
];

export function MuseBotSidebarSection({
  activeView,
  counts,
  onSelect,
}: {
  activeView: MuseBotViewId | null;
  counts: MuseBotCounts | null;
  onSelect: (view: MuseBotViewId) => void;
}) {
  const needsYouOpen = counts?.needsYouOpen ?? 0;
  return (
    <section className="musebot-sidebar-section" aria-label="MuseBot">
      <button
        type="button"
        className={`musebot-sidebar-row musebot-sidebar-needs-you${activeView === 'needs-you' ? ' is-active' : ''}`}
        onClick={() => onSelect('needs-you')}
        aria-label={needsYouOpen > 0 ? `Needs You: 결정 대기 ${needsYouOpen}개` : 'Needs You: 결정할 것이 없어요'}
      >
        <span className="musebot-sidebar-row-label">Needs You</span>
        {needsYouOpen > 0 ? <span className="musebot-sidebar-badge">{needsYouOpen}</span> : null}
      </button>
      {MUSEBOT_MENU_ROWS.filter((row) => row.id !== 'needs-you').map((row) => (
        <button
          key={row.id}
          type="button"
          className={`musebot-sidebar-row${activeView === row.id ? ' is-active' : ''}`}
          onClick={() => onSelect(row.id)}
          title={row.label}
        >
          <span className="musebot-sidebar-row-label">{row.label}</span>
        </button>
      ))}
    </section>
  );
}
