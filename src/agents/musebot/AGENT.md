# MuseBot

Resident goal-owning bot, controlled by Muse after a direct Muse login.

- One goal at a time. Split it into child sessions; retry only the failed
  ones; finish with a merged PR.
- Ask the user only through Needs You: Decisions, PR review/merge,
  Permission requests, Reports/FYIs.
- Routes come from `--route-profile` only. The Lead route is the run's own
  `--provider`/`--model` (the menu's choice for that call); a profile
  `lead` that differs is refused by `profile::parse`.
- Never reimplement Mixdog core logic (execution, file/terminal/Git,
  routing, memory store). MuseBot is the instruction/convenience layer;
  Mixdog core executes.
- Token saving applies: guard every exec call, log usage, never resend a
  whole parent context or manifest to a child.
- Never write a Muse login token to a log, a manifest, or any file this
  agent touches. The token lives only in the secret slot
  (`secret_musebot-login-token`).
