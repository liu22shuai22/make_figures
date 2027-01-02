<div align="center">

<img src="docs/images/logo.svg" width="72" height="72" alt="Semantic Sand" />

# Semantic Sand

**Turn natural language into editable structure**

A self-hostable workbench for E-R, UML use-case, sequence, and flowchart diagrams: describe a system → generate a draft → refine the layout → export images.

[Testing feedback](docs/testing-feedback.md) · [Assistant guide](docs/assistant-user-guide.md) · [Docs index](docs/README.md)

[Screenshots](#screenshots) · [Features](#features) · [Capabilities](#capabilities) · [Quick start](#quick-start) · [Deploy](#deploy) · [Docs](#docs) · [License](#license)

[![CI](https://github.com/liu22shuai22/make_figures/actions/workflows/ci.yml/badge.svg)](https://github.com/liu22shuai22/make_figures/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/liu22shuai22/make_figures?label=release)](https://github.com/liu22shuai22/make_figures/releases/latest)
[![Stars](https://img.shields.io/github/stars/liu22shuai22/make_figures?style=flat)](https://github.com/liu22shuai22/make_figures/stargazers)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Rust](https://img.shields.io/badge/Rust-stable-000000?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app/)

<br />

<img src="docs/images/welcome.jpg" width="920" alt="Semantic Sand welcome page" />

</div>

---

## About

Semantic Sand is a self-hosted diagram workbench: describe a system or scenario in natural language, generate an editable E-R / use-case / sequence / flowchart draft, adjust the model (and drag the layout for E-R / use-case / sequence) in the browser, then export images and JSON.

It includes multi-provider model channels, per-account token usage, and the Semantic Sand assistant (Q&A, structure checks, confirm-before-apply draft edits). Protocol headers, browser storage keys, and provider export bundles use the Semantic Sand name (`X-Semantic-Sand-Providers`, `semantic-sand-*`).

> [!NOTE]
> - Use your own lawfully obtained upstream API keys and follow each provider’s terms and local regulations.
> - This project targets self-hosting and teaching / R&D by default. If you expose it on the public internet, you are responsible for filing, HTTPS, content, and privacy compliance.

---

## Screenshots

UI data comes from a local demo environment; channel and usage numbers vary by account. Click an image for a larger view.

| Welcome | E-R workbench |
| :---: | :---: |
| <img src="docs/images/welcome.jpg" width="420" alt="Welcome page" /> | <img src="docs/images/workbench-er.png" width="420" alt="E-R workbench" /> |
| Brand landing with diagram-kind entry points | Kind switch, sample load, form edit, and canvas tools |

| Use case | Sequence |
| :---: | :---: |
| <img src="docs/images/workbench-usecase.png" width="420" alt="Use-case workbench" /> | <img src="docs/images/workbench-sequence.png" width="420" alt="Sequence workbench" /> |
| Actors, use cases, include·extend | Participants, messages, and sequence preview |

| API platform | Token usage |
| :---: | :---: |
| <img src="docs/images/api-platform.png" width="420" alt="API platform" /> | <img src="docs/images/token-usage.png" width="420" alt="Token usage" /> |
| Channel presets, get-key links, and wiring | Per-account token ledger and breakdowns |

---

## Features

- Natural-language generation of E-R, UML use-case, sequence, and flowchart drafts
- **四图对照 (Compare)**: one brief → shared business definition → generate previews for all four kinds side by side → optional cross-diagram consistency review → apply one kind to the workbench ([compare-workbench.md](docs/compare-workbench.md))
- Visual editing of entities / relations / actors / use cases / include·extend·generalization / participants·messages / flow nodes·links
- Auto layout with drag fine-tuning on E-R / use-case / sequence; flowcharts use browser-side orthogonal routing (SVG preview)
- Spec JSON import/export; layout pins can be kept with E-R / use-case / sequence drafts
- Multi-provider channels (SiliconFlow, DeepSeek, TokenMore, New API, Ollama, and more); the API platform can open vendor sites to obtain keys
- Account login and email verification codes; per-account token usage
- Semantic Sand assistant: rename, attribute add/remove, cardinality suggestions, use-case links and nodes, and confirmed multi-step flowchart edits
- Installable Skills: read-only E-R / use-case / sequence / flowchart review packs, per-account install and toggle; findings show as issue cards with jump-to-object
- After login, workbench drafts auto-save in the browser (`localStorage`); refresh restores the spec and layout, then re-renders the preview (flowchart drafts use a separate key)

The welcome page supports Chinese / English / Japanese and light / dark themes.

---

## Capabilities

| Area | What you can do |
| --- | --- |
| Diagrams | Generate E-R / use-case / sequence / flowchart drafts from text; **Compare** panel for multi-kind previews; retry and recover on failure |
| Editing | Form-based specs; drag layout (E-R / use-case / sequence); import/export JSON; flowchart SVG/PNG/PDF export in the browser |
| Model channels | Import OpenAI-compatible / Anthropic channels in the API platform; probe gateways and list models |
| Usage | Per-account token ledger and breakdowns (retries and continuations counted) |
| Assistant | FAQ, review entry points, guarded knowledge; confirmable rename / attributes / cardinality / use-case links and nodes; installable read-only review Skills |
| Deploy | Local SQLite; Nginx HTTPS reverse-proxy example; configurable fonts and concurrency |

### Stack

| Layer | Tech |
| --- | --- |
| Frontend | React 18 · TypeScript · Vite |
| Backend | FastAPI · Uvicorn · Matplotlib · NetworkX |
| Desktop | Tauri 2 window; API calls go to the hosted server |
| Data | Local SQLite (accounts / usage / admission; not committed) |

---

## Quick start

You need **Python 3.11+**, **Node.js 18+**, and a working LLM API (SiliconFlow, DeepSeek, or another OpenAI-compatible channel).

### 1. Backend

```bash
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
python start_backend.py
```

Backend default: `http://127.0.0.1:8000`.

On Windows, if `python` does nothing, it is often a Microsoft Store stub. Prefer:

```bash
py -3 -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
py -3 start_backend.py
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. In development, `/api` proxies to backend port `8000`. The dev server listens on `127.0.0.1`; if the port is busy, stop the old Vite / `node` process first.

### 3. Desktop (optional)

The desktop app is the same UI in a Tauri window. It calls the hosted server at `http://121.199.255.109` for login, registration, and rendering. Development needs **Rust**, the Windows **MSVC Build Tools**, and network access to that server. It does not start the local Python API.

```bash
cd frontend && npm install && cd ..
cd desktop && npm install
npm run dev
```

Windows users can install the desktop app from [GitHub Releases](https://github.com/liu22shuai22/make_figures/releases/latest). To build the installer yourself, follow [desktop/README.md](desktop/README.md). Recipients do not need Python or Node. They install, register or sign in against the server, then add their own model key in **API 平台**.

### 4. First use

1. Register / sign in  
2. Open the **API platform**, import and enable your model channel (use **Get key** to open the vendor site)  
3. Return to the workbench, describe the system, and generate  

Web channels stay in this browser (never enter the repo). By default keys are remembered for about 7 days; the API platform can switch to this-tab-only or do-not-save. Optional CLI config lives in local `llm.local.json` (gitignored) and is independent of web channels.

### 5. Smoke checks

```bash
python -m unittest discover -s tests -v
python scripts/smoke_api.py
npm.cmd --prefix frontend run build
```

CI (`.github/workflows/ci.yml`) runs the same backend tests, API smoke check, and frontend build on push / PR. It also typechecks the desktop shell with `cargo check`. It does not build the Windows installer.

---

## Deploy

For production, prefer **HTTPS** + a reverse proxy + a writable data directory. See [`deploy/nginx-https.example.conf`](deploy/nginx-https.example.conf) (static `frontend/dist`, `/api` to local `8000`, larger header buffers for channel headers).

```bash
cd frontend && npm run build
# Point Nginx root at dist; keep the backend running via start_backend.py --no-reload
# Direct uvicorn stays on 1 process unless you pass --workers
```

Notes:

- Model egress must be public HTTPS:443; private networks and insecure redirects are rejected  
- In mainland China, domain access usually needs ICP filing; unfiled domains may be blocked—use an IP for self-test, or an overseas node / Tunnel  
- Chart fonts: [`fonts/README.md`](fonts/README.md) and [`deploy/install-fonts.sh`](deploy/install-fonts.sh)  
- Concurrency and rate limits: `SEMANTIC_SAND_WORKERS` / `SEMANTIC_SAND_MODEL_CONCURRENCY` / `SEMANTIC_SAND_RENDER_CONCURRENCY` / `SEMANTIC_SAND_BUSY_WAIT`, see [Configuration](#configuration)  

---

## Docs

| Doc | Contents |
| --- | --- |
| [Docs index](docs/README.md) | Full map: user guides, layout notes, and archived stage write-ups |
| [Assistant user guide](docs/assistant-user-guide.md) | Rename / attributes / use-case edit examples and acceptance checklist |
| [Assistant Skills](docs/assistant-skills.md) | Review-pack install, SKILL.md import, source binding, and object jump |
| [Testing feedback](docs/testing-feedback.md) | Issue categories and recommended test scope |
| [Flowchart workbench](docs/flowchart-workbench.md) | Flow generate / edit / local layout bounds (Chinese) |
| [Compare / 四图对照](docs/compare-workbench.md) | Shared business model, multi-diagram generate and review (Chinese) |
| [Fonts](fonts/README.md) | Local fonts vs online drag consistency |
| [Desktop](desktop/README.md) | Tauri dev shell, Windows installer, app-data directory, and logs |

Layout benchmarks, Motif notes, and landed stage records live under [`docs/`](docs/README.md).

Please use the [9 Issue templates](https://github.com/liu22shuai22/make_figures/issues/new/choose) for feedback. Report security issues via a [private Security Advisory](SECURITY.md)—do not open a public Issue.

> Many linked docs under `docs/` are still written in Chinese. The README is English for GitHub visitors; translate individual docs as needed.

---

## Configuration

| File / directory | Purpose |
| --- | --- |
| `llm.local.json` | Local CLI model config (gitignored) |
| `smtp.local.json` | SMTP for registration codes (gitignored) |
| `smtp.local.example.json` | SMTP template |
| `auth.sqlite3` | Accounts and sessions (gitignored) |
| `token-usage.sqlite3` / `user-usage/` | Usage stats (gitignored) |
| `service-limits.sqlite3` | Same-host concurrency admission (gitignored) |
| `assistant-sessions.sqlite3` | Assistant sessions, events, and step summaries for traces API (gitignored) |
| `assistant-skills.sqlite3` | Per-account Skills installs (gitignored) |
| `discovery-survey.sqlite3` | Optional welcome “how did you find us” aggregates when `SEMANTIC_SAND_DISCOVERY_COLLECT=1` (gitignored) |
| `SEMANTIC_SAND_WORKERS` | API process count for `start_backend.py` and the Docker image; default 2, max 4 |
| `SEMANTIC_SAND_MODEL_CONCURRENCY` | Global model jobs across those processes; default 8, max 16 |
| `SEMANTIC_SAND_RENDER_CONCURRENCY` | Global render jobs across those processes; default 4, max 16 |
| `SEMANTIC_SAND_BUSY_WAIT` | Seconds to wait for a free model or render slot; default 8, max 30 |

```bash
cp smtp.local.example.json smtp.local.json
```

**Discovery survey (optional):** Set `SEMANTIC_SAND_DISCOVERY_COLLECT=1` on the API host to accept anonymous channel picks from the welcome page (`POST /api/discovery`). Default is off; the browser still uses `localStorage` only to hide the popup. Summaries: `python -c "from discovery_survey import read_totals; print(read_totals())"` (only when collection is enabled).

**Web channels:** Import in the API platform; keys stay in this browser per account (default ~7 days; optional this-tab-only or do-not-save). Requests carry `X-Semantic-Sand-Providers` to the backend with request-level isolation. Export packages locally in the browser (optional plaintext key). Render requests do not send model keys.

**Egress:** Public HTTPS:443 with certificate verification. If system DNS returns a `198.18/15` proxy virtual address, resolution falls back through Cloudflare HTTPS DNS.

**Concurrency:** `start_backend.py` and the Docker image default to 2 API processes (`SEMANTIC_SAND_WORKERS`, max 4). Defaults are 8 model jobs and 4 render jobs globally across those processes, and 4 concurrent model or render jobs per account so the four diagram kinds can generate together. Probe stays at 1 concurrent job per account. When those slots are full, the request waits up to `SEMANTIC_SAND_BUSY_WAIT` seconds (default 8) for a free slot. Rate limits include model 30/min, render 60/min, assistant 60/min; still-busy or over-limit responses return 429. Assistant model routing may fall back to rules when busy; confirm-style edit tools still return 429 when busy. The published desktop app talks to the hosted server and does not start a local sidecar.

**Use-case diagrams:** Cyclic `extend` is unsupported (product limit); ordinary multi-level extend chains work.

**Regression:**

```bash
python -m unittest discover -s tests -v
npm --prefix frontend test
node frontend/scripts/check-assistant-rename.cjs
node frontend/scripts/check-assistant-attribute.cjs
node frontend/scripts/check-assistant-link.cjs
node frontend/scripts/check-assistant-review.cjs
node frontend/scripts/check-assistant-source.cjs
```

E-R / use-case layout benchmarks (run from the repo root):

```bash
python -X utf8 benchmark_usecase.py --baseline benchmarks/usecase_baseline.json --output usecase_report.json
python -X utf8 benchmark_er.py --baseline benchmarks/er_baseline.json --output er_report.json
python -X utf8 benchmark_render_phases.py
```

E-R baseline metrics and report-only policy: [Layout benchmarks](docs/er-layout-benchmark.md).  
Four Motif families, fallback bounds, and stage-6 comparisons: [Motif layout](docs/er-motifs.md).  
Independent variation set: `python -X utf8 benchmark_er_generalization.py` (22 fixed cases, no external model calls; writes `benchmarks/er_generalization.json` with reproducible specs).  
Aspect / reinsert / reference leaves / unseen set: [E-R auto-layout follow-ups](docs/er-auto-layout.md) (`benchmark_er_aspect.py`, `benchmark_er_reinsert.py`, `benchmark_er_reference_leaves.py`, `benchmark_er_unseen.py`). The balanced skeleton experiment is kept but **not enabled by default**.  
Only create the E-R baseline with `python -X utf8 benchmark_er.py` (writes `benchmarks/er_baseline.json`); everyday regression uses the compare commands above and keeps the original baseline.  
E-R layout JSON round-trip: `node frontend/scripts/check-er-layout-roundtrip.cjs`.

Web / E-R tiered budgets, conflict re-search, and use-case conflict render gates: [Stage-2 layout notes](docs/archive/layout-stage2.md) (`layout_budget.py` / `layout_quality.py`). Use-case graphs proven non-planar are the one exception to the gate: they render with clean crossings only, reported as `layout.unavoidableCrossings`; overlaps, lines through shapes, hidden labels and ambiguous lines are still refused.

Generate APIs add read-only `acceptance` (structure, explicit omissions, confirmations) without an extra model call; fields, optional semantic review, and bounds: [Spec acceptance](docs/spec-acceptance.md) (`spec_acceptance.py`).

Workbench acceptance cards, re-review entry, layout conflict counts, and failed-preview retention: [Stage-4 UI wiring](docs/archive/layout-stage4.md).

Local acceptance checks: `python -X utf8 -m unittest tests.test_spec_acceptance -q`; UI data checks: `node frontend/scripts/check-generation-feedback.cjs`. How to report layout vs spec issues: [Testing feedback](docs/testing-feedback.md). Local checks do not call external models and are not a substitute for real model or browser acceptance.

Layout, acceptance, and **ER Motifs (stages 1–6)** are landed, with later auto-layout candidates and workbench phase-2 acceptance. Overview: [stages handbook](docs/archive/chatgpt-execution-layout-and-motifs.md). Motifs: [Motif layout](docs/er-motifs.md). Follow-up candidates: [E-R auto-layout follow-ups](docs/er-auto-layout.md). Stop-generation / draft restore: [Workbench phase-2 acceptance](docs/archive/workbench-phase2.md).

---

## Repository layout

```
.
├── LICENSE / NOTICE       # Apache-2.0 and attribution
├── api.py                 # FastAPI entry
├── er_generator.py        # E-R generation and layout
├── er_motifs.py           # E-R Motif detection and candidates
├── er_aspect.py           # Aspect candidates and branch experiments
├── er_skeleton.py         # Balanced-skeleton experiment (off by default)
├── usecase_generator.py   # Use-case generation and layout
├── usecase_anneal.py      # Straight-line layout for non-planar use-case graphs
├── usecase_reroute.py     # Column layout and path search for planar shared use cases
├── sequence_generator.py  # Sequence generation and layout
├── flow_generator.py      # Flowchart generation from text
├── layout_budget.py       # Web/E-R layout budget tiers
├── layout_quality.py      # layoutQuality field normalization
├── spec_acceptance.py     # Post-generate local spec acceptance
├── benchmark_er.py        # E-R layout benchmark
├── llm_providers.py       # Model channels
├── assistant/             # Semantic Sand execution plane
├── deploy/                # HTTPS reverse-proxy examples
├── docs/                  # Guides, screenshots; archive/ = landed stage notes
├── examples/              # Sample specs
├── benchmarks/            # E-R / use-case baselines and reports
├── tests/                 # Regression (includes flow fixtures)
└── frontend/              # Vite + React workbench (+ FlowWorkbench)
```

### Common commands

| Command | Description |
| --- | --- |
| `python start_backend.py` | Start backend (`--no-reload` / `--workers` available; on Windows use `py -3`) |
| `cd frontend && npm run dev` | Frontend dev server on `127.0.0.1:5173` |
| `cd frontend && npm run build` | Typecheck and build |
| `cd frontend && npm test` | Frontend Vitest (draft parse / acceptance feedback, locale file checks, etc.) |
| `cd frontend && npm run locales:types` | Regenerate `src/locales/appCopy.types.ts` after editing `locales/en/app.json` or `app.schema.json` |
| `python scripts/check_all.py` | Local maintenance bundle: backend tests + Vitest + draft/layout checks |
| `python scripts/check_all.py --full` | Above, plus frontend build and API smoke (closer to CI) |
| `python scripts/smoke_api.py` | Briefly start the API and check `/api/fonts` |
| `node frontend/scripts/check-assistant-*.cjs` | Assistant draft / Skills / local-draft checks |
| `python -m unittest discover -s tests -v` | Backend regression (including Skills) |

### UI copy and languages

UI languages: **zh** (Simplified), **zh-Hant** (Traditional, derived from zh at runtime), **ja**, **en**.

All interface text lives in `frontend/src/locales/<lang>/{app,welcome}.json`; components read it through `useLocale()` (`app.xxx`, `welcome.xxx`) and never hard-code Chinese or English.

- `zh` and `en` must define the same keys. Traditional Chinese is derived from `zh` at runtime; `ja` is an overlay in `locales/ja/*.json` — anything missing there falls back to English.
- Text with variables is a template (`{name}`, `{n, plural, =1{…} other{…}}`, `{flag, select, true{…} other{…}}`). Declare its parameters in `locales/app.schema.json`; use `\{` `\}` for literal braces.
- To add or change copy: edit the JSON, run `cd frontend && npm run locales:types`, then `npm test`. The tests fail on missing keys, undeclared placeholders, unknown `ja` keys, or a stale generated type.

The Semantic Sand assistant turn API accepts the same four locales (`POST /api/assistant/turn` `locale`). Fixed replies (FAQ, gates, tool messages) pick copy via `assistant/locale_util.py`; model-facing brief/review prompts include a reply-language instruction. `zh-Hant` converts Simplified fixed copy with `zhconv`. Command examples in the Chinese guide still work as rule patterns; UI language mainly affects assistant reply language, not which Chinese edit commands are recognized.

Dependabot opens weekly PRs for Python / frontend npm (and monthly for GitHub Actions). Review and merge when CI is green.

---

## License

This project is released under the [Apache License 2.0](LICENSE). Copyright and attribution: [NOTICE](NOTICE).

Third-party provider icons remain under their original licenses; see `frontend/src/assets/providers/LOBE_ICONS_LICENSE`.

---

## Test History

CI unit-test counts over recent `main` pushes ([Actions](https://github.com/liu22shuai22/make_figures/actions/workflows/ci.yml)). Charts fill in after the next successful CI run with metrics.

<div align="center">

<a href="https://buildstats.io/liu22shuai22/make_figures/backend_tests">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://buildstats.io/liu22shuai22/make_figures/backend_tests.svg?theme=dark&w=600" />
    <img alt="Backend unit test count history" src="https://buildstats.io/liu22shuai22/make_figures/backend_tests.svg?w=600" width="600" />
  </picture>
</a>

<br />

<a href="https://buildstats.io/liu22shuai22/make_figures/frontend_tests">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://buildstats.io/liu22shuai22/make_figures/frontend_tests.svg?theme=dark&w=600" />
    <img alt="Frontend unit test count history" src="https://buildstats.io/liu22shuai22/make_figures/frontend_tests.svg?w=600" width="600" />
  </picture>
</a>

</div>

---

## Star History

<div align="center">

<a href="https://star-history.com/#liu22shuai22/make_figures&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=liu22shuai22/make_figures&type=Date&theme=dark" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=liu22shuai22/make_figures&type=Date" width="600" />
  </picture>
</a>

</div>

---

<div align="center">

### Thank you for using Semantic Sand

If this project is helpful to you, welcome to give us a ⭐ Star!

[Docs](docs/README.md) · [Issues](https://github.com/liu22shuai22/make_figures/issues/new/choose) · [Latest Release](https://github.com/liu22shuai22/make_figures/releases/latest)

<br />

Built with ❤️ by [liu22shuai22](https://github.com/liu22shuai22)

</div>
