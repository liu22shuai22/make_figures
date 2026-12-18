# Semantic Sand Desktop (Tauri)

A Windows desktop shell for the existing React UI and FastAPI backend. The window is Tauri 2. In development it starts `start_backend.py` from this checkout. The installer ships a PyInstaller copy of that API and does not need Python or Node on the recipient's machine.

The published installer target is Windows NSIS. There is no code signing or auto-update yet. macOS and Linux are not packaged.

## Prerequisites

- Rust stable and the MSVC Build Tools (Windows)
- Node.js 18+
- For `npm run dev`: Python 3.11+ with the repo `requirements.txt` installed
- For an installer: the same Python, plus PyInstaller ( `build_sidecar.py` installs it if missing )

## Development

From the repo root, with a virtualenv that can import the backend:

```bash
cd frontend && npm install && cd ..
cd desktop && npm install
py -3 scripts/ensure_sidecar_stub.py
npm run dev
```

`tauri dev` starts Vite on `127.0.0.1:5173`, spawns `start_backend.py --no-reload` on a free localhost port, then opens the window. The page reads the API origin from `window.__SEMANTIC_SAND_API__`.

`ensure_sidecar_stub.py` only creates an empty placeholder so `tauri-build` can see `resources/sidecar/`. Development does not run that placeholder. It uses the checkout Python.

SQLite databases and `llm.local.json` go to the OS app-data directory, not the repo and not the install folder. The shell sets `SEMANTIC_SAND_DATA_DIR` before the API imports those paths.

## Installer

Build the sidecar first, then the installer. `npm run build` does not run PyInstaller for you.

```bash
cd desktop
py -3 scripts/build_sidecar.py
npm run build
```

`build_sidecar.py` writes a PyInstaller onedir to `src-tauri/resources/sidecar/` (`semantic-sand-api.exe` plus `_internal/`, and `fonts/` when the repo `fonts/` directory has `.ttf` / `.ttc` / `.otf` files). The NSIS bundle copies that directory to `sidecar/` next to the installed executable. A release build starts that copy only. It does not fall back to Python in the source tree.

Do not ship an installer built from the stub alone. The stub has no `_internal/` directory, and the shell will refuse to start it.

After `npm run build`, the installer is:

`dist/Semantic Sand_0.3.0_x64-setup.exe`

The same file is also under `src-tauri/target/release/bundle/nsis/`. Both paths are gitignored.

Recipients install it like any other Windows app, then open **API 平台** and add their own model key. The first window can take a few seconds while the local API becomes ready. The API listens on `127.0.0.1` only and has no console window.

Save and open use the system file dialogs. Canceling a dialog leaves the document unchanged.

## Data and logs

On Windows the writable directory is:

`%APPDATA%\app.semanticsand.desktop`

That folder holds the account, usage, papers, skills, and admission databases, `llm.local.json`, `sidecar.log`, and `startup-error.log` when launch fails. Uninstalling the app does not delete this folder.

If the window never appears, read `startup-error.log` there. API tracebacks go to `sidecar.log`.

## Icons

Windows NSIS uses `src-tauri/icons/` (`icon.ico`, the PNGs, and `icon.icns`). To rebuild them from the brand mark, rasterize `docs/images/logo.svg` to a 1024 PNG, then:

```bash
npx tauri icon path/to/logo-1024.png
npm run build
```

## Notes

- CI typechecks the frontend and runs `cargo check` for the shell. It does not build the PyInstaller sidecar or the NSIS installer.
- Chart rendering on a machine without the bundled `sidecar/fonts` uses fonts already installed on Windows.
- The assistant Docker sandbox is optional. Leave it unused unless Docker is installed.
- Model keys in the desktop window use the same browser storage helpers as the website. On a shared computer, prefer this-tab-only or do-not-save in **API 平台**.
- `sidecar-dist/`, `src-tauri/resources/sidecar/`, and `src-tauri/target/` are build outputs. Regenerate the sidecar with `npm run sidecar`.
