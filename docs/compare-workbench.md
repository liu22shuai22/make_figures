# 四图对照（Compare）

一段业务需求 → 提取**共享业务定义** → 分别生成 E-R / 用例 / 时序 / 流程图预览 → 可选**跨图一致性审查** → 按需「应用」到对应工作台草稿。

入口：任意工作台顶栏 **「四图对照」**（`CompareKindTrigger`），与当前图种无关。

## 能做什么

- **共享业务定义**（`BusinessModel`）：模型从同一段描述里抽出 `roles` / `objects` / `steps` / `branches`，供四种生成共用术语与步骤口径。
- **分列生成**：勾选要生成的图种后一次运行；E-R / 用例 / 时序会走服务端出图，流程图为浏览器 SVG 预览。
- **需求不变时重试**：描述文字未改则沿用已提取的业务定义，不必重复调用 `generate-business`。
- **跨图审查**（可选）：在至少两张图都有文本预览后，调用只读审查，按 `conflict` / `missing` / `uncertain` 列出发现，并附证据行号（可点「查看生成依据」对照共享定义）。
- **应用草稿**：确认后只替换**当前图种**的工作台草稿、描述与（服务端图种的）排版结果；其他图种与对照层里的缓存互不影响。

## API

| 路由 | 作用 |
| --- | --- |
| `POST /api/generate-business` | 仅提取共享业务定义 JSON |
| `POST /api/generate` / `generate-usecase` / `generate-sequence` / `generate-flow` | 请求体可带 `business`；后端把 `shared_context` 追加到模型提示，**不改写用户原文 `text`** |
| `POST /api/generate-compare-review` | 正文为 `text` + `review`（`business` + 各图 `diagrams` 行文本）；返回 `findings[]` |

实现见 `business_model.py`、`compare_review.py`；前端编排见 `compareGenerate.ts`、`ComparePanel.tsx`。

## 当前边界

- 对照层是独立浮层，关闭后不自动写工作台；必须点某一格的「应用」。
- 审查是只读模型调用，不修改任何草稿；引用必须逐字来自需求原文。
- 共享定义是生成辅助，冲突时仍以原文为准；审查提示里也区分图种职责（E-R / 用例 / 时序 / 流程各管什么）。
- 流程图在对照里仍为本地布局；应用后进入流程工作台，与单独生成流程图相同。

## 反馈时请附

脱敏需求原文、是否改过描述后重试、各图是否同一轮生成、审查结果截图。若报「业务定义无效」，附 `generate-business` 返回或面板里「查看生成依据」展开内容。

## 复现

```powershell
npm --prefix frontend test -- --run compare
py -3 -m unittest tests.test_backend_routes.BackendRouteTests.test_compare_context_and_original_text_are_separate -v
```