"""Daemon unit tests — muse-approvald (v4 §1.2).

Stdlib unittest only. Runs against a TEST MUSE_HOME (temp dir): no
systemd, no muse user/group, no /run/user. The production S-1a
preflight (muse user, linger, unit loaded/enabled) is NOT faked here —
it stays PC/operator-gated and is recorded BLOCKED_P4 in this VM.

Run: python3 -m unittest discover -s tests -v   (from approvald/)
"""
import hashlib
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import audit_chain
import nonce_store
import policy_store
import protocol

# Load approvald/__main__.py as a module named approvald_main (importing
# it as __main__ would collide with unittest's own __main__).
import importlib.util
_spec = importlib.util.spec_from_file_location(
    "approvald_main",
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                 "__main__.py"))
_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mod)
Daemon = _mod.Daemon

WORKER = "pqhaz/DeepSeek-V4.1-Flash-1017-heretic:thinking"
REVIEWER = "deepseek/deepseek-v4.1-flash-1017-abliterated:thinking"


def make_policy(fixtures=None):
    return {
        "version": "20261211.1",
        "allowlist_models": [WORKER, REVIEWER],
        "role_bindings": {"worker": WORKER, "reviewer": REVIEWER,
                          "default": WORKER},
        "fixtures": fixtures or {"T1": "a" * 64, "T4": "b" * 64},
        "token_budget_per_round": 20000,
        "hmac_secret_file": None,
    }


def _req(**over):
    base = {"op": "approve", "run_id": "r1", "task_id": "T1", "round": 0,
            "role": "worker", "model_id": WORKER, "prompt_hash": "p" * 64,
            "fixture_hash": "a" * 64, "token_budget": 8000,
            "requested_by": "worker", "nonce": "n" * 32}
    base.update(over)
    return base


class PolicyStoreTest(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.conn = policy_store.connect(os.path.join(self.d, "state.db"))

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def test_insert_activate_single_active(self):
        policy_store.insert_policy(self.conn, "20261211.1", make_policy(),
                                   "test", "2026-12-11T00:00:00Z")
        policy_store.insert_policy(self.conn, "20261211.2", make_policy(),
                                   "test", "2026-12-11T01:00:00Z")
        self.assertIsNone(policy_store.get_active_policy(self.conn))
        policy_store.activate_policy(self.conn, "20261211.1")
        self.assertEqual(policy_store.get_active_policy(self.conn)["version"],
                         "20261211.1")
        policy_store.activate_policy(self.conn, "20261211.2")
        act = policy_store.get_active_policy(self.conn)
        self.assertEqual(act["version"], "20261211.2")
        self.assertEqual(sum(1 for v in policy_store.list_versions(self.conn)
                             if v["active"]), 1)

    def test_duplicate_version_rejected(self):
        policy_store.insert_policy(self.conn, "20261211.1", make_policy(),
                                   "test", "2026-12-11T00:00:00Z")
        with self.assertRaises(Exception):
            policy_store.insert_policy(self.conn, "20261211.1", make_policy(),
                                       "test", "2026-12-11T00:00:00Z")


class NonceStoreTest(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.conn = nonce_store.connect(os.path.join(self.d, "state.db"))

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def test_first_use_ok_replay_rejected(self):
        ok, code = nonce_store.consume_nonce(self.conn, "n1", "r1")
        self.assertTrue(ok)
        ok, code = nonce_store.consume_nonce(self.conn, "n1", "r1")
        self.assertFalse(ok)
        self.assertEqual(code, "NONCE_REPLAY")

    def test_expired_nonce_rejected(self):
        past = datetime.now(timezone.utc) - timedelta(seconds=601)
        ok, _ = nonce_store.consume_nonce(self.conn, "n2", "r1", now=past)
        self.assertTrue(ok)  # consumed in the past; now it is expired+consumed
        ok, code = nonce_store.consume_nonce(self.conn, "n2", "r1")
        self.assertFalse(ok)
        self.assertEqual(code, "NONCE_REPLAY")  # consumed beats expired

    def test_replay_survives_restart(self):
        nonce_store.consume_nonce(self.conn, "n3", "r1")
        self.conn.close()
        conn2 = nonce_store.connect(os.path.join(self.d, "state.db"))
        ok, code = nonce_store.consume_nonce(conn2, "n3", "r1")
        self.assertFalse(ok)
        self.assertEqual(code, "NONCE_REPLAY")


class AuditChainTest(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.path = os.path.join(self.d, "audit.log")

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def test_append_verify_and_tamper(self):
        audit_chain.append_record(self.path, {"decision": "APPROVED"})
        audit_chain.append_record(self.path, {"decision": "BLOCKED"})
        ok, err, count = audit_chain.verify_chain(self.path)
        self.assertTrue(ok, err)
        self.assertEqual(count, 2)
        # tamper with record 1
        with open(self.path, "r", encoding="utf-8") as fh:
            lines = fh.readlines()
        rec = json.loads(lines[0])
        rec["decision"] = "BLOCKED"
        lines[0] = json.dumps(rec) + "\n"
        with open(self.path, "w", encoding="utf-8") as fh:
            fh.writelines(lines)
        ok, err, _ = audit_chain.verify_chain(self.path)
        self.assertFalse(ok)
        with self.assertRaises(ValueError):
            audit_chain.append_record(self.path, {"decision": "APPROVED"})


class ProtocolTest(unittest.TestCase):
    def test_unknown_op(self):
        with self.assertRaises(protocol.ProtocolError):
            protocol.parse_request('{"op": "explode"}')

    def test_approve_missing_field(self):
        with self.assertRaises(protocol.ProtocolError):
            protocol.parse_request(json.dumps({"op": "approve", "run_id": "r"}))

    def test_approve_ok(self):
        req = protocol.parse_request(json.dumps(_req()))
        self.assertEqual(req["role"], "worker")


class DaemonE2ETest(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp()
        self.daemon = Daemon(self.home)
        os.makedirs(self.daemon.state_dir, exist_ok=True)
        conn = policy_store.connect(self.daemon.db_path)
        policy_store.insert_policy(conn, "20261211.1", make_policy(),
                                   "test", "2026-12-11T00:00:00Z")
        policy_store.activate_policy(conn, "20261211.1")
        conn.close()
        self.daemon.prepare()
        self.thread = threading.Thread(target=self.daemon.serve, daemon=True)
        self.thread.start()
        for _ in range(100):  # wait for the socket before any call
            if os.path.exists(self.daemon.sock_path):
                break
            time.sleep(0.01)

    def tearDown(self):
        self.daemon.stop()
        self.thread.join(timeout=5)
        shutil.rmtree(self.home, ignore_errors=True)

    def call(self, req):
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(10)
        sock.connect(self.daemon.sock_path)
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

    def test_status_and_check(self):
        st = self.call({"op": "status"})
        self.assertEqual(st["policy_version"], "20261211.1")
        self.assertTrue(st["audit_ok"])
        ck = self.call({"op": "check"})
        self.assertEqual(ck["role_bindings"]["worker"], WORKER)

    def test_approve_then_replay_blocked(self):
        r1 = self.call(_req())
        self.assertEqual(r1["decision"], "APPROVED")
        self.assertIsNotNone(r1["approval_id"])
        r2 = self.call(_req())  # same nonce
        self.assertEqual(r2["decision"], "BLOCKED")
        self.assertEqual(r2["code"], "BLOCKED_NONCE_REPLAY")
        ok, _, count = audit_chain.verify_chain(self.daemon.audit_path)
        self.assertTrue(ok)
        self.assertEqual(count, 2)

    def test_deny_cases(self):
        cases = [
            (_req(model_id="bogus-xyz", nonce="d1" * 16), "BLOCKED_MODEL_NOT_ALLOWLISTED"),
            (_req(role="reviewer", model_id=WORKER, nonce="d2" * 16), "BLOCKED_ROLE_MODEL_MISMATCH"),
            (_req(fixture_hash="c" * 64, nonce="d3" * 16), "BLOCKED_FIXTURE_MISMATCH"),
            (_req(task_id="T99", nonce="d4" * 16), "BLOCKED_UNKNOWN_TASK"),
            (_req(token_budget=999999, nonce="d5" * 16), "BLOCKED_BUDGET"),
        ]
        for req, code in cases:
            resp = self.call(req)
            self.assertEqual(resp["decision"], "BLOCKED", req)
            self.assertEqual(resp["code"], code, req)

    def test_broken_chain_refuses_startup(self):
        with open(self.daemon.audit_path, "a", encoding="utf-8") as fh:
            fh.write('{"seq": 99, "prev_hash": "x", "hash": "y"}\n')
        d2 = Daemon(self.home)
        with self.assertRaises(RuntimeError):
            d2.prepare()


if __name__ == "__main__":
    unittest.main(verbosity=2)
