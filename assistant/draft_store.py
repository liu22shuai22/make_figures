"""Cloud copy of the workbench draft, plus MCP working copy and pending changeset."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime, timezone
import json
import sqlite3

from app_paths import data_dir

from . import ops
from .ops.base import Applied

DB_PATH = data_dir() / "assistant-drafts.sqlite3"
KINDS = frozenset({"flow", "er", "usecase", "sequence"})


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute("""CREATE TABLE IF NOT EXISTS drafts (
        owner TEXT PRIMARY KEY, kind TEXT NOT NULL, spec_json TEXT NOT NULL,
        version TEXT NOT NULL, working_json TEXT, records_json TEXT,
        pending_json TEXT, updated TEXT NOT NULL)""")
    return db


def _row(row):
    if not row:
        return None
    return {
        "owner": row[0], "kind": row[1], "spec": json.loads(row[2]), "version": row[3],
        "working": json.loads(row[4]) if row[4] else None,
        "records": json.loads(row[5]) if row[5] else [],
        "pending": json.loads(row[6]) if row[6] else None,
        "updated": row[7],
    }


def get(owner: str) -> dict | None:
    with closing(_connect()) as db:
        row = db.execute(
            "SELECT owner, kind, spec_json, version, working_json, records_json, pending_json, updated "
            "FROM drafts WHERE owner=?",
            (owner,),
        ).fetchone()
    return _row(row)


def put(owner: str, kind: str, spec: dict) -> dict:
    if kind not in KINDS:
        raise ValueError("不支持这种图")
    if not isinstance(spec, dict):
        raise ValueError("草稿格式无效")
    version = ops.draft_version(spec)
    now = _now()
    current = get(owner)
    keep_pending = bool(
        current and current["kind"] == kind and current["pending"]
        and current["pending"].get("base_version") == version
    )
    working = json.dumps(current["working"], ensure_ascii=False) if keep_pending and current["working"] else None
    records = json.dumps(current["records"], ensure_ascii=False) if keep_pending else None
    pending = json.dumps(current["pending"], ensure_ascii=False) if keep_pending else None
    with closing(_connect()) as db, db:
        db.execute(
            """INSERT INTO drafts(owner, kind, spec_json, version, working_json, records_json, pending_json, updated)
               VALUES(?,?,?,?,?,?,?,?)
               ON CONFLICT(owner) DO UPDATE SET
                 kind=excluded.kind, spec_json=excluded.spec_json, version=excluded.version,
                 working_json=excluded.working_json, records_json=excluded.records_json,
                 pending_json=excluded.pending_json, updated=excluded.updated""",
            (owner, kind, json.dumps(spec, ensure_ascii=False), version, working, records, pending, now),
        )
    return get(owner)


def pending(owner: str) -> dict | None:
    row = get(owner)
    return None if row is None else row["pending"]


def clear_pending(owner: str) -> None:
    with closing(_connect()) as db, db:
        db.execute(
            "UPDATE drafts SET working_json=NULL, records_json=NULL, pending_json=NULL, updated=? WHERE owner=?",
            (_now(), owner),
        )


def _save_work(owner: str, working: dict, records: list, pending_change: dict | None) -> None:
    with closing(_connect()) as db, db:
        db.execute(
            "UPDATE drafts SET working_json=?, records_json=?, pending_json=?, updated=? WHERE owner=?",
            (json.dumps(working, ensure_ascii=False), json.dumps(records, ensure_ascii=False),
             json.dumps(pending_change, ensure_ascii=False) if pending_change else None, _now(), owner),
        )


def inspect_view(owner: str) -> dict:
    row = get(owner)
    if row is None:
        raise ops.OpError("还没有云端草稿。请先在网页工作台打开这张图。")
    spec = row["working"] or row["spec"]
    return {
        "kind": row["kind"],
        "draft": ops.module(row["kind"]).inspect(spec),
        "pending": bool(row["pending"]),
        "rules": ops.module(row["kind"]).RULES,
    }


def propose(owner: str, kind: str, name: str, args: dict) -> dict:
    row = get(owner)
    if row is None:
        raise ops.OpError("还没有云端草稿。请先在网页工作台打开这张图。")
    if row["kind"] != kind:
        raise ops.OpError(f"当前云端草稿是{row['kind']}，不能用 {kind} 的修改工具")
    working = json.loads(json.dumps(row["working"] or row["spec"]))
    applied = ops.apply(kind, working, name, args if isinstance(args, dict) else {})
    records = list(row["records"] or [])
    records.append({
        "op": name, "args": applied.args, "zh": applied.zh, "en": applied.en,
        "creates": sorted(applied.creates), "refs": sorted(applied.refs),
    })
    pending_change = None
    valid = True
    error = ""
    try:
        ops.module(kind).validate(working)
    except ops.OpError as exc:
        valid = False
        error = str(exc)
    if valid:
        packed = [
            (item["op"], Applied(args=item["args"], zh=item["zh"], en=item["en"],
                                 creates=set(item.get("creates") or []), refs=set(item.get("refs") or [])))
            for item in records
        ]
        pending_change = {
            "type": "changeset",
            "diagram_kind": kind,
            "base_version": row["version"],
            "ops": ops.changeset(packed),
            "spec": working,
            "source": "mcp",
        }
        from .plugins import run_hooks
        pending_change = run_hooks("on_changeset", change=pending_change) or pending_change
    _save_work(owner, working, records, pending_change)
    return {
        "ok": True,
        "done": applied.zh,
        "valid": valid,
        "pending": bool(pending_change),
        "draft": ops.module(kind).inspect(working),
        **({"error": error, "hint": "草稿尚未通过校验，请继续修改。网页上还不会出现确认卡。"} if not valid else
           {"hint": "修改已记下。请到网页工作台确认后才会写入草稿。"}),
    }
