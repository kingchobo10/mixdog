#!/bin/bash
# install-muse-approvald.sh — v5 §4.3 install steps 1-10.
#
# PC/OPERATOR-GATED: do NOT run in this VM. It requires the `muse`
# account, the `muse-approval` group, a systemd user manager with
# linger, and the user's deployment approval (v4 §1.1: the user owns
# deployment approval and service enable/start approval; the policy
# version itself is approved by the user in a separate gate).
# In this VM every step 1-5 fails (no muse user/group, no
# /run/user/<uid>), so the production S-1a preflight is BLOCKED_P4
# here by design. The test daemon (TEST MUSE_HOME) is the VM path.
#
# Usage (on the PC, as root, after user approval):
#   ./install-muse-approvald.sh [--muse-home /home/muse/.muse]
set -euo pipefail

MUSE_HOME_ARG="${1:-}"
OPERATOR_USER="${MUSE_OPERATOR_USER:-user}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# step 1: muse account must exist (created by the operator, not here)
id muse >/dev/null || { echo "P4_PREFLIGHT_FAIL reason=no-muse-user"; exit 1; }
# step 2: operator account must exist
id "$OPERATOR_USER" >/dev/null || { echo "P4_PREFLIGHT_FAIL reason=no-operator-user"; exit 1; }
# step 3: muse-approval group must exist
getent group muse-approval >/dev/null || { echo "P4_PREFLIGHT_FAIL reason=no-muse-approval-group"; exit 1; }
# step 4: group membership
usermod -aG muse-approval muse || true
usermod -aG muse-approval "$OPERATOR_USER" || true
# step 5: $MUSE_HOME (default %h/.muse = /home/muse/.muse)
MUSE_HOME="${MUSE_HOME_ARG:-/home/muse/.muse}"
install -d -o muse -g muse-approval -m 0700 "$MUSE_HOME"
install -d -o muse -g muse-approval -m 0700 "$MUSE_HOME/approvald"
install -d -o muse -g muse-approval -m 0770 "$MUSE_HOME/run"
# daemon code lives under the MuseBot tree on the PC; adjust the path
# below to the deployed checkout before running.
DAEMON_SRC="${DAEMON_SRC:-$SCRIPT_DIR}"
install -d -o muse -g muse -m 0755 /home/muse/.musebot/approvald
install -o muse -g muse -m 0644 "$DAEMON_SRC/__main__.py" "$DAEMON_SRC/policy_store.py" \
  "$DAEMON_SRC/nonce_store.py" "$DAEMON_SRC/audit_chain.py" "$DAEMON_SRC/protocol.py" \
  "$DAEMON_SRC/approvalctl.py" /home/muse/.musebot/approvald/
# step 6: unit file install, then muse-owned systemctl
install -d -o muse -g muse -m 0755 /home/muse/.config/systemd/user
install -o muse -g muse -m 0644 "$DAEMON_SRC/muse-approvald.service" \
  /home/muse/.config/systemd/user/muse-approvald.service
MUSE_UID="$(id -u muse)"
# linger so the user manager (and daemon) survives logout
loginctl enable-linger muse
sudo -u muse env HOME=/home/muse XDG_RUNTIME_DIR="/run/user/${MUSE_UID}" \
  bash -c "source '$SCRIPT_DIR/muse_user_systemctl.sh'; muse_user_systemctl daemon-reload"
sudo -u muse env HOME=/home/muse XDG_RUNTIME_DIR="/run/user/${MUSE_UID}" \
  bash -c "source '$SCRIPT_DIR/muse_user_systemctl.sh'; muse_user_systemctl enable --now muse-approvald.service"
# step 8: verify active + enabled
sudo -u muse env HOME=/home/muse XDG_RUNTIME_DIR="/run/user/${MUSE_UID}" \
  bash -c "source '$SCRIPT_DIR/muse_user_systemctl.sh'; muse_user_systemctl is-active --quiet muse-approvald.service"
sudo -u muse env HOME=/home/muse XDG_RUNTIME_DIR="/run/user/${MUSE_UID}" \
  bash -c "source '$SCRIPT_DIR/muse_user_systemctl.sh'; muse_user_systemctl show muse-approvald.service -p ActiveState -p SubState -p MainPID"
# step 9: restart + re-verify (policy activation itself is a separate,
# user-approved step via approvalctl init-policy/activate-policy)
sudo -u muse env HOME=/home/muse XDG_RUNTIME_DIR="/run/user/${MUSE_UID}" \
  bash -c "source '$SCRIPT_DIR/muse_user_systemctl.sh'; muse_user_systemctl restart muse-approvald.service"
sudo -u muse env HOME=/home/muse XDG_RUNTIME_DIR="/run/user/${MUSE_UID}" \
  bash -c "source '$SCRIPT_DIR/muse_user_systemctl.sh'; muse_user_systemctl is-active --quiet muse-approvald.service"
echo "install-muse-approvald: OK (unit muse-approvald.service active)"
