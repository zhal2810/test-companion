#!/usr/bin/env python3
"""Generic raw ingest runner.

Reads public.ingest_endpoint_catalog (enabled=true), fetches tRPC procedures,
stores payloads into ingest_raw_latest / ingest_raw_events, honours TTL and
rate-limit headers. Batch tRPC max 50 procedures per POST.

Usage:
  python3 ingest_runner.py                 # all enabled due procedures
  python3 ingest_runner.py --tier high     # only tier=high
  python3 ingest_runner.py --proc country.getCountryById
  python3 ingest_runner.py --limit 10      # max procedures per run
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

API2 = "https://api2.warera.io/trpc"
REPO_ROOT = Path(__file__).resolve().parents[1]

RATE_REMAINING = -1.0
RATE_RESET_AT = 0.0

# Params strategy per procedure.
#   "none"  -> {}
#   "page"  -> {limit:100, cursor:<upstream_cursor>} (1 page/run, global scope)
#   "id"    -> one call per harvested id from source procedure
ID_PLAN: dict[str, tuple[str, str, str]] = {
    # proc: (source_procedure, id_field_in_source_item, target_param_name)
    "country.getCountryById": ("country.getAllCountries", "_id", "countryId"),
    "country.getUnrestData": ("country.getAllCountries", "_id", "countryId"),
    "country.getStrategicResourceBonuses": ("country.getAllCountries", "_id", "countryId"),
    "countryDiplomacy.getByCountry": ("country.getAllCountries", "_id", "countryId"),
    "government.getByCountryId": ("country.getAllCountries", "_id", "countryId"),
    "government.getCongressSeats": ("country.getAllCountries", "_id", "countryId"),
    "stateArmyExpense.getOverview": ("country.getAllCountries", "_id", "countryId"),
    "stateArmyExpense.getLedger": ("country.getAllCountries", "_id", "countryId"),
    "alliance.getById": ("country.getAllCountries", "allianceId", "allianceId"),
    "alliance.getStrategicResourceBonuses": ("country.getAllCountries", "allianceId", "allianceId"),
    "company.getById": ("company.getCompanies", None, "companyId"),
    "tournament.getById": ("tournament.getManyPaginated", "_id", "tournamentId"),
    "tournamentTeam.getByTournamentId": ("tournament.getManyPaginated", "_id", "tournamentId"),
    "tournamentTeam.getById": ("tournamentTeam.getByTournamentId", "_id", "tournamentTeamId"),
    "tradingOrder.getTopOrders": ("gameConfig.getGameConfig", "__keys__", "itemCode"),
    "gameStat.getEquipmentAvgByCode": ("gameConfig.getGameConfig", "__keys__", "itemCode"),
    "round.getLastHits": ("round.getById", "path:rounds", "roundId"),
    "rankingSnapshot.getEntityRecentRanks": ("country.getAllCountries", "_id", "entityId"),
    "rankingSnapshot.getHistory": ("country.getAllCountries", "_id", "entityId"),
    "employee.getCompanyEmployees": ("company.getCompanies", None, "companyId"),
    "employee.getCompanyRoster": ("company.getCompanies", None, "companyId"),
    "employee.getCompanyEstimate": ("company.getCompanies", None, "companyId"),
    "employee.getManagerPointValue": ("company.getCompanies", None, "companyId"),
    "manager.getByCompanyId": ("company.getCompanies", None, "companyId"),
    "employee.getById": ("employee.getCompanyEmployees", "_id", "employeeId"),
    "donation.getManyPaginated": ("country.getAllCountries", "_id", "countryId"),
    "round.getById": ("round.getLastHits", "roundId", "roundId"),
    "battle.getLiveBattleData": ("round.getById", "path:battle", "battleId"),
}
PAGE_PROCS = {
    "event.getEventsPaginated",
    "tournament.getManyPaginated",
    "transaction.getPaginatedTransactions",
}

# company.getCompanies is per-user ({userId, perPage}) and the API returns only
# the first item when several entries share one procedure, so call it singly.
PER_USER_PROCS = {"company.getCompanies"}
COMPANY_USER_TTL_SEC = 6 * 3600
COMPANY_USER_RAW_LIMIT = 10000

# tRPC procedures declared with `void` input: omit the key from batch body entirely.
VOID_PROCS = {
    "gameStat.getWorldDevelopment",
    "gameStat.getPpMoneyValue",
    "gameStat.getMilestoneStats",
    "gameStat.getPpMoneyValueByItem",
}

# Required constant params for procedures with enum/array inputs.
FIXED_PARAMS: dict[str, dict] = {
    "rankingSnapshot.getHistory": {"rankingType": "countryDamages", "range": "30d"},
    "rankingSnapshot.getPreviousRanks": {"rankingType": "countryDamages"},
    "tradingOrder.getTopOrdersPerItemCode": {},  # filled with itemCodes below
}


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} ingest-runner: {msg}", flush=True)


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


def trpc_batch_post(procedures: list[str], payloads: list[dict], api_key: str = "", void_flags: list[bool] | None = None) -> list[tuple[object, int, str]]:
    """Return (data, http_status, error_msg) per call. Never raise on per-item error."""
    if not procedures:
        return []
    proc = ",".join(procedures)
    flags = void_flags or [False] * len(procedures)
    body = {str(i): payloads[i] for i in range(len(payloads)) if not flags[i]}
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
    raw: object = None
    http_status = 200
    while True:
        wait_for_rate_limit()
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                note_rate_headers(res.headers)
                http_status = res.status
                raw = json.loads(res.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as err:
            note_rate_headers(err.headers)
            http_status = err.code
            transient = err.code == 429 or err.code in (500, 502, 503, 504, 520, 521, 522, 524)
            body_txt = ""
            try:
                body_txt = err.read().decode("utf-8", errors="replace")[:300]
            except Exception:
                pass
            if not transient or attempt >= 4:
                return [(None, http_status, body_txt) for _ in procedures]
            delay = 0.6 * (attempt + 1)
            if err.code == 429 and RATE_RESET_AT:
                delay = max(delay, RATE_RESET_AT - time.time())
            time.sleep(min(max(delay, 0) + 0.5, 90))
            attempt += 1

    items = raw if isinstance(raw, list) else [raw]
    out: list[tuple[object, int, str]] = []
    for idx in range(len(procedures)):
        item = items[idx] if idx < len(items) else None
        if not isinstance(item, dict):
            out.append((None, http_status, "invalid batch item"))
            continue
        if "error" in item:
            err = item["error"]
            msg = json.dumps(err, ensure_ascii=False)[:500] if not isinstance(err, str) else err[:500]
            out.append((None, 400, msg))
            continue
        result = item.get("result", item)
        data = result.get("data") if isinstance(result, dict) else None
        if data is None and isinstance(result, dict):
            data = result
        out.append((data, http_status, ""))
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


def digest(value: object) -> str:
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def clean_params(params: dict) -> dict:
    return {k: v for k, v in params.items() if v is not None and v != ""}


def extract_items(data: object) -> list:
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ("items", "rows", "countries", "regions", "alliances", "companies",
                    "tournaments", "events", "transactions", "orders", "offers", "users"):
            v = data.get(key)
            if isinstance(v, list):
                return v
    return []


def harvest_ids(data: object, field: str | None) -> list[str]:
    if field == "__keys__":
        obj = data.get("items") if isinstance(data, dict) else None
        if isinstance(obj, dict):
            return [str(k).strip() for k in obj.keys() if str(k).strip()]
        return []
    if isinstance(field, str) and field.startswith("path:"):
        cur: object = data
        for part in field[5:].split("."):
            cur = cur.get(part) if isinstance(cur, dict) else None
        if isinstance(cur, list):
            return [str(x).strip() for x in cur if isinstance(x, (str, int)) and str(x).strip()]
        if isinstance(cur, str) and cur.strip():
            return [cur.strip()]
        return []
    items = extract_items(data)
    ids: list[str] = []
    for it in items:
        if isinstance(it, str):
            if it.strip():
                ids.append(it.strip())
            continue
        if not isinstance(it, dict):
            continue
        candidates = [field] if field else ["_id", "id", "countryId", "companyId", "allianceId", "tournamentId", "teamId"]
        for k in candidates:
            v = it.get(k)
            if isinstance(v, str) and v.strip():
                ids.append(v.strip())
                break
    # unique preserve order
    seen: set[str] = set()
    out: list[str] = []
    for x in ids:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


def existing_hashes(
    sb_base: str, sb_key: str, procedure: str, limit: int = 1000,
) -> set[str]:
    rows = sb_request(
        sb_base, sb_key, "GET",
        f"ingest_raw_latest?select=params_hash&procedure=eq.{urllib.parse.quote(procedure)}&limit={limit}",
    )
    if not isinstance(rows, list):
        return set()
    return {str(r.get("params_hash") or "") for r in rows if isinstance(r, dict)}


def get_cursor(sb_base: str, sb_key: str, procedure: str) -> tuple[str | None, int]:
    rows = sb_request(
        sb_base, sb_key, "GET",
        f"upstream_cursor?select=cursor,page,updated_at&procedure=eq.{urllib.parse.quote(procedure)}&scope=eq._all&order=updated_at.desc&limit=1",
    )
    row = rows[0] if isinstance(rows, list) and rows else {}
    cur = row.get("cursor")
    page = row.get("page") if isinstance(row.get("page"), (int, float)) else 0
    return (cur if isinstance(cur, str) and cur else None), int(page)


def set_cursor(sb_base: str, sb_key: str, procedure: str, cursor: str | None, page: int) -> None:
    sb_request(sb_base, sb_key, "POST", "upstream_cursor", payload={
        "procedure": procedure,
        "scope": "_all",
        "cursor": cursor,
        "page": page,
        "updated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }, prefer="resolution=merge-duplicates,return=minimal")


def unwrap_response(data: object) -> object:
    """Accept both runner payload (data) and legacy upstream payload (result.data)."""
    for _ in range(3):
        if isinstance(data, dict) and "result" in data and "data" not in data:
            result = data.get("result")
            data = result.get("data", result) if isinstance(result, dict) else result
        elif isinstance(data, dict) and set(data.keys()) == {"data"}:
            data = data.get("data")
        else:
            break
    return data


def source_payload(sb_base: str, sb_key: str, procedure: str) -> object | None:
    rows = sb_request(
        sb_base, sb_key, "GET",
        f"ingest_raw_latest?select=response&procedure=eq.{urllib.parse.quote(procedure)}&order=fetched_at.desc&limit=1",
    )
    row = rows[0] if isinstance(rows, list) and rows else {}
    return unwrap_response(row.get("response")) if isinstance(row, dict) else None


def source_all_ids(sb_base: str, sb_key: str, procedure: str, field: str | None, limit_rows: int = 1000) -> list[str]:
    rows = sb_request(
        sb_base, sb_key, "GET",
        f"ingest_raw_latest?select=response&procedure=eq.{urllib.parse.quote(procedure)}&error_msg=is.null&order=fetched_at.desc&limit={limit_rows}",
    )
    if not isinstance(rows, list):
        return []
    ids: list[str] = []
    for row in rows:
        if isinstance(row, dict):
            ids += harvest_ids(unwrap_response(row.get("response")), field)
    seen: set[str] = set()
    out: list[str] = []
    for x in ids:
        if x and x not in seen:
            seen.add(x)
            out.append(x)
    return out


def company_user_candidates(sb_base: str, sb_key: str, limit: int) -> list[dict]:
    """Active users (dim_user.is_active = true) without a fresh company discovery row."""
    if limit <= 0:
        return []
    users = sb_request(
        sb_base, sb_key, "GET",
        "dim_user?select=user_id,is_active&is_active=eq.true&order=updated_at.desc&limit=3000",
    )
    if not isinstance(users, list):
        return []
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=COMPANY_USER_TTL_SEC)
    fresh: set[str] = set()
    rows = sb_request(
        sb_base, sb_key, "GET",
        "ingest_raw_latest?select=params,observed_at&procedure=eq.company.getCompanies"
        f"&error_msg=is.null&order=fetched_at.desc&limit={COMPANY_USER_RAW_LIMIT}",
    )
    if isinstance(rows, list):
        for row in rows:
            if not isinstance(row, dict):
                continue
            params = row.get("params")
            uid = params.get("userId") if isinstance(params, dict) else None
            if not uid:
                continue
            stamp = row.get("observed_at") or row.get("fetched_at")
            try:
                ts = datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
                if ts.tzinfo is None:
                    ts = ts.replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            if ts >= cutoff:
                fresh.add(str(uid))
    out: list[dict] = []
    seen: set[str] = set()
    for user in users:
        uid = str(user.get("user_id") or "")
        if not uid or uid in fresh or uid in seen:
            continue
        seen.add(uid)
        out.append({"userId": uid, "perPage": 100})
        if len(out) >= limit:
            break
    return out


def build_candidates(
    proc: str, row: dict, sb_base: str, sb_key: str, max_ids: int, company_limit: int = 50,
) -> list[dict]:
    if proc in PER_USER_PROCS:
        return company_user_candidates(sb_base, sb_key, company_limit)
    mode = str(row.get("mode") or "latest")
    if proc in PAGE_PROCS or (mode == "paginated" and proc not in ID_PLAN):
        cursor, _ = get_cursor(sb_base, sb_key, proc)
        params: dict[str, object] = {"limit": 100}
        if cursor:
            params["cursor"] = cursor
        return [params]

    fixed = dict(FIXED_PARAMS.get(proc, {}))

    if proc == "round.getById":
        rows = sb_request(
            sb_base, sb_key, "GET",
            "ingest_raw_latest?select=params&procedure=eq.round.getLastHits&error_msg=is.null"
            f"&order=fetched_at.desc&limit={max(1, max_ids)}",
        )
        ids = []
        if isinstance(rows, list):
            for row in rows:
                params = row.get("params") if isinstance(row, dict) else None
                rid = params.get("roundId") if isinstance(params, dict) else None
                if rid:
                    ids.append(str(rid))
        done = existing_hashes(sb_base, sb_key, proc)
        out = []
        for rid in dict.fromkeys(ids):
            params = clean_params({**fixed, "roundId": rid})
            if digest(params) in done:
                continue
            out.append(params)
            if len(out) >= max_ids:
                break
        return out

    if proc == "rankingSnapshot.getPreviousRanks":
        ids = harvest_ids(source_payload(sb_base, sb_key, "country.getAllCountries"), "_id")[:max(1, max_ids)]
        done = existing_hashes(sb_base, sb_key, proc)
        if not ids:
            return []
        params = clean_params({**fixed, "entityIds": ids})
        return [] if digest(params) in done else [params]

    if proc == "tradingOrder.getTopOrdersPerItemCode":
        codes = harvest_ids(source_payload(sb_base, sb_key, "gameConfig.getGameConfig"), "__keys__")[:max(1, max_ids)]
        done = existing_hashes(sb_base, sb_key, proc)
        if not codes:
            return []
        params = clean_params({**fixed, "itemCodes": codes})
        return [] if digest(params) in done else [params]

    if proc in ID_PLAN:
        src_proc, id_field, param_name = ID_PLAN[proc]
        limit_rows = 20000 if src_proc == "company.getCompanies" else 1000
        if id_field == "__keys__" or (isinstance(id_field, str) and id_field.startswith("path:")):
            ids = harvest_ids(source_payload(sb_base, sb_key, src_proc), id_field)
        else:
            ids = source_all_ids(sb_base, sb_key, src_proc, id_field, limit_rows)
            if not ids:
                ids = harvest_ids(source_payload(sb_base, sb_key, src_proc), id_field)
        done = existing_hashes(sb_base, sb_key, proc, 20000 if src_proc == "company.getCompanies" else 1000)
        out: list[dict] = []
        for ident in ids:
            params = clean_params({**fixed, param_name: ident})
            if digest(params) in done:
                continue
            out.append(params)
            if len(out) >= max_ids:
                break
        return out

    if fixed:
        params = clean_params(fixed)
        done = existing_hashes(sb_base, sb_key, proc)
        return [] if digest(params) in done else [params]

    return [{}]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tier", default="", help="only this tier (low|med|high)")
    ap.add_argument("--proc", default="", help="only this procedure")
    ap.add_argument("--limit", type=int, default=50, help="max procedures per run")
    ap.add_argument("--max-ids", type=int, default=20, help="max id-calls per by-id procedure")
    ap.add_argument("--max-company-users", type=int, default=50, help="max active users per run for company.getCompanies")
    ap.add_argument("--pages", type=int, default=5, help="max pages per paginated procedure per run")
    ap.add_argument("--prune-days", type=int, default=90, help="delete ingest_raw_events older than N days (0=off)")
    args = ap.parse_args()

    file_env = load_env()
    sb_base = env_get(file_env, "SUPABASE_CORE_URL", "SUPABASE_URL", "SUPABASE_BIGDATA_URL").rstrip("/")
    if sb_base and not sb_base.endswith("/rest/v1"):
        sb_base += "/rest/v1"
    sb_key = env_get(file_env, "SUPABASE_CORE_SERVICE_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_BIGDATA_SERVICE_KEY")
    api_key = env_get(file_env, "OWNER_API_TOKEN")
    if not sb_base or not sb_key:
        log("skip: DB credentials belum diset")
        return 0

    path = "ingest_endpoint_catalog?select=procedure,domain,mode,ttl_sec,tier,enabled&enabled=eq.true&order=tier.desc,procedure.asc&limit=200"
    if args.tier:
        path += f"&tier=eq.{urllib.parse.quote(args.tier)}"
    if args.proc:
        path += f"&procedure=eq.{urllib.parse.quote(args.proc)}"
    catalog = sb_request(sb_base, sb_key, "GET", path)
    if not isinstance(catalog, list) or not catalog:
        log("skip: catalog kosong")
        return 0

    now = datetime.now(timezone.utc)
    stats = {"procs": 0, "calls": 0, "ok": 0, "errors": 0, "stored": 0, "events": 0, "skipped": 0}

    def store_chunk(proc: str, ttl: int, chunk: list[dict]) -> list[tuple[object, int, str]]:
        void_flags = [proc in VOID_PROCS] * len(chunk)
        results = trpc_batch_post([proc] * len(chunk), chunk, api_key, void_flags=void_flags)
        now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        expires = (datetime.now(timezone.utc) + timedelta(seconds=ttl)).isoformat().replace("+00:00", "Z")
        latest_rows: list[dict] = []
        event_rows: list[dict] = []
        for params, (data, http_status, err_msg) in zip(chunk, results):
            stats["calls"] += 1
            if err_msg or http_status >= 400 or data is None:
                stats["errors"] += 1
                latest_rows.append({
                    "procedure": proc,
                    "params_hash": digest(params),
                    "params": params,
                    "response": None,
                    "response_hash": None,
                    "http_status": http_status,
                    "observed_at": now_iso,
                    "expires_at": now_iso,
                    "error_msg": err_msg or f"http {http_status}",
                })
                continue
            rh = digest(data)
            latest_rows.append({
                "procedure": proc,
                "params_hash": digest(params),
                "params": params,
                "response": data,
                "response_hash": rh,
                "http_status": http_status,
                "observed_at": now_iso,
                "expires_at": expires,
                "error_msg": None,
            })
            event_rows.append({
                "procedure": proc,
                "params_hash": digest(params),
                "params": params,
                "response": data,
                "response_hash": rh,
                "http_status": http_status,
                "observed_at": now_iso,
            })
            stats["ok"] += 1
        for i in range(0, len(latest_rows), 200):
            sb_request(sb_base, sb_key, "POST", "ingest_raw_latest",
                       payload=latest_rows[i:i + 200], prefer="resolution=merge-duplicates,return=minimal")
        if event_rows:
            for i in range(0, len(event_rows), 200):
                sb_request(sb_base, sb_key, "POST", "ingest_raw_events",
                           payload=event_rows[i:i + 200], prefer="return=minimal")
            stats["events"] += len(event_rows)
        stats["stored"] += len(latest_rows)
        return results

    for cat in catalog[: max(1, args.limit)]:
        if not isinstance(cat, dict):
            continue
        proc = str(cat.get("procedure") or "").strip()
        if not proc:
            continue
        ttl = int(cat.get("ttl_sec") or 120)
        candidates = build_candidates(
            proc, cat, sb_base, sb_key, max(1, args.max_ids), args.max_company_users
        )
        if proc in PER_USER_PROCS:
            # Freshness handled in company_user_candidates (6h window); one request per user.
            for params in candidates:
                store_chunk(proc, ttl, [params])
            stats["procs"] += 1
            continue
        if not candidates:
            stats["procs"] += 1
            continue

        # TTL check (skip fresh non-paginated rows)
        due: list[dict] = []
        for params in candidates:
            ph = digest(params)
            rows = sb_request(sb_base, sb_key, "GET", (
                f"ingest_raw_latest?select=expires_at,response_hash,error_msg&procedure=eq."
                f"{urllib.parse.quote(proc)}&params_hash=eq.{ph}&limit=1"
            ))
            row = rows[0] if isinstance(rows, list) and rows else {}
            exp = row.get("expires_at")
            if exp:
                try:
                    exp_dt = datetime.fromisoformat(str(exp).replace("Z", "+00:00"))
                    if exp_dt > now and not row.get("error_msg"):
                        stats["skipped"] += 1
                        continue
                except ValueError:
                    pass
            due.append(params)
        if not due:
            stats["procs"] += 1
            continue

        is_paginated = proc in PAGE_PROCS or cat.get("mode") == "paginated"
        if is_paginated:
            page_params = due
            for _ in range(max(1, args.pages)):
                if not page_params:
                    break
                last_data: object = None
                for chunk_start in range(0, len(page_params), 50):
                    results = store_chunk(proc, ttl, page_params[chunk_start:chunk_start + 50])
                    if results:
                        last_data = results[-1][0]
                _, page = get_cursor(sb_base, sb_key, proc)
                next_cursor = None
                if isinstance(last_data, dict):
                    nc = last_data.get("nextCursor") or last_data.get("cursor")
                    next_cursor = nc if isinstance(nc, str) and nc else None
                set_cursor(sb_base, sb_key, proc, next_cursor or None, page + 1)
                if not next_cursor:
                    break
                page_params = [{"limit": 100, "cursor": next_cursor}]
        else:
            for chunk_start in range(0, len(due), 50):
                store_chunk(proc, ttl, due[chunk_start:chunk_start + 50])
        stats["procs"] += 1

    if args.prune_days > 0:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=args.prune_days)).isoformat().replace("+00:00", "Z")
        try:
            sb_request(sb_base, sb_key, "DELETE", f"ingest_raw_events?fetched_at=lt.{urllib.parse.quote(cutoff)}", prefer="return=minimal")
        except Exception as err:
            log(f"prune warn: {err}")

    log("procs={procs} calls={calls} ok={ok} errors={errors} stored={stored} events={events} skipped={skipped}".format(**stats))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)
