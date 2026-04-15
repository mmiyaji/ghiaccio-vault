#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import time
from dataclasses import dataclass
from pathlib import Path

FULL_FINGERPRINT_LIMIT_BYTES = 8 * 1024 * 1024
MAX_SIGNATURE_SAMPLE_BYTES = 1024 * 1024
FNV1A_OFFSET_BASIS = 0xCBF29CE484222325
FNV1A_PRIME = 0x100000001B3


def hash_bytes(data: bytes) -> int:
    value = FNV1A_OFFSET_BASIS
    for byte in data:
        value ^= byte
        value = (value * FNV1A_PRIME) & 0xFFFFFFFFFFFFFFFF
    return value


def read_signature_chunk(handle, offset: int, length: int) -> bytes:
    handle.seek(offset)
    data = handle.read(length)
    if len(data) != length:
        raise OSError(f"short read while fingerprinting: expected {length}, got {len(data)}")
    return data


def content_signature(path: Path, file_size_bytes: int) -> str:
    with path.open("rb") as handle:
        if file_size_bytes <= FULL_FINGERPRINT_LIMIT_BYTES:
            return f"fp1:{file_size_bytes}:full:{hash_bytes(handle.read()):016x}"

        sample_len = min(MAX_SIGNATURE_SAMPLE_BYTES, max(1, file_size_bytes // 4))
        mid_offset = max(0, (file_size_bytes // 2) - (sample_len // 2))
        tail_offset = max(0, file_size_bytes - sample_len)
        head = read_signature_chunk(handle, 0, sample_len)
        middle = read_signature_chunk(handle, mid_offset, sample_len)
        tail = read_signature_chunk(handle, tail_offset, sample_len)
        return (
            f"fp1:{file_size_bytes}:sample:{sample_len}:"
            f"{hash_bytes(head):016x}:{hash_bytes(middle):016x}:{hash_bytes(tail):016x}"
        )


def decode_db_text(value: bytes | str | None) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", "surrogateescape")
    return value


@dataclass
class BatchStats:
    profile_id: str
    scanned: int = 0
    updated: int = 0
    unchanged: int = 0
    missing: int = 0
    errors: int = 0


def load_profiles(app_root: Path, profile_arg: str | None, all_profiles: bool) -> list[str]:
    if profile_arg:
        return [profile_arg]

    profiles_file = app_root / "profiles.json"
    if profiles_file.exists():
        raw = json.loads(profiles_file.read_text(encoding="utf-8-sig"))
        profile_ids = [profile["id"] for profile in raw.get("profiles", []) if profile.get("id")]
        if profile_ids:
            return profile_ids if all_profiles else [raw.get("currentProfileId") or "default"]

    profiles_root = app_root / "profiles"
    if not profiles_root.exists():
        return ["default"]
    profile_ids = sorted(entry.name for entry in profiles_root.iterdir() if entry.is_dir())
    return profile_ids if all_profiles else [profile_ids[0] if profile_ids else "default"]


def recompute_profile(app_root: Path, profile_id: str, batch_size: int) -> BatchStats:
    stats = BatchStats(profile_id=profile_id)
    db_path = app_root / "profiles" / profile_id / "ghiaccio-vault.sqlite3"
    if not db_path.exists():
        return stats

    connection = sqlite3.connect(str(db_path))
    connection.text_factory = bytes
    now_epoch_ms = int(time.time() * 1000)
    rows = connection.execute(
        """
        SELECT id, path, file_size_bytes, content_signature
        FROM asset_instances
        WHERE path IS NOT NULL AND path != ''
        ORDER BY created_at_epoch_ms ASC
        """
    ).fetchall()

    pending_updates: list[tuple[str, int, str]] = []
    try:
        for instance_id_raw, path_raw, file_size_raw, signature_raw in rows:
            stats.scanned += 1
            instance_id = decode_db_text(instance_id_raw)
            path = Path(decode_db_text(path_raw))
            old_signature = decode_db_text(signature_raw) if signature_raw is not None else None

            if not path.exists():
                stats.missing += 1
                continue

            try:
                file_size = path.stat().st_size if file_size_raw is None else int(file_size_raw)
                new_signature = content_signature(path, file_size)
            except OSError:
                stats.errors += 1
                continue

            if new_signature == old_signature:
                stats.unchanged += 1
                continue

            pending_updates.append((new_signature, now_epoch_ms, instance_id))
            stats.updated += 1

            if len(pending_updates) >= batch_size:
                connection.executemany(
                    "UPDATE asset_instances SET content_signature = ?1, updated_at_epoch_ms = ?2 WHERE id = ?3",
                    pending_updates,
                )
                connection.commit()
                pending_updates.clear()

        if pending_updates:
            connection.executemany(
                "UPDATE asset_instances SET content_signature = ?1, updated_at_epoch_ms = ?2 WHERE id = ?3",
                pending_updates,
            )
            connection.commit()
    finally:
        connection.close()

    return stats


def main() -> int:
    parser = argparse.ArgumentParser(description="Recompute asset_instances.content_signature using the fp1 fingerprint format.")
    parser.add_argument("--app-root", default=os.path.join(os.environ["APPDATA"], "com.ghiaccio.vault"))
    parser.add_argument("--profile", help="Only recompute one profile id")
    parser.add_argument("--all-profiles", action="store_true", help="Recompute every profile found in profiles.json")
    parser.add_argument("--batch-size", type=int, default=200)
    args = parser.parse_args()

    app_root = Path(args.app_root)
    profile_ids = load_profiles(app_root, args.profile, args.all_profiles)
    if not profile_ids:
        print("No profiles found.", file=sys.stderr)
        return 1

    print(f"Recomputing content signatures under {app_root}")
    totals = BatchStats(profile_id="all")
    for profile_id in profile_ids:
        stats = recompute_profile(app_root, profile_id, max(1, args.batch_size))
        totals.scanned += stats.scanned
        totals.updated += stats.updated
        totals.unchanged += stats.unchanged
        totals.missing += stats.missing
        totals.errors += stats.errors
        print(
            f"[{profile_id}] scanned={stats.scanned} updated={stats.updated} "
            f"unchanged={stats.unchanged} missing={stats.missing} errors={stats.errors}"
        )

    print(
        f"[all] scanned={totals.scanned} updated={totals.updated} "
        f"unchanged={totals.unchanged} missing={totals.missing} errors={totals.errors}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
