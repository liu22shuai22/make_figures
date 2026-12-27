"""Background tick: due schedules become assistant jobs."""
from __future__ import annotations

import json
import logging
import threading
import time

from request_limits import BusyError
from request_scope import RequestScope, current_scope

logger = logging.getLogger(__name__)

_INTERVAL = 60
_started = False
_lock = threading.Lock()


def start() -> None:
    global _started
    with _lock:
        if _started:
            return
        _started = True
    thread = threading.Thread(target=_loop, name="assist-schedule", daemon=True)
    thread.start()


def _loop() -> None:
    while True:
        time.sleep(_INTERVAL)
        try:
            tick()
        except Exception:
            logger.exception("Scheduled task tick failed")


def tick() -> None:
    from . import schedule_store
    while True:
        due = schedule_store.claim_due()
        if due is None:
            return
        try:
            _fire(due)
        except Exception as error:
            logger.warning("Schedule %s failed: %s", due.get("id"), error)
            schedule_store.record_run(due["id"], status="error", error=str(error)[:240])


def _fire(schedule: dict) -> None:
    from . import draft_store, job_store, schedule_store, session_store
    from .jobs import start

    owner = schedule["owner"]
    try:
        store = json.loads(schedule.get("providers_json") or "{}")
    except json.JSONDecodeError:
        store = {"active_id": None, "providers": []}
    if not isinstance(store, dict) or not store.get("providers"):
        schedule_store.record_run(schedule["id"], status="skipped", error="未保存模型渠道，请打开助手或 API 平台后重新保存定时任务")
        return

    draft = draft_store.get(owner)
    if not draft or not isinstance(draft.get("spec"), dict):
        schedule_store.record_run(schedule["id"], status="skipped", error="没有已同步的云端草稿")
        return

    from .skill_store import installed_package
    package = installed_package(owner, schedule["skill_id"])
    if package is None or package.mode != "review":
        schedule_store.record_run(schedule["id"], status="skipped", error="审查 Skill 未启用")
        return
    if package.diagram_kind and package.diagram_kind != draft["kind"]:
        schedule_store.record_run(
            schedule["id"],
            status="skipped",
            error=f"草稿是 {draft['kind']} 图，与 Skill 图种不一致",
        )
        return

    if job_store.active_count(owner) >= 1:
        schedule_store.record_run(schedule["id"], status="skipped", error="该账号已有后台任务在跑")
        return

    session_id = None
    if session_store.save_enabled(owner):
        session = session_store.create(
            owner,
            title=f"定时：{schedule['title']}",
            kind=draft["kind"],
            surface="workbench",
        )
        session_id = session["id"]

    request = {
        "owner": owner,
        "schedule_id": schedule["id"],
        "body": {
            "message": f"/skill {schedule['skill_id']}",
            "surface": "workbench",
            "locale": "zh",
            "diagram_kind": draft["kind"],
            "spec": draft["spec"],
            "session_id": session_id,
            "thinking": False,
            "thinking_budget": "medium",
        },
    }
    scope = RequestScope(username=owner, store=dict(store))
    marker = current_scope.set(scope)
    try:
        from api import _job_runner

        job = start(owner, session_id=session_id, kind="skill.review", request=request, runner=_job_runner)
        schedule_store.record_run(schedule["id"], status="ok", job_id=job["id"])
    except BusyError:
        schedule_store.record_run(schedule["id"], status="skipped", error="后台任务忙，下次再试")
    finally:
        current_scope.reset(marker)

