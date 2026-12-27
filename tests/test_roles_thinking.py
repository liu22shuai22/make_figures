import unittest
from unittest.mock import patch

from assistant.model import chat_with_tools
from llm_capabilities import apply_thinking, capabilities
from llm_providers import load_store, provider_for_role
from request_scope import RequestScope, current_scope


MAIN = {
    "id": "main",
    "name": "main",
    "kind": "openai",
    "base_url": "https://api.deepseek.com/v1",
    "model": "deepseek-chat",
    "api_key": "k-main",
}
REVIEW = {
    "id": "review",
    "name": "review",
    "kind": "openai",
    "base_url": "https://api.deepseek.com/v1",
    "model": "deepseek-reasoner",
    "api_key": "k-review",
}


class RoleThinkingTests(unittest.TestCase):
    def setUp(self):
        self.store = {
            "active_id": "main",
            "providers": [MAIN, REVIEW],
            "roles": {"review": "review"},
        }
        self.marker = current_scope.set(RequestScope("u", dict(self.store)))

    def tearDown(self):
        current_scope.reset(self.marker)

    def test_unset_role_falls_back_to_active(self):
        self.assertEqual(provider_for_role("main")["id"], "main")
        self.assertEqual(provider_for_role("route")["id"], "main")
        self.assertEqual(provider_for_role("review")["id"], "review")

    def test_load_store_keeps_roles(self):
        loaded = load_store()
        self.assertEqual(loaded["roles"]["review"], "review")
        self.assertEqual(provider_for_role("summary")["api_key"], "k-main")

    def test_thinking_capability_and_default_off(self):
        flash = {
            "kind": "openai",
            "base_url": "https://api.siliconflow.cn/v1",
            "model": "deepseek-ai/DeepSeek-V4.1-Flash",
        }
        self.assertTrue(capabilities(flash)["supports_thinking"])
        body = {}
        apply_thinking(body, flash, enabled=False)
        self.assertEqual(body["enable_thinking"], False)
        apply_thinking(body, flash, enabled=True, level="high")
        self.assertEqual(body["enable_thinking"], True)
        self.assertEqual(body["thinking_budget"], 8192)
        plain = {"kind": "openai", "base_url": "https://api.openai.com/v1", "model": "gpt-4o-mini"}
        self.assertFalse(capabilities(plain)["supports_thinking"])

    def test_chat_with_tools_uses_main_and_keeps_thinking_off(self):
        tools = [{"name": "add_node", "description": "d", "parameters": {"type": "object", "properties": {}}}]
        reply = {"choices": [{"message": {"content": "ok", "tool_calls": []}}]}
        with patch("er_generator._http_json", return_value=reply) as http:
            chat_with_tools([{"role": "user", "content": "go"}], tools, system="s")
        body = http.call_args.args[2]
        self.assertEqual(body["model"], "deepseek-chat")
        self.assertEqual(body.get("thinking"), {"type": "disabled"})

    def test_chat_with_tools_enables_thinking_when_asked(self):
        current_scope.get().thinking = True
        current_scope.get().thinking_budget = "low"
        tools = [{"name": "add_node", "description": "d", "parameters": {"type": "object", "properties": {}}}]
        reply = {"choices": [{"message": {"content": "ok", "tool_calls": []}}]}
        with patch("er_generator._http_json", return_value=reply) as http:
            chat_with_tools([{"role": "user", "content": "go"}], tools, system="s")
        self.assertEqual(http.call_args.args[2].get("thinking"), {"type": "enabled"})

    def test_review_role_selects_review_channel(self):
        from er_generator import llm_settings
        self.assertEqual(llm_settings(role="review")[1], "deepseek-reasoner")
        self.assertEqual(llm_settings(role="main")[1], "deepseek-chat")
        self.assertEqual(llm_settings()[1], "deepseek-chat")


class RoleApiTests(unittest.TestCase):
    def test_set_roles_drops_unknown_ids(self):
        from llm_providers import public_store, set_roles

        marker = current_scope.set(RequestScope("u", {
            "active_id": "main",
            "providers": [MAIN, REVIEW],
            "roles": {},
        }))
        try:
            saved = set_roles({"review": "review", "main": "missing"})
            self.assertEqual(saved["roles"], {"review": "review"})
            self.assertTrue(saved["providers"][0]["capabilities"]["supports_thinking"])
            self.assertEqual(public_store()["browser_store"]["roles"]["review"], "review")
        finally:
            current_scope.reset(marker)


if __name__ == "__main__":
    unittest.main()
