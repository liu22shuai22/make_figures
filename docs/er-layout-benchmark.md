# E-R 排版基线（阶段 1）

运行 `python -X utf8 benchmark_er.py`，默认输出 `benchmarks/er_baseline.json`。fixtures API 与用例基准一致，固定返回 `(group, id, raw_spec)`，包括已有 E-R 示例、中型与 20 实体 / 30 联系压力图，以及七类 Motif。当前规格仅支持二元与三元联系；三元联系用两个属性配置覆盖，不把不支持的四元联系当成算法失败。

阶段1基线建立时未改变算法，使用 effort=0.5 / time_limit=10 / parallel=False，小图 layout_budget=20，大图32。阶段2起 benchmark 与 Web 共用 [分档预算](layout-stage2.md)，每个案例的实际参数记录在报告的 budget 字段中；原阶段1基线不覆盖，也尚未加入 Motif 专用策略。度量调用完整 `layout_overview`（包括已有验证、压缩与兜底），字体预加载；不包含属性图绘制、编码、进程启动和 HTTP。它不是整个 Web 请求耗时，也不承诺每次都能在预算内硬截止。

## 运行与比较

```bash
python -X utf8 benchmark_er.py
python -X utf8 benchmark_er.py --baseline benchmarks/er_baseline.json --output er_report.json
python -X utf8 benchmark_er.py --repeats 3 --output er_repeated.json
python -X utf8 -m unittest discover -s tests -p test_er_benchmark.py -v
```

只有 fixtures 摘要、重复次数和 profile 相同的报告可以比较。基线比较默认报告差异，不以退化或 SpecError 作为 CI 失败；参数/文件错误仍报错。待样例覆盖与基线稳定后再讨论硬门禁。比较时不会允许输出覆盖作为输入的基线。

## 度量口径

- `overlaps`：最终图元挤压；`hits`：穿框；`crossings`：连线冲突（含现有评分器检测的重合/自冲突）。
- `labelConflicts`：已有验证器测得的标注冲突。零冲突要求以上四项已测量且全部为零，同时本次布局没有错误。
- `pen`：有可用候选评分时记录；没有可用值时为 null，不能把 null 当零。
- `seconds`：上述布局调用耗时；`SpecError` 率以全部 runs 为分母。规范化错误也记录为 SpecError，但正式 fixtures 另有合法性检查。
- summary 含全量与各组 runs / completed / 零冲突率 / SpecError 率 / 中位数 / P95；同样例测量不等于业务建模的唯一正解，也不是全局最优证明。

已有警告可能描述中间搜索候选的冲突；报告记录经过现有安全网后最终布局的结果，不把中间警告等同最终失败。

## Web 质量字段

`/api/render` 与 `/api/render-usecase` 成功响应保留原 `layout`，并增加顶层 `layoutQuality`，统一字段为 overlaps / hits / crossings / pen / labelConflicts。数据转换为普通 Python 数值，避免 numpy int64 序列化错误。

渲染校验失败、超时及渲染 HTTP 错误尽量在错误 JSON 中附上同一结构，`detail` 维持原格式。E-R 验证器明确提供的冲突计数可随错误传出；尚未排版或没有统计的字段为 null，不能伪造零冲突。中间件早期拒绝（如准入、上传大小）额外带 `X-Layout-Quality` 头，其值全为 null，不表示已做排版。

后续已落地（勿当作「仍未做」）：

- 分档预算与冲突重搜 / 用例冲突出图门禁：[layout-stage2.md](layout-stage2.md)
- 工作台冲突计数与验收卡：[layout-stage4.md](layout-stage4.md)
- Motif 专用排法：**尚未实现**；fixtures 的 `motif-*` 组目前仍走通用搜索，执行入口见 [chatgpt-execution-layout-and-motifs.md](chatgpt-execution-layout-and-motifs.md) 阶段 6
