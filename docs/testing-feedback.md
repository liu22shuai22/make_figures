# Semantic Sand 测试与问题反馈入口

欢迎测试 E-R 图、UML 用例图、语义沙助手与导出功能。每条 Issue 尽量聚焦一个问题，提交前搜索是否已有相同反馈。助手操作与验收见 [语义沙使用说明](assistant-user-guide.md)。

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
- E-R / 用例图的生成、编辑、校验、失败恢复及连续生成；刷新后本地草稿恢复与「清除本地草稿」。
- 排版交叉/穿透、标签遮挡、拖拽微调、恢复自动排版、比例和字体线宽。
- PNG / SVG / PDF 下载；JSON 导出再导入后的内容与布局恢复。
- 助手问答、模型审查、改名 / 属性增删 / 基数 / 用例关联与节点的确认与一步撤销、草稿过期保护、繁忙回退及已完成回复保留。
- Skills：安装 / 停用 / 卸载内置或自定义审查包；点「使用」或对话触发；审查问题卡定位、过期后再审；账号间安装隔离。
- 手机与桌面、不同浏览器、多人使用时的限流和错误提示。

## 有效反馈需要什么

1. 系统、浏览器、项目提交号或测试日期。
2. 最短复现步骤、预期结果与实际结果。
3. 脱敏截图/日志；图形问题尽量附最小规格 JSON。
4. 模型问题写服务商和模型名；回归问题写最后正常版本。
5. 性能问题记录数据规模、耗时和测试次数，区分模型等待与本地排版。

**请勿提交 API Key、登录 token、验证码、含密钥的渠道导出文件或真实个人信息。**

[打开全部反馈模板](https://github.com/liu22shuai22/make_figures/issues/new/choose)
