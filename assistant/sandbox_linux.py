"""Linux sandbox: bubblewrap first, then Landlock."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path


def available() -> bool:
    if os.name == "nt":
        return False
    return bool(shutil.which("bwrap") or _landlock_ok())


def _landlock_ok() -> bool:
    try:
        import ctypes
        libc = ctypes.CDLL(None, use_errno=True)
        # Size 0 asks for the supported Landlock ABI. ABI 4 can deny network.
        return int(libc.syscall(444, None, 0, 0)) >= 4
    except Exception:
        return False


def _interp(interpreter: str) -> list[str]:
    if interpreter in {"python", "python3"}:
        return [sys.executable]
    if interpreter == "node":
        node = shutil.which("node")
        if not node:
            raise RuntimeError("本机没有 node")
        return [node]
    shell = shutil.which("bash" if interpreter == "bash" else "sh") or shutil.which("bash")
    if not shell:
        raise RuntimeError("本机没有可用的 shell")
    return [shell]


def run(work: Path, script: str, interpreter: str, args: list[str], timeout: float, network: bool) -> dict:
    cmd = _interp(interpreter) + [str((work / script).resolve()), *args]
    if shutil.which("bwrap"):
        return _bwrap(work, cmd, timeout, network)
    return _landlock(work, cmd, timeout, network)


def _binds() -> list[str]:
    out = []
    for path in ("/usr", "/lib", "/lib64", "/bin", "/sbin", "/etc"):
        if Path(path).exists():
            out.extend(["--ro-bind", path, path])
    for path in {str(Path(sys.executable).resolve().parent), str(Path(sys.prefix).resolve()),
                 str(Path(sys.base_prefix).resolve())}:
        if Path(path).exists() and not path.startswith("/usr"):
            out.extend(["--ro-bind", path, path])
    return out


def _bwrap(work: Path, cmd: list[str], timeout: float, network: bool) -> dict:
    wrapped = [
        "bwrap", "--die-with-parent", "--unshare-pid", "--unshare-ipc", "--unshare-uts",
        "--new-session", "--cap-drop", "ALL",
        *_binds(),
        "--bind", str(work.resolve()), "/work",
        "--chdir", "/work",
        "--proc", "/proc", "--dev", "/dev",
        "--tmpfs", "/tmp",
        "--clearenv",
        "--setenv", "PATH", "/usr/bin:/bin",
        "--setenv", "HOME", "/work",
        "--setenv", "TMPDIR", "/tmp",
    ]
    if not network:
        wrapped.append("--unshare-net")
    else:
        wrapped.append("--share-net")
    # Keep the host script path usable by rewriting to /work.
    host_script = cmd[1]
    rel = str(Path(host_script).resolve().relative_to(work.resolve())).replace("\\", "/")
    wrapped.extend([cmd[0], f"/work/{rel}", *cmd[2:]])
    proc = subprocess.run(wrapped, capture_output=True, text=True, timeout=timeout + 2, check=False)
    return {"returncode": proc.returncode, "stdout": proc.stdout or "", "stderr": proc.stderr or ""}


def _landlock(work: Path, cmd: list[str], timeout: float, network: bool) -> dict:
    helper = Path(__file__).with_name("sandbox_landlock.py")
    env = {
        "PATH": "/usr/bin:/bin",
        "HOME": str(work),
        "TMPDIR": str(work / "out"),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    proc = subprocess.run(
        [sys.executable, str(helper), "1" if network else "0", str(work.resolve()), *cmd],
        capture_output=True, text=True, timeout=timeout + 2, check=False, env=env, cwd=str(work),
    )
    return {"returncode": proc.returncode, "stdout": proc.stdout or "", "stderr": proc.stderr or ""}
