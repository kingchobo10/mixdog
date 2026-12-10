"""muse-approvald — headless Muse approval daemon (v7 spec, v4 §1.2).

Python 3.11+ standard library + SQLite3 only. No third-party packages.

  python3 -m approvald [--muse-home PATH] [--foreground]

Layout under $MUSE_HOME (v5 §4.2: env MUSE_HOME, else
~/.config/muse/muse.env, else ~/.muse):
  $MUSE_HOME/approvald/state.db   policy_versions + nonces (SQLite)
  $MUSE_HOME/approvald/audit.log  append-only hash-chained JSONL
  $MUSE_HOME/run/approvald.sock   Unix socket, dir 0770, socket 0660

The daemon evaluates POLICY ONLY (v3 §2.2). It never calls a model and
never holds a provider credential: the worker spawns nano_gpt.py after
an APPROVED decision, and the credential surrogate exchange happens
inside nano_gpt.py at the provider boundary. No process here (daemon
or Mixdog) ever sees the real key — S-1a verifies Mixdog env/argv/log
contain no hsurr:/real-token string.

Peer auth: SO_PEERCRED. Allowed when the peer uid is the daemon owner
uid, or a resolvable muse/user uid, or a member of group muse-approval
(primary gid or /etc/group membership). Anything else is
BLOCKED_SOCKET_AUTH. (Pure-gid checks would false-deny supplementary
group members, so membership is checked by uid, not only by egid.)

Startup: the full audit chain is verified before the socket is bound.
A broken chain, a missing active policy, or an unwritable audit path
refuses to serve (the process exits non-zero; the systemd unit then
reports failed and S-1a records BLOCKED_P4 — never a silent stub).
"""

import grp
import hashlib
import hmac as hmac_mod
import json
import os
import pwd
import secrets
import signal
import socket
import struct
import sys
import threading
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import audit_chain
import nonce_store
import policy_store
import protocol
from protocol import ProtocolError, approved_response, blocked_response, parse_request

SO_PEERCRED = 17  # Linux
POLICY_VERSION_FORMAT = "YYYYMMDD.N (example 20261211.1)"


def resolve_muse_home(explicit=None):
    """v5 §4.2 order: explicit arg/env MUSE_HOME, muse.env, ~/.muse."""
    if explicit:
        return os.path.abspath(explicit)
    env = os.environ.get("MUSE_HOME")
    if env:
        return os.path.abspath(env)
    muse_env = os.path.expanduser("~/.config/muse/muse.env")
    try:
        with open(muse_env, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line.startswith("MUSE_HOME="):
                    return os.path.abspath(line.split("=", 1)[1].strip())
    except OSError:
        pass
    return os.path.expanduser("~/.muse")


def _uid(name):
    try:
        return pwd.getpwnam(name).pw_uid
    except KeyError:
        return None


def _group_members(name):
    try:
        entry = grp.getgrnam(name)
    except KeyError:
        return set(), None
    members = set(entry.gr_mem)
    # users whose primary gid is the group
    for pw in pwd.getpwall():
        if pw.pw_gid == entry.gr_gid:
            members.add(pw.pw_name)
    return members, entry.gr_gid


def peer_allowed(peer_uid, peer_gid, owner_uid):
    """SO_PEERCRED allowlist (v4 §1.2, membership by uid)."""
    if peer_uid == owner_uid:
        return True
    for name in ("muse", "user"):
        uid = _uid(name)
        if uid is not None and peer_uid == uid:
            return True
    members, _gid = _group_members("muse-approval")
    try:
        peer_name = pwd.getpwuid(peer_uid).pw_name
    except KeyError:
        peer_name = None
    if peer_name and peer_name in members:
        return True
    return False


class Daemon:
    def __init__(self, muse_home):
        self.muse_home = muse_home
        self.state_dir = os.path.join(muse_home, "approvald")
        self.run_dir = os.path.join(muse_home, "run")
        self.db_path = os.path.join(self.state_dir, "state.db")
        self.audit_path = os.path.join(self.state_dir, "audit.log")
        self.sock_path = os.path.join(self.run_dir, "approvald.sock")
        self.owner_uid = os.getuid()
        self.conn = None
        self.server = None
        self._stop = threading.Event()
        # All SQLite + audit-file access is serialised behind this lock:
        # handler threads must never touch the shared connection or the
        # append-only chain concurrently (a torn chain or a torn nonce
        # consume would be a safety failure, not just a race).
        self._lock = threading.Lock()

    # -- startup ------------------------------------------------------
    def prepare(self):
        os.makedirs(self.state_dir, mode=0o700, exist_ok=True)
        os.makedirs(self.run_dir, mode=0o770, exist_ok=True)
        try:
            os.chmod(self.state_dir, 0o700)
            os.chmod(self.run_dir, 0o770)
        except OSError:
            pass
        # Ownership tightening is best-effort in test mode (no muse user
        # in this VM); production install owns the dirs muse:muse-approval.
        self.conn = policy_store.connect(self.db_path)
        nonce_store.connect(self.db_path)
        ok, err, count = audit_chain.verify_chain(self.audit_path)
        if not ok:
            raise RuntimeError(f"audit chain broken at startup: {err}")
        if policy_store.get_active_policy(self.conn) is None:
            raise RuntimeError("no active policy version in state.db")
        return count

    def serve(self):
        os.makedirs(self.run_dir, mode=0o770, exist_ok=True)
        try:
            os.unlink(self.sock_path)
        except FileNotFoundError:
            pass
        self.server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.server.bind(self.sock_path)
        try:
            os.chmod(self.sock_path, 0o660)
        except OSError:
            pass
        self.server.listen(16)
        self.server.settimeout(0.5)
        while not self._stop.is_set():
            try:
                conn, _ = self.server.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            threading.Thread(target=self._handle, args=(conn,), daemon=True).start()

    def stop(self):
        self._stop.set()
        if self.server is not None:
            try:
                self.server.close()
            except OSError:
                pass

    # -- per-connection ------------------------------------------------
    def _peer_creds(self, conn):
        raw = conn.getsockopt(socket.SOL_SOCKET, SO_PEERCRED, struct.calcsize("3i"))
        _pid, uid, gid = struct.unpack("3i", raw)
        return uid, gid

    def _handle(self, conn):
        try:
            peer_uid, peer_gid = self._peer_creds(conn)
            if not peer_allowed(peer_uid, peer_gid, self.owner_uid):
                conn.sendall((json.dumps(blocked_response(
                    "BLOCKED_SOCKET_AUTH",
                    f"peer uid={peer_uid} gid={peer_gid} not allowed")) + "\n").encode())
                return
            buf = b""
            while not buf.endswith(b"\n") and len(buf) < 65536:
                chunk = conn.recv(4096)
                if not chunk:
                    break
                buf += chunk
            if not buf.strip():
                return
            try:
                req = parse_request(buf.decode("utf-8", "replace"))
            except ProtocolError as exc:
                conn.sendall((json.dumps(blocked_response(
                    "BLOCKED_PROTOCOL", str(exc))) + "\n").encode())
                return
            try:
                # Serialised: one decision at a time, so a nonce consume
                # and its audit append can never interleave with another.
                with self._lock:
                    resp = self.dispatch(req, peer_uid)
            except Exception as exc:  # fail closed, never hang the client
                resp = blocked_response("BLOCKED_INTERNAL", f"daemon error: {exc}")
            conn.sendall((json.dumps(resp) + "\n").encode())
        except OSError:
            pass
        finally:
            try:
                conn.close()
            except OSError:
                pass

    # -- dispatch ------------------------------------------------------
    def dispatch(self, req, peer_uid):
        op = req["op"]
        if op == "status":
            policy = policy_store.get_active_policy(self.conn)
            ok, err, count = audit_chain.verify_chain(self.audit_path)
            return {"decision": "OK", "code": "OK",
                    "policy_version": policy["version"] if policy else None,
                    "audit_records": count, "audit_ok": ok, "audit_error": err,
                    "socket": self.sock_path, "muse_home": self.muse_home}
        if op == "check":
            policy = policy_store.get_active_policy(self.conn)
            return {"decision": "OK", "code": "OK",
                    "policy_version": policy["version"] if policy else None,
                    "allowlist_models": (policy or {}).get("allowlist_models"),
                    "role_bindings": (policy or {}).get("role_bindings")}
        if op == "reload_policy":
            policy = policy_store.get_active_policy(self.conn)
            if policy is None:
                return blocked_response("BLOCKED_NO_POLICY", "no active policy")
            return {"decision": "OK", "code": "OK",
                    "policy_version": policy["version"]}
        return self._approve(req, peer_uid)

    def _audit(self, fields):
        try:
            return audit_chain.append_record(self.audit_path, fields)
        except ValueError as exc:
            return None, str(exc)

    def _approve(self, req, peer_uid):
        policy = policy_store.get_active_policy(self.conn)
        now = datetime.now(timezone.utc)
        base = {
            "timestamp": now.isoformat().replace("+00:00", "Z"),
            "request_id": f"{req['run_id']}:{req['task_id']}:{req['nonce'][:8]}",
            "run_id": req["run_id"], "task_id": req["task_id"],
            "round": req["round"], "role": req["role"],
            "model_id": req["model_id"], "fixture_hash": req["fixture_hash"],
            "nonce": req["nonce"],
            "policy_version": policy["version"] if policy else None,
        }
        if policy is None:
            seq, _ = self._audit({**base, "decision": "BLOCKED",
                                  "reason": "BLOCKED_NO_POLICY"})
            return blocked_response("BLOCKED_NO_POLICY", "no active policy",
                                    None, seq, None)
        # Optional HMAC verification: only when the policy names a secret.
        secret_file = policy.get("hmac_secret_file")
        if secret_file:
            sig = req.get("signature")
            if not sig:
                seq, _ = self._audit({**base, "decision": "BLOCKED",
                                      "reason": "BLOCKED_SIGNATURE_REQUIRED"})
                return blocked_response("BLOCKED_SIGNATURE_REQUIRED",
                                        "policy requires a signature",
                                        policy["version"], seq, None)
            try:
                with open(secret_file, "rb") as fh:
                    secret = fh.read().strip()
                expect = hmac_mod.new(
                    secret, protocol.canonical({k: req[k] for k in
                                                protocol.APPROVE_REQUIRED}).encode(),
                    hashlib.sha256).hexdigest()
            except OSError:
                seq, _ = self._audit({**base, "decision": "BLOCKED",
                                      "reason": "BLOCKED_SIGNATURE_KEY"})
                return blocked_response("BLOCKED_SIGNATURE_KEY",
                                        "cannot read hmac secret file",
                                        policy["version"], seq, None)
            if not hmac_mod.compare_digest(expect, sig):
                seq, _ = self._audit({**base, "decision": "BLOCKED",
                                      "reason": "BLOCKED_SIGNATURE_MISMATCH"})
                return blocked_response("BLOCKED_SIGNATURE_MISMATCH",
                                        "signature mismatch",
                                        policy["version"], seq, None)
        # ALLOW conditions (v3 §2.2), checked in order; first failure wins.
        bindings = policy.get("role_bindings", {})
        if req["model_id"] not in (policy.get("allowlist_models") or []):
            reason = "BLOCKED_MODEL_NOT_ALLOWLISTED"
            seq, _ = self._audit({**base, "decision": "BLOCKED", "reason": reason})
            return blocked_response(reason, f"model not allowlisted: {req['model_id']}",
                                    policy["version"], seq, None)
        if bindings.get(req["role"]) != req["model_id"]:
            reason = "BLOCKED_ROLE_MODEL_MISMATCH"
            seq, _ = self._audit({**base, "decision": "BLOCKED", "reason": reason})
            return blocked_response(reason,
                                    f"role {req['role']} must use {bindings.get(req['role'])}",
                                    policy["version"], seq, None)
        fixtures = policy.get("fixtures", {})
        if req["task_id"] in fixtures and fixtures[req["task_id"]] != req["fixture_hash"]:
            reason = "BLOCKED_FIXTURE_MISMATCH"
            seq, _ = self._audit({**base, "decision": "BLOCKED", "reason": reason})
            return blocked_response(reason, "fixture_hash does not match manifest",
                                    policy["version"], seq, None)
        if req["task_id"] not in fixtures:
            reason = "BLOCKED_UNKNOWN_TASK"
            seq, _ = self._audit({**base, "decision": "BLOCKED", "reason": reason})
            return blocked_response(reason, f"unknown task: {req['task_id']}",
                                    policy["version"], seq, None)
        budget = policy.get("token_budget_per_round")
        if budget is not None and req["token_budget"] > budget:
            reason = "BLOCKED_BUDGET"
            seq, _ = self._audit({**base, "decision": "BLOCKED", "reason": reason})
            return blocked_response(reason, "token_budget exceeds policy budget",
                                    policy["version"], seq, None)
        ok, code = nonce_store.consume_nonce(self.conn, req["nonce"],
                                             base["request_id"])
        if not ok:
            reason = f"BLOCKED_{code}"
            seq, _ = self._audit({**base, "decision": "BLOCKED", "reason": reason})
            return blocked_response(reason, f"nonce rejected: {code}",
                                    policy["version"], seq, None)
        approval_id = f"appr-{secrets.token_hex(8)}"
        expires_at = (now + timedelta(seconds=600)).isoformat().replace("+00:00", "Z")
        seq, digest = self._audit({**base, "decision": "APPROVED",
                                   "reason": "approved",
                                   "approval_id": approval_id})
        if seq is None:
            return blocked_response("BLOCKED_CHAIN_MISMATCH",
                                    f"audit append failed: {digest}",
                                    policy["version"], None, None)
        return approved_response(approval_id, policy["version"], expires_at,
                                 seq, digest)


def main(argv):
    muse_home = None
    if "--muse-home" in argv:
        muse_home = argv[argv.index("--muse-home") + 1]
    home = resolve_muse_home(muse_home)
    daemon = Daemon(home)
    try:
        count = daemon.prepare()
    except RuntimeError as exc:
        print(f"muse-approvald: refusing to serve: {exc}", file=sys.stderr)
        return 1
    print(f"muse-approvald: serving {daemon.sock_path} "
          f"(muse_home={home}, audit_records={count})", flush=True)
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: daemon.stop())
    daemon.serve()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
