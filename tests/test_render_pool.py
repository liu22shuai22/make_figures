import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import api
import auth
import request_limits
from render_pool import close_pool, get_pool


class RenderPoolTests(unittest.TestCase):
    def tearDown(self):
        close_pool()

    def test_resident_worker_reuses_one_process_for_two_renders(self):
        spec = json.loads(Path('examples/course-selection.json').read_text(encoding='utf-8'))
        request = api.render_request_body(spec, 'svg')
        pool = get_pool(api.render_worker_command(), 1, api.RENDER_WORKER_TIMEOUT)
        first = pool.request(request)
        worker = pool._idle[0]
        pid = worker.proc.pid
        second = pool.request(request)
        self.assertEqual(first.returncode, 0)
        self.assertEqual(second.returncode, 0)
        self.assertEqual(pool._idle[0].proc.pid, pid)
        self.assertIn('overview', json.loads(first.stdout))
        self.assertIn('overview', json.loads(second.stdout))

    def test_api_render_uses_resident_pool(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(auth, 'DB_PATH', root / 'auth.db'), patch.object(request_limits, 'DB_PATH', root / 'limits.db'):
                auth._init_table()
                headers = {'Authorization': 'Bearer ' + auth.open_session('pool-check')}
                spec = json.loads(Path('examples/course-selection.json').read_text(encoding='utf-8'))
                with TestClient(api.app) as client:
                    first = client.post('/api/render?format=svg', headers=headers, json=spec)
                    second = client.post('/api/render?format=svg', headers=headers, json=spec)
                self.assertEqual(first.status_code, 200, first.text[:200])
                self.assertEqual(second.status_code, 200, second.text[:200])
                self.assertTrue(first.json()['overview']['url'].startswith('data:image/svg+xml'))
