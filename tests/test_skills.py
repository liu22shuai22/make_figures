import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
import api
import auth
import request_limits
from assistant import skill_store as skills
from assistant import trace_store
from assistant.plane import run_turn
from assistant.types import TurnContext
from request_scope import RequestScope, current_scope


class SkillTests(unittest.TestCase):
    def test_sequence_review_connection_failure_keeps_draft_and_allows_next_tool(self):
        from copy import deepcopy
        from er_generator import LLMConnectionClosedError, LLMTimeoutError
        package = next(p for p in skills.builtin_packages() if p.id == 'uml-sequence-review')
        skills.install('skill-owner', package.model_dump())
        draft = {'participants': [{'name': '客户'}, {'name': '平台'}],
                 'messages': [{'from': '客户', 'to': '平台', 'label': '查询'}]}
        original = deepcopy(draft)
        marker = current_scope.set(RequestScope('skill-owner'))
        try:
            for failure, reason in [(LLMConnectionClosedError('controlled disconnect'), 'connection_closed'),
                                    (LLMTimeoutError('controlled timeout'), 'timeout')]:
                with patch('er_generator.llm_settings', return_value=('openai', 'test', '', '')), \
                     patch('er_generator.llm_chat', side_effect=failure):
                    turn = run_turn('/skill uml-sequence-review', diagram_kind='sequence', spec=draft,
                                    surface='workbench', authenticated=True)
                self.assertEqual(turn.trace['failure_reason'], reason)
                self.assertEqual(turn.actions, [])
                self.assertEqual(draft, original)
            retry = run_turn('把「客户」改名为「用户」', diagram_kind='sequence', spec=draft,
                             surface='workbench', authenticated=True)
            self.assertEqual(retry.edits[0]['choices'][0]['newName'], '用户')
            self.assertEqual(draft, original)
        finally:
            current_scope.reset(marker)

    def test_sequence_render_failure_releases_slot_and_real_retry_succeeds(self):
        import json
        import subprocess
        draft = json.loads((Path(__file__).resolve().parents[1] / 'examples/login-sequence.json').read_text(encoding='utf8'))
        payload = json.dumps(draft, ensure_ascii=False, sort_keys=True)
        with patch('api.subprocess.run', side_effect=subprocess.TimeoutExpired('controlled worker timeout', 55)):
            response = self.client.post('/api/render-sequence?format=svg', headers=self.headers, json=draft)
        self.assertEqual(response.status_code, 504, response.text)
        self.assertEqual(json.dumps(draft, ensure_ascii=False, sort_keys=True), payload)
        retry = self.client.post('/api/render-sequence?format=svg', headers=self.headers, json=draft)
        self.assertEqual(retry.status_code, 200, retry.text[:300])
        self.assertTrue(retry.json()['overview']['url'].startswith('data:image/svg+xml'))

    def test_sequence_review_install_trigger_and_kind_isolation(self):
        url = '/api/assistant/skills'
        catalog = self.client.get(url, headers=self.headers).json()['catalog']
        package = next(p for p in catalog if p['id'] == 'uml-sequence-review')
        self.assertEqual(self.client.post(url, headers=self.headers, json=package).status_code, 200)
        marker = current_scope.set(RequestScope('skill-owner'))
        draft = {'participants': [{'name': '客户'}], 'messages': []}
        try:
            for kind in ('er', 'usecase'):
                ctx = TurnContext(message='/skill uml-sequence-review', diagram_kind=kind,
                                  surface='workbench', authenticated=True)
                self.assertIsNone(skills.select_skill(ctx))
            turn = run_turn('/skill uml-sequence-review', diagram_kind='sequence', spec=draft,
                            surface='workbench', authenticated=True, source_text='客户提交申请。')
            self.assertEqual(turn.trace['tool'], 'skill.run')
            self.assertEqual(turn.trace['status'], 'llm')  # no user channel in this session
            self.assertEqual(turn.actions, [])
        finally:
            current_scope.reset(marker)

    def test_sequence_turn_proposes_participant_and_ambiguous_message_renames(self):
        draft = {'participants': [{'name': '客户'}, {'name': '平台'}],
                 'messages': [{'from': '客户', 'to': '平台', 'label': '查询'}] * 2}
        for old, new, targets in [('客户', '用户', ['participant:0']),
                                  ('查询', '查看', ['message:0', 'message:1'])]:
            response = self.client.post('/api/assistant/turn', headers=self.headers, json={
                'surface': 'workbench', 'diagram_kind': 'sequence', 'spec': draft,
                'message': f'把「{old}」改名为「{new}」'})
            self.assertEqual(response.status_code, 200, response.text)
            edit, = response.json()['edits']
            self.assertEqual((edit['diagram_kind'], edit['operation']), ('sequence', 'rename'))
            self.assertEqual([c['target'] for c in edit['choices']], targets)

    def test_review_stream_preview_never_publishes_partial_json_as_action(self):
        from assistant.streaming import sink, review_delta
        events = []
        marker = sink.set(events.append)
        try:
            callback = review_delta()
            callback('reasoning', '检查依据')
            callback('answer', '{"findings":[{"object":"学生",')
            self.assertEqual([e['type'] for e in events], ['reasoning'])
            callback('answer', '"message":"核对基数"}]}')
            self.assertEqual(events[-1], {'type': 'answer', 'text': '学生：核对基数\n'})
            self.assertFalse(any(e['type'] in {'result', 'action'} for e in events))
        finally:
            sink.reset(marker)
    def test_stream_endpoint_keeps_result_and_auth_errors(self):
        import json
        response = self.client.post('/api/assistant/turn', headers={'Accept': 'text/event-stream'},
                                    json={'message': '怎么开始'})
        self.assertEqual(response.status_code, 200)
        self.assertIn('text/event-stream', response.headers['content-type'])
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith('data: ')]
        self.assertEqual(events[0]['type'], 'status')
        self.assertEqual(events[-1]['type'], 'result')
        self.assertTrue(events[-1]['data']['messages'])
        rejected = self.client.post('/api/assistant/turn', headers={'Accept': 'text/event-stream', 'Authorization': 'Bearer invalid'}, json={'message': '怎么开始'})
        self.assertEqual(rejected.status_code, 401)

    def test_real_sse_parser_separates_reasoning_from_content(self):
        import json
        from io import BytesIO
        from time import monotonic
        from er_generator import _read_siliconflow_stream
        for reasoning in ('分析', ''):
            packets = [{'choices': [{'delta': {'reasoning_content': reasoning}}]},
                       {'choices': [{'delta': {'content': '答案'}, 'finish_reason': 'stop'}]}]
            response = BytesIO(''.join('data: ' + json.dumps(p) + '\n\n' for p in packets).encode())
            response.headers = {}
            deltas = []
            result = _read_siliconflow_stream(response, monotonic() + 3, on_delta=lambda kind, text: deltas.append((kind, text)))
            self.assertEqual(result['choices'][0]['message']['content'], '答案')
            self.assertIn(('answer', '答案'), deltas)
            if reasoning:
                self.assertIn(('reasoning', reasoning), deltas)

    def test_explicit_object_list_omissions_are_stable_without_model_guess(self):
        from assistant.skill_review import parse_review
        source = '参与者包括读者、管理员和审核员。'
        spec = {'actors': [{'name': '读者'}, {'name': '管理员'}]}
        for _ in range(3):
            findings = parse_review('{"findings":[]}', spec, 'usecase', source)
            self.assertEqual([(f.object, f.disposition) for f in findings], [('审核员', 'issue')])
        self.assertEqual(parse_review('{"findings":[]}', spec, 'usecase', '如果扩展，' + source), [])

    def test_alias_and_example_lists_are_not_proven_omissions(self):
        from assistant.skill_review import parse_review
        spec = {'entities': [{'name': '参展企业'}, {'name': '光地'}]}
        result = parse_review('{"findings":[]}', spec, 'er', '实体包含参展商、光地。')
        self.assertEqual(result[0].disposition, 'confirm')
        self.assertEqual(parse_review('{"findings":[]}', {}, 'er', '例如实体包含学生、课程。'), [])
        self.assertEqual(parse_review('{"findings":[]}', {}, 'er', '实体不包含学生、课程。'), [])

    def test_duplicate_endpoint_findings_merge_and_keep_other_business_question(self):
        import json
        from assistant.skill_review import parse_review
        spec = {'entities': [{'name': '光地'}], 'relations': [{'name': '预定', 'entities': ['', '光地']}]}
        duplicate = {'disposition': 'confirm', 'object': '预定', 'message': '端点实体为空，需要补充', 'evidence': '空端点'}
        business = {**duplicate, 'message': '基数是否允许重复预定？', 'evidence': 'card 为 m:n'}
        result = parse_review(json.dumps({'findings': [duplicate, duplicate, business, business]}), spec, 'er')
        self.assertEqual(len(result), 2)
        self.assertEqual(result[0].disposition, 'issue')
        self.assertEqual(result[1].message, business['message'])

    def test_er_missing_relation_endpoint_is_verified_issue(self):
        from assistant.skill_review import structural_findings
        spec = {'entities': [{'name': '光地'}], 'relations': [{'name': '预定', 'entities': ['', '光地']}]}
        self.assertEqual(structural_findings(spec, 'er')[0].disposition, 'issue')
    def test_partial_quote_cannot_hide_conditional_or_negative_context(self):
        import json
        from assistant.skill_review import parse_review
        reply = json.dumps({'findings': [{'disposition': 'issue', 'category': 'omission',
            'evidence_source': 'description', 'object': '续借', 'message': '缺少续借', 'evidence': '读者可以续借'}]})
        for source in ('如果将来扩展，读者可以续借。', '不需要实现以下目标：读者可以续借。', '可能允许读者可以续借。'):
            for kind in ('er', 'usecase'):
                self.assertEqual(parse_review(reply, {}, kind, source)[0].disposition, 'confirm')

    def test_source_quote_required_for_explicit_omission(self):
        import json
        from assistant.skill_review import parse_review
        finding = {'disposition': 'issue', 'category': 'omission', 'evidence_source': 'description',
                   'object': '续借', 'message': '草稿未列出续借。', 'evidence': '读者可以续借'}
        for kind in ('er', 'usecase'):
            self.assertEqual(parse_review(json.dumps({'findings': [finding]}), {}, kind, '读者可以续借。')[0].disposition, 'issue')
            with self.assertRaises(ValueError):
                parse_review(json.dumps({'findings': [finding]}), {}, kind, '读者只能借书。')
            spec = {'useCases': [{'name': '续借'}]}
            self.assertEqual(parse_review(json.dumps({'findings': [finding]}), spec, kind, '读者可以续借。')[0].disposition, 'confirm')
        finding['evidence'] = '如果需要读者可以续借'
        self.assertEqual(parse_review(json.dumps({'findings': [finding]}), {}, 'usecase', finding['evidence'])[0].disposition, 'confirm')

    def test_model_claims_cannot_promote_business_assumptions_to_issues(self):
        import json
        from assistant.skill_review import parse_review
        for kind in ('er', 'usecase'):
            findings = parse_review(json.dumps({'findings': [{'disposition': 'issue', 'object': '选课',
                'message': '如果每人只选一门则基数有误', 'evidence': '缺少业务原文'}]}), {}, kind)
            self.assertEqual(findings[0].disposition, 'confirm')

    def test_only_locally_verified_structure_is_issue(self):
        from assistant.skill_review import parse_review
        findings = parse_review('{"findings":[]}', {'actors': [{'name': '读者'}, {'name': '读者'}]}, 'usecase')
        self.assertEqual(findings[0].disposition, 'issue')
        self.assertIn('重复', findings[0].message)

    def test_malformed_review_is_rejected(self):
        from assistant.skill_review import parse_review
        for reply in ('不是JSON', '{"findings":[{"disposition":"issue"}]}', '{"findings":[],"execute":"shell"}'):
            with self.assertRaises(ValueError):
                parse_review(reply, {}, 'er')

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.patches = [patch.object(module, 'DB_PATH', root / name) for module, name in
                        [(skills, 'skills.db'), (auth, 'auth.db'), (trace_store, 'traces.db'), (request_limits, 'limits.db')]]
        for p in self.patches:
            p.start()
        auth._init_table()
        self.token = auth.open_session('skill-owner')
        self.client = TestClient(api.app)
        self.headers = {'Authorization': 'Bearer ' + self.token}
        self.package = skills.builtin_packages()[0].model_dump()

    def tearDown(self):
        self.client.close()
        for p in reversed(self.patches):
            p.stop()
        self.temp.cleanup()

    def test_install_isolation_enable_disable_delete(self):
        url = '/api/assistant/skills'
        self.assertEqual(self.client.get(url).status_code, 401)
        self.assertEqual(self.client.post(url, headers=self.headers, json=self.package).status_code, 200)
        data = self.client.get(url, headers=self.headers).json()
        self.assertEqual(data['installed'][0]['id'], self.package['id'])
        self.assertNotIn('instructions', data['installed'][0])
        other = {'Authorization': 'Bearer ' + auth.open_session('other')}
        self.assertEqual(self.client.get(url, headers=other).json()['installed'], [])
        target = url + '/' + self.package['id']
        self.client.put(target, headers=other, json={'enabled': False})
        self.assertTrue(skills.list_skills('skill-owner')[0]['enabled'])
        self.client.put(target, headers=self.headers, json={'enabled': False})
        self.assertFalse(skills.list_skills('skill-owner')[0]['enabled'])
        self.client.delete(target, headers=self.headers)
        self.assertEqual(skills.list_skills('skill-owner'), [])

    def test_invalid_packages_and_permissions_fail_closed(self):
        for change in ({'tool': 'shell.exec'}, {'id': '../../escape'}, {'instructions': 'x' * 8001},
                       {'triggers': ['']}, {'script': 'bad'}, {'schema_version': 9}):
            response = self.client.post('/api/assistant/skills', headers=self.headers, json={**self.package, **change})
            self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(skills.list_skills('skill-owner'), [])

    def test_discovery_kind_disabled_ambiguity_and_update(self):
        skills.install('skill-owner', self.package)
        marker = current_scope.set(RequestScope('skill-owner'))
        ctx = TurnContext(message='ER设计审查', surface='workbench', authenticated=True)
        try:
            self.assertEqual(skills.select_skill(ctx)['id'], self.package['id'])
            ctx.diagram_kind = 'usecase'
            self.assertIsNone(skills.select_skill(ctx))
            ctx.diagram_kind = 'er'
            skills.install('skill-owner', {**self.package, 'id': 'another-review'})
            self.assertIsNone(skills.select_skill(ctx))
            ctx.message = '/skill er-design-review'
            self.assertIsNotNone(skills.select_skill(ctx))
            skills.change('skill-owner', self.package['id'], False)
            self.assertIsNone(skills.select_skill(ctx))
            skills.install('skill-owner', {**self.package, 'version': '1.0.1'})
            self.assertEqual(skills.select_skill(ctx)['version'], '1.0.1')
        finally:
            current_scope.reset(marker)

    def test_real_turn_with_no_channel_reports_unavailable_without_mutation(self):
        skills.install('skill-owner', self.package)
        marker = current_scope.set(RequestScope('skill-owner'))
        spec = {'entities': [{'name': '学生', 'attrs': ['*编号']}], 'relations': []}
        try:
            result = run_turn('/skill er-design-review', surface='workbench', authenticated=True, spec=spec)
            self.assertEqual(result.trace['tool'], 'skill.run')
            self.assertEqual(result.trace['status'], 'llm')
            self.assertEqual(result.actions, [])
            self.assertEqual(spec['entities'][0]['name'], '学生')
        finally:
            current_scope.reset(marker)
