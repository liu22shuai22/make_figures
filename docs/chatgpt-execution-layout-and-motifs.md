# ChatGPT 执行说明：排版稳定 + 规格可信度 + ER Motif 排法

> 把本文整份交给 ChatGPT（或其它编程助手）。目标是**增量改代码**，不是重写项目。  
> 仓库根目录：`make_figures`。主语言 Python；前端在 `frontend/`（React + TypeScript）。

## 进度（更新于 2026-12-01）

| 阶段 | 状态 | 说明文档 |
|------|------|----------|
| 1 E-R 排版度量 | **已完成** | [er-layout-benchmark.md](er-layout-benchmark.md) |
| 2 Web 分档与冲突门禁 | **已完成** | [layout-stage2.md](layout-stage2.md) |
| 3 规格验收 | **已完成** | [spec-acceptance.md](spec-acceptance.md) |
| 4 工作台接线 | **已完成** | [layout-stage4.md](layout-stage4.md) |
| 5 单测与文档 | **已完成** | [testing-feedback.md](testing-feedback.md)、README 自检 |
| 6 ER Motif 专用排法 | **已完成** | [er-motifs.md](er-motifs.md) |

**当前状态：阶段 1–6 均已落地。** 不要重做脚手架；后续只修具体回归或按用户要求增强未实现族（星型 / 链状 / 属性密集专用）。  
已有代码锚点：`er_motifs.py`、`benchmark_er.py`、`benchmarks/er_fixtures.py`、`benchmarks/er_baseline.json`、`layout_budget.py`、`layout_quality.py`、`spec_acceptance.py`、前端 `generationFeedback.ts`。细节与边界见 [er-motifs.md](er-motifs.md)。

---

## 0. 你是谁、要做什么

你是本仓库的编码执行助手。**默认只执行阶段 6**；下方阶段 1–5 仅作历史与约束参考，除非用户明确要求返工。每完成一个阶段：

1. 列出改动文件与要点  
2. 说明如何本地验证  
3. **停下来等用户确认**，再进入下一阶段  

禁止：推倒重写 `er_generator.py` / `usecase_generator.py`；为「最优」引入全新通用图布局库替换现有搜索；把模型猜测标成硬错误；声称验收通过 = 业务建模唯一正解；覆盖或改写 `benchmarks/er_baseline.json` 作为日常回归输出（对比请用 `--output` 另写报告）。

---

## 1. 背景：两件不同的事 + Motif 增强

### A. 排版（阶段 1–2 已落地，仍须遵守）

- Web / E-R benchmark 共用 `layout_budget.er_layout_budget` 分档；细节见 [layout-stage2.md](layout-stage2.md)。  
- 冲突候选有一轮加预算重搜；用例冲突图在出图入口可 `SpecError` + `layoutQuality`，不静默交出穿线图。  
- E-R 已有 `benchmark_er.py` + `benchmarks/er_baseline.json`（report-only）；用例仍有 `benchmark_usecase.py` + `benchmarks/usecase_baseline.json`。  
- Motif fixtures 组名已在 `benchmarks/er_fixtures.py`（`motif-self-loop` 等），但**尚无专用排法**，仍走通用搜索。

### B. 规格是否忠实原文（阶段 3–5 已落地）

- 生成响应附带 `acceptance`；工作台有验收卡与冲突计数。  
- Skills 哲学仍须遵守：`assistant/skill_review.py`——**只有本地可验证才叫 issue**；引用原文时 `evidence` 必须是原文连续片段；无依据只能 `confirm`。  
- 验收通过 ≠ 业务建模唯一正解。详见 [spec-acceptance.md](spec-acceptance.md)。

### C. ER Motif 专用排法（阶段 6，待做）

用户希望：按「实体—联系」局部形态，为常见族找到稳定排法，而不是永远盲搜。

正确落地形态 = **有限 motif 目录 + 现有通用搜索兜底**，不是「1 实体 N 联系、2 实体 M 联系」全部组合各写一套算法。

第一批建议固化的族（实现时按此命名与测例；fixtures 已有对应 `motif-*` group）：

| Motif ID | 形态 | 排法目标 | fixtures |
|----------|------|----------|----------|
| `self-loop` | 1 实体 + 自联系 | 自环端口与标签不穿框 | `motif-self-loop` |
| `binary-1` | 2 实体 + 1 二元联系 | 菱形居中、直线优先 | `motif-binary-1` |
| `binary-parallel` | 2 实体 + 多条平行联系 | 菱形错层/错位，标签不叠 | `motif-binary-parallel` |
| `n-ary` | 1 联系连 ≥3 实体 | 菱形居中、实体环绕、交叉最少 | `motif-n-ary`（当前规格最多三元） |
| `star-entity` | 一实体度数很高 | 中心实体 + 辐射摆放 | `motif-star-entity` |
| `chain` | 实体链状串连 | 沿主轴展开，少弯折 | `motif-chain` |
| `attr-heavy-rel` | 联系带大量属性 | 属性簇预留空间 | `motif-attr-heavy-rel` |

规则：能识别 motif 则套用该族几何策略；识别不到或冲突 → 回退现有 `layout_er`。

---

## 2. 总原则（全程遵守）

1. **可度量先于调参**：改 Motif 前后用同一 `er_baseline` 对比，输出写到新报告文件。  
2. **质量分层**（已实现，勿削弱）：L0 模式合法 → L1 本地结构 → L2 原文覆盖 → L3 可选语义（不能覆盖本地结构）。  
3. **增量**：优先复用现有 `layout_er` / `choose_overview_scene` / quality 字段；不要新造第二套前端审查 UI。  
4. Motif：**模板加速常见图**；大图/乱拓扑仍用通用搜索。  
5. 当前规格语法最多三元联系；不要把不支持的四元当成算法失败。

---

## 3. 阶段说明

### 阶段 1–5（已完成，勿重做）

历史任务摘要保留在提交说明与下列文档，执行阶段 6 前请先阅读以免破坏现有行为：

1. [er-layout-benchmark.md](er-layout-benchmark.md) — E-R fixtures、度量口径、`layoutQuality`  
2. [layout-stage2.md](layout-stage2.md) — 分档预算、重搜、用例冲突门禁与测量记录  
3. [spec-acceptance.md](spec-acceptance.md) — `acceptance` 字段与审查语义规则  
4. [layout-stage4.md](layout-stage4.md) — 工作台验收卡 / 冲突提示  
5. [testing-feedback.md](testing-feedback.md) — 排版问题怎么报、验收含义  

若需返工某一阶段，须用户明确点名；默认假设上述行为已在 `main` 上可用。

---

### 阶段 6 — ER Motif 专用排法（当前待办）

**前置**：阶段 1 baseline 与阶段 2 分档已存在（满足）。

**目标**：常见局部形态有专用几何策略；测例可证明该族零冲突不回退。

**任务**：

1. 新建模块（建议）`er_motifs.py` 或 `er_generator.py` 内聚子模块：  
   - `detect_motifs(model) -> list[MotifMatch]`  
   - `apply_motif_layout(model, match) -> positions | None`（失败返回 None）  
2. 在 `layout_er`（或 compose 前）接入：有高置信命中则先套模板，再以现有评分/`choose_overview_scene` 校验；失败则完整回退现有退火搜索。  
3. **不要**为每个「实体数×联系数」写独立算法；按第 1 节表格的**族**实现。优先实现：`binary-1`、`binary-parallel`、`n-ary`、`self-loop`。其余可留 stub + 沿用已有 fixture。  
4. 已实现族：每个族 fixtures 至少 2 个样例（多数已有）；不足再补 `er_fixtures.py`。`benchmark_er.py` 按 `group=motif-*` 汇总。  
5. 新增短文档（建议 `docs/er-motifs.md`）并在 README / 本文进度表链过去：Motif 是加速与稳妥策略，不是全局最优证明；写明已实现/未实现族。  
6. 单测：motif 检测命中/不误伤复杂图；模板失败必须回退通用搜索。

**验收**：

```text
python -X utf8 benchmark_er.py --baseline benchmarks/er_baseline.json --output er_motif_report.json
# motif-* 组零冲突 ≥ 基线；全量 summary 不回退；不要覆盖 er_baseline.json
python -X utf8 -m unittest discover -s tests -v
```

**停**：列出已实现族、未实现族、benchmark 对比数字，等用户确认。

---

## 4. 关键改动文件清单

### 阶段 1–5 已存在（改 Motif 时只读或最小接入）

| 文件 | 状态 |
|------|------|
| `api.py` / `layout_budget.py` / `layout_quality.py` | 已有分档与 `layoutQuality` |
| `spec_acceptance.py` / `model_review.py` | 已有验收与 quote 规则 |
| `benchmark_er.py` / `benchmarks/er_fixtures.py` / `benchmarks/er_baseline.json` | 已有 |
| `frontend/src/generationFeedback.ts` 等 | 已有验收卡与冲突提示 |
| `usecase_generator.py` | 已有密集候选等阶段 2 改进 |

### 阶段 6 预期改动

| 文件 | 动作 |
|------|------|
| `er_motifs.py`（或等价） | **新建** detect + apply |
| `er_generator.py` | 接入 motif；失败回退；勿拆掉现有重搜/验证 |
| `benchmarks/er_fixtures.py` | 仅在样例不足时增补 |
| `docs/er-motifs.md` | **新建** 短说明 |
| `docs/chatgpt-execution-layout-and-motifs.md` | 完成后把阶段 6 标为已完成 |
| `tests/...` | motif 检测 / 回退单测 |
| `README.md` | 链到 Motif 说明（一行即可） |

---

## 5. 成功标准

### 阶段 1–5（已满足，回归时不得破坏）

- 固定 E-R / 用例 fixture：Web 档位下零冲突率可量化，相对基线不回退。  
- 故意漏实体 → 生成结果带 `confirm`/`issue`，evidence 来自原文。  
- 无原文依据的模型猜测 **不能** 变成硬 issue。  
- 用户能区分：「图画乱了」vs「模型可能漏了需求」。

### 阶段 6（待满足）

- 已实现 motif 族在对应 fixture 上稳定、可回归；未识别图仍走通用搜索。  
- 相对 `benchmarks/er_baseline.json`，`motif-*` 与全量零冲突率不回退。

---

## 6. 明确不要做的事

- 不要整体重写排版引擎。  
- 不要用「实体数×联系数」笛卡尔积爆炸式分支。  
- 不要把 E-R baseline 比较改成 CI 硬失败（仍 report-only），除非用户另行要求。  
- 不要新造第二套前端审查体系。  
- 不要在 acceptance 文案里承诺「业务 100% 正确」。  
- 不要删除或绕过现有 `_verify_overview` / `SpecError` 安全网（可增强，不可变静默成功）。  
- 不要为了「跑通 Motif」削弱阶段 2 的冲突出图门禁。  
- 不要重做阶段 1–5 的脚手架（benchmark / acceptance / 前端卡已存在）。

---

## 7. 建议对 ChatGPT 的开场提示词（用户可复制）

**当前推荐（只做阶段 6）：**

```text
请阅读并严格执行仓库内文档：
docs/chatgpt-execution-layout-and-motifs.md

阶段 1–5 已完成并推到 main。只执行【阶段 6】ER Motif 专用排法。
优先实现 binary-1、binary-parallel、n-ary、self-loop；失败必须回退现有 layout_er。
对比时用：
python -X utf8 benchmark_er.py --baseline benchmarks/er_baseline.json --output er_motif_report.json
不要覆盖 benchmarks/er_baseline.json，不要重写 er_generator / usecase_generator。
先阅读 layout_budget.py、er_generator.layout_er / choose_overview_scene、benchmarks/er_fixtures.py，再动手改。
做完列出已实现/未实现族与 benchmark 对比后停下。
```

若用户明确要求从零重做整包（少见）：

```text
请阅读 docs/chatgpt-execution-layout-and-motifs.md。
忽略文首「已完成」进度，按阶段 1→6 重新审计；已存在且行为正确的文件不要重复搭建，只补缺口。
每阶段结束停下等确认。
```

若用户只想稳住排版、不做 Motif：阶段 1–5 已完成，无需再执行；有回归问题时针对具体 bug 修，不要重开脚手架。

---

## 8. 与旧计划的关系

本文合并并扩展了计划「Layout and Spec Quality」：

- 阶段 1–5 ≈ 原计划的排版度量、Web 分档、acceptance、前端、测试文档（**已完成**）。  
- 阶段 6 = 用户提出的「按联系形态找最优排法」，约束为 **motif 族 + 通用搜索兜底**（**待做**）。

二者兼容：度量底座先落地，Motif 才有回归尺子。
