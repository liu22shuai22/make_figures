"""Positive and negative cases for every draft edit operation."""
import copy
import unittest

from assistant import ops

FLOW = {
    "title": "请假",
    "nodes": [
        {"id": "s", "type": "start", "label": "开始"},
        {"id": "a", "type": "process", "label": "提交申请"},
        {"id": "d", "type": "decision", "label": "主管审批"},
        {"id": "r", "type": "process", "label": "修改申请"},
        {"id": "k", "type": "process", "label": "归档"},
        {"id": "e", "type": "end", "label": "结束"},
    ],
    "edges": [
        {"from": "s", "to": "a", "label": ""},
        {"from": "a", "to": "d", "label": ""},
        {"from": "d", "to": "k", "label": "同意"},
        {"from": "d", "to": "r", "label": "驳回"},
        {"from": "r", "to": "a", "label": ""},
        {"from": "k", "to": "e", "label": ""},
    ],
}

ER = {
    "title": "选课",
    "entities": [
        {"name": "学生", "attrs": ["*学号", "姓名"]},
        {"name": "课程", "attrs": ["*课程号", "课程名"]},
    ],
    "relations": [{"name": "选修", "entities": ["学生", "课程"], "card": ["m", "n"], "attrs": ["成绩"]}],
}

UC = {
    "kind": "usecase", "title": "图书借阅", "system": "图书借阅",
    "actors": [{"name": "读者", "kind": "primary"}],
    "useCases": [{"name": "借书"}, {"name": "还书"}],
    "links": [{"actor": "读者", "useCase": "借书"}, {"actor": "读者", "useCase": "还书"}],
    "dependencies": [],
}

SEQ = {
    "kind": "sequence", "title": "登录",
    "participants": [{"name": "用户", "kind": "actor"}, {"name": "系统", "kind": "object"}],
    "messages": [
        {"from": "用户", "to": "系统", "label": "提交登录", "type": "sync"},
        {"from": "系统", "to": "用户", "label": "登录成功", "type": "return"},
    ],
}


class OpCaseTests(unittest.TestCase):
    def ok(self, kind, spec, name, args):
        working = copy.deepcopy(spec)
        applied = ops.apply(kind, working, name, args)
        return working, applied

    def bad(self, kind, spec, name, args):
        working = copy.deepcopy(spec)
        before = copy.deepcopy(working)
        with self.assertRaises(ops.OpError):
            ops.apply(kind, working, name, args)
        self.assertEqual(working, before)

    def test_every_op_has_a_positive_and_negative_case(self):
        covered = {kind: set() for kind in ops.MODULES}
        for kind, name, spec, good, bad, check in CASES:
            with self.subTest(kind=kind, op=name, case="ok"):
                working, applied = self.ok(kind, spec, name, good)
                check(self, working, applied)
            with self.subTest(kind=kind, op=name, case="bad"):
                self.bad(kind, spec, name, bad)
            covered[kind].add(name)
        for kind, module in ops.MODULES.items():
            self.assertEqual(covered[kind], set(module.OPS), kind)


CASES = [
    ("flow", "add_node", FLOW, {"label": "人事备案", "type": "process"},
     {"label": "开始", "type": "start"},
     lambda t, s, a: t.assertEqual(s["nodes"][-1]["label"], "人事备案")),
    ("flow", "delete_node", FLOW, {"node": "r"}, {"node": "没有"},
     lambda t, s, a: t.assertNotIn("r", [n["id"] for n in s["nodes"]])),
    ("flow", "rename_node", FLOW, {"node": "归档", "label": "存档"}, {"node": "归档", "label": "归档"},
     lambda t, s, a: t.assertEqual(s["nodes"][4]["label"], "存档")),
    ("flow", "set_node_type", FLOW, {"node": "k", "type": "decision"}, {"node": "k", "type": "start"},
     lambda t, s, a: t.assertEqual(s["nodes"][4]["type"], "decision")),
    ("flow", "add_edge", FLOW, {"from": "k", "to": "r"}, {"from": "e", "to": "a"},
     lambda t, s, a: t.assertTrue(any(e["from"] == "k" and e["to"] == "r" for e in s["edges"]))),
    ("flow", "delete_edge", FLOW, {"from": "k", "to": "e"}, {"from": "s", "to": "e"},
     lambda t, s, a: t.assertFalse(any(e["from"] == "k" and e["to"] == "e" for e in s["edges"]))),
    ("flow", "set_edge_label", FLOW, {"from": "d", "to": "k", "label": "通过"}, {"from": "d", "to": "k", "label": "同意"},
     lambda t, s, a: t.assertEqual(next(e["label"] for e in s["edges"] if e["from"] == "d" and e["to"] == "k"), "通过")),
    ("flow", "set_title", FLOW, {"title": "请假流程"}, {"title": ""},
     lambda t, s, a: t.assertEqual(s["title"], "请假流程")),

    ("er", "add_entity", ER, {"name": "教师", "primary_key": "工号", "attributes": ["姓名"]},
     {"name": "学生", "primary_key": "id"},
     lambda t, s, a: t.assertEqual(s["entities"][-1]["name"], "教师")),
    ("er", "delete_entity", ER, {"entity": "课程"}, {"entity": "没有"},
     lambda t, s, a: t.assertEqual([e["name"] for e in s["entities"]], ["学生"])),
    ("er", "rename_entity", ER, {"entity": "学生", "name": "学员"}, {"entity": "学生", "name": "课程"},
     lambda t, s, a: t.assertEqual(s["entities"][0]["name"], "学员")),
    ("er", "add_attribute", ER, {"entity": "学生", "name": "班级"}, {"entity": "学生", "name": "姓名"},
     lambda t, s, a: t.assertIn("班级", s["entities"][0]["attrs"])),
    ("er", "delete_attribute", ER, {"entity": "学生", "name": "姓名"}, {"entity": "学生", "name": "学号"},
     lambda t, s, a: t.assertNotIn("姓名", s["entities"][0]["attrs"])),
    ("er", "rename_attribute", ER, {"entity": "学生", "name": "姓名", "new_name": "名字"},
     {"entity": "学生", "name": "没有", "new_name": "名字"},
     lambda t, s, a: t.assertIn("名字", s["entities"][0]["attrs"])),
    ("er", "set_primary_key", ER, {"entity": "学生", "attribute": "姓名"}, {"entity": "学生", "attribute": "学号"},
     lambda t, s, a: t.assertEqual(s["entities"][0]["attrs"][0], "*姓名")),
    ("er", "add_relation", ER, {"name": "授课", "entities": ["学生", "课程"], "card": ["1", "n"]},
     {"name": "教", "entities": ["学生", "没有"], "card": ["1", "n"]},
     lambda t, s, a: t.assertEqual(s["relations"][-1]["name"], "授课")),
    ("er", "delete_relation", ER, {"relation": "选修"}, {"relation": "没有"},
     lambda t, s, a: t.assertEqual(s["relations"], [])),
    ("er", "rename_relation", ER, {"relation": "选修", "name": "选课"}, {"relation": "选修", "name": "选修"},
     lambda t, s, a: t.assertEqual(s["relations"][0]["name"], "选课")),
    ("er", "set_cardinality", ER, {"relation": "选修", "card": ["1", "n"]}, {"relation": "选修", "card": ["m", "n"]},
     lambda t, s, a: t.assertEqual(s["relations"][0]["card"], ["1", "n"])),
    ("er", "set_title", ER, {"title": "选课系统"}, {"title": ""},
     lambda t, s, a: t.assertEqual(s["title"], "选课系统")),

    ("usecase", "add_actor", UC, {"name": "管理员", "kind": "secondary"}, {"name": "读者"},
     lambda t, s, a: t.assertEqual(s["actors"][-1]["name"], "管理员")),
    ("usecase", "add_usecase", UC, {"name": "查询"}, {"name": "借书"},
     lambda t, s, a: t.assertEqual(s["useCases"][-1]["name"], "查询")),
    ("usecase", "delete_node", UC, {"node": "还书"}, {"node": "没有"},
     lambda t, s, a: t.assertEqual([c["name"] for c in s["useCases"]], ["借书"])),
    ("usecase", "rename", UC, {"node": "借书", "name": "借阅"}, {"node": "借书", "name": "还书"},
     lambda t, s, a: t.assertEqual(s["useCases"][0]["name"], "借阅")),
    ("usecase", "set_actor_kind", UC, {"actor": "读者", "kind": "secondary"}, {"actor": "读者", "kind": "primary"},
     lambda t, s, a: t.assertEqual(s["actors"][0]["kind"], "secondary")),
    ("usecase", "link",
     {**UC, "actors": [*UC["actors"], {"name": "管理员", "kind": "secondary"}]},
     {"actor": "管理员", "useCase": "借书"}, {"actor": "读者", "useCase": "没有"},
     lambda t, s, a: t.assertTrue(any(link["actor"] == "管理员" and link["useCase"] == "借书" for link in s["links"]))),
    ("usecase", "unlink", UC, {"actor": "读者", "useCase": "还书"}, {"actor": "读者", "useCase": "没有"},
     lambda t, s, a: t.assertEqual(len(s["links"]), 1)),
    ("usecase", "add_dependency", UC, {"kind": "extend", "from": "还书", "to": "借书"},
     {"kind": "include", "from": "借书", "to": "借书"},
     lambda t, s, a: t.assertEqual(s["dependencies"][0]["kind"], "extend")),
    ("usecase", "delete_dependency",
     {**UC, "dependencies": [{"kind": "extend", "from": "还书", "to": "借书"}]},
     {"from": "还书", "to": "借书"}, {"from": "借书", "to": "还书"},
     lambda t, s, a: t.assertEqual(s["dependencies"], [])),
    ("usecase", "set_system", UC, {"name": "借阅系统"}, {"name": ""},
     lambda t, s, a: t.assertEqual(s["system"], "借阅系统")),
    ("usecase", "set_title", UC, {"title": "借阅用例"}, {"title": ""},
     lambda t, s, a: t.assertEqual(s["title"], "借阅用例")),

    ("sequence", "add_participant", SEQ, {"name": "缓存", "kind": "object"}, {"name": "用户"},
     lambda t, s, a: t.assertEqual(s["participants"][-1]["name"], "缓存")),
    ("sequence", "delete_participant", SEQ, {"participant": "系统"}, {"participant": "没有"},
     lambda t, s, a: t.assertEqual([p["name"] for p in s["participants"]], ["用户"])),
    ("sequence", "rename_participant", SEQ, {"participant": "用户", "name": "访客"}, {"participant": "用户", "name": "系统"},
     lambda t, s, a: t.assertEqual(s["participants"][0]["name"], "访客")),
    ("sequence", "set_participant_kind", SEQ, {"participant": "系统", "kind": "actor"}, {"participant": "系统", "kind": "object"},
     lambda t, s, a: t.assertEqual(s["participants"][1]["kind"], "actor")),
    ("sequence", "add_message", SEQ, {"from": "系统", "to": "用户", "label": "返回令牌", "type": "return", "after": 1},
     {"from": "系统", "to": "没有", "label": "返回令牌"},
     lambda t, s, a: t.assertEqual(s["messages"][1]["label"], "返回令牌")),
    ("sequence", "delete_message", SEQ, {"index": 2, "expect_label": "登录成功"}, {"index": 2, "expect_label": "提交登录"},
     lambda t, s, a: t.assertEqual(len(s["messages"]), 1)),
    ("sequence", "move_message", SEQ, {"index": 2, "to_index": 1, "expect_label": "登录成功"},
     {"index": 2, "to_index": 2, "expect_label": "登录成功"},
     lambda t, s, a: t.assertEqual(s["messages"][0]["label"], "登录成功")),
    ("sequence", "set_message", SEQ, {"index": 1, "expect_label": "提交登录", "new_label": "发起登录"},
     {"index": 1, "expect_label": "提交登录"},
     lambda t, s, a: t.assertEqual(s["messages"][0]["label"], "发起登录")),
    ("sequence", "set_title", SEQ, {"title": "登录流程"}, {"title": ""},
     lambda t, s, a: t.assertEqual(s["title"], "登录流程")),
]


if __name__ == "__main__":
    unittest.main()
