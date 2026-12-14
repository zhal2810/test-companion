#!/usr/bin/env python3
"""Snapshot damage battle per round+side (aktif) ke Postgres.

Sumber:
  - battle.getBattles (isActive=true) -> battle_id
  - battle.getById -> rounds/currentRound damage per side

Tabel:
  - battle_round_damage (detail per round+side)
  - battle_daily_stats (agregat per date_utc + battle_id)

Jalankan:
  python3 scripts/battle_damage_ingest.py

Env:
  SUPABASE_URL / SUPABASE_CORE_URL
  SUPABASE_SERVICE_KEY / SUPABASE_CORE_SERVICE_KEY
  OWNER_API_TOKEN (opsional)
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} battle-damage: {msg}", flush=True)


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
    result = data.get("result", {})
    if isinstance(result, dict):
        return result.get("data") or {}
    return {}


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


def sb_post_rows(base: str, key: str, table: str, rows: list[dict], prefer: str) -> None:
    if not rows:
        return
    url = f"{base}/{table}"
    body = json.dumps(rows).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=sb_headers(key, prefer), method="POST")
    with urllib.request.urlopen(req, timeout=60):
        pass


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


def trpc_post_retry(procedure: str, payload: dict, api_key: str = "", retries: int = 3) -> dict:
    delay = 1.0
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            return trpc_post(procedure, payload, api_key)
        except Exception as e:  # noqa: BLE001
            last_err = e
            msg = str(e)
            if "429" in msg or "Too Many Requests" in msg:
                time.sleep(delay)
                delay *= 2
                continue
            if attempt < retries - 1:
                time.sleep(delay)
                delay *= 2
                continue
            raise
    if last_err:
        raise last_err
    return {}


def pick_side_damage(side_obj: object) -> tuple[float, int]:
    if not isinstance(side_obj, dict):
        return 0.0, 0
    # common shapes
    damage = side_obj.get("damage")
    if damage is None:
        damage = side_obj.get("damages")
    if damage is None:
        damage = side_obj.get("totalDamage")
    if damage is None:
        damage = side_obj.get("damageDealt")
    if damage is None:
        damage = side_obj.get("value")
    # sometimes nested stats
    stats = side_obj.get("stats")
    if isinstance(stats, dict):
        if damage is None:
            damage = stats.get("damage") or stats.get("damages") or stats.get("totalDamage")
    points = side_obj.get("points")
    if damage is None and isinstance(points, dict):
        damage = points.get("damage") or points.get("total")

    hits = side_obj.get("hits")
    if hits is None:
        hits = side_obj.get("hitCount")
    if hits is None:
        hits = side_obj.get("totalHits")
    if hits is None and isinstance(stats, dict):
        hits = stats.get("hits") or stats.get("hitCount")
    return to_num(damage), to_int(hits, 0)


def extract_round_rows(battle: dict, snapshot_at: str) -> list[dict]:
    battle_id = str(battle.get("_id") or battle.get("id") or "").strip()
    if not battle_id:
        return []

    candidates: list[tuple[int | None, dict]] = []

    def add_rounds(obj: object) -> None:
        if isinstance(obj, list):
            for i, r in enumerate(obj, start=1):
                if isinstance(r, dict):
                    candidates.append((i, r))
        elif isinstance(obj, dict):
            # could be map of rounds or a single round object
            looks_like_round = any(k in obj for k in ("attacker", "defender", "round", "roundId", "side"))
            if looks_like_round:
                candidates.append((None, obj))
            else:
                for k, r in obj.items():
                    if isinstance(r, dict):
                        rn = to_int(k, -1)
                        candidates.append((rn if rn >= 0 else None, r))

    raw_rounds = battle.get("rounds")
    raw_history = battle.get("roundsHistory")
    raw_round_history = battle.get("roundHistory")
    add_rounds(raw_rounds)
    add_rounds(raw_history)
    add_rounds(raw_round_history)

    # rounds bisa berupa list ID string -> simpan sebagai slot round_id dari index (detail fetch terpisah nanti)
    if not candidates and isinstance(raw_rounds, list) and raw_rounds:
        # tidak fetch per round (hindari 429); pakai top-level totals sebagai snapshot
        pass

    # fallback: top-level attacker/defender (current totals)
    if isinstance(battle.get("attacker"), dict) or isinstance(battle.get("defender"), dict):
        round_hint = battle.get("currentRound")
        round_id_hint = to_int(round_hint, -1)
        if round_id_hint < 0:
            # kalau currentRound string ID, pakai jumlah round selesai sebagai hint
            round_id_hint = to_int(battle.get("round") or battle.get("currentRoundNumber"), -1)
        candidates.append((round_id_hint if round_id_hint >= 0 else 0, {
            "attacker": battle.get("attacker"),
            "defender": battle.get("defender"),
            "round": round_id_hint if round_id_hint >= 0 else 0,
        }))

    # fallback: currentRound object
    current = battle.get("currentRound")
    if isinstance(current, dict):
        candidates.append((None, current))

    out: list[dict] = []
    seen: set[tuple[str, int, str]] = set()
    for idx, r in candidates:
        round_id = to_int(r.get("round") or r.get("roundId") or r.get("roundNumber") or r.get("index") or r.get("no"), -1)
        if round_id < 0:
            round_id = to_int(r.get("_id") or r.get("id"), -1)
        if round_id < 0 and idx is not None:
            round_id = idx
        if round_id < 0:
            round_id = 0
        for side in ("attacker", "defender"):
            side_obj = r.get(side)
            if side_obj is None and isinstance(r.get("sides"), dict):
                side_obj = r["sides"].get(side)
            damage_total, hit_count = pick_side_damage(side_obj)
            key = (battle_id, round_id, side)
            if key in seen:
                continue
            seen.add(key)
            out.append({
                "battle_id": battle_id,
                "round_id": round_id,
                "side": side,
                "damage_total": damage_total,
                "hit_count": hit_count,
                "snapshot_at": snapshot_at,
            })
    return out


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


def main() -> int:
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

    snapshot_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    date_utc = datetime.now(timezone.utc).date().isoformat()

    battles = collect_active_battles(api_key, max_pages=10)
    battle_ids: list[str] = []
    for b in battles:
        bid = str(b.get("_id") or b.get("id") or "").strip()
        if bid:
            battle_ids.append(bid)

    detail_rows: list[dict] = []
    ok = 0
    fail = 0
    for bid in battle_ids:
        try:
            detail = trpc_post_retry("battle.getById", {"battleId": bid}, api_key, retries=4)
            if not isinstance(detail, dict) or not detail:
                fail += 1
                continue
            rows = extract_round_rows(detail, snapshot_at)
            if not rows:
                # debug once: shape hint
                keys = list(detail.keys())[:12]
                log(f"warn battle={bid} no rows keys={keys}")
            detail_rows.extend(rows)
            ok += 1
        except Exception as e:  # noqa: BLE001
            fail += 1
            log(f"fail battle={bid} err={e}")
        time.sleep(0.6)  # rate limit

    # batch upsert detail
    chunk_size = 100
    for i in range(0, len(detail_rows), chunk_size):
        sb_post_rows(
            sb_base,
            sb_key,
            "battle_round_damage",
            detail_rows[i:i + chunk_size],
            "resolution=merge-duplicates,return=minimal",
        )

    # agregat per battle (dari detail yang baru diambil)
    by_battle: dict[str, float] = {}
    for row in detail_rows:
        bid = str(row["battle_id"])
        by_battle[bid] = by_battle.get(bid, 0.0) + to_num(row.get("damage_total"))

    agg_rows = [
        {"date_utc": date_utc, "battle_id": bid, "total_damage": total}
        for bid, total in by_battle.items()
    ]
    for i in range(0, len(agg_rows), chunk_size):
        sb_post_rows(
            sb_base,
            sb_key,
            "battle_daily_stats",
            agg_rows[i:i + chunk_size],
            "resolution=merge-duplicates,return=minimal",
        )

    log(f"ok battles={ok} fail={fail} round_rows={len(detail_rows)} agg={len(agg_rows)}")
    return 0 if fail == 0 else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:  # noqa: BLE001
        log(f"error: {err}")
        raise SystemExit(1)
