// MuseBot avatar (bundle 1-4, v3 video standard — round 8 agreed).
//
// Minimal motion only: blink, breathe, tiny tilt/sway. No head turns, no
// pose changes, face identical in every frame. Sources are the approved
// v3 mp4s (idle/working/needsyou); Done is a one-shot 5s clip (to be
// generated to the same standard) and Speaking reuses the Idle loop with
// a glow + speech badge — no separate speaking.mp4 in the default.
//
// Implementation (round 8 §3.4): Electron <video>, muted playsinline,
// preload="metadata", single AvatarStateMachine, 2-stack crossfade 250ms
// (Done→Idle 400ms), reduced-motion = static poster, hidden = pause with
// resume from the pause point (no loop t=0 restart), load/autoplay
// failure = static poster + badge fallback, toggle OFF = static v2 still
// with no video loaded. 24px: video forbidden — static frame + badge.
//
// Asset paths are passed in as props (the app's asset loader owns the
// file URLs); the component never guesses a path.

import { useEffect, useRef, useState } from 'react';

import type { AvatarAnimState } from './types';

export interface MuseBotAvatarSources {
  idle: string;
  working: string;
  waiting: string;
  done?: string;
  poster: string;
}

const STATE_VIDEO: Record<AvatarAnimState, keyof MuseBotAvatarSources | null> = {
  idle: 'idle',
  working: 'working',
  waiting: 'waiting',
  speaking: 'idle',
  doneCelebrate: 'done',
};

const STATE_BADGE: Record<AvatarAnimState, { label: string; className: string }> = {
  idle: { label: '', className: 'musebot-avatar-badge-idle' },
  working: { label: '●', className: 'musebot-avatar-badge-working' },
  waiting: { label: '!', className: 'musebot-avatar-badge-waiting' },
  speaking: { label: '💬', className: 'musebot-avatar-badge-speaking' },
  doneCelebrate: { label: '✓', className: 'musebot-avatar-badge-done' },
};

export function MuseBotAvatar({
  state,
  sources,
  size = 96,
  animationEnabled = true,
  reducedMotion = false,
  onDoneCelebrateEnd,
}: {
  state: AvatarAnimState;
  sources: MuseBotAvatarSources;
  size?: number;
  animationEnabled?: boolean;
  reducedMotion?: boolean;
  onDoneCelebrateEnd?: () => void;
}) {
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([null, null]);
  const [videoFailed, setVideoFailed] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [front, setFront] = useState<0 | 1>(0);
  const [slots, setSlots] = useState<[string, string]>([sources.idle, sources.idle]);
  const [fadeMs, setFadeMs] = useState(250);
  const prevStateRef = useRef<AvatarAnimState>(state);
  const resumeAtRef = useRef(0);

  const showVideo = animationEnabled && !reducedMotion && !videoFailed && size > 24;
  const videoKey = STATE_VIDEO[state];
  const src = videoKey && sources[videoKey] ? sources[videoKey]! : sources.idle;
  const badge = STATE_BADGE[state];

  // 2-stack crossfade (round 8 §3.4): the back slot takes the new src,
  // then fades in over 250ms (400ms for Done→Idle). No hard cuts.
  useEffect(() => {
    if (!showVideo) return;
    setFadeMs(prevStateRef.current === 'doneCelebrate' && state === 'idle' ? 400 : 250);
    prevStateRef.current = state;
    setSlots((prev) => {
      const next: [string, string] = [prev[0], prev[1]];
      next[1 - front] = src;
      return next;
    });
    setFront((f) => (1 - f) as 0 | 1);
  }, [src, showVideo]); // eslint-disable-line react-hooks/exhaustive-deps

  const frontVideo = () => videoRefs.current[front] ?? null;

  // Done celebrate: one-shot 5s, hold the last frame, auto-return to Idle
  // after at most 30s (the parent owns the return; this only reports the end).
  useEffect(() => {
    if (state !== 'doneCelebrate') {
      setCelebrating(false);
      return undefined;
    }
    setCelebrating(true);
    const video = frontVideo();
    if (video) {
      video.currentTime = 0;
      void video.play().catch(() => undefined);
    }
    const timer = window.setTimeout(() => {
      setCelebrating(false);
      onDoneCelebrateEnd?.();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [state, onDoneCelebrateEnd]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pause when the window is hidden; resume from the pause point on return.
  useEffect(() => {
    if (!showVideo) return undefined;
    const onVisibility = () => {
      const video = frontVideo();
      if (!video) return;
      if (document.hidden) {
        resumeAtRef.current = video.currentTime;
        video.pause();
      } else if (!celebrating || state !== 'doneCelebrate' || !video.ended) {
        video.currentTime = resumeAtRef.current;
        void video.play().catch(() => undefined);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [showVideo, celebrating, state]); // eslint-disable-line react-hooks/exhaustive-deps

  if (size <= 24) {
    // 24px rule (S8): no video. Static frame + badge, idle CSS blink only.
    return (
      <span className="musebot-avatar musebot-avatar-24" style={{ width: size, height: size }} aria-hidden="true">
        <img src={sources.poster} alt="" width={size} height={size} />
        {badge.label ? <span className={`musebot-avatar-badge ${badge.className}`}>{badge.label}</span> : null}
      </span>
    );
  }

  return (
    <span
      className={`musebot-avatar${celebrating ? ' is-celebrating' : ''}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`MuseBot: ${state}`}
    >
      {showVideo ? (
        <span className="musebot-avatar-stack">
          {([0, 1] as const).map((slot) => (
            <video
              key={slot}
              ref={(el) => {
                videoRefs.current[slot] = el;
              }}
              src={slots[slot]}
              poster={sources.poster}
              width={size}
              height={size}
              muted
              playsInline
              preload="metadata"
              loop={state !== 'doneCelebrate'}
              autoPlay
              onError={() => setVideoFailed(true)}
              style={{
                opacity: slot === front ? 1 : 0,
                transition: `opacity ${slot === front ? fadeMs : 0}ms ease`,
              }}
            />
          ))}
        </span>
      ) : (
        <img src={sources.poster} alt="" width={size} height={size} />
      )}
      {state === 'speaking' ? <span className="musebot-avatar-glow" aria-hidden="true" /> : null}
      {badge.label ? <span className={`musebot-avatar-badge ${badge.className}`}>{badge.label}</span> : null}
    </span>
  );
}
