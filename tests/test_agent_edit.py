import copy
import json
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from assistant import ops
from assistant.model import ModelTurn, ToolCall, _anthropic, _openai, chat_with_tools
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
            other = run_turn("加一个节点", surface="workbench", diagram_kind="er", spec={"entities": []})
            self.assertNotIn("draft.agent_edit", other.trace["tools"])

    def test_step_limit_stops_with_valid_partial_work(self):
        rename = ModelTurn(tool_calls=[ToolCall("x", "rename_node", {"node": "k", "label": "存档"})])
        spin = ModelTurn(tool_calls=[ToolCall("y", "inspect_draft", {})])
        fake, _ = scripted(rename, *[spin] * 20)
        with patch("assistant.model.chat_with_tools", side_effect=fake):
            result = self.turn("把归档改成存档")
        self.assertEqual(result.trace["agent_stop"], "max_steps")
        self.assertIn("提前停止", result.messages[0].text)
        self.assertEqual(len(result.actions[0]["ops"]), 1)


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
