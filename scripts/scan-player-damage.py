#!/usr/bin/env python3
"""Scan one user's battle damage for today and optionally save it to Supabase.

Dry-run:
    python scripts/scan-player-damage.py [userId] --battle-id <battleId>

Write selected battle results to Supabase BIGDATA:
    python scripts/scan-player-damage.py [userId] --battle-id <battleId> --upload

Full battle-list scan is available explicitly:
    python scripts/scan-player-damage.py [userId] --all-battles --upload

Selected battle IDs bypass battle-list pagination and merge with the existing daily
Supabase payload. Optional page limits are useful for a trial run; a limited scan
is never uploaded.
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

API2 = "https://api2.warera.io/trpc"
UA = "Mozilla/5.0 (compatible; WarEraCompanion/1.0)"
TABLE = "player_damage_daily"
DEFAULT_USER_ID = "69b6e417eb350ea7e6ec9bc6"
REQUEST_INTERVAL = 0.7
_last_request_at = 0.0


class IncompleteScanError(RuntimeError):
    """Raised when a configured page limit prevents a complete scan."""


def load_dotenv() -> None:
    env_path = Path(__file__).resolve().parents[1] / ".env"
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key:
            os.environ.setdefault(key, value.strip().strip("\"'"))


def trpc(procedure: str, payload: dict[str, Any], retries: int = 4) -> Any:
    global _last_request_at
    body = json.dumps(payload).encode("utf-8")
    for attempt in range(retries + 1):
        wait = REQUEST_INTERVAL - (time.monotonic() - _last_request_at)
        if wait > 0:
            time.sleep(wait)
        req = urllib.request.Request(
            f"{API2}/{procedure}",
            data=body,
            headers={
                "Content-Type": "application/json",
                "User-Agent": UA,
                **({"X-API-Key": os.environ["OWNER_API_TOKEN"]} if os.environ.get("OWNER_API_TOKEN") else {}),
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as res:
                response = json.loads(res.read().decode("utf-8") or "{}")
                _last_request_at = time.monotonic()
                if "error" in response:
                    raise RuntimeError(f"WarEra API error for {procedure}: {response['error']}")
                if "result" not in response or "data" not in response["result"]:
                    raise RuntimeError(f"Unexpected WarEra API response for {procedure}")
                return response["result"]["data"]
        except urllib.error.HTTPError as err:
            _last_request_at = time.monotonic()
            if err.code == 429 and attempt < retries:
                delay = 5 * (2**attempt)
                print(f"  API rate limit, retry in {delay}s...", file=sys.stderr)
                time.sleep(delay)
                continue
            raise
        except (urllib.error.URLError, TimeoutError, socket.timeout, ssl.SSLError) as err:
            _last_request_at = time.monotonic()
            if attempt < retries:
                delay = min(3 * (2**attempt), 20)
                reason = getattr(err, "reason", err)
                print(
                    f"  API connection failed ({reason}), retry in {delay}s "
                    f"({attempt + 1}/{retries})...",
                    file=sys.stderr,
                )
                time.sleep(delay)
                continue
            reason = getattr(err, "reason", err)
            raise RuntimeError(
                f"WarEra connection failed after {retries + 1} attempts "
                f"for {procedure}: {reason}"
            ) from err
    raise RuntimeError(f"WarEra API request exhausted retries: {procedure}")


def number(value: Any) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError):
        return 0.0
    return result if result == result and abs(result) != float("inf") else 0.0


def utc_today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def is_today(value: Any, today: str) -> bool:
    if not value:
        return False
    try:
        timestamp = str(value).replace("Z", "+00:00")
        parsed = datetime.fromisoformat(timestamp)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).date().isoformat() == today
    except ValueError:
        return False


def collect_battles(is_active: bool, today: str, max_pages: int) -> list[dict[str, Any]]:
    battles: list[dict[str, Any]] = []
    cursor = ""
    seen: set[str] = set()
    page = 0

    while True:
        if max_pages and page >= max_pages:
            raise IncompleteScanError(
                f"battle list scan stopped at --max-battle-pages={max_pages}; not uploading partial data"
            )
        payload: dict[str, Any] = {"isActive": is_active, "limit": 100}
        if cursor:
            payload["cursor"] = cursor
        data = trpc("battle.getBattles", payload)
        page += 1
        items = data.get("items") or []
        for battle in items:
            battle_id = str(battle.get("_id") or "")
            if not battle_id:
                continue
            if is_active:
                battles.append(battle)
                continue
            ended_at = battle.get("endedAt") or battle.get("updatedAt") or ""
            if is_today(ended_at, today):
                battles.append(battle)

        next_cursor = str(data.get("nextCursor") or "")
        if not next_cursor:
            break
        if next_cursor in seen:
            raise RuntimeError("Battle list pagination cursor repeated; scan stopped")
        seen.add(next_cursor)
        cursor = next_cursor
        print(f"  {'active' if is_active else 'ended'} battle pages scanned: {page}", file=sys.stderr)

    return battles


def get_today_battles(today: str, max_pages: int) -> list[dict[str, Any]]:
    all_battles: dict[str, dict[str, Any]] = {}
    for is_active in (True, False):
        for battle in collect_battles(is_active, today, max_pages):
            all_battles[str(battle["_id"])] = battle
    return list(all_battles.values())


def get_battles_by_ids(battle_ids: list[str], today: str) -> list[dict[str, Any]]:
    battles: dict[str, dict[str, Any]] = {}
    for battle_id in battle_ids:
        battle = trpc("battle.getById", {"battleId": battle_id})
        if not battle:
            raise RuntimeError(f"Battle not found: {battle_id}")
        if battle.get("isActive") is False:
            ended_at = battle.get("endedAt") or battle.get("updatedAt") or ""
            if not is_today(ended_at, today):
                raise RuntimeError(
                    f"Battle {battle_id} is not active and did not end on {today} UTC"
                )
        battles[str(battle.get("_id") or battle_id)] = battle
    return list(battles.values())


def find_user_in_ranking(
    battle_id: str,
    side: str,
    user_id: str,
    max_pages: int,
) -> tuple[dict[str, Any] | None, int]:
    cursor = ""
    seen: set[str] = set()
    page = 0

    while True:
        if max_pages and page >= max_pages:
            raise IncompleteScanError(
                f"ranking scan stopped at --max-ranking-pages={max_pages}; not uploading partial data"
            )
        payload: dict[str, Any] = {
            "battleId": battle_id,
            "dataType": "damage",
            "type": "user",
            "side": side,
        }
        if cursor:
            payload["cursor"] = cursor
        data = trpc("battleRanking.getRanking", payload)
        page += 1
        items = data.get("items") or []
        for row in items:
            if str(row.get("user") or "") == user_id:
                return (
                    {
                        "side": side,
                        "rank": row.get("rank"),
                        "damage": number(row.get("value")),
                        "total": data.get("itemCount") or len(items),
                        "loot": (row.get("lootItem") or {}).get("code"),
                    },
                    page,
                )

        next_cursor = str(data.get("nextCursor") or "")
        if not next_cursor:
            return None, page
        if next_cursor in seen:
            raise RuntimeError(f"Ranking cursor repeated for battle {battle_id} ({side})")
        seen.add(next_cursor)
        cursor = next_cursor


def side_has_user(side: dict[str, Any] | None, country_id: str, mu_id: str) -> bool:
    side = side or {}
    country_orders = [str(value) for value in (side.get("countryOrders") or [])]
    mu_orders = [str(value) for value in (side.get("muOrders") or [])]
    return (
        (bool(country_id) and str(side.get("country") or "") == country_id)
        or (bool(country_id) and country_id in country_orders)
        or (bool(mu_id) and mu_id in mu_orders)
    )


def country_metadata() -> dict[str, dict[str, str]]:
    data = trpc("country.getAllCountries", {})
    countries = data if isinstance(data, list) else []
    return {
        str(country["_id"]): {
            "name": str(country.get("name") or ""),
            "code": str(country.get("code") or ""),
        }
        for country in countries
        if country.get("_id")
    }


def scan_user(
    user_id: str,
    today: str,
    max_battle_pages: int,
    max_ranking_pages: int,
    battle_ids: list[str] | None = None,
) -> dict[str, Any]:
    user = trpc("user.getUserById", {"userId": user_id})
    if not user:
        raise RuntimeError(f"User not found: {user_id}")

    country_id = str(user.get("country") or "")
    mu_id = str(user.get("mu") or "")
    battles = (
        get_battles_by_ids(battle_ids, today)
        if battle_ids
        else get_today_battles(today, max_battle_pages)
    )
    countries = country_metadata()
    print(f"Found {len(battles)} selected battle(s); scanning ranking pages...", file=sys.stderr)

    results: list[dict[str, Any]] = []
    for index, battle in enumerate(battles, start=1):
        battle_id = str(battle["_id"])
        print(f"  [{index}/{len(battles)}] scanning battle {battle_id}", file=sys.stderr, flush=True)
        hit = None
        sides = ("attacker", "defender")
        sides = tuple(
            sorted(
                sides,
                key=lambda side: not side_has_user(battle.get(side), country_id, mu_id),
            )
        )
        for side in sides:
            hit, _pages = find_user_in_ranking(
                battle_id, side, user_id, max_ranking_pages
            )
            if hit:
                break

        if not hit or hit["damage"] <= 0:
            continue

        side_name = hit["side"]
        own_side = battle.get(side_name) or {}
        enemy_side = battle.get("defender" if side_name == "attacker" else "attacker") or {}
        own_country_id = str(own_side.get("country") or "")
        opponent_country_id = str(enemy_side.get("country") or "")
        own = countries.get(own_country_id, {"name": "", "code": ""})
        opponent = countries.get(opponent_country_id, {"name": "", "code": ""})
        results.append(
            {
                "battleId": battle_id,
                "side": side_name,
                "damage": hit["damage"],
                "rank": hit["rank"],
                "totalParticipants": hit["total"],
                "isActive": battle.get("isActive") is not False,
                "endedAt": str(battle.get("endedAt") or ""),
                "ownCountryId": own_country_id,
                "ownCountryName": own["name"],
                "ownCountryCode": own["code"],
                "opponentCountryId": opponent_country_id,
                "opponentCountryName": opponent["name"],
                "opponentCountryCode": opponent["code"],
            }
        )
        print(
            f"  [{index}/{len(battles)}] {battle_id} {side_name}: "
            f"damage={hit['damage']:,.0f} rank=#{hit['rank']}/{hit['total']}"
        )

    results.sort(key=lambda row: row["damage"], reverse=True)
    return {
        "userId": user_id,
        "date": today,
        "scannedAt": datetime.now(timezone.utc).isoformat(),
        "candidateCount": len(battles),
        "totalDamage": sum(row["damage"] for row in results),
        "battles": results,
        "against": group_against(results),
    }


def group_against(battles: list[dict[str, Any]]) -> list[dict[str, Any]]:
    against: dict[str, dict[str, Any]] = {}
    for row in battles:
        key = row["opponentCountryId"] or row["opponentCountryCode"] or row["opponentCountryName"]
        aggregate = against.setdefault(
            key,
            {
                "countryId": row["opponentCountryId"],
                "name": row["opponentCountryName"],
                "code": row["opponentCountryCode"],
                "damage": 0,
                "battles": 0,
            },
        )
        aggregate["damage"] += row["damage"]
        aggregate["battles"] += 1
    return sorted(against.values(), key=lambda row: row["damage"], reverse=True)


def merge_manual_scan(existing: dict[str, Any], incoming: dict[str, Any]) -> dict[str, Any]:
    merged_battles = {
        str(row["battleId"]): row for row in (existing.get("battles") or [])
    }
    for row in incoming.get("battles") or []:
        merged_battles[str(row["battleId"])] = row
    battles = sorted(merged_battles.values(), key=lambda row: row["damage"], reverse=True)
    return {
        **existing,
        **incoming,
        "candidateCount": max(
            int(existing.get("candidateCount") or 0),
            len(battles),
        ),
        "totalDamage": sum(number(row.get("damage")) for row in battles),
        "battles": battles,
        "against": group_against(battles),
    }


def supabase_request(url: str, key: str, method: str, body: bytes | None = None) -> bytes:
    request = urllib.request.Request(
        url,
        data=body,
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=minimal",
        },
        method=method,
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            if response.status not in (200, 201, 204):
                raise RuntimeError(f"Unexpected Supabase status: {response.status}")
            return response.read()
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"Supabase request failed ({error.code}): {detail}") from error


def upload_to_supabase(data: dict[str, Any], merge_existing: bool = False) -> None:
    url = os.environ.get("SUPABASE_BIGDATA_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_BIGDATA_SERVICE_KEY", "")
    if not url or not key:
        raise RuntimeError(
            "Upload requires SUPABASE_BIGDATA_URL and SUPABASE_BIGDATA_SERVICE_KEY in .env"
        )

    if merge_existing:
        query = urllib.parse.urlencode(
            {
                "select": "payload",
                "user_id": f"eq.{data['userId']}",
                "damage_date": f"eq.{data['date']}",
                "limit": "1",
            }
        )
        existing_rows = json.loads(
            supabase_request(f"{url}/rest/v1/{TABLE}?{query}", key, "GET") or b"[]"
        )
        if existing_rows:
            existing = existing_rows[0].get("payload")
            if not isinstance(existing, dict):
                raise RuntimeError("Existing Supabase damage payload is not a JSON object")
            data = merge_manual_scan(existing, data)

    query = urllib.parse.urlencode({"on_conflict": "user_id,damage_date"})
    endpoint = f"{url}/rest/v1/{TABLE}?{query}"
    row = {
        "user_id": data["userId"],
        "damage_date": data["date"],
        "total_damage": round(data["totalDamage"]),
        "battles": len(data["battles"]),
        "payload": data,
        "updated_at": data["scannedAt"],
    }
    supabase_request(endpoint, key, "POST", json.dumps([row]).encode("utf-8"))


def main() -> int:
    load_dotenv()
    parser = argparse.ArgumentParser(description="Scan selected battles for a user's damage and optionally upload.")
    parser.add_argument("user_id", nargs="?", default=DEFAULT_USER_ID)
    parser.add_argument(
        "--battle-id",
        action="append",
        dest="battle_ids",
        help="battle ID to scan; repeat for multiple battles",
    )
    parser.add_argument(
        "--all-battles",
        action="store_true",
        help="scan the full active/ended battle lists instead of selected IDs",
    )
    parser.add_argument("--upload", action="store_true", help="upsert results to Supabase BIGDATA")
    parser.add_argument(
        "--max-battle-pages",
        type=int,
        default=0,
        help="optional safety cap across each battle list (0 = all pages)",
    )
    parser.add_argument(
        "--max-ranking-pages",
        type=int,
        default=0,
        help="optional safety cap per battle side (0 = all pages)",
    )
    args = parser.parse_args()
    if args.max_battle_pages < 0 or args.max_ranking_pages < 0:
        parser.error("page limits must be 0 or greater")
    if bool(args.battle_ids) == args.all_battles:
        parser.error("provide --battle-id (repeatable) or --all-battles")
    if args.battle_ids and args.max_battle_pages:
        parser.error("--max-battle-pages only applies with --all-battles")

    today = utc_today()
    print(f"Scanning user {args.user_id} for UTC date {today}...")
    try:
        result = scan_user(
            args.user_id,
            today,
            args.max_battle_pages,
            args.max_ranking_pages,
            args.battle_ids,
        )
        print(f"\nTotal damage: {result['totalDamage']:,.0f}")
        print(f"Battles with damage: {len(result['battles'])}/{result['candidateCount']}")
        if args.upload:
            upload_to_supabase(result, merge_existing=bool(args.battle_ids))
            print("Results merged into Supabase BIGDATA." if args.battle_ids else "Full scan uploaded to Supabase BIGDATA.")
        else:
            print("Dry run only; pass --upload to write the result.")
        return 0
    except IncompleteScanError as error:
        print(f"INCOMPLETE: {error}", file=sys.stderr)
        return 2
    except Exception as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
