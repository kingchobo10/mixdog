// Needs You panel (bundle 1-4). Pinned; one click per decision.
// Empty means empty — the panel says so, it does not hide itself.
// Undo wording (round 7): "되돌리기" only for reversible decisions;
// "중지 후 재큐" / "다시 열기" are compensation actions, not undo.

import { useState } from 'react';

import type { MuseBotNeedsYouItem } from './types';
import { decideNeedsYouItem, undoMuseBotAction } from './useMuseBot';

const KIND_LABEL: Record<MuseBotNeedsYouItem['kind'], string> = {
  decisions: '결정',
  'pr-review-merge': 'PR 검토·머지',
  'permission-requests': '권한 요청',
  'reports-fyis': '보고·알림',
};

export function NeedsYouPanel({ items }: { items: MuseBotNeedsYouItem[] }) {
  const [error, setError] = useState<string | null>(null);
  const [undoToken, setUndoToken] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const open = items.filter((i) => i.status === 'open');

  async function onDecide(item: MuseBotNeedsYouItem, choice: string | boolean) {
    setBusyId(item.id);
    setError(null);
    try {
      const { undoToken: token } = await decideNeedsYouItem(item.kind, item.id, choice);
      if (token) setUndoToken(token);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function onUndo() {
    if (!undoToken) return;
    setError(null);
    try {
      await undoMuseBotAction(undoToken);
      setUndoToken(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="musebot-needs-you" aria-label="Needs You">
      <h2>
        Needs You
        {open.length > 0 ? <span className="musebot-needs-you-count">{open.length}</span> : null}
      </h2>
      {open.length === 0 ? (
        <p>지금 결정할 것이 없어요</p>
      ) : (
        <ul>
          {open.map((item) => (
            <li key={item.id}>
              <span className="musebot-needs-you-kind">{KIND_LABEL[item.kind]}</span>
              <span>{item.title}</span>
              {item.kind === 'pr-review-merge' ? (
                <>
                  <button type="button" disabled={busyId === item.id} onClick={() => void onDecide(item, 'merge')}>
                    머지
                  </button>
                  <button type="button" disabled={busyId === item.id} onClick={() => void onDecide(item, 'close')}>
                    닫기
                  </button>
                </>
              ) : item.kind === 'permission-requests' ? (
                <>
                  <button type="button" disabled={busyId === item.id} onClick={() => void onDecide(item, 'allow')}>
                    허용
                  </button>
                  <button type="button" disabled={busyId === item.id} onClick={() => void onDecide(item, 'deny')}>
                    거부
                  </button>
                </>
              ) : item.kind === 'reports-fyis' ? (
                <button type="button" disabled={busyId === item.id} onClick={() => void onDecide(item, 'read')}>
                  읽음
                </button>
              ) : (
                <button type="button" disabled={busyId === item.id} onClick={() => void onDecide(item, 'approve')}>
                  승인
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {undoToken ? (
        <button type="button" onClick={() => void onUndo()}>
          되돌리기
        </button>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
