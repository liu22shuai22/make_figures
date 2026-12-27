"""Credentials and identity scoped to a single HTTP request."""
from contextvars import ContextVar
from dataclasses import dataclass, field
from threading import Event

@dataclass
class RequestScope:
    username: str | None
    store: dict = field(default_factory=lambda: {"active_id": None, "providers": []})
    endpoints: dict = field(default_factory=dict)
    model_depth: int = 0
    cancelled: Event = field(default_factory=Event)
    thinking: bool = False
    thinking_budget: str = "medium"

current_scope: ContextVar[RequestScope | None] = ContextVar("semantic_sand_request", default=None)
