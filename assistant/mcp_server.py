"""MCP Streamable HTTP surface: inspect and propose against the cloud draft."""
from __future__ import annotations

import json

from . import api_tokens, draft_store, ops

PROTOCOL = "2025-03-26"
SERVER = {"name": "semantic-sand", "version": "0.3.0"}


def _tools(kind: str | None) -> list[dict]:
    tools = [
        {"name": "draft.inspect", "description": "查看当前云端草稿。外部修改会先记在工作副本上。",
         "inputSchema": {"type": "object", "properties": {}}},
        {"name": "draft.pending", "description": "查看是否已有待网页确认的修改。",
         "inputSchema": {"type": "object", "properties": {}}},
        {"name": "draft.discard", "description": "丢掉尚未在网页确认的外部修改。",
         "inputSchema": {"type": "object", "properties": {}}},
    ]
    kinds = [kind] if kind in draft_store.KINDS else list(draft_store.KINDS)
    for item in kinds:
        module = ops.module(item)
        for name, (_, description, properties, required) in module.OPS.items():
            tools.append({
                "name": f"{item}.{name}",
                "description": f"{description} 结果需在网页确认后才会写入。",
                "inputSchema": {"type": "object", "properties": properties, "required": required},
            })
    return tools


def _text(payload, *, error: bool = False) -> dict:
    text = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
    return {"content": [{"type": "text", "text": text}], "isError": error}


def _call(owner: str, name: str, args: dict) -> dict:
    args = args if isinstance(args, dict) else {}
    try:
        if name == "draft.inspect":
            return _text(draft_store.inspect_view(owner))
        if name == "draft.pending":
            change = draft_store.pending(owner)
            return _text({"pending": bool(change), "changeset": change})
        if name == "draft.discard":
            draft_store.clear_pending(owner)
            return _text({"ok": True, "pending": False})
        if "." not in name:
            return _text(f"没有工具 {name}", error=True)
        kind, op = name.split(".", 1)
        if kind not in draft_store.KINDS:
            return _text(f"没有工具 {name}", error=True)
        return _text(draft_store.propose(owner, kind, op, args))
    except (ops.OpError, ValueError) as error:
        return _text(str(error), error=True)


def handle(owner: str, message: dict) -> tuple[int, dict | None]:
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
        return 400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    method = message.get("method")
    msg_id = message.get("id")
    params = message.get("params") if isinstance(message.get("params"), dict) else {}
    if msg_id is None:
        return 202, None
    if method == "initialize":
        return 200, {"jsonrpc": "2.0", "id": msg_id, "result": {
            "protocolVersion": PROTOCOL,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": SERVER,
        }}
    if method == "ping":
        return 200, {"jsonrpc": "2.0", "id": msg_id, "result": {}}
    if method == "tools/list":
        row = draft_store.get(owner)
        return 200, {"jsonrpc": "2.0", "id": msg_id, "result": {"tools": _tools(None if row is None else row["kind"])}}
    if method == "tools/call":
        name = str(params.get("name") or "")
        return 200, {"jsonrpc": "2.0", "id": msg_id, "result": _call(owner, name, params.get("arguments") or {})}
    return 200, {"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}


def account(authorization: str | None) -> str | None:
    token = ""
    if authorization and authorization.startswith("Bearer "):
        token = authorization[len("Bearer "):].strip()
    return api_tokens.username(token)
