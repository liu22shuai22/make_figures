"""Run the project's local maintenance checks in one command.

Default (fast): backend unit tests, frontend Vitest, and the Node draft/layout checks.
With --full: also frontend production build and API smoke (closer to CI).

Usage (from repo root):
  python scripts/check_all.py
  python scripts/check_all.py --full
  py -3 scripts/check_all.py --full
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NPM = "npm.cmd" if os.name == "nt" else "npm"

NODE_CHECKS = [
    "frontend/scripts/check-assistant-rename.cjs",
    "frontend/scripts/check-assistant-attribute.cjs",
    "frontend/scripts/check-assistant-link.cjs",
    "frontend/scripts/check-assistant-review.cjs",
    "frontend/scripts/check-assistant-source.cjs",
    "frontend/scripts/check-er-layout-roundtrip.cjs",
    "frontend/scripts/check-generation-feedback.cjs",
]


def run(title: str, command: list[str], *, cwd: Path = ROOT, env: dict[str, str] | None = None) -> None:
    print(f"\n==> {title}", flush=True)
    print(" ".join(command), flush=True)
    merged = os.environ.copy()
    if env:
        merged.update(env)
    completed = subprocess.run(command, cwd=cwd, env=merged)
    if completed.returncode != 0:
        raise SystemExit(completed.returncode)


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Semantic Sand maintenance checks")
    parser.add_argument(
        "--full",
        action="store_true",
        help="Also run frontend build and API smoke (closer to CI)",
    )
    args = parser.parse_args()
    py = sys.executable

    run("Limit sync and code-health audit", [py, "scripts/audit_code_health.py"])
    run("Backend unit tests", [py, "-m", "unittest", "discover", "-s", "tests", "-q"])
    run("Frontend unit tests", [NPM, "--prefix", "frontend", "test"])
    for script in NODE_CHECKS:
        run(f"Node check {Path(script).name}", ["node", script])

    if args.full:
        run("Frontend typecheck and build", [NPM, "--prefix", "frontend", "run", "build"])
        run("API smoke", [py, "scripts/smoke_api.py"])

    print("\nAll selected checks passed.", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
