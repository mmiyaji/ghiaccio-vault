# Client-Server Architecture Proposal

This document defines the next architecture step for Ghiaccio Vault.

The goal is to separate:

- UI responsiveness
- heavy file I/O
- database access
- media processing

The immediate trigger for this change is that the current desktop app can become unresponsive while:

- scanning large folders
- reading NAS-backed files
- generating metadata and thumbnails
- serving in-app video playback through the same desktop process

## Direction

Adopt a local client-server model inside the same monorepo.

Short version:

- UI becomes a normal web client
- a local API server becomes the application authority
- workers perform scan and media jobs out of process
- SQLite remains the local source of truth

This keeps the product local-first while removing heavy work from the desktop UI process.

## Target Topology

```text
+-------------------+        HTTP / WebSocket        +------------------+
| Web UI / Desktop  | <----------------------------> | Local API Server |
| Client            |                                |                  |
+-------------------+                                +------------------+
                                                              |
                                                              | DB calls
                                                              v
                                                        +-------------+
                                                        | SQLite      |
                                                        +-------------+
                                                              ^
                                                              |
                                                job dispatch  | progress / result
                                                              |
                                                       +-------------+
                                                       | Worker(s)   |
                                                       +-------------+
                                                              |
                                                              v
                                                     NAS / local files
                                                     ffmpeg / ffprobe
```

## Responsibilities

### Client

The client is responsible for:

- rendering the UI
- requesting data from the API server
- starting jobs through API endpoints
- subscribing to progress updates
- deciding view state only

The client is not responsible for:

- touching the filesystem directly
- reading SQLite directly
- invoking `ffmpeg` or `ffprobe`
- deciding whether a file operation is safe

### Local API Server

The local API server is the application authority.

It is responsible for:

- exposing the read/write API used by the UI
- validating user actions
- reading and writing SQLite
- creating and tracking jobs
- managing worker processes
- exposing progress and activity state
- serving safe media streams or thumbnails when needed

### Worker

Workers are responsible for:

- directory traversal
- file inventory
- metadata extraction
- thumbnail generation
- organization job execution

Workers must not own UI state.
They should communicate through the API server boundary.

## Proposed Repository Structure

Target structure:

```text
ghiaccio-vault/
  apps/
    desktop/            optional desktop shell or local launcher
    web/                React web client
  crates/
    core/               domain types and invariants
    db/                 SQLite repositories
    media/              ffmpeg / ffprobe boundary
    organizer/          move and preset logic
    api/                local API server
    worker/             background job execution
```

Notes:

- `apps/desktop` can remain as a thin launcher for the web client
- the `web` app should be able to run in a browser without Tauri-specific APIs
- `core`, `db`, `media`, and `organizer` remain reusable

## Runtime Modes

The architecture should support these modes:

### Local desktop mode

- start local API server on loopback
- start desktop shell or browser client
- desktop shell points to local API

### Browser mode

- start local API server
- open `apps/web`
- use the same API and job model

Current dev convention:

- API default during migration: `http://127.0.0.1:43121`
- Web dev UI default during migration: `http://127.0.0.1:1423`
- set `VITE_API_BASE_URL` explicitly before starting `apps/web`

### Future LAN read mode

- expose read-only or limited-write API on LAN
- keep destructive file operations behind local policy

## API Shape

The first API does not need to be large.
It should mirror the current desktop commands, but over HTTP.

Versioning policy:

- use path versioning from the start
- current prefix: `/api/v1`
- expose `/health` and `/version` outside the versioned namespace
- return both API version and DB schema version from `/version`
- treat UI/API compatibility and API/worker compatibility as explicit contracts

### Read endpoints

- `GET /api/bootstrap`
- `GET /api/dashboard`
- `GET /api/storage-roots`
- `GET /api/watch-folders`
- `GET /api/presets`
- `GET /api/inbox`
- `GET /api/review-queue`
- `GET /api/assets/{assetId}`
- `GET /api/jobs`
- `GET /api/jobs/{jobId}`

### Mutation endpoints

- `POST /api/storage-roots`
- `PATCH /api/storage-roots/{id}`
- `DELETE /api/storage-roots/{id}`
- `POST /api/storage-roots/{id}/folder-selection`
- `POST /api/presets`
- `PATCH /api/presets/{id}`
- `DELETE /api/presets/{id}`
- `POST /api/scan-jobs`
- `POST /api/media-jobs/process-queue`
- `POST /api/assets/{assetId}/media/regenerate`
- `POST /api/assets/{assetId}/thumbnails/select-primary`
- `POST /api/assets/{assetId}/thumbnails/generate`
- `POST /api/assets/{assetId}/thumbnails/{thumbnailId}/pin-toggle`
- `POST /api/review/apply`
- `POST /api/review/defer`

### Progress channel

Use one of:

- `WebSocket`
- `Server-Sent Events`

Recommended first choice:

- `WebSocket`

Reason:

- one connection can carry scan progress, media progress, job updates, and health signals

Event types should include:

- `scan.started`
- `scan.progress`
- `scan.completed`
- `scan.failed`
- `media.started`
- `media.progress`
- `media.completed`
- `media.failed`
- `job.updated`
- `storage.updated`

## Job Model

The local API server should own a generic job registry.

Each job should have:

- `job_id`
- `job_type`
- `status`
- `created_at`
- `started_at`
- `updated_at`
- `finished_at`
- `progress_current`
- `progress_total`
- `message`
- `payload`
- `error`

Job types:

- `scan`
- `media_enrichment`
- `organization`

Status values:

- `queued`
- `starting`
- `running`
- `succeeded`
- `failed`
- `cancelled`

This model should become the single source for progress UI.

## Media Delivery

The current app uses local asset protocol URLs from the desktop process.
That is exactly the area we want to stop depending on.

The new design should separate media delivery from desktop internals.

### Thumbnails

Serve thumbnails through:

- `GET /media/thumbnails/{assetId}/{file}`

### Video preview

Two strategies should coexist:

1. Local stream endpoint
- `GET /media/video/{assetId}`
- supports range requests
- used for in-browser preview

2. External player launch endpoint
- `POST /api/assets/{assetId}/open-external`
- used when file access is remote or preview is unsafe

Policy idea:

- prefer in-browser preview for local disks
- prefer external player for NAS or slow roots

## Desktop Shell Role

If we keep Tauri, it should become a thin launcher only.

Responsibilities left in the desktop shell:

- boot local API server if not running
- open the web client
- provide minimal OS integration if needed

The desktop shell should not:

- own scan logic
- own media processing logic
- serve as the main filesystem authority

This keeps Tauri optional instead of central.

## Suggested Rust Stack

Recommended first pass:

- API server: `axum`
- async runtime: `tokio`
- background coordination: `tokio::process`, `tokio::sync`
- event fanout: `tokio::sync::broadcast`
- serialization: `serde`

Reasons:

- straightforward HTTP + WebSocket support
- easy fit with the current Rust crates
- good ecosystem for local APIs and background tasks

## Migration Plan

### Phase 1

Create server and client boundaries without changing the domain model.

- add `crates/api`
- define API DTOs
- move current Tauri command logic into reusable service functions
- keep Tauri temporarily calling those service functions

Outcome:

- command handlers become thin wrappers
- API routes can reuse the same service layer

### Phase 2

Move heavy jobs behind the API server job runner.

- add `crates/worker`
- API server spawns worker processes
- progress is written to DB and broadcast to clients

Outcome:

- scan and media processing no longer depend on the desktop process

### Phase 3

Introduce a pure web client.

- add `apps/web`
- move UI off `invoke`
- replace desktop bridge with HTTP client + WebSocket client

Outcome:

- UI can run in browser or inside a thin desktop shell

### Phase 4

Reduce Tauri to launcher status or remove it.

- keep it only if native packaging still adds value
- otherwise package the web client and local API differently

## First Implementation Slice

The first meaningful slice should be small enough to ship while proving the new direction.

Recommended slice:

1. add `crates/api`
2. expose:
   - `GET /api/dashboard`
   - `GET /api/inbox`
   - `POST /api/scan-jobs`
   - `POST /api/media-jobs/process-queue`
3. move scan/media worker launch into the API crate
4. keep the current desktop UI, but switch only scan/media actions to HTTP

Why this slice:

- it attacks the current freeze problem first
- it does not require full UI migration
- it validates worker lifecycle, progress, and server ownership

## Risks

### Process lifecycle

If the API server is local-only, desktop boot and shutdown behavior must be reliable.

### Duplicate state models

Do not keep one DTO set for Tauri and another for HTTP.
Create shared response models early.

### Media streaming complexity

Range requests and NAS behavior need careful handling.
This should be treated as a dedicated design item, not an afterthought.

### Scope creep

Do not rebuild every screen before moving the heavy-job path.
Solve scan/media control first.

## Recommendation

Proceed with the local API server architecture.

Immediate next implementation target:

- create `crates/api`
- extract shared service functions from the current Tauri app
- route scan and media processing through the API server first
- keep Tauri as a temporary shell until the web client is ready

## Session Handoff Notes

Important operational notes for future sessions:

- the Web UI and API server should be started as separate processes
- always verify API reachability with `/health` before debugging the UI
- Windows may keep `ghiaccio-api.exe` locked after exit; when that happens, build to a fresh `--target-dir` such as `target-api-temp3`
- if the Web UI reports `Failed to parse URL from http://127.0.0.1:43122 /...`, restart it with a clean `VITE_API_BASE_URL` value because a trailing space was included
- if video preview requests hang or fail, distinguish:
  - stale UI talking to the wrong API port
  - API process built from an older temp target
  - NAS / UNC authentication or lockout problems on the underlying media path
