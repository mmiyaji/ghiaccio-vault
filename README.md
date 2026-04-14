# ghiaccio-vault

Windows-first video organizer built with Rust.

## Handoff

Primary project brief for future sessions:

- [docs/project-brief.md](/C:/Users/mail/Documents/git/ghiaccio-vault/docs/project-brief.md)
- [docs/scan-strategy.md](/C:/Users/mail/Documents/git/ghiaccio-vault/docs/scan-strategy.md)
- [docs/client-server-architecture.md](/C:/Users/mail/Documents/git/ghiaccio-vault/docs/client-server-architecture.md)

This brief also contains the current UI design policy. Future sessions should follow that before changing dashboard styling.
Use the scan strategy document before changing inventory scan, thumbnail generation, progress reporting, or cancellation behavior.

## Tooling

- Rust toolchain management: `rustup`
- Rust version pinning: [rust-toolchain.toml](/C:/Users/mail/Documents/git/ghiaccio-vault/rust-toolchain.toml)
- JavaScript package manager: `pnpm`

## Local setup

### Rust

This repository pins Rust `1.94.1`. If `rustup` is installed, enter:

```powershell
rustup show
cargo --version
```

If your current shell does not see the new `rustup` install yet, reopen the terminal or use:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
```

### Node / pnpm

Node.js is required for the future Tauri frontend. On this machine `pnpm` may need to be invoked as `pnpm.cmd` in PowerShell if script execution is restricted.

```powershell
pnpm.cmd --version
```

To run the new local API server during architecture migration:

```powershell
pnpm.cmd api:dev
```

To run the new browser client against the local API server:

```powershell
pnpm.cmd web:dev
```

### Current client-server dev startup

For the current migration work, treat the API server and Web UI as separate processes.

Recommended fixed-path startup on Windows:

```powershell
pnpm.cmd api:fixed
pnpm.cmd web:fixed
```

This copies the latest `ghiaccio-api.exe` and `ghiaccio-desktop.exe` into `run\` and always starts from:

- `C:\Users\mail\Documents\git\ghiaccio-vault\run\ghiaccio-api.exe`
- `C:\Users\mail\Documents\git\ghiaccio-vault\run\ghiaccio-desktop.exe`

Using a stable path reduces repeated Windows firewall / SmartScreen prompts compared with launching from changing temp build directories.

Important:

- after any API or desktop rebuild, run `pnpm.cmd api:fixed` again before testing
- do not assume `run\ghiaccio-api.exe` or `run\ghiaccio-desktop.exe` updates automatically
- do not keep using an older `run\` binary after editing Rust code
- if you only rebuilt into `target\debug`, the running fixed-path binary is still stale until you sync it into `run\`

Recommended startup order:

1. Start the local API server
2. Start the Web UI with `VITE_API_BASE_URL` pointing at that API

For LAN access:
- start the API with `--host 0.0.0.0`
- open the Web UI using the machine IP or hostname
- if `VITE_API_BASE_URL` still points to `127.0.0.1` or `localhost`, the Web UI now rewrites that host to the current page host automatically

Example:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
cargo run -p ghiaccio-api -- --port 43121
```

In a second terminal:

```powershell
$env:VITE_API_BASE_URL = "http://127.0.0.1:43121"
pnpm.cmd --dir apps/web dev -- --host 0.0.0.0 --port 1423 --strictPort
```

Open:

- API health: `http://127.0.0.1:43121/health`
- Web UI: `http://127.0.0.1:1423/`

If the browser shows `ERR_CONNECTION_REFUSED`, verify the API first by opening `/health`.
If the page shows `Failed to parse URL from http://127.0.0.1:43121 /...`, the `VITE_API_BASE_URL` value contains a trailing space and the Web UI should be restarted with a clean value.

LAN example:

```powershell
$env:PATH = "$env:USERPROFILE\\.cargo\\bin;$env:PATH"
cargo run -p ghiaccio-api -- --host 0.0.0.0 --port 43123
pnpm.cmd --dir apps/web dev -- --host 0.0.0.0 --port 1424 --strictPort
```

### Windows executable lock workaround

On this machine, Windows may keep a previous `ghiaccio-api.exe` locked even after the process appears to have exited.

Treat this as the default rebuild rule, not just a fallback:

- every rebuild lands in `target\debug` first
- every rebuild must be followed by syncing fresh binaries into `run\`
- every test run should start from the fixed `run\` path
- do not launch stale binaries directly from a previous `run\` copy
- do not assume `cargo build` alone updates the executable currently being used by `api:fixed`

Example:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
pnpm.cmd api:sync
Start-Process -FilePath ".\\run\\ghiaccio-api.exe" -ArgumentList "--host","0.0.0.0","--port","43124"
```

If you changed Rust code and forgot this step, you are probably still running the old binary.

Then point the Web UI at that port:

```powershell
$env:VITE_API_BASE_URL = "http://127.0.0.1:43124"
pnpm.cmd --dir apps/web dev -- --host 0.0.0.0 --port 1425 --strictPort
```

If an older `cargo` is present earlier on `PATH`, the desktop app scripts force `C:\Users\mail\.cargo\bin` to the front so Tauri uses the `rustup`-managed toolchain.

## Current layout

```text
apps/      Tauri desktop app and future LAN UI
crates/    Shared Rust crates and service boundaries
docs/      Project and architecture notes
```

## Status

The initial Tauri desktop scaffold is in place.

- Rust workspace setup: done
- Tauri desktop scaffold: done
- Root and desktop build setup: done
- `cargo check --workspace`: passing
- Vite frontend build: passing
- Tauri packaged build: passing

Current modeling direction:

- logical inbox backed by multiple watch folders
- explicit support for local disks, removable drives, and NAS paths
- logical assets separated from physical file instances
- SQLite schema bootstrap exists under `crates/db/migrations`
- desktop dashboard bootstraps first-run example storage roots, watch folders, and presets from SQLite
- desktop workbench can now add settings, queue organization jobs, and execute demo move/copy operations
- browser-mode Playwright coverage exists for the main UI flows via `apps/desktop/src/desktopApi.ts`
- media probe / thumbnail generation now supports user-configured `ffmpeg.exe` and `ffprobe.exe` paths from the desktop settings screen

## Third-party media tools

Actual video metadata extraction and thumbnail generation use third-party `ffprobe` / `ffmpeg`.

- Download the binaries separately and keep them on disk
- Open the desktop app and go to the storage/settings screen
- Set the full paths to `ffmpeg.exe` and `ffprobe.exe`
- If these paths are left blank, the app falls back to `ffmpeg` / `ffprobe` on `PATH`
- Or use the `FFmpeg を自動取得` button in the desktop settings screen to download a Windows build into app data and auto-fill both paths

This is intended for Windows-native usage where the app can call locally installed media tools without bundling them into the repository.
