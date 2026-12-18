"""Build the Python FastAPI sidecar for Tauri resources.

Produces a full PyInstaller onedir at:
  desktop/src-tauri/resources/sidecar/
so the installer ships both the exe and `_internal/` (windowed / no console).
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DESKTOP = ROOT / "desktop"
SRC_TAURI = DESKTOP / "src-tauri"
SIDECAR_RESOURCE = SRC_TAURI / "resources" / "sidecar"
DIST = DESKTOP / "sidecar-dist"
ENTRY = DESKTOP / "scripts" / "sidecar_entry.py"


def main() -> int:
    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("Installing PyInstaller…", flush=True)
        subprocess.check_call([sys.executable, "-m", "pip", "install", "pyinstaller"])

    if DIST.exists():
        shutil.rmtree(DIST)

    name = "semantic-sand-api"
    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--noconsole",
        "--onedir",
        f"--name={name}",
        f"--distpath={DIST}",
        f"--workpath={DIST / 'work'}",
        f"--specpath={DIST}",
        "--paths",
        str(ROOT),
        "--collect-all",
        "matplotlib",
        "--collect-all",
        "uvicorn",
        "--hidden-import",
        "api",
        "--hidden-import",
        "uvicorn.logging",
        "--hidden-import",
        "uvicorn.loops",
        "--hidden-import",
        "uvicorn.loops.auto",
        "--hidden-import",
        "uvicorn.protocols",
        "--hidden-import",
        "uvicorn.protocols.http",
        "--hidden-import",
        "uvicorn.protocols.http.auto",
        "--hidden-import",
        "uvicorn.protocols.websockets",
        "--hidden-import",
        "uvicorn.protocols.websockets.auto",
        "--hidden-import",
        "uvicorn.lifespan",
        "--hidden-import",
        "uvicorn.lifespan.on",
        str(ENTRY),
    ]
    print("Running:", " ".join(cmd), flush=True)
    subprocess.check_call(cmd, cwd=ROOT)

    built_dir = DIST / name
    if not built_dir.is_dir():
        raise SystemExit(f"PyInstaller output missing: {built_dir}")
    built_exe = built_dir / (f"{name}.exe" if sys.platform == "win32" else name)
    if not built_exe.is_file():
        raise SystemExit(f"PyInstaller binary missing: {built_exe}")

    if SIDECAR_RESOURCE.exists():
        shutil.rmtree(SIDECAR_RESOURCE)
    SIDECAR_RESOURCE.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(built_dir, SIDECAR_RESOURCE)

    # Optional: ship CJK fonts next to the sidecar when present under repo fonts/.
    fonts_src = ROOT / "fonts"
    fonts_dst = SIDECAR_RESOURCE / "fonts"
    if fonts_src.is_dir():
        font_files = [
            item
            for item in fonts_src.iterdir()
            if item.is_file() and item.suffix.lower() in {".ttc", ".ttf", ".otf"}
        ]
        if font_files:
            fonts_dst.mkdir(parents=True, exist_ok=True)
            for item in font_files:
                shutil.copy2(item, fonts_dst / item.name)

    # Drop PyInstaller work tree after a successful copy (regenerable).
    if DIST.exists():
        shutil.rmtree(DIST)

    print(f"Sidecar resource ready: {SIDECAR_RESOURCE}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
