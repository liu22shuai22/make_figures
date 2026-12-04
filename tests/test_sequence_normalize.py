import json
import unittest
from pathlib import Path

from er_generator import SpecError
from sequence_generator import normalize_sequence_spec, public_sequence_spec
from spec_acceptance import accept_spec


ROOT = Path(__file__).resolve().parents[1]


class SequenceNormalizeTests(unittest.TestCase):
    def test_login_sample(self):
        raw = json.loads((ROOT / "examples" / "login-sequence.json").read_text(encoding="utf-8"))
        model = normalize_sequence_spec(raw)
        public = public_sequence_spec(model)
        self.assertEqual(public["kind"], "sequence")
        self.assertEqual(len(public["participants"]), 4)
        self.assertEqual(len(public["messages"]), 6)
        self.assertEqual(public["messages"][0]["type"], "sync")
        self.assertEqual(public["messages"][3]["type"], "return")

    def test_requires_two_participants(self):
        with self.assertRaises(SpecError):
            normalize_sequence_spec({
                "title": "x",
                "participants": [{"id": "p1", "name": "用户", "kind": "actor"}],
                "messages": [{"from": "p1", "to": "p1", "label": "自调用", "type": "sync"}],
            })

    def test_accept_spec(self):
        raw = json.loads((ROOT / "examples" / "login-sequence.json").read_text(encoding="utf-8"))
        result = accept_spec("用户登录", raw, "sequence")
        self.assertEqual(result["status"], "accepted")


if __name__ == "__main__":
    unittest.main()
