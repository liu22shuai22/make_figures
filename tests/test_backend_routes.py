"""HTTP contracts for generation/review and the shared interaction worker shell."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import api
import auth
import request_limits
from er_generator import LLMConfigurationError, LLMConnectionClosedError, LLMTimeoutError, SpecError


class BackendRouteTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.patches = [patch.object(auth, 'DB_PATH', root / 'auth.db'),
                        patch.object(request_limits, 'DB_PATH', root / 'limits.db'),
                        patch.object(request_limits, 'BUSY_WAIT_SECONDS', 0)]
        for change in self.patches:
            change.start()
        auth._init_table()
        self.headers = {'Authorization': 'Bearer ' + auth.open_session('routes')}
        self.client = TestClient(api.app)

    def tearDown(self):
        self.client.close()
        for change in reversed(self.patches):
            change.stop()
        self.temp.cleanup()

    def test_generation_auth_no_channel_and_input_validation(self):
        for path in ('/api/generate', '/api/generate-usecase', '/api/generate-sequence',
                     '/api/generate-flow', '/api/generate-business'):
            self.assertEqual(self.client.post(path, json={'text': '登录流程'}).status_code, 401)
            self.assertEqual(self.client.post(path, headers=self.headers, json={'text': ''}).status_code, 422)
            response = self.client.post(path, headers=self.headers, json={'text': '登录流程'})
            self.assertEqual(response.status_code, 503, response.text)

    def test_generation_error_mapping_without_fabricating_model_success(self):
        for path, target in [('/api/generate', 'er_generator.spec_from_text'),
                             ('/api/generate-business', 'business_model.business_from_text'),
                             ('/api/generate-flow', 'flow_generator.flow_from_text'),
                             ('/api/generate-usecase', 'usecase_generator.usecase_from_text'),
                             ('/api/generate-sequence', 'sequence_generator.sequence_from_text')]:
            cases = [(LLMConfigurationError('configuration'), 503),
                     (LLMTimeoutError('timeout'), 504), (LLMConnectionClosedError('closed'), 502)]
            if path != '/api/generate':
                cases.append((SpecError('invalid generated spec'), 502))
            for error, status in cases:
                with self.subTest(path=path, error=type(error).__name__), patch(target, side_effect=error):
                    response = self.client.post(path, headers=self.headers, json={'text': '登录流程'})
                self.assertEqual(response.status_code, status, response.text)

    def test_compare_context_and_original_text_are_separate(self):
        source = '商家审核退款'
        model = dict(roles=['商家'], objects=['退款'], steps=['商家审核退款'], branches=[])
        for path, target in [('/api/generate', 'er_generator.spec_from_text'),
                             ('/api/generate-flow', 'flow_generator.flow_from_text'),
                             ('/api/generate-usecase', 'usecase_generator.usecase_from_text'),
                             ('/api/generate-sequence', 'sequence_generator.sequence_from_text')]:
            with self.subTest(path=path), patch(target, side_effect=LLMTimeoutError('timeout')) as call:
                for body in [{'text': source}, {'text': source, 'business': model}]:
                    self.assertEqual(self.client.post(path, headers=self.headers, json=body).status_code, 504)
                    self.assertEqual(call.call_args.args[0], source)
                    suffix = call.call_args.kwargs['context_suffix']
                    if 'business' in body:
                        self.assertTrue(suffix.endswith(json.dumps(model, ensure_ascii=False, separators=(',', ':'))))
                    else:
                        self.assertEqual(suffix, '')
                invalid = dict(model, roles=[' '])
                response = self.client.post(path, headers=self.headers, json={'text': source, 'business': invalid})
                self.assertEqual(response.status_code, 422)
                self.assertEqual(call.call_count, 2)

    def test_removed_route_and_live_cardinality_tool(self):
        from assistant.registry import TOOLS
        self.assertNotIn('/api/assistant/cardinality', api.app.openapi()['paths'])
        self.assertIn('draft.propose_cardinality', TOOLS)
        self.assertFalse(hasattr(api, 'MagpieProbeRequest'))

    def test_interaction_workers_real_svg_and_failure_release(self):
        root = Path(__file__).resolve().parents[1] / 'examples'
        for kind, filename in [('usecase', 'library-usecase.json'), ('sequence', 'login-sequence.json')]:
            path = '/api/render-' + kind + '?format=svg'
            spec = json.loads((root / filename).read_text(encoding='utf8'))
            self.assertEqual(self.client.post(path, json=spec).status_code, 401)
            for failure in [subprocess.TimeoutExpired('worker', 55),
                            subprocess.CompletedProcess([], 1, b'', b'controlled worker failure'),
                            subprocess.CompletedProcess([], 0, b'[]', b'')]:
                options = {'side_effect': failure} if isinstance(failure, Exception) else {'return_value': failure}
                with patch('api.run_render_worker', **options):
                    response = self.client.post(path, headers=self.headers, json=spec)
                self.assertEqual(response.status_code, 504 if isinstance(failure, Exception) else 500)
            retry = self.client.post(path, headers=self.headers, json=spec)
            self.assertEqual(retry.status_code, 200, retry.text[:250])
            self.assertTrue(retry.json()['overview']['url'].startswith('data:image/svg+xml'))

    def test_usecase_review_auth_validation_and_busy_release(self):
        path = '/api/assistant/review-usecase'
        body = {'text': '读者借书', 'spec': {}}
        self.assertEqual(self.client.post(path, json=body).status_code, 401)
        self.assertEqual(self.client.post(path, headers=self.headers, json={'spec': {}}).status_code, 422)
        with patch('model_review.review_usecase', side_effect=SpecError('invalid draft')):
            self.assertEqual(self.client.post(path, headers=self.headers, json=body).status_code, 422)
        self.assertTrue(api.usecase_review_slot.acquire(False))
        try:
            response = self.client.post(path, headers=self.headers, json=body)
            self.assertEqual(response.status_code, 429)
            self.assertEqual(response.headers['Retry-After'], '5')
        finally:
            api.usecase_review_slot.release()

    def test_usecase_review_real_validation_and_no_channel(self):
        spec = json.loads((Path(__file__).resolve().parents[1] / 'examples/library-usecase.json').read_text(encoding='utf8'))
        response = self.client.post('/api/assistant/review-usecase', headers=self.headers,
                                    json={'text': '读者借书', 'spec': spec})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {'status': 'unavailable', 'findings': []})
