import unittest
from time import monotonic
from pydantic import ValidationError

from assistant.runtime import TurnBudget, TurnStopped, current_budget, turn_budget, read_payload
from assistant.catalog import CATALOG
from assistant.registry import TOOLS, run_tool
from assistant.policy import _ACCESS
from assistant.router import _BAND_TOOLS
from assistant.loop import LOOPABLE_TOOLS
from assistant.types import TurnContext
from assistant.plane import run_turn
from assistant.proposals import EditSuggestion
from request_scope import RequestScope, current_scope
from request_limits import model_admitted


class AgentRuntimeTests(unittest.TestCase):
    def test_review_budget_is_bounded_and_nested_calls_do_not_extend_it(self):
        with turn_budget(seconds=90) as review:
            self.assertGreater(review.remaining(), 80)
            self.assertLessEqual(review.model_timeout(85), 85)
            with turn_budget(seconds=180) as nested:
                self.assertIs(nested, review)
                self.assertLessEqual(nested.remaining(), 90)
        with turn_budget() as ordinary:
            self.assertLessEqual(ordinary.remaining(), 60)
            self.assertGreater(ordinary.remaining(), 50)
            self.assertEqual(ordinary.max_model_calls, 12)

    def test_catalog_is_shared_by_access_router_and_loop(self):
        self.assertEqual(set(CATALOG), set(TOOLS))
        self.assertEqual(set(CATALOG), set(_ACCESS))
        for name, definition in CATALOG.items():
            self.assertIn(name, _BAND_TOOLS[definition.band])
            self.assertEqual(name in LOOPABLE_TOOLS, definition.loopable)

    def test_shared_deadline_and_model_call_limit(self):
        # Exercise the real model admission decorator without opening a network connection.
        @model_admitted
        def operation(*, timeout=180):
            return timeout
        budget = TurnBudget(deadline=monotonic() + 2, max_model_calls=2)
        marker = current_budget.set(budget)
        try:
            self.assertLessEqual(operation(timeout=20), 2)
            self.assertLessEqual(operation(timeout=25), 2)
            with self.assertRaises(TurnStopped) as caught:
                operation()
            self.assertEqual(caught.exception.reason, 'model_limit')
        finally:
            current_budget.reset(marker)

    def test_cancelled_scope_is_shared_and_context_is_reset(self):
        scope = RequestScope('user')
        marker = current_scope.set(scope)
        try:
            with turn_budget() as budget:
                self.assertIs(budget.cancelled, scope.cancelled)
                scope.cancelled.set()
                with self.assertRaises(TurnStopped) as caught:
                    budget.remaining()
                self.assertEqual(caught.exception.reason, 'cancelled')
            self.assertIsNone(current_budget.get())
        finally:
            current_scope.reset(marker)

    def test_expired_turn_does_not_execute_tools(self):
        marker = current_budget.set(TurnBudget(deadline=monotonic() - 1))
        try:
            result = run_turn('检查模型', surface='workbench')
            self.assertEqual(result.actions, [])
            self.assertEqual(result.trace['tools'], [])
            self.assertEqual(result.trace['runtime']['stop_reason'], 'deadline')
        finally:
            current_budget.reset(marker)

    def test_budget_stop_preserves_completed_review(self):
        config = {'active_id': 'test', 'providers': [{'id': 'test', 'name': 'test', 'kind': 'openai',
                  'base_url': 'https://1.1.1.1/v1', 'model': 'unused', 'api_key': 'unused'}]}
        scope = current_scope.set(RequestScope('user', config))
        marker = current_budget.set(TurnBudget(max_model_calls=0))
        try:
            result = run_turn('检查模型', surface='workbench', authenticated=True)
            self.assertIn({'type': 'open_review'}, result.actions)
            self.assertTrue(result.messages)
            self.assertEqual(result.trace['runtime']['stop_reason'], 'done')
        finally:
            current_budget.reset(marker)
            current_scope.reset(scope)

    def test_edit_schema_version_fingerprint_and_strict_payload(self):
        spec = {'entities': [{'name': '学生', 'attrs': ['*编号']}], 'relations': []}
        ctx = TurnContext(message='给学生添加日期', surface='workbench', authenticated=True, spec=spec)
        result = run_tool('draft.propose_attribute', ctx)
        change = result.actions[0]
        self.assertEqual(change['type'], 'changeset')
        self.assertEqual(change['ops'][0]['op'], 'add_attribute')
        self.assertEqual(len(change['base_version']), 64)
        self.assertEqual(change['base_version'], run_tool('draft.propose_attribute', ctx).actions[0]['base_version'])
        edit = {'version': 1, 'id': 'x', 'operation': 'add_attribute', 'draft_version': change['base_version'],
                'diagram_kind': 'er', 'choices': [{'target': 'entity:0', 'oldName': '学生', 'newName': '日期'}]}
        for changes in ({'version': 2}, {'operation': 'execute_shell'},
                        {'choices': [{'target': 'shell:0', 'oldName': '学生', 'newName': '日期'}]},
                        {'choices': [{'target': 'entity:0', 'oldName': '学生', 'newName': '日期', 'pk': 'false'}]}):
            with self.subTest(changes=changes), self.assertRaises(ValidationError):
                EditSuggestion.model_validate({**edit, **changes})

    def test_budget_exhaustion_before_body_read(self):
        from io import BytesIO
        marker = current_budget.set(TurnBudget(deadline=monotonic() - 1))
        response = BytesIO(b'body must not be read')
        try:
            with self.assertRaises(TurnStopped):
                read_payload(response, 100)
            self.assertEqual(response.tell(), 0)
        finally:
            current_budget.reset(marker)

    def test_cancelled_stream_does_not_read_events(self):
        from io import BytesIO
        from er_generator import _read_siliconflow_stream
        response = BytesIO(b'data: [DONE]\n\n')
        response.headers = {}
        budget = TurnBudget()
        budget.cancelled.set()
        marker = current_budget.set(budget)
        try:
            with self.assertRaises(TurnStopped) as caught:
                _read_siliconflow_stream(response, monotonic() + 30)
            self.assertEqual(caught.exception.reason, 'cancelled')
            self.assertEqual(response.tell(), 0)
        finally:
            current_budget.reset(marker)
