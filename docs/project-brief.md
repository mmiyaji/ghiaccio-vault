# Ghiaccio Vault Project Brief

This document is the handoff reference for future LLM sessions.

## Product Summary

Ghiaccio Vault is a Windows-first video organizer.

The product goal is to manage local video files by:

- scanning storage and indexing videos
- generating thumbnails and extracting metadata
- separating storage into logical `inbox` and `organized` areas
- providing a fast desktop triage UI for moving videos from inbox to organized storage
- later exposing a LAN-friendly read-focused UI backed by the same core model
- supporting multiple local disks, removable drives, and NAS paths as inbox sources
- optionally copying favorite files into separate storage

The design intent is closer to an old-school local asset browser than a cloud media manager.

## Architectural Direction

The current direction is:

- desktop shell: `Tauri v2`
- frontend UI: `React + Vite + TypeScript`
- core logic: `Rust`
- persistent store: `SQLite` later
- video probing and thumbnail generation: `ffprobe` / `ffmpeg`

The desktop app is the authority for file operations.
The future LAN UI should not manipulate storage directly.
It should talk to an app-owned API or read model exposed by the desktop/core side.

Important refinement:

- `Inbox` is a logical area, not a single folder
- multiple watch folders across local disks, external drives, and NAS paths can contribute to the inbox
- one logical video asset can have multiple physical file instances on different storage roots

## Why This Stack

The explicit decision was to prefer `Rust` for the core implementation.

Why `Tauri`:

- keeps the desktop shell lightweight compared with Electron
- lets the frontend use modern web UI patterns, which suits thumbnail grids and fast triage
- allows a shared mental model between desktop UI and a future LAN/web UI
- keeps the core logic in Rust, which is the part most worth learning and reusing

Why not split into another repository yet:

- desktop app, shared crates, and future web UI are still tightly coupled
- a monorepo is simpler for early-stage iteration
- separate repos would add unnecessary versioning and release coordination overhead

## Design Direction

The dashboard UI should follow the Digital Agency design direction.

Primary references:

- [Digital Agency Design System](https://design.digital.go.jp/dads/)
- [Service design / design system](https://www.digital.go.jp/policies/servicedesign/designsystem)
- [Color palette](https://design.digital.go.jp/dads/foundations/color/color-palette/)
- [Dashboard design guidebook](https://www.digital.go.jp/resources/dashboard-guidebook)
- [HTML example components](https://github.com/digital-go-jp/design-system-example-components-html)
- [React example components](https://github.com/digital-go-jp/design-system-example-components-react)

### Required UI Principles

- Use the full application window. Do not center the whole app inside a narrow marketing-style canvas.
- Prefer a dashboard layout with a persistent side panel and a main content area.
- Prioritize information hierarchy, operational clarity, and scannability over visual novelty.
- Prefer neutral backgrounds, subdued borders, and restrained blue-accent usage.
- Use dashboard patterns aligned with the Digital Agency guidebook:
  - notification banners
  - summary/KPI blocks
  - tables/data tables
  - chips/labels for status
  - step navigation for setup flows
- Keep components visually calm and administrative rather than promotional.

### Explicitly Avoid

- colorful accent strips on top of cards
- decorative gradients as a primary visual device
- landing-page hero composition that wastes large areas of desktop space
- card-heavy AI-generated dashboard tropes with excessive elevation or ornamental chrome
- visually loud accent colors outside a limited, purposeful role

### Current UI Interpretation

The current dashboard is intentionally:

- full-width
- side-panel based
- table-driven for operational data
- banner-driven for alerts
- compatible with later replacement by DADS-like components
- phrased with user-facing labels such as `保管場所`, `取り込みフォルダ`, and `整理ルール` instead of internal storage-model terminology
- explicit about structure, including a small relationship diagram in the storage settings screen so future sessions should preserve explanatory UI for confusing concepts

Relevant files:

- [apps/desktop/src/App.tsx](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src/App.tsx)
- [apps/desktop/src/App.css](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src/App.css)
- [apps/desktop/src/index.css](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src/index.css)

## Product Boundaries

### Desktop App Responsibilities

- scan configured folders
- detect new and changed videos
- store index and organization state
- generate thumbnails
- read metadata
- execute move/rename/copy jobs
- maintain operation history and recovery information

### Future LAN UI Responsibilities

- browse indexed videos
- filter and search
- review thumbnails and metadata
- send organization actions through an app-controlled boundary

### Core Rule

Only the native app performs destructive file operations.
Storage is modeled explicitly rather than inferred from a single current path.

## Proposed Domain Model

The initial core concepts should look like this:

- `StorageRoot`
  - local, external, or network storage
  - role such as inbox source, library, favorites backup, archive
- `WatchFolder`
  - physical folder to scan or watch
  - belongs to a storage root
  - contributes to logical inbox or organized area
- `AssetArea`
  - `Inbox`
  - `Organized`
- `VideoAsset`
  - logical asset id
  - area
  - review state
  - retention class
  - thumbnail status
  - metadata status
  - tags, rating, comment
- `AssetInstance`
  - physical file placement for an asset
  - storage root id
  - watch folder id
  - path
  - primary/backup/favorite copy kind
  - present/missing/stale status
- `ThumbnailArtifact`
  - primary thumbnail
  - scene thumbnails
  - timecode and source
- `OrganizationPreset`
  - display name
  - target storage root
  - target path template
  - optional naming rule
  - optional tags
  - optional favorite-copy target
- `OrganizationJob`
  - queued/running/succeeded/failed
  - source and destination path
  - source and destination storage roots
  - action type
  - error info

## Repository Structure

Current structure:

```text
ghiaccio-vault/
  apps/
    desktop/              React/Vite frontend for the Tauri desktop app
      src-tauri/          Tauri/Rust desktop shell
  crates/
    api/                  Local HTTP API server for client/server migration
    core/                 Shared domain crate
    db/                   Repository interfaces and DB boundary
    media/                Media probing and thumbnail boundary
    organizer/            Organization planning boundary
  docs/
    project-brief.md      This handoff document
    scan-strategy.md      Target design for inventory scan and thumbnail pipeline
```

Intended near-future structure:

```text
ghiaccio-vault/
  apps/
    desktop/
    web/                  Optional future LAN UI
  crates/
    core/                 Domain types and app-level invariants
    media/                ffmpeg/ffprobe integration
    db/                   SQLite access layer
    organizer/            move rules, presets, job execution
    api/                  optional internal service layer for desktop/LAN UI
  docs/
```

The most important modeling decision is this:

- `VideoAsset` is logical
- `AssetInstance` is physical
- `StorageRoot` and `WatchFolder` define where files live and how they enter the inbox

## Scan And Enrichment Direction

The target scan model is documented in:

- [docs/scan-strategy.md](/C:/Users/mail/Documents/git/ghiaccio-vault/docs/scan-strategy.md)

Future sessions should follow that document when changing:

- recursive scan behavior
- DB indexing of discovered files
- changed/missing file handling
- metadata extraction
- thumbnail generation
- cancellation support
- progress and ETA reporting

The important architectural direction is:

- separate lightweight inventory scan from heavy media enrichment
- avoid running `ffprobe` / `ffmpeg` inline during directory traversal by default
- use queue-driven enrichment for metadata, primary thumbnails, and scene thumbnails
- preserve partial progress on cancellation

## Current Implementation State

Already completed:

- Rust workspace initialized
- `rustup`-managed toolchain pinned in `rust-toolchain.toml`
- root Cargo workspace created
- root pnpm workspace created
- Tauri desktop app scaffolded in `apps/desktop`
- Tauri app connected to workspace crate `ghiaccio-core`
- simple Rust command `app_summary` wired to frontend
- placeholder product-oriented UI replaces default Vite sample
- initial crate boundaries added for `media`, `db`, and `organizer`
- first practical domain types added for assets, metadata, thumbnails, presets, and jobs
- domain model revised to support multiple inbox sources, NAS paths, and multi-instance assets
- initial SQLite schema added in `crates/db/migrations/0001_initial.sql`
- SQLite bootstrap API added via `SqliteDatabase::open`
- initial `ffprobe` execution, metadata parsing, and scene thumbnail planning added in `crates/media`
- desktop settings can now persist custom `ffmpeg.exe` / `ffprobe.exe` paths in SQLite
- scan uses configured media tool paths first and falls back to `PATH` when blank
- desktop settings can auto-download a Windows FFmpeg build from the latest BtbN release into app data and then persist the resolved `ffmpeg.exe` / `ffprobe.exe` paths
- inbox workbench now supports regenerating metadata and thumbnails for the selected asset, plus a bulk action for inbox assets that are still missing media output
- inbox tiles now consume `thumbnailPath` from the backend and show actual thumbnail images when available, with an inline progress bar during media regeneration
- inbox assets now carry a `media_health_status` / `media_health_note`, and the default inbox view excludes problematic media until the user explicitly asks to see it
- a dedicated sequential `順送りレビュー` mode now exists for `New + Healthy` inbox assets, with one-item review, video preview, thumbnail selection, tag suggestions, preset choice, and queue creation for later job execution
- initial storage-aware dashboard screen added in `apps/desktop/src/App.tsx`
- dashboard visual direction aligned with Digital Agency design guidance and dashboard guidebook patterns
- desktop dashboard now reads repository-backed storage roots, watch folders, and presets from SQLite
- first-run seed data bootstraps example inbox sources, storage targets, and organization presets
- sidebar navigation now exposes read-only storage and preset views backed by the same SQLite seed data
- inbox view now shows seeded sample assets and their source storage from SQLite
- storage settings and preset screens now have write commands for adding roots, watch folders, and presets
- inbox view is now a thumbnail-style workbench with selection, metadata detail, preset enqueue, and job execution
- desktop shell now seeds demo files under app data so queued move/copy jobs can be executed locally
- organization jobs now support queueing, execution, copy-for-favorite behavior, and asset history recording
- desktop shell now supports `scan_all_watch_folders` to import newly discovered video files into inbox
- recursive scan now records a `scan session`, performs lightweight inventory-only indexing, and queues media enrichment work instead of probing media inline during traversal
- `regenerate_missing_media` now processes queued media enrichment jobs before falling back to ad hoc regeneration
- local HTTP API server skeleton now exists in `crates/api` with `/health`, `/version`, `/api/v1/dashboard`, `/api/v1/inbox`, `/api/v1/jobs`, and worker-start endpoints for scan/media processing
- browser-mode mock bridge exists in the frontend so Playwright can verify UI flows without a live Tauri bridge
- Playwright E2E coverage exists for dashboard load, scanning, settings creation, preset queueing, and job execution
- storage settings now explain the relationship between `保管場所` → `取り込みフォルダ` → `未整理一覧` directly in the UI
- desktop frontend is now split into shared `app/types.ts`, `app/labels.ts`, and section components under `apps/desktop/src/app/sections`

Current files of interest:

- [Cargo.toml](/C:/Users/mail/Documents/git/ghiaccio-vault/Cargo.toml)
- [rust-toolchain.toml](/C:/Users/mail/Documents/git/ghiaccio-vault/rust-toolchain.toml)
- [package.json](/C:/Users/mail/Documents/git/ghiaccio-vault/package.json)
- [crates/api/src/lib.rs](/C:/Users/mail/Documents/git/ghiaccio-vault/crates/api/src/lib.rs)
- [apps/desktop/package.json](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/package.json)
- [apps/desktop/src-tauri/Cargo.toml](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src-tauri/Cargo.toml)
- [apps/desktop/src-tauri/tauri.conf.json](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src-tauri/tauri.conf.json)
- [apps/desktop/src/desktopApi.ts](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src/desktopApi.ts)
- [apps/desktop/src/app/sections/ReviewSection.tsx](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src/app/sections/ReviewSection.tsx)
- [apps/desktop/playwright.config.ts](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/playwright.config.ts)
- [apps/desktop/tests/app.spec.ts](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/tests/app.spec.ts)
- [crates/core/src/domain.rs](/C:/Users/mail/Documents/git/ghiaccio-vault/crates/core/src/domain.rs)
- [crates/media/src/lib.rs](/C:/Users/mail/Documents/git/ghiaccio-vault/crates/media/src/lib.rs)
- [crates/db/src/lib.rs](/C:/Users/mail/Documents/git/ghiaccio-vault/crates/db/src/lib.rs)
- [crates/db/migrations/0001_initial.sql](/C:/Users/mail/Documents/git/ghiaccio-vault/crates/db/migrations/0001_initial.sql)
- [crates/organizer/src/lib.rs](/C:/Users/mail/Documents/git/ghiaccio-vault/crates/organizer/src/lib.rs)

## Build And Dev Notes

### Rust Toolchain

Use `rustup` as the Rust version manager.
This plays the role closest to `uv` in the Rust ecosystem for toolchain management.

Pinned version:

- Rust `1.94.1`

Important local environment detail on this machine:

- an older Chocolatey `cargo` exists on `PATH`
- desktop scripts force `%USERPROFILE%\.cargo\bin` to the front so Tauri uses the `rustup` toolchain

### Node And pnpm

Use `pnpm.cmd` in PowerShell if script execution blocks `.ps1` wrappers.

Useful commands:

```powershell
pnpm.cmd desktop:web
pnpm.cmd desktop:dev
pnpm.cmd desktop:build
pnpm.cmd --dir apps/desktop e2e
cargo check --workspace
```

Notes:

- `desktop:web` runs the Vite UI only
- `desktop:dev` is the intended desktop dev entrypoint
- `desktop:build` is the intended packaged desktop build entrypoint
- `apps/desktop e2e` runs Playwright against the browser-mode mock bridge

## Build Status

Current verified state:

- `cargo check --workspace` succeeded
- `pnpm.cmd --dir apps/desktop build` succeeded
- `pnpm.cmd --dir apps/desktop e2e` succeeded
- `pnpm.cmd --dir apps/desktop tauri build --debug` succeeded
- SQLite schema bootstrap in `crates/db` compiles successfully
- `cargo test -p ghiaccio-media` succeeded

Verified desktop outputs:

- [target/debug/ghiaccio-desktop.exe](/C:/Users/mail/Documents/git/ghiaccio-vault/target/debug/ghiaccio-desktop.exe)
- [target/debug/bundle/msi/Ghiaccio Vault_0.1.0_x64_en-US.msi](/C:/Users/mail/Documents/git/ghiaccio-vault/target/debug/bundle/msi/Ghiaccio Vault_0.1.0_x64_en-US.msi)
- [target/debug/bundle/nsis/Ghiaccio Vault_0.1.0_x64-setup.exe](/C:/Users/mail/Documents/git/ghiaccio-vault/target/debug/bundle/nsis/Ghiaccio Vault_0.1.0_x64-setup.exe)

The previous disk-space blocker has been resolved.

## Immediate Next Steps

Recommended implementation order:

1. Verify `pnpm.cmd desktop:dev` launches the desktop shell in interactive development mode.
2. Implement real repositories behind `crates/db` for:
   - `storage_roots`
   - `watch_folders`
   - `assets`
   - `asset_instances`
   - `thumbnails`
   - `organization_presets`
   - `organization_jobs`
3. Persist generated thumbnails into the `thumbnails` table and render them in inbox tiles.
4. Add scene thumbnail generation and render real scene strips in the detail pane.
5. Add edit/delete flows for storage roots, watch folders, and presets.
6. Add a small validation flow for configured `ffmpeg` / `ffprobe` paths so users can verify the tools before scanning.
7. Improve job execution with retry controls, conflict review, and offline-storage recovery.
8. Expand asset history into a visible audit log in the UI.

## Design Principles For Future Sessions

- Keep file operations centralized in Rust/native code.
- Treat the frontend as orchestration and presentation, not filesystem authority.
- Keep the monorepo until a concrete operational reason appears to split it.
- Prefer small crates with clear boundaries over a single giant app crate.
- Build the inbox workflow first; advanced browsing can come later.
- Avoid overengineering a server architecture before the desktop workflow exists.
- Model inbox as a logical aggregation of many watch folders.
- Do not assume one asset has exactly one physical file path.
- Preserve the current Digital Agency-inspired dashboard direction unless there is an explicit product reason to change it.

## If You Start A New Session

Start by reading:

1. this file
2. [README.md](/C:/Users/mail/Documents/git/ghiaccio-vault/README.md)
3. [Cargo.toml](/C:/Users/mail/Documents/git/ghiaccio-vault/Cargo.toml)
4. [apps/desktop/src-tauri/Cargo.toml](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src-tauri/Cargo.toml)
5. [crates/core/src/domain.rs](/C:/Users/mail/Documents/git/ghiaccio-vault/crates/core/src/domain.rs)
6. [apps/desktop/src/App.tsx](/C:/Users/mail/Documents/git/ghiaccio-vault/apps/desktop/src/App.tsx)

Then check:

- whether `pnpm.cmd desktop:dev` launches successfully
- whether the next task is architecture work or feature implementation
