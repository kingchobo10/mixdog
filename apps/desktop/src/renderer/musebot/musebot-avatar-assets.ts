// MuseBot avatar asset paths (bundle 1-4, v3 video standard — round 8).
//
// PC PACKAGING STEP (not done in this bundle): copy the approved v3 files
// from the goal workspace into the desktop app's bundled assets and point
// these paths at them:
//   idle v3:    files/musebot-assets/media-generation-musebot-eunae-anim-idle-v3-0-b250e221-7014-46c5-a591-eb4f8c4d1cca.mp4
//   working v3: files/musebot-assets/media-generation-musebot-eunae-anim-working-v3-0-c6bb8cd8-0ac6-41b1-a146-5936fc1ae97b.mp4
//   needsyou v3: files/musebot-assets/media-generation-musebot-eunae-anim-needsyou-v3-0-d6efa1a2-3774-4da7-ae02-ada1fb5aafda.mp4
//   poster:     files/musebot-assets/media-generation-musebot-eunae-v2-0-b2114b92-5d2a-4c41-aa5f-56db132bfa1a.webp (approved v2, no name tag)
//   done:       to be generated to the v3 standard (one-shot 5s, <=1.5MB,
//               S2-Done/S4-Done exceptions) — absent until then, the avatar
//               falls back to the idle loop for doneCelebrate.
// Until the packaging step runs, the avatar shows the static poster +
// badge (the component's video-failure fallback covers missing files).

import type { MuseBotAvatarSources } from './MuseBotAvatar';

export const MUSEBOT_AVATAR_SOURCES: MuseBotAvatarSources = {
  idle: 'musebot-assets/musebot-eunae-anim-idle-v3.mp4',
  working: 'musebot-assets/musebot-eunae-anim-working-v3.mp4',
  waiting: 'musebot-assets/musebot-eunae-anim-needsyou-v3.mp4',
  poster: 'musebot-assets/musebot-eunae-v2.webp',
};
