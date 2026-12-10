// MuseBot bottom panel tabs (bundle 1-4): Queue / Log / Monitor.
// Content for the existing BottomPanel — the shell owns the tab strip,
// this module owns the three tab bodies. Progress is one unified
// timeline (Devin pattern): shell + edits + browser/test evidence per
// step, click a step for detail. Kanban: in progress / blocked / ready
// for review. Changes tab per session ("since last seen" diffs).

import { useState } from 'react';

import type { MuseBotBot, MuseBotQueueStatus } from './types';

export interface MuseBotQueueEntry {
  id: string;
  title: string;
  status: MuseBotQueueStatus;
  botId?: string;
}

export interface MuseBotLogEntry {
  id: string;
  at: string;
  text: string;
  kind: 'shell' | 'edit' | 'test' | 'browser' | 'info';
}

export function MuseBotQueueTab({ entries }: { entries: MuseBotQueueEntry[] }) {
  const inProgress = entries.filter((e) => e.status === 'running');
  const blocked = entries.filter((e) => e.status === 'queued');
  const done = entries.filter((e) => e.status === 'done' || e.status === 'failed');
  const column = (label: string, list: MuseBotQueueEntry[]) => (
    <div className="musebot-kanban-column">
      <h3>{label} ({list.length})</h3>
      {list.length === 0 ? (
        <p>없음</p>
      ) : (
        <ul>
          {list.map((e) => (
            <li key={e.id}>
              <span>{e.title}</span>
              <span>{e.status}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <div className="musebot-kanban" role="group" aria-label="작업 큐">
      {column('진행 중', inProgress)}
      {column('대기', blocked)}
      {column('완료·실패', done)}
    </div>
  );
}

export function MuseBotLogTab({ entries }: { entries: MuseBotLogEntry[] }) {
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = entries.find((e) => e.id === detailId) ?? null;
  return (
    <div className="musebot-log">
      {entries.length === 0 ? (
        <p>아직 로그가 없어요</p>
      ) : (
        <ol className="musebot-timeline">
          {entries.map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => setDetailId(detailId === e.id ? null : e.id)}>
                <span>{e.at}</span>
                <span>{e.kind}</span>
                <span>{e.text}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {detail ? (
        <div className="musebot-log-detail">
          <h3>{detail.text}</h3>
          <p>{detail.at} · {detail.kind}</p>
        </div>
      ) : null}
    </div>
  );
}

export function MuseBotMonitorTab({
  bots,
  bridgeStatus,
}: {
  bots: MuseBotBot[];
  bridgeStatus: string;
}) {
  return (
    <div className="musebot-monitor">
      <p>브리지: {bridgeStatus}</p>
      {bots.length === 0 ? (
        <p>실행 중인 봇이 없어요</p>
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
    </div>
  );
}
