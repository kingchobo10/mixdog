"""Policy store — muse-approvald (v4 §1.2).

SQLite table policy_versions(version TEXT PRIMARY KEY, policy_json TEXT,
sha256 TEXT, approved_by TEXT, approved_at TEXT, active INTEGER).
Exactly one row has active=1. New versions are immutable inserts;
activation is a transaction that flips the active flag.

Policy JSON shape (v1):
  {
    "version": "20261211.1",
    "allowlist_models": ["<worker id>", "<reviewer id>"],
    "role_bindings": {"worker": "<worker id>", "reviewer": "<reviewer id>",
                      "default": "<worker id>"},
    "fixtures": {"T4": "<sha256>", "T5": "<sha256>", ...},
    "token_budget_per_round": 20000,
    "hmac_secret_file": null
  }
approved_by must be "user" in production (v4). Test/policy-bootstrap
runs record their real approver ("test") instead of forging "user".
"""

import hashlib
import json
import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS policy_versions (
  version TEXT PRIMARY KEY,
  policy_json TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0
)
"""


def connect(db_path):
    # check_same_thread=False: the daemon serves each connection on its
    # own thread but serialises all DB access behind one lock (Daemon).
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(SCHEMA)
    conn.commit()
    return conn


def policy_sha256(policy_json):
    return hashlib.sha256(policy_json.encode("utf-8")).hexdigest()


def insert_policy(conn, version, policy, approved_by, approved_at):
    """Insert an immutable version. Raises sqlite3.IntegrityError on dup."""
    policy = dict(policy)
    policy["version"] = version
    policy_json = json.dumps(policy, sort_keys=True, separators=(",", ":"))
    conn.execute(
        "INSERT INTO policy_versions (version, policy_json, sha256, approved_by,"
        " approved_at, active) VALUES (?,?,?,?,?,0)",
        (version, policy_json, policy_sha256(policy_json), approved_by, approved_at),
    )
    conn.commit()
    return policy


def activate_policy(conn, version):
    """Flip active to exactly this version, in one transaction."""
    with conn:
        cur = conn.execute(
            "UPDATE policy_versions SET active=0 WHERE active=1"
        )
        cur = conn.execute(
            "UPDATE policy_versions SET active=1 WHERE version=?", (version,)
        )
        if cur.rowcount != 1:
            raise ValueError(f"no such policy version: {version}")
    return get_active_policy(conn)


def get_active_policy(conn):
    row = conn.execute(
        "SELECT version, policy_json, sha256, approved_by, approved_at"
        " FROM policy_versions WHERE active=1"
    ).fetchone()
    if row is None:
        return None
    version, policy_json, sha256, approved_by, approved_at = row
    policy = json.loads(policy_json)
    policy["_sha256"] = sha256
    policy["_approved_by"] = approved_by
    policy["_approved_at"] = approved_at
    return policy


def list_versions(conn):
    rows = conn.execute(
        "SELECT version, sha256, approved_by, approved_at, active"
        " FROM policy_versions ORDER BY version"
    ).fetchall()
    return [
        {"version": v, "sha256": s, "approved_by": a, "approved_at": t, "active": bool(x)}
        for v, s, a, t, x in rows
    ]
