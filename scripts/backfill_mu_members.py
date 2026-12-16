#!/usr/bin/env python3
"""Isi dim_mu.members_count dari muMember.getByMu (authoritative).

Dry-run default; pakai --apply untuk menulis. Fallback ke raw_detail.members
bila endpoint gagal untuk suatu batch.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mu_detail_sync import env_get, load_env, log, sb_request, trpc_batch_post  # noqa: E402

CHUNK = 50
APPLY = "--apply" in sys.argv


def main() -> int:
    file_env = load_env()
    sb_base = env_get(file_env, "SUPABASE_CORE_URL", "SUPABASE_URL", "SUPABASE_BIGDATA_URL").rstrip("/")
    if sb_base and not sb_base.endswith("/rest/v1"):
        sb_base += "/rest/v1"
    sb_key = env_get(file_env, "SUPABASE_CORE_SERVICE_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_BIGDATA_SERVICE_KEY")
    api_key = env_get(file_env, "OWNER_API_TOKEN")
    if not sb_base or not sb_key:
        log("skip: DB credentials belum diset")
        return 0

    rows = sb_request(
        sb_base, sb_key, "GET",
        "dim_mu?select=mu_id,members_count,raw_detail&members_count=is.null&limit=5000",
    )
    if not isinstance(rows, list) or not rows:
        log("skip: tidak ada kandidat")
        return 0
    log(f"kandidat members_count=null: {len(rows)}")

    payload: list[dict] = []
    for i in range(0, len(rows), CHUNK):
        batch = rows[i:i + CHUNK]
        ids = [str(r.get("mu_id") or "") for r in batch if r.get("mu_id")]
        counts: dict[str, int] = {}
        try:
            result = trpc_batch_post(
                ["muMember.getByMu"] * len(ids), [{"muId": mid} for mid in ids], api_key
            )
            for mid, data in zip(ids, result):
                if isinstance(data, list):
                    counts[mid] = len(data)
        except Exception as err:
            log(f"batch {i // CHUNK + 1} gagal: {err}; fallback raw_detail")

        for r in batch:
            mid = str(r.get("mu_id") or "")
            n = counts.get(mid)
            if n is None and isinstance(r.get("raw_detail"), dict) and isinstance(r["raw_detail"].get("members"), list):
                n = len(r["raw_detail"]["members"])
            if n is not None:
                payload.append({"mu_id": mid, "members_count": n})

    log(f"akan di-write: {len(payload)} dari {len(rows)}")
    if APPLY:
        for i in range(0, len(payload), 500):
            sb_request(
                sb_base, sb_key, "POST", "dim_mu",
                payload=payload[i:i + 500],
                prefer="resolution=merge-duplicates,return=minimal",
            )
        log("written")
    else:
        log("dry-run (tambahkan --apply)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
