#!/usr/bin/env python3
"""Crawl user IDs per country (1 country per run) ke dim_user.

Endpoint: user.getUsersByCountry {countryId, limit, cursor}
Catatan: endpoint ini balas ID/list user; isActive detail diambil worker terpisah.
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pg_client import pg_request

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]

RATE_REMAINING = -1.0
RATE_RESET_AT = 0.0


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} user-country-sync: {msg}", flush=True)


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
    return data if isinstance(data, dict) else {}


def main() -> int:
    file_env = load_env()
    api_key = env_get(file_env, "OWNER_API_TOKEN")

    countries = pg_request("GET", "countries?select=country_id,name&order=country_id.asc&limit=500")
    if not isinstance(countries, list) or not countries:
        log("skip: countries kosong")
        return 0

    cursor_rows = pg_request("GET", "upstream_cursor?select=scope,cursor,page,updated_at&procedure=eq.user.getUsersByCountry&limit=1000")
    cursors: dict[str, dict] = {}
    if isinstance(cursor_rows, list):
        for row in cursor_rows:
            if not isinstance(row, dict):
                continue
            scope = str(row.get("scope") or "")
            if not scope:
                continue
            ts = 0.0
            raw_ts = row.get("updated_at")
            if raw_ts:
                s = str(raw_ts).replace("Z", "+00:00")
                try:
                    ts = datetime.fromisoformat(s).timestamp()
                except ValueError:
                    try:
                        ts = datetime.strptime(s[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc).timestamp()
                    except ValueError:
                        ts = 0.0
            cursors[scope] = {
                "cursor": row.get("cursor"),
                "done": row.get("cursor") is None and row.get("page") is not None,
                "ts": ts,
            }

    country = pick_country([c for c in countries if isinstance(c, dict) and c.get("country_id")], cursors)
    if not country:
        log("skip: tidak ada country")
        return 0

    country_id = str(country.get("country_id") or "")
    country_name = str(country.get("name") or country_id)
    state = cursors.get(country_id, {})
    cursor = state.get("cursor")
    if state.get("done"):
        cursor = None

    payload: dict[str, object] = {"countryId": country_id, "limit": 100}
    if isinstance(cursor, str) and cursor:
        payload["cursor"] = cursor

    data = trpc_post("user.getUsersByCountry", payload, api_key)
    items = data.get("items") if isinstance(data, dict) else None
    next_cursor = data.get("nextCursor") if isinstance(data, dict) else None
    if not isinstance(items, list):
        items = []

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    rows: list[dict] = []
    for it in items:
        if not isinstance(it, dict):
            continue
        uid = str(it.get("_id") or it.get("id") or it.get("userId") or "").strip()
        if not uid:
            continue
        rows.append({
            "user_id": uid,
            "country_id": country_id,
            "source": "getUsersByCountry",
            "observed_at": now_iso,
            "fetched_at": now_iso,
            "updated_at": now_iso,
        })

    for i in range(0, len(rows), 500):
        pg_request("POST", "dim_user", rows[i:i + 500], prefer="resolution=merge-duplicates,return=minimal")

    cursor_payload = {
        "procedure": "user.getUsersByCountry",
        "scope": country_id,
        "cursor": next_cursor if isinstance(next_cursor, str) and next_cursor else None,
        "page": (int(state.get("page") or 0) + 1) if isinstance(state.get("page"), (int, float)) else 1,
        "updated_at": now_iso,
    }
    pg_request("POST", "upstream_cursor", cursor_payload, prefer="resolution=merge-duplicates,return=minimal")

    log(f"country={country_name} ({country_id}) rows={len(rows)} next={'yes' if next_cursor else 'done'}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)
