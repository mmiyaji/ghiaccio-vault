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
