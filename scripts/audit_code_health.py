#!/usr/bin/env python3
"""Guardrails: shared limits stay aligned; optional vulture pass on assistant/."""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PY_LIMITS = ROOT / "assistant" / "limits.py"
TS_LIMITS = ROOT / "frontend" / "src" / "limits.ts"

# Keys that must match exactly between Python and TypeScript
PAIRED_KEYS = (
    "DESCRIBE_TEXT_MAX",
    "ASSISTANT_MESSAGE_MAX",
    "ASSISTANT_CLIENT_HISTORY_TEXT_MAX",
    "ASSISTANT_EXECUTION_RECORDS_MAX",
    "SKILL_MD_BYTES_MAX",
    "SKILL_ZIP_BYTES_MAX",
)


def parse_constants(path: Path) -> dict[str, int]:
    text = path.read_text(encoding="utf-8")
    found: dict[str, int] = {}
    for name, value in re.findall(
        r"^(?:export\s+const\s+)?([A-Z][A-Z0-9_]+)\s*=\s*([\d_]+)\s*$",
        text,
        re.M,
    ):
        found[name] = int(value.replace("_", ""))
    return found


def check_limits_sync() -> list[str]:
    py = parse_constants(PY_LIMITS)
    ts = parse_constants(TS_LIMITS)
    errors: list[str] = []
    for key in PAIRED_KEYS:
        if key not in py:
            errors.append(f"missing {key} in {PY_LIMITS.relative_to(ROOT)}")
            continue
        if key not in ts:
            errors.append(f"missing {key} in {TS_LIMITS.relative_to(ROOT)}")
            continue
        if py[key] != ts[key]:
            errors.append(f"{key}: backend {py[key]} != frontend {ts[key]}")
    return errors


def run_vulture() -> int:
    try:
        proc = subprocess.run(
            [
                sys.executable,
                "-m",
                "vulture",
                str(ROOT / "assistant"),
                str(ROOT / "api.py"),
                str(ROOT / "auth.py"),
                "--min-confidence",
                "90",
            ],
            cwd=ROOT,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
    except FileNotFoundError:
        print("vulture not installed; skip dead-code scan (pip install vulture)", file=sys.stderr)
        return 0
    if proc.stdout.strip():
        print(proc.stdout.strip())
    if proc.returncode != 0 and proc.stderr:
        print(proc.stderr.strip(), file=sys.stderr)
    return proc.returncode


def main() -> int:
    errors = check_limits_sync()
    if errors:
        print("Limit sync check failed:", file=sys.stderr)
        for item in errors:
            print(f"  - {item}", file=sys.stderr)
        return 1
    print("Limit sync OK (assistant/limits.py ↔ frontend/src/limits.ts)")

    run_vulture()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())