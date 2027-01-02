import unittest

from assistant.skill_review import structural_findings
from assistant.skill_store import builtin_packages
from assistant.skill_md import parse_skill_md


LEAVE = {
    'title': '请假审批',
    'nodes': [
        {'id': 'start', 'label': '开始', 'type': 'start'},
        {'id': 'submit', 'label': '提交申请', 'type': 'process'},
        {'id': 'decide', 'label': '是否通过', 'type': 'decision'},
        {'id': 'archive', 'label': '归档', 'type': 'process'},
        {'id': 'revise', 'label': '修改后重提', 'type': 'process'},
        {'id': 'end', 'label': '结束', 'type': 'end'},
    ],
    'edges': [
        {'from': 'start', 'to': 'submit', 'label': ''},
        {'from': 'submit', 'to': 'decide', 'label': ''},
        {'from': 'decide', 'to': 'archive', 'label': '是'},
        {'from': 'decide', 'to': 'revise', 'label': '否'},
        {'from': 'archive', 'to': 'end', 'label': ''},
        {'from': 'revise', 'to': 'submit', 'label': ''},
    ],
}


class FlowReviewTests(unittest.TestCase):
    def test_builtin_flow_review_pack_is_registered(self):
        package = next(item for item in builtin_packages() if item.id == 'flow-design-review')
        self.assertEqual(package.diagram_kind, 'flow')
        self.assertEqual(package.mode, 'review')

    def test_skill_md_accepts_flow_review(self):
        parsed = parse_skill_md("""---
name: flow-check
description: Review a flowchart
diagram_kind: flow
mode: review
---

Check start, end, and decision branches.
""")
        self.assertEqual(parsed['diagram_kind'], 'flow')

    def test_structural_findings_accept_a_complete_leave_flow(self):
        self.assertEqual(structural_findings(LEAVE, 'flow'), [])

    def test_structural_findings_flag_missing_end_and_dangling_edge(self):
        broken = {
            'nodes': [
                {'id': 'start', 'label': '开始', 'type': 'start'},
                {'id': 'decide', 'label': '是否通过', 'type': 'decision'},
            ],
            'edges': [
                {'from': 'start', 'to': 'decide', 'label': ''},
                {'from': 'decide', 'to': 'missing', 'label': '是'},
            ],
        }
        messages = [item.message for item in structural_findings(broken, 'flow')]
        self.assertTrue(any('结束' in message for message in messages))
        self.assertTrue(any('不存在的节点' in message for message in messages))
        self.assertTrue(any('两条出边' in message for message in messages))
