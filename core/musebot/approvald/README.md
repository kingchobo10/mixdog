# muse-approvald — headless Muse approval daemon (Track B, v7)

## What it is

Policy-only approval gate between Mixdog/MuseBot and real model calls.
The daemon NEVER calls a model and NEVER holds a provider credential:
the worker asks the daemon for approval, and only on `APPROVED` spawns
`nano_gpt.py`. The credential surrogate exchange happens inside
`nano_gpt.py` at the provider boundary (verified: a daemon-spawned
`nano_gpt.py` call succeeds with no credential in the parent env).

## Files (6 exec + tests + deployment)

| file | role |
|---|---|
| `__main__.py` | Unix-socket server, dispatch, SO_PEERCRED auth, startup chain check |
| `policy_store.py` | SQLite `policy_versions` (exactly one `active=1`) |
| `nonce_store.py` | SQLite `nonces`, TTL 600s, atomic consume, restart-persistent |
| `audit_chain.py` | append-only hash-chained JSONL audit log + verifier |
| `protocol.py` | JSON-line request/response validation, BLOCKED/APPROVED codes |
| `approvalctl.py` | CLI: status / check / verify-chain / init-policy / activate-policy / approve |
| `tests/test_approvald.py` | 13 stdlib-unittest tests (TEST MUSE_HOME only) |
| `muse-approvald.service` | systemd **user** unit (muse account) |
| `muse_user_systemctl.sh` | v7 helper: bus-first, private-socket fallback, else fail |
| `install-muse-approvald.sh` | v5 §4.3 steps 1–10 — **PC/operator-gated, do not run in this VM** |

## Layout under $MUSE_HOME (v5 §4.2)

`$MUSE_HOME/approvald/state.db`, `$MUSE_HOME/approvald/audit.log`,
`$MUSE_HOME/run/approvald.sock` (dir 0770, socket 0660).

## Spec deltas and honest notes (read before the PC run)

1. **v2 vs v3 credential path — v3 wins.** v2 had the daemon execute
   `nano_gpt.py`; v3 (later, agreed) has the daemon approve only and the
   worker execute. Both are safe here because no process ever holds the
   real key (surrogate exchange at the provider boundary). S-1a verifies
   Mixdog env/argv/log contain zero `hsurr:`/key strings.
2. **Unit name.** v3/v4 design says `muse-approvald.service`; v5/v6
   preflight prose says `muse.service`. Canonical name is
   `muse-approvald.service` (this unit file); S-1a #6 checks that name.
3. **Peer auth.** v4 says "allowed gid: muse-approval", but
   `SO_PEERCRED` reports the peer's effective gid, which misses
   supplementary group members. The daemon therefore checks membership
   by uid (owner uid, resolvable `muse`/`user` uids, or membership in
   `muse-approval` via `/etc/group` + primary gid). Same intent,
   no false-deny for supplementary members.
4. **Signature field.** v3 lists `signature` in the approve request but
   defines no scheme. It is accepted, its hash is audited, and HMAC-SHA256
   verification is enforced ONLY when the active policy names an
   `hmac_secret_file`. Default policy: no secret, signature not required.
   Key distribution for production is an open coordinator item.
5. **Python version.** Spec says 3.11; this VM has 3.12.3. The code is
   stdlib-only and runs on both; no version-specific feature is used.
6. **LOC.** Exec code is 804 lines including comments/docstrings (spec
   estimate was ~520–700). The excess is comments, the HMAC option, and
   fail-closed error paths. Tests are 243 lines (spec ~220–300).
7. **Test mode.** In this VM there is no `muse` user/group, no
   `/run/user/<uid>`, no systemd user manager — production S-1a is
   `BLOCKED_P4` by design. The test daemon runs under a TEST MUSE_HOME
   (temp dir, own socket, `approved_by=test` policy). Test policy is
   NEVER presented as user approval; the production policy gate
   (`approved_by=user`) is separate.

## How to run the headless test (VM)

```bash
node core/musebot/realai/run-tasks.mjs \
  --muse-home /tmp/realai-test-home --round N \
  --out /tmp/realai-run-N --phase all
```

The runner bootstraps the test policy, spawns the daemon, runs T1–T9
plus F-1..F-5, and writes `run.json` + `queue.jsonl`. Round 3 (2026-12-11):
test-mode `PARTIAL_INTEGRATION_PASS`, real 8/8, T4 `PASS_PARTIAL`,
production `BLOCKED_P4` (VM-gated). See `TRACK-B-REPORT.md` in
`hidden_files/` for the full per-task verdicts.
