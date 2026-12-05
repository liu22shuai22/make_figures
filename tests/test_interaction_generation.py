"""Replay local example documents at transport boundaries. No external channel is used."""
import json
from pathlib import Path
import unittest
from unittest.mock import patch

from er_generator import LLMConnectionClosedError, LLMStreamInterruptedError, LLMTimeoutError, SILICONFLOW_BASE_URL, SpecError
from sequence_generator import sequence_from_text
from usecase_generator import usecase_from_text


EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


class InteractionGenerationTests(unittest.TestCase):
    def setUp(self):
        settings = patch("interaction_generation.llm_settings")
        self.settings = settings.start()
        self.addCleanup(settings.stop)
        self.settings.return_value = ("openai", "test", "", "")
        transport = patch("interaction_generation.llm_chat")
        self.chat = transport.start()
        self.addCleanup(transport.stop)

    def test_complete_local_documents(self):
        for generate, example in [(sequence_from_text, "login-sequence"), (usecase_from_text, "library-usecase")]:
            document = (EXAMPLES / (example + ".json")).read_text(encoding="utf8")
            self.chat.reset_mock()
            self.chat.return_value = document
            _, public = generate("测试")
            self.chat.assert_called_once()
            self.assertEqual(public["title"], json.loads(document)["title"])

    def test_usecase_repair_retains_explicit_actor(self):
        document = (EXAMPLES / "library-usecase.json").read_text(encoding="utf8")
        invalid = json.loads(document)
        invalid["actors"].append({"name": "值班员"})
        self.chat.side_effect = [LLMStreamInterruptedError("closed", json.dumps(invalid)),
                                 LLMStreamInterruptedError("closed", document)]
        with self.assertRaisesRegex(SpecError, "修正时遗漏了原文中的参与者：值班员"):
            usecase_from_text("读者借书，值班员处理申请")

    def test_modes_and_budget(self):
        self.chat.side_effect = LLMConnectionClosedError("closed")
        for generate in (usecase_from_text, sequence_from_text):
            for url, modes in [("", [True, False]), (SILICONFLOW_BASE_URL + "/", [False, True, False])]:
                with self.subTest(generate=generate.__name__, modes=modes):
                    self.settings.return_value = ("openai", "test", "", url)
                    self.chat.reset_mock()
                    with patch("interaction_generation.time.monotonic", return_value=10), self.assertRaises(LLMConnectionClosedError):
                        generate("测试", total_timeout=40)
                    calls = self.chat.call_args_list
                    self.assertEqual([c.kwargs["stream"] for c in calls], modes)
                    self.assertEqual([c.kwargs["timeout"] for c in calls], [15] * (len(modes) - 1) + [30])

    def test_expired_before_send(self):
        for generate in (sequence_from_text, usecase_from_text):
            with self.assertRaises(LLMTimeoutError):
                generate("测试", total_timeout=0)
        self.chat.assert_not_called()

    def test_usecase_checkpoint_recovers(self):
        document = (EXAMPLES / "library-usecase.json").read_text(encoding="utf8")
        partial = document.split('"links"')[0]
        self.chat.side_effect = [LLMStreamInterruptedError("closed", partial),
                                 LLMStreamInterruptedError("closed", document)]
        _, public = usecase_from_text("读者借书")
        self.assertEqual(len(public["links"]), len(json.loads(document)["links"]))
        self.assertIn("本轮只续写 JSON", self.chat.call_args.kwargs["system_prompt"])

    def test_sequence_partial_goes_to_repair(self):
        partial = '{"participants":['
        document = (EXAMPLES / "login-sequence.json").read_text(encoding="utf8")
        self.chat.side_effect = [LLMStreamInterruptedError("closed", partial),
                                 LLMStreamInterruptedError("closed", document)]
        _, public = sequence_from_text("用户登录")
        self.assertEqual(len(public["messages"]), len(json.loads(document)["messages"]))
        repair = self.chat.call_args.args[0][-1]["content"]
        self.assertEqual(json.loads(repair.split("\n")[-1])["previousOutput"], partial)
