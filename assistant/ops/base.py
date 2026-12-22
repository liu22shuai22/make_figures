"""Types shared by every diagram's edit operations."""
from __future__ import annotations

from dataclasses import dataclass, field


class OpError(ValueError):
    pass


@dataclass
class Applied:
    args: dict
    zh: str
    en: str
    creates: set[str] = field(default_factory=set)
    refs: set[str] = field(default_factory=set)


def text(value, limit: int, what: str, *, allow_empty: bool = False) -> str:
    if not isinstance(value, str):
        raise OpError(f"{what}必须是文字")
    out = value.strip()
    if not out and not allow_empty:
        raise OpError(f"{what}不能为空")
    if len(out) > limit or any(ord(ch) < 32 for ch in out):
        raise OpError(f"{what}最多 {limit} 字且不能含控制字符")
    return out
