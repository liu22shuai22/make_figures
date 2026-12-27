import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import api
import auth
import request_limits
from assistant import paper_store as papers
from assistant import skill_store as skills
from assistant import session_store
from assistant.plane import run_turn
from request_scope import RequestScope, current_scope


class PaperWorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.patches = [
            patch.object(module, 'DB_PATH', root / name)
            for module, name in [
                (skills, 'skills.db'),
                (papers, 'papers.db'),
                (auth, 'auth.db'),
                (session_store, 'sessions.db'),
                (request_limits, 'limits.db'),
            ]
        ]
        self.patches.append(patch.object(skills, 'BUNDLE_ROOT', root / 'bundles'))
        for item in self.patches:
            item.start()
        auth._init_table()
        self.token = auth.open_session('paper-owner')
        self.client = TestClient(api.app)
        self.headers = {'Authorization': 'Bearer ' + self.token}

    def tearDown(self):
        self.client.close()
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def test_crud_export_and_account_isolation(self):
        url = '/api/assistant/papers'
        self.assertEqual(self.client.get(url).status_code, 401)
        created = self.client.post(url, headers=self.headers, json={'title': '大纲', 'body': '# 一\n'})
        self.assertEqual(created.status_code, 200, created.text)
        paper_id = created.json()['paper']['id']
        listed = self.client.get(url, headers=self.headers).json()['papers']
        self.assertEqual(listed[0]['id'], paper_id)
        other = {'Authorization': 'Bearer ' + auth.open_session('other-user')}
        self.assertEqual(self.client.get(url, headers=other).json()['papers'], [])
        self.assertEqual(self.client.get(url + '/' + paper_id, headers=other).status_code, 404)
        updated = self.client.put(
            url + '/' + paper_id,
            headers=self.headers,
            json={'body': '# 一\n\n内容\n'},
        )
        self.assertEqual(updated.status_code, 200)
        exported = self.client.get(url + '/' + paper_id + '/export.md', headers=self.headers)
        self.assertEqual(exported.status_code, 200)
        self.assertIn('内容', exported.text)
        self.assertIn('markdown', exported.headers.get('content-type', ''))
        docx = self.client.get(url + '/' + paper_id + '/export.docx', headers=self.headers)
        self.assertEqual(docx.status_code, 200, docx.text[:200])
        self.assertTrue(docx.content.startswith(b'PK'))
        self.assertIn('wordprocessingml', docx.headers.get('content-type', ''))
        self.assertEqual(self.client.delete(url + '/' + paper_id, headers=self.headers).status_code, 200)
        self.assertEqual(self.client.get(url, headers=self.headers).json()['papers'], [])

    def test_docx_export_reports_missing_dependency(self):
        url = '/api/assistant/papers'
        created = self.client.post(url, headers=self.headers, json={'title': '大纲', 'body': '# 一\n'})
        self.assertEqual(created.status_code, 200, created.text)
        paper_id = created.json()['paper']['id']
        with patch('assistant.paper_export.export_docx', side_effect=ImportError('docx')):
            response = self.client.get(url + '/' + paper_id + '/export.docx', headers=self.headers)
        self.assertEqual(response.status_code, 503, response.text)
        self.assertIn('python-docx', response.json()['detail'])

    def test_limits_reject_oversized_body(self):
        response = self.client.post(
            '/api/assistant/papers',
            headers=self.headers,
            json={'title': 'big', 'body': 'x' * (papers.MAX_BODY_CHARS + 1)},
        )
        self.assertEqual(response.status_code, 422)

    def test_skill_agent_can_create_and_write_paper(self):
        skills.install('paper-owner', {
            'schema_version': 2,
            'id': 'paper-helper',
            'name': 'paper-helper',
            'version': '1.0.0',
            'description': 'Write outlines into papers',
            'diagram_kind': None,
            'triggers': ['paper-helper'],
            'instructions': 'Create a paper and write an outline.',
            'mode': 'agent',
            'tools': [],
            'permissions': {'exec': False, 'network': False},
            'entrypoints': [],
            'has_scripts': False,
        })
        replies = [
            '{"tool":"paper.create","args":{"title":"意识论文","body":""}}',
            '{"tool":"paper.write","args":{"id":"PLACEHOLDER","body":"# 大纲\\n\\n1. 引言\\n"}}',
            '{"tool":"finish","args":{"summary":"大纲已写入文稿"}}',
        ]

        from assistant.model import ModelTurn, ToolCall
        import json

        def fake_chat(messages, tools, *, system, timeout=40):
            text = replies.pop(0)
            if 'PLACEHOLDER' in text:
                paper_id = papers.list_papers('paper-owner')[0]['id']
                text = text.replace('PLACEHOLDER', paper_id)
            data = json.loads(text)
            return ModelTurn(tool_calls=[ToolCall('c', data['tool'], data.get('args') or {})])

        marker = current_scope.set(RequestScope('paper-owner'))
        try:
            with patch('er_generator.llm_settings', return_value=('openai', 'test', 'k', 'http://x')), \
                 patch('assistant.model.chat_with_tools', side_effect=fake_chat), \
                 patch('token_usage.record_usage'):
                result = run_turn('/skill paper-helper', surface='welcome', authenticated=True, spec=None)
            self.assertTrue(result.trace.get('paper_updated'))
            action = next(a for a in result.actions if a['type'] == 'paper_updated')
            self.assertEqual(action['paper']['title'], '意识论文')
            self.assertIn('引言', action['paper']['body'])
            stored = papers.get_paper('paper-owner', action['paper']['id'])
            self.assertIsNotNone(stored)
            self.assertIn('引言', stored['body'])
        finally:
            current_scope.reset(marker)


if __name__ == '__main__':
    unittest.main()
