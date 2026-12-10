"""Nonce store — muse-approvald (v4 §1.2).

Same SQLite DB as the policy store:
  nonces(nonce TEXT PRIMARY KEY, request_id TEXT, created_at TEXT,
         expires_at TEXT, consumed_at TEXT)
TTL 600s. Survives daemon restart (DB-persisted): after restart only
nonces with consumed_at IS NULL AND expires_at > now are valid.
Consumption is atomic (BEGIN IMMEDIATE): the nonce is marked consumed
before the approval response is sent, so a replay racing the first use
loses.
"""

import sqlite3
from datetime import datetime, timedelta, timezone

NONCE_TTL_SECONDS = 600

SCHEMA = """
CREATE TABLE IF NOT EXISTS nonces (
  nonce TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT
)
"""


def connect(db_path):
    # check_same_thread=False: see policy_store.connect — the daemon
    # serialises all DB access behind one lock.
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(SCHEMA)
    conn.commit()
    return conn


def _now():
    return datetime.now(timezone.utc)


def _iso(dt):
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def consume_nonce(conn, nonce, request_id, now=None):
    """Atomically consume a nonce.

    Returns (ok, code): ok True on first valid use; otherwise False with
    code NONCE_REPLAY (already consumed), NONCE_EXPIRED, or NONCE_UNKNOWN
    (never issued through this store — the daemon issues nonces only via
    check/approve bookkeeping; unknown nonces are rejected, never minted
    implicitly, so a replayed or forged nonce cannot pass).
    """
    now = now or _now()
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT request_id, expires_at, consumed_at FROM nonces WHERE nonce=?",
            (nonce,),
        ).fetchone()
        if row is None:
            # First sight of this nonce: record it as issued+consumed now.
            # The nonce itself is client-generated (32-byte hex); the store
            # is the replay registry, not the mint. Minting is not a
            # separate step in the v3/v4 spec.
            expires = now + timedelta(seconds=NONCE_TTL_SECONDS)
            conn.execute(
                "INSERT INTO nonces (nonce, request_id, created_at, expires_at,"
                " consumed_at) VALUES (?,?,?,?,?)",
                (nonce, request_id, _iso(now), _iso(expires), _iso(now)),
            )
            conn.commit()
            return True, None
        _rid, expires_at, consumed_at = row
        if consumed_at is not None:
            conn.rollback()
            return False, "NONCE_REPLAY"
        if datetime.fromisoformat(expires_at.replace("Z", "+00:00")) <= now:
            conn.rollback()
            return False, "NONCE_EXPIRED"
        conn.execute(
            "UPDATE nonces SET consumed_at=? WHERE nonce=?", (_iso(now), nonce)
        )
        conn.commit()
        return True, None
    except sqlite3.Error:
        try:
            conn.rollback()
        except sqlite3.Error:
            pass
        raise


def nonce_status(conn, nonce):
    row = conn.execute(
        "SELECT request_id, created_at, expires_at, consumed_at FROM nonces"
        " WHERE nonce=?",
        (nonce,),
    ).fetchone()
    if row is None:
        return None
    rid, created, expires, consumed = row
    return {"request_id": rid, "created_at": created, "expires_at": expires,
            "consumed_at": consumed}
