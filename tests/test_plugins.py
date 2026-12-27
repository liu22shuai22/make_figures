import unittest
from pathlib import Path

from assistant.catalog import CATALOG
from assistant.plugins import HOOKS, loaded, ops_modules, runtime_tools, ui_cards
from assistant.plugins.base import Plugin
from assistant.policy import check_access
from assistant.registry import TOOLS, run_tool
from assistant.types import TurnContext


class PluginTests(unittest.TestCase):
    def test_builtin_plugins_cover_catalog_and_ops(self):
        names = {plugin.name for plugin in loaded()}
        self.assertEqual(names, {
            "core", "faq", "web-lookup", "ops", "ops-er", "ops-usecase",
            "ops-sequence", "ops-flow", "skills", "sandbox", "lit", "paper", "spawn",
        })
        self.assertEqual(set(CATALOG), set(TOOLS))
        self.assertEqual(set(ops_modules()), {"flow", "er", "usecase", "sequence"})
        self.assertTrue({"paper.list", "sandbox.exec", "lit.fetch", "skill.read_reference"} <= runtime_tools())
        self.assertIn("changeset", ui_cards())
        self.assertTrue(all(isinstance(plugin, Plugin) for plugin in loaded()))
        self.assertTrue(all(set(plugin.hooks) <= set(HOOKS) for plugin in loaded()))

    def test_plugins_are_only_loaded_from_the_builtin_package(self):
        root = Path(__file__).resolve().parents[1] / "assistant" / "plugins"
        self.assertTrue((root / "ops_flow" / "__init__.py").is_file())
        self.assertFalse((root.parent / "user_plugins").exists())

    def test_before_tool_hook_keeps_login_and_kind_gates(self):
        guest = TurnContext(message="把学生改成学员", surface="workbench", diagram_kind="er", authenticated=False)
        blocked = run_tool("draft.propose_rename", guest)
        self.assertEqual(blocked.trace.get("blocked"), "auth")
        self.assertIsNotNone(check_access("draft.propose_rename", guest))
        welcome = TurnContext(message="检查", surface="welcome", diagram_kind="er", authenticated=True)
        blocked = run_tool("draft.open_review", welcome)
        self.assertEqual(blocked.trace.get("blocked"), "not_workbench")
