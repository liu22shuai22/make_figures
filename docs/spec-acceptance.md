# 阶段 3：生成后规格验收

`spec_acceptance.accept_spec(text, spec, kind)` 只读检查 E-R 和用例图，不调用模型、不修改输入，不依赖排版结果。

- `accepted`：本地结构校验通过，有限的原文明示对象列表检查未发现漏项。不是全部自然语言需求覆盖证明，也不是唯一正确业务设计。
- `needs_confirm`：保留规格，提示核对显式漏项、近似名称或重复联系。
- `rejected_structure`：规范化、端点、重名或用例工作流检查未通过。

每条 finding 带 `disposition`、`category`、`object`、`message`、`evidence`、`evidence_source`。结构依据来自草稿；漏项依据逐字引用 description 的连续片段。状态依据全部检查结果计算，没有截断后误报通过。

L1 复用现有规范化、`structural_findings` 和 `validate_usecase_workflow`；完全重复的 E-R 联系可画但需核对。L2 复用 `declared_omissions`，支持“实体包括…”、“参与者/角色包括…”、“用例包括…”等明确的多对象列表。条件、否定、举例不作确定遗漏；近似名字为待确认。目前不承诺识别任意散文中的每个需求或所有属性/联系遗漏。

`POST /api/generate`、`POST /api/generate-usecase` 的成功响应保留原 `spec`，新增 `acceptance`。已有模型请求、修正规则、失败状态码保持原行为；连接中断不被包装成结构错误。生成后的本地检查不会额外耗用 token。

`POST /api/assistant/review` 向后兼容原 `{spec}`，可增加 `text`（最多4000字符）和 `semantic`（默认false）。响应保留 `structural`、`status: local`，增加 `acceptance`、`semantic_status: skipped|complete|unavailable`。显式开启且有原文才尝试语义审查：使用请求用户的当前渠道，记入现有用量/准入；引用必须逐字来自原文，任何无效引用使本次语义建议作废。语义建议统一为 confirm，不能删除、替换或降级本地结论。无渠道、模型错误或繁忙时保留本地结果。

阶段 3 交付时尚未接前端；工作台验收卡与冲突提示已在阶段 4 落地，见 [layout-stage4.md](archive/layout-stage4.md)。

## 复现

```powershell
python -X utf8 -m unittest tests.test_spec_acceptance -v
python -X utf8 -m unittest discover -s tests -v
```

单测包含显式漏项、原文引用、条件/否定、近似名称、坏端点、重复对象/联系、用例孤立与循环、默认本地审查、语义引用与只增不覆盖。HTTP 测试走真实 FastAPI 审查路由和临时账号库，验证未配渠道时的实际降级；没有模拟生成接口或伪造模型成功。

故意漏项：原文“实体包括学生、课程、教师。”，规格只有学生、课程及选修联系，验收返回 `needs_confirm`，finding 为 `issue`，对象“教师”，evidence 为“实体包括学生、课程、教师”。

完整可查看的响应样例位于 `benchmarks/spec_acceptance_example.json`，由本地验收函数实际输出生成，未调用或模拟外部模型。

本次验证：完整回归84项通过（115秒）；随后补充的真实 HTTP 审查用例包含在12项定向测试中，12项全部通过。未验证真实外部模型语义审查成功，不将无渠道降级测试记为模型成功。
