"""Writable app data vs read-only project/resources roots.

Desktop sets SEMANTIC_SAND_DATA_DIR before importing api modules so SQLite and
llm.local.json land under the OS app-data directory instead of the install tree.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path


def project_dir() -> Path:
    """Directory that holds shipped Python modules and read-only assets."""
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            return Path(meipass)
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def data_dir() -> Path:
    """Writable directory for SQLite databases and llm.local.json."""
    env = os.environ.get("SEMANTIC_SAND_DATA_DIR", "").strip()
    if env:
        path = Path(env)
        path.mkdir(parents=True, exist_ok=True)
        return path
    return project_dir()
