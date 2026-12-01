# ChatGPT 执行说明：排版稳定 + 规格可信度 + ER Motif 排法

> 把本文整份交给 ChatGPT（或其它编程助手）。目标是**增量改代码**，不是重写项目。  
> 仓库根目录：`make_figures`。主语言 Python；前端在 `frontend/`（React + TypeScript）。

---

## 0. 你是谁、要做什么

你是本仓库的编码执行助手。按下方**阶段顺序**改代码、补测试、更新文档。每完成一个阶段：

1. 列出改动文件与要点  
2. 说明如何本地验证  
3. **停下来等用户确认**，再进入下一阶段  

禁止：推倒重写 `er_generator.py` / `usecase_generator.py`；为「最优」引入全新通用图布局库替换现有搜索；把模型猜测标成硬错误；声称验收通过 = 业务建模唯一正解。

---

## 1. 背景：两件不同的事 + 一个可选增强

### A. 排版不稳（图画乱 / 偶发冲突）

- Web 路径预算偏紧：`api.py` 中 `render_spec(..., effort=0.5, time_limit=10, parallel=False, layout_budget=20/32)`。  
- E-R：`er_generator.py` 的 `layout_er` / `choose_overview_scene` 可在仍有碰撞惩罚时选「当前最优」；冲突时常只警告，靠 `_verify_overview` 兜底。  
- 用例已有 `benchmark_usecase.py` + `benchmarks/usecase_baseline.json`；**E-R 尚无对等 baseline**。

### B. 规格是否忠实原文（不是「JSON 能不能画」）

- 现有门禁证明结构合法、可排，**不能**证明忠实业务描述。  
- Skills 哲学（必须遵守）：`assistant/skill_review.py`——**只有本地可验证才叫 issue**；引用原文时 `evidence` 必须是原文连续片段；无依据只能 `confirm`。

### C. 用户额外打算：ER Motif 专用排法（不是穷举所有数字组合）

用户希望：按「实体—联系」局部形态，为常见族找到稳定最优排法，而不是永远盲搜。

正确落地形态 = **有限 motif 目录 + 现有通用搜索兜底**，不是「1 实体 N 联系、2 实体 M 联系」全部组合各写一套算法。

第一批建议固化的族（实现时按此命名与测例）：

| Motif ID | 形态 | 排法目标 |
|----------|------|----------|
| `self-loop` | 1 实体 + 自联系 | 自环端口与标签不穿框 |
| `binary-1` | 2 实体 + 1 二元联系 | 菱形居中、直线优先 |
| `binary-parallel` | 2 实体 + 多条平行联系 | 菱形错层/错位，标签不叠 |
| `n-ary` | 1 联系连 ≥3 实体 | 菱形居中、实体环绕、交叉最少 |
| `star-entity` | 一实体度数很高 | 中心实体 + 辐射摆放 |
| `chain` | 实体链状串连 | 沿主轴展开，少弯折 |
| `attr-heavy-rel` | 联系带大量属性 | 属性簇预留空间（现有 heavy 路径可对齐） |

规则：能识别 motif 则套用该族几何策略；识别不到或冲突 → 回退现有 `layout_er`。

---

## 2. 总原则（全程遵守）

1. **可度量先于调参**：先有 E-R baseline 数字，再动 `effort` / `time_limit` / `layout_budget`。  
2. **质量分层**：  
   - L0 模式合法（已有）  
   - L1 本地结构（孤立、重复联系、空端点、用例环等）  
   - L2 原文覆盖（显式对象是否进草稿；漏了 → issue/confirm，evidence=原文连续片段）  
   - L3 可选模型审查（只能升格已有证据；不能把常识猜测标成硬 issue）  
3. **生成后自动验收**，不靠用户记得点审查。  
4. **增量**：优先复用 `benchmark_usecase.py`、`SkillReviewCards.tsx`、`skill_review.py` 的模式。  
5. Motif：**模板加速常见图**；大图/乱拓扑仍用通用搜索。

---

## 3. 阶段与验收（严格按序）

### 阶段 1 — E-R 排版度量底座

**目标**：E-R 布局质量可回归，对标用例基准。

**任务**：

1. 新建 `benchmarks/er_fixtures.py`  
   - 固定 fixtures：`examples/` 里已有 E-R 样例 + 合成中等/压力规格。  
   - **必须包含**上表各 Motif 的最小可识别样例（便于阶段 6）。  
   - API 风格对齐 `benchmarks/usecase_fixtures.py`（`fixtures()` 生成 `(group, id, raw_spec)`）。

2. 新建 `benchmark_er.py`  
   - 对齐 `benchmark_usecase.py`：measure / summarize / compare / 写 baseline。  
   - 度量至少：`overlaps` / `hits` / `crossings` / `seconds` / SpecError 率；有则含 `pen`。  
   - 输出 `benchmarks/er_baseline.json`。  
   - CI/脚本默认 **报告不阻断**；文档写明待基线稳定后再 gate。

3. Web `render` / `render-usecase`（`api.py`）成功与失败都尽量返回结构化 `layoutQuality`：至少 `overlaps`/`hits`/`crossings`/`pen`（有则返回）。前端可后做，后端字段先稳定。

**验收**：

```text
python benchmark_er.py
# 生成或更新 benchmarks/er_baseline.json，打印各组零冲突等摘要
```

**停**：把当前零冲突率等数字报告给用户。

---

### 阶段 2 — 稳住 Web 排版（在度量指导下）

**目标**：小图轻、大图重；冲突时先加预算重搜，不静默交出穿线图。

**任务**：

1. `api.py`：按规格规模分档 `effort` / `time_limit` / `layout_budget`（替换一律 `0.5 / 10 / 20|32`）。档位写入注释或小函数，便于调。  
2. `er_generator.py` → `choose_overview_scene`：全部候选仍有 overlaps/hits/crossings 时，触发 **一轮加预算重搜**；仍失败则明确错误/失败路径，避免「看起来排好了其实穿线」。  
3. 若接近零冲突但主要是标注冲突：优先局部修 cardinality/label（复用现有逻辑），避免整图重抛。  
4. 用例：对照 `benchmarks/usecase_baseline.json`，优先修 `evaluation`/`stress` 高频冲突（参与者贴边、依赖折线、压缩空带后二次校验）。

**验收**：再跑 `benchmark_er.py` 与 `benchmark_usecase.py`，相对阶段 1 **零冲突率不回退**；Web 大图 visibly 更稳（可手工 1～2 个压力样例）。

**停**：报告分档参数与对比数字。

---

### 阶段 3 — 规格可信度：本地验收器

**目标**：生成 API 返回时附带 acceptance；不额外强依赖模型。

**任务**：

1. 新建 `spec_acceptance.py`，E-R / 用例统一产出：  
   - `status`: `accepted` | `needs_confirm` | `rejected_structure`  
   - `findings[]`：`disposition` ∈ `issue`|`confirm`，`evidence` 必填  

2. L1：复用 `normalize_*`、`assistant/skill_review.py` 的 `structural_findings`、用例 `validate_usecase_workflow`。  
3. L2：把 `declared_omissions` 思路接到生成后默认路径；**evidence 必须是原文连续子串**。  
4. 生成相关 API 响应附带 `acceptance`（与 `layoutQuality` 并列亦可）。  
5. L3：升级 `model_review.py` 的 `review_model` 为「结构本地 + 可选语义」；语义必须原文 quote（对齐用例 `parse_usecase_review`）；**模型结论不得覆盖本地结构结论**。  
6. 文案/注释写清：验收通过 =「结构可画 + 原文显式对象有着落」，不是唯一业务正解。

**验收**：故意漏实体的描述 → `needs_confirm`/`issue`，且 evidence ∈ 原文；无依据猜测不能变硬 issue。补单测（见阶段 5）。

**停**：给用户看 1 个故意漏项的 JSON 样例响应。

---

### 阶段 4 — 前端接线

**目标**：用户能区分「图画乱了」vs「模型可能漏了需求」。

**任务**：

1. 生成完成后若有 `needs_confirm`/`issue`，工作台顶部或预览旁展示问题卡。  
2. **复用** `frontend/src/components/SkillReviewCards.tsx` 模式，不新造第二套审查 UI。  
3. 有 `layoutQuality` 且冲突非零时，显示「排版紧张」类提示（文案简洁，中英若项目已有 locale 则跟现有）。  
4. 「根据原文再检查」走现有 assistant review / Skills。

**验收**：手工走一遍生成流程，问题卡与排版提示可见。

**停**：截图或文字描述 UI 落点，等用户确认。

---

### 阶段 5 — 单测与文档

**任务**：

1. 单测：acceptance 的 quote 绑定、近义不误杀、结构 issue 优先于模型意见。  
2. `docs/testing-feedback.md`：补充「排版问题怎么报 / 规格可信度含义」。  
3. `README.md` 自检：增加 E-R baseline 命令（对齐现有 usecase 基准写法）。

**验收**：相关测试通过；文档链接/命令可复制运行。

---

### 阶段 6 — ER Motif 专用排法（用户优先方向，接在度量之后）

**前置**：阶段 1 baseline 已存在；最好阶段 2 分档已落地。

**目标**：常见局部形态有专用几何策略；测例可证明该族零冲突不回退。

**任务**：

1. 新建模块（建议）`er_motifs.py` 或 `er_generator.py` 内聚子模块：  
   - `detect_motifs(model) -> list[MotifMatch]`  
   - `apply_motif_layout(model, match) -> positions | None`（失败返回 None）  
2. 在 `layout_er`（或 compose 前）接入：有高置信命中则先套模板，再以现有评分/`choose_overview_scene` 校验；失败则完整回退现有退火搜索。  
3. **不要**为每个「实体数×联系数」写独立算法；按第 1 节表格的**族**实现。优先实现：`binary-1`、`binary-parallel`、`n-ary`、`self-loop`。其余可留 stub + fixture。  
4. fixtures 中每个已实现族至少 2 个样例；`benchmark_er.py` 可按 `group=motif-<id>` 汇总。  
5. 文档短节：Motif 是加速与稳妥策略，不是全局最优证明。

**验收**：

```text
python benchmark_er.py
# motif-* 组零冲突 ≥ 改前；全量 summary 不回退
```

**停**：列出已实现族、未实现族、benchmark 对比。

---

## 4. 关键改动文件清单

| 文件 | 动作 |
|------|------|
| `api.py` | 分档预算；响应带 `layoutQuality` / `acceptance` |
| `er_generator.py` | 冲突加预算重搜；质量字段导出；接入 motif |
| `usecase_generator.py` | 高频布局回归点 |
| `spec_acceptance.py` | **新建** L1/L2 验收 |
| `er_motifs.py`（或等价） | **新建** detect + apply |
| `model_review.py` | 原文 quote 规则；不覆盖本地结构 |
| `assistant/skill_review.py` | 复用，非必要不大改 |
| `benchmark_er.py` | **新建** |
| `benchmarks/er_fixtures.py` | **新建** |
| `benchmarks/er_baseline.json` | **新建/更新** |
| `frontend/...` | 问题卡 + 排版质量提示 |
| `docs/testing-feedback.md`、`README.md` | 自检与说明 |
| `tests/...` | acceptance / motif 检测单测 |

---

## 5. 成功标准（整包）

- 固定 E-R / 用例 fixture：Web 档位下零冲突率可量化，相对改前不回退。  
- 故意漏实体 → 生成结果带 `confirm`/`issue`，evidence 来自原文。  
- 无原文依据的模型猜测 **不能** 变成硬 issue。  
- 用户能区分：「图画乱了」vs「模型可能漏了需求」。  
- 已实现 motif 族在对应 fixture 上稳定、可回归；未识别图仍走通用搜索。

---

## 6. 明确不要做的事

- 不要整体重写排版引擎。  
- 不要用「实体数×联系数」笛卡尔积爆炸式分支。  
- 不要在 CI 第一天就把 E-R baseline 设成硬失败（先 report-only）。  
- 不要新造第二套前端审查体系。  
- 不要在 acceptance 文案里承诺「业务 100% 正确」。  
- 不要删除或绕过现有 `_verify_overview` / `SpecError` 安全网（可增强，不可变静默成功）。

---

## 7. 建议对 ChatGPT 的开场提示词（用户可复制）

```text
请阅读并严格执行仓库内文档：
docs/chatgpt-execution-layout-and-motifs.md

从【阶段 1】开始做。每阶段结束列出改动、验证命令与结果数字，然后停下等我确认。
不要跳阶段，不要重写 er_generator / usecase_generator。
先探索现有 benchmark_usecase.py、api.py 的 render_spec 调用、er_generator.layout_er / choose_overview_scene、assistant/skill_review.py，再动手改。
```

若用户只想做 Motif、暂不做验收：

```text
请阅读 docs/chatgpt-execution-layout-and-motifs.md，
但只执行【阶段 1】和【阶段 6】（阶段 6 前必须完成阶段 1 的 baseline）。
跳过规格 acceptance 与前端问题卡。排版分档（阶段 2）可做最小必要改动以便 Web 可测。
```

若用户只想稳住排版、不做 Motif：

```text
请阅读 docs/chatgpt-execution-layout-and-motifs.md，
执行阶段 1→2→3→4→5，跳过阶段 6（ER Motif）。
```

---

## 8. 与旧计划的关系

本文合并并扩展了计划「Layout and Spec Quality」：

- 阶段 1–5 ≈ 原计划的排版度量、Web 分档、acceptance、前端、测试文档。  
- 阶段 6 = 用户提出的「按联系形态找最优排法」，约束为 **motif 族 + 通用搜索兜底**。

二者兼容：度量底座先落地，Motif 才有回归尺子。
