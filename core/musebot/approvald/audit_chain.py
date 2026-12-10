"""Hash-chained append-only audit log — muse-approvald (v4 §1.2).

Path: $MUSE_HOME/approvald/audit.log (JSONL). Each record carries seq,
prev_hash, hash plus the decision fields. hash = sha256(prev_hash +
canonical(record-without-hash)). Genesis prev_hash is 64 zeroes.

Verification: (1) daemon verifies the whole chain at startup, (2) each
append re-checks the previous hash, (3) S-1a / approvalctl verify
independently by recomputation. On mismatch the daemon answers
BLOCKED_CHAIN_MISMATCH and approves nothing.
"""

import hashlib
import json
import os

GENESIS_PREV_HASH = "0" * 64


def _record_hash(prev_hash, record_without_hash):
    payload = prev_hash + json.dumps(
        record_without_hash, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def read_records(path):
    """Return the list of audit records (dicts), [] when the file is absent."""
    if not os.path.exists(path):
        return []
    records = []
    with open(path, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                records.append(json.loads(line))
    return records


def verify_chain(path):
    """Recompute the whole chain. Returns (ok, error_or_None, count)."""
    records = read_records(path)
    prev = GENESIS_PREV_HASH
    for i, rec in enumerate(records):
        if rec.get("seq") != i + 1:
            return False, f"seq mismatch at record {i + 1}", len(records)
        if rec.get("prev_hash") != prev:
            return False, f"prev_hash mismatch at seq {rec.get('seq')}", len(records)
        body = {k: v for k, v in rec.items() if k != "hash"}
        if rec.get("hash") != _record_hash(prev, body):
            return False, f"hash mismatch at seq {rec.get('seq')}", len(records)
        prev = rec["hash"]
    return True, None, len(records)


def append_record(path, fields):
    """Append one record, chaining on the current tail.

    Returns (seq, hash). Raises ValueError when the existing chain does
    not verify — the caller must then BLOCK, never append past a break.
    """
    ok, err, _ = verify_chain(path)
    if not ok:
        raise ValueError(f"audit chain broken, refusing append: {err}")
    records = read_records(path)
    prev = records[-1]["hash"] if records else GENESIS_PREV_HASH
    seq = len(records) + 1
    body = {"seq": seq, "prev_hash": prev, **fields}
    digest = _record_hash(prev, body)
    record = {**body, "hash": digest}
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, sort_keys=True, separators=(",", ":"),
                            ensure_ascii=False) + "\n")
        fh.flush()
        os.fsync(fh.fileno())
    return seq, digest
