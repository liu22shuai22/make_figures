"""Cooperative per-turn budget; credentials never enter this state."""
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from threading import Event
from time import monotonic


class TurnStopped(Exception):
    def __init__(self, reason):
        self.reason = reason
        super().__init__(reason)


@dataclass
class TurnBudget:
    deadline: float = field(default_factory=lambda: monotonic() + 60)
    max_model_calls: int = 12
    model_calls: int = 0
    cancelled: Event = field(default_factory=Event)

    def remaining(self):
        if self.cancelled.is_set():
            raise TurnStopped("cancelled")
        value = self.deadline - monotonic()
        if value <= 0:
            raise TurnStopped("deadline")
        return value

    def model_timeout(self, requested):
        remaining = self.remaining()
        if self.model_calls >= self.max_model_calls:
            raise TurnStopped("model_limit")
        self.model_calls += 1
        return min(requested, remaining)


current_budget = ContextVar("assistant_budget", default=None)


@contextmanager
def turn_budget(seconds=60, max_model_calls=12):
    from request_scope import current_scope
    existing = current_budget.get()
    scope = current_scope.get()
    budget = existing or TurnBudget(
        deadline=monotonic() + seconds,
        max_model_calls=max_model_calls,
        cancelled=scope.cancelled if scope else Event(),
    )
    marker = current_budget.set(budget)
    try:
        yield budget
    finally:
        current_budget.reset(marker)


def check_budget():
    budget = current_budget.get()
    if budget:
        budget.remaining()


def io_timeout(requested):
    budget = current_budget.get()
    return min(requested, budget.remaining()) if budget else requested


def read_payload(response, limit):
    """Read chunks under the shared deadline, including slow/trickling bodies."""
    budget = current_budget.get()
    if budget is None:
        return response.read(limit + 1)
    chunks, total = [], 0
    while total <= limit:
        remaining = budget.remaining()
        sock = getattr(getattr(getattr(response, 'fp', None), 'raw', None), '_sock', None)
        if sock:
            sock.settimeout(remaining)
        chunk = response.read1(min(65536, limit + 1 - total))
        budget.remaining()
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
    return b''.join(chunks)
