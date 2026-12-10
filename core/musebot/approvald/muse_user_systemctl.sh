#!/bin/bash
# muse_user_systemctl — v7 §1.1 helper, verbatim logic.
#
# Runs `systemctl --user` against the `muse` user manager. A bare
# `systemctl --user` in a root shell would operate root's user manager,
# so it is forbidden here. The helper picks the D-Bus address
# deterministically: $XDG_RUNTIME_DIR/bus first, else
# $XDG_RUNTIME_DIR/systemd/private; neither present -> fail (S-1a #5).
#
# Usage: muse_user_systemctl <systemctl args...>
# Requires: XDG_RUNTIME_DIR set (to /run/user/<muse uid>), and the
# caller must already be running as muse (install script uses
# `sudo -u muse` / `runuser -u muse` around this helper; see
# install-muse-approvald.sh step 6/8/9).
muse_user_systemctl() {
  local runtime="${XDG_RUNTIME_DIR:-}"
  if [ -z "$runtime" ]; then
    echo "muse_user_systemctl: XDG_RUNTIME_DIR is required" >&2
    return 1
  fi

  local bus="$runtime/bus"
  local priv="$runtime/systemd/private"

  if [ -S "$bus" ]; then
    # 정상 세션 bus가 있으면 bus를 우선 사용한다.
    env DBUS_SESSION_BUS_ADDRESS="unix:path=$bus" systemctl --user "$@"
  elif [ -S "$priv" ]; then
    # bus가 없고 user manager private D-Bus socket만 있으면 private socket을 사용한다.
    env DBUS_SESSION_BUS_ADDRESS="unix:path=$priv" systemctl --user "$@"
  else
    echo "muse_user_systemctl: no user bus or systemd/private socket under $runtime" >&2
    return 1
  fi
}

# When sourced, only the function is defined. When executed directly,
# forward the arguments (convenience for manual checks).
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  muse_user_systemctl "$@"
fi
