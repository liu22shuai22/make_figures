import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
import api
import auth
import request_limits
from assistant import skill_store as skills
from assistant import session_store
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
            change = next(item for item in retry.actions if item['type'] == 'changeset')
            self.assertEqual(change['spec']['participants'][0]['name'], '用户')
            self.assertEqual(draft, original)
        finally:
            current_scope.reset(marker)

    def test_sequence_render_failure_releases_slot_and_real_retry_succeeds(self):
        import json
        import subprocess
        draft = json.loads((Path(__file__).resolve().parents[1] / 'examples/login-sequence.json').read_text(encoding='utf8'))
        payload = json.dumps(draft, ensure_ascii=False, sort_keys=True)
        with patch('api.run_render_worker', side_effect=subprocess.TimeoutExpired('controlled worker timeout', 55)):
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
        unique = self.client.post('/api/assistant/turn', headers=self.headers, json={
            'surface': 'workbench', 'diagram_kind': 'sequence', 'spec': draft,
            'message': '把「客户」改名为「用户」'})
        self.assertEqual(unique.status_code, 200, unique.text)
        change = unique.json()['actions'][0]
        self.assertEqual((change['type'], change['diagram_kind'], change['ops'][0]['op']),
                         ('changeset', 'sequence', 'rename_participant'))
        self.assertEqual(change['spec']['participants'][0]['name'], '用户')
        ambiguous = self.client.post('/api/assistant/turn', headers=self.headers, json={
            'surface': 'workbench', 'diagram_kind': 'sequence', 'spec': draft,
            'message': '把「查询」改名为「查看」'})
        self.assertEqual(ambiguous.status_code, 200, ambiguous.text)
        options = ambiguous.json()['actions'][0]
        self.assertEqual(options['type'], 'edit_choices')
        self.assertEqual(len(options['choices']), 2)
        self.assertEqual([c['ops'][0]['args']['index'] for c in options['choices']], [1, 2])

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
                        [(skills, 'skills.db'), (auth, 'auth.db'), (session_store, 'sessions.db'), (request_limits, 'limits.db')]]
        self.patches.append(patch.object(skills, 'BUNDLE_ROOT', root / 'bundles'))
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
        for change in ({'tool': 'shell.exec'}, {'id': '../../escape'}, {'instructions': 'x' * 48001},
                       {'triggers': ['']}, {'script': 'bad'}, {'schema_version': 9}):
            response = self.client.post('/api/assistant/skills', headers=self.headers, json={**self.package, **change})
            self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(skills.list_skills('skill-owner'), [])

    def test_skill_md_import_and_rejects_bad_markdown(self):
        from assistant.skill_md import parse_skill_md
        markdown = """---
name: 主键审查
id: er-key-review
description: 检查主键设计
diagram_kind: er
triggers:
  - 主键审查
license: ignored
---

只读检查主键是否存在。业务不明时标为待确认。
"""
        package = parse_skill_md(markdown)
        self.assertEqual(package['id'], 'er-key-review')
        self.assertEqual(package['tool'], 'draft.review_skill')
        self.assertIn('只读检查主键', package['instructions'])
        response = self.client.post('/api/assistant/skills', headers=self.headers, json={'markdown': markdown})
        self.assertEqual(response.status_code, 200, response.text)
        installed = skills.list_skills('skill-owner', details=True)
        self.assertEqual(installed[0]['id'], 'er-key-review')
        self.assertIn('只读检查主键', installed[0]['instructions'])
        ascii_md = """---
name: Key Review
description: Check primary keys on E-R drafts.
kind: er
---

Reject unstable identifiers.
"""
        ascii_pkg = parse_skill_md(ascii_md)
        self.assertEqual(ascii_pkg['id'], 'key-review')
        self.assertEqual(ascii_pkg['triggers'], ['Key Review'])
        for bad in (
            {'markdown': 'no frontmatter'},
            {'markdown': '---\nname: x\n---\n'},
            {'markdown': '---\nname: 中文\ndescription: d\ndiagram_kind: er\n---\nbody'},
            {'markdown': markdown, 'extra': 1},
        ):
            self.assertEqual(
                self.client.post('/api/assistant/skills', headers=self.headers, json=bad).status_code,
                422,
            )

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

    def test_agent_package_validation_and_network_rules(self):
        from assistant.skill_md import parse_skill_md
        from assistant.skill_package import SkillPackage
        agent_md = """---
name: ER Rename Agent
id: er-rename-agent
description: Rename entities automatically.
diagram_kind: er
mode: agent
tools:
  - draft.propose_rename
---

Rename when asked, then finish.
"""
        package = parse_skill_md(agent_md)
        self.assertEqual(package['mode'], 'agent')
        self.assertIn('draft.propose_rename', package['tools'])
        self.assertEqual(self.client.post('/api/assistant/skills', headers=self.headers, json={'markdown': agent_md}).status_code, 200)
        # network without lit.fetch is auto-filled; lit.fetch without network is rejected
        with_net = SkillPackage.model_validate({
            **package,
            'permissions': {'exec': False, 'network': True},
            'tools': ['draft.propose_rename'],
        })
        self.assertIn('lit.fetch', with_net.tools)
        with self.assertRaises(Exception):
            SkillPackage.model_validate({
                **package,
                'permissions': {'exec': False, 'network': False},
                'tools': ['draft.propose_rename', 'lit.fetch'],
            })
        with self.assertRaises(Exception):
            SkillPackage.model_validate({
                **package,
                'tools': ['draft.propose_rename', 'shell.hack'],
            })

    def test_zip_install_scripts_and_malicious_paths_rejected(self):
        import base64
        import io
        import zipfile
        from assistant.skill_md import parse_skill_zip

        def make_zip(files: dict[str, bytes]) -> bytes:
            buffer = io.BytesIO()
            with zipfile.ZipFile(buffer, 'w') as archive:
                for name, content in files.items():
                    archive.writestr(name, content)
            return buffer.getvalue()

        skill_md = b"""---
name: Hello Agent
id: hello-agent
description: Run hello script and rename if needed.
diagram_kind: er
mode: agent
tools:
  - draft.propose_rename
  - sandbox.exec
permissions:
  exec: true
---

Use sandbox.exec on scripts/hello.py when asked.
"""
        good = make_zip({
            'SKILL.md': skill_md,
            'scripts/hello.py': b'print("hi")\n',
        })
        package = parse_skill_zip(good)
        self.assertEqual(package['mode'], 'agent')
        self.assertTrue(package['permissions']['exec'])
        self.assertTrue(any(e['path'] == 'scripts/hello.py' for e in package['entrypoints']))
        encoded = base64.b64encode(good).decode('ascii')
        self.assertEqual(
            self.client.post('/api/assistant/skills', headers=self.headers, json={'zip_base64': encoded}).status_code,
            200,
        )
        self.assertTrue((skills.BUNDLE_ROOT / 'skill-owner' / 'hello-agent' / 'scripts' / 'hello.py').is_file())

        for bad_files in (
            {'SKILL.md': skill_md, '../escape.py': b'x'},
            {'SKILL.md': skill_md, 'scripts/../../etc/passwd': b'x'},
            {'SKILL.md': skill_md, 'bin/evil.exe': b'x'},
        ):
            with self.assertRaises(ValueError):
                parse_skill_zip(make_zip(bad_files))

    def test_sandbox_exec_fails_closed_without_docker(self):
        from assistant import sandbox
        skills.install('skill-owner', {
            'schema_version': 2,
            'id': 'exec-skill',
            'name': 'Exec Skill',
            'version': '1.0.0',
            'description': 'Has scripts',
            'diagram_kind': 'er',
            'triggers': ['Exec Skill'],
            'instructions': 'run scripts/hello.sh',
            'mode': 'agent',
            'tools': ['draft.propose_rename', 'sandbox.exec'],
            'permissions': {'exec': True, 'network': False},
            'entrypoints': [{'path': 'scripts/hello.sh', 'runtime': 'sh'}],
            'has_scripts': True,
            '_bundle_files': {
                'SKILL.md': b'x',
                'scripts/hello.sh': b'echo hi\n',
            },
        })
        with patch.object(sandbox, 'selected_backend', return_value=None):
            with self.assertRaises(RuntimeError) as raised:
                sandbox.run_exec(
                    account_id='skill-owner',
                    skill_id='exec-skill',
                    script='scripts/hello.sh',
                    interpreter='sh',
                )
            self.assertIn('沙箱不可用', str(raised.exception))

    def test_skill_agent_auto_applies_rename_with_undo_snapshot(self):
        agent = {
            'schema_version': 2,
            'id': 'er-rename-agent',
            'name': 'ER Rename Agent',
            'version': '1.0.0',
            'description': 'Rename entities',
            'diagram_kind': 'er',
            'triggers': ['ER Rename Agent'],
            'instructions': 'rename then finish',
            'mode': 'agent',
            'tools': ['draft.propose_rename'],
            'permissions': {'exec': False, 'network': False},
            'entrypoints': [],
            'has_scripts': False,
        }
        skills.install('skill-owner', agent)
        spec = {'entities': [{'name': '学生', 'attrs': ['*编号']}], 'relations': []}
        replies = [
            '{"tool":"draft.propose_rename","args":{"oldName":"学生","newName":"学员"}}',
            '{"tool":"finish","args":{"summary":"已改名"}}',
        ]

        from assistant.model import ModelTurn, ToolCall

        def fake_chat(messages, tools, *, system, timeout=40):
            raw = replies.pop(0)
            data = json.loads(raw)
            return ModelTurn(tool_calls=[ToolCall('c', data['tool'], data.get('args') or {})])

        marker = current_scope.set(RequestScope('skill-owner'))
        try:
            with patch('er_generator.llm_settings', return_value=('openai', 'test', 'k', 'http://x')), \
                 patch('assistant.model.chat_with_tools', side_effect=fake_chat), \
                 patch('token_usage.record_usage'):
                result = run_turn('/skill er-rename-agent', surface='workbench', authenticated=True, spec=spec)
            self.assertEqual(result.trace['tool'], 'skill.agent')
            self.assertTrue(result.trace.get('auto_applied'))
            apply = next(a for a in result.actions if a['type'] == 'apply_spec')
            self.assertEqual(apply['spec']['entities'][0]['name'], '学员')
            self.assertEqual(apply['undo_spec']['entities'][0]['name'], '学生')
            self.assertEqual(spec['entities'][0]['name'], '学生')  # input draft not mutated in place
        finally:
            current_scope.reset(marker)

    def test_skill_agent_surfaces_model_error_detail(self):
        from er_generator import LLMError
        agent = {
            'schema_version': 2,
            'id': 'general-writer',
            'name': 'General Writer',
            'version': '1.0.0',
            'description': 'Write guidance for papers and outlines',
            'diagram_kind': None,
            'triggers': ['General Writer'],
            'instructions': 'Help the user write.',
            'mode': 'agent',
            'tools': [],
            'permissions': {'exec': False, 'network': False},
            'entrypoints': [],
            'has_scripts': False,
        }
        skills.install('skill-owner', agent)
        marker = current_scope.set(RequestScope('skill-owner'))
        try:
            with patch('er_generator.llm_settings', return_value=('openai', 'test', 'k', 'http://x')), \
                 patch('assistant.model.chat_with_tools', side_effect=LLMError('大模型接口返回错误（HTTP 401）')), \
                 patch('token_usage.record_usage'):
                result = run_turn('/skill general-writer', surface='welcome', authenticated=True, spec=None)
            self.assertEqual(result.trace['tool'], 'skill.agent')
            self.assertEqual(result.trace['status'], 'llm')
            text = result.messages[0].text
            self.assertIn('HTTP 401', text)
            self.assertIn('模型渠道', text)
        finally:
            current_scope.reset(marker)

    def test_skill_apply_helpers(self):
        from assistant.skill_apply import apply_tool
        draft = {
            'entities': [{'name': '学生', 'attrs': ['*编号', '姓名']}, {'name': '课程', 'attrs': ['*课程号']}],
            'relations': [{'name': '选课', 'entities': ['学生', '课程'], 'cards': ['1', 'n']}],
        }
        renamed, note = apply_tool('er', draft, 'draft.propose_rename', {'oldName': '学生', 'newName': '学员'})
        self.assertIn('学员', note)
        self.assertEqual(renamed['entities'][0]['name'], '学员')
        self.assertEqual(renamed['relations'][0]['entities'][0], '学员')
        carded, _ = apply_tool('er', renamed, 'draft.propose_cardinality', {
            'relation': '选课', 'endpointIndex': 1, 'card': 'm',
        })
        self.assertEqual(carded['relations'][0]['card'][1], 'm')

    def test_claude_minimal_skill_md_installs_as_general_agent(self):
        from assistant.skill_md import parse_skill_md
        long_desc = 'Help users plan papers. ' * 80
        markdown = f"""---
name: study-coach
description: {long_desc}
---

You are a concise study coach. Give a short plan.
"""
        package = parse_skill_md(markdown)
        self.assertEqual(package['id'], 'study-coach')
        self.assertEqual(package['mode'], 'agent')
        self.assertIsNone(package['diagram_kind'])
        self.assertLessEqual(len(package['description']), 1024)
        self.assertIn('study coach', package['instructions'].lower())
        self.assertEqual(
            self.client.post('/api/assistant/skills', headers=self.headers, json={'markdown': markdown}).status_code,
            200,
        )
        installed = skills.list_skills('skill-owner')[0]
        self.assertIsNone(installed.get('diagram_kind'))
        self.assertEqual(installed['mode'], 'agent')

    def test_general_agent_runs_on_welcome_without_draft(self):
        skills.install('skill-owner', {
            'schema_version': 2,
            'id': 'study-coach',
            'name': 'study-coach',
            'version': '1.0.0',
            'description': 'Coach',
            'diagram_kind': None,
            'triggers': ['study-coach'],
            'instructions': 'Help the user study.',
            'mode': 'agent',
            'tools': [],
            'permissions': {'exec': False, 'network': False},
            'entrypoints': [],
            'has_scripts': False,
        })
        marker = current_scope.set(RequestScope('skill-owner'))
        try:
            from assistant.model import ModelTurn, ToolCall
            with patch('er_generator.llm_settings', return_value=('openai', 'test', 'k', 'http://x')), \
                 patch('assistant.model.chat_with_tools', return_value=ModelTurn(
                     tool_calls=[ToolCall('c', 'finish', {'summary': '先复习核心概念'})])), \
                 patch('token_usage.record_usage'):
                result = run_turn('/skill study-coach', surface='welcome', authenticated=True, spec=None)
            self.assertEqual(result.trace['tool'], 'skill.agent')
            self.assertTrue(result.trace.get('general'))
            self.assertFalse(result.trace.get('auto_applied'))
            self.assertIn('复习', result.messages[0].text)
        finally:
            current_scope.reset(marker)

    def test_general_agent_can_rename_on_workbench_draft(self):
        skills.install('skill-owner', {
            'schema_version': 2,
            'id': 'general-rename',
            'name': 'general-rename',
            'version': '1.0.0',
            'description': 'Rename when useful',
            'diagram_kind': None,
            'triggers': ['general-rename'],
            'instructions': 'Rename entities when asked.',
            'mode': 'agent',
            'tools': [],
            'permissions': {'exec': False, 'network': False},
            'entrypoints': [],
            'has_scripts': False,
        })
        spec = {'entities': [{'name': '学生', 'attrs': ['*编号']}], 'relations': []}
        replies = [
            '{"tool":"draft.propose_rename","args":{"oldName":"学生","newName":"学员"}}',
            '{"tool":"finish","args":{"summary":"done"}}',
        ]

        from assistant.model import ModelTurn, ToolCall

        def fake_chat(messages, tools, *, system, timeout=40):
            data = json.loads(replies.pop(0))
            return ModelTurn(tool_calls=[ToolCall('c', data['tool'], data.get('args') or {})])

        marker = current_scope.set(RequestScope('skill-owner'))
        try:
            with patch('er_generator.llm_settings', return_value=('openai', 'test', 'k', 'http://x')), \
                 patch('assistant.model.chat_with_tools', side_effect=fake_chat), \
                 patch('token_usage.record_usage'):
                result = run_turn(
                    '/skill general-rename',
                    surface='workbench',
                    authenticated=True,
                    diagram_kind='er',
                    spec=spec,
                )
            apply = next(a for a in result.actions if a['type'] == 'apply_spec')
            self.assertEqual(apply['spec']['entities'][0]['name'], '学员')
            self.assertEqual(apply['undo_spec']['entities'][0]['name'], '学生')
        finally:
            current_scope.reset(marker)

    def test_zip_allows_references_directory(self):
        import base64
        import io
        import zipfile
        from assistant.skill_md import parse_skill_zip

        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w') as archive:
            archive.writestr('SKILL.md', """---
name: ref-skill
description: Uses references
---

Read references when helpful.
""")
            archive.writestr('references/guide.md', '# Guide\n')
        package = parse_skill_zip(buffer.getvalue())
        self.assertEqual(package['mode'], 'agent')
        self.assertIsNone(package['diagram_kind'])
        encoded = base64.b64encode(buffer.getvalue()).decode('ascii')
        self.assertEqual(
            self.client.post('/api/assistant/skills', headers=self.headers, json={'zip_base64': encoded}).status_code,
            200,
        )
        self.assertTrue((skills.BUNDLE_ROOT / 'skill-owner' / 'ref-skill' / 'references' / 'guide.md').is_file())

    def test_review_still_requires_diagram_kind(self):
        from assistant.skill_md import parse_skill_md
        with self.assertRaises(ValueError):
            parse_skill_md("""---
name: bad-review
description: Missing kind
mode: review
---

Review something.
""")
