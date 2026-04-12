# ghiaccio-vault

Windows-first video organizer built with Rust.

## Handoff

Primary project brief for future sessions:

- [docs/project-brief.md](/C:/Users/mail/Documents/git/ghiaccio-vault/docs/project-brief.md)

This brief also contains the current UI design policy. Future sessions should follow that before changing dashboard styling.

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
