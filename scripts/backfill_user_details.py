#!/usr/bin/env python3
"""Backfill kolom detail dim_user yang pernah ditimpa country sync.

- username: diambil dari raw_detail->>username (authoritative, dari tRPC).
- level: diambil dari raw_detail.leveling.level.
- buff_end_at/debuff_end_at: diambil dari raw_detail.buffs (API mengirimnya
  bersarang, bukan di root user).
- is_active: null -> false (nilai asli bukan boolean; lihat user_detail_sync).

Dry-run default. Pakai --apply untuk menulis via PostgREST upsert.
"""
from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

KEY_FILE = Path("/opt/era/.postgrest-service-key")
BASE = "http://127.0.0.1:3002/rest/v1"
CHUNK = 500
APPLY = "--apply" in sys.argv


def headers(key: str, prefer: str = "") -> dict[str, str]:
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"}
    if prefer:
        h["Prefer"] = prefer
    return h


def get(key: str, path: str) -> list:
    req = urllib.request.Request(BASE + "/" + path, headers=headers(key))
    return json.loads(urllib.request.urlopen(req, timeout=60).read())


def post(key: str, table: str, rows: list[dict]) -> None:
    body = json.dumps(rows).encode("utf-8")
    req = urllib.request.Request(
        BASE + "/" + table,
        data=body,
        headers={**headers(key, "resolution=merge-duplicates,return=minimal"), "Content-Type": "application/json"},
        method="POST",
    )
    urllib.request.urlopen(req, timeout=60).read()


def main() -> int:
    key = KEY_FILE.read_text().strip()
    rows = get(key, "dim_user?select=user_id,raw_detail&username=eq.&raw_detail=not.is.null&limit=5000")
    payload = [
        {"user_id": r["user_id"], "username": str(r["raw_detail"]["username"])}
        for r in rows
        if isinstance(r.get("raw_detail"), dict) and r["raw_detail"].get("username")
    ]
    print(f"username backfill: {len(payload)} rows dari {len(rows)} kandidat")
    if APPLY:
        for i in range(0, len(payload), CHUNK):
            post(key, "dim_user", payload[i:i + CHUNK])
        print("username: written")

    rows = get(key, "dim_user?select=user_id,raw_detail&level=is.null&raw_detail=not.is.null&limit=5000")
    levels = [
        {"user_id": r["user_id"], "level": int(r["raw_detail"]["leveling"]["level"])}
        for r in rows
        if isinstance(r.get("raw_detail"), dict)
        and isinstance((r["raw_detail"].get("leveling") or {}).get("level"), (int, float))
    ]
    print(f"level backfill: {len(levels)} rows dari {len(rows)} kandidat")
    if APPLY:
        for i in range(0, len(levels), CHUNK):
            post(key, "dim_user", levels[i:i + CHUNK])
        print("level: written")

    rows = get(key, "dim_user?select=user_id,buff_end_at,debuff_end_at,raw_detail&raw_detail=not.is.null&limit=5000")
    buffs: list[dict] = []
    for r in rows:
        b = (r.get("raw_detail") or {}).get("buffs") or {}
        rec: dict = {"user_id": r["user_id"], "buff_end_at": None, "debuff_end_at": None}
        if not r.get("buff_end_at") and isinstance(b.get("buffEndAt"), str):
            rec["buff_end_at"] = b["buffEndAt"]
        if not r.get("debuff_end_at") and isinstance(b.get("debuffEndAt"), str):
            rec["debuff_end_at"] = b["debuffEndAt"]
        if rec["buff_end_at"] or rec["debuff_end_at"]:
            buffs.append(rec)
    print(f"buff/debuff backfill: {len(buffs)} rows dari {len(rows)} kandidat")
    if APPLY:
        for i in range(0, len(buffs), CHUNK):
            post(key, "dim_user", buffs[i:i + CHUNK])
        print("buff/debuff: written")

    inactive = get(key, "dim_user?select=user_id&is_active=is.null&limit=5000")
    print(f"is_active null -> false: {len(inactive)} rows")
    if APPLY:
        for i in range(0, len(inactive), CHUNK):
            post(key, "dim_user", [{"user_id": r["user_id"], "is_active": False} for r in inactive[i:i + CHUNK]])
        print("is_active: written")

    if not APPLY:
        print("dry-run (tambahkan --apply untuk menulis)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
