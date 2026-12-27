"""Academic skill zip import, references, artifacts, and lit.fetch allowlist."""
from __future__ import annotations

import base64
import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import api
import auth
import request_limits
from assistant import artifacts
from assistant import lit_fetch
from assistant import skill_md
from assistant import skill_ref_tools
from assistant import skill_store as skills
from assistant import session_store


def _zip_bytes(files: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return buffer.getvalue()


class AcademicSkillsCompatTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.patches = [
            patch.object(module, 'DB_PATH', root / name)
            for module, name in [
                (skills, 'skills.db'),
                (artifacts, 'artifacts.db'),
                (auth, 'auth.db'),
                (session_store, 'sessions.db'),
                (request_limits, 'limits.db'),
            ]
        ]
        self.patches.append(patch.object(skills, 'BUNDLE_ROOT', root / 'bundles'))
        self.patches.append(patch.object(artifacts, 'BLOB_ROOT', root / 'artifact-blobs'))
        for item in self.patches:
            item.start()
        auth._init_table()
        self.token = auth.open_session('academic-owner')
        self.client = TestClient(api.app)
        self.headers = {'Authorization': 'Bearer ' + self.token}

    def tearDown(self):
        self.client.close()
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def test_agents_prefix_and_limits(self):
        md = b"""---
name: research-writing-skill
description: Chinese-first research paper writing skill for Semantic Sand academic compatibility tests.
---

Write papers into paper.* tools. Use skill.read_reference for references.
"""
        data = _zip_bytes({
            'SKILL.md': md,
            'agents/openai.yaml': b'name: research-writing-skill\n',
            'references/guide.md': b'# Guide\nUse clear claims.\n',
        })
        package = skill_md.parse_skill_zip(data)
        self.assertEqual(package['id'], 'research-writing-skill')
        self.assertEqual(package['mode'], 'agent')
        self.assertIsNone(package['diagram_kind'])
        self.assertIn('agents/openai.yaml', package['_bundle_files'])
        self.assertIn('references/guide.md', package['_bundle_files'])

        encoded = base64.b64encode(data).decode('ascii')
        self.assertEqual(
            self.client.post('/api/assistant/skills', headers=self.headers, json={'zip_base64': encoded}).status_code,
            200,
        )
        bundle = skills.BUNDLE_ROOT / 'academic-owner' / 'research-writing-skill'
        self.assertTrue((bundle / 'agents' / 'openai.yaml').is_file())
        self.assertTrue((bundle / 'references' / 'guide.md').is_file())

        listed = skill_ref_tools.run_ref_tool(
            'academic-owner', 'research-writing-skill', 'skill.list_references', {'prefix': 'references/'},
        )
        self.assertTrue(any(item['path'] == 'references/guide.md' for item in listed['entries']))
        read = skill_ref_tools.run_ref_tool(
            'academic-owner', 'research-writing-skill', 'skill.read_reference', {'path': 'references/guide.md'},
        )
        self.assertIn('clear claims', read['text'])

    def test_nested_python_entrypoints_ignore_ps1(self):
        md = b"""---
name: office-academic-skill
description: Academic office skill with nested python scripts under references.
---

Generate Word/PPT via sandbox scripts into out/. No COM.
"""
        data = _zip_bytes({
            'SKILL.md': md,
            'agents/openai.yaml': b'x: 1\n',
            'references/thesis-defense-pptx/scripts/build.py': b'print("ok")\n',
            'references/thesis-defense-pptx/scripts/clone.ps1': b'Write-Host hi\n',
            'scripts/hello.py': b'print("hi")\n',
        })
        package = skill_md.parse_skill_zip(data)
        paths = {item['path'] for item in package['entrypoints']}
        self.assertIn('scripts/hello.py', paths)
        self.assertIn('references/thesis-defense-pptx/scripts/build.py', paths)
        self.assertNotIn('references/thesis-defense-pptx/scripts/clone.ps1', paths)
        self.assertTrue(package['permissions']['exec'])

    def test_zip_too_many_files_still_rejected(self):
        md = b"""---
name: too-many-files
description: Pack that exceeds file count limit for safety.
---

Body
"""
        files = {'SKILL.md': md}
        for index in range(321):
            files[f'references/f{index}.md'] = b'x'
        with self.assertRaises(ValueError):
            skill_md.parse_skill_zip(_zip_bytes(files))

    def test_artifacts_api_roundtrip(self):
        meta = artifacts.save_artifact(
            'academic-owner',
            skill_id='office-academic-skill',
            filename='brief.pptx',
            content=b'PK\x03\x04fake-pptx',
        )
        listed = self.client.get('/api/assistant/artifacts', headers=self.headers)
        self.assertEqual(listed.status_code, 200)
        self.assertTrue(any(item['id'] == meta['id'] for item in listed.json()['artifacts']))
        download = self.client.get(f"/api/assistant/artifacts/{meta['id']}", headers=self.headers)
        self.assertEqual(download.status_code, 200)
        self.assertEqual(download.content, b'PK\x03\x04fake-pptx')

    def test_lit_fetch_allowlist_and_block(self):
        with self.assertRaises(ValueError):
            lit_fetch.run_lit_fetch({'url': 'https://example.com/x'})
        with patch('assistant.lit_fetch.urlopen') as opener:
            class Resp:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def read(self, n=-1):
                    return b'{"status":"ok","message":{"items":[]}}'

                @property
                def headers(self):
                    return {'Content-Type': 'application/json'}

                def geturl(self):
                    return 'https://api.crossref.org/works?query=optics'

            opener.return_value = Resp()
            result = lit_fetch.run_lit_fetch({'query': 'optics', 'source': 'crossref'})
            self.assertTrue(result['ok'])
            self.assertEqual(result['host'], 'api.crossref.org')

    def test_monorepo_zip_installs_each_skill(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w') as archive:
            archive.writestr('repo-main/README.md', '# Academic skills\n')
            archive.writestr(
                'repo-main/research-writing-skill/SKILL.md',
                """---
name: research-writing-skill
description: Writing skill for monorepo install test covering paper drafting.
---

Write with paper tools.
""",
            )
            archive.writestr('repo-main/research-writing-skill/agents/openai.yaml', 'name: x\n')
            archive.writestr('repo-main/research-writing-skill/references/a.md', '# A\n')
            archive.writestr(
                'repo-main/office-academic-skill/SKILL.md',
                """---
name: office-academic-skill
description: Office skill for monorepo install test covering Word and PPT.
---

Use sandbox out/.
""",
            )
            archive.writestr('repo-main/office-academic-skill/agents/openai.yaml', 'name: y\n')
        packages = skill_md.parse_skill_zip_all(buffer.getvalue())
        self.assertEqual({item['id'] for item in packages}, {'research-writing-skill', 'office-academic-skill'})
        encoded = base64.b64encode(buffer.getvalue()).decode('ascii')
        response = self.client.post('/api/assistant/skills', headers=self.headers, json={'zip_base64': encoded})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(set(response.json()['installed']), {'research-writing-skill', 'office-academic-skill'})
        listed = {item['id'] for item in self.client.get('/api/assistant/skills', headers=self.headers).json()['installed']}
        self.assertTrue({'research-writing-skill', 'office-academic-skill'} <= listed)

    def test_validation_error_returns_422_not_500(self):
        # Pydantic ValidationError must not become HTTP 500 on install.
        response = self.client.post(
            '/api/assistant/skills',
            headers=self.headers,
            json={
                'schema_version': 2,
                'id': 'x',  # too short for SkillPackage id pattern
                'name': 'Bad',
                'version': '1.0.0',
                'description': 'x' * 20,
                'triggers': ['bad'],
                'instructions': 'Do something useful for this invalid package.',
                'tool': 'draft.review_skill',
                'mode': 'agent',
                'tools': ['not.a.real.tool'],
                'permissions': {'exec': False, 'network': False},
                'entrypoints': [],
                'has_scripts': False,
            },
        )
        self.assertEqual(response.status_code, 422, response.text)
        self.assertIsInstance(response.json().get('detail'), str)
        self.assertNotEqual(response.status_code, 500)

    def test_real_academic_repo_zips_if_present(self):
        github_zip = Path(tempfile.gettempdir()) / 'academic-skills-check' / 'codex-claude-academic-skills-main.zip'
        repo = Path(tempfile.gettempdir()) / 'academic-skills-check' / 'repo'
        if github_zip.is_file():
            data = github_zip.read_bytes()
        elif repo.is_dir():
            buffer = io.BytesIO()
            with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as archive:
                for name in ('research-writing-skill', 'office-academic-skill', 'scientific-toolkit-skill'):
                    folder = repo / name
                    if not folder.is_dir():
                        self.skipTest(f'missing {name}')
                    for path in folder.rglob('*'):
                        if path.is_file():
                            archive.write(path, f'repo-main/{name}/{path.relative_to(folder).as_posix()}')
            data = buffer.getvalue()
        else:
            self.skipTest('academic skills clone/zip not present')
        packages = skill_md.parse_skill_zip_all(data)
        ids = {item['id'] for item in packages}
        self.assertEqual(ids, {'research-writing-skill', 'office-academic-skill', 'scientific-toolkit-skill'})
        # Nested references/**/SKILL.md must not become extra installs.
        self.assertEqual(len(packages), 3)
        encoded = base64.b64encode(data).decode('ascii')
        response = self.client.post('/api/assistant/skills', headers=self.headers, json={'zip_base64': encoded})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(set(response.json()['installed']), ids)
        listed = {item['id'] for item in self.client.get('/api/assistant/skills', headers=self.headers).json()['installed']}
        self.assertTrue(ids <= listed)


if __name__ == '__main__':
    unittest.main()
