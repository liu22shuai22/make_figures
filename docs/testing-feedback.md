# Semantic Sand 测试与问题反馈入口

欢迎测试 E-R 图、UML 用例图、时序图、流程图、语义沙助手与导出功能。每条 Issue 尽量聚焦一个问题，提交前搜索是否已有相同反馈。助手操作与验收见 [语义沙使用说明](assistant-user-guide.md)；流程图能力边界见 [流程图工作台](flowchart-workbench.md)。

## 反馈分类

- **[QA] 测试报告**：测试范围、步骤和各项通过/失败情况。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=01-qa.yml)
- **[Bug] 功能缺陷**：最短复现步骤、预期结果与实际结果。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=02-bug.yml)
- **[Regression] 功能回归**：最后正常版本、首次异常版本与复现步骤。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=03-regression.yml)
- **[UX] 用户体验**：操作目标、遇到的阻碍与期望体验。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=04-ux.yml)
- **[Feature] 功能建议**：业务场景、建议方案与验收条件。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=05-feature.yml)
- **[Performance] 性能问题**：数据规模、并发数、测量耗时、资源占用与预期。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=06-performance.yml)
- **[Compatibility] 兼容性问题**：异常设备/浏览器/软件版本、复现步骤与正常对比环境。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=07-compatibility.yml)
- **[Docs] 文档问题**：文档链接/章节、错误或缺漏、建议修订。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=08-docs.yml)
- **[Discussion] 技术讨论**：讨论背景、具体问题、备选方案与取舍。[提交](https://github.com/liu22shuai22/make_figures/issues/new?template=09-discussion.yml)

## 推荐测试范围

- 注册、登录、退出、跨标签页状态同步。
- 用户自带 API 渠道的导入、切换、删除、「获取密钥」跳转，以及账号之间的密钥与用量隔离。
- E-R / 用例 / 时序图的生成、编辑、校验、失败恢复及连续生成；刷新后本地草稿恢复与「清除本地草稿」。
- 流程图：生成、样例载入、节点/连线编辑、JSON 导入导出、本地 SVG 预览、SVG/PNG/PDF 导出；刷新后流程图草稿是否按账号恢复（与其它图种隔离）。
- E-R / 用例 / 时序：排版交叉/穿透、标签遮挡、拖拽微调、恢复自动排版、比例和字体线宽。
- 流程图排版：折线交叉/穿节点、判断分支与回边是否可读；同列主链本可直落却出现小横折请按缺陷报。判断扇出、回边外廊、无共线面的汇合肘线属当前画法时，请注明「观感」而非规格错误（详见 [流程图工作台](flowchart-workbench.md)）。
- 流程图拖拽微调：进入微调后拖动节点，松手后坐标保留且连线重路由；「恢复自动排版」后回到自动分层；刷新后手动坐标是否随草稿恢复；生成 / 样例 / 导入后手动坐标是否清空。
- E-R / 用例 / 时序：PNG / SVG / PDF 下载；JSON 导出再导入后的内容与布局恢复。流程图支持 SVG / PNG / PDF 与 JSON。
- 助手问答、模型审查、改名 / 属性增删 / 基数 / 用例关联与节点、流程图多步编辑的确认与一步撤销、草稿过期保护、繁忙回退及已完成回复保留。切换界面语言（简体 / 繁体 / 日文 / 英文）后，助手固定回复与 FAQ 是否跟语言一致。
- Skills：安装 / 停用 / 卸载内置审查包（E-R / 用例 / 时序 / 流程图）或导入 Claude 最小 SKILL.md / 学术 zip（含 agents/references）；通用 Agent 欢迎页可用；工作台可自动落库与撤销；文稿工作台新建/编辑/分栏预览/下载 md·Word；sandbox out/ → artifacts 下载；`lit.fetch` 白名单；无 Docker 时脚本失败可读；账号隔离。
- 手机与桌面、不同浏览器、多人使用时的限流和错误提示。

## 有效反馈需要什么

1. 系统、浏览器、项目提交号或测试日期。
2. 最短复现步骤、预期结果与实际结果。
3. 脱敏截图/日志；图形问题尽量附最小规格 JSON。
4. 模型问题写服务商和模型名；回归问题写最后正常版本。
5. 性能问题记录数据规模、耗时和测试次数，区分模型等待与本地排版。

**请勿提交 API Key、登录 token、验证码、含密钥的渠道导出文件或真实个人信息。**

## 排版问题怎么报

先区分“规格内容不对”和“图形摆放不对”。对象、关联或基数错误属于规格问题；线穿框、线交叉、标签重叠、留白过大属于排版问题。流程图请同样区分「节点/连线语义不对」与「折线怎么走不好看」。

排版反馈请附导出的最小 JSON、图种、画布比例、字体/字号/线宽、导出格式和截图。说明是否拖拽过、点“恢复自动排版”后是否仍出现；流程图请同样注明是否处于拖拽微调坐标。记录重新排版耗时及重复次数，避免把模型等待时间算进排版耗时。E-R / 用例 / 时序页面若显示冲突计数，请一并记录重叠、穿框、交叉、标签四项；“—”代表未知，不代表零。

失败后保留的旧预览是上一次成功结果，请说明问题发生在本次请求还是旧图，并附顶部错误文字。没有图也可提交当前规格，不必反复调用模型。

## 生成规格验收代表什么

“本地检查通过”只表示结构检查与原文明示对象列表未发现问题，不保证自由文本需求全部覆盖，也不代表业务设计唯一正确。

- “有待核对”：查看具体对象和展开的依据；原文明示对象缺失可以报告问题，近似名称或未说明的业务规则应由用户确认。
- “结构未通过”：先处理不存在的引用、非法依赖等结构问题，不能用模型意见覆盖本地错误。
- “重新审查”：沿用当前图种的助手审查 Skill；草稿或原文改变后旧报告过期，旧定位不可继续使用。定位只跳转，不会修改草稿；不存在或无法唯一匹配的对象不提供错误定位。

规格问题请附脱敏原描述、导出 JSON、具体意见及其引用片段。指出是“原文明确要求但遗漏”，还是“原文未说明却被误判为错误”。原文证据应为连续原句，不接受改写成另一句话后当成引用。

本地自检（不请求外部模型）：

```bash
python scripts/check_all.py
# 更接近 CI（含前端 build 与 API smoke）：
# python scripts/check_all.py --full

python -X utf8 -m unittest tests.test_spec_acceptance -q
node frontend/scripts/check-generation-feedback.cjs
node frontend/scripts/check-assistant-review.cjs
```

这些检查不等同于真实模型或浏览器验收；真实网页观察记录见 [阶段四验收](archive/layout-stage4.md) 与 [工作台第二阶段验收](archive/workbench-phase2.md)。排版分档与冲突门禁口径见 [阶段二说明](archive/layout-stage2.md)；E-R 基准见 [排版基准说明](er-layout-benchmark.md)；Motif 与拖拽边界见 [Motif 排版说明](er-motifs.md)；自动排版候选见 [E-R 自动排版后续](er-auto-layout.md)。

字体选项以服务端 `GET /api/fonts` 为准；接口失败时前端只保留安全默认（宋体），不会再广告未确认的楷体等选项。线上缺字体时仍须按 [字体说明](../fonts/README.md) 部署补齐。

生成中可点「停止生成」取消浏览器等待；这不保证服务端或上游模型立即中止。反馈取消类问题时请写清：图种、是否已出结果、停止后草稿/旧预览是否保留。

[打开全部反馈模板](https://github.com/liu22shuai22/make_figures/issues/new/choose)
