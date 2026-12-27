import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import api
import auth
import request_limits
from assistant import session_log, session_store


class SessionStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.patch = patch.object(session_store, "DB_PATH", Path(self.temp.name) / "sessions.db")
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.temp.cleanup()

    def test_append_is_ordered_and_owner_scoped(self):
        session = session_store.create("alice", title="新对话", kind="usecase", surface="workbench")
        session_store.append("alice", session["id"], [("user_message", {"text": "你好"})])
        session_store.append("alice", session["id"], [("model_output", {"text": "在", "visible": True})])
        log = session_store.events("alice", session["id"])
        self.assertEqual([item["seq"] for item in log], [1, 2])
        self.assertIsNone(session_store.get("bob", session["id"]))
        self.assertIsNone(session_store.events("bob", session["id"]))

    def test_fork_copies_prefix_and_leaves_original(self):
        session = session_store.create("alice", title="图书", kind="usecase", surface="workbench")
        session_store.append("alice", session["id"], [
            ("user_message", {"text": "第一问"}),
            ("model_output", {"text": "第一答", "visible": True}),
            ("user_message", {"text": "第二问"}),
        ])
        child = session_store.fork("alice", session["id"], 2)
        self.assertEqual(child["parent_id"], session["id"])
        self.assertEqual(child["fork_seq"], 2)
        self.assertEqual([item["payload"].get("text") for item in session_store.events("alice", child["id"])],
                         ["第一问", "第一答"])
        self.assertEqual(len(session_store.events("alice", session["id"])), 3)

    def test_delete_removes_events(self):
        session = session_store.create("alice", title="x", kind="er", surface="welcome")
        session_store.append("alice", session["id"], [("user_message", {"text": "hi"})])
        self.assertTrue(session_store.delete("alice", session["id"]))
        self.assertIsNone(session_store.get("alice", session["id"]))
        self.assertFalse(session_store.delete("bob", session["id"]))

    def test_history_uses_summary_then_recent_turns(self):
        events = [
            {"seq": 1, "type": "user_message", "payload": {"text": "旧问题"}},
            {"seq": 2, "type": "model_output", "payload": {"text": "旧回答", "visible": True}},
            {"seq": 3, "type": "summary", "payload": {"text": "此前对话摘要：旧问题", "through_seq": 2}},
            {"seq": 4, "type": "user_message", "payload": {"text": "新问题"}},
            {"seq": 5, "type": "model_output", "payload": {"text": "新回答", "visible": True}},
        ]
        history = session_log.history_from_events(events)
        self.assertEqual(history[0]["text"], "此前对话摘要：旧问题")
        self.assertEqual([item["text"] for item in history[1:]], ["新问题", "新回答"])

    def test_restore_keeps_unconfirmed_changeset(self):
        events = [
            {"seq": 1, "type": "user_message", "payload": {"text": "改名"}},
            {"seq": 2, "type": "changeset_proposed", "payload": {"type": "changeset", "diagram_kind": "usecase"}},
            {"seq": 3, "type": "model_output", "payload": {"text": "请确认", "visible": True}},
        ]
        view = session_log.restore_view(events)
        self.assertEqual(view["changeset"]["diagram_kind"], "usecase")
        session_log_events = events + [{"seq": 4, "type": "applied", "payload": {}}]
        self.assertIsNone(session_log.restore_view(session_log_events)["changeset"])


class SessionApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.patches = [
            patch.object(auth, "DB_PATH", root / "auth.db"),
            patch.object(request_limits, "DB_PATH", root / "limits.db"),
            patch.object(session_store, "DB_PATH", root / "sessions.db"),
            patch.object(request_limits, "BUSY_WAIT_SECONDS", 0),
        ]
        for item in self.patches:
            item.start()
        auth._init_table()
        self.a = auth.open_session("alice")
        self.b = auth.open_session("bob")
        self.client = TestClient(api.app)

    def tearDown(self):
        self.client.close()
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def headers(self, token):
        return {"Authorization": "Bearer " + token}

    def test_login_turn_creates_session_and_reload_restores_chat(self):
        first = self.client.post("/api/assistant/turn", headers=self.headers(self.a),
                                 json={"message": "怎么开始", "surface": "welcome"})
        self.assertEqual(first.status_code, 200, first.text)
        session_id = first.json()["session_id"]
        self.assertTrue(session_id)
        loaded = self.client.get(f"/api/assistant/sessions/{session_id}", headers=self.headers(self.a))
        self.assertEqual(loaded.status_code, 200, loaded.text)
        texts = [item["text"] for item in loaded.json()["view"]["messages"]]
        self.assertEqual(texts[0], "怎么开始")
        self.assertTrue(texts[1])
        hidden = self.client.get(f"/api/assistant/sessions/{session_id}", headers=self.headers(self.b))
        self.assertEqual(hidden.status_code, 404)

    def test_context_comes_from_log_not_client_history(self):
        first = self.client.post("/api/assistant/turn", headers=self.headers(self.a),
                                 json={"message": "怎么开始", "surface": "welcome"})
        session_id = first.json()["session_id"]
        seen = {}

        def fake_run(message, **kwargs):
            seen["history"] = kwargs.get("history")
            from assistant.types import TurnMessage, TurnResult
            return TurnResult("local_faq", [TurnMessage("bot", "继续")])

        with patch("assistant.run_turn", side_effect=fake_run):
            second = self.client.post("/api/assistant/turn", headers=self.headers(self.a), json={
                "message": "然后呢",
                "surface": "welcome",
                "session_id": session_id,
                "history": [{"role": "user", "text": "伪造历史"}],
            })
        self.assertEqual(second.status_code, 200, second.text)
        texts = [item["text"] for item in seen["history"]]
        self.assertIn("怎么开始", texts)
        self.assertNotIn("伪造历史", texts)

    def test_fork_delete_and_save_toggle(self):
        first = self.client.post("/api/assistant/turn", headers=self.headers(self.a),
                                 json={"message": "怎么开始", "surface": "welcome"})
        session_id = first.json()["session_id"]
        fork = self.client.post(f"/api/assistant/sessions/{session_id}/fork?seq=1", headers=self.headers(self.a))
        self.assertEqual(fork.status_code, 200, fork.text)
        child = fork.json()["session"]["id"]
        self.assertNotEqual(child, session_id)
        original = self.client.get(f"/api/assistant/sessions/{session_id}", headers=self.headers(self.a))
        self.assertGreaterEqual(len(original.json()["events"]), 2)
        self.assertEqual(self.client.delete(f"/api/assistant/sessions/{child}", headers=self.headers(self.a)).status_code, 200)
        self.assertEqual(self.client.get(f"/api/assistant/sessions/{child}", headers=self.headers(self.a)).status_code, 404)
        self.client.put("/api/assistant/sessions/settings", headers=self.headers(self.a), json={"save": False})
        skipped = self.client.post("/api/assistant/turn", headers=self.headers(self.a),
                                   json={"message": "怎么开始", "surface": "welcome"})
        self.assertEqual(skipped.status_code, 200, skipped.text)
        self.assertNotIn("session_id", skipped.json())

    def test_traces_read_session_steps(self):
        self.client.post("/api/assistant/turn", headers=self.headers(self.a),
                         json={"message": "怎么开始", "surface": "welcome"})
        traces = self.client.get("/api/assistant/traces", headers=self.headers(self.a))
        self.assertEqual(traces.status_code, 200, traces.text)
        self.assertTrue(traces.json()["turns"])
        self.assertIn("steps", traces.json()["turns"][0])


if __name__ == "__main__":
    unittest.main()
