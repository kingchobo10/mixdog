#!/usr/bin/env python3
"""approvalctl — CLI client for muse-approvald (v4 §1.2).

  approvalctl --muse-home PATH status
  approvalctl --muse-home PATH check
  approvalctl --muse-home PATH verify-chain
  approvalctl --muse-home PATH init-policy --version 20261211.1 \\
      --policy-file policy.json --approved-by test
  approvalctl --muse-home PATH activate-policy --version 20261211.1
  approvalctl --muse-home PATH approve --run R1 --task T1 --round 0 \\
      --role worker --model-id <id> --prompt-hash <sha256> \\
      --fixture-hash <sha256> --token-budget 8000 --requested-by worker

init-policy records the real approver. Production policy versions must
carry approved_by=user (user approval gate, v4 §1.1); test/bootstrap
runs record approved_by=test and must never be presented as user
approval. Activating a policy is a separate explicit step.
"""

import argparse
import hashlib
import json
import os
import socket
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import audit_chain
import policy_store


def resolve_muse_home(explicit=None):
    """Same resolution as approvald.__main__ (v5 §4.2). Duplicated here
    on purpose: approvalctl must not import __main__ (that would import
    the running program itself)."""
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


def _sock_path(muse_home):
    return os.path.join(muse_home, "run", "approvald.sock")


def _call(muse_home, req, timeout=10):
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    sock.connect(_sock_path(muse_home))
    try:
        sock.sendall((json.dumps(req) + "\n").encode())
        buf = b""
        while not buf.endswith(b"\n"):
            chunk = sock.recv(4096)
            if not chunk:
                break
            buf += chunk
        return json.loads(buf.decode())
    finally:
        sock.close()


def _now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def cmd_status(args):
    print(json.dumps(_call(args.muse_home, {"op": "status"}), indent=2))
    return 0


def cmd_check(args):
    print(json.dumps(_call(args.muse_home, {"op": "check"}), indent=2))
    return 0


def cmd_verify_chain(args):
    path = os.path.join(args.muse_home, "approvald", "audit.log")
    ok, err, count = audit_chain.verify_chain(path)
    print(json.dumps({"audit_ok": ok, "error": err, "records": count}))
    return 0 if ok else 1


def cmd_init_policy(args):
    import secrets
    with open(args.policy_file, "r", encoding="utf-8") as fh:
        policy = json.load(fh)
    home = args.muse_home
    os.makedirs(os.path.join(home, "approvald"), exist_ok=True)
    conn = policy_store.connect(os.path.join(home, "approvald", "state.db"))
    policy_store.insert_policy(conn, args.version, policy,
                               args.approved_by, _now_iso())
    print(json.dumps({"inserted": args.version, "approved_by": args.approved_by,
                      "sha256": hashlib.sha256(
                          json.dumps({**policy, "version": args.version},
                                     sort_keys=True, separators=(",", ":")
                                     ).encode()).hexdigest()}))
    return 0


def cmd_activate_policy(args):
    conn = policy_store.connect(
        os.path.join(args.muse_home, "approvald", "state.db"))
    policy = policy_store.activate_policy(conn, args.version)
    print(json.dumps({"active": policy["version"],
                      "approved_by": policy["_approved_by"]}))
    return 0


def cmd_approve(args):
    import secrets
    req = {
        "op": "approve",
        "run_id": args.run, "task_id": args.task, "round": args.round,
        "role": args.role, "model_id": args.model_id,
        "prompt_hash": args.prompt_hash, "fixture_hash": args.fixture_hash,
        "token_budget": args.token_budget, "requested_by": args.requested_by,
        "nonce": secrets.token_hex(16),
    }
    resp = _call(args.muse_home, req)
    print(json.dumps(resp, indent=2))
    return 0 if resp.get("decision") == "APPROVED" else 1


def main(argv):
    parser = argparse.ArgumentParser(prog="approvalctl")
    parser.add_argument("--muse-home", default=None,
                        help="MUSE_HOME (default: resolve per v5 §4.2)")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    sub.add_parser("check")
    sub.add_parser("verify-chain")
    p = sub.add_parser("init-policy")
    p.add_argument("--version", required=True)
    p.add_argument("--policy-file", required=True)
    p.add_argument("--approved-by", required=True)
    p = sub.add_parser("activate-policy")
    p.add_argument("--version", required=True)
    p = sub.add_parser("approve")
    p.add_argument("--run", required=True)
    p.add_argument("--task", required=True)
    p.add_argument("--round", type=int, default=0)
    p.add_argument("--role", required=True, choices=("worker", "reviewer"))
    p.add_argument("--model-id", required=True)
    p.add_argument("--prompt-hash", required=True)
    p.add_argument("--fixture-hash", required=True)
    p.add_argument("--token-budget", type=int, default=8000)
    p.add_argument("--requested-by", default="worker")
    args = parser.parse_args(argv)
    args.muse_home = resolve_muse_home(args.muse_home)
    handlers = {"status": cmd_status, "check": cmd_check,
                "verify-chain": cmd_verify_chain,
                "init-policy": cmd_init_policy,
                "activate-policy": cmd_activate_policy,
                "approve": cmd_approve}
    return handlers[args.cmd](args)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
