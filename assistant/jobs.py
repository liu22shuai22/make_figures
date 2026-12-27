"""In-process assistant jobs: long skills run off the request thread."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextvars import ContextVar
from threading import Event, Lock
import json
import time

from request_limits import BusyError
from request_scope import RequestScope, current_scope

from . import job_store

JOB_SECONDS = 600
JOB_CALLS = 60
ACCOUNT_JOBS = 2
current_job = ContextVar("assistant_job", default=None)

_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="assist-job")
_live: dict[str, dict] = {}
_lock = Lock()


def wants_job(message: str, *, surface: str, diagram_kind: str, spec, authenticated: bool) -> str | None:
    if not authenticated:
        return None
    from .skill_store import select_skill
    from .types import TurnContext
    skill = select_skill(TurnContext(
        message=message or "",
        surface=surface if surface in ("welcome", "workbench") else "welcome",
        diagram_kind=diagram_kind or "er",
        spec=spec if isinstance(spec, dict) else None,
        authenticated=True,
    ))
    if not skill:
        return None
    if skill.get("mode") != "agent" and not isinstance(spec, dict):
        return None
    return "skill.agent" if skill.get("mode") == "agent" else "skill.review"


def _launch(owner: str, job_id: str, runner, request: dict) -> dict:
    scope = current_scope.get()
    live = {
        "cancel": Event(),
        "username": owner,
        "store": dict(scope.store) if scope else {"active_id": None, "providers": []},
        "events": [],
    }
    with _lock:
        _live[job_id] = live
    job_store.update(owner, job_id, status="running", progress={"text": "正在后台处理…"})
    _pool.submit(_run, owner, job_id, runner, request)
    return job_store.get(owner, job_id)


def start(owner: str, *, session_id: str | None, kind: str, request: dict, runner) -> dict:
    if job_store.active_count(owner) >= ACCOUNT_JOBS:
        raise BusyError("后台任务正在处理中，请稍后重试")
    job = job_store.create(owner, session_id=session_id, kind=kind, request=request)
    return _launch(owner, job["id"], runner, request)


def _run(owner: str, job_id: str, runner, request: dict) -> None:
    live = _live.get(job_id) or {}
    scope = RequestScope(owner)
    scope.store = live.get("store") or {"active_id": None, "providers": []}
    scope.cancelled = live.get("cancel") or Event()
    scope_marker = current_scope.set(scope)
    job_marker = current_job.set(job_id)
    try:
        if scope.cancelled.is_set():
            job_store.update(owner, job_id, status="stopped", progress={"text": "已停止"})
            return
        result = runner(request)
        if scope.cancelled.is_set():
            job_store.update(owner, job_id, status="stopped", progress={"text": "已停止"}, result=result if isinstance(result, dict) else None)
            return
        job_store.update(owner, job_id, status="done", progress={"text": "已完成"}, result=result if isinstance(result, dict) else {"result": result})
    except Exception:
        job_store.update(owner, job_id, status="error", progress={"text": "后台任务失败"})
    finally:
        current_job.reset(job_marker)
        current_scope.reset(scope_marker)
        with _lock:
            current = _live.get(job_id)
            if current is live:
                _live.pop(job_id, None)


def stop(owner: str, job_id: str) -> dict | None:
    job = job_store.get(owner, job_id)
    if job is None:
        return None
    live = _live.get(job_id)
    if live:
        live["cancel"].set()
    if job["status"] in {"queued", "running"}:
        return job_store.update(owner, job_id, status="stopped", progress={"text": "已停止"})
    return job


def resume(owner: str, job_id: str, runner) -> dict | None:
    job = job_store.get(owner, job_id)
    if job is None:
        return None
    if job["status"] not in {"interrupted", "stopped", "error"}:
        return job
    deadline = time.time() + 2
    while job_id in _live and time.time() < deadline:
        time.sleep(0.05)
    if job_id in _live:
        raise BusyError("后台任务正在处理中，请稍后重试")
    if job_store.active_count(owner) >= ACCOUNT_JOBS:
        raise BusyError("后台任务正在处理中，请稍后重试")
    return _launch(owner, job_id, runner, job["request"])


def publish(job_id: str, event: dict) -> None:
    live = _live.get(job_id)
    if live is not None:
        live["events"].append(event)
        live["events"] = live["events"][-200:]


def snapshot(owner: str, job_id: str) -> dict | None:
    job = job_store.get(owner, job_id)
    if job is None:
        return None
    live = _live.get(job_id) or {}
    return {**job, "events": list(live.get("events") or [])}


def public_job(job: dict) -> dict:
    return {
        "id": job["id"],
        "session_id": job["session_id"],
        "kind": job["kind"],
        "status": job["status"],
        "created": job["created"],
        "updated": job["updated"],
        "progress": job["progress"],
        "result": job["result"],
    }


def stream_payload(owner: str, job_id: str, seq: int = 0) -> dict | None:
    job = snapshot(owner, job_id)
    if job is None:
        return None
    events = []
    if job.get("session_id"):
        from .session_store import events as session_events
        log = session_events(owner, job["session_id"]) or []
        events = [item for item in log if int(item.get("seq") or 0) > seq]
    return {"job": public_job(job), "events": events, "live": job.get("events") or []}
