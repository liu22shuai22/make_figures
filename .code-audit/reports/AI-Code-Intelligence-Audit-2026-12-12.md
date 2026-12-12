# AI Code Intelligence Audit Report — Semantic Sand

## 1. Audit metadata

| Field | Value |
|---|---|
| Repository | `d:\make_figures` (Semantic Sand) |
| Commit / branch | `9c5a9ea3c4a3fa02a48a5282fcd835167bc94d3d` / `main` |
| Audit date | 2026-12-12 |
| Scope | Backend API + generators + assistant SQLite stores + `frontend/src`; tooling skill excluded as product code |
| Stack | FastAPI, React18/TS/Vite, Matplotlib generators, SQLite, Docker skill sandbox |
| Tools executed | Skill refs + `static_scan.py` (161 files, 232 triage leads); local flow `layoutFlow` microbench; local capped `layout_er` microbench; code/SQL cross-layer reading |
| Tools unavailable / not run | Browser React profiler/heap; production DB; Docker sandbox live exec; full PNG worker E2E under web budgets; LLM latency; load test of admit slots |
| Environment | Windows 10, Node v24.19.0, local Python; developer machine (not production) |
| Safety | Audit-only; no business-code changes; no production access; no DB wipe/reset; benchmarks used synthetic in-memory specs |

Artifacts: `.code-audit/project-map.md`, `critical-paths.md`, `baseline.json`, `findings.jsonl`, `measurements/*`.

## 2. Executive summary

项目整体是「**有预算的重布局算法 + 轻量 SQLite + 前端 keep-alive 工作台**」。没有发现典型的 ORM N+1 或未设上限的算法爆炸；主要风险集中在 **流程图客户端在 ≤12 节点且含回路时的多策略搜索延迟悬崖**、**E-R 退火布局占用渲染名额的 CPU 时间**，以及 **多工作台常驻内存** 的长期工程代价。SQLite 侧基本干净；Skill 评审路径存在 **重复 list**（影响低）。

「未发现问题」仅适用于本次审计范围内、且已用证据支撑的结论；浏览器内存与生产并发等标记为 **未验证**。

| Finding ID | Title | Confidence | Impact | Status | Main evidence |
|---|---|---|---|---|---|
| FND-a1f0c12e9b7d4e01 | Flow `layoutFlow` 在 n≤12 非简单图上多策略搜索导致延迟悬崖 | confirmed | medium | confirmed | 代码门控 + bench：n12≈235ms vs n16≈51ms |
| FND-c3d2e34a1d9f6013 | ER `layout_er` 为有时间预算的 CPU 密集型退火，占用 render 容量 | confirmed | medium | confirmed | 跨层 worker/admit + 2s 封顶 bench |
| FND-e5f4a56c3f1b8235 | SPA `hidden=` keep-alive 同时挂载多工作台 | confirmed | medium | confirmed | `main.tsx` + draft effect |
| FND-b2e1d23f0c8e5f12 | 流程图边标签候选枚举量大（有界常数） | strong | low | confirmed | `flowLayout.ts` 嵌套枚举 |
| FND-d4e3f45b2e0a7124 | Skill 评审每轮两次 `list_skills` 全量解析 | confirmed | low | confirmed | `skill_store.py` 调用链 |
| FND-f6a5b67d4a2c9346 | `routeBetween` 内 `indexOf`/`boxes.some` 微低效 | suspected | low | new | 静态 + 代码；未单独测 |

**优先处理建议（等你批准后再改代码）：**

1. **先量化产品影响再动刀**：对含回路的 8–12 节点流程图，在真实编辑路径上看是否掉帧；若有，再收紧 `n≤12` 候选集或防抖/缓存布局。  
2. **E-R**：视为已接受的算法成本；若线上出现「渲染排队」，优先看 `RENDER_CAPACITY`/预算与 motif 命中率，而不是盲改退火内层循环。  
3. **Keep-alive**：若长会话内存上涨，再考虑 `hidden` 时暂停 effect / 丢弃大型预览 blob。  
4. **Skill 双 list**：小修补，收益明确、风险低。

## 3. Project understanding

### Architecture

- **前端**：`main.tsx` 路径路由；E-R/用例/时序在 `App.tsx`，流程图在 `FlowWorkbench.tsx`（**布局在浏览器**），文稿在 `PapersWorkbench.tsx`，助手 `AiAssistant`。  
- **后端**：`api.py` 提供 generate/render/assistant/auth；**出图走子进程 worker**，避免拖垮 API 进程。  
- **布局**：E-R 等用 Matplotlib + 退火/motif；流程图用 `flowLayout.ts` 正交路由。  
- **数据**：多份 SQLite（auth、usage、papers、skills、admission），短连接 + 参数化 SQL。  
- **限流**：`request_limits.admit`（lease + 每分钟速率）+ 进程内 `MODEL_CAPACITY`/`RENDER_CAPACITY`。

详见 `.code-audit/project-map.md`、`critical-paths.md`。

### Key size variables

| Domain | Variables | Hard caps |
|---|---|---|
| E-R web | entities `n`, relations `m`, attrs | 24 / 40 / 12 attrs, labels ≤24 |
| Flow | nodes `n`, edges `m` | 32 / 64 |
| Skills | count `k` | 20 / owner |
| Render/Model | concurrency | default render 2, model 4 |

### Baseline

首次建立 `.code-audit/baseline.json`（本 commit）。static_scan 232 条均为 **triage leads**，不得直接当缺陷。

## 4. Detailed findings

### [FND-a1f0c12e9b7d4e01] — Flow `layoutFlow` 多策略搜索延迟悬崖

**Status:** confirmed · **Rule:** ALG-SEARCH-MULTI · **Confidence:** confirmed · **Impact:** medium  

**Location:** `frontend/src/flowLayout.ts` :: `layoutFlow` :: 477–508  

**任务定义：** 在多种端口/回流策略下选出交叉与重叠更少的流程图布局。输入：`n,m`；约束：节点≤32；**仅当图非简单且 `n≤12` 时扩大搜索**。

**观察：** 含「重试」回流边的链状图上，中位耗时大致为 n=4→2ms，n=8→65ms，**n=12→235ms**，n=16→**51ms**（扩大搜索被关掉后变快）。这说明瓶颈主要是 **候选次数门控**，不是单纯「节点变多」。

| Dimension | Time | Space | Notes |
|---|---|---|---|
| Theoretical | O(C(n)·R(n,m))，C 在 n≤12 非简单时陡增 | O(G+m)/候选 | 见多策略循环 |
| Empirical | 上表 median（Node/tsx） | unknown | 4 规模×5 次，正确性 ok |
| Estimated | 到门控前超线性；过门控后下降 | O(G+m) | 与代码一致 |

**影响：** 编辑 8–12 节点含回路草稿时可能主线程卡顿；更大图反而可能更顺。  
**建议：** 先用真实 UI 确认；再考虑缓存、防抖或在质量测试守护下减少候选。  
**正确性风险：** 少候选可能增加交叉/标签冲突（`flowLayout.test.ts`）。

---

### [FND-b2e1d23f0c8e5f12] — 边标签候选枚举

**Status:** confirmed · **Confidence:** strong · **Impact:** low  

**Location:** `flowLayout.ts` 388–413  

对每个有标签的边：偏移 × 线段 × 比例 × 方向生成候选，再对节点/标签/路由打分；`score==0` 可提前结束。常数大但有界；成本会乘上 `layoutFlow` 的候选次数。  
**Empirical:** not_tested（未与整次 layout 剥离）。

---

### [FND-c3d2e34a1d9f6013] — E-R `layout_er` CPU 预算型搜索

**Status:** confirmed · **Confidence:** confirmed · **Impact:** medium  

**Location:** `er_generator.py` :: `layout_er`；预算 `layout_budget.py`；入口 `api.render` → worker。  

**跨层：** `admit(render)` → 子进程 → `normalize_spec` → `er_layout_budget` → `render_spec`/`layout_overview` → `layout_er`。Web 上限 24/40，搜索 3–10s 量级。  

**Empirical（effort=0.35, time_limit=2s，合成链）：** n4≈111ms，n8≈849ms，n12≈1513ms，n16≈2353ms（贴近/超过封顶）。完整 PNG + 更高 web 预算 **未测**。  

这是 **有意的质量换时间**，不是漏写的 O(n²) bug；风险在于 **占满少量 render 名额** 时的排队体验。

---

### [FND-d4e3f45b2e0a7124] — Skill 评审双倍 `list_skills`

**Status:** confirmed · **Confidence:** confirmed · **Impact:** low  

`select_skill` 已 `list_skills`；`_execute_review_skill` 再 `list_skills(details=True)` 全表 JSON 解析。SQL 不是 N+1（每次一条 `SELECT … WHERE owner=?`），而是应用层重复。`installed_package(owner,id)` 已可单行读取。k≤20，相对 LLM 可忽略，但是清晰冗余。

---

### [FND-e5f4a56c3f1b8235] — Keep-alive 多工作台常驻

**Status:** confirmed · **Confidence:** confirmed · **Impact:** medium  

`main.tsx` 用 `hidden=` 保留 Welcome / App / Flow / Papers / Assistant，以便草稿不丢。`useWorkbenchDraft` 在 App 挂载期间仍会 400ms 防抖写 localStorage。  
**浏览器堆内存：** not_tested。长期会话 + 大预览图时值得用 DevTools 看一眼。

---

### [FND-f6a5b67d4a2c9346] — `routeBetween` 线性查找

**Status:** new · **Confidence:** suspected · **Impact:** low  

A* 扩展里 `indexOf` / `boxes.some` 为微优化候选；在现有规模下很可能不是主因（主因更像多候选）。**勿仅因嵌套/线性查找就升级优先级。**

---

### 明确未升级为 Finding 的观察

- **Papers / Auth / Usage / Skills SQL：** 属主过滤 + 索引/主键，未见循环内查询。  
- **Admission：** 有容量与速率，属于保护而非缺陷。  
- **static_scan 在 `er_generator`/`usecase_generator` 的大量 ALG-LOOP 命中：** 多数属于布局搜索的预期结构；未逐条证实为低效缺陷。  
- **用例/时序生成器：** 静态 leads 密集，本次未做同等动态协议测量 → **未验证**，不写成 confirmed。

## 5. Measurement appendix

### Flow `layoutFlow`

- Script: `.code-audit/measurements/bench_flow_layout.mjs` + `bench_flow_layout_runner.ts`  
- Raw: `flow_layout_bench.json`  
- Sizes 4/8/12/16，warmup 1，reps 5；正确性：节点数 + `flowLayoutQuality` 字段存在  
- Summary medians (ms): **2.3 / 65.1 / 234.9 / 51.4**  
- Caveat: Node 环境 ≠ 浏览器主线程；图形状为链+单回流，不是全部真实草稿分布。

### ER `layout_er`

- Script: `bench_er_layout.py`  
- Raw: `er_layout_bench.json`  
- effort=0.35，**time_limit=2s**（安全封顶），parallel=False，_retry=False  
- Medians (ms): **111 / 849 / 1513 / 2353**  
- Caveat: 封顶使经验复杂度偏向「贴预算」；未含 matplotlib 出图与 web 完整 `layout_budget`。

### Not tested

生产流量、Docker skill 沙箱、完整 render worker PNG、LLM、浏览器 long-task、并发 admit 压测。

## 6. Trend and baseline

本审计为 `.code-audit/` **首次基线**。后续对比请固定：commit、bench 脚本、输入形状、机器负载说明。

| Bucket | Count |
|---|---|
| confirmed findings | 5 |
| new/suspected | 1 |
| static triage leads (not findings) | 232 |

## 7. Limitations

- 动态测量仅覆盖两条布局热路径的合成输入。  
- 未做 React/浏览器性能与内存取证。  
- 未授权、未连接生产库。  
- usecase/sequence 引擎复杂度主要依赖静态 triage，**不得当作已确认性能事故**。  
- 经验复杂度在 ER 上受 `time_limit` 截断，解释时需与理论字段分开阅读。

## 8. Recommended next actions（需你批准后才改业务代码）

| Priority | Action | Kind |
|---|---|---|
| 1 | Flow：核心候选已干净则跳过 n≤12 广搜；`routeBetween` 坐标 Map | **已修复**（vitest 69 通过；bench n12 235ms→~10ms） |
| 2 | E-R 退火占 render 名额 | **仍为接受风险**（未改算法；有预算与容量） |
| 3 | Keep-alive：隐藏时停 autosave，离开时 flush 一次 | **已部分缓解**（未卸载组件；堆内存仍建议日后 DevTools 看） |
| 4 | Skill 评审改 `installed_package` | **已修复** |
| 5 | 边标签大常数枚举 | 未改（impact low；随 1 间接受益） |

---

用户批准「可以」后已落地上述修复；E-R 布局成本按审计结论保留为接受风险。
