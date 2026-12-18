"""Ensure resources/sidecar exists so tauri-build can resolve bundle resources.

Replace with a real onedir via build_sidecar.py before shipping an installer.
"""
from __future__ import annotations

import sys
from pathlib import Path

SIDECAR = Path(__file__).resolve().parents[1] / "src-tauri" / "resources" / "sidecar"


def main() -> int:
    SIDECAR.mkdir(parents=True, exist_ok=True)
    marker = SIDECAR / ".gitkeep"
    if not marker.exists():
        marker.write_text("", encoding="utf-8")
    exe_name = "semantic-sand-api.exe" if sys.platform == "win32" else "semantic-sand-api"
    placeholder = SIDECAR / exe_name
    if not placeholder.exists():
        if sys.platform == "win32":
            placeholder.write_bytes(b"")
        else:
            placeholder.write_text(
                "#!/bin/sh\necho 'sidecar stub; run build_sidecar.py'\nexit 1\n",
                encoding="utf-8",
            )
            placeholder.chmod(0o755)
        print(f"created stub: {placeholder}")
    else:
        print(f"sidecar present: {placeholder}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
