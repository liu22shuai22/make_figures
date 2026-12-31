import json
import unittest
from pathlib import Path

from sequence_generator import init_font, layout_sequence, normalize_sequence_spec, render_sequence_spec


ROOT = Path(__file__).resolve().parents[1]


class SequenceRenderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_font()

    def test_render_login_png(self):
        raw = json.loads((ROOT / "examples" / "login-sequence.json").read_text(encoding="utf-8"))
        model = normalize_sequence_spec(raw)
        diagrams = render_sequence_spec(model, image_format="png")
        self.assertEqual(len(diagrams), 1)
        self.assertGreater(len(diagrams[0]["content"]), 1000)
        self.assertTrue(diagrams[0]["filename"].endswith(".png"))
        quality = diagrams[0]["layout"]["sequenceQuality"]
        self.assertEqual(quality["overlaps"], 0)
        entities = diagrams[0]["layout"]["entities"]
        self.assertEqual([item["entity"] for item in entities], [p["name"] for p in model["participants"]])
        messages = diagrams[0]["layout"]["messages"]
        self.assertEqual(len(messages), len(model["messages"]))
        self.assertEqual([item["index"] for item in messages], list(range(len(model["messages"]))))
        self.assertTrue(all(item["height"] > 0 and item["width"] > 0 for item in messages))

    def test_long_self_call_uses_inner_gap_after_column_reversal(self):
        raw = json.loads((ROOT / "examples" / "login-sequence.json").read_text(encoding="utf-8"))
        model = normalize_sequence_spec(raw)
        last = len(model["participants"]) - 1
        label = "检查账户可用状态并记录本次登录时间及设备信息"
        model["messages"].append({"from": last, "to": last, "label": label, "type": "sync"})
        auto = layout_sequence(model)
        self.assertLess(auto["loop_ends"][last], auto["xs"][last])
        lines = auto["captions"][-1].splitlines()
        self.assertEqual("".join(lines), label)
        self.assertGreater(len(lines), 1)
        self.assertLessEqual(max(map(len, lines)) - min(map(len, lines)), 1)
        pinned = {p["name"]: (-x, 0) for p, x in zip(model["participants"], auto["xs"])}
        manual = layout_sequence(model, positions=pinned)
        self.assertGreater(manual["loop_ends"][last], manual["xs"][last])
        cx, _, width, _ = manual["label_boxes"][-1]
        self.assertGreater(cx - width / 2, manual["xs"][last])
        self.assertLess(cx + width / 2, manual["xs"][last - 1])

    def test_manual_participant_positions(self):
        raw = json.loads((ROOT / "examples" / "login-sequence.json").read_text(encoding="utf-8"))
        model = normalize_sequence_spec(raw)
        auto = layout_sequence(model)
        pinned = {
            participant["name"]: (auto["xs"][index] + (0.4 if index == 0 else 0.0), auto["heads"][index][1])
            for index, participant in enumerate(model["participants"])
        }
        manual = layout_sequence(model, positions=pinned)
        self.assertAlmostEqual(manual["xs"][0], auto["xs"][0] + 0.4)
        for index in range(1, len(auto["xs"])):
            self.assertAlmostEqual(manual["xs"][index], auto["xs"][index])


if __name__ == "__main__":
    unittest.main()
