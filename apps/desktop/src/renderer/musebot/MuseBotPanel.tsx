// MuseBot main panel (bundle 1-4). The MuseBot view: avatar + status +
// Needs You + bot list. The 7 menus open this panel (or the settings
// link for the API item); the bottom tabs live in the existing
// BottomPanel via MuseBotBottomTabs.
//
// Stage flow (round 7): Brief → Plan → Implement → Self-debug → Test →
// Review/PR. Each bot row shows its stage; transitions are
// planned → working → blocked-needs-you → reviewing → done/failed.

import { useState } from 'react';

import { MuseBotAvatar, type MuseBotAvatarSources } from './MuseBotAvatar';
import { NeedsYouPanel } from './NeedsYouPanel';
import { MuseBotStatusBar } from './MuseBotStatusBar';
import { useMuseBotSnapshot } from './useMuseBot';
import { avatarStateForStatus, museBotStatusPriority, type MuseBotNeedsYouItem } from './types';

export function MuseBotPanel({ avatarSources }: { avatarSources: MuseBotAvatarSources }) {
  const { snapshot, error, bridgeAvailable } = useMuseBotSnapshot();
  const [animationEnabled, setAnimationEnabled] = useState(true);
  const [celebrating, setCelebrating] = useState(false);

  if (!bridgeAvailable) {
    return (
      <section className="musebot-panel">
        <p>MuseBot을 이 창에서 사용할 수 없어요.</p>
      </section>
    );
  }
  const counts = snapshot?.counts ?? null;
  const status = counts ? museBotStatusPriority(counts) : 'idle';
  const avatarState = celebrating ? 'doneCelebrate' : avatarStateForStatus(status);
  const inbox = snapshot?.inbox as { decisions?: MuseBotNeedsYouItem[]; 'pr-review-merge'?: MuseBotNeedsYouItem[]; 'permission-requests'?: MuseBotNeedsYouItem[]; 'reports-fyis'?: MuseBotNeedsYouItem[] } | undefined;
  const items: MuseBotNeedsYouItem[] = inbox
    ? [
        ...(inbox.decisions ?? []),
        ...(inbox['pr-review-merge'] ?? []),
        ...(inbox['permission-requests'] ?? []),
        ...(inbox['reports-fyis'] ?? []),
      ]
    : [];
  const bots = (snapshot?.bots ?? []) as { id: string; goal: string; status: string }[];

  return (
    <section className="musebot-panel" aria-label="MuseBot">
      <MuseBotAvatar
        state={avatarState}
        sources={avatarSources}
        size={96}
        animationEnabled={animationEnabled}
        onDoneCelebrateEnd={() => setCelebrating(false)}
      />
      <MuseBotStatusBar counts={counts} />
      <label>
        <input
          type="checkbox"
          checked={animationEnabled}
          onChange={(e) => setAnimationEnabled(e.target.checked)}
        />
        아바타 애니메이션
      </label>
      <NeedsYouPanel items={items} />
      {bots.length === 0 ? (
        <p>아직 봇이 없어요. 목표를 주면 MuseBot이 분해해서 실행해요.</p>
      ) : (
        <ul>
          {bots.map((b) => (
            <li key={b.id}>
              <span>{b.goal}</span>
              <span>{b.status}</span>
            </li>
          ))}
        </ul>
      )}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
