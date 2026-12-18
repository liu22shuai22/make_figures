"""Assistant locale helpers: accept zh / zh-Hant / ja / en and pick copy."""
from __future__ import annotations

from typing import TypeAlias

from .types import Locale

SUPPORTED_LOCALES: frozenset[str] = frozenset({"zh", "zh-Hant", "ja", "en"})

# FAQ / Wikipedia language edition for a UI locale
FaqLocale: TypeAlias = Locale


def normalize_locale(locale: str | None) -> Locale:
    if locale in SUPPORTED_LOCALES:
        return locale  # type: ignore[return-value]
    return "zh"


def is_chinese(locale: Locale) -> bool:
    return locale in ("zh", "zh-Hant")


def to_hant(text: str) -> str:
    """Simplified → Traditional. Uses zhconv when installed; otherwise returns input."""
    if not text:
        return text
    try:
        from zhconv import convert

        return convert(text, "zh-hant")
    except Exception:  # noqa: BLE001
        return text


def copy(locale: Locale, zh: str, en: str, ja: str | None = None) -> str:
    """Pick user-facing text for the active UI locale."""
    if locale == "en":
        return en
    if locale == "ja":
        return ja if ja is not None else en
    if locale == "zh-Hant":
        return to_hant(zh)
    return zh


def reply_language_instruction(locale: Locale) -> str:
    """Short system-prompt line telling the model which language to write in."""
    if locale == "en":
        return "Answer in English."
    if locale == "ja":
        return "日本語で回答してください。"
    if locale == "zh-Hant":
        return "請使用繁體中文回答。"
    return "用简体中文回答。"


def wikipedia_lang(locale: Locale) -> str:
    if locale == "ja":
        return "ja"
    if locale == "en":
        return "en"
    return "zh"
