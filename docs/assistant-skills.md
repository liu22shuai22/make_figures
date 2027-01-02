# 助手 Skills

支持三类包：

- **审查（review）**：绑定图种，只读建议，不改草稿。
- **图种 Agent**：绑定图种，可自动改草稿，可选沙箱脚本。
- **通用 Agent**：不绑图种；欢迎页/工作台均可对话指导；工作台有草稿时可改图；可选沙箱脚本。

兼容 **Claude Code 最小 SKILL.md**（仅 `name` + `description` + 正文）与自家扩展字段。完整第三方生态（MCP、任意网络、宿主机路径）不保证。

## 页面使用

1. 登录并接通模型渠道。
2. 助手 →「技能」：安装内置审查包（E-R / 用例 / 时序 / 流程图），或导入 `.md` / `.zip`。流程图审查检查开始、结束、判断分支和悬空连线，只读不改草稿。
3. 点「使用」或输入 `/skill <id>` / 触发词。
4. 通用 Agent 在欢迎页也可运行；改图仅在工作台有草稿时生效，并可一步撤销。
5. 脚本在沙箱中执行：有 Docker 时用 Docker，否则用本机沙箱。默认禁网。可选科研镜像见下文。

## 最小可安装示例（Claude 风格）

```markdown
---
name: study-coach
description: Help the user plan a short study session and quiz them gently.
---

You are a concise study coach. Ask one clarifying question if needed, then give a 3-step plan.
```

导入后：`mode=agent`，`diagram_kind=null`，触发词默认为 `name`。

## 自家扩展字段

| 字段 | 说明 |
|------|------|
| `id` / `version` / `triggers` | 可选；`id` 可从 `name` 生成 |
| `diagram_kind` | `er` / `usecase` / `sequence` / `flow`；缺省或 `any` = 通用 |
| `mode` | `review` 或 `agent`；无图种时默认 `agent` |
| `tools` | 可选白名单；空列表时由运行时按上下文放开 |
| `permissions.exec` | 沙箱脚本 |
| `permissions.network` | 显式开启后才可用 `lit.fetch`，沙箱可选用 bridge 网络 |
| `entrypoints` | 脚本入口；`scripts/` 与 `references/**/scripts/*.{py,js,sh}` 自动登记（忽略 `.ps1`） |

zip 允许：`SKILL.md`、`scripts/`、`assets/`、`references/`、`agents/`（`agents/` 仅存盘，不执行）。

限额：zip ≤ 12MB、整包 ≤ 900 文件、每个 Skill ≤ 320 文件、单文件 ≤ 1MB；SKILL.md ≤ 64KB；指导正文 ≤ 48000 字；`description` ≤ 1024（过长截断，余量并入正文）。

可直接导入 GitHub 学术仓整包 zip（如 `codex-claude-academic-skills-main.zip`）：服务端会识别多个 `*/SKILL.md` 并一次安装全部。

## 学术仓深度兼容（三阶段）

目标仓库示例：[zLanqing/codex-claude-academic-skills](https://github.com/zLanqing/codex-claude-academic-skills)。

1. **能装 + 写作**：原 zip（含 `agents/`）可导入；`skill.list_references` / `skill.read_reference` 按需读包内参考；写作走 `paper.*` → 顶栏文稿工作台。
2. **平台内 Office**：沙箱把 `/work/out/` 下 docx/pptx/图片收成账号 **artifacts**（`GET /api/assistant/artifacts`）；不跑 Windows COM / `.ps1`。可用预装 `python-docx` / `python-pptx` 的沙箱镜像生成简报 PPT，不保证答辩模板像素级克隆。
3. **科研 + 受控联网**：构建 `docker/assistant-sandbox` 镜像并设置 `ASSISTANT_SANDBOX_IMAGE`（numpy/scipy/pandas/matplotlib/seaborn + docx/pptx）。`lit.fetch` 仅 HTTPS 白名单（CrossRef / OpenAlex / arXiv / PubMed / Semantic Scholar）。**不提供**本机 MATLAB。

### 非目标

- Windows PowerPoint COM / 原仓 `.ps1` 溢出检查
- 本机 MATLAB 二进制
- MCP、任意网址抓取、宿主机直接跑 skill 脚本

## Agent 运行时工具（包内）

| 工具 | 说明 |
|------|------|
| `paper.*` | 文稿读写 |
| `skill.list_references` / `skill.read_reference` | 列/读 `references/`、`agents/` |
| `sandbox.exec` | 沙箱执行；产物写 `out/` |
| `lit.fetch` | 需 `permissions.network` |
| `finish` | 结束 |

## 匹配规则

1. `/skill <id>` 精确优先  
2. 触发词：图种包需图种一致；通用包任意表面  
3. 同时命中：图种专用优先于通用；仍歧义则不自动选  

## 论文文稿与生成物

顶栏「文稿」进入独立文稿工作台（`/workbench/papers`）：左侧文稿库、右侧编辑/分栏预览，可下载 `.md` 或 **Word（.docx）**。

Skill 沙箱产物经 `artifacts_ready` 动作返回下载链接；也可 `GET /api/assistant/artifacts` 列表。

## 验证

`tests/test_skills.py` / `tests/test_papers.py` / `tests/test_academic_skills_compat.py` 覆盖 Claude 最小包、`agents/` zip、references 读取、嵌套 py entrypoints、artifacts API、`lit.fetch` 白名单与超限拒绝。
