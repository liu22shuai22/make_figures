"""Provider-neutral chat with tool calling.

Transcript items use one neutral shape and are converted per provider:
  {"role": "user", "content": str}
  {"role": "assistant", "content": str, "tool_calls": [ToolCall], "reasoning": str}
  {"role": "tool", "id": str, "name": str, "content": str}
Channels that reject native tools fall back to a one-JSON-object-per-reply protocol.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from uuid import uuid4

from request_limits import model_admitted

_NO_NATIVE_TOOLS: set[tuple[str, str]] = set()


@dataclass
class ToolCall:
    id: str
    name: str
    args: dict


@dataclass
class ModelTurn:
    text: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    reasoning: str = ""
    thinking_blocks: list = field(default_factory=list)

    def as_message(self) -> dict:
        return {
            "role": "assistant",
            "content": self.text,
            "tool_calls": self.tool_calls,
            "reasoning": self.reasoning,
            "thinking_blocks": self.thinking_blocks,
        }


def chat_with_tools(messages: list[dict], tools: list[dict], *, system: str, timeout: float = 40, role: str = "main") -> ModelTurn:
    """tools: [{"name", "description", "parameters"}] with JSON Schema parameters."""
    from er_generator import LLMError, llm_settings
    from llm_capabilities import thinking_enabled
    from llm_providers import apply_active_to_environ

    from .plugins import run_hooks
    run_hooks("before_model", messages=messages, tools=tools, system=system)
    apply_active_to_environ()
    provider, model, key, base_url = llm_settings(role=role)
    if thinking_enabled():
        timeout = max(timeout, 80)
    channel = (base_url, model)
    turn = None
    if channel not in _NO_NATIVE_TOOLS:
        try:
            turn = _native(messages, tools, system, provider, model, key, base_url, timeout=timeout)
        except LLMError as error:
            if "HTTP 400" not in str(error) and "HTTP 422" not in str(error):
                raise
            _NO_NATIVE_TOOLS.add(channel)
    if turn is None:
        turn = _json_protocol(messages, tools, system, provider, model, key, base_url, timeout)
    from .plugins import run_hooks
    run_hooks("after_model", turn=turn, provider=provider, model=model, tools=tools, messages=len(messages))
    return turn


def _usage(provider, model, base_url):
    from token_usage import record_usage

    def tracked(usage):
        payload = dict(usage or {})
        payload.setdefault("provider", provider)
        payload.setdefault("model", model)
        payload.setdefault("base_url", base_url)
        record_usage(payload)
    return tracked


def _arguments(raw) -> dict:
    if isinstance(raw, dict):
        return raw
    try:
        value = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


_DSML_INVOKE = re.compile(
    r"<\s*[|｜]\s*DSML\s*[|｜]\s*invoke\b([^>]*)>(.*?)</\s*[|｜]\s*DSML\s*[|｜]\s*invoke\s*>",
    re.I | re.S,
)
_DSML_NAME = re.compile(r"""name\s*=\s*["']([^"']+)["']""", re.I)
_DSML_PARAM = re.compile(
    r"<\s*[|｜]\s*DSML\s*[|｜]\s*parameter\b([^>]*)>(.*?)</\s*[|｜]\s*DSML\s*[|｜]\s*parameter\s*>",
    re.I | re.S,
)
_DSML_MARKUP = re.compile(
    r"<\s*[|｜]\s*DSML\s*[|｜][^>]*>.*?</\s*[|｜]\s*DSML\s*[|｜][^>]*>|</?\s*[|｜]\s*DSML\s*[|｜][^>]*>",
    re.I | re.S,
)


def _strip_tool_markup(text: str) -> str:
    cleaned = _DSML_MARKUP.sub("", text or "")
    return re.sub(r"\n{3,}", "\n\n", cleaned).strip()


def _parse_dsml_calls(text: str, names: set[str]) -> list[ToolCall]:
    calls = []
    for attrs, body in _DSML_INVOKE.findall(text or ""):
        match = _DSML_NAME.search(attrs)
        name = match.group(1) if match else ""
        if name not in names:
            continue
        args = {}
        for param_attrs, value in _DSML_PARAM.findall(body):
            key = _DSML_NAME.search(param_attrs)
            if key:
                args[key.group(1)] = value.strip()
        if not args:
            args = _arguments(body.strip())
        calls.append(ToolCall(uuid4().hex, name, args))
    return calls


def _parse_json_tool(text: str, names: set[str]) -> tuple[list[ToolCall], str] | None:
    raw = (text or "").strip()
    if not raw.startswith("{"):
        return None
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if not isinstance(value, dict):
        return None
    if value.get("tool") in names:
        return [ToolCall(uuid4().hex, str(value["tool"]), _arguments(value.get("args")))], ""
    if isinstance(value.get("reply"), str):
        return [], value["reply"]
    return None


def _absorb_text_tools(turn: ModelTurn, tools: list[dict]) -> ModelTurn:
    names = {str(tool.get("name") or "") for tool in tools}
    if not turn.tool_calls:
        parsed = _parse_dsml_calls(turn.text, names)
        if parsed:
            turn.tool_calls = parsed
            turn.text = _strip_tool_markup(turn.text)
            return turn
        json_tool = _parse_json_tool(turn.text, names)
        if json_tool:
            turn.tool_calls, turn.text = json_tool
            return turn
    turn.text = _strip_tool_markup(turn.text)
    return turn


@model_admitted
def _native(messages, tools, system, provider, model, key, base_url, *, timeout):
    from er_generator import LLMError, SILICONFLOW_BASE_URL, _http_json
    from . import streaming

    notify = _usage(provider, model, base_url)
    if provider == "anthropic":
        url = base_url.rstrip("/") + "/v1/messages"
        anthropic_body = {"model": model, "max_tokens": 4096, "system": system, "messages": _anthropic(messages),
                          "tools": [{"name": t["name"], "description": t["description"], "input_schema": t["parameters"]}
                                    for t in tools]}
        from llm_capabilities import apply_thinking, thinking_enabled, thinking_level
        apply_thinking(
            anthropic_body,
            {"kind": "anthropic", "base_url": base_url, "model": model},
            enabled=thinking_enabled(),
            level=thinking_level(),
        )
        data = _http_json(url, {"content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01"},
                          anthropic_body,
                          timeout=timeout, on_usage=notify)
        blocks = data.get("content") if isinstance(data, dict) else None
        if not isinstance(blocks, list):
            raise LLMError("大模型接口未返回可用内容")
        turn = ModelTurn()
        for block in blocks:
            if not isinstance(block, dict):
                continue
            if block.get("type") == "text":
                turn.text += str(block.get("text") or "")
            elif block.get("type") == "thinking":
                turn.reasoning += str(block.get("thinking") or "")
                turn.thinking_blocks.append(block)
            elif block.get("type") == "tool_use":
                turn.tool_calls.append(ToolCall(str(block.get("id") or uuid4().hex), str(block.get("name") or ""),
                                                _arguments(block.get("input"))))
    else:
        endpoint = base_url.rstrip("/")
        deepseek = "api.deepseek.com" in endpoint
        from llm_capabilities import apply_thinking, thinking_enabled, thinking_level
        keep_reasoning = deepseek or thinking_enabled()
        body = {"model": model, "temperature": 0.2, "stream": False,
                "messages": [{"role": "system", "content": system}] + _openai(messages, keep_reasoning=keep_reasoning),
                "tools": [{"type": "function", "function": tool} for tool in tools], "tool_choice": "auto"}
        apply_thinking(
            body,
            {"kind": "openai", "base_url": endpoint, "model": model},
            enabled=thinking_enabled(),
            level=thinking_level(),
        )
        if endpoint == SILICONFLOW_BASE_URL and model == "deepseek-ai/DeepSeek-V4.1-Flash" and "enable_thinking" not in body:
            body["enable_thinking"] = False
        data = _http_json(endpoint + "/chat/completions",
                          {"content-type": "application/json", "Authorization": "Bearer " + key,
                           "Accept": "application/json"},
                          body, timeout=timeout, stream=False, on_usage=notify)
        try:
            message = data["choices"][0]["message"]
        except (KeyError, IndexError, TypeError):
            raise LLMError("大模型接口未返回可用内容") from None
        turn = ModelTurn(text=str(message.get("content") or ""), reasoning=str(message.get("reasoning_content") or ""))
        for call in message.get("tool_calls") or []:
            function = call.get("function") if isinstance(call, dict) else None
            if isinstance(function, dict):
                turn.tool_calls.append(ToolCall(str(call.get("id") or uuid4().hex), str(function.get("name") or ""),
                                                _arguments(function.get("arguments"))))
    _absorb_text_tools(turn, tools)
    if turn.reasoning:
        streaming.emit("reasoning", turn.reasoning)
    return turn


def _openai(messages, *, keep_reasoning):
    out = []
    for item in messages:
        if item["role"] == "assistant":
            row = {"role": "assistant", "content": item.get("content") or None}
            if item.get("tool_calls"):
                row["tool_calls"] = [{"id": c.id, "type": "function",
                                      "function": {"name": c.name, "arguments": json.dumps(c.args, ensure_ascii=False)}}
                                     for c in item["tool_calls"]]
            if keep_reasoning and item.get("reasoning"):
                row["reasoning_content"] = item["reasoning"]
            out.append(row)
        elif item["role"] == "tool":
            out.append({"role": "tool", "tool_call_id": item["id"], "content": item["content"]})
        else:
            out.append({"role": "user", "content": item["content"]})
    return out


def _anthropic(messages):
    out: list[dict] = []
    for item in messages:
        if item["role"] == "assistant":
            content = [block for block in item.get("thinking_blocks") or [] if isinstance(block, dict)]
            if item.get("content"):
                content.append({"type": "text", "text": item["content"]})
            content += [{"type": "tool_use", "id": c.id, "name": c.name, "input": c.args}
                        for c in item.get("tool_calls") or []]
            out.append({"role": "assistant", "content": content or [{"type": "text", "text": "…"}]})
        elif item["role"] == "tool":
            block = {"type": "tool_result", "tool_use_id": item["id"], "content": item["content"]}
            if out and out[-1]["role"] == "user" and isinstance(out[-1]["content"], list):
                out[-1]["content"].append(block)
            else:
                out.append({"role": "user", "content": [block]})
        else:
            out.append({"role": "user", "content": item["content"]})
    return out


_JSON_RULES = """
你无法直接调用函数。每次回复只输出一个 JSON 对象，不要 Markdown：
- 调用工具：{"tool": "<工具名>", "args": {...}}
- 结束并回复用户：{"reply": "给用户的话"}
可用工具："""


def _json_protocol(messages, tools, system, provider, model, key, base_url, timeout):
    from er_generator import SpecError, extract_json, llm_chat

    catalog = "\n".join(f"- {t['name']}：{t['description']} 参数 {json.dumps(t['parameters'], ensure_ascii=False)}"
                        for t in tools)
    transcript = []
    for item in messages:
        if item["role"] == "assistant":
            calls = item.get("tool_calls") or []
            text = json.dumps({"tool": calls[0].name, "args": calls[0].args}, ensure_ascii=False) if calls \
                else json.dumps({"reply": item.get("content") or ""}, ensure_ascii=False)
            transcript.append({"role": "assistant", "content": text})
        elif item["role"] == "tool":
            transcript.append({"role": "user", "content": f"工具 {item['name']} 的结果：{item['content']}"})
        else:
            transcript.append({"role": "user", "content": item["content"]})
    reply = llm_chat(transcript, provider, model, key, base_url, timeout=timeout, stream=False,
                     system_prompt=system + "\n" + _JSON_RULES + "\n" + catalog, on_usage=_usage(provider, model, base_url))
    try:
        value = extract_json(reply)
    except SpecError:
        return _absorb_text_tools(ModelTurn(text=reply.strip()), tools)
    names = {t["name"] for t in tools}
    if isinstance(value, dict) and value.get("tool") in names:
        return ModelTurn(tool_calls=[ToolCall(uuid4().hex, value["tool"], _arguments(value.get("args")))])
    if isinstance(value, dict) and isinstance(value.get("reply"), str):
        return ModelTurn(text=value["reply"])
    return _absorb_text_tools(ModelTurn(text=reply.strip()), tools)
