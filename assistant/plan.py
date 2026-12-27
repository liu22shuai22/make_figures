"""Turn plan items for the edit agent. No draft mutation."""
from __future__ import annotations

STATUSES = ("pending", "done", "cancelled")
MAX_ITEMS = 12
MAX_TEXT = 80


class PlanError(ValueError):
    pass


def read_items(raw) -> list[dict]:
    if not isinstance(raw, list) or not raw:
        raise PlanError("计划至少要有一条")
    if len(raw) > MAX_ITEMS:
        raise PlanError(f"计划最多 {MAX_ITEMS} 条")
    items = []
    seen = set()
    for index, entry in enumerate(raw, 1):
        if isinstance(entry, str):
            text, status, key = entry, "pending", str(index)
        elif isinstance(entry, dict):
            text = entry.get("text")
            status = str(entry.get("status") or "pending")
            key = str(entry.get("id") or index)
        else:
            raise PlanError("计划条目必须是文字或对象")
        if not isinstance(text, str):
            raise PlanError("计划条目必须是文字")
        text = text.strip()
        if not text or len(text) > MAX_TEXT or any(ord(ch) < 32 for ch in text):
            raise PlanError(f"计划条目须为 1–{MAX_TEXT} 字")
        if status not in STATUSES:
            raise PlanError("计划状态只能是 pending、done 或 cancelled")
        if key in seen:
            raise PlanError("计划条目 id 不能重复")
        seen.add(key)
        items.append({"id": key, "text": text, "status": status})
    return items
