"""Cross-process admission control for bounded model and rendering work."""
from contextlib import closing, contextmanager
from hashlib import sha256
import os
from pathlib import Path
import sqlite3
import time
from uuid import uuid4
from functools import wraps
from threading import BoundedSemaphore

from app_paths import data_dir

# Read once at startup, shared by SQLite admission and the local hard ceiling.
MODEL_CAPACITY = max(1, min(16, int(os.getenv("SEMANTIC_SAND_MODEL_CONCURRENCY", "8"))))
RENDER_CAPACITY = max(1, min(16, int(os.getenv("SEMANTIC_SAND_RENDER_CONCURRENCY", "4"))))
# One account may run the four diagram kinds together. Probe stays single-flight.
PERSONAL_CAPACITY = {"model": 4, "render": 4, "probe": 1}
BUSY_WAIT_SECONDS = max(0.0, min(30.0, float(os.getenv("SEMANTIC_SAND_BUSY_WAIT", "8"))))
BUSY_WAIT_POLL = 0.2
BUSY_WAITERS = 8
model_slot = BoundedSemaphore(MODEL_CAPACITY)
wait_slot = BoundedSemaphore(BUSY_WAITERS)

DB_PATH = data_dir() / "service-limits.sqlite3"


class BusyError(Exception):
    pass


def acquire_slot(semaphore):
    """Take a local work slot, waiting briefly when the default busy wait is on."""
    wait = BUSY_WAIT_SECONDS
    if wait <= 0:
        return semaphore.acquire(blocking=False)
    return semaphore.acquire(timeout=wait)


def _reserve(owner, kind):
    capacity = {"model": MODEL_CAPACITY, "render": RENDER_CAPACITY, "probe": MODEL_CAPACITY,
                "auth": 10, "assistant": 1}[kind]
    owner = sha256(owner.encode()).hexdigest()
    now = time.time()
    ticket = uuid4().hex
    with closing(sqlite3.connect(DB_PATH, timeout=3)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS leases (id TEXT PRIMARY KEY, owner TEXT, kind TEXT, expires REAL)")
        db.execute("CREATE TABLE IF NOT EXISTS rates (owner TEXT, kind TEXT, minute INTEGER, count INTEGER, PRIMARY KEY(owner,kind,minute))")
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM leases WHERE expires < ?", (now,))
        db.execute("DELETE FROM rates WHERE minute < ?", (int(now // 60) - 2,))
        minute = int(now // 60)
        row = db.execute("SELECT count FROM rates WHERE owner=? AND kind=? AND minute=?", (owner, kind, minute)).fetchone()
        rate = {"model": 30, "render": 60, "auth": 10, "probe": 30, "assistant": 60}[kind]
        if row and row[0] >= rate:
            raise BusyError("请求过于频繁，请稍后重试")
        if kind not in {"auth", "assistant"}:
            count = db.execute("SELECT COUNT(*) FROM leases WHERE kind=?", (kind,)).fetchone()[0]
            personal = db.execute("SELECT COUNT(*) FROM leases WHERE owner=? AND kind=?", (owner, kind)).fetchone()[0]
            if personal >= PERSONAL_CAPACITY.get(kind, 1) or count >= capacity:
                raise BusyError("任务正在处理中，请稍后重试")
            db.execute("INSERT INTO leases VALUES(?,?,?,?)", (ticket, owner, kind, now + 240))
        db.execute("INSERT INTO rates VALUES(?,?,?,1) ON CONFLICT(owner,kind,minute) DO UPDATE SET count=count+1", (owner, kind, minute))
    return ticket


@contextmanager
def admit(owner, kind):
    deadline = time.monotonic() + BUSY_WAIT_SECONDS
    ticket = None
    waiting = False
    try:
        while True:
            try:
                ticket = _reserve(owner, kind)
                break
            except BusyError as error:
                # Rate limits stay immediate; only a full work slot waits for a free place.
                if str(error) != "任务正在处理中，请稍后重试" or time.monotonic() >= deadline:
                    raise
                if not waiting:
                    if not wait_slot.acquire(blocking=False):
                        raise
                    waiting = True
                time.sleep(min(BUSY_WAIT_POLL, max(0.0, deadline - time.monotonic())))
        yield
    finally:
        if waiting:
            wait_slot.release()
        if ticket and kind not in {"auth", "assistant"}:
            with closing(sqlite3.connect(DB_PATH, timeout=3)) as db, db:
                db.execute("DELETE FROM leases WHERE id=?", (ticket,))


def model_admitted(function):
    @wraps(function)
    def wrapped(*args, **kwargs):
        from assistant.runtime import current_budget
        budget = current_budget.get()
        if budget:
            kwargs["timeout"] = budget.model_timeout(kwargs.get("timeout", 180))
        from request_scope import current_scope
        scope = current_scope.get()
        if scope is None or scope.model_depth:
            return function(*args, **kwargs)
        if not scope.username:
            raise BusyError("请先登录，再调用模型")
        with admit("account:" + scope.username, "model"):
            if budget:
                kwargs["timeout"] = min(kwargs["timeout"], budget.remaining())
            if not acquire_slot(model_slot):
                raise BusyError("模型任务繁忙，请稍后重试")
            scope.model_depth += 1
            try:
                return function(*args, **kwargs)
            finally:
                scope.model_depth -= 1
                model_slot.release()
    return wrapped
