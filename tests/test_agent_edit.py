import copy
import json
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from assistant import ops, plan
from assistant.model import ModelTurn, ToolCall, _absorb_text_tools, _anthropic, _openai, chat_with_tools
from assistant.tool_loop import summarize_args
from assistant.plane import run_turn
from request_scope import RequestScope, current_scope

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

CONFIG = {"active_id": "t", "providers": [{"id": "t", "name": "t", "kind": "openai",
                                           "base_url": "https://1.1.1.1/v1", "model": "m", "api_key": "k"}]}

INSERT_HR = [
    ToolCall("1", "add_node", {"label": "人事备案", "type": "process"}),
    ToolCall("2", "delete_edge", {"from": "k", "to": "e"}),
    ToolCall("3", "add_edge", {"from": "k", "to": "ai-node-1"}),
    ToolCall("4", "add_edge", {"from": "ai-node-1", "to": "e"}),
]


def scripted(*turns):
    replies = list(turns)
    seen = []

    def fake(messages, tools, *, system, timeout=40):
        seen.append(copy.deepcopy([m for m in messages if m["role"] != "assistant"]))
        return replies.pop(0)
    return fake, seen


class PlanItemsTests(unittest.TestCase):
    def test_read_items_accepts_text_and_status(self):
        items = plan.read_items(["加节点", {"id": "b", "text": "连线", "status": "done"}])
        self.assertEqual(items[0], {"id": "1", "text": "加节点", "status": "pending"})
        self.assertEqual(items[1]["status"], "done")

    def test_read_items_rejects_empty_and_duplicate_ids(self):
        with self.assertRaises(plan.PlanError):
            plan.read_items([])
        with self.assertRaises(plan.PlanError):
            plan.read_items([{"id": "a", "text": "一"}, {"id": "a", "text": "二"}])


class FlowOpsTests(unittest.TestCase):
    def test_insert_step_builds_dependencies_and_validates(self):
        spec = copy.deepcopy(FLOW)
        records = [(call.name, ops.apply("flow", spec, call.name, call.args)) for call in INSERT_HR]
        ops.flow.validate(spec)
        changes = ops.changeset(records)
        self.assertEqual([c["dependsOn"] for c in changes], [[], [], ["op1"], ["op1"]])
        self.assertEqual(changes[0]["args"]["id"], "ai-node-1")

    def test_labels_resolve_and_errors_do_not_mutate(self):
        spec = copy.deepcopy(FLOW)
        ops.apply("flow", spec, "rename_node", {"node": "归档", "label": "存档"})
        self.assertEqual(spec["nodes"][4]["label"], "存档")
        before = copy.deepcopy(spec)
        for name, args in [("add_edge", {"from": "e", "to": "a"}), ("add_node", {"label": "x", "type": "start"}),
                           ("add_edge", {"from": "s", "to": "a"}), ("rename_node", {"node": "无此节点", "label": "y"})]:
            with self.assertRaises(ops.OpError):
                ops.apply("flow", spec, name, args)
        self.assertEqual(spec, before)

    def test_replay_subset_rejects_broken_combinations(self):
        spec = copy.deepcopy(FLOW)
        records = [(call.name, ops.apply("flow", spec, call.name, call.args)) for call in INSERT_HR]
        changes = ops.changeset(records)
        full = ops.replay("flow", FLOW, changes)
        self.assertEqual(full, spec)
        with self.assertRaises(ops.OpError):
            ops.replay("flow", FLOW, [changes[0]])  # unconnected new node
        renamed = ops.replay("flow", FLOW, [{"op": "rename_node", "args": {"node": "k", "label": "存档"}}])
        self.assertEqual(renamed["nodes"][4]["label"], "存档")
        self.assertEqual(FLOW["nodes"][4]["label"], "归档")

    def test_changeset_endpoint_maps_errors_to_422(self):
        from api import ChangesetRequest, assistant_changeset
        ok = assistant_changeset(ChangesetRequest(diagram_kind="flow", spec=FLOW,
                                                  ops=[{"op": "set_title", "args": {"title": "请假流程"}}]))
        self.assertEqual(ok["spec"]["title"], "请假流程")
        with self.assertRaises(HTTPException) as caught:
            assistant_changeset(ChangesetRequest(diagram_kind="flow", spec=FLOW,
                                                 ops=[{"op": "delete_node", "args": {"node": "s"}}]))
        self.assertEqual(caught.exception.status_code, 422)


ER = {
    "title": "选课",
    "entities": [
        {"name": "学生", "attrs": ["*学号", "姓名"]},
        {"name": "课程", "attrs": ["*课程号", "课程名"]},
    ],
    "relations": [{"name": "选修", "entities": ["学生", "课程"], "card": ["m", "n"], "attrs": ["成绩"]}],
}

ADD_TEACHER = [
    ToolCall("1", "add_entity", {"name": "教师", "primary_key": "工号", "attributes": ["姓名"]}),
    ToolCall("2", "add_relation", {"name": "授课", "entities": ["教师", "课程"], "card": ["1", "n"]}),
]


class ErOpsTests(unittest.TestCase):
    def test_add_entity_and_relation_depend_and_validate(self):
        spec = copy.deepcopy(ER)
        records = [(call.name, ops.apply("er", spec, call.name, call.args)) for call in ADD_TEACHER]
        ops.er.validate(spec)
        changes = ops.changeset(records)
        self.assertEqual([c["dependsOn"] for c in changes], [[], ["op1"]])
        self.assertEqual(spec["entities"][2]["attrs"][0], "*工号")
        self.assertEqual(ops.replay("er", ER, changes), spec)

    def test_legacy_shape_and_errors_do_not_mutate(self):
        spec = {"entities": [{"name": "学生", "attrs": [{"name": "学号", "pk": True}]}],
                "relations": [{"name": "选修", "a": "学生", "b": "学生", "card": "1:n"}]}
        ops.apply("er", spec, "set_cardinality", {"relation": "选修", "card": ["m", "n"]})
        self.assertEqual(spec["relations"][0]["card"], ["m", "n"])
        before = copy.deepcopy(spec)
        for name, args in [("add_entity", {"name": "学生", "primary_key": "id"}),
                           ("delete_attribute", {"entity": "学生", "name": "学号"}),
                           ("add_relation", {"name": "教", "entities": ["学生", "没有"], "card": ["1", "n"]})]:
            with self.assertRaises(ops.OpError):
                ops.apply("er", spec, name, args)
        self.assertEqual(spec, before)

    def test_er_changeset_endpoint(self):
        from api import ChangesetRequest, assistant_changeset
        ok = assistant_changeset(ChangesetRequest(diagram_kind="er", spec=ER,
                                                  ops=[{"op": "rename_entity", "args": {"entity": "学生", "name": "学员"}}]))
        self.assertEqual(ok["spec"]["entities"][0]["name"], "学员")
        self.assertEqual(ok["spec"]["relations"][0]["entities"], ["学员", "课程"])
        with self.assertRaises(HTTPException) as caught:
            assistant_changeset(ChangesetRequest(diagram_kind="er", spec=ER,
                                                 ops=[{"op": "delete_attribute", "args": {"entity": "课程", "name": "课程号"}}]))
        self.assertEqual(caught.exception.status_code, 422)


UC = {
    "kind": "usecase", "title": "图书借阅", "system": "图书借阅",
    "actors": [{"name": "读者", "kind": "primary"}],
    "useCases": [{"name": "借书"}, {"name": "还书"}],
    "links": [{"actor": "读者", "useCase": "借书"}, {"actor": "读者", "useCase": "还书"}],
    "dependencies": [],
}

ADD_REVIEW = [
    ToolCall("1", "add_usecase", {"name": "续借审查"}),
    ToolCall("2", "add_dependency", {"kind": "extend", "from": "续借审查", "to": "借书"}),
]


class UseCaseOpsTests(unittest.TestCase):
    def test_extend_depends_on_new_use_case(self):
        spec = copy.deepcopy(UC)
        records = [(call.name, ops.apply("usecase", spec, call.name, call.args)) for call in ADD_REVIEW]
        ops.usecase.validate(spec)
        changes = ops.changeset(records)
        self.assertEqual([c["dependsOn"] for c in changes], [[], ["op1"]])
        self.assertEqual(ops.replay("usecase", UC, changes), spec)

    def test_rename_updates_links_and_bad_ops_leave_spec(self):
        spec = copy.deepcopy(UC)
        ops.apply("usecase", spec, "rename", {"node": "借书", "name": "借阅"})
        self.assertEqual(spec["links"][0]["useCase"], "借阅")
        before = copy.deepcopy(spec)
        for name, args in [("add_actor", {"name": "还书"}), ("unlink", {"actor": "读者", "useCase": "没有"}),
                           ("add_dependency", {"kind": "include", "from": "借阅", "to": "借阅"})]:
            with self.assertRaises(ops.OpError):
                ops.apply("usecase", spec, name, args)
        self.assertEqual(spec, before)
        with self.assertRaises(ops.OpError):
            ops.replay("usecase", UC, [{"op": "add_usecase", "args": {"name": "查询"}}])  # orphan use case

    def test_usecase_changeset_endpoint(self):
        from api import ChangesetRequest, assistant_changeset
        ok = assistant_changeset(ChangesetRequest(diagram_kind="usecase", spec=UC, ops=[
            {"op": "add_actor", "args": {"name": "管理员", "kind": "secondary"}},
            {"op": "link", "args": {"actor": "管理员", "useCase": "还书"}},
        ]))
        self.assertEqual(ok["spec"]["actors"][1], {"name": "管理员", "kind": "secondary"})


SEQ = {
    "kind": "sequence", "title": "登录",
    "participants": [{"name": "用户", "kind": "actor"}, {"name": "系统", "kind": "object"}],
    "messages": [
        {"from": "用户", "to": "系统", "label": "提交登录", "type": "sync"},
        {"from": "系统", "to": "用户", "label": "登录成功", "type": "return"},
    ],
}

ADD_TOKEN = [
    ToolCall("1", "add_message", {"from": "系统", "to": "用户", "label": "返回令牌", "type": "return", "after": 1}),
]


class SequenceOpsTests(unittest.TestCase):
    def test_insert_after_and_stale_index(self):
        spec = copy.deepcopy(SEQ)
        applied = ops.apply("sequence", spec, "add_message", ADD_TOKEN[0].args)
        self.assertEqual([m["label"] for m in spec["messages"]], ["提交登录", "返回令牌", "登录成功"])
        ops.sequence.validate(spec)
        changes = ops.changeset([("add_message", applied)])
        self.assertEqual(ops.replay("sequence", SEQ, changes)["messages"][1]["label"], "返回令牌")
        before = copy.deepcopy(spec)
        with self.assertRaises(ops.OpError):
            ops.apply("sequence", spec, "delete_message", {"index": 2, "expect_label": "登录成功"})
        self.assertEqual(spec, before)

    def test_rename_updates_messages_and_orphan_is_rejected(self):
        spec = copy.deepcopy(SEQ)
        ops.apply("sequence", spec, "rename_participant", {"participant": "用户", "name": "访客"})
        self.assertEqual(spec["messages"][0]["from"], "访客")
        with self.assertRaises(ops.OpError):
            ops.replay("sequence", SEQ, [{"op": "add_participant", "args": {"name": "缓存", "kind": "object"}}])

    def test_sequence_changeset_endpoint(self):
        from api import ChangesetRequest, assistant_changeset
        ok = assistant_changeset(ChangesetRequest(diagram_kind="sequence", spec=SEQ, ops=[
            {"op": "add_message", "args": {"from": "系统", "to": "用户", "label": "返回令牌", "type": "return", "after": 1}},
        ]))
        self.assertEqual(ok["spec"]["messages"][1]["label"], "返回令牌")
        with self.assertRaises(HTTPException) as caught:
            assistant_changeset(ChangesetRequest(diagram_kind="sequence", spec=SEQ, ops=[
                {"op": "delete_message", "args": {"index": 1, "expect_label": "提交登录"}},
                {"op": "delete_message", "args": {"index": 1, "expect_label": "登录成功"}},
            ]))
        self.assertEqual(caught.exception.status_code, 422)


class EditAgentTests(unittest.TestCase):
    def setUp(self):
        self.marker = current_scope.set(RequestScope("agent-user", CONFIG))

    def tearDown(self):
        current_scope.reset(self.marker)

    def turn(self, message, **kwargs):
        return run_turn(message, surface="workbench", diagram_kind="flow", spec=copy.deepcopy(FLOW),
                        authenticated=kwargs.pop("authenticated", True), **kwargs)

    def test_multi_step_edit_returns_one_changeset(self):
        fake, seen = scripted(ModelTurn(tool_calls=INSERT_HR), ModelTurn(text="已在归档后加入人事备案。"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("归档之后加一步人事备案")
        self.assertEqual(result.trace["tools"], ["draft.agent_edit"])
        change = next(a for a in result.actions if a["type"] == "changeset")
        self.assertEqual(change["base_version"], ops.draft_version(FLOW))
        self.assertEqual(len(change["ops"]), 4)
        ops.flow.validate(change["spec"])
        self.assertIn("已在归档后加入人事备案", result.messages[0].text)
        tool_results = [json.loads(m["content"]) for m in seen[1] if m["role"] == "tool"]
        self.assertEqual(tool_results[0]["id"], "ai-node-1")
        self.assertEqual(result.trace["agent_stop"], "done")
        recorded = [step for step in result.trace["steps"] if step.get("name") == "add_node"]
        self.assertTrue(recorded)
        self.assertIn("人事备案", recorded[0].get("args", ""))

    def test_invalid_result_is_sent_back_for_repair(self):
        fake, seen = scripted(ModelTurn(tool_calls=INSERT_HR[:1]), ModelTurn(text="好了"),
                              ModelTurn(tool_calls=INSERT_HR[1:]), ModelTurn(text="已修正"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("归档之后加一步人事备案")
        self.assertIn("没有通过校验", seen[2][-1]["content"])
        self.assertEqual(len(result.actions[0]["ops"]), 4)

    def test_unrepaired_result_leaves_draft_alone(self):
        fake, _ = scripted(*[ModelTurn(tool_calls=INSERT_HR[:1]), ModelTurn(text="好了"),
                             ModelTurn(text="好了"), ModelTurn(text="好了")])
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("加一步人事备案")
        self.assertEqual(result.actions, [])
        self.assertEqual(result.trace["error"], "invalid")

    def test_questions_answer_without_changeset_and_faq_stays_local(self):
        fake, _ = scripted(ModelTurn(text="有 6 个节点。"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("这张图有几个节点？")
        self.assertEqual(result.actions, [])
        self.assertEqual(result.messages[0].text, "有 6 个节点。")
        with patch("assistant.model.chat_with_tools", side_effect=AssertionError):
            usage = self.turn("查看 token 用量")
            faq = self.turn("怎么开始？")
        self.assertEqual(usage.trace["tools"], ["usage.explain"])
        self.assertEqual(faq.trace["tools"], ["faq.answer"])

    def test_edit_wording_beats_faq_keywords(self):
        fake, _ = scripted(ModelTurn(text="已加入登录校验。"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("在开始后面加一个“登录校验”节点，校验失败就回到开始")
        self.assertEqual(result.trace["tools"], ["draft.agent_edit"])

    def test_guest_and_other_kinds_are_blocked(self):
        with patch("assistant.model.chat_with_tools", side_effect=AssertionError):
            guest = self.turn("加一个节点", authenticated=False)
            self.assertEqual(guest.trace["blocked"], "auth")
            other = run_turn("在提交登录之后加一条返回令牌", surface="workbench", diagram_kind="sequence",
                             spec=copy.deepcopy(SEQ), authenticated=False)
            self.assertEqual(other.trace["blocked"], "auth")
            self.assertIn("请先登录", other.messages[0].text)

    def test_er_multi_step_edit_and_single_command_stays_on_old_card(self):
        fake, _ = scripted(ModelTurn(tool_calls=ADD_TEACHER), ModelTurn(text="已加入教师和授课。"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = run_turn("加一个教师实体，并和课程建立一对多的授课联系", surface="workbench",
                              diagram_kind="er", spec=copy.deepcopy(ER), authenticated=True)
        self.assertEqual(result.trace["tools"], ["draft.agent_edit"])
        change = next(a for a in result.actions if a["type"] == "changeset")
        self.assertEqual(change["diagram_kind"], "er")
        self.assertEqual(len(change["ops"]), 2)
        ops.er.validate(change["spec"])
        with patch("assistant.model.chat_with_tools", side_effect=AssertionError):
            single = run_turn("把学生改名为学员", surface="workbench", diagram_kind="er",
                              spec=copy.deepcopy(ER), authenticated=True)
        self.assertEqual(single.trace["tools"], ["draft.propose_rename"])
        self.assertEqual(single.actions[0]["type"], "changeset")
        self.assertEqual(single.actions[0]["ops"][0]["op"], "rename_entity")

    def test_usecase_multi_step_and_single_command_stays_on_old_card(self):
        fake, _ = scripted(ModelTurn(tool_calls=ADD_REVIEW), ModelTurn(text="已加入续借审查。"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = run_turn("新增用例续借审查，并让它扩展借书", surface="workbench",
                              diagram_kind="usecase", spec=copy.deepcopy(UC), authenticated=True)
        self.assertEqual(result.trace["tools"], ["draft.agent_edit"])
        change = next(a for a in result.actions if a["type"] == "changeset")
        self.assertEqual(change["diagram_kind"], "usecase")
        ops.usecase.validate(change["spec"])
        with patch("assistant.model.chat_with_tools", side_effect=AssertionError):
            draft = copy.deepcopy(UC)
            draft["links"] = [{"actor": "读者", "useCase": "借书"}]
            single = run_turn("让读者参与还书", surface="workbench", diagram_kind="usecase",
                              spec=draft, authenticated=True)
        self.assertEqual(single.trace["tools"], ["draft.propose_link"])
        self.assertEqual(single.actions[0]["type"], "changeset")
        self.assertEqual(single.actions[0]["ops"][0]["op"], "link")

    def test_sequence_multi_step_and_single_rename_stays_on_old_card(self):
        fake, _ = scripted(ModelTurn(tool_calls=ADD_TOKEN), ModelTurn(text="已在提交登录后加入返回令牌。"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = run_turn("在提交登录之后加一条返回令牌", surface="workbench",
                              diagram_kind="sequence", spec=copy.deepcopy(SEQ), authenticated=True)
        self.assertEqual(result.trace["tools"], ["draft.agent_edit"])
        change = next(a for a in result.actions if a["type"] == "changeset")
        self.assertEqual(change["diagram_kind"], "sequence")
        ops.sequence.validate(change["spec"])
        self.assertEqual(change["spec"]["messages"][1]["label"], "返回令牌")
        with patch("assistant.model.chat_with_tools", side_effect=AssertionError):
            single = run_turn("把用户改名为访客", surface="workbench", diagram_kind="sequence",
                              spec=copy.deepcopy(SEQ), authenticated=True)
        self.assertEqual(single.trace["tools"], ["draft.propose_rename"])
        self.assertEqual(single.actions[0]["type"], "changeset")
        fake, _ = scripted(ModelTurn(text="没有改。"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            deleted = run_turn("删除第2条消息", surface="workbench", diagram_kind="sequence",
                               spec=copy.deepcopy(SEQ), authenticated=True)
        self.assertEqual(deleted.trace["tools"], ["draft.agent_edit"])

    def test_ordinary_chat_uses_shared_loop_when_rules_do_not_decide(self):
        from assistant.model import ModelTurn, ToolCall
        from assistant.chat_loop import SYSTEM
        fake, _ = scripted(
            ModelTurn(tool_calls=[ToolCall("1", "web.lookup", {})]),
            ModelTurn(text="查过了。"),
        )
        with patch("assistant.model.chat_with_tools", side_effect=fake), \
             patch("assistant.tools.web_lookup._wikipedia_summary", return_value=None), \
             patch("assistant.tools.web_lookup._model_brief_answer", return_value="简述"):
            result = run_turn("帮我看看这段话有没有问题 xyzzy", surface="welcome",
                              authenticated=True)
        self.assertTrue(result.trace.get("chat_loop"))
        self.assertIn("web.lookup", result.trace["tools"])
        self.assertIn("需要时调用工具", SYSTEM)
        self.assertNotIn("不要声称草稿已经改好", SYSTEM)
        self.assertNotIn("改写句子", SYSTEM)

    def test_model_answer_uses_model_band(self):
        fake, _ = scripted(ModelTurn(text="可以改成：麻烦您尽快处理。"))
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = run_turn("帮我把这句话改得更客气一点：请尽快处理。", surface="welcome",
                              authenticated=True)
        self.assertEqual(result.band, "model")
        self.assertIn("麻烦您尽快处理", result.messages[0].text)

    def test_chat_loop_sees_current_draft(self):
        seen = []

        def fake(messages, tools, *, system, timeout=40):
            seen.append(system)
            return ModelTurn(text="图里有学生和课程。")

        spec = copy.deepcopy(ER)
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = run_turn("帮我看看当前草稿 xyzzy", surface="workbench", diagram_kind="er",
                              spec=spec, authenticated=True)
        self.assertTrue(result.trace.get("chat_loop"))
        self.assertIn("学生", seen[0])
        self.assertIn("课程", seen[0])
        self.assertIn("当前草稿", seen[0])

        seen.clear()
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            run_turn("帮我看看当前草稿 xyzzy", surface="welcome", authenticated=True)
        self.assertIn("当前草稿：\n无", seen[0])

    def test_chat_loop_passes_tool_arguments(self):
        fake, _ = scripted(
            ModelTurn(tool_calls=[ToolCall("1", "draft.propose_rename", {"oldName": "学生", "newName": "学员"})]),
            ModelTurn(text="已提出改名。"),
        )
        spec = {"entities": [{"name": "学生", "attrs": ["*编号"]}], "relations": []}
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = run_turn("学生这个称呼我想换一下", surface="workbench", diagram_kind="er",
                              spec=spec, authenticated=True)
        self.assertTrue(result.trace.get("chat_loop"))
        change = next(item for item in result.actions if item["type"] == "changeset")
        self.assertEqual(change["ops"][0]["args"]["name"], "学员")
        self.assertIn("已提出改名", result.messages[0].text)

    def test_chat_loop_keeps_the_final_summary_after_open_review(self):
        fake, _ = scripted(
            ModelTurn(tool_calls=[ToolCall("1", "draft.open_review", {})]),
            ModelTurn(text="【学生】主键合理。\n【课程】主键合理。\n【汇总】结构没有明显问题。"),
        )
        spec = copy.deepcopy(ER)
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = run_turn("请分别检查学生和课程，最后汇总", surface="workbench", diagram_kind="er",
                              spec=spec, authenticated=True)
        self.assertTrue(result.trace.get("chat_loop"))
        self.assertIn({"type": "open_review"}, result.actions)
        self.assertIn("【汇总】", result.messages[0].text)
        self.assertNotIn("可在「检查模型」", result.messages[0].text)

    def test_plan_update_is_returned_with_the_changeset(self):
        fake, seen = scripted(
            ModelTurn(tool_calls=[ToolCall("p", "plan.update", {"items": [
                "加入人事备案", {"id": "link", "text": "接到归档之后", "status": "pending"},
            ]})]),
            ModelTurn(tool_calls=INSERT_HR),
            ModelTurn(tool_calls=[ToolCall("p2", "plan.update", {"items": [
                {"id": "1", "text": "加入人事备案", "status": "done"},
                {"id": "link", "text": "接到归档之后", "status": "done"},
            ]})]),
            ModelTurn(text="已在归档后加入人事备案。"),
        )
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("归档之后加一步人事备案")
        planned = next(item for item in result.actions if item["type"] == "plan")
        change = next(item for item in result.actions if item["type"] == "changeset")
        self.assertEqual([item["status"] for item in planned["items"]], ["done", "done"])
        self.assertEqual(change["plan"], planned["items"])
        self.assertEqual(len(change["ops"]), 4)

    def test_invalid_plan_is_returned_to_the_model(self):
        fake, seen = scripted(
            ModelTurn(tool_calls=[ToolCall("p", "plan.update", {"items": []})]),
            ModelTurn(text="先不改。"),
        )
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("归档之后加一步人事备案")
        self.assertEqual(result.actions, [])
        self.assertIn("计划至少要有一条", seen[1][-1]["content"])

    def test_step_limit_stops_with_valid_partial_work(self):
        rename = ModelTurn(tool_calls=[ToolCall("x", "rename_node", {"node": "k", "label": "存档"})])
        spin = ModelTurn(tool_calls=[ToolCall("y", "inspect_draft", {})])
        fake, _ = scripted(rename, *[spin] * 20)
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("把归档改成存档")
        self.assertEqual(result.trace["agent_stop"], "max_steps")
        self.assertIn("提前停止", result.messages[0].text)
        self.assertEqual(len(result.actions[0]["ops"]), 1)


class ArgSummaryTests(unittest.TestCase):
    def test_summarize_args_hides_secrets_and_clips(self):
        text = summarize_args({"label": "人事备案", "api_key": "secret", "note": "x" * 50})
        self.assertIn("label=人事备案", text)
        self.assertIn("api_key=*", text)
        self.assertNotIn("secret", text)
        self.assertIn("…", text)


class ModelAdapterTests(unittest.TestCase):
    def setUp(self):
        self.marker = current_scope.set(RequestScope("adapter-user", CONFIG))

    def tearDown(self):
        current_scope.reset(self.marker)

    def test_provider_transcripts(self):
        call = ToolCall("c1", "add_node", {"label": "x"})
        messages = [{"role": "user", "content": "hi"}, ModelTurn("ok", [call], "think").as_message(),
                    {"role": "tool", "id": "c1", "name": "add_node", "content": "{}"}]
        openai = _openai(messages, keep_reasoning=False)
        self.assertEqual(openai[1]["tool_calls"][0]["function"]["arguments"], '{"label": "x"}')
        self.assertNotIn("reasoning_content", openai[1])
        self.assertEqual(openai[2], {"role": "tool", "tool_call_id": "c1", "content": "{}"})
        anthropic = _anthropic(messages)
        self.assertEqual(anthropic[1]["content"][1]["type"], "tool_use")
        self.assertEqual(anthropic[2]["content"][0]["tool_use_id"], "c1")

    def test_native_tool_calls_and_json_fallback(self):
        from er_generator import LLMError
        import assistant.model as model
        tools = [{"name": "add_node", "description": "d", "parameters": {"type": "object", "properties": {}}}]
        reply = {"choices": [{"message": {"content": None, "tool_calls": [
            {"id": "a", "type": "function", "function": {"name": "add_node", "arguments": '{"label":"x"}'}}]}}]}
        with patch("er_generator._http_json", return_value=reply) as http:
            turn = chat_with_tools([{"role": "user", "content": "go"}], tools, system="s")
        self.assertEqual(turn.tool_calls[0].args, {"label": "x"})
        self.assertEqual(http.call_args.args[2]["tools"][0]["function"]["name"], "add_node")
        dsml = {"choices": [{"message": {"content":
            '先看草稿\n< | DSML | calls>\n< | DSML | invoke name="add_node">\n'
            '< | DSML | parameter name="label">教师</ | DSML | parameter>\n'
            '</ | DSML | invoke>\n</ | DSML | calls>'}}]}
        with patch("er_generator._http_json", return_value=dsml):
            turn = chat_with_tools([{"role": "user", "content": "go"}], tools, system="s")
        self.assertEqual(turn.tool_calls[0].name, "add_node")
        self.assertEqual(turn.tool_calls[0].args, {"label": "教师"})
        self.assertNotIn("DSML", turn.text)
        leaked = _absorb_text_tools(ModelTurn(text='{"tool":"add_node","args":{"label":"x"}}'), tools)
        self.assertEqual(leaked.tool_calls[0].args, {"label": "x"})
        self.assertEqual(leaked.text, "")
        model._NO_NATIVE_TOOLS.clear()
        try:
            with patch("er_generator._http_json", side_effect=LLMError("大模型接口返回错误（HTTP 400）")), \
                    patch("er_generator.llm_chat", return_value='{"tool":"add_node","args":{"label":"y"}}'):
                turn = chat_with_tools([{"role": "user", "content": "go"}], tools, system="s")
            self.assertEqual(turn.tool_calls[0].args, {"label": "y"})
            with patch("er_generator._http_json", side_effect=AssertionError), \
                    patch("er_generator.llm_chat", return_value='{"reply":"完成"}'):
                self.assertEqual(chat_with_tools([], tools, system="s").text, "完成")
        finally:
            model._NO_NATIVE_TOOLS.clear()


if __name__ == "__main__":
    unittest.main()
