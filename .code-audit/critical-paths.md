# Critical Paths

Commit: `9c5a9ea3c4a3fa02a48a5282fcd835167bc94d3d`

## CP-1 — E-R generate → render

1. UI: describe / import → `POST /api/generate` (LLM, model admit).
2. Spec validated (`validate_web_spec`): ≤24 entities, ≤40 relations, ≤12 attrs/name, label ≤24 chars.
3. `POST /api/render` → `admit(render)` → subprocess `render_in_worker`.
4. `normalize_spec` → `er_layout_budget(model)` → `render_spec` → `layout_overview` → `layout_er` (anneal, time-budgeted) → matplotlib PNG/SVG/PDF.
5. Response: overview + per-entity images + `layoutQuality`.

**Size variables:** `n`=entities, `m`=relations, `a`=relation attrs, effort/time_limit from budget.  
**Business constraints:** render concurrency default 2; layout wall budgets 3–10s search + layout_budget 20–38s total worker envelope.

## CP-2 — Flowchart edit / layout (client)

1. `FlowWorkbench` edits `FlowSpec` (≤32 nodes, ≤64 edges).
2. `layoutFlow` evaluates multiple `buildFlow` strategies; for non-simple graphs with `nodes.length ≤ 12`, expands port/strategy search.
3. Each candidate routes edges via A* (`routeBetween`) with `crossingCost` against prior routes; label placement enumerates offset×fraction candidates.
4. SVG preview updates; generate uses `POST /api/generate-flow` for LLM only (layout stays client-side).

**Size variables:** `n` nodes, `m` edges, `L` label count, grid size from port Xs/Ys.  
**Constraint:** multi-candidate expansion intentionally gated at `n ≤ 12`.

## CP-3 — Use-case / sequence render

Same worker pattern as ER via `render_usecase_in_worker` / `render_sequence_in_worker`. Layout cost lives in respective generators (static_scan dense in `usecase_generator.py`).

## CP-4 — Assistant skill review

1. `POST /api/assistant/turn` → `select_skill` → `list_skills(owner)` (JSON parse all rows ≤20).
2. Review path `_execute_review_skill` → **second** `list_skills(owner, details=True)` to load instructions.
3. LLM chat with draft + instructions; stream deltas; `record_usage`.

**Size variables:** skill count `k≤20`, draft JSON size, LLM latency (external).  
**SQL:** single `SELECT ... WHERE owner=?` per list call — not N+1; redundant full-list parse is application-level.

## CP-5 — Papers CRUD

`paper_store`: list metadata (`length(body)` not full body), get/update by `(owner,id)`, create with count cap. Indexed by `owner, updated_at`. Cross-layer: REST → one SQL statement per op.

## CP-6 — SPA keep-alive shell

`main.tsx` keeps Welcome, App (diagram workbench), FlowWorkbench, PapersWorkbench, AiAssistant mounted behind `hidden`. Draft autosave (`useWorkbenchDraft`, 400ms debounce) remains subscribed while App stays mounted after first visit.

## Cross-layer SQL notes

| Path | Observed SQL behavior |
|---|---|
| Papers list/get/save | Parameterized owner filters; no looped queries |
| Skills list/install | One fetchall per list; install count+upsert |
| Auth session | Token primary lookup |
| Usage report | Channel aggregate select + optional older sum |
| Admission | BEGIN IMMEDIATE lease/rate bookkeeping |

**N+1:** not observed in audited SQLite accessors. Assistant skill review does **double list** (2× full owner scan), not per-row queries.
