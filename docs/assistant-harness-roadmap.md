# 语义沙 Harness 化路线设计

目标：把语义沙从「规则优先、固定工具的产品助手」演进为类似 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（下称 DSH）的智能体运行底座，但保持本项目是**多用户网站**、核心对象是**图草稿**这两个前提。路线选择为：在现有 Python 后端内自行演进，不引入 DSH 的 Node 运行时。

本文是设计稿；已落地部分见第 13 节。现有能力见 [执行面](assistant-execution-plane.md) 与 [助手 Skills](assistant-skills.md)。

## 1. 对齐什么，不对齐什么

| DSH 能力 | 本项目取舍 |
| --- | --- |
| 原生函数调用的开放多步循环、计划模式 | **对齐**。是第一阶段的核心。 |
| 只追加的会话事件日志（恢复 / 分叉 / 重放） | **对齐**。按账号隔离，需要隐私与保留策略。 |
| 一切皆插件（工具、模型适配、循环都可替换） | **部分对齐**。工具与 Skill 插件化、钩子化；循环本身保持一个实现。 |
| 子智能体、后台任务、定时任务 | **对齐子智能体与后台任务**；定时任务放最后。 |
| MCP 客户端 / 服务端 | **对齐**。服务端优先（把画图能力开放出去）。 |
| 系统原生沙箱（Landlock / Seatbelt / Windows 受限令牌） | **对齐**，作为 Docker 之外的沙箱后端。 |
| 多模型路由、思考开关 | **对齐**。按角色选模型，按渠道能力开思考。 |
| 给用户宿主机的文件系统、bash、操控电脑 | **不做**。多用户网站上不安全，也与画图无关。 |
| 委派给 Claude Code / Codex | **不做**。 |

## 2. 现状基线（2026-12）

- **入口**：`POST /api/assistant/turn` → `plane.run_turn` → `harness.execute_turn`。
- **路由**：`router.py` 规则优先，模型只在 `catalog.py` 的工具里选一个；`loop.py` 普通回合最多 3 步、26 秒、3 次模型调用，续跑判定靠规则加一次 JSON 模型调用。
- **模型调用**：`er_generator.llm_chat` 只返回文本，没有 `tools` / `tool_calls` 支持；Skill Agent（`skill_agent.py`）让模型「只回复一个 JSON 对象」模拟工具调用，最多 8 步、约 120 秒。
- **编辑**：每种编辑是一个独立工具（`tools/rename.py` 等），一次只提一个建议；前端确认 → 排版成功 → 提交；一步撤销（基数不在撤销内）。流程图没有任何编辑工具；E-R 不能增删实体或联系；用例图不能改 include / extend / 泛化；时序图只能改名。
- **记忆**：前端每轮带最近 8 条消息，每条截断 400 字；刷新即丢。
- **记录**：`session_store.py` / `session_log.py`；`GET /api/assistant/traces` 经 `recent_turns` 返回每账号最近 30 轮的步骤摘要，**不单独持久化提问全文、整份草稿与模型回复**（旧 `trace_store.py` 已删除）。
- **任务**：没有后台任务队列，所有助手工作都在一次 HTTP 请求内完成（前端等待上限约 130 秒）。
- **沙箱**：仅 Docker；本机没有 Docker 时脚本类 Skill 不可用。
- **并发与额度**：`request_limits.model_admitted` 做跨进程模型准入与速率限制；`runtime.TurnBudget` 做整轮截止时间与取消。

这次演进会推翻执行面文档里的一条既定取舍：「循环以规则优先，避免无约束的开放 ReAct」。新的取舍是**开放循环加硬约束**：循环可以自主多步，但工具权限、预算、草稿写入确认这三条约束不放松。

## 3. 目标架构

```mermaid
flowchart TB
  UI[前端：对话 / 变更卡 / 会话列表 / 任务面板] -->|SSE| API[/api/assistant/*]
  API --> Sess[会话服务<br/>事件日志]
  API --> Jobs[后台任务<br/>队列与工作线程]
  Jobs --> Loop
  API --> Loop[智能体循环<br/>原生函数调用]
  Loop --> Model[模型适配层<br/>tools / thinking / 路由]
  Loop --> Hooks[钩子<br/>策略 / 审计 / 预算]
  Hooks --> Reg[插件注册表]
  Reg --> Ops[草稿操作插件<br/>er / usecase / sequence / flow]
  Reg --> Info[信息插件<br/>FAQ / 百科 / 文献]
  Reg --> Skills[Skill 插件]
  Reg --> MCPc[MCP 客户端]
  Reg --> Box[沙箱后端<br/>Docker / Windows / Linux]
  Loop --> Sub[子智能体]
  Sess -.事件.- Loop
  MCPs[MCP 服务端] --> Reg
```

原则：

1. **循环只有一个**。普通对话、Skill Agent、子智能体、后台任务都跑同一个循环，差别只在工具集、系统提示和预算。
2. **会话日志是唯一事实来源**。模型每次请求看到的内容都必须能由日志重建；执行记录、恢复、重放都读日志。
3. **草稿写入永远经过变更集**。循环只在工作副本上操作，最后产出一个变更集；是否需要用户确认由调用方决定，不由模型决定。
4. **权限在注册表层统一检查**。每次工具调用都过 `check_access` 与钩子，模型无法绕过。

## 4. 第一阶段：原生函数调用循环与完整草稿操作

这是收益最大、其余阶段都依赖的一步。

### 4.1 模型适配层

新增 `assistant/model.py`，在 `llm_chat` 之外提供：

```python
def chat_with_tools(messages, tools, *, tool_choice="auto", on_delta=None) -> ModelTurn
# ModelTurn: text, reasoning, tool_calls=[ToolCall(id, name, args)], usage, finish_reason
```

- **OpenAI 兼容渠道**（含 DeepSeek、硅基流动、Moonshot、智谱等）：发送 `tools` 与 `tool_choice`，解析 `message.tool_calls`；流式时按 `index` 拼接 `delta.tool_calls[*].function.arguments`。
- **Anthropic**：发送 `tools`，解析 `tool_use` 内容块，工具结果以 `tool_result` 回填。
- **不支持工具的渠道**：退回现有 JSON 协议。首次调用失败（HTTP 400 且错误提到 tools）后在渠道上缓存 `supports_tools=False`。
- 复用 `_http_json` 的传输、超时、断连抢救、`model_admitted` 准入、`record_usage` 计费和 `TurnBudget` 截止时间，不另起一套网络代码。
- 思考内容（`reasoning_content`）照旧通过 `streaming.emit('reasoning', ...)` 折叠展示。DeepSeek 思考模式下多轮工具调用需要回传上一轮的 `reasoning_content`，适配层按渠道能力表处理。

### 4.2 工具定义扩展

`ToolDefinition` 增加模型可见的信息：

```python
@dataclass(frozen=True)
class ToolDefinition:
    band: str
    description: str                 # 给模型看的说明
    parameters: dict                 # JSON Schema
    effect: str                      # read | propose | external | apply
    login: bool = False
    kinds: frozenset | None = None
    workbench: bool = False
    ...
```

- `effect` 决定日志与确认策略：`read` 只读；`propose` 修改工作副本；`external` 访问外网或沙箱；`apply` 直接写入（只给 Skill Agent 等明确授权的场景）。
- 模型看到的工具表按当前上下文动态裁剪：页面、登录、图种、Skill 权限都不满足的工具不出现在 `tools` 里，执行时再由 `check_access` 兜底。

### 4.3 草稿操作（ops）

新建 `assistant/ops/`，每种图一个模块，全部是**纯函数**：输入草稿 spec 和参数，输出新 spec 或结构化错误，不调模型、不做 I/O。现有 `tools/rename.py` 等工具里的校验逻辑迁到这里复用，前端 `check-assistant-*.cjs` 对应的规则保持一致。

| 图种 | 读 | 写 |
| --- | --- | --- |
| E-R | `er.inspect`（实体、联系、属性、端点、基数） | `add_entity` `delete_entity` `rename` `add_attribute` `delete_attribute` `set_primary_key` `add_relation` `delete_relation` `set_cardinality` |
| 用例 | `usecase.inspect` | `add_actor` `add_usecase` `delete_node` `rename` `link` `unlink` `add_dependency`（include / extend / generalize） `delete_dependency` |
| 时序 | `sequence.inspect` | `add_participant` `delete_participant` `rename` `add_message` `delete_message` `move_message` `set_message_kind` |
| 流程图 | `flow.inspect`（节点 start / process / decision / end、连线、标签） | `add_node` `delete_node` `rename_node` `set_node_kind` `add_edge` `delete_edge` `set_edge_label` |

每个写操作：

- 保留已有对象 ID，新对象用新 ID；删除操作同时清理悬空引用，或返回错误要求先处理引用。
- 执行后立刻做该图种的结构校验（E-R 复用 `spec_acceptance`，流程图复用 `flow_generator` 的规格校验），不合法就把错误作为工具结果返回给模型，让它自行修正。
- 数量和名称长度上限沿用现有规则（例如用例图 12 个参与者、24 个用例、48 条关联）。

### 4.4 工作副本与变更集

一轮循环开始时复制当前草稿为工作副本，所有 `propose` 工具都作用在副本上。循环结束时：

1. 计算原草稿到副本的**变更集**：有序操作列表，以及每一步的人类可读描述。
2. 普通对话：返回 `edits: [{type: "changeset", baseRef, ops, summary}]`，前端显示**一张**确认卡，列出全部改动，每条可单独勾选；确认后只应用勾选的操作，按现有流程一次排版、一次提交。每个操作带 `id` 和 `dependsOn`（例如给新实体加属性依赖于新增该实体），取消勾选某条时自动取消依赖它的操作。部分勾选后由服务端（或前端用同一套 ops 规则）在原草稿上重放所选操作并重新校验，校验失败则提示并不提交。
3. Skill Agent：沿用 `apply_spec` 自动落库。
4. 撤销保存整份原草稿快照，因此基数修改也能撤销；`baseRef` 不匹配（草稿或图种已变）时拒绝，与现有保护一致。

旧的单步编辑工具（`draft.propose_rename` 等）在过渡期保留，规则口令仍可直达；它们内部改为调用 ops，最后由变更集统一输出。

### 4.5 循环

新增 `assistant/agent_loop.py`，替代 `loop.py` 的续跑判定和 `skill_agent.py` 的私有循环：

```text
构建上下文（系统提示 + 会话摘要 + 最近消息 + 草稿摘要 + 可用工具）
重复：
  check_budget()
  turn = chat_with_tools(...)
  若没有 tool_calls → 结束，返回文本
  对每个 tool_call：钩子 before_tool → check_access → 执行 → 钩子 after_tool → 结果回填
  记录事件；同一工具同参数连续失败 2 次 → 结束
产出：文本 + 变更集 + 产物
```

- **预算分档**（已定）：普通对话 60 秒 / 12 步 / 12 次模型调用；Skill 与长任务交给后台任务（第四阶段），不再挤在请求里。
- **规则快速通道保留**：`policy.preflight` 的硬拒绝、FAQ 命中、明确口令仍走规则，不花模型调用；只有规则不能直接完成时才进入循环。
- **计划模式**：工具 `plan.update(items)` 维护待办，前端在对话里折叠显示；模型在多步编辑前先写计划，用户可以在确认卡阶段看到计划与实际改动的对应关系。
- **工具结果裁剪**：每条结果写入上下文前截断到设定长度，大结果只给摘要加引用 ID，需要时用 `read` 类工具再取。

### 4.6 前端

- 变更集确认卡：按对象分组列出新增 / 修改 / 删除，每条默认勾选、可逐条取消（联动取消依赖项），另有「全部确认」与「取消」。
- 流程图工作台接入助手的 `workbench` 变体，传流程图草稿；`main.tsx` 里流程图页面目前按欢迎页处理，需要改为工作台。
- 执行记录显示每次工具调用的名称、参数摘要、状态和耗时。

### 4.7 验收

- 「给选课系统加一个教师实体，教师和课程是一对多的授课联系，教师有工号主键和姓名」：一张确认卡里包含新增实体、属性、联系和基数，确认后图和 JSON 正确，撤销恢复原图。
- 流程图「在审批后加一个判断：金额超过一万走总经理审批」：新增判断节点、两个分支和标签，排版成功。
- 时序图「在登录成功后加一条返回令牌的消息」：位置正确。
- 不支持工具调用的渠道走 JSON 协议，结果一致。
- 游客与未登录、图种不匹配、预算耗尽、用户点停止都按现有规则拦截或保留已完成部分。
- 后端：ops 每个操作的正反例单测；循环用脚本化假模型（按顺序回放 tool_calls）做确定性测试。前端：变更集应用与撤销的 `check-assistant-changeset.cjs`。

## 5. 第二阶段：会话事件日志

### 5.1 数据模型

新库 `assistant-sessions.sqlite3`：

```text
sessions(id, owner, title, created, updated, parent_id, fork_seq, kind, surface)
events(session_id, seq, ts, type, payload_json)   -- 只追加，(session_id, seq) 唯一
```

事件类型：`user_message`、`context_snapshot`（草稿摘要与引用，不存整份草稿）、`model_request`（模型、工具表版本、token 数，不存密钥）、`reasoning`、`model_output`、`tool_call`、`tool_result`、`plan`、`changeset_proposed`、`changeset_confirmed` / `rejected`、`applied`、`undo`、`stopped`、`summary`。

### 5.2 隐私与保留

旧版独立 trace 库已不再使用；会话持久化阶段将改变「是否保存对话内容」的约定，因此：

- 仅登录账号持久化；游客只在页面内存中。
- 账号设置里提供「保存助手会话」开关（已定：默认开）、单会话删除、全部清空。
- 默认保留 30 天或每账号 200 个会话，超出按时间淘汰。
- 草稿正文不进日志，只存版本引用与变更集；需要重放时由变更集重建。

### 5.3 上下文构建

模型上下文从日志构建，替代前端传的 8 条历史：最近若干轮原文、更早内容的滚动摘要（`summary` 事件，由便宜模型生成）、当前草稿摘要。上下文超过渠道窗口的设定比例时触发摘要压缩。

### 5.4 接口与界面

- `GET /api/assistant/sessions`、`GET /api/assistant/sessions/{id}/events`、`POST /api/assistant/sessions/{id}/fork?seq=`、`DELETE ...`。
- `/turn` 增加 `session_id`；不传则新建会话。
- 前端：会话列表、刷新后恢复对话、从任意一轮「从这里重来」（分叉）。
- 执行记录改为读事件日志；步骤摘要走 `session_store` / `session_log`，不再使用已删除的 `trace_store`。

### 5.5 验收

刷新页面后对话与确认卡状态恢复；分叉后原会话不变；切换账号互不可见；删除后不可再取回；日志足以离线重放出同样的模型请求序列（模型输出用日志里的记录）。

## 6. 第三阶段：插件化

### 6.1 插件形式

内置插件是 Python 包，位于 `assistant/plugins/<name>/`，带一个清单：

```python
PLUGIN = Plugin(
    name="ops-flow",
    tools=[...],              # ToolDefinition + handler
    hooks={"before_tool": ..., "after_tool": ...},
    ui_cards=["changeset"],   # 前端已有的卡片类型
)
```

- 启动时扫描并注册；`catalog.py` 与 `registry.py` 改为由插件汇总生成，保留「实现与登记必须一致」的断言。
- 现有能力全部迁成插件：`ops-er`、`ops-usecase`、`ops-sequence`、`ops-flow`、`faq`、`web-lookup`、`lit`、`paper`、`skills`、`sandbox`。
- 钩子点：`before_model`、`after_model`、`before_tool`、`after_tool`、`on_changeset`。策略检查、额度、审计都改为钩子实现。

### 6.2 第三方扩展的边界

多用户网站不加载用户上传的 Python 代码。第三方扩展只走两条路：

1. **Skill**（现有格式）：声明式说明加沙箱内脚本。
2. **MCP 服务器**（第五阶段）：由管理员登记，账号自行启用。

DSH 的 Creator 模式（在对话里生成插件）对应为：在对话里生成 **Skill** 草稿，用户审阅后安装。

## 7. 第四阶段：后台任务与子智能体

### 7.1 后台任务

- `jobs(id, owner, session_id, status, created, updated, progress_json, result_ref)`，工作线程池在后端进程内运行，数量受 `request_limits` 的并发配额约束。
- 循环以任务方式运行时，进度事件写入会话日志；前端通过 `GET /api/assistant/jobs/{id}/stream`（SSE，可断线重连，从 `seq` 续读）订阅。
- 停止：设置任务的取消事件，沿用协作式取消。
- 用于：长审查、批量出图、论文写作 Skill、多图一致性检查。预算按任务类型配置（例如 10 分钟 / 60 步）。
- 进程重启时把运行中的任务标为「已中断」，可一键续跑（从日志恢复上下文）。

### 7.2 子智能体

- 工具 `agent.spawn(task, tools, budget)`：在独立子会话里跑同一个循环，工具集只能是父工具集的子集，结果以摘要返回父循环。
- 父循环可同时发起多个子任务（例如「检查 E-R、用例、时序三张图的一致性」各派一个），并发数受账号配额限制。
- 子智能体不能直接写草稿：它的变更集交回父循环合并，冲突时由父循环决定。

### 7.3 定时任务（已落地）

账号可设定每天或每周对**已同步云端草稿**跑审查 Skill；到点由调度器创建后台任务。创建时会保存当时的 API 渠道配置。

## 8. 第五阶段：MCP 与沙箱后端

### 8.1 MCP 服务端（优先）

把插件注册表里 `read` / `propose` 类工具按 MCP 协议暴露，访问使用账号的 API 令牌。外部工具（DSH、Claude Code、Cursor 等）可以读取和修改用户的云端草稿；写入同样产出变更集，需要在网页端确认，或由令牌显式授权自动应用。

### 8.2 MCP 客户端

- 管理员登记可用的 MCP 服务器（stdio 或 HTTP），账号按需启用。
- MCP 工具在注册表里以 `mcp.<server>.<tool>` 出现，`effect=external`，照样过权限钩子；工具结果标记为**不可信内容**，避免提示注入诱导写草稿。

### 8.3 沙箱后端

抽象出 `SandboxBackend` 接口（`run(script, files, network, limits) -> result, artifacts`）：

- `docker`：现有实现。
- `windows`：受限令牌加 Job Object（限制 CPU、内存、进程数）、临时目录 ACL、默认禁网（Windows 防火墙规则或仅回环）。
- `linux`：bubblewrap 或 Landlock 加 seccomp。

按平台自动选择，管理员可强制指定；没有任何可用后端时，与今天一样禁止执行脚本。

## 9. 第六阶段：多模型路由与思考控制

- **按角色配置模型**：路由 / 摘要用便宜快速的模型，主循环用账号主模型，审查可指定更强的模型；账号在 API 平台为每个角色选择渠道，未配置时都用主渠道。
- **渠道能力表**：`supports_tools`、`supports_thinking`、思考参数名（`enable_thinking`、`thinking_budget`、`reasoning_effort` 等）、上下文窗口。
- **用户思考开关**：对话框里提供「深度思考」开关和预算档位；只在渠道支持时显示，开启后整轮预算相应放宽。

## 10. 横切要求

- **安全**：网页、文献、MCP 返回的内容一律作为不可信数据放入上下文；草稿写入必须有变更集；`apply` 类工具只在用户显式授权的场景可用；所有外部访问继续走白名单或管理员登记。
- **额度**：每次模型调用照旧经过 `model_admitted` 与 `record_usage`；后台任务和子智能体计入同一账号额度；在任务面板显示本任务的 token 消耗。
- **评测**：建立场景评测集（每种图 20 条典型请求，含期望的变更集），用脚本化假模型做确定性回归，用真实渠道做周期性质量评测；会话日志可导出为评测用例。
- **多语言**：工具描述与系统提示保留中文主版本，回复语言按 `locale`；规则口令继续以中文为主，灵活表述交给循环。

## 11. 里程碑

| 阶段 | 主要交付 | 依赖 | 粗估 |
| --- | --- | --- | --- |
| 1 | 模型适配层、ops 四种图、变更集、统一循环、流程图接入 | — | 4–6 周 |
| 2 | 会话事件日志、恢复 / 分叉、上下文压缩 | 1 | 2–3 周 |
| 3 | 插件清单与钩子、现有能力迁移 | 1 | 2 周 |
| 4 | 后台任务、子智能体 | 2、3 | 3–4 周 |
| 5 | MCP 服务端与客户端、Windows / Linux 沙箱后端 | 3 | 3–4 周 |
| 6 | 按角色路由、思考开关 | 1 | 1–2 周 |

第一阶段内部建议顺序：模型适配层与假模型测试 → 流程图 ops（规格最简单，用来打通变更集全链路）→ E-R ops → 用例与时序 ops → 统一循环替换 `loop.py` → 迁移 Skill Agent。

## 12. 决策记录

已定（2026-12-21）：

1. 普通对话预算上调到 60 秒 / 12 步 / 12 次模型调用。
2. 会话日志对登录账号默认保存，可在设置中关闭。
3. 变更集确认卡支持逐条勾选，依赖项联动。

待定：

1. MCP 服务端写入是否允许令牌授权后自动应用。
2. 是否需要支持只有本地模型（如 Ollama）而不支持工具调用的部署——这决定 JSON 协议回退要维护多久。

## 13. 进度

### 第一阶段 · 流程图切片（已落地，真实渠道已验收）

- `assistant/model.py`：`chat_with_tools`，OpenAI 兼容 `tools` / `tool_calls`、Anthropic `tool_use`；渠道返回 HTTP 400/422 时按渠道记住并改走 JSON 协议。DeepSeek 官方接口回传 `reasoning_content`。
- `assistant/ops/`：流程图纯函数操作（`add_node` `delete_node` `rename_node` `set_node_type` `add_edge` `delete_edge` `set_edge_label` `set_title`），变更集编号与 `dependsOn`，`replay` 后整图校验（复用 `flow_generator.parse_flow`）。
- `assistant/agent_loop.py`：工作副本上的多步循环，最多 12 步；整图校验不过时把错误回给模型修正（最多 2 次），仍不过则不出变更集。停止、超预算或模型失败时保留已通过校验的改动。
- 接入：`draft.agent_edit`（登录、工作台、仅 `flow`）；流程图工作台上除用量 / 渠道 / FAQ 命中外都交给它，带修改用词（加、删、连、改成、回到等）的消息即使含 FAQ 关键词也交给它；该路径整轮预算 60 秒 / 12 次模型调用。
- `POST /api/assistant/changeset`：按勾选的操作在当前草稿上重放并校验，失败返回 422。
- 前端：流程图页绑定助手（`workbench` 变体），确认卡逐条勾选并联动依赖，全选直接用服务端结果，部分勾选走重放接口；一步撤销；节点集合变化时清手动坐标。
- 测试：`tests/test_agent_edit.py`（脚本化假模型）、`frontend/src/assistantChangeset.test.ts`。

### 第一阶段 · E-R（已落地）

- `assistant/ops/er.py`：实体、属性、主键、联系、基数、标题的纯函数操作；校验复用 `normalize_spec` 与 `validate_web_spec`。
- E-R 工作台上，单步改名 / 加属性 / 删属性 / 改基数仍走原来的确认卡；多步，或改动实体、联系本身的请求，交给 `draft.agent_edit`，确认卡与撤销和流程图相同。

### 第一阶段 · 用例图（已落地）

- `assistant/ops/usecase.py`：参与者、用例、关联、包含 / 扩展 / 泛化、系统边界与标题；校验复用 `normalize_usecase_spec` 与 `validate_usecase_workflow`。
- 单步新增节点、改关联、改名仍走原来的确认卡；多步，或涉及依赖的请求，交给 `draft.agent_edit`。

### 第一阶段 · 时序图（已落地）

- `assistant/ops/sequence.py`：参与者增删改名和类型、消息增删改和调序、标题；消息按从 1 开始的序号定位，并用当前内容核对。校验复用 `normalize_sequence_spec` 与 `validate_sequence_workflow`。
- 单步改名仍走原来的确认卡；加消息、删消息、调顺序，以及多步修改，交给 `draft.agent_edit`。确认卡按参与者名称保留原来的位置。

### 第一阶段 · 普通对话预算（已落地）

- 普通回合改为 60 秒、最多 12 步、12 次模型调用。审查 Skill 仍约 90 秒、最多 3 次；Agent Skill 仍约 120 秒。

### 第一阶段 · 统一循环（已落地）

- `assistant/tool_loop.py`：普通对话、草稿编辑、Skill Agent 共用的工具调用循环。
- 规则能直接回答的回合仍走快速通道。规则处理不了、且账号有渠道时，普通对话进入 `assistant/chat_loop.py`。
- 草稿编辑仍产出确认卡。Skill Agent 仍自动落库，结束工具和步数上限保持原样。

E-R 与用例图真实渠道验收已通过。时序图已用真实渠道试过加消息。

### 第二阶段 · 会话事件日志（已落地）

- `assistant/session_store.py`：登录账号的会话与只追加事件；默认保存，可关闭；30 天或每账号 200 个会话后淘汰。
- `/turn` 可带 `session_id`；模型上下文从日志重建。执行记录改读事件日志。
- 前端：刷新后恢复对话和未确认变更卡；会话列表、删除、从某一轮分叉。

### 第三阶段 · 插件化（已落地）

- `assistant/plugins/`：内置插件清单；启动时只扫描该目录，不加载用户上传的 Python。
- `catalog.py` 与 `registry.py` 由插件汇总生成，仍断言实现与登记一致。
- 现有能力迁成插件：`ops-er`、`ops-usecase`、`ops-sequence`、`ops-flow`、`faq`、`web-lookup`、`lit`、`paper`、`skills`、`sandbox`，以及共用的改名 / 多步编辑和核心门禁。
- 钩子：`before_tool` 做权限，`before_model` 做预算，`after_model` 写模型审计，`on_changeset` 校验变更集。

### 第四阶段 · 后台任务与子智能体（已落地）

- `assistant/job_store.py` 与 `assistant/jobs.py`：审查 / Agent Skill 走后台任务；SSE 进度、停止、重启后续跑。
- `assistant/spawn.py`：`agent.spawn` 在子会话跑同一循环，工具是父集子集，不直接写草稿。

### 第五阶段 · MCP 服务端（已落地）

- 工作台草稿同步到云端；账号可生成外部工具令牌。
- `POST /mcp` 暴露 `draft.inspect` 与当前图种的改图工具。
- 外部修改只产出变更集，须在网页确认后才写入；令牌不能自动落库。

### 第五阶段 · MCP 客户端（已落地）

- 管理员登记 HTTP 或本地命令形式的外部 MCP 服务器；账号按需启用。
- 启用后的工具以 `mcp.<server>.<tool>` 进入助手循环，结果标为不可信，不能直接改图。

### 第五阶段 · 沙箱后端（已落地）

- 有 Docker 时仍用 Docker；没有 Docker 时，Windows 用 AppContainer 加 Job Object，Linux 用 bubblewrap 或 Landlock。
- 没有任何可用后端时，脚本仍然不会在宿主机直接执行。默认禁网。

### 第六阶段 · 按角色路由与思考开关（已落地）

- 账号可在 API 平台为路由、摘要、主循环、审查分别选渠道；未指定时用当前接通的主渠道。出图仍走接通渠道。
- 渠道能力表记录是否支持工具 / 思考、思考参数名和上下文窗口。
- 对话框在主循环渠道支持思考时显示「深度思考」和预算档位；默认关闭。开启后整轮预算放宽。

### 定时任务（已落地）

- `assistant/schedule_store.py` 与 `assistant/scheduler.py`：账号级定时规则，到点创建 `skill.review` 后台任务。
- API：`GET/POST /api/assistant/schedules`、`PUT/DELETE .../{id}`。
- 助手「技能」页可添加、暂停、删除；须先有云端草稿与审查 Skill。
