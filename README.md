# ghiaccio-vault

Windows-first video vault and organizer for large local / NAS-backed libraries.

The product is now organized around a local API server plus a web client. The desktop shell still exists, but current development is centered on `crates/api` and `apps/web`.

## Handoff

Primary project docs:

- [C:\Users\mail\Documents\git\ghiaccio-vault\docs\project-brief.md](C:\Users\mail\Documents\git\ghiaccio-vault\docs\project-brief.md)
- [C:\Users\mail\Documents\git\ghiaccio-vault\docs\scan-strategy.md](C:\Users\mail\Documents\git\ghiaccio-vault\docs\scan-strategy.md)
- [C:\Users\mail\Documents\git\ghiaccio-vault\docs\client-server-architecture.md](C:\Users\mail\Documents\git\ghiaccio-vault\docs\client-server-architecture.md)

Use these before changing scan behavior, media regeneration, dashboard styling, or client/server boundaries.

## Architecture

Current runtime relationship:

```text
+-------------------+       HTTP / JSON        +----------------------+
| apps/web          | <----------------------> | crates/api           |
| React client      |                          | Local API authority  |
+-------------------+                          +----------------------+
                                                       |
                                                       | SQLite access
                                                       v
                                                +-------------+
                                                | crates/db   |
                                                | SQLite      |
                                                +-------------+
                                                       ^
                                                       |
                                           media / scan / organize
                                                       |
                                                +-------------------+
                                                | desktop worker    |
                                                | ffmpeg / ffprobe  |
                                                +-------------------+
                                                       |
                                                       v
                                               local disks / NAS
```

Desktop shell relationship:

```text
+-------------------+       hosts / launches       +-------------------+
| apps/desktop      | ---------------------------> | apps/web build     |
| Tauri shell       |                              | UI bundle          |
+-------------------+                              +-------------------+
          |
          | talks to
          v
+-------------------+
| crates/api        |
+-------------------+
```

### App responsibilities

- `apps/web`
  - Main client for day-to-day development
  - Renders inbox, review, storage, profiles, analytics
  - Never touches SQLite or the filesystem directly
- `crates/api`
  - Application authority
  - Reads/writes SQLite, validates actions, serves thumbnails/video, coordinates heavy work
- `apps/desktop`
  - Optional Tauri shell around the web UI
  - Useful when native windowing is needed, but not the primary target right now
- `crates/db`
  - SQLite schema, migrations, repositories
- `crates/media`
  - `ffmpeg` / `ffprobe` boundary
- `crates/organizer`
  - Preset, move, copy, and organization logic
- `apps/desktop/src-tauri`
  - Worker-side scan and media processing logic still lives here today

## Repository layout

```text
apps/
  desktop/   Tauri shell and worker-side integration
  web/       React web client
crates/
  api/       local HTTP API
  core/      domain types
  db/        SQLite access and migrations
  media/     ffmpeg / ffprobe integration
  organizer/ organization logic
docs/        architecture and project notes
scripts/     fixed-runtime sync and startup helpers
run/         stable runtime binaries used during Windows development
```

## Tooling

- Rust toolchain management: `rustup`
- Rust version pinning: [C:\Users\mail\Documents\git\ghiaccio-vault\rust-toolchain.toml](C:\Users\mail\Documents\git\ghiaccio-vault\rust-toolchain.toml)
- JavaScript package manager: `pnpm`

This repository pins Rust `1.94.1`.

Quick check:

```powershell
rustup show
cargo --version
pnpm.cmd --version
```

If PowerShell resolves an older `cargo`, reopen the terminal or prepend `~/.cargo/bin`:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
```

## Development modes

### Main development mode

Use the local API server plus the web client.

```powershell
pnpm.cmd api:fixed
pnpm.cmd web:fixed
```

Default fixed endpoints:

- API health: [http://127.0.0.1:43124/health](http://127.0.0.1:43124/health)
- Web UI: [http://127.0.0.1:1425/](http://127.0.0.1:1425/)

### Direct dev mode

Use this when working on API or web code without fixed runtime startup:

```powershell
pnpm.cmd api:dev
pnpm.cmd web:dev
```

### Desktop shell mode

Desktop exists, but is not the primary workflow right now.

```powershell
pnpm.cmd desktop:fixed
pnpm.cmd desktop:status
pnpm.cmd desktop:stop
```

Tauri dev mode:

```powershell
pnpm.cmd desktop:dev
```

Packaged desktop build:

```powershell
pnpm.cmd desktop:build
```

## Fixed runtime workflow on Windows

Windows tends to lock Rust executables. This repo uses `run\` as the stable execution path.

Important rule:

- after any Rust change that affects API or desktop runtime code, resync the fixed binaries before testing
- do not assume `target\debug` binaries are the ones currently running
- do not keep reusing stale `run\ghiaccio-api.exe` or `run\ghiaccio-desktop.exe`

Use:

```powershell
pnpm.cmd api:fixed
```

What it does:

1. Builds the current desktop frontend bundle
2. Builds fresh Rust binaries
3. Copies them into `run\`
4. Starts the fixed-path API from `run\ghiaccio-api.exe`

If you only need to sync without starting:

```powershell
pnpm.cmd api:sync
```

Related scripts:

- [C:\Users\mail\Documents\git\ghiaccio-vault\scripts\sync-runtime.ps1](C:\Users\mail\Documents\git\ghiaccio-vault\scripts\sync-runtime.ps1)
- [C:\Users\mail\Documents\git\ghiaccio-vault\scripts\start-local-api.ps1](C:\Users\mail\Documents\git\ghiaccio-vault\scripts\start-local-api.ps1)
- [C:\Users\mail\Documents\git\ghiaccio-vault\scripts\start-desktop-shell.ps1](C:\Users\mail\Documents\git\ghiaccio-vault\scripts\start-desktop-shell.ps1)
- [C:\Users\mail\Documents\git\ghiaccio-vault\scripts\start-web.ps1](C:\Users\mail\Documents\git\ghiaccio-vault\scripts\start-web.ps1)

## Running on another machine

There are two practical ways to run this project on another Windows machine.

### Option 1: API + browser client

Use this if the target machine should run the API locally and you are comfortable serving the web UI separately.

Required runtime pieces:

- `run\ghiaccio-api.exe`
- web client static files from `apps\web\dist\`
  - or a local checkout that can run `pnpm.cmd web:fixed`

Notes:

- `apps/web` is not a standalone Windows executable
- the browser UI needs to be served by Vite or another static file server
- if you only copy executables, the API can run but the web UI will not exist unless you also provide the built web assets and a way to serve them

Suggested setup:

1. Copy `run\ghiaccio-api.exe` to the target machine
2. Copy `apps\web\dist\` or the whole repo if you want to use the included scripts
3. Start the API
4. Serve the web UI and point it at that API

### Option 2: Desktop shell

Use this if the target machine should launch a native desktop window.

Required runtime pieces:

- `run\ghiaccio-desktop.exe`
- `run\ghiaccio-api.exe`

Notes:

- the desktop shell talks to the local API, so `ghiaccio-api.exe` is still required
- the desktop frontend is bundled into the desktop executable during the Tauri build
- on Windows, WebView2 runtime must be available

Suggested setup:

1. Copy both `run\ghiaccio-desktop.exe` and `run\ghiaccio-api.exe` to the target machine
2. Start `ghiaccio-api.exe`
3. Start `ghiaccio-desktop.exe`

### Media tool requirements

For metadata extraction and thumbnail generation, the target machine also needs one of:

- `ffmpeg.exe` and `ffprobe.exe` on `PATH`
- explicit configured paths to those binaries
- profile-downloaded copies under the app data `third-party\` directory

Without these, the app can still open its database and UI, but media probe and thumbnail generation will fail.

### Profile and data location

App data is stored per machine under:

```text
%APPDATA%\com.ghiaccio.vault\
```

If you want to migrate an existing library state to another machine, copy the relevant profile directory as well:

```text
%APPDATA%\com.ghiaccio.vault\profiles\<profile-id>\
```

That profile contains:

- `ghiaccio-vault.sqlite3`
- `thumbnails\`
- `third-party\`

### Minimum file list

If the question is strictly "which executables are needed", the answer is:

- browser mode: `ghiaccio-api.exe`
- desktop mode: `ghiaccio-api.exe` and `ghiaccio-desktop.exe`

The browser client itself is not currently packaged as a separate `.exe`.

## Profiles and app data

Runtime data is split by profile under the app data directory.

Typical layout:

```text
%APPDATA%\com.ghiaccio.vault\
  profiles\
    default\
      ghiaccio-vault.sqlite3
      thumbnails\
      third-party\
```

Profile switching changes:

- SQLite database
- thumbnails
- downloaded third-party tools
- profile-scoped settings

## Third-party media tools

Actual metadata extraction and thumbnail generation use `ffmpeg` and `ffprobe`.

Options:

- set explicit `ffmpeg.exe` / `ffprobe.exe` paths in app settings
- leave them blank to rely on `PATH`
- use the app's download flow to place binaries under profile-scoped `third-party\`

These tools are not bundled into the repository.

## Current product capabilities

- multi-root storage model for local disks, external drives, and NAS
- logical assets separated from physical file instances
- local SQLite database with migrations
- profile-separated app data
- thumbnail generation and regeneration
- metadata extraction and media health checks
- review queue, tags, ratings, playback stats
- analytics and duplicate-analysis views
- storage alias analysis and remediation helpers

## Common commands

```powershell
cargo check --workspace
pnpm.cmd --dir apps/web build
pnpm.cmd api:fixed
pnpm.cmd web:fixed
```

Useful package scripts from [C:\Users\mail\Documents\git\ghiaccio-vault\package.json](C:\Users\mail\Documents\git\ghiaccio-vault\package.json):

- `api:dev`
- `api:sync`
- `api:fixed`
- `desktop:fixed`
- `desktop:status`
- `desktop:stop`
- `stack:status`
- `stack:stop`
- `web:dev`
- `web:build`
- `web:fixed`
- `desktop:dev`
- `desktop:build`
- `desktop:web`

## Notes

- The desktop shell is still part of the repo, but main feature work currently targets the web client and local API.
- Worker logic is not fully split into its own crate yet; some heavy processing still lives in `apps/desktop/src-tauri`.
- If the browser or desktop UI suddenly reflects stale Rust behavior, the first thing to suspect is an unsynced `run\` binary.
- Maintenance helpers live under [C:\Users\mail\Documents\git\ghiaccio-vault\scripts](C:\Users\mail\Documents\git\ghiaccio-vault\scripts). Use `stack:status` / `stack:stop` for API and Web, and `desktop:status` / `desktop:stop` for the desktop shell.
