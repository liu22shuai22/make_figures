"""Start the API briefly and hit unauthenticated readiness endpoints."""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
PORT = 8765
BASE = f"http://{HOST}:{PORT}"


def wait_ready(timeout: float = 20.0) -> None:
    deadline = time.monotonic() + timeout
    last_error = None
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{BASE}/api/fonts", timeout=2) as response:
                if response.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            last_error = error
            time.sleep(0.25)
    raise RuntimeError(f"API did not become ready: {last_error}")


def get_json(path: str) -> dict:
    with urllib.request.urlopen(f"{BASE}{path}", timeout=5) as response:
        payload = json.load(response)
    if not isinstance(payload, dict):
        raise RuntimeError(f"{path} returned non-object JSON")
    return payload


def main() -> int:
    server = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "api:app",
            "--host",
            HOST,
            "--port",
            str(PORT),
        ],
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    try:
        wait_ready()
        fonts = get_json("/api/fonts")
        if "fonts" not in fonts or not isinstance(fonts["fonts"], list):
            raise RuntimeError("/api/fonts missing fonts list")
        if not any(font.get('id') == 'simsun' for font in fonts['fonts']):
            raise RuntimeError('default Chinese chart font is unavailable')
        print(f"smoke ok: /api/fonts -> {len(fonts['fonts'])} font(s)")
        return 0
    except Exception as error:
        stderr = ""
        if server.poll() is not None and server.stderr is not None:
            stderr = server.stderr.read().decode("utf-8", errors="replace")
        print(f"smoke failed: {error}", file=sys.stderr)
        if stderr.strip():
            print(stderr, file=sys.stderr)
        return 1
    finally:
        if server.poll() is None:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__ == "__main__":
    raise SystemExit(main())
