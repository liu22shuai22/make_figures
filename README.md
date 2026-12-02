<div align="center">

<img src="docs/images/logo.svg" width="72" height="72" alt="Semantic Sand" />

# Semantic Sand

**自然语言凝成可编辑的结构**

本机可部署的 E-R 图与 UML 用例图工作台：描述系统 → 生成规格 → 微调布局 → 导出图片。

[测试反馈](docs/testing-feedback.md) · [助手使用说明](docs/assistant-user-guide.md) · [Skills](docs/assistant-skills.md) · [执行面说明](docs/assistant-execution-plane.md)

[截图](#截图) · [功能](#功能) · [能力一览](#能力一览) · [快速开始](#快速开始) · [部署](#部署) · [文档](#文档) · [许可证](#许可证)

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)

<br />

<img src="docs/images/welcome.jpg" width="920" alt="Semantic Sand 欢迎页" />

</div>

---

## 项目说明

Semantic Sand（语义沙）是自托管的图表工作台：用自然语言描述系统或场景，生成可编辑的 E-R / 用例图规格，在浏览器里改模型、拖拽微调布局，并导出 PNG / SVG / PDF / JSON。

自带多模型渠道接入、按账号 Token 用量，以及「语义沙」助手（问答、结构检查、可确认的草稿编辑）。对外品牌为 Semantic Sand；存储键与 `X-ERFlow-Providers` 等协议字段仍保留历史名 ERFlow，以免破坏已有客户端。

> [!NOTE]
> - 请使用你自己合法取得的上游 API Key，并遵守各服务商条款与当地法规。
> - 本项目默认面向自托管与教学 / 研发场景；若对外提供公网服务，请自行完成备案、HTTPS、内容与隐私合规。

---

## 截图

界面数据来自本地演示环境，渠道与用量数字因账号而异。点击图片可查看大图。

| 欢迎页 | E-R 工作台 |
| :---: | :---: |
| <img src="docs/images/welcome.jpg" width="420" alt="欢迎页" /> | <img src="docs/images/workbench-er.png" width="420" alt="E-R 工作台" /> |
| 品牌落地与 3D 示例预览 | 描述生成、样例载入与画布工具 |

| 用例图 + 助手 | API 平台 |
| :---: | :---: |
| <img src="docs/images/workbench-usecase.png" width="420" alt="用例图工作台与助手" /> | <img src="docs/images/api-platform.png" width="420" alt="API 平台" /> |
| 用例编辑与语义沙图表助手 | 渠道预设、获取密钥与接线保存 |

<p align="center">
  <strong>Token 用量</strong><br />
  <img src="docs/images/token-usage.png" width="720" alt="Token 用量" />
</p>

---

## 功能

- 自然语言生成 E-R 与 UML 用例图规格
- 可视化编辑实体 / 联系 / 参与者 / 用例 / include·extend·泛化
- 自动排版与拖拽微调；画布比例、字体与线宽可调
- 规格 JSON 导入导出；E-R 可保存实体与联系位置
- 多模型渠道（硅基流动、DeepSeek、TokenMore、New API、Ollama 等）；API 平台可一键打开官网获取密钥
- 账号登录、邮箱验证码注册；按账号统计 Token 用量
- 语义沙助手：改名、属性增删、基数建议、用例关联与节点新增（确认后才改图）
- 可安装 Skills：E-R / 用例只读审查包，按账号安装与启停；审查结果以问题卡展示并可定位
- 登录后工作台草稿自动保存到本机（`localStorage`）；刷新可恢复规格与布局，预览会重新排版

欢迎页支持中 / 英文与浅色 / 深色主题。

---

## 能力一览

| 领域 | 你可以做什么 |
| --- | --- |
| 出图 | 从描述生成 E-R / 用例图规格，失败可重试与恢复 |
| 编辑 | 表单改规格；拖拽布局；导入导出 JSON |
| 模型渠道 | 在 API 平台导入 OpenAI 兼容 / Anthropic 等渠道，探测网关并拉取模型 |
| 用量 | 按账号查看 Token 趋势与分项（重试、续写计入） |
| 助手 | FAQ、检查入口、受控百科；可确认的改名 / 属性 / 基数 / 用例关联与节点；可安装只读审查 Skills |
| 部署 | 本机 SQLite；Nginx HTTPS 反代示例；字体与并发可配置 |

### 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 18 · TypeScript · Vite |
| 后端 | FastAPI · Uvicorn · Matplotlib · NetworkX |
| 数据 | 本地 SQLite（账号 / 用量 / 准入，不入库提交） |

---

## 快速开始

需要 **Python 3.11+**、**Node.js 18+**，以及可用的 LLM API（硅基流动、DeepSeek 或其他 OpenAI 兼容渠道）。

### 1. 后端

```bash
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
python start_backend.py
```

后端默认：`http://127.0.0.1:8000`。

Windows 上若 `python` 无输出，多用 Microsoft Store 占位程序，改用：

```bash
py -3 -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
py -3 start_backend.py
```

### 2. 前端

```bash
cd frontend
npm install
npm run dev
```

打开 `http://127.0.0.1:5173`。开发时 `/api` 代理到后端 `8000`。开发服固定监听 `127.0.0.1`；若提示端口占用，先结束旧的 Vite / `node` 再启动。

### 3. 第一次使用

1. 注册 / 登录  
2. 打开 **API 平台**，导入并接通自己的模型渠道（可用「获取密钥」跳转官网）  
3. 回到工作台描述需求并出图  

网页渠道保存在当前标签页的 `sessionStorage`，不会写入仓库。命令行可选本机 `llm.local.json`（已 gitignore），与网页渠道相互独立。

### 4. 自检

```bash
python -m unittest discover -s tests -v
python scripts/smoke_api.py
npm.cmd --prefix frontend run build
```

CI（`.github/workflows/ci.yml`）会在 push / PR 上跑同样的后端测试、API 冒烟与前端构建。

---

## 部署

生产建议：**HTTPS** + 反向代理 + 可写数据目录。示例配置见 [`deploy/nginx-https.example.conf`](deploy/nginx-https.example.conf)（静态 `frontend/dist`，`/api` 反代本机 `8000`，放大请求头缓冲以容纳渠道头）。

```bash
cd frontend && npm run build
# 将 dist 挂到 Nginx root，后端用 start_backend.py 或 uvicorn 常驻
```

要点摘要：

- 模型出站须为公网 HTTPS:443；拒绝内网与不安全重定向  
- 国内云用**域名**访问通常需 ICP 备案；未备案域名可能被拦截，可用 IP 自测或境外节点 / Tunnel  
- 图表字体见 [`fonts/README.md`](fonts/README.md) 与 [`deploy/install-fonts.sh`](deploy/install-fonts.sh)  
- 并发与限流：`ERFLOW_MODEL_CONCURRENCY` / `ERFLOW_RENDER_CONCURRENCY` 等，详见下方 [配置与运维](#配置与运维)  

---

## 文档

| 文档 | 内容 |
| --- | --- |
| [助手使用说明](docs/assistant-user-guide.md) | 改名 / 属性 / 用例编辑示例与验收清单 |
| [助手 Skills](docs/assistant-skills.md) | 审查包安装、JSON 格式、原文绑定与问题定位 |
| [执行面说明](docs/assistant-execution-plane.md) | 路由、工具、权限、运行预算与验收路径 |
| [测试反馈指引](docs/testing-feedback.md) | Issue 分类与推荐测试范围 |
| [Motif 排版说明](docs/er-motifs.md) | E-R 四族模板、兜底边界与阶段六测量 |
| [E-R 自动排版后续](docs/er-auto-layout.md) | 比例候选、再插入、叶节点收紧与实验骨架 |
| [工作台第二阶段验收](docs/workbench-phase2.md) | 导出、草稿恢复、停止生成与浏览器记录 |
| [排版基准说明](docs/er-layout-benchmark.md) | E-R baseline 口径与 `layoutQuality` |
| [规格验收说明](docs/spec-acceptance.md) | 生成后 acceptance 字段与能力边界 |
| [字体说明](fonts/README.md) | 本机字体与线上拖拽一致性 |

问题反馈请用 [9 类 Issue 模板](https://github.com/liu22shuai22/make_figures/issues/new/choose)。安全漏洞请走 [私密 Security Advisory](SECURITY.md)，不要公开发 Issue。

---

## 配置与运维

| 文件 / 目录 | 用途 |
| --- | --- |
| `llm.local.json` | 命令行本地模型配置（gitignore） |
| `smtp.local.json` | 注册验证码邮件 SMTP（gitignore） |
| `smtp.local.example.json` | SMTP 配置模板 |
| `auth.sqlite3` | 账号与会话（gitignore） |
| `token-usage.sqlite3` / `user-usage/` | 用量统计（gitignore） |
| `service-limits.sqlite3` | 同机并发准入（gitignore） |
| `assistant-traces.sqlite3` | 助手执行记录（gitignore） |
| `assistant-skills.sqlite3` | 账号 Skills 安装数据（gitignore） |

```bash
cp smtp.local.example.json smtp.local.json
```

**Web 渠道：** API 平台导入；密钥按登录账号存在标签页 `sessionStorage`。请求经 `X-Erflow-Providers` 交给后端，请求级隔离。导出在浏览器本地打包（可选明文 Key）。排版请求不发送模型密钥。

**出站：** 公网 HTTPS:443；证书校验；若系统 DNS 返回 `198.18/15` 代理虚拟地址，会经 Cloudflare HTTPS DNS 再解析。

**并发：** 默认模型任务上限 4、排版 2，每账号每类同时 1 个。速率含模型 30/分、排版 60/分、助手 60/分等；繁忙返回 429。助手模型路由忙时回退规则；确认类编辑工具忙时仍 429。

**用例图：** 不支持循环 `extend`（产品限制）；普通多级扩展链可用。

**回归：**

```bash
python -m unittest discover -s tests -v
npm --prefix frontend test
node frontend/scripts/check-assistant-rename.cjs
node frontend/scripts/check-assistant-attribute.cjs
node frontend/scripts/check-assistant-link.cjs
node frontend/scripts/check-assistant-review.cjs
node frontend/scripts/check-assistant-source.cjs
```

E-R / 用例排版基准（在仓库根目录运行）：

```bash
python -X utf8 benchmark_usecase.py --baseline benchmarks/usecase_baseline.json --output usecase_report.json
python -X utf8 benchmark_er.py --baseline benchmarks/er_baseline.json --output er_report.json
```

E-R 基线口径与 report-only 策略见 [排版基准说明](docs/er-layout-benchmark.md)。
四类 E-R Motif 自动排版、通用兜底边界及阶段六对比见 [Motif 排版说明](docs/er-motifs.md)。
独立变化场景回归：`python -X utf8 benchmark_er_generalization.py`（固定22例，无外部模型请求，输出 `benchmarks/er_generalization.json`，包含复现规格）。
比例 / 再插入 / 引用叶节点 / 未见规格集：见 [E-R 自动排版后续](docs/er-auto-layout.md)（`benchmark_er_aspect.py`、`benchmark_er_reinsert.py`、`benchmark_er_reference_leaves.py`、`benchmark_er_unseen.py`）。均衡骨架实验保留但**未默认启用**。
首次创建 E-R 基线才运行 `python -X utf8 benchmark_er.py`（默认写入 `benchmarks/er_baseline.json`）；日常回归使用上面的对比命令，保留原基线。
E-R 布局 JSON 往返：`node frontend/scripts/check-er-layout-roundtrip.cjs`。

Web / E-R 分档预算、冲突重搜与用例冲突出图门禁见 [阶段2排版说明](docs/layout-stage2.md)（`layout_budget.py` / `layout_quality.py`）。

生成接口新增只读 `acceptance`（结构、显式漏项、待确认），不额外依赖模型；字段、可选语义审查和能力边界见 [规格验收说明](docs/spec-acceptance.md)（`spec_acceptance.py`）。

工作台验收卡、重新审查入口、排版冲突计数及失败保留预览见 [阶段4页面接线与验收](docs/layout-stage4.md)。

规格验收本地回归：`python -X utf8 -m unittest tests.test_spec_acceptance -q`；页面数据检查：`node frontend/scripts/check-generation-feedback.cjs`。排版与规格问题的复现材料、验收含义见 [测试与反馈](docs/testing-feedback.md)。本地检查不调用外部模型，不等同于真实模型生成验收。

排版、验收与 **ER Motif（阶段 1–6）** 均已落地，其后还有自动排版候选与工作台第二阶段验收；总览见 [chatgpt-execution-layout-and-motifs.md](docs/chatgpt-execution-layout-and-motifs.md)。四族专用排法见 [Motif 排版说明](docs/er-motifs.md)，后续候选见 [E-R 自动排版后续](docs/er-auto-layout.md)，停止生成 / 草稿恢复见 [工作台第二阶段验收](docs/workbench-phase2.md)。

---

## 仓库结构

```
.
├── LICENSE / NOTICE       # Apache-2.0 与版权说明
├── api.py                 # FastAPI 入口
├── er_generator.py        # E-R 生成与排版
├── er_motifs.py           # E-R Motif 检测与候选排法
├── er_aspect.py           # 比例候选与分支实验
├── er_skeleton.py         # 均衡骨架实验（默认关闭）
├── usecase_generator.py   # 用例图生成与排版
├── layout_budget.py       # Web/E-R 排版分档预算
├── layout_quality.py      # layoutQuality 字段规范化
├── spec_acceptance.py     # 生成后本地规格验收
├── benchmark_er.py        # E-R 排版基准
├── llm_providers.py       # 模型渠道
├── assistant/             # 语义沙执行面
├── deploy/                # HTTPS 反代等部署示例
├── docs/                  # 使用说明与界面截图
├── examples/              # 样例规格
├── benchmarks/            # E-R / 用例基准与测量报告
├── tests/                 # 回归
└── frontend/              # Vite + React 工作台
```

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `python start_backend.py` | 启动后端（可用 `--no-reload`；Windows 可用 `py -3`） |
| `cd frontend && npm run dev` | 前端开发服 `127.0.0.1:5173` |
| `cd frontend && npm run build` | 类型检查并构建 |
| `cd frontend && npm test` | 前端 Vitest（草稿解析 / 验收反馈等） |
| `python scripts/smoke_api.py` | 短暂拉起 API 并检查 `/api/fonts` |
| `node frontend/scripts/check-assistant-*.cjs` | 助手草稿 / Skills / 本地草稿校验 |
| `python -m unittest discover -s tests -v` | 后端回归（含 Skills） |

---

## 许可证

本项目以 [Apache License 2.0](LICENSE) 发布；版权与归属见 [NOTICE](NOTICE)。

第三方渠道图标仍按其原许可证使用，见 `frontend/src/assets/providers/LOBE_ICONS_LICENSE`。

---

## Star History

<div align="center">

<a href="https://star-history.com/#liu22shuai22/make_figures&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=liu22shuai22/make_figures&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=liu22shuai22/make_figures&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=liu22shuai22/make_figures&type=Date" width="600" />
  </picture>
</a>

<br />

如果这个项目对你有帮助，欢迎 Star ⭐

</div>
