"""Docker sandbox backend."""
from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

_SANDBOX_IMAGE = os.environ.get("ASSISTANT_SANDBOX_IMAGE", "python:3.12-slim")
_INTERPRETERS = {
    "sh": ["/bin/sh"],
    "bash": ["/bin/bash"],
    "python": ["python"],
    "python3": ["python3"],
    "node": ["node"],
}


def available() -> bool:
    if not shutil.which("docker"):
        return False
    try:
        proc = subprocess.run(
            ["docker", "info"], capture_output=True, text=True, timeout=8, check=False,
        )
        return proc.returncode == 0
    except Exception:
        return False


def run(work: Path, script: str, interpreter: str, args: list[str], timeout: float, network: bool) -> dict:
    interp = _INTERPRETERS[interpreter]
    container_script = f"/work/{script.replace(chr(92), '/')}"
    cmd = [
        "docker", "run", "--rm",
        "--network=bridge" if network else "--network=none",
        "--memory=512m", "--cpus=1", "--pids-limit=128",
        "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m",
        "-v", f"{work.resolve()}:/work:rw", "-w", "/work",
        _SANDBOX_IMAGE, *interp, container_script, *args,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 2, check=False)
    return {
        "returncode": proc.returncode,
        "stdout": proc.stdout or "",
        "stderr": proc.stderr or "",
    }
