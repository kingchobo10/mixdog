"""Approval daemon protocol — muse-approvald (v7 spec).

JSON-line request/response validation and decision codes. No I/O here;
the server (__main__.py) owns sockets, the stores own SQLite/JSONL.

Request ops (v3 §2.2): approve, check, reload_policy, status.
Response decisions: APPROVED or BLOCKED + code, policy_version,
audit_seq, audit_hash. BLOCKED is never an approval: no approval_id is
issued on a BLOCKED response.
"""

import json

OPS = ("approve", "check", "reload_policy", "status")

# approve request fields (v3 §2.2). signature is accepted and its hash is
# audited, but verification is optional: only enforced when the active
# policy names an hmac_secret_file. See policy_store.py.
APPROVE_REQUIRED = (
    "run_id", "task_id", "round", "role", "model_id", "prompt_hash",
    "fixture_hash", "token_budget", "requested_by", "nonce",
)
APPROVE_OPTIONAL = ("signature", "inject_phase")

ROLES = ("worker", "reviewer")


class ProtocolError(ValueError):
    """Malformed request. The daemon answers BLOCKED, never APPROVED."""


def canonical(obj):
    """Stable JSON for hashing: sorted keys, no whitespace."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def parse_request(line):
    """Parse one JSON line into a request dict, or raise ProtocolError."""
    if isinstance(line, bytes):
        line = line.decode("utf-8", "replace")
    if not isinstance(line, str) or not line.strip():
        raise ProtocolError("empty request")
    try:
        req = json.loads(line)
    except json.JSONDecodeError as exc:
        raise ProtocolError(f"invalid JSON: {exc}") from exc
    if not isinstance(req, dict):
        raise ProtocolError("request must be a JSON object")
    op = req.get("op")
    if op not in OPS:
        raise ProtocolError(f"unknown op: {op!r}")
    if op == "approve":
        missing = [f for f in APPROVE_REQUIRED if req.get(f) in (None, "")]
        if missing:
            raise ProtocolError(f"approve missing fields: {','.join(missing)}")
        if req["role"] not in ROLES:
            raise ProtocolError(f"unknown role: {req['role']!r}")
        if not isinstance(req["round"], int) or req["round"] < 0:
            raise ProtocolError("round must be a non-negative integer")
        if not isinstance(req["token_budget"], int) or req["token_budget"] < 0:
            raise ProtocolError("token_budget must be a non-negative integer")
    return req


def blocked_response(code, reason, policy_version=None, audit_seq=None, audit_hash=None):
    return {
        "decision": "BLOCKED",
        "code": code,
        "reason": reason,
        "approval_id": None,
        "policy_version": policy_version,
        "expires_at": None,
        "audit_seq": audit_seq,
        "audit_hash": audit_hash,
    }


def approved_response(approval_id, policy_version, expires_at, audit_seq, audit_hash):
    return {
        "decision": "APPROVED",
        "code": "OK",
        "reason": "approved",
        "approval_id": approval_id,
        "policy_version": policy_version,
        "expires_at": expires_at,
        "audit_seq": audit_seq,
        "audit_hash": audit_hash,
    }
