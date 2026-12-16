#!/usr/bin/env python3
"""Enrich dim_mu detail via batch tRPC (1 batch/run)."""

from __future__ import annotations

import json, os, time, urllib.error, urllib.request
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]
RATE_REMAINING = -1.0
RATE_RESET_AT = 0.0


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} mu-detail-sync: {msg}", flush=True)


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


def trpc_batch_post(procedures: list[str], payloads: list[dict], api_key: str = "") -> list[object | None]:
    if not procedures:
        return []
    proc = ",".join(procedures)
    body = {str(i): payloads[i] for i in range(len(payloads))}
    url = f"{API2}/{proc}?batch=1"
    headers = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Mozilla/5.0 (compatible; WarEraCompanion/1.0)"}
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
    out: list[object | None] = [None] * len(procedures)
    items = raw if isinstance(raw, list) else [raw]
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        result = item.get("result", item)
        data = result.get("data") if isinstance(result, dict) else None
        # muMember.getByMu mengembalikan array, bukan object.
        if isinstance(data, (dict, list)):
            out[idx] = data
        elif isinstance(result, dict):
            out[idx] = result
    return out


def sb_headers(key: str, prefer: str = "") -> dict[str, str]:
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "application/json"}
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

    rows = sb_request(sb_base, sb_key, "GET", "dim_mu?select=mu_id,country_id&detail_fetched_at=is.null&order=fetched_at.asc&limit=50")
    if not isinstance(rows, list) or not rows:
        cutoff = datetime.now(timezone.utc).timestamp() - 24 * 3600
        cutoff_iso = datetime.fromtimestamp(cutoff, tz=timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        rows = sb_request(sb_base, sb_key, "GET", "dim_mu?select=mu_id,country_id&detail_fetched_at=lt." + cutoff_iso + "&order=detail_fetched_at.asc&limit=50")
    if not isinstance(rows, list) or not rows:
        log("skip: tidak ada kandidat")
        return 0

    ids: list[str] = []
    for r in rows:
        if isinstance(r, dict):
            mid = str(r.get("mu_id") or "").strip()
            if mid:
                ids.append(mid)
    ids = ids[:50]
    if not ids:
        log("skip: kandidat kosong")
        return 0

    procs = ["mu.getById"] * len(ids)
    payloads = [{"muId": mid} for mid in ids]
    try:
        results = trpc_batch_post(procs, payloads, api_key)
    except urllib.error.HTTPError as err:
        body = ""
        try:
            body = err.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        log(f"batch gagal: {err} body={body}; fallback per-item")
        results = []
        for mid in ids:
            try:
                r = trpc_batch_post(["mu.getById"], [{"muId": mid}], api_key)
                results.append(r[0] if r else None)
            except Exception:
                results.append(None)

    # mu.getById tidak mengirim membersCount. Hitung dari muMember.getByMu
    # (sumber resmi, tidak paginated) agar Members di UI tidak kosong.
    member_counts: dict[str, int] = {}
    try:
        member_rows = trpc_batch_post(
            ["muMember.getByMu"] * len(ids), [{"muId": mid} for mid in ids], api_key
        )
        for mid, data in zip(ids, member_rows):
            if isinstance(data, list):
                member_counts[mid] = len(data)
    except Exception as err:
        log(f"muMember.getByMu gagal: {err}; pakai fallback raw_detail.members")

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    upserts: list[dict] = []
    ok = 0
    for mid, data in zip(ids, results):
        if not isinstance(data, dict):
            continue
        mu = data.get("militaryUnit") if isinstance(data.get("militaryUnit"), dict) else data
        if not isinstance(mu, dict):
            continue
        got_id = str(mu.get("_id") or mu.get("id") or mu.get("muId") or mid).strip()
        country_id = str(mu.get("country") or mu.get("countryId") or mu.get("country_id") or "").strip()
        members = member_counts.get(mid)
        if members is None:
            members = mu.get("membersCount")
        if not isinstance(members, (int, float)):
            members = mu.get("memberCount")
        if not isinstance(members, (int, float)) and isinstance(mu.get("members"), list):
            members = len(mu["members"])
        # damage/wealth locations vary; be defensive
        damage = num(mu.get("damage"))
        wealth = num(mu.get("wealth"))
        rankings = mu.get("rankings") if isinstance(mu.get("rankings"), dict) else {}
        if damage is None:
            v = rankings.get("muDamages") if isinstance(rankings.get("muDamages"), dict) else {}
            damage = num(v.get("value"))
        if wealth is None:
            v = rankings.get("muWealth") if isinstance(rankings.get("muWealth"), dict) else {}
            wealth = num(v.get("value"))
        row = {
            "mu_id": got_id,
            "country_id": country_id or "",
            "name": str(mu.get("name") or ""),
            "avatar_url": (str(mu.get("avatarUrl") or mu.get("avatar") or "") or None),
            "members_count": int(members) if isinstance(members, (int, float)) else None,
            "is_active": mu.get("isActive") if isinstance(mu.get("isActive"), bool) else None,
            "damage": damage,
            "wealth": wealth,
            "source": "getById",
            "detail_fetched_at": now_iso,
            "fetched_at": now_iso,
            "updated_at": now_iso,
            "raw_detail": mu,
        }
        upserts.append(row)
        ok += 1

    for i in range(0, len(upserts), 200):
        sb_request(sb_base, sb_key, "POST", "dim_mu", payload=upserts[i:i + 200], prefer="resolution=merge-duplicates,return=minimal")

    log(f"ids={len(ids)} ok={ok} upserts={len(upserts)}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)
