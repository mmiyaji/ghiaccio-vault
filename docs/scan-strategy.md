# Scan Strategy

This document defines the intended scan and thumbnail pipeline for Ghiaccio Vault.

It is written for slow or variable storage environments such as:

- external HDD
- removable USB storage
- NAS / SMB shares

The core design goal is:

- avoid expensive random media access during the initial recursive scan
- separate cheap inventory work from expensive media enrichment
- make the whole pipeline cancellable, resumable, and progress-visible

## Design Summary

Use a two-stage pipeline:

1. `inventory scan`
2. `media enrichment`

The inventory scan is lightweight and filesystem-oriented.
The media enrichment stage is heavy and media-oriented.

Do not probe or thumbnail each file immediately when it is discovered during recursive traversal.
Instead:

- enumerate files
- compare against known DB state
- record new/changed/missing state
- enqueue only required media work

This reduces unnecessary `ffprobe` / `ffmpeg` calls and keeps slow disks responsive.

## Why This Strategy

On HDD and NAS, the expensive parts are:

- opening many video files
- random reads into large media files
- repeated `ffprobe` / `ffmpeg` process startup

The relatively cheap parts are:

- directory enumeration
- file name lookup
- basic stat information such as size and timestamps

Therefore the first pass should only gather cheap information.
Heavy media processing should happen later in a controlled worker queue.

## Stage 1: Inventory Scan

### Purpose

Build or refresh a DB-backed index of what files exist under configured watch folders.

### Input

- enabled watch folders
- recursive traversal from the configured top-level directory
- video file extension filter

### Collected Per File

Only lightweight fields should be read here:

- normalized path
- file name
- parent path
- extension
- file size
- modified time
- created time if available
- storage root id
- watch folder id
- first-seen / last-seen scan markers

### Output

Each visited file is classified as one of:

- `new`
- `unchanged`
- `changed`
- `missing`

### Recommended Change Detection

Do not compute a full-file hash for every file during normal scans.
Use a stable versioned fingerprint instead:

- `fp1:{size}:full:{hash}` for small files
- `fp1:{size}:sample:{sample_len}:{head_hash}:{mid_hash}:{tail_hash}` for large files
- fingerprint depends only on file bytes and size
- modified time remains metadata, not the duplicate/change key

Recommended rules:

- same path + same fingerprint => `unchanged`
- same path + fingerprint changed => `changed`
- path not in DB => `new`
- DB record not seen in current scan => `missing`

### Missing File Handling

Do not immediately delete missing files from the DB.

NAS and removable disks can disappear temporarily.
Use a soft-missing model:

- mark `missing`
- keep the record
- update a `missing_since_scan_id`
- only escalate to a stronger missing state after repeated absence or explicit cleanup

## Stage 2: Media Enrichment

### Purpose

Process only files that require expensive work.

This stage should run in worker threads separate from inventory traversal.

### Work Types

Split enrichment into separate job types:

1. `metadata`
2. `primary thumbnail`
3. `scene thumbnails`

This allows the UI to become useful sooner.

### Recommended Priority Order

1. newly discovered files visible in the inbox
2. selected asset in the UI
3. metadata for new/changed files
4. primary thumbnail for new/changed files
5. non-primary scene thumbnails for the rest

This gives faster perceived responsiveness than generating all thumbnails up front.

## Thumbnail Strategy

### Default Target

Target a 5-thumbnail set:

- 1 primary thumbnail
- 4 non-primary scene thumbnails

### Generation Order

Do not block the entire scan on generating all 5 thumbnails.

Preferred order:

1. metadata
2. primary thumbnail
3. scene thumbnails

This keeps inbox browsing usable earlier.

### Re-generation

Support these operations explicitly:

- regenerate missing media
- regenerate selected asset media
- regenerate non-primary thumbnails while preserving primary
- generate one thumbnail at a user-specified time

If an asset has only a primary thumbnail, `regenerate non-primary` should backfill the missing non-primary set rather than doing nothing.

## Queue Model

The system should use explicit queues rather than an implicit loop.

Recommended queues:

- `inventory_scan_sessions`
- `media_enrichment_jobs`

Recommended job subtypes:

- `probe_metadata`
- `generate_primary_thumbnail`
- `generate_scene_thumbnails`

Optional later extension:

- `verify_missing_asset`
- `repair_asset_instances`

## Cancellation Model

Both scan and enrichment must be cancellable.

### Scan Cancellation

Check cancellation regularly:

- per directory
- per file batch

### Enrichment Cancellation

Check cancellation:

- before each queued job
- before each thumbnail subprocess spawn
- after each subprocess completes

If `ffprobe` or `ffmpeg` is running, cancellation should terminate the child process where practical.

### Partial Results

Cancellation should not roll back already committed work.
Partial progress is acceptable and desirable.
The next run should resume from current DB state.

## Progress Reporting

Expose progress separately for inventory and enrichment.

### Inventory Progress

Recommended fields:

- scan session status
- directories visited
- files visited
- candidate video files found
- `new`
- `changed`
- `unchanged`
- `missing`

### Enrichment Progress

Recommended fields:

- metadata completed / total
- primary thumbnails completed / total
- scene thumbnails completed / total
- currently running asset
- current queue depth

Avoid collapsing everything into one percentage.
For slow storage, separate progress views are more understandable.

## ETA Estimation

ETA should be approximate and based on rolling throughput.

Recommended approach:

- maintain a moving average or EMA
- calculate throughput separately for:
  - inventory files per second
  - metadata jobs per minute
  - primary thumbnail jobs per minute
  - scene thumbnail jobs per minute

Only show ETA after enough samples exist.
Before that, show `estimating`.

Because NAS performance varies, prefer wording like:

- `about 12 minutes remaining`

instead of overly precise timestamps.

## Concurrency Recommendations

### Inventory Scan

- usually 1 traversal worker per watch folder is enough
- avoid excessive parallel directory walking on HDD/NAS

### Media Enrichment

Use bounded worker counts.

Recommended starting point:

- metadata workers: `1-2`
- thumbnail workers: `1`

On HDD or NAS, too much concurrency often makes performance worse due to seek and network contention.

## Watcher Strategy

Filesystem watching should be treated as a supplement, not the source of truth.

Recommended policy:

- local SSD: watcher useful
- external HDD: watcher optional
- NAS: scheduled rescan is primary

Always support manual rescan and startup rescan.

## Recommended Database Additions

The current schema should later grow toward these concepts:

- `scan_sessions`
- `scan_session_watch_folders`
- `file_inventory`
- `media_enrichment_jobs`
- `job_progress`
- `last_seen_scan_id`
- `missing_state`
- `content_signature`

### Example Logical Fields

For `file_inventory`:

- asset id
- normalized path
- storage root id
- watch folder id
- file size
- modified time
- created time
- content signature
- first seen scan id
- last seen scan id
- missing state

For `media_enrichment_jobs`:

- job id
- asset id
- job type
- status
- priority
- retries
- queued at
- started at
- finished at
- error

## Suggested Operational Flow

The recommended high-level flow is:

1. start scan session
2. traverse directories and collect lightweight file records
3. classify files into new / changed / unchanged / missing
4. update DB inventory state
5. enqueue metadata jobs for new/changed files
6. enqueue primary thumbnail jobs for new/changed files
7. enqueue scene thumbnail jobs after primary completes
8. allow cancellation at any stage
9. preserve partial progress
10. show separate progress and ETA for scan and enrichment

## Explicit Non-Goals

These are not recommended as the default scan path:

- full-file hashing for every scan
- immediate `ffprobe` per file during recursive traversal
- immediate full 5-thumbnail generation while walking directories
- deleting missing files from DB on first absence
- unbounded parallel thumbnail generation

## Current Gap Versus This Design

The current implementation is simpler than this target model.

Today, the app already supports:

- recursive scan
- metadata extraction
- thumbnail generation
- manual regeneration

But it does not yet fully separate:

- lightweight inventory indexing
- queued enrichment stages
- scan sessions with resumable progress tracking
- robust ETA reporting

Future implementation work should move the codebase toward this document rather than mixing scan and media work more tightly.
