"""Start the Semantic Sand API with optional auto-reload. Model keys live in API 平台 / llm.local.json."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import time

import uvicorn

from llm_providers import clear_llm_environ


PROJECT_DIR = Path(__file__).resolve().parent


_SKIP_DIR_NAMES = {
    ".git",
    ".venv",
    "venv",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    "frontend",
    "dist",
    "build",
    "desktop",
}


def python_sources():
    """Watch project Python files, including packages like assistant/."""
    versions = {}
    for path in PROJECT_DIR.rglob("*.py"):
        if any(part in _SKIP_DIR_NAMES for part in path.parts):
            continue
        try:
            versions[str(path.relative_to(PROJECT_DIR))] = path.stat().st_mtime_ns
        except FileNotFoundError:
            continue
    return versions


def worker_count(value: int | None = None) -> int:
    raw = os.getenv("SEMANTIC_SAND_WORKERS", "2") if value is None else str(value)
    return max(1, min(4, int(raw)))


def uvicorn_command(host: str, port: int, workers: int) -> list[str]:
    command = [sys.executable, "-m", "uvicorn", "api:app", "--host", host, "--port", str(port)]
    if workers > 1:
        command.extend(["--workers", str(workers)])
    return command


def run_with_reload(host: str, port: int, workers: int):
    print("已开启后端自动重载，保存项目中的 Python 文件后会自动更新。", flush=True)
    print(f"后端进程数：{workers}", flush=True)
    while True:
        versions = python_sources()
        clear_llm_environ()
        server = subprocess.Popen(
            uvicorn_command(host, port, workers),
            cwd=PROJECT_DIR,
        )
        try:
            while (status := server.poll()) is None:
                time.sleep(0.5)
                if python_sources() != versions:
                    print("检测到 Python 代码变化，正在重载后端……", flush=True)
                    break
            else:
                return status
        except KeyboardInterrupt:
            return 0
        finally:
            if server.poll() is None:
                if os.name == "nt":
                    subprocess.run(
                        ["taskkill", "/PID", str(server.pid), "/T", "/F"],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        check=False,
                    )
                if server.poll() is None:
                    server.terminate()
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="启动 Semantic Sand 后端（模型请在 API 平台配置）")
    parser.add_argument("--no-reload", action="store_true", help="关闭开发时的 Python 代码自动重载")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址")
    parser.add_argument("--port", type=int, default=8000, help="监听端口")
    parser.add_argument(
        "--workers",
        type=int,
        default=None,
        help="后端进程数，默认 2，可用 SEMANTIC_SAND_WORKERS 覆盖，最多 4",
    )
    parser.add_argument(
        "--data-dir",
        default=None,
        help="可写数据目录（SQLite / llm.local.json）；桌面端传入应用数据目录",
    )
    args = parser.parse_args()
    workers = worker_count(args.workers)
    if args.data_dir:
        os.environ["SEMANTIC_SAND_DATA_DIR"] = str(Path(args.data_dir).resolve())
    clear_llm_environ()
    if args.no_reload:
        print(f"后端进程数：{workers}", flush=True)
        uvicorn.run("api:app", host=args.host, port=args.port, workers=workers)
    else:
        raise SystemExit(run_with_reload(args.host, args.port, workers))
