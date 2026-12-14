#!/usr/bin/env python3
"""Scan battle aktif WarEra dan tulis pemakaian ammo harian (UTC) ke Postgres.

Sumber: battle.getBattles (isActive=true) -> currentRound.<side>.lastHits[]
Dedup  : ammo_hits.hit_id (primary key)
Agregat: ammo_usage_daily(date_utc, ammo, hits, total_damage)

Jalankan:
  python3 scripts/ammo_usage_daily.py
  python3 scripts/ammo_usage_daily.py --max-pages 5

Env (dari /opt/era/.env atau environment):
  SUPABASE_URL / SUPABASE_CORE_URL
  SUPABASE_SERVICE_KEY / SUPABASE_CORE_SERVICE_KEY
  OWNER_API_TOKEN (opsional, untuk header X-API-Key ke api2)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} ammo-usage: {msg}", flush=True)


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    path = REPO_ROOT / ".env"
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip()
    return env


def env_get(file_env: dict[str, str], *names: str, default: str = "") -> str:
    for name in names:
        val = os.environ.get(name) or file_env.get(name) or ""
        if val:
            return val
    return default


def trpc_post(procedure: str, payload: dict, api_key: str = "") -> dict:
    url = f"{API2}/{procedure}"
    body = json.dumps(payload).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; WarEraCompanion/1.0)",
    }
    if api_key:
        headers["X-API-Key"] = api_key
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=30) as res:
        data = json.loads(res.read().decode("utf-8"))
    return data.get("result", {}).get("data") or {}


def sb_headers(key: str, prefer: str = "") -> dict[str, str]:
    h = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if prefer:
        h["Prefer"] = prefer
    return h


def sb_request(base: str, key: str, method: str, path: str, *, payload: object = None, prefer: str = "") -> object:
    url = f"{base}/{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=sb_headers(key, prefer), method=method)
    with urllib.request.urlopen(req, timeout=60) as res:
        raw = res.read().decode("utf-8").strip()
    if not raw:
        return []
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return []


def sb_post_rows(base: str, key: str, table: str, rows: list[dict], prefer: str) -> list[dict]:
    if not rows:
        return []
    data = sb_request(base, key, "POST", table, payload=rows, prefer=prefer)
    return data if isinstance(data, list) else []


def norm_ammo(value: object) -> str:
    if isinstance(value, dict):
        value = value.get("code") or value.get("_id") or value.get("id") or "-"
    text = str(value).strip() if value is not None else "-"
    return text if text and text.lower() not in ("none", "null", "-") else "-"


def pick_hit(hit: dict, battle_id: str, side: str, fetched_at: str) -> dict | None:
    if not isinstance(hit, dict):
        return None
    hit_id = str(hit.get("_id") or hit.get("id") or "").strip()
    ammo = norm_ammo(hit.get("ammo"))
    hit_at = str(hit.get("hitAt") or "").strip()
    if not hit_id or ammo == "-" or not hit_at:
        return None
    try:
        dt = datetime.fromisoformat(hit_at.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt = dt.astimezone(timezone.utc)
    damages = hit.get("damages")
    try:
        damages_f = float(damages) if damages is not None else 0.0
    except (TypeError, ValueError):
        damages_f = 0.0
    return {
        "hit_id": hit_id,
        "battle_id": battle_id,
        "side": side,
        "ammo": ammo,
        "damages": damages_f,
        "hit_at": dt.isoformat().replace("+00:00", "Z"),
        "fetched_at": fetched_at,
        "date_utc": dt.date().isoformat(),
    }


def collect_active_battles(api_key: str, max_pages: int) -> list[dict]:
    battles: list[dict] = []
    cursor = ""
    for _ in range(max_pages):
        payload: dict[str, object] = {"isActive": True, "limit": 100}
        if cursor:
            payload["cursor"] = cursor
        data = trpc_post("battle.getBattles", payload, api_key)
        items = data.get("items") if isinstance(data, dict) else None
        if not isinstance(items, list) or not items:
            break
        battles.extend([b for b in items if isinstance(b, dict)])
        next_cursor = data.get("nextCursor") if isinstance(data, dict) else None
        if not isinstance(next_cursor, str) or not next_cursor or next_cursor == cursor:
            break
        cursor = next_cursor
    return battles


def recompute_days(base: str, key: str, dates: list[str]) -> int:
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    upserts = 0
    for date_utc in sorted(set(dates)):
        start = f"{date_utc}T00:00:00Z"
        end_dt = datetime.fromisoformat(start.replace("Z", "+00:00")) + timedelta(days=1)
        end = end_dt.isoformat().replace("+00:00", "Z")
        agg: dict[str, dict[str, float | int]] = {}
        offset = 0
        page_size = 1000
        while True:
            params = (
                "select=ammo,damages"
                f"&hit_at=gte.{urllib.parse.quote(start, safe='')}"
                f"&hit_at=lt.{urllib.parse.quote(end, safe='')}"
                f"&limit={page_size}&offset={offset}"
            )
            rows = sb_request(base, key, "GET", f"ammo_hits?{params}")
            if not isinstance(rows, list) or not rows:
                break
            for row in rows:
                ammo = str((row or {}).get("ammo") or "").strip()
                if not ammo:
                    continue
                slot = agg.setdefault(ammo, {"hits": 0, "damage": 0.0})
                slot["hits"] = int(slot["hits"]) + 1
                try:
                    slot["damage"] = float(slot["damage"]) + float((row or {}).get("damages") or 0.0)
                except (TypeError, ValueError):
                    pass
            if len(rows) < page_size:
                break
            offset += page_size
        if not agg:
            continue
        payload = [
            {
                "date_utc": date_utc,
                "ammo": ammo,
                "hits": int(v["hits"]),
                "total_damage": float(v["damage"]),
                "updated_at": now_iso,
            }
            for ammo, v in agg.items()
        ]
        sb_post_rows(base, key, "ammo_usage_daily", payload, "resolution=merge-duplicates,return=minimal")
        upserts += len(payload)
    return upserts


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="Ingest pemakaian ammo harian (UTC) dari battle aktif.")
    ap.add_argument("--max-pages", type=int, default=20, help="maks halaman battle aktif (default 20)")
    args = ap.parse_args(argv)

    file_env = load_env()
    sb_base = env_get(file_env, "SUPABASE_CORE_URL", "SUPABASE_URL", "SUPABASE_BIGDATA_URL").rstrip("/")
    if sb_base and not sb_base.endswith("/rest/v1"):
        sb_base = sb_base + "/rest/v1"
    sb_key = env_get(
        file_env,
        "SUPABASE_CORE_SERVICE_KEY",
        "SUPABASE_SERVICE_KEY",
        "SUPABASE_BIGDATA_SERVICE_KEY",
    )
    api_key = env_get(file_env, "OWNER_API_TOKEN")

    if not sb_base or not sb_key:
        log("skip: SUPABASE_URL/SUPABASE_SERVICE_KEY belum diset")
        return 0

    battles = collect_active_battles(api_key, max(1, args.max_pages))
    fetched_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    hits: list[dict] = []
    seen: set[str] = set()
    for b in battles:
        battle_id = str(b.get("_id") or b.get("id") or "").strip()
        current = b.get("currentRound")
        if not battle_id or not isinstance(current, dict):
            continue
        for side in ("attacker", "defender"):
            side_obj = current.get(side)
            if not isinstance(side_obj, dict):
                continue
            last_hits = side_obj.get("lastHits")
            if not isinstance(last_hits, list):
                continue
            for hit in last_hits:
                row = pick_hit(hit if isinstance(hit, dict) else {}, battle_id, side, fetched_at)
                if not row or row["hit_id"] in seen:
                    continue
                seen.add(row["hit_id"])
                hits.append(row)

    touched_dates = sorted({row["date_utc"] for row in hits})
    # Selalu refresh hari ini UTC agar agregat tetap segar walau tidak ada hit baru.
    today_utc = datetime.now(timezone.utc).date().isoformat()
    if today_utc not in touched_dates:
        touched_dates.append(today_utc)

    inserted = 0
    chunk_size = 500
    for i in range(0, len(hits), chunk_size):
        chunk = hits[i:i + chunk_size]
        payload = [
            {
                "hit_id": row["hit_id"],
                "battle_id": row["battle_id"],
                "side": row["side"],
                "ammo": row["ammo"],
                "damages": row["damages"],
                "hit_at": row["hit_at"],
                "fetched_at": row["fetched_at"],
            }
            for row in chunk
        ]
        res = sb_post_rows(base=sb_base, key=sb_key, table="ammo_hits", rows=payload,
                           prefer="resolution=ignore-duplicates,return=representation")
        inserted += len(res)

    upserts = recompute_days(sb_base, sb_key, touched_dates)
    log(
        f"ok battles={len(battles)} hits={len(hits)} inserted={inserted} dates={len(touched_dates)} upserts={upserts}"
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv[1:]))
    except Exception as err:  # noqa: BLE001
        log(f"error: {err}")
        raise SystemExit(1)
