# Semantic Sand Desktop (Tauri)

A Windows desktop shell for the existing React UI. The window is Tauri 2. Login, registration, rendering, and the other API calls go to the hosted server at `http://121.199.255.109`. The app does not start a local Python API.

The published installer target is Windows NSIS. Download it from [GitHub Releases](https://github.com/liu22shuai22/make_figures/releases/latest). There is no code signing or auto-update yet. macOS and Linux are not packaged.

## Prerequisites

- Rust stable and the MSVC Build Tools (Windows)
- Node.js 18+

## Development

```bash
cd frontend && npm install && cd ..
cd desktop && npm install
npm run dev
```

`tauri dev` starts Vite on `127.0.0.1:5173` and opens the window. The shell checks that the hosted server answers, then starts a localhost proxy. The page reads that proxy address from `window.__SEMANTIC_SAND_API__`. The proxy forwards `/api` to the server and adds the CORS headers the desktop window needs.

The computer needs network access to `http://121.199.255.109`. Accounts, mail, and rendering stay on that server.

## Installer

```bash
cd desktop
npm run build
```

After `npm run build`, the installer is:

`dist/Semantic Sand_0.4.0_x64-setup.exe`

The same file is also under `src-tauri/target/release/bundle/nsis/`. Both paths are gitignored.

Recipients install it like any other Windows app. They do not need Python or Node. They need network access to the server, then they register or sign in. Model keys are added in **API 平台**.

Save and open use the system file dialogs. Canceling a dialog leaves the document unchanged.

## Data and logs

On Windows the writable directory is:

`%APPDATA%\app.semanticsand.desktop`

That folder holds `startup-error.log` when launch fails. Account data lives on the server. Uninstalling the app does not delete this folder.

If the window never appears, read `startup-error.log` there.

## Icons

Windows NSIS uses `src-tauri/icons/` (`icon.ico`, the PNGs, and `icon.icns`). To rebuild them from the brand mark, rasterize `docs/images/logo.svg` to a 1024 PNG, then:

```bash
npx tauri icon path/to/logo-1024.png
npm run build
```

## Notes

- CI typechecks the frontend and runs `cargo check` for the shell. It does not build the NSIS installer.
- `desktop/scripts/build_sidecar.py` and `sidecar_entry.py` remain for self-hosted packaging only. The published installer does not ship a local Python sidecar.
- The assistant Docker sandbox is optional and runs on the server, not on the desktop machine.
- Model keys in the desktop window use the same browser storage helpers as the website. On a shared computer, prefer this-tab-only or do-not-save in **API 平台**.
- `src-tauri/target/` is a build output.
