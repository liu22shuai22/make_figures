"""Skill script sandbox. Docker when present; otherwise a platform sandbox. Never a raw host process."""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from . import skill_store
from .runtime import check_budget, io_timeout

_TIMEOUT_SEC = 20
_MAX_STDOUT = 12_000
_MAX_OUT_FILES = 20
_MAX_OUT_BYTES = 2_000_000
_MAX_ARTIFACT_STORE = 1_500_000
_INTERPRETERS = frozenset({"sh", "bash", "python", "python3", "node"})
_OUT_SUFFIXES = {
    ".docx", ".pptx", ".png", ".svg", ".pdf", ".csv", ".json", ".md", ".txt", ".html",
}


def docker_available() -> bool:
    from . import sandbox_docker
    return sandbox_docker.available()


def windows_available() -> bool:
    if os.name != "nt":
        return False
    from . import sandbox_windows
    return sandbox_windows.available()


def linux_available() -> bool:
    if os.name == "nt":
        return False
    from . import sandbox_linux
    return sandbox_linux.available()


def selected_backend() -> str | None:
    forced = os.environ.get("SEMANTIC_SAND_SANDBOX", "auto").strip().lower() or "auto"
    if forced not in {"auto", "docker", "windows", "linux"}:
        forced = "auto"
    if forced == "docker":
        return "docker" if docker_available() else None
    if forced == "windows":
        return "windows" if windows_available() else None
    if forced == "linux":
        return "linux" if linux_available() else None
    if docker_available():
        return "docker"
    if windows_available():
        return "windows"
    if linux_available():
        return "linux"
    return None


def run_exec(
    *,
    account_id: str,
    skill_id: str,
    script: str,
    interpreter: str = "sh",
    args: list[str] | None = None,
    timeout_sec: float | None = None,
    allow_network: bool | None = None,
) -> dict[str, Any]:
    """Run one skill script inside the selected sandbox."""
    check_budget()
    backend = selected_backend()
    if backend is None:
        raise RuntimeError("沙箱不可用：没有可用的 Docker 或本机沙箱。Skill 脚本不会在宿主机直接执行。")
    package = skill_store.installed_package(account_id, skill_id)
    if not package:
        raise ValueError("技能未安装")
    if package.mode != "agent" or not package.permissions.exec:
        raise ValueError("该技能未授权脚本执行")
    rel = _safe_script_rel(script)
    allowed = {_safe_script_rel(e.path) for e in package.entrypoints}
    if package.entrypoints and rel not in allowed:
        raise ValueError(f"脚本不在白名单：{rel}")
    if not package.entrypoints:
        if not (rel.startswith("scripts/") or _is_nested_script(rel)):
            raise ValueError("脚本路径须位于 scripts/ 或 references/**/scripts/")
    interp_key = (interpreter or "sh").strip().lower()
    if interp_key not in _INTERPRETERS:
        raise ValueError(f"不支持的解释器：{interpreter}")
    bundle = skill_store.bundle_dir(account_id, skill_id)
    if not bundle.is_dir():
        raise ValueError("技能脚本包缺失，请重新安装 zip 技能")
    script_path = (bundle / rel).resolve()
    if not str(script_path).startswith(str(bundle.resolve())) or not script_path.is_file():
        raise ValueError("脚本文件不存在或路径非法")

    use_network = bool(package.permissions.network) if allow_network is None else bool(allow_network)
    if use_network and not package.permissions.network:
        raise ValueError("该技能未授权沙箱联网")

    timeout = min(float(timeout_sec or _TIMEOUT_SEC), _TIMEOUT_SEC)
    timeout = max(2.0, min(timeout, io_timeout(timeout)))
    work = Path(tempfile.mkdtemp(prefix="skill-sandbox-"))
    try:
        _prepare_work(bundle, work)
        started = time.monotonic()
        try:
            raw = _run_backend(backend, work, rel, interp_key, [str(a) for a in (args or [])][:20], timeout, use_network)
        except subprocess.TimeoutExpired as error:
            raise RuntimeError(f"沙箱执行超时（>{timeout:.0f}s）") from error
        elapsed_ms = int((time.monotonic() - started) * 1000)
        return {
            "ok": raw["returncode"] == 0,
            "exit_code": raw["returncode"],
            "stdout": (raw.get("stdout") or "")[:_MAX_STDOUT],
            "stderr": (raw.get("stderr") or "")[:_MAX_STDOUT],
            "elapsed_ms": elapsed_ms,
            "artifacts": _collect_out(work / "out"),
            "script": rel,
            "interpreter": interp_key,
            "network": use_network,
            "backend": backend,
        }
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _run_backend(name: str, work: Path, script: str, interpreter: str, args: list[str], timeout: float, network: bool) -> dict:
    if name == "docker":
        from . import sandbox_docker
        return sandbox_docker.run(work, script, interpreter, args, timeout, network)
    if name == "windows":
        from . import sandbox_windows
        return sandbox_windows.run(work, script, interpreter, args, timeout, network)
    from . import sandbox_linux
    return sandbox_linux.run(work, script, interpreter, args, timeout, network)


def _prepare_work(bundle: Path, work: Path) -> None:
    (work / "out").mkdir(parents=True, exist_ok=True)
    for name in ("scripts", "assets", "references"):
        src = bundle / name
        dst = work / name
        if src.is_dir():
            shutil.copytree(src, dst)
        else:
            dst.mkdir(parents=True, exist_ok=True)


def _is_nested_script(path: str) -> bool:
    text = path.replace("\\", "/")
    return text.startswith("references/") and "/scripts/" in text


def _safe_script_rel(path: str) -> str:
    text = str(path or "").replace("\\", "/").lstrip("/")
    if not text or ".." in text.split("/") or text.startswith("/"):
        raise ValueError("非法脚本路径")
    if text.startswith("scripts/") or _is_nested_script(text):
        return text
    if text.startswith("assets/"):
        raise ValueError("脚本须位于 scripts/ 或 references/**/scripts/")
    return f"scripts/{text}"


def _collect_out(out_dir: Path) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    total = 0
    if not out_dir.is_dir():
        return items
    for path in sorted(out_dir.rglob("*")):
        if not path.is_file() or path.name.startswith(".sandbox-"):
            continue
        if len(items) >= _MAX_OUT_FILES:
            break
        size = path.stat().st_size
        if size <= 0 or total + size > _MAX_OUT_BYTES:
            break
        rel = str(path.relative_to(out_dir)).replace("\\", "/")
        if ".." in rel.split("/"):
            continue
        preview = ""
        content: bytes | None = None
        suffix = path.suffix.lower()
        try:
            if size <= 4000 and suffix in {".txt", ".json", ".md", ".csv", ".log"}:
                preview = path.read_text(encoding="utf-8", errors="replace")[:2000]
            if suffix in _OUT_SUFFIXES and size <= _MAX_ARTIFACT_STORE:
                content = path.read_bytes()
        except Exception:
            preview = ""
            content = None
        item: dict[str, Any] = {"path": rel, "bytes": size, "preview": preview}
        if content is not None:
            item["content"] = content
        items.append(item)
        total += size
    return items
