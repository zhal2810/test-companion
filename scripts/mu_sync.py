#!/usr/bin/env python3
"""Crawl MU list (1 page/run) ke dim_mu.

Endpoint: mu.getManyPaginated {limit, cursor}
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
    print(f"{ts} mu-sync: {msg}", flush=True)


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


def trpc_post(procedure: str, payload: dict, api_key: str = "") -> dict:
    url = f"{API2}/{procedure}"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; WarEraCompanion/1.0)",
    }
    if api_key:
        headers["X-API-Key"] = api_key
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
    attempt = 0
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
    result = raw.get("result", {}) if isinstance(raw, dict) else {}
    data = result.get("data") if isinstance(result, dict) else None
    if isinstance(data, dict):
        return data
    if isinstance(data, list):
        return {"items": data}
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

    cur_rows = sb_request(sb_base, sb_key, "GET", "upstream_cursor?select=scope,cursor,page,updated_at&procedure=eq.mu.getManyPaginated&scope=eq._all&limit=1")
    state = cur_rows[0] if isinstance(cur_rows, list) and cur_rows else {}
    cursor = state.get("cursor")
    done = bool(state.get("cursor") is None and state.get("page") is not None)
    if done:
        cursor = None

    payload: dict[str, object] = {"limit": 100}
    if isinstance(cursor, str) and cursor:
        payload["cursor"] = cursor
    data = trpc_post("mu.getManyPaginated", payload, api_key)
    items = data.get("items") if isinstance(data, dict) else None
    next_cursor = data.get("nextCursor") if isinstance(data, dict) else None
    if not isinstance(items, list):
        items = []

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    rows: list[dict] = []
    for it in items:
        if not isinstance(it, dict):
            continue
        mu_id = str(it.get("_id") or it.get("id") or it.get("muId") or "").strip()
        if not mu_id:
            continue
        country_id = str(it.get("country") or it.get("countryId") or it.get("country_id") or "").strip()
        members = it.get("membersCount")
        if not isinstance(members, (int, float)):
            members = it.get("memberCount")
        rows.append({
            "mu_id": mu_id,
            "country_id": country_id or "",
            "name": str(it.get("name") or ""),
            "avatar_url": (str(it.get("avatarUrl") or it.get("avatar") or "") or None),
            "members_count": int(members) if isinstance(members, (int, float)) else None,
            "is_active": it.get("isActive") if isinstance(it.get("isActive"), bool) else None,
            "damage": float(it.get("damage")) if isinstance(it.get("damage"), (int, float)) else None,
            "wealth": float(it.get("wealth")) if isinstance(it.get("wealth"), (int, float)) else None,
            "source": "getManyPaginated",
            "observed_at": now_iso,
            "fetched_at": now_iso,
            "updated_at": now_iso,
        })

    for i in range(0, len(rows), 200):
        sb_request(sb_base, sb_key, "POST", "dim_mu", payload=rows[i:i + 200], prefer="resolution=merge-duplicates,return=minimal")

    sb_request(sb_base, sb_key, "POST", "upstream_cursor", payload={
        "procedure": "mu.getManyPaginated",
        "scope": "_all",
        "cursor": next_cursor if isinstance(next_cursor, str) and next_cursor else None,
        "page": (int(state.get("page") or 0) + 1) if isinstance(state.get("page"), (int, float)) else 1,
        "updated_at": now_iso,
    }, prefer="resolution=merge-duplicates,return=minimal")

    log(f"rows={len(rows)} next={'yes' if next_cursor else 'done'}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)
