#!/usr/bin/env python3
"""Enrich dim_user detail via batch tRPC (1 batch/run).

Ambil user yang belum punya detail_fetched_at / stale, fetch detail (getUserLite),
upsert is_active/mu/party/level dll.
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]

RATE_REMAINING = -1.0
RATE_RESET_AT = 0.0


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} user-detail-sync: {msg}", flush=True)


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


def trpc_batch_post(procedures: list[str], payloads: list[dict], api_key: str = "") -> list[dict | None]:
    if not procedures:
        return []
    proc = ",".join(procedures)
    body = {str(i): payloads[i] for i in range(len(payloads))}
    url = f"{API2}/{proc}?batch=1"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; WarEraCompanion/1.0)",
    }
    if api_key:
        headers["X-API-Key"] = api_key
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
    attempt = 0
    while True:
        wait_for_rate_limit()
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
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

    out: list[dict | None] = [None] * len(procedures)
    items = raw if isinstance(raw, list) else [raw]
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        result = item.get("result", item)
        data = result.get("data") if isinstance(result, dict) else None
        if isinstance(data, dict):
            out[idx] = data
        elif isinstance(result, dict) and any(k in result for k in ("_id", "id", "username", "user")):
            out[idx] = result
    return out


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
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            raw = res.read().decode("utf-8").strip()
    except urllib.error.HTTPError as err:
        body = ""
        try:
            body = err.read().decode("utf-8", errors="replace")[:500]
        except Exception:
            pass
        raise RuntimeError(f"sb {method} {path[:120]} -> {err.code} {body}") from err
    if not raw:
        return []
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return []


def pick_user_id(u: dict) -> str:
    for k in ("_id", "id", "userId"):
        v = u.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
    user = u.get("user")
    if isinstance(user, str):
        return user.strip()
    if isinstance(user, dict):
        return str(user.get("_id") or user.get("id") or "").strip()
    return ""


def to_bool(v: object) -> bool | None:
    if isinstance(v, bool):
        return v
    return None


def num(v: object) -> float | None:
    try:
        if v is None or v == "":
            return None
        n = float(v)  # type: ignore[arg-type]
        return n if n == n else None
    except (TypeError, ValueError):
        return None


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

    # Ambil kandidat: belum pernah detail, atau stale > 24 jam.
    rows = sb_request(
        sb_base, sb_key, "GET",
        "dim_user?select=user_id,country_id&detail_fetched_at=is.null&order=fetched_at.asc&limit=50",
    )
    if not isinstance(rows, list) or not rows:
        cutoff = datetime.now(timezone.utc).timestamp() - 24 * 3600
        cutoff_iso = datetime.fromtimestamp(cutoff, tz=timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        rows = sb_request(
            sb_base, sb_key, "GET",
            "dim_user?select=user_id,country_id&detail_fetched_at=lt." + cutoff_iso + "&order=detail_fetched_at.asc&limit=50",
        )
    if not isinstance(rows, list) or not rows:
        log("skip: tidak ada kandidat")
        return 0

    ids: list[str] = []
    for r in rows:
        if isinstance(r, dict):
            uid = str(r.get("user_id") or "").strip()
            if uid:
                ids.append(uid)
    ids = ids[:50]
    if not ids:
        log("skip: kandidat kosong")
        return 0

    procs = ["user.getUserById"] * len(ids)
    payloads = [{"userId": uid} for uid in ids]
    try:
        results = trpc_batch_post(procs, payloads, api_key)
    except urllib.error.HTTPError as err:
        body = ""
        try:
            body = err.read().decode("utf-8", errors="replace")[:500]
        except Exception:
            pass
        log(f"batch getUserById gagal: {err} body={body}; fallback per-user")
        results = []
        for uid in ids:
            try:
                r = trpc_batch_post(["user.getUserById"], [{"userId": uid}], api_key)
                results.append(r[0] if r else None)
            except Exception:
                results.append(None)

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    upserts: list[dict] = []
    ok = 0
    for uid, data in zip(ids, results):
        if not isinstance(data, dict):
            continue
        # some responses nest under "user"
        u = data.get("user") if isinstance(data.get("user"), dict) else data
        if not isinstance(u, dict):
            continue
        got_id = pick_user_id(u) or uid
        country_id = str(u.get("country") or u.get("countryId") or u.get("country_id") or "").strip()
        mu_id = str(u.get("mu") or u.get("muId") or u.get("militaryUnit") or u.get("militaryUnitId") or "").strip()
        party_id = str(u.get("party") or u.get("partyId") or "").strip()
        region_id = str(u.get("region") or u.get("regionId") or "").strip()
        leveling = u.get("leveling") if isinstance(u.get("leveling"), dict) else {}
        stats = u.get("stats") if isinstance(u.get("stats"), dict) else {}
        rankings = u.get("rankings") if isinstance(u.get("rankings"), dict) else {}
        wealth_obj = stats.get("wealth") if isinstance(stats.get("wealth"), dict) else {}
        weekly = rankings.get("weeklyUserDamages") if isinstance(rankings.get("weeklyUserDamages"), dict) else {}

        level_val = leveling.get("level") if isinstance(leveling.get("level"), (int, float)) else (u.get("level") if isinstance(u.get("level"), (int, float)) else None)
        wealth_val = num(wealth_obj.get("total"))
        if wealth_val is None:
            wealth_val = num(u.get("wealth") or u.get("money"))
        damage_val = num(stats.get("damagesCount"))
        if damage_val is None:
            damage_val = num(u.get("damage") or u.get("totalDamage"))
        weekly_damage_val = num(weekly.get("value"))
        fights_val = stats.get("fightsCount") if isinstance(stats.get("fightsCount"), (int, float)) else (u.get("fights") if isinstance(u.get("fights"), (int, float)) else None)

        # API menaruh buff/debuff di dalam objek `buffs`, bukan di root user.
        buffs = u.get("buffs") if isinstance(u.get("buffs"), dict) else {}
        buff_end_at = buffs.get("buffEndAt") or u.get("buffEndAt")
        debuff_end_at = buffs.get("debuffEndAt") or u.get("debuffEndAt")
        buff_end_at = buff_end_at if isinstance(buff_end_at, str) and buff_end_at else None
        debuff_end_at = debuff_end_at if isinstance(debuff_end_at, str) and debuff_end_at else None

        skills = u.get("skills") if isinstance(u.get("skills"), dict) else {}
        def _sl(name: str) -> int:
            v = skills.get(name)
            if isinstance(v, dict):
                lv = v.get("level")
                return int(lv) if isinstance(lv, (int, float)) else 0
            return 0
        combat = sum(_sl(k) for k in ("attack","precision","criticalChance","criticalDamages","armor","health","dodge"))
        eco = sum(_sl(k) for k in ("energy","production","companies","management","hunger"))
        if combat == 0 and eco == 0:
            build_type = "new"
        elif combat > eco:
            build_type = "damage"
        elif eco > combat:
            build_type = "eco"
        else:
            build_type = "hybrid"


        row = {
            "user_id": got_id,
            "country_id": country_id or "",
            "mu_id": mu_id or "",
            "party_id": party_id or "",
            "region_id": region_id or "",
            "username": str(u.get("username") or u.get("name") or ""),
            "avatar_url": (str(u.get("avatarUrl") or u.get("avatar") or "") or None),
            "level": int(level_val) if isinstance(level_val, (int, float)) else None,
            "fighting_level": u.get("fightLevel") if isinstance(u.get("fightLevel"), (int, float)) else None,
            "is_active": to_bool(u.get("isActive")),
            "last_active_at": u.get("lastActiveAt") if isinstance(u.get("lastActiveAt"), str) else None,
            "buff_end_at": buff_end_at,
            "debuff_end_at": debuff_end_at,
            "wealth": wealth_val,
            "damage": damage_val,
            "weekly_damage": weekly_damage_val,
            "fights": int(fights_val) if isinstance(fights_val, (int, float)) else None,
            "energy": int(u.get("energy")) if isinstance(u.get("energy"), (int, float)) else None,
            "health": int(u.get("health")) if isinstance(u.get("health"), (int, float)) else None,
            "premium": to_bool(u.get("isPremium") or u.get("premium")),
            "build_type": build_type,
            "source": "getUserById",
            "detail_fetched_at": now_iso,
            "fetched_at": now_iso,
            "updated_at": now_iso,
            "raw_detail": u,
        }
        # Postgres UPSERT butuh semua object punya key yang sama persis.
        # Jangan hapus key; biarkan None -> null (jangan ubah jadi "" karena kolom numeric/timestamptz error).
        upserts.append(row)
        ok += 1

    for i in range(0, len(upserts), 200):
        sb_request(sb_base, sb_key, "POST", "dim_user", payload=upserts[i:i + 200], prefer="resolution=merge-duplicates,return=minimal")

    log(f"ids={len(ids)} ok={ok} upserts={len(upserts)}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)
