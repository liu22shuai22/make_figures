import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from assistant import sandbox, skill_store as skills


class SandboxBackendTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.patches = [
            patch.object(skills, "DB_PATH", self.root / "skills.sqlite3"),
            patch.object(skills, "BUNDLE_ROOT", self.root / "bundles"),
        ]
        for change in self.patches:
            change.start()

    def tearDown(self):
        for change in reversed(self.patches):
            change.stop()
        self.temp.cleanup()

    def install(self, script: bytes, *, network: bool = False):
        skills.install("skill-owner", {
            "schema_version": 2,
            "id": "exec-skill",
            "name": "Exec Skill",
            "version": "1.0.0",
            "description": "Has scripts",
            "diagram_kind": "er",
            "triggers": ["Exec Skill"],
            "instructions": "run scripts/hello.py",
            "mode": "agent",
            "tools": ["sandbox.exec"],
            "permissions": {"exec": True, "network": network},
            "entrypoints": [{"path": "scripts/hello.py", "runtime": "python"}],
            "has_scripts": True,
            "_bundle_files": {
                "SKILL.md": b"x",
                "scripts/hello.py": script,
            },
        })

    def test_no_backend_fails_closed(self):
        self.install(b"print('hi')\n")
        with patch.object(sandbox, "selected_backend", return_value=None):
            with self.assertRaises(RuntimeError) as raised:
                sandbox.run_exec(
                    account_id="skill-owner", skill_id="exec-skill",
                    script="scripts/hello.py", interpreter="python",
                )
            self.assertIn("沙箱不可用", str(raised.exception))

    def test_native_backend_runs_python_and_blocks_escape(self):
        backend = sandbox.selected_backend()
        if backend not in {"windows", "linux", "docker"}:
            self.skipTest("no sandbox backend")
        secret = self.root / "secret.txt"
        secret.write_text("secret-value", encoding="utf-8")
        script = (
            "from pathlib import Path\n"
            "Path('out/a.txt').write_text('ok', encoding='utf-8')\n"
            "print('hi')\n"
            f"p = Path(r'{secret}')\n"
            "try:\n"
            "    print(p.read_text(encoding='utf-8'))\n"
            "except Exception as error:\n"
            "    print(type(error).__name__)\n"
        ).encode("utf-8")
        self.install(script)
        with patch.object(sandbox, "docker_available", return_value=False):
            result = sandbox.run_exec(
                account_id="skill-owner", skill_id="exec-skill",
                script="scripts/hello.py", interpreter="python",
            )
        self.assertTrue(result["ok"], result)
        self.assertIn("hi", result["stdout"])
        self.assertNotIn("secret-value", result["stdout"])
        self.assertEqual(result["artifacts"][0]["path"], "a.txt")
        self.assertIn(result["backend"], {"windows", "linux"})

    def test_native_backend_blocks_network_by_default(self):
        if sandbox.selected_backend() not in {"windows", "linux"} and not (
            os.name == "nt" and sandbox.windows_available()
        ):
            self.skipTest("no native sandbox")
        self.install(
            b"import socket\n"
            b"s = socket.socket(); s.settimeout(3)\n"
            b"try:\n"
            b"    s.connect(('1.1.1.1', 443)); print('connected')\n"
            b"except Exception as error:\n"
            b"    print(type(error).__name__)\n"
        )
        with patch.object(sandbox, "docker_available", return_value=False):
            result = sandbox.run_exec(
                account_id="skill-owner", skill_id="exec-skill",
                script="scripts/hello.py", interpreter="python",
            )
        self.assertNotIn("connected", result["stdout"])
        self.assertTrue(result["stdout"].strip())
