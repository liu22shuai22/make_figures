import base64
import asyncio
from contextlib import ExitStack, closing, contextmanager
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import tempfile
import sqlite3
import subprocess
import sys
import threading
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import api
import auth
import llm_providers as providers
import token_usage
import request_limits
from assistant import session_store
from request_limits import BusyError, admit
from request_scope import RequestScope, current_scope
from model_transport import NoRedirect, validate_endpoint
from er_generator import llm_settings, LLMConfigurationError


def store(secret, name="own"):
    return {"active_id": name, "providers": [{"id": name, "name": name, "kind": "openai",
            "base_url": "https://api.deepseek.com/v1", "model": "deepseek-chat", "api_key": secret}]}


@contextmanager
def model_busy(owner):
    """Hold every per-account model slot so the next model call for this owner is refused."""
    with ExitStack() as stack:
        for _ in range(request_limits.PERSONAL_CAPACITY["model"]):
            stack.enter_context(admit(owner, "model"))
        yield


def header(token, config=None):
    headers = {"Authorization": "Bearer " + token}
    if config is not None:
        headers["X-Semantic-Sand-Providers"] = base64.b64encode(json.dumps(config).encode()).decode()
    return headers


class MultiuserTests(unittest.TestCase):
    def test_new_usecase_and_actor_proposals_render_without_mutation(self):
        spec = {"kind": "usecase", "system": "图书借阅", "actors": [{"name": "读者"}, {"name": "管理员"}],
                "useCases": [{"name": "借书"}], "links": [{"actor": "读者", "useCase": "借书"}, {"actor": "管理员", "useCase": "借书"}], "dependencies": []}
        original = json.dumps(spec)
        for message, kind, name in (("添加用例续借审查，关联管理员", "usecase", "续借审查"),
                                    ("添加辅助参与者审核员，关联借书", "actor", "审核员")):
            response = self.client.post("/api/assistant/turn", headers=header(self.a), json={"message": message, "surface": "workbench", "diagram_kind": "usecase", "spec": spec})
            self.assertEqual(response.status_code, 200, response.text)
            change = response.json()["actions"][0]
            self.assertEqual(change["type"], "changeset")
            self.assertEqual(change["diagram_kind"], "usecase")
            draft = change["spec"]
            if kind == "usecase":
                self.assertIn({"name": name}, draft["useCases"])
            else:
                self.assertTrue(any(actor["name"] == name and actor.get("kind") == "secondary" for actor in draft["actors"]))
            rendered = self.client.post("/api/render-usecase?format=svg", headers=header(self.a), json=draft)
            self.assertEqual(rendered.status_code, 200, rendered.text[:400])
            self.assertEqual(json.dumps(spec), original)

    def test_node_choices_names_limits_and_missing_peer(self):
        from assistant.tools.usecase_node import resolve_node
        spec = {"actors": [{"name": "读者"}, {"name": "管理员"}], "useCases": [{"name": "借书"}], "links": []}
        choices, _ = resolve_node({"kind": "usecase", "name": "审查"}, spec)
        self.assertEqual(len(choices), 2)
        self.assertEqual(resolve_node({"kind": "usecase", "name": "读者"}, spec)[0], [])
        self.assertEqual(resolve_node({"kind": "actor", "name": "新角色", "peer": "不存在"}, spec)[0], [])
        self.assertEqual(resolve_node({"kind": "actor", "name": "新角色", "actorKind": "bad"}, spec)[0], [])
        spec["actors"] = [{"name": str(i)} for i in range(12)]
        self.assertEqual(resolve_node({"kind": "actor", "name": "新角色"}, spec)[0], [])
        self.assertEqual(resolve_node({"kind": "usecase", "name": "新用例"}, {"actors": [], "useCases": []})[0], [])

    def test_node_tool_permissions(self):
        payload = {"message": "添加用例续借审查", "surface": "workbench", "diagram_kind": "usecase"}
        guest = self.client.post("/api/assistant/turn", json=payload)
        self.assertEqual(guest.json()["trace"]["blocked"], "auth")
        wrong = self.client.post("/api/assistant/turn", headers=header(self.a), json={**payload, "diagram_kind": "er"})
        self.assertEqual(wrong.json()["trace"]["blocked"], "diagram_kind")
    def test_usecase_link_add_delete_real_render(self):
        spec = {"kind": "usecase", "system": "订单系统", "actors": [{"name": "用户"}, {"name": "管理员"}],
                "useCases": [{"name": "查询库存"}, {"name": "审核订单"}],
                "links": [{"actor": "用户", "useCase": "查询库存"}, {"actor": "管理员", "useCase": "审核订单"}], "dependencies": []}
        before = json.dumps(spec)
        def ask(message, draft):
            r = self.client.post("/api/assistant/turn", headers=header(self.a), json={"message": message, "surface": "workbench", "diagram_kind": "usecase", "spec": draft})
            self.assertEqual(r.status_code, 200, r.text)
            return r.json()
        added = ask("让管理员参与查询库存", spec)["actions"][0]
        self.assertEqual(added["type"], "changeset")
        self.assertEqual(added["ops"][0]["op"], "link")
        updated = added["spec"]
        self.assertEqual(ask("让管理员参与查询库存", updated)["actions"], [])
        deleted = ask("取消管理员与查询库存的关联", updated)["actions"][0]
        self.assertEqual(deleted["ops"][0]["op"], "unlink")
        for draft in (updated, spec):
            rendered = self.client.post("/api/render-usecase?format=svg", headers=header(self.a), json=draft)
            self.assertEqual(rendered.status_code, 200, rendered.text[:400])
        self.assertEqual(json.dumps(spec), before)

    def test_usecase_link_orphan_and_missing_targets_rejected(self):
        from assistant.tools.usecase_link import resolve_link
        spec = {"actors": [{"name": "管理员"}], "useCases": [{"name": "审核订单"}],
                "links": [{"actor": "管理员", "useCase": "审核订单"}], "dependencies": []}
        choices, error = resolve_link({"actor": "管理员", "useCase": "审核订单", "operation": "delete"}, spec)
        self.assertEqual(choices, [])
        self.assertIn("暂不能删除", error)
        self.assertEqual(resolve_link({"actor": "不存在", "useCase": "审核订单", "operation": "add"}, spec)[0], [])
        spec["useCases"].append({"name": "查询"})
        self.assertEqual(resolve_link({"actor": "管理员", "useCase": "查询", "operation": "delete"}, spec)[0], [])

    def test_usecase_link_permissions(self):
        payload = {"message": "让管理员参与审核订单", "surface": "workbench", "diagram_kind": "usecase"}
        guest = self.client.post("/api/assistant/turn", json=payload)
        self.assertEqual(guest.json()["trace"]["blocked"], "auth")
        wrong = self.client.post("/api/assistant/turn", headers=header(self.a), json={**payload, "diagram_kind": "er"})
        self.assertEqual(wrong.json()["trace"]["blocked"], "diagram_kind")
    def test_edit_sequence_cancel_failure_retry_and_restore_real_worker(self):
        original = {"title": "编辑异常回归", "entities": [{"name": "学生", "attrs": ["*编号", "姓名"]}], "relations": []}
        snapshot = json.dumps(original, ensure_ascii=False)
        def ask(message, spec):
            response = self.client.post("/api/assistant/turn", headers=header(self.a),
                                        json={"message": message, "surface": "workbench", "spec": spec})
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()
        # A proposal that is discarded/cancelled never changes the supplied draft.
        cancelled = ask("给学生添加取消测试字段", original)
        self.assertTrue(cancelled["actions"])
        self.assertEqual(json.dumps(original, ensure_ascii=False), snapshot)
        added = ask("给学生添加入学日期", original)["actions"][0]
        self.assertEqual(added["type"], "changeset")
        after_add = added["spec"]
        # Real renderer rejects an invalid style. Neither spec nor later requests are poisoned.
        failed = self.client.post("/api/render?format=svg", headers=header(self.a),
                                  json={**after_add, "renderStyle": {"font": "nonexistent", "fontSize": 10.5, "lineWidth": 0.5}})
        self.assertEqual(failed.status_code, 422, failed.text[:300])
        self.assertEqual(json.dumps(original, ensure_ascii=False), snapshot)
        retried = self.client.post("/api/render?format=svg", headers=header(self.a), json=after_add)
        self.assertEqual(retried.status_code, 200, retried.text[:300])
        renamed = ask("把学生改名为学员", after_add)["actions"][0]
        self.assertEqual(renamed["ops"][0]["op"], "rename_entity")
        after_rename = renamed["spec"]
        removed = ask("删除学员的入学日期属性", after_rename)["actions"][0]
        self.assertEqual(removed["ops"][0]["args"]["entity"], "学员")
        after_delete = removed["spec"]
        for spec in (after_delete, after_rename, original):
            rendered = self.client.post("/api/render?format=svg", headers=header(self.a), json=spec)
            self.assertEqual(rendered.status_code, 200, rendered.text[:300])
            self.assertTrue(rendered.json()["overview"]["url"])
        self.assertEqual(json.dumps(original, ensure_ascii=False), snapshot)

    def test_delete_attribute_proposal_is_read_only_and_ambiguous(self):
        spec = {"entities": [{"name": "学生", "attrs": ["*编号", "姓名"]},
                             {"name": "教师", "attrs": ["*编号", "姓名"]}], "relations": []}
        before = json.dumps(spec)
        response = self.client.post("/api/assistant/turn", headers=header(self.a),
                                    json={"message": "删除姓名属性", "surface": "workbench", "spec": spec})
        self.assertEqual(response.status_code, 200, response.text)
        action = response.json()["actions"][0]
        self.assertEqual(action["type"], "edit_choices")
        self.assertEqual(len(action["choices"]), 2)
        self.assertEqual({c["ops"][0]["args"]["entity"] for c in action["choices"]}, {"学生", "教师"})
        self.assertEqual(json.dumps(spec), before)

    def test_delete_primary_key_is_blocked_and_permissions_checked(self):
        spec = {"entities": [{"name": "学生", "attrs": ["*编号", "姓名"]}], "relations": []}
        payload = {"message": "删除学生的编号属性", "surface": "workbench", "spec": spec}
        response = self.client.post("/api/assistant/turn", headers=header(self.a), json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["actions"], [])
        self.assertIn("主键", response.json()["messages"][0]["text"])
        guest = self.client.post("/api/assistant/turn", json=payload)
        self.assertEqual(guest.json()["trace"]["blocked"], "auth")
        uc = self.client.post("/api/assistant/turn", headers=header(self.a), json={**payload, "diagram_kind": "usecase"})
        self.assertEqual(uc.json()["trace"]["blocked"], "diagram_kind")

    def test_delete_attribute_real_render_and_undo_snapshot(self):
        spec = {"entities": [{"name": "学生", "attrs": ["*编号", "姓名", "入学日期"]}], "relations": []}
        response = self.client.post("/api/assistant/turn", headers=header(self.a),
                                    json={"message": "删除学生的入学日期属性", "surface": "workbench", "spec": spec})
        self.assertEqual(response.status_code, 200, response.text)
        change = response.json()["actions"][0]
        self.assertEqual(change["type"], "changeset")
        self.assertEqual(change["ops"][0]["op"], "delete_attribute")
        confirmed = change["spec"]
        rendered = self.client.post("/api/render?format=svg", headers=header(self.a), json=confirmed)
        self.assertEqual(rendered.status_code, 200, rendered.text[:300])
        restored = self.client.post("/api/render?format=svg", headers=header(self.a), json=spec)
        self.assertEqual(restored.status_code, 200, restored.text[:300])
        self.assertEqual(spec["entities"][0]["attrs"], ["*编号", "姓名", "入学日期"])

    def test_delete_relation_attribute_and_invalid_target(self):
        from assistant.tools.delete_attribute import resolve_delete_attribute
        spec = {"entities": [], "relations": [{"name": "选修", "attrs": ["成绩"]}]}
        choices, _ = resolve_delete_attribute({"owner": "选修", "name": "成绩"}, spec)
        self.assertEqual(choices[0]["target"], "relation:0:attr:0")
        self.assertEqual(resolve_delete_attribute({"owner": "其他", "name": "成绩"}, spec)[0], [])
        self.assertEqual(resolve_delete_attribute({"owner": "选修", "name": "不存在"}, spec)[0], [])
        primary = {"entities": [{"name": "学生", "attrs": [{"name": "编号", "pk": True}]}], "relations": []}
        self.assertEqual(resolve_delete_attribute({"owner": "学生", "name": "编号"}, primary), ([], "primary"))

    def test_add_attribute_proposal_requires_confirmation_and_preserves_ambiguity(self):
        spec = {"entities": [{"name": "学生", "attrs": ["*编号"]}, {"name": "课程", "attrs": ["*课程号"]}],
                "relations": [{"name": "学生", "entities": ["学生", "课程"], "card": ["m", "n"], "attrs": []}]}
        response = self.client.post("/api/assistant/turn", headers=header(self.a),
                                    json={"message": "给学生添加入学日期", "surface": "workbench", "spec": spec})
        self.assertEqual(response.status_code, 200, response.text)
        action = response.json()["actions"][0]
        self.assertEqual(action["type"], "edit_choices")
        owners = {("entity" if "entity" in c["ops"][0]["args"] else "relation") for c in action["choices"]}
        self.assertEqual(owners, {"entity", "relation"})
        self.assertTrue(all(c["ops"][0]["args"]["name"] == "入学日期" for c in action["choices"]))
        self.assertEqual(spec["entities"][0]["attrs"], ["*编号"])

    def test_add_attribute_rejects_duplicates_limits_and_primary_conflicts(self):
        from assistant.tools.attribute import resolve_attribute
        spec = {"entities": [{"name": "学生", "attrs": ["*编号", "姓名"]}], "relations": []}
        for intent, reason in (({"owner": "学生", "name": "姓名"}, "duplicate"),
                               ({"owner": "学生", "name": "新编号", "pk": True}, "primary")):
            choices, error = resolve_attribute(intent, spec)
            self.assertEqual(choices, [])
            self.assertEqual(error, reason)
        spec["entities"][0]["attrs"] = ["*编号"] + [str(i) for i in range(11)]
        self.assertEqual(resolve_attribute({"owner": "学生", "name": "日期"}, spec)[1], "limit")
        spec["entities"][0]["attrs"] = [str(i) for i in range(11)]
        self.assertEqual(resolve_attribute({"owner": "学生", "name": "日期"}, spec)[1], "limit")

    def test_add_attribute_permissions_and_primary_flag(self):
        spec = {"entities": [{"name": "学生", "attrs": []}], "relations": []}
        payload = {"message": "给学生添加主键编号", "surface": "workbench", "spec": spec}
        response = self.client.post("/api/assistant/turn", headers=header(self.a), json=payload)
        change = response.json()["actions"][0]
        self.assertEqual([op["op"] for op in change["ops"]], ["add_attribute", "set_primary_key"])
        self.assertEqual(change["spec"]["entities"][0]["attrs"][0], "*编号")
        guest = self.client.post("/api/assistant/turn", json=payload)
        self.assertEqual(guest.json()["trace"]["blocked"], "auth")
        uc = self.client.post("/api/assistant/turn", headers=header(self.a), json={**payload, "diagram_kind": "usecase"})
        self.assertEqual(uc.json()["trace"]["blocked"], "diagram_kind")

    def test_attribute_proposal_renders_through_real_worker(self):
        spec = {"entities": [{"name": "学生", "attrs": ["*编号", "姓名"]}], "relations": []}
        proposal = self.client.post("/api/assistant/turn", headers=header(self.a),
                                    json={"message": "给学生添加入学日期", "surface": "workbench", "spec": spec})
        change = proposal.json()["actions"][0]
        self.assertEqual(change["type"], "changeset")
        confirmed = change["spec"]
        rendered = self.client.post("/api/render?format=svg", headers=header(self.a), json=confirmed)
        self.assertEqual(rendered.status_code, 200, rendered.text[:400])
        self.assertTrue(rendered.json()["overview"]["url"])
        self.assertEqual(rendered.json()["entities"][0]["entity"], "学生")
        self.assertEqual(spec["entities"][0]["attrs"], ["*编号", "姓名"])

    def test_rename_suggestions_are_read_only_and_ambiguous_targets_remain_choices(self):
        spec = {"entities": [{"name": "学生", "attrs": ["*编号", "姓名"]},
                             {"name": "教师", "attrs": ["*编号", "姓名"]}], "relations": []}
        original = json.loads(json.dumps(spec))
        response = self.client.post("/api/assistant/turn", headers=header(self.a),
                                    json={"message": "把姓名改名为称呼", "surface": "workbench", "spec": spec})
        self.assertEqual(response.status_code, 200, response.text)
        action = response.json()["actions"][0]
        self.assertEqual(action["type"], "edit_choices")
        self.assertEqual(len(action["choices"]), 2)
        self.assertEqual({c["ops"][0]["args"]["entity"] for c in action["choices"]}, {"学生", "教师"})
        self.assertEqual(spec, original)

    def test_usecase_rename_and_duplicate_protection(self):
        from assistant.tools.rename import catalog, resolve
        spec = {"actors": [{"name": "读者"}], "useCases": [{"name": "借书"}, {"name": "还书"}],
                "links": [{"actor": "读者", "useCase": "借书"}, {"actor": "读者", "useCase": "还书"}]}
        response = self.client.post("/api/assistant/turn", headers=header(self.a),
                                    json={"message": "把借书改名为借阅", "surface": "workbench", "diagram_kind": "usecase", "spec": spec})
        self.assertEqual(response.status_code, 200, response.text)
        change = response.json()["actions"][0]
        self.assertEqual(change["type"], "changeset")
        self.assertEqual(change["ops"][0]["op"], "rename")
        self.assertEqual(change["spec"]["useCases"][0]["name"], "借阅")
        self.assertEqual(resolve({"oldName": "借书", "newName": "读者"}, catalog(spec, "usecase")), [])
        guest = self.client.post("/api/assistant/turn", json={"message": "把借书改名为借阅", "surface": "workbench", "diagram_kind": "usecase", "spec": spec})
        self.assertEqual(guest.json()["trace"]["blocked"], "auth")

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.patches = [patch.object(auth, "DB_PATH", root / "auth.sqlite3"),
                        patch.object(token_usage, "DB_PATH", root / "usage.sqlite3"),
                        patch.object(request_limits, "DB_PATH", root / "limits.sqlite3"),
                        patch.object(session_store, "DB_PATH", root / "sessions.sqlite3"),
                        patch.object(request_limits, "BUSY_WAIT_SECONDS", 0)]
        for change in self.patches:
            change.start()
        auth._init_table()
        self.a = auth.open_session("alice")
        self.b = auth.open_session("bob")
        self.client = TestClient(api.app)

    def tearDown(self):
        self.client.close()
        for change in reversed(self.patches):
            change.stop()
        self.temp.cleanup()

    def test_browser_channels_do_not_read_or_write_server_credentials(self):
        original = providers.CONFIG_PATH.read_bytes() if providers.CONFIG_PATH.exists() else None
        a = self.client.get("/api/providers/export?include_keys=true", headers=header(self.a, store("alpha")))
        b = self.client.get("/api/providers/export?secrets=true", headers=header(self.b, store("beta")))
        self.assertEqual(a.json()["providers"][0]["api_key"], "alpha")
        self.assertEqual(b.json()["providers"][0]["api_key"], "beta")
        self.assertEqual(a.json()["format"], "semantic-sand-providers")
        renamed = self.client.get("/api/providers/export?secrets=true&include_keys=false",
                                  headers=header(self.a, store("gamma")))
        self.assertEqual(renamed.json()["providers"][0]["api_key"], "gamma")
        self.assertEqual(self.client.get("/api/providers", headers=header(self.a)).json()["providers"], [])
        saved = self.client.post("/api/providers", headers=header(self.a, store("alpha")),
                                 json={"name": "second", "base_url": "https://api.deepseek.com/v1",
                                       "api_key": "new", "model": "deepseek-chat"})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(len(saved.json()["browser_store"]["providers"]), 2)
        self.assertEqual(original, providers.CONFIG_PATH.read_bytes() if original is not None else None)
        self.assertEqual(self.client.get("/api/providers").status_code, 401)
        self.assertEqual(self.client.get("/api/usage").status_code, 401)
        self.assertEqual(self.client.put("/api/providers/active", headers=header(self.b),
                                        json={"id": "own"}).status_code, 404)

    def test_concurrent_contexts_never_change_process_credentials(self):
        before = {name: os.environ.get(name) for name in providers.LLM_ENV_KEYS}
        def resolve(i):
            config = store("key" + str(i))
            config["providers"][0]["base_url"] = "https://1.1.1.1/v1"
            marker = current_scope.set(RequestScope("u" + str(i), config))
            try:
                providers.apply_active_to_environ()
                return llm_settings()[2]
            finally:
                current_scope.reset(marker)
        with ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(list(pool.map(resolve, range(20))), ["key" + str(i) for i in range(20)])
        self.assertEqual(before, {name: os.environ.get(name) for name in providers.LLM_ENV_KEYS})
        marker = current_scope.set(RequestScope("empty"))
        try:
            with self.assertRaises(LLMConfigurationError):
                llm_settings()
        finally:
            current_scope.reset(marker)

    def test_usage_is_owned_by_authenticated_user(self):
        marker = current_scope.set(RequestScope("alice", store("alpha")))
        try:
            token_usage.record_usage({"model": "deepseek-chat", "base_url": "https://api.deepseek.com/v1",
                                      "prompt_tokens": 13, "completion_tokens": 7})
        finally:
            current_scope.reset(marker)
        a = self.client.get("/api/usage", headers=header(self.a))
        b = self.client.get("/api/usage", headers=header(self.b))
        self.assertEqual(a.status_code, 200)
        self.assertEqual(a.json()["total"]["calls"], 1)
        self.assertEqual(b.json()["total"]["calls"], 0)

    def test_internal_endpoints_and_redirects_are_blocked(self):
        for url in ("http://api.deepseek.com/v1", "https://127.0.0.1/v1", "https://[::1]/",
                    "https://169.254.169.254/", "https://10.0.0.1/", "https://user:pass@example.com"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                validate_endpoint(url)
        import urllib.error
        with self.assertRaises(urllib.error.HTTPError) as caught:
            NoRedirect().redirect_request(type("Req", (), {"full_url": "https://example.com"})(),
                                          None, 302, "", {}, "https://127.0.0.1/")
        caught.exception.close()
        response = self.client.post("/api/providers/list-models", headers=header(self.a),
                                    json={"base_url": "https://127.0.0.1/v1", "api_key": "test"})
        self.assertEqual(response.status_code, 502)

    def test_admission_releases_failures_and_enforces_shared_capacity(self):
        held = [admit("alice", "render") for _ in range(4)]
        for slot in held:
            slot.__enter__()
        try:
            with patch.object(request_limits, "RENDER_CAPACITY", 8):
                with self.assertRaises(BusyError):
                    with admit("alice", "render"):
                        pass
            with patch.object(request_limits, "RENDER_CAPACITY", 4):
                with self.assertRaises(BusyError):
                    with admit("bob", "render"):
                        pass
        finally:
            for slot in reversed(held):
                slot.__exit__(None, None, None)
        with self.assertRaises(RuntimeError):
            with admit("alice", "render"):
                raise RuntimeError("failed task")
        with admit("alice", "render"):
            pass

    def test_admission_waits_until_a_slot_frees(self):
        started = threading.Event()

        def hold():
            with admit("alice", "render"):
                started.set()
                time.sleep(0.35)

        with patch.object(request_limits, "BUSY_WAIT_SECONDS", 2), patch.object(request_limits, "RENDER_CAPACITY", 1):
            holder = threading.Thread(target=hold)
            holder.start()
            self.assertTrue(started.wait(1))
            with admit("bob", "render"):
                pass
            holder.join(2)
            self.assertFalse(holder.is_alive())

    def test_admission_times_out_when_the_slot_stays_busy(self):
        with patch.object(request_limits, "BUSY_WAIT_SECONDS", 0.3), patch.object(request_limits, "RENDER_CAPACITY", 1):
            with admit("alice", "render"):
                began = time.monotonic()
                with self.assertRaises(BusyError):
                    with admit("bob", "render"):
                        pass
                self.assertGreaterEqual(time.monotonic() - began, 0.25)

    def test_request_size_and_malformed_credentials_fail_closed(self):
        response = self.client.post("/api/providers", headers=header(self.a),
                                    content=b"x" * (256 * 1024 + 1))
        self.assertEqual(response.status_code, 413)
        headers = header(self.a)
        headers["X-Semantic-Sand-Providers"] = "invalid-base64"
        self.assertEqual(self.client.get("/api/providers", headers=headers).status_code, 422)

    def test_assistant_skills_upload_allows_large_zip_body(self):
        # Ordinary routes stay at 256KB; skills install accepts larger JSON+base64 bodies.
        tiny = self.client.post(
            "/api/assistant/skills",
            headers=header(self.a),
            content=b'{"markdown":"' + (b'x' * (256 * 1024)) + b'"}',
        )
        self.assertNotEqual(tiny.status_code, 413, tiny.text)
        huge = self.client.post(
            "/api/assistant/skills",
            headers=header(self.a),
            content=b'{"zip_base64":"' + (b'A' * (18 * 1024 * 1024 + 1)) + b'"}',
        )
        self.assertEqual(huge.status_code, 413, huge.text)

    def test_validation_does_not_echo_secrets_and_errors_cannot_be_cached(self):
        secret = "sensitive-do-not-echo"
        response = self.client.post("/api/providers", headers=header(self.a),
                                    json={"name": "test", "api_key": {"secret": secret}})
        self.assertEqual(response.status_code, 422)
        self.assertNotIn(secret, response.text)
        self.assertTrue(all("input" not in item for item in response.json()["detail"]))
        for response in (
            response,
            self.client.get("/api/providers", headers={"X-Semantic-Sand-Providers": "bad"}),
            self.client.post("/api/providers", content=b"x" * (256 * 1024 + 1)),
        ):
            self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertEqual(response.headers["x-content-type-options"], "nosniff")

    def test_local_review_and_faq_work_while_account_model_is_busy(self):
        with model_busy("account:alice"):
            response = self.client.post("/api/assistant/turn", headers=header(self.a, store("unused")),
                                        json={"message": "怎么开始？", "surface": "workbench", "locale": "zh"})
            self.assertEqual(response.status_code, 200, response.text)
            response = self.client.post("/api/assistant/review", headers=header(self.a),
                                        json={"spec": {"entities": [{"name": "学生", "attrs": ["*编号"]}], "relations": []}})
            self.assertEqual(response.status_code, 200, response.text)

    def test_actual_model_admission_blocks_before_outbound_and_cleans_up(self):
        from er_generator import llm_chat
        marker = current_scope.set(RequestScope("alice", store("unused")))
        try:
            with model_busy("account:alice"):
                with self.assertRaises(BusyError):
                    llm_chat([], "openai", "unused", "unused", "https://127.0.0.1")
        finally:
            current_scope.reset(marker)
        with admit("account:alice", "model"):
            pass

    def test_render_semaphore_busy_returns_429(self):
        slots = []
        try:
            while api.render_slot.acquire(blocking=False):
                slots.append(True)
            response = self.client.post("/api/render", headers=header(self.a), json={})
            self.assertEqual(response.status_code, 429)
            self.assertEqual(response.headers["retry-after"], "5")
        finally:
            for _ in slots:
                api.render_slot.release()

    def test_busy_soft_router_falls_back_without_model_request(self):
        config = store("unused")
        config["providers"][0]["base_url"] = "https://1.1.1.1/v1"
        with model_busy("account:alice"):
            response = self.client.post("/api/assistant/turn", headers=header(self.a, config),
                                        json={"message": "你好呀", "surface": "workbench"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["messages"])

    def test_invalid_assistant_token_is_not_treated_as_guest(self):
        response = self.client.post("/api/assistant/turn", headers=header("expired-token"),
                                    json={"message": "怎么开始"})
        self.assertEqual(response.status_code, 401)
        guest = self.client.post("/api/assistant/turn", json={"message": "怎么开始"})
        self.assertEqual(guest.status_code, 200)

    def test_guest_external_lookup_is_blocked_at_both_entry_points(self):
        from assistant.registry import run_tool
        from assistant.tools.web_lookup import lookup
        from assistant.types import TurnContext
        ctx = TurnContext(message="什么是数据库范式", authenticated=False)
        for call in (lambda: run_tool("web.lookup", ctx), lambda: lookup(ctx)):
            result = call()
            self.assertEqual(result.trace["blocked"], "auth")
            self.assertIn("登录", result.messages[0].text)

    def test_extend_cycles_rejected_but_chains_allowed(self):
        from usecase_generator import validate_usecase_workflow
        from er_generator import SpecError
        model = {"actors": [{"name": "用户"}], "use_cases": [{"name": x} for x in ("基础", "扩展甲", "扩展乙")],
                 "links": [{"actor": 0, "use_case": 0}],
                 "dependencies": [{"kind": "extend", "from": 1, "to": 0}, {"kind": "extend", "from": 2, "to": 1}]}
        validate_usecase_workflow(model)
        model["dependencies"].append({"kind": "extend", "from": 0, "to": 2})
        with self.assertRaisesRegex(SpecError, "循环扩展"):
            validate_usecase_workflow(model)
        from usecase_generator import render_usecase_spec
        with self.assertRaisesRegex(SpecError, "循环扩展"):
            render_usecase_spec(model)

    def test_login_hashes_missing_and_existing_users_and_compares_digests(self):
        salt = "a" * 32
        password = "correct-password"
        with closing(sqlite3.connect(auth.DB_PATH)) as db, db:
            db.execute("INSERT INTO users(username,password_hash,salt,created_at,email) VALUES(?,?,?,?,?)",
                       ("realuser", auth._hash_password(password, salt), salt, "2026-01-01", "real@example.com"))
        # Spies wrap the real hash and comparison; no authentication result is substituted.
        with patch.object(auth, "_hash_password", wraps=auth._hash_password) as hashed, \
             patch.object(auth.secrets, "compare_digest", wraps=auth.secrets.compare_digest) as compared:
            auth.verify_login("realuser", password)
            for username in ("realuser", "missinguser"):
                with self.assertRaises(auth.BadCredentialsError):
                    auth.verify_login(username, "wrong-password")
            self.assertEqual(hashed.call_count, 3)
            self.assertEqual(compared.call_count, 3)

    def test_email_code_cooldown_does_not_reveal_existing_email(self):
        created = auth._now().isoformat(timespec="seconds")
        with closing(sqlite3.connect(auth.DB_PATH)) as db, db:
            db.execute("INSERT INTO users(username,password_hash,salt,created_at,email) VALUES(?,?,?,?,?)",
                       ("existing", "unused", "a" * 32, created, "existing@example.com"))
            for email in ("existing@example.com", "new@example.com"):
                db.execute("INSERT INTO email_codes(email,code_hash,created_at,expires_at,attempts) VALUES(?,?,?,?,0)",
                           (email, "unused", created, created))
        responses = [self.client.post("/api/auth/email-code", json={"email": email})
                     for email in ("existing@example.com", "new@example.com")]
        self.assertEqual(responses[0].status_code, 429)
        self.assertEqual(responses[0].json(), responses[1].json())

    def test_capacity_question_does_not_trigger_cardinality_edit(self):
        from assistant.policy import is_edit_intent
        for message in ("实体最多多少", "最多支持多少个实体", "联系上限是多少", "How many entities are supported?"):
            with self.subTest(message=message):
                self.assertFalse(is_edit_intent(message))
                response = self.client.post("/api/assistant/turn", headers=header(self.a), json={"message": message})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertNotIn("draft.propose_cardinality", response.json()["trace"]["tools"])
        for message in ("每个学生最多选一门课", "限制每个学生只能选一门课", "帮我改基数"):
            self.assertTrue(is_edit_intent(message), message)

    def test_busy_continue_preserves_completed_messages_and_actions(self):
        config = store("unused")
        config["providers"][0]["base_url"] = "https://1.1.1.1/v1"
        with model_busy("account:alice"):
            response = self.client.post("/api/assistant/turn", headers=header(self.a, config),
                                        json={"message": "检查模型", "surface": "workbench"})
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertTrue(any("检查模型" in item["text"] for item in data["messages"]))
        self.assertIn({"type": "open_review"}, data["actions"])
        self.assertEqual(data["trace"]["tools"], ["draft.open_review"])

    def test_explicit_model_tool_still_returns_429_when_busy(self):
        config = store("unused")
        config["providers"][0]["base_url"] = "https://1.1.1.1/v1"
        spec = {"entities": [{"name": "学生", "attrs": ["*编号"]},
                             {"name": "课程", "attrs": ["*编号"]}],
                "relations": [{"name": "选修", "a": "学生", "b": "课程", "card": ["m", "n"]}]}
        with model_busy("account:alice"):
            response = self.client.post("/api/assistant/turn", headers=header(self.a, config),
                                        json={"message": "改成每个学生只能选一门课程", "surface": "workbench", "spec": spec})
        self.assertEqual(response.status_code, 429, response.text)
        self.assertEqual(response.headers["retry-after"], "5")

    def test_web_lookup_model_brief_busy_soft_fails(self):
        config = store("unused")
        config["providers"][0]["base_url"] = "https://1.1.1.1/v1"
        with patch("assistant.tools.web_lookup._wikipedia_summary", return_value=None):
            with model_busy("account:alice"):
                response = self.client.post(
                    "/api/assistant/turn",
                    headers=header(self.a, config),
                    json={"message": "什么是 UML", "surface": "workbench", "locale": "zh"},
                )
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertTrue(data["messages"])
        self.assertIn("web.lookup", data["trace"]["tools"])
        self.assertFalse(data["trace"].get("hit"))

    def test_auth_limit_cannot_be_reset_by_switching_accounts(self):
        for i in range(10):
            response = self.client.post("/api/auth/login", headers=header(self.a if i % 2 else self.b), json={})
            self.assertEqual(response.status_code, 422)
        response = self.client.post("/api/auth/login", json={})
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.headers["retry-after"], "5")
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_separate_process_observes_busy_slot(self):
        code = '''
import sys
from pathlib import Path
import request_limits
request_limits.DB_PATH = Path(sys.argv[1])
request_limits.RENDER_CAPACITY = 1
try:
    with request_limits.admit("other-process", "render"):
        raise SystemExit(2)
except request_limits.BusyError:
    print("busy")
'''
        with patch.object(request_limits, "RENDER_CAPACITY", 1):
            with admit("parent", "render"):
                env = os.environ.copy()
                env["SEMANTIC_SAND_BUSY_WAIT"] = "0"
                result = subprocess.run([sys.executable, "-c", code, str(request_limits.DB_PATH)],
                                         capture_output=True, text=True, timeout=20, env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "busy")

    def test_sqlite_contention_does_not_block_unrelated_async_requests(self):
        import httpx
        # Real SQLite writer lock; no simulated API or substituted limiter.
        with admit("initialize", "render"):
            pass
        async def check():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api.app), base_url="http://test") as client:
                with closing(sqlite3.connect(request_limits.DB_PATH)) as locked:
                    locked.execute("BEGIN IMMEDIATE")
                    pending = asyncio.create_task(client.post("/api/auth/login", json={}))
                    try:
                        await asyncio.sleep(0.1)
                        start = asyncio.get_running_loop().time()
                        response = await client.get("/api/providers")
                        self.assertEqual(response.status_code, 401)
                        self.assertLess(asyncio.get_running_loop().time() - start, 1)
                        self.assertFalse(pending.done())
                    finally:
                        locked.rollback()
                        result = await pending
                    self.assertEqual(result.status_code, 422)
        asyncio.run(check())


class FontAvailabilityTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(api.app)

    def tearDown(self):
        self.client.close()

    def test_fonts_endpoint_lists_only_resolvable_ids(self):
        response = self.client.get("/api/fonts")
        self.assertEqual(response.status_code, 200)
        fonts = response.json()["fonts"]
        self.assertIsInstance(fonts, list)
        self.assertTrue(fonts, "at least one CJK font must resolve on the test host")
        ids = {item["id"] for item in fonts}
        self.assertTrue(ids <= set(api.RENDER_FONT_FILES))
        for item in fonts:
            self.assertTrue(api.resolve_render_font(item["id"]).is_file())

    def test_project_fonts_dir_takes_priority(self):
        target = api.PROJECT_FONTS_DIR / "simkai.ttf"
        api.PROJECT_FONTS_DIR.mkdir(parents=True, exist_ok=True)
        self.addCleanup(lambda: target.unlink(missing_ok=True))
        target.write_bytes(b"fake-font")
        self.assertEqual(api.resolve_render_font("simkai"), target)

    def test_missing_optional_font_message_lists_available(self):
        import er_generator as er

        with patch.object(api, "resolve_render_font", return_value=None), \
             patch.object(api, "list_render_fonts", return_value=[{"id": "simsun", "label": "宋体", "file": "simsun.ttc"}]):
            with self.assertRaisesRegex(er.SpecError, r"未安装所选字体.*宋体"):
                api.read_render_style({"renderStyle": {"font": "simkai", "fontSize": 10.5, "lineWidth": 0.5}})


if __name__ == "__main__":
    unittest.main()
