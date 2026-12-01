"""Deterministic acceptance checks; no simulated generation service."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from assistant.skill_review import ReviewFinding
from model_review import parse_er_semantic_review, review_model
from er_generator import SpecError
from spec_acceptance import accept_spec, add_semantic_findings


ER = {"entities": [{"name": "学生"}, {"name": "课程"}],
      "relations": [{"name": "选修", "entities": ["学生", "课程"], "card": ["m", "n"], "attrs": []}]}
UC = {"actors": [{"name": "读者"}], "useCases": [{"name": "借书"}, {"name": "验证身份"}],
      "links": [{"actor": "读者", "useCase": "借书"}],
      "dependencies": [{"kind": "include", "from": "借书", "to": "验证身份"}]}


class AcceptanceTests(unittest.TestCase):
    def test_accepted_and_read_only(self):
        original = copy.deepcopy(ER)
        result = accept_spec("实体包括学生、课程。", ER)
        self.assertEqual(result["status"], "accepted")
        self.assertEqual(ER, original)
        json.dumps(result)

    def test_missing_entity_exact_quote(self):
        text = "选课系统。实体包括学生、课程、教师。"
        result = accept_spec(text, ER)
        self.assertEqual(result["status"], "needs_confirm")
        finding, = result["findings"]
        self.assertEqual((finding["object"], finding["disposition"]), ("教师", "issue"))
        self.assertIn(finding["evidence"], text)

    def test_uncertain_and_negated_lists_are_not_issues(self):
        for text in ("如果扩展，实体包括学生、课程、教师。", "实体不包括学生、教师。",
                     "例如实体包括学生、课程、教师。"):
            self.assertEqual(accept_spec(text, ER)["findings"], [])

    def test_alias_requires_confirmation(self):
        result = accept_spec("实体包括学生信息、课程。", ER)
        self.assertEqual(result["findings"][0]["disposition"], "confirm")

    def test_bad_endpoint_and_top_level(self):
        bad = copy.deepcopy(ER)
        bad["relations"][0]["entities"][1] = "教师"
        for spec in (bad, [], {}):
            result = accept_spec("", spec)
            self.assertEqual(result["status"], "rejected_structure")
            self.assertTrue(result["findings"][0]["evidence"])

    def test_usecase_lists_and_workflow(self):
        self.assertEqual(accept_spec("", UC, "usecase")["status"], "accepted")
        for text, missing in (("参与者包括读者、管理员。", "管理员"),
                              ("用例包括借书、验证身份、查询馆藏。", "查询馆藏")):
            finding, = accept_spec(text, UC, "usecase")["findings"]
            self.assertEqual(finding["object"], missing)
            self.assertIn(finding["evidence"], text)
        bad = copy.deepcopy(UC)
        bad["actors"].append({"name": "管理员"})
        self.assertEqual(accept_spec("", bad, "usecase")["status"], "rejected_structure")

    def test_cycles_and_duplicate_names(self):
        bad = copy.deepcopy(UC)
        bad["dependencies"].append({"kind": "include", "from": "验证身份", "to": "借书"})
        self.assertEqual(accept_spec("", bad, "usecase")["status"], "rejected_structure")
        bad = copy.deepcopy(UC)
        bad["actors"].append({"name": "读者"})
        self.assertEqual(accept_spec("", bad, "usecase")["status"], "rejected_structure")

    def test_default_review_needs_no_channel(self):
        result = review_model(ER, "实体包括学生、课程、教师。")
        self.assertEqual(result["semantic_status"], "skipped")
        self.assertEqual(result["acceptance"]["status"], "needs_confirm")

    def test_semantics_cannot_override_local_or_assert_issues(self):
        local = accept_spec("", {})
        suggestion = ReviewFinding(disposition="issue", object="续借", message="需要验证身份", evidence="续借")
        merged = add_semantic_findings(local, [suggestion])
        self.assertEqual(merged["status"], "rejected_structure")
        self.assertEqual(merged["findings"][0], local["findings"][0])
        self.assertEqual(merged["findings"][-1]["disposition"], "confirm")

    def test_semantics_requires_exact_description_quote(self):
        finding = {"disposition": "issue", "object": "续借", "message": "请确认规则",
                   "evidence": "允许续借", "evidence_source": "description"}
        reply = json.dumps({"findings": [finding]}, ensure_ascii=False)
        self.assertEqual(len(parse_er_semantic_review(reply, "读者允许续借。")), 1)
        with self.assertRaises(SpecError):
            parse_er_semantic_review(reply, "读者可以借书。")
        finding["evidence_source"] = "draft"
        with self.assertRaises(SpecError):
            parse_er_semantic_review(json.dumps({"findings": [finding]}), "允许续借")

    def test_duplicate_relation_does_not_disappear(self):
        duplicate = copy.deepcopy(ER)
        duplicate["relations"].append(copy.deepcopy(duplicate["relations"][0]))
        result = review_model(duplicate)
        self.assertEqual(len(result["structural"]), 1)
        self.assertEqual(result["acceptance"]["status"], "needs_confirm")

    def test_rephrased_quote_is_not_verbatim_evidence(self):
        text = "读者可以借书，也可以续借。"
        for quote in ("读者可以续借", "读者允许续借", "借书续借"):
            with self.subTest(quote=quote), self.assertRaises(SpecError):
                parse_er_semantic_review(json.dumps({"findings": [{
                    "disposition": "confirm", "object": "续借", "message": "请确认身份规则",
                    "evidence": quote, "evidence_source": "description"}]}), text)

    def test_semantic_merge_preserves_local_omission_and_inputs(self):
        local = accept_spec("实体包括学生、课程、教师。", ER)
        original = copy.deepcopy(local)
        suggestion = ReviewFinding(disposition="issue", object="选修", message="确认限制",
                                   evidence="学生", evidence_source="description")
        merged = add_semantic_findings(local, [suggestion])
        self.assertEqual(local, original)
        self.assertEqual(suggestion.disposition, "issue")
        self.assertEqual(merged["findings"][:-1], original["findings"])
        self.assertEqual(merged["findings"][0]["disposition"], "issue")
        self.assertEqual(merged["findings"][-1]["disposition"], "confirm")
        self.assertEqual(merged["status"], "needs_confirm")

    def test_empty_semantic_result_cannot_clear_any_local_status(self):
        for spec, text in ((ER, ""), (ER, "实体包括学生、课程、教师。"), ({}, "")):
            local = accept_spec(text, spec)
            self.assertEqual(add_semantic_findings(local, []), local)

    def test_unclear_business_rule_is_not_a_local_omission(self):
        # No typed declaration of a missing object: do not invent verification requirements.
        result = accept_spec("读者借书并可以续借，续借是否验证身份尚未说明。", UC, "usecase")
        self.assertEqual(result["findings"], [])
        self.assertEqual(result["status"], "accepted")

    def test_usecase_alias_is_confirmation_not_hard_issue(self):
        result = accept_spec("用例包括借书、验证身份信息。", UC, "usecase")
        self.assertEqual(result["status"], "needs_confirm")
        self.assertTrue(result["findings"])
        self.assertTrue(all(f["disposition"] == "confirm" for f in result["findings"]))


class AcceptanceHttpTests(unittest.TestCase):
    def test_real_local_review_route_and_missing_channel_fallback(self):
        import api
        import auth
        import request_limits
        from fastapi.testclient import TestClient
        with tempfile.TemporaryDirectory() as directory:
            with (patch.object(auth, "DB_PATH", Path(directory) / "auth.db"),
                  patch.object(request_limits, "DB_PATH", Path(directory) / "limits.db")):
                auth._init_table()
                headers = {"Authorization": "Bearer " + auth.open_session("acceptance-test")}
                with TestClient(api.app) as client:
                    for semantic in (False, True):
                        response = client.post("/api/assistant/review", headers=headers, json={
                            "spec": ER, "text": "实体包括学生、课程、教师。", "semantic": semantic})
                        self.assertEqual(response.status_code, 200, response.text)
                        result = response.json()
                        self.assertEqual(result["acceptance"]["status"], "needs_confirm")
                        self.assertEqual(result["semantic_status"], "unavailable" if semantic else "skipped")
                    self.assertEqual(client.post("/api/assistant/review", json={"spec": ER}).status_code, 401)


if __name__ == "__main__":
    unittest.main()
