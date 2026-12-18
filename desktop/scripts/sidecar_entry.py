"""PyInstaller entrypoint for the Semantic Sand API sidecar."""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path


def _bootstrap_sys_path() -> None:
    # PyInstaller onedir / frozen: prefer bundled project modules.
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            root = Path(meipass)
            if str(root) not in sys.path:
                sys.path.insert(0, str(root))
            return
    root = Path(__file__).resolve().parents[2]
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))


def main() -> None:
    _bootstrap_sys_path()
    # Desktop API spawns the same frozen exe as a one-shot matplotlib worker.
    if "--render-worker" in sys.argv:
        from api import run_render_worker_main

        run_render_worker_main()
        return

    parser = argparse.ArgumentParser(description="Semantic Sand API sidecar")
    parser.add_argument("--no-reload", action="store_true", default=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--data-dir", default=None)
    args, _unknown = parser.parse_known_args()
    if args.data_dir:
        os.environ["SEMANTIC_SAND_DATA_DIR"] = str(Path(args.data_dir).resolve())

    os.environ.setdefault("MPLBACKEND", "Agg")
    from llm_providers import clear_llm_environ
    import uvicorn

    clear_llm_environ()
    uvicorn.run("api:app", host=args.host, port=args.port, factory=False)


if __name__ == "__main__":
    main()
