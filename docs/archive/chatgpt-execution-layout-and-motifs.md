# ChatGPT 执行说明：排版稳定 + 规格可信度 + ER Motif 排法

> 仓库根目录：`make_figures`。主语言 Python；前端在 `frontend/`（React + TypeScript）。  
> 本文原为分阶段执行手册；**阶段 1–6 均已落地**。默认不要重做脚手架，只在用户点名时做回归修复或增强未实现 Motif 族。

## 进度（更新于 2026-12-03）

| 阶段 | 状态 | 说明文档 |
|------|------|----------|
| 1 E-R 排版度量 | **已完成** | [er-layout-benchmark.md](../er-layout-benchmark.md) |
| 2 Web 分档与冲突门禁 | **已完成** | [layout-stage2.md](layout-stage2.md) |
| 3 规格验收 | **已完成** | [spec-acceptance.md](../spec-acceptance.md) |
| 4 工作台接线 | **已完成** | [layout-stage4.md](layout-stage4.md) |
| 5 单测与文档 | **已完成** | [testing-feedback.md](../testing-feedback.md)、README 自检 |
| 6 ER Motif 专用排法 | **已完成** | [er-motifs.md](../er-motifs.md) |

**当前状态：阶段 1–6 均已落地；其后还有自动排版候选与工作台第二阶段验收。**  
代码锚点：`er_motifs.py`、`er_aspect.py`、`er_skeleton.py`（实验）、`benchmark_er.py`、`benchmarks/er_fixtures.py`、`benchmarks/er_baseline.json`、`layout_budget.py`、`layout_quality.py`、`spec_acceptance.py`、前端 `generationFeedback.ts` / 停止生成。  

- Motif：[er-motifs.md](../er-motifs.md)  
- 比例 / 再插入 / 叶节点 / 骨架实验：[er-auto-layout.md](../er-auto-layout.md)  
- 工作台导出、恢复、停止生成：[workbench-phase2.md](workbench-phase2.md)  

可选后续（仅用户明确要求时再做）：`star-entity` / `chain` / `attr-heavy-rel` 专用族；密集多自联系 / 长链进一步紧凑；用例图停止生成与断流/超时浏览器补测；把 E-R baseline 从 report-only 升为 CI 硬门禁；将均衡骨架默认启用（当前证据不足，默认勿开）。

---

## 0. 你是谁、要做什么

你是本仓库的编码执行助手。**默认不新开阶段 1–6**；下方正文保留历史任务与约束，供审计与返工时对照。

若用户要求修 bug / 增强：

1. 先读对应阶段文档与现有测试  
2. 增量改动，列出验证命令与数字  
3. **停下来等用户确认**

禁止：推倒重写 `er_generator.py` / `usecase_generator.py`；为「最优」引入全新通用图布局库替换现有搜索；把模型猜测标成硬错误；声称验收通过 = 业务建模唯一正解；覆盖或改写 `benchmarks/er_baseline.json` 作为日常回归输出（对比请用 `--output` 另写报告）。

---

## 1. 背景（现状摘要）

### A. 排版

- Web / E-R benchmark 共用 `layout_budget.er_layout_budget` 分档；见 [layout-stage2.md](layout-stage2.md)。  
- 冲突候选有一轮加预算重搜；用例冲突图可 `SpecError` + `layoutQuality`。  
- E-R：`benchmark_er.py` + `benchmarks/er_baseline.json`（report-only）；用例：`benchmark_usecase.py` + `benchmarks/usecase_baseline.json`。  
- Motif：`er_motifs.py` 已实现 `binary-1` / `binary-parallel` / `n-ary` / `self-loop`；fixtures 组名 `motif-*`；未命中或冲突回退通用搜索。见 [er-motifs.md](../er-motifs.md)。

### B. 规格忠实原文

- 生成响应附带 `acceptance`；工作台有验收卡与冲突计数。  
- Skills 哲学：`assistant/skill_review.py`——**只有本地可验证才叫 issue**；原文 `evidence` 必须是连续片段。  
- 验收通过 ≠ 业务建模唯一正解。见 [spec-acceptance.md](../spec-acceptance.md)。

### C. Motif 族一览

| Motif ID | 形态 | 状态 |
|----------|------|------|
| `self-loop` | 1 实体 + 自联系 | **已实现** |
| `binary-1` | 2 实体 + 1 二元联系 | **已实现**（简单例可走对齐快捷路径） |
| `binary-parallel` | 2 实体 + 多条平行联系 | **已实现** |
| `n-ary` | 1 联系连 ≥3 实体 | **已实现**（规格最多三元） |
| `star-entity` | 星型 | 仅有 fixture，通用搜索 |
| `chain` | 链状 | 仅有 fixture，通用搜索 |
| `attr-heavy-rel` | 联系属性密集 | 仅有 fixture；密集二元可能自然命中 `binary-1` |

规则仍是：识别到且检查通过才用模板；否则回退 `layout_er`。

---

## 2. 总原则（全程遵守）

1. **可度量先于调参**：对比写到新报告，不覆盖 `er_baseline.json`。  
2. **质量分层**（已实现，勿削弱）：L0 → L1 结构 → L2 原文覆盖 → L3 可选语义（不能覆盖本地结构）。  
3. **增量**：复用现有搜索 / 验证 / quality 字段；不新造第二套前端审查 UI。  
4. Motif 是加速与稳妥策略，不是全局最优证明。  
5. 规格语法最多三元；不要把不支持的四元当成算法失败。

---

## 3. 阶段说明（历史；均已完成）

### 阶段 1–5

见：[er-layout-benchmark.md](../er-layout-benchmark.md)、[layout-stage2.md](layout-stage2.md)、[spec-acceptance.md](../spec-acceptance.md)、[layout-stage4.md](layout-stage4.md)、[testing-feedback.md](../testing-feedback.md)。

### 阶段 6 — ER Motif（已完成）

实现与验收记录见 [er-motifs.md](../er-motifs.md)。接入点为 `layout_overview`：对齐快捷路径 → Motif → 通用搜索；手动坐标默认不进 Motif（自联系等有专门保留路径时除外）。

常用回归：

```text
python -X utf8 benchmark_er.py --baseline benchmarks/er_baseline.json --output er_report.json
python -X utf8 benchmark_er_generalization.py
python -X utf8 -m unittest tests.test_er_motifs tests.test_er_generalization tests.test_er_manual_stability -q
```

---

## 4. 关键文件（现状）

| 文件 | 状态 |
|------|------|
| `api.py` / `layout_budget.py` / `layout_quality.py` | 分档与 `layoutQuality` |
| `spec_acceptance.py` / `model_review.py` | 验收与 quote 规则 |
| `er_motifs.py` / `er_generator.py` | Motif 检测、候选、接入与回退 |
| `benchmark_er.py` / `benchmark_er_generalization.py` | 基准与独立变化集 |
| `benchmarks/er_fixtures.py` / `er_baseline.json` / `er_generalization*` / `stage6/` | 样例与报告 |
| `docs/er-motifs.md` | Motif 说明与测量记录 |
| 前端 `generationFeedback.ts`、字体 `SAFE_FONT_FALLBACK`、属性坐标钉扎 | 工作台反馈与拖拽相关 |
| `tests/test_er_motifs.py` 等 | Motif / 泛化 / 手动稳定 |

---

## 5. 成功标准

### 阶段 1–5 / 6（已满足；回归不得破坏）

- 固定 fixture 上零冲突率可量化，相对对应基线/改前报告不回退。  
- 故意漏实体 → `confirm`/`issue`，evidence 来自原文；无依据猜测不能变硬 issue。  
- 用户能区分「图画乱了」vs「模型可能漏了需求」。  
- 已实现 Motif 族可回归；未识别图仍走通用搜索。

---

## 6. 明确不要做的事

- 不要整体重写排版引擎或笛卡尔积式「实体数×联系数」分支。  
- 不要擅自把 E-R baseline 改成 CI 硬失败。  
- 不要新造第二套前端审查体系，或在 acceptance 承诺「业务 100% 正确」。  
- 不要删除 / 绕过 `_verify_overview` / `SpecError` 安全网。  
- 不要为了「再加一个 Motif」削弱冲突出图门禁。  
- 不要在未点名时重做阶段 1–6 脚手架。

---

## 7. 建议开场提示词

**默认（维护 / 修 bug）：**

```text
请阅读 docs/archive/chatgpt-execution-layout-and-motifs.md 与 docs/er-motifs.md。
阶段 1–6 已完成。不要重做脚手架。
按我指出的具体问题增量修复；改完跑相关 unittest / benchmark_er（--output 新报告，勿覆盖 er_baseline.json），然后停下。
```

**仅当用户明确要求增强未实现族：**

```text
请阅读 docs/er-motifs.md。在不削弱现有四族与通用兜底的前提下，增量实现 star-entity / chain / attr-heavy-rel 中我点名的族。
对比用 benchmark_er.py --baseline ... --output 新文件；做完列出命中率与零冲突对比后停下。
```

**审计返工（少见）：**

```text
请阅读 docs/archive/chatgpt-execution-layout-and-motifs.md。
按阶段 1→6 审计；已存在且行为正确的文件不要重复搭建，只补缺口。每阶段结束停下等确认。
```

---

## 8. 与旧计划的关系

本文合并并扩展了计划「Layout and Spec Quality」：

- 阶段 1–5 ≈ 排版度量、Web 分档、acceptance、前端、测试文档（**已完成**）。  
- 阶段 6 ≈ Motif 族 + 通用搜索兜底（**已完成**；星型/链状/属性密集专用仍可选增强）。
