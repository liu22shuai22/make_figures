"""Draft edit operations shared by the agent loop and changeset replay."""
from __future__ import annotations

import copy
import hashlib
import json
from types import ModuleType

from .base import Applied, OpError

MAX_CHANGESET_OPS = 40
_MODULES: dict[str, ModuleType] | None = None


def _modules() -> dict[str, ModuleType]:
    global _MODULES
    if _MODULES is None:
        from ..plugins import ops_modules
        loaded = ops_modules()
        if not loaded:
            from . import er, flow, sequence, usecase
            loaded = {"flow": flow, "er": er, "usecase": usecase, "sequence": sequence}
        _MODULES = loaded
    return _MODULES


def module(kind: str) -> ModuleType:
    found = _modules().get(kind)
    if found is None:
        raise OpError("这种图还不支持助手多步编辑")
    return found


def __getattr__(name: str):
    if name == "MODULES":
        return _modules()
    raise AttributeError(name)


def draft_version(spec) -> str:
    return hashlib.sha256(json.dumps(spec, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode()).hexdigest()


def apply(kind: str, spec: dict, name: str, args) -> Applied:
    entry = module(kind).OPS.get(name)
    if entry is None:
        raise OpError(f"未知操作 {name}")
    if not isinstance(args, dict):
        raise OpError("参数必须是对象")
    return entry[0](spec, args)


def changeset(records: list[tuple[str, Applied]]) -> list[dict]:
    """Number ops and link each one to the earlier ops that created what it touches."""
    out: list[dict] = []
    creator: dict[str, str] = {}
    for index, (name, applied) in enumerate(records, 1):
        key = f"op{index}"
        depends = sorted({creator[ref] for ref in applied.refs if ref in creator}, key=lambda k: int(k[2:]))
        out.append({"id": key, "op": name, "args": applied.args, "zh": applied.zh, "en": applied.en,
                    "dependsOn": depends})
        for ref in applied.creates:
            creator[ref] = key
    return out


def replay(kind: str, spec: dict, ops: list[dict]) -> dict:
    """Apply recorded ops to a copy of spec; the result must pass full validation."""
    if not isinstance(ops, list) or not 1 <= len(ops) <= MAX_CHANGESET_OPS:
        raise OpError("没有可应用的修改")
    working = copy.deepcopy(spec)
    for item in ops:
        if not isinstance(item, dict):
            raise OpError("修改记录格式无效")
        apply(kind, working, str(item.get("op") or ""), item.get("args"))
    module(kind).validate(working)
    return working
