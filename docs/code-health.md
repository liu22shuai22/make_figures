# 代码健康：文件内死代码与硬编码

删掉「整个没人引用的文件」之后，还要管**文件里面**的冗余和魔法数字，否则功能和行为会悄悄漂移。

## 1. 共享上限（已落地）

助手与描述框相关的长度、条数集中在：

| 位置 | 作用 |
| --- | --- |
| `assistant/limits.py` | 后端校验、`plane` / `memory` / `session_log` / `tool_loop` |
| `frontend/src/limits.ts` | 输入 `maxLength`、发给 API 前的截断、执行记录条数 |

成对常量还包括 Skill 上传大小（`SKILL_MD_BYTES_MAX` / `SKILL_ZIP_BYTES_MAX`）。UI 可见文案应写在 `locales/*/app.json`，勿在组件里硬编码中文（样例数据可用 `flowLeaveSample.ts` 等从文案构建）。

改 limits 时，**必须**同步两端，并运行：

```bash
py -3 scripts/audit_code_health.py
```

`scripts/check_all.py` 默认会跑上面的同步检查（不装 `vulture` 时只做 limits 对齐）。

## 2. 日常怎么查

| 类型 | 做法 |
| --- | --- |
| 前端未使用局部变量 | `npm run build`（`noUnusedLocals`） |
| 前端未使用导出 | 慎用工具；大改前用 `npx knip`（需自行安装） |
| 后端疑似死函数 | `pip install vulture` 后 `py -3 scripts/audit_code_health.py` 或 `vulture assistant api.py` |
| UI 中文硬编码 | 产品文案应进 `frontend/src/locales/`；HTTP 客户端错误走 `client` + `apiClientCopy.ts`；样例/演示数据可用 `flowLeaveSample.ts` 等 |
| 后端提示硬编码 | 助手用户可见句在 `locale_util` / 工具返回；模型 prompt 在对应 `*_generator`、`business_model.py`、`compare_review.py` 或 `tools/` |

## 3. 不要动的硬编码

- 布局/字体/Win32 常量（如 `sandbox_windows.py` 里的 API 标志）
- 基准测试与 `benchmarks/*.json` 绑定的脚本
- 渠道图标文件名与 `ProviderIcon` 的映射

## 4. 建议节奏

1. 新 API 字段或助手行为 → 先加到 `assistant/limits.py`（及前端 `limits.ts` 若影响 UI）。
2. 每周或发版前跑 `py -3 scripts/check_all.py`。
3. 删掉功能时，用 `rg 符号名` 确认无引用，再删实现与测试。