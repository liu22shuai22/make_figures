"""Channel capability table: tools, thinking parameters, context window."""
from __future__ import annotations

from urllib.parse import urlsplit

ROLES = ("main", "route", "summary", "review")
THINKING_LEVELS = ("low", "medium", "high")
_BUDGET = {"low": 1024, "medium": 4096, "high": 8192}


def _text(value) -> str:
    return str(value).strip() if value is not None else ""


def _host(base_url: str) -> str:
    try:
        return (urlsplit(base_url).hostname or "").lower()
    except ValueError:
        return ""


def capabilities(entry: dict | None) -> dict:
    """Return the capability row for one saved channel."""
    if not isinstance(entry, dict):
        return {
            "supports_tools": True,
            "supports_thinking": False,
            "thinking_params": [],
            "thinking_style": "",
            "thinking_default_on": False,
            "context_window": 32000,
        }
    kind = _text(entry.get("kind") or "openai").lower()
    model = _text(entry.get("model")).lower()
    host = _host(_text(entry.get("base_url")))
    window = 32000
    if any(token in model for token in ("128k", "gpt-4o", "claude", "deepseek", "qwen", "glm-4")):
        window = 128000
    if "1m" in model or "million" in model:
        window = 1000000

    style = ""
    params: list[str] = []
    default_on = False

    if kind == "anthropic" and any(token in model for token in (
        "claude-3-7", "claude-sonnet-4", "claude-opus-4", "claude-haiku-4", "thinking",
    )):
        style = "anthropic"
        params = ["thinking", "budget_tokens"]
    elif any(token in model for token in ("o1-", "o1", "o3-", "o3", "o4-mini", "gpt-5")) and "gpt-4" not in model and "deepseek" not in model:
        style = "reasoning_effort"
        params = ["reasoning_effort"]
        default_on = True
    elif "siliconflow" in host or "dashscope" in host or "bigmodel" in host:
        if any(token in model for token in (
            "deepseek", "qwen3", "qwq", "glm-4.5", "glm-4.6", "glm-5", "thinking", "reasoner", "r1",
        )):
            style = "enable_thinking"
            params = ["enable_thinking", "thinking_budget"]
            default_on = "v4.1-flash" in model or "reasoner" in model or "r1" in model or "qwq" in model
    elif "api.deepseek.com" in host or model in {"deepseek-chat", "deepseek-reasoner"} or model.startswith("deepseek-"):
        style = "deepseek"
        params = ["thinking"]
        default_on = "reasoner" in model or "r1" in model
    elif any(token in model for token in (
        "reasoner", "thinking", "qwq", "-r1", "r1-", "qwen3", "glm-4.5", "glm-4.6",
    )):
        style = "enable_thinking"
        params = ["enable_thinking", "thinking_budget"]
        default_on = "reasoner" in model or "qwq" in model or "-r1" in model

    return {
        "supports_tools": True,
        "supports_thinking": bool(style),
        "thinking_params": params,
        "thinking_style": style,
        "thinking_default_on": default_on,
        "context_window": window,
    }


def normalize_level(value) -> str:
    level = _text(value).lower()
    return level if level in THINKING_LEVELS else "medium"


def apply_thinking(body: dict, entry: dict | None, *, enabled: bool, level: str = "medium") -> dict:
    """Mutate a provider request body. Thinking stays off unless enabled is true."""
    caps = capabilities(entry)
    style = caps["thinking_style"]
    level = normalize_level(level)
    budget = _BUDGET[level]
    if not caps["supports_thinking"]:
        if caps["thinking_default_on"] or (
            _text((entry or {}).get("base_url")).rstrip("/") == "https://api.siliconflow.cn/v1"
            and _text((entry or {}).get("model")) == "deepseek-ai/DeepSeek-V4.1-Flash"
        ):
            body["enable_thinking"] = False
        return body
    if not enabled:
        if style == "enable_thinking" or caps["thinking_default_on"]:
            body["enable_thinking"] = False
        elif style == "deepseek":
            body["thinking"] = {"type": "disabled"}
        return body
    if style == "enable_thinking":
        body["enable_thinking"] = True
        body["thinking_budget"] = budget
    elif style == "deepseek":
        body["thinking"] = {"type": "enabled"}
    elif style == "reasoning_effort":
        body["reasoning_effort"] = level
    elif style == "anthropic":
        body["thinking"] = {"type": "enabled", "budget_tokens": budget}
        body["max_tokens"] = max(int(body.get("max_tokens") or 4096), budget + 1024)
    return body


def thinking_enabled() -> bool:
    from request_scope import current_scope
    scope = current_scope.get()
    return bool(scope and getattr(scope, "thinking", False))


def thinking_level() -> str:
    from request_scope import current_scope
    scope = current_scope.get()
    return normalize_level(getattr(scope, "thinking_budget", "medium") if scope else "medium")
