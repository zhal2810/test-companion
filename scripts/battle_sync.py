#!/usr/bin/env python3
"""Sync battle aktif sekali ke Postgres (active_battles_cache) agar bisa di-share antar cron.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]

def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} battle-sync: {msg}", flush=True)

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

RATE_REMAINING = -1.0
RATE_RESET_AT = 0.0


def note_rate_headers(headers: object) -> None:
    global RATE_REMAINING, RATE_RESET_AT
    if headers is None:
        return
    try:
        remaining = headers.get("ratelimit-remaining")  # type: ignore[attr-defined]
        if remaining is not None:
            RATE_REMAINING = float(remaining)
    except (TypeError, ValueError, AttributeError):
        pass
    try:
        raw = headers.get("ratelimit-reset")  # type: ignore[attr-defined]
        if raw is not None:
            try:
                value = float(raw)
            except (TypeError, ValueError):
                value = parsedate_to_datetime(str(raw)).timestamp()
            RATE_RESET_AT = value if value > 1_000_000_000 else time.time() + value
    except (TypeError, ValueError, AttributeError, OverflowError):
        pass


def wait_for_rate_limit() -> None:
    if RATE_REMAINING == 0 and RATE_RESET_AT:
        delay = RATE_RESET_AT - time.time()
        if delay > 0:
            time.sleep(min(delay + 0.5, 90))


def trpc_post(procedure: str, payload: dict, api_key: str = "") -> dict:
    out = trpc_batch([(procedure, payload)], api_key)
    return out[0] if out else {}

def trpc_batch(calls: list[tuple[str, dict]], api_key: str = "", attempt: int = 0) -> list[dict]:
    """Kirim banyak prosedur dalam 1 POST (protokol ?batch=1), return data per call."""
    if not calls:
        return []
    proc = ",".join(name for name, _ in calls)
    body = {str(i): payload for i, (_, payload) in enumerate(calls)}
    url = f"{API2}/{proc}?batch=1"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; WarEraCompanion/1.0)",
    }
    if api_key:
        headers["X-API-Key"] = api_key
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
    while True:
        wait_for_rate_limit()
        try:
            with urllib.request.urlopen(req, timeout=45) as res:
                note_rate_headers(res.headers)
                raw = json.loads(res.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as err:
            note_rate_headers(err.headers)
            transient = err.code == 429 or err.code in (500, 502, 503, 504, 520, 521, 522, 524)
            if not transient or attempt >= 4:
                raise
            delay = 0.6 * (attempt + 1)
            if err.code == 429 and RATE_RESET_AT:
                delay = max(delay, RATE_RESET_AT - time.time())
            time.sleep(min(max(delay, 0) + 0.5, 90))
            attempt += 1
            continue
    if not isinstance(raw, list):
        return []
    out: list[dict] = []
    for entry in raw:
        result = entry.get("result", {}) if isinstance(entry, dict) else None
        data = result.get("data") if isinstance(result, dict) else None
        out.append(data if isinstance(data, dict) else {})
    return out


def trpc_post_raw(procedure: str, payload: dict, api_key: str = "", attempt: int = 0) -> object:
    """POST tanpa ?batch=1 — dipakai prosedur yang tidak merespons di mode batch."""
    url = f"{API2}/{procedure}"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; WarEraCompanion/1.0)",
    }
    if api_key:
        headers["X-API-Key"] = api_key
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")

    while True:
        wait_for_rate_limit()
        try:
            with urllib.request.urlopen(req, timeout=45) as res:
                note_rate_headers(res.headers)
                raw = json.loads(res.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as err:
            note_rate_headers(err.headers)
            transient = err.code == 429 or err.code in (500, 502, 503, 504, 520, 521, 522, 524)
            if transient and attempt < 4:
                delay = 0.6 * (attempt + 1)
                if err.code == 429 and RATE_RESET_AT:
                    delay = max(delay, RATE_RESET_AT - time.time())
                time.sleep(min(max(delay, 0) + 0.5, 90))
                attempt += 1
                continue
            raise

    result = raw.get("result", {}) if isinstance(raw, dict) else {}
    return result.get("data") if isinstance(result, dict) else None


def to_num(v: object) -> float:
    try:
        return float(v) if v is not None else 0.0
    except (TypeError, ValueError):
        return 0.0


def to_int(v: object, default: int = 0) -> int:
    try:
        if v is None:
            return default
        return int(float(v))
    except (TypeError, ValueError):
        return default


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
    return json.loads(raw) if raw else []

def main() -> int:
    file_env = load_env()
    sb_base = env_get(file_env, "SUPABASE_CORE_URL", "SUPABASE_URL", "SUPABASE_BIGDATA_URL").rstrip("/")
    if sb_base and not sb_base.endswith("/rest/v1"):
        sb_base = sb_base + "/rest/v1"
    sb_key = env_get(file_env, "SUPABASE_CORE_SERVICE_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_BIGDATA_SERVICE_KEY")
    api_key = env_get(file_env, "OWNER_API_TOKEN")

    if not sb_base or not sb_key:
        log("skip: DB credentials belum diset")
        return 0

    # 1. Ambil list battle aktif dari upstream (sekali saja)
    battles: list[dict] = []
    cursor = ""
    for _ in range(10):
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

    if not battles:
        log("tidak ada battle aktif")
        return 0

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    rows = [
        {
            "battle_id": str(b.get("_id") or b.get("id") or "").strip(),
            "battle_data": b,
            "fetched_at": now_iso,
        }
        for b in battles
        if b.get("_id") or b.get("id")
    ]

    # 2. Upsert ke active_battles_cache
    chunk_size = 500
    for i in range(0, len(rows), chunk_size):
        sb_request(sb_base, sb_key, "POST", "active_battles_cache", payload=rows[i:i + chunk_size], prefer="resolution=merge-duplicates,return=minimal")

    # Hapus battle yang sudah tidak aktif agar /battle tidak menampilkan war selesai.
    active_ids = [r["battle_id"] for r in rows if r.get("battle_id")]
    if active_ids:
        id_list = ",".join(active_ids)
        try:
            sb_request(sb_base, sb_key, "DELETE", f"active_battles_cache?battle_id=not.in.({id_list})")
            sb_request(sb_base, sb_key, "DELETE", f"battle_live_round?battle_id=not.in.({id_list})")
        except Exception as err:
            log(f"warn: cleanup stale battle gagal: {err}")

    log(f"synced active battles count={len(rows)}")

    # 3. Isi tabel regions sekali kalau kosong (mapping region battle -> nama)
    try:
        existing = sb_request(sb_base, sb_key, "GET", "regions?select=region_id&limit=1")
        if not existing:
            data = trpc_post_raw("region.getAll", {}, api_key)
            entries: list[dict] = []
            if isinstance(data, dict) and isinstance(data.get("regions"), list):
                entries = [r for r in data["regions"] if isinstance(r, dict)]
            elif isinstance(data, dict):
                for key, rg in data.items():
                    if isinstance(rg, dict):
                        item = dict(rg)
                        item.setdefault("_id", key)
                        entries.append(item)
                    elif isinstance(rg, str):
                        entries.append({"_id": key, "name": rg})
            elif isinstance(data, list):
                entries = [r for r in data if isinstance(r, dict)]

            region_rows: list[dict] = []
            for rg in entries:
                rid = str(rg.get("regionId") or rg.get("_id") or rg.get("id") or "").strip()
                if not rid:
                    continue
                name = str(rg.get("name") or rg.get("regionName") or rg.get("code") or rid)
                region_rows.append({
                    "region_id": rid,
                    "region_name": name,
                    "name": name,
                    "code": str(rg.get("code") or ""),
                    "country_id": str(rg.get("countryId") or rg.get("country") or rg.get("country_id") or ""),
                    "updated_at": now_iso,
                })
            for i in range(0, len(region_rows), chunk_size):
                sb_request(sb_base, sb_key, "POST", "regions", payload=region_rows[i:i + chunk_size], prefer="resolution=merge-duplicates,return=minimal")
            log(f"synced regions count={len(region_rows)}")
            if not region_rows:
                shape = f"dict keys={list(data.keys())[:5]}" if isinstance(data, dict) else (
                    f"list len={len(data)}" if isinstance(data, list) else type(data).__name__
                )
                log(f"warn: region.getAll kosong/format tak dikenali: {shape}")
    except Exception as err:
        log(f"warn: region sync gagal: {err}")

    # 4. Round aktif + damage per sisi dari battle.getLiveBattleData (batch, hemat request)
    battle_ids = [str(r["battle_id"]) for r in rows if r.get("battle_id")]
    live_rows: list[dict] = []
    try:
        for i in range(0, len(battle_ids), 50):
            chunk = battle_ids[i:i + 50]
            results = trpc_batch([("battle.getLiveBattleData", {"battleId": bid}) for bid in chunk], api_key)
            for bid, data in zip(chunk, results):
                rnd = data.get("round") if isinstance(data, dict) else None
                if not isinstance(rnd, dict):
                    continue
                battle_obj = data.get("battle") if isinstance(data, dict) else {}
                round_ids = battle_obj.get("roundIds") if isinstance(battle_obj, dict) else []
                rid = str(rnd.get("roundId") or rnd.get("id") or "").strip()
                round_no = to_int(rnd.get("number") or rnd.get("roundNumber"))
                if round_no <= 0 and isinstance(round_ids, list) and round_ids:
                    round_no = round_ids.index(rid) + 1 if rid in round_ids else len(round_ids)
                live_rows.append({
                    "battle_id": bid,
                    "round_id": rid,
                    "round_number": round_no,
                    "attacker_damages": to_num(rnd.get("attackerDamages")),
                    "defender_damages": to_num(rnd.get("defenderDamages")),
                    "attacker_points": to_num(rnd.get("attackerPoints")),
                    "defender_points": to_num(rnd.get("defenderPoints")),
                    "fetched_at": now_iso,
                })
        for i in range(0, len(live_rows), chunk_size):
            sb_request(sb_base, sb_key, "POST", "battle_live_round", payload=live_rows[i:i + chunk_size], prefer="resolution=merge-duplicates,return=minimal")
        log(f"synced live rounds count={len(live_rows)}")
    except Exception as err:
        log(f"warn: live round sync gagal: {err}")

    return 0

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)