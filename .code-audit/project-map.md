# Project Map — Semantic Sand (`make_figures`)

**Commit:** `9c5a9ea3c4a3fa02a48a5282fcd835167bc94d3d` (main)  
**Audit date:** 2026-12-12  
**Scope:** product application code (API, generators, assistant, frontend). Skill bundle `ai-code-intelligence-auditor-v1.1/` treated as tooling, not product surface.

## Stack

| Layer | Tech |
|---|---|
| Backend | FastAPI + Uvicorn (`api.py`, `start_backend.py`) |
| Frontend | React 18 + TypeScript + Vite (`frontend/`) |
| Diagram engines | Matplotlib-based generators (`er_generator.py`, `usecase_generator.py`, `sequence_generator.py`, `flow_generator.py`) + client `flowLayout.ts` |
| Auth / usage / papers / skills | SQLite files beside process (`auth`, `token_usage`, `assistant/paper_store`, `assistant/skill_store`) |
| Admission | `request_limits.py` (leases + rates + in-process semaphores) |
| Assistant | `assistant/` registry, streaming, skills, Docker sandbox image under `docker/assistant-sandbox/` |
| LLM | User-configured channels (`llm.local.json` / API platform); SiliconFlow etc. |

## Frontend modules

```
frontend/src/
  main.tsx                 # route shell; keep-alive via hidden=
  Welcome.tsx              # landing
  App.tsx                  # E-R / use-case / sequence workbench
  FlowWorkbench.tsx        # flowchart workbench (client layout)
  PapersWorkbench.tsx      # papers CRUD UI
  components/AiAssistant*  # assistant plane
  flowLayout.ts            # orthogonal routing + multi-candidate layout
  hooks/useWorkbenchDraft  # localStorage draft autosave
  ApiPlatform / AuthPage / TokenUsage
```

Routing is pathname-based (no React Router). `WORKBENCH` / `FLOW` / `PAPERS` / `HOME` stay mounted after first visit using `hidden={route !== ...}` so drafts survive navigation.

## Backend modules

```
api.py                     # HTTP surface, worker subprocess for render
er_generator.py            # normalize + anneal layout + matplotlib draw
layout_budget.py           # web effort/time_limit caps by graph size
er_web_spec.py             # WEB_MAX_ENTITIES=24, WEB_MAX_RELATIONS=40
usecase_generator.py / sequence_generator.py / flow_generator.py
auth.py / token_usage.py / request_limits.py / request_scope.py
assistant/
  paper_store.py, skill_store.py, streaming, skill_review/agent/apply
docker/assistant-sandbox/  # skill script isolation
```

## Data stores (SQLite)

| Store | Path pattern | Key tables / access |
|---|---|---|
| Auth | `auth` DB beside app | `users`, `sessions`, `email_codes` — keyed by username/token |
| Usage | `token_usage` DB | `daily_usage_by_channel` — aggregates by day/channel |
| Papers | assistant papers DB | `papers(owner,id)` + index `papers_owner_updated` |
| Skills | assistant skills DB | `skills(owner,id)` PK; package JSON blob; ≤20 / owner |
| Admission | `service-limits.sqlite3` | `leases`, `rates` |

No ORM; raw `sqlite3` with short-lived connections. Queries observed are owner-scoped single-statement reads/writes (no ORM N+1 pattern).

## External / process boundaries

- **Render:** API admits render slot → spawns `sys.executable` worker running `render_*_in_worker` → returns base64 images.
- **Generate:** LLM via configured provider; model concurrency limited (`MODEL_CAPACITY`, default 4).
- **Assistant turn:** tool registry + optional skill select/execute; assistant admit capacity 1.
- **Skill scripts:** Docker sandbox (when configured); not dynamically exercised in this audit.

## Call relationship (simplified)

```
Browser (Vite /api proxy → :8000)
  ├─ Auth / providers / usage
  ├─ POST /api/generate*  → LLM → JSON spec
  ├─ POST /api/render*    → admit(render) → subprocess → layout_* → matplotlib
  ├─ POST /api/assistant/turn → select_skill / tools → LLM / paper_store / skill_store
  └─ Papers / skills REST → SQLite

Client flowchart edits
  └─ layoutFlow(flowLayout.ts) locally (no server layout)
```
