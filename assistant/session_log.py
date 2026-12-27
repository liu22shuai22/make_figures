"""Turn-scoped session logging and context rebuilt from the event log."""
from __future__ import annotations

from contextvars import ContextVar
import hashlib
import json

from . import session_store
from .limits import (
    ASSISTANT_HISTORY_TURNS_LIMIT,
    ASSISTANT_SESSION_HISTORY_TEXT_MAX,
    ASSISTANT_SESSION_HISTORY_TURNS_LIMIT,
)

current = ContextVar("assistant_session_log", default=None)
_HISTORY_TEXT = ASSISTANT_SESSION_HISTORY_TEXT_MAX
_HISTORY_LIMIT = ASSISTANT_SESSION_HISTORY_TURNS_LIMIT
_SUMMARY_AFTER = 10
_KEEP_RECENT = ASSISTANT_HISTORY_TURNS_LIMIT


def emit(kind: str, payload: dict | None = None) -> None:
    log = current.get()
    if log is None:
        return
    log.add(kind, payload or {})


class SessionLog:
    def __init__(self, owner: str, session_id: str):
        self.owner = owner
        self.session_id = session_id

    def add(self, kind: str, payload: dict) -> None:
        try:
            session_store.append(self.owner, self.session_id, [(kind, payload)])
        except (KeyError, ValueError, OSError):
            return


def draft_ref(spec, kind: str) -> dict:
    if not isinstance(spec, dict):
        return {"kind": kind, "present": False}
    title = str(spec.get("title") or spec.get("system") or "")[:80]
    counts = {}
    for key in ("entities", "relations", "actors", "useCases", "participants", "messages", "nodes", "edges"):
        value = spec.get(key)
        if isinstance(value, list):
            counts[key] = len(value)
    raw = json.dumps(spec, ensure_ascii=False, sort_keys=True, default=str)
    return {
        "kind": kind,
        "present": True,
        "title": title,
        "counts": counts,
        "digest": hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16],
    }


def history_from_events(events: list[dict]) -> list[dict[str, str]]:
    summary = ""
    through = 0
    for item in events:
        if item["type"] == "summary":
            summary = str(item["payload"].get("text") or "").strip()
            through = int(item["payload"].get("through_seq") or item["seq"])
    out: list[dict[str, str]] = []
    if summary:
        out.append({"role": "bot", "text": summary[:_HISTORY_TEXT]})
    for item in events:
        if item["seq"] <= through:
            continue
        if item["type"] == "user_message":
            text = str(item["payload"].get("text") or "").strip()
            if text:
                out.append({"role": "user", "text": text[:_HISTORY_TEXT]})
        elif item["type"] == "model_output" and item["payload"].get("visible"):
            text = str(item["payload"].get("text") or "").strip()
            if text:
                row = {"role": "bot", "text": text[:_HISTORY_TEXT]}
                band = str(item["payload"].get("band") or "").strip()
                if band:
                    row["band"] = band
                out.append(row)
    return out[-_HISTORY_LIMIT:]


def restore_view(events: list[dict]) -> dict:
    messages = []
    pending = None
    plan = None
    for item in events:
        payload = item["payload"]
        if item["type"] == "user_message":
            messages.append({"role": "user", "text": str(payload.get("text") or ""), "seq": item["seq"]})
        elif item["type"] == "model_output" and payload.get("visible"):
            messages.append({
                "role": "bot",
                "text": str(payload.get("text") or ""),
                "band": payload.get("band"),
                "seq": item["seq"],
            })
        elif item["type"] == "plan":
            plan = payload.get("items")
        elif item["type"] == "changeset_proposed":
            pending = payload
        elif item["type"] in {"changeset_confirmed", "changeset_rejected", "applied"}:
            pending = None
    return {"messages": messages, "changeset": pending, "plan": plan}


def maybe_summarize(owner: str, session_id: str) -> None:
    log = session_store.events(owner, session_id) or []
    history = []
    last_summary = 0
    for item in log:
        if item["type"] == "summary":
            last_summary = item["seq"]
            history = []
        elif item["seq"] > last_summary and item["type"] == "user_message":
            history.append(("user", str(item["payload"].get("text") or "")))
        elif item["seq"] > last_summary and item["type"] == "model_output" and item["payload"].get("visible"):
            history.append(("bot", str(item["payload"].get("text") or "")))
    if len(history) <= _SUMMARY_AFTER:
        return
    older = history[:-_KEEP_RECENT]
    bits = []
    for role, text in older:
        cleaned = " ".join(text.split())
        if cleaned:
            bits.append(("用户：" if role == "user" else "助手：") + cleaned[:80])
    if not bits:
        return
    through = 0
    seen = 0
    target = len(older)
    for item in log:
        if item["seq"] <= last_summary:
            continue
        if item["type"] == "user_message" or (item["type"] == "model_output" and item["payload"].get("visible")):
            seen += 1
            through = item["seq"]
            if seen >= target:
                break
    session_store.append(owner, session_id, [("summary", {
        "text": "此前对话摘要：" + "；".join(bits)[:700],
        "through_seq": through,
    })])


def model_requests(events: list[dict]) -> list[dict]:
    return [item["payload"] for item in events if item["type"] == "model_request"]
