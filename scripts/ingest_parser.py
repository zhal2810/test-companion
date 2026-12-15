#!/usr/bin/env python3
"""Parse ingest_raw_latest payloads into typed tables.

Reads enabled catalog procedures, unwraps raw payloads (both runner and legacy
upstream shapes), maps known procedures to typed dims/existing tables, and
upserts with PostgREST. Raw payload remains authoritative in ingest_raw_latest.

Usage:
  python3 ingest_parser.py --dry-run
  python3 ingest_parser.py --proc country.getAllCountries
  python3 ingest_parser.py --limit 500
"""
from __future__ import annotations

import argparse
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{ts} ingest-parser: {msg}", flush=True)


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
        raise RuntimeError(f"sb {method} {path[:100]} -> {err.code} {body}") from err
    if not raw:
        return []
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return []


def unwrap_response(data: object) -> object:
    for _ in range(3):
        if isinstance(data, dict) and "result" in data and "data" not in data:
            result = data.get("result")
            data = result.get("data", result) if isinstance(result, dict) else result
        elif isinstance(data, dict) and set(data.keys()) == {"data"}:
            data = data.get("data")
        else:
            break
    return data


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def num(value: object) -> float | None:
    if value is None or value == "":
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if out == out and abs(out) != float("inf") else None


def text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return str(value)


def ts(value: object) -> str | None:
    s = text(value)
    return s if s else None


def ident(value: object, *keys: str) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        for key in keys:
            v = value.get(key)
            if isinstance(v, str) and v.strip():
                return v.strip()
    return ""


def items_of(data: object) -> list:
    if isinstance(data, list):
        return [x for x in data if isinstance(x, (dict, str))]
    if isinstance(data, dict):
        obj = unwrap_response(data)
        for key in ("items", "rows", "countries", "regions", "alliances", "tournaments", "teams"):
            v = obj.get(key) if isinstance(obj, dict) else None
            if isinstance(v, list):
                return [x for x in v if isinstance(x, (dict, str))]
        if any(k in obj for k in ("_id", "countryId", "allianceId", "companyId", "tournamentId", "eventId")):
            return [obj]
    return []


def add(acc: dict[str, list], table: str, rows: list[dict], keys: tuple[str, ...]) -> None:
    bucket = acc.setdefault(table, [])
    seen = {tuple(str(r.get(k) or "") for k in keys) for r in bucket}
    for row in rows:
        if not any(str(row.get(k) or "") for k in keys):
            continue
        marker = tuple(str(row.get(k) or "") for k in keys)
        if marker in seen:
            continue
        seen.add(marker)
        bucket.append(row)


def map_country(c: dict, observed: str) -> dict:
    row: dict[str, object] = {
        "country_id": ident(c, "_id", "countryId", "id"),
        "name": text(c.get("name") or c.get("code") or c.get("_id")),
        "updated_at": observed,
    }
    ranks = c.get("rankings") if isinstance(c.get("rankings"), dict) else {}
    taxes = c.get("taxes") if isinstance(c.get("taxes"), dict) else {}
    income = c.get("income") if isinstance(c.get("income"), dict) else {}
    for col, keys in (
        ("money", ("money",)),
        ("current_population", ("currentPopulation", "current_population")),
        ("active_population", ("activePopulation", "active_population")),
        ("average_development", ("averageDevelopment", "average_development")),
        ("core_development", ("coreDevelopment", "core_development")),
        ("current_development", ("currentDevelopment", "current_development")),
        ("income_tax", ("income",)),
        ("market_tax", ("market",)),
        ("manager_tax", ("manager",)),
        ("total_income", ("total",)),
    ):
        source = taxes if col in ("income_tax", "market_tax", "manager_tax") else income if col == "total_income" else c
        value = next((source.get(k) for k in keys if source.get(k) is not None), None)
        value_num = num(value)
        if value_num is not None:
            row[col] = value_num
    for col, key in (
        ("damage_value", "countryDamages"),
        ("damage_rank", "countryDamages"),
        ("country_wealth", "countryWealth"),
        ("country_wealth_rank", "countryWealth"),
        ("active_pop_value", "countryActivePopulation"),
        ("active_pop_rank", "countryActivePopulation"),
    ):
        rank = ranks.get(key) if isinstance(ranks.get(key), dict) else {}
        value_num = num(rank.get("rank") if col.endswith("rank") else rank.get("value"))
        if value_num is not None:
            row[col] = value_num
    for col, keys in (
        ("code", ("code",)),
        ("gov_type", ("govType", "gov_type")),
        ("alliance_id", ("allianceId", "alliance_id")),
        ("ruling_party", ("rulingParty", "ruling_party")),
    ):
        value = ident(c, *keys)
        if value:
            row[col] = value
    if isinstance(c.get("orgs"), list):
        row["orgs"] = c["orgs"]
    if isinstance(c.get("defensivePacts"), list):
        row["defensive_pacts"] = c["defensivePacts"]
    allies = c.get("allies")
    if isinstance(allies, list):
        row["allies_count"] = len(allies)
    for col in ("current_population", "active_population", "active_pop_value", "damage_rank", "active_pop_rank", "country_wealth_rank", "allies_count"):
        if col in row and row[col] is not None:
            row[col] = int(row[col])
    return row


def map_region(r: dict, observed: str) -> dict:
    row: dict[str, object] = {
        "region_id": ident(r, "_id", "regionId", "id"),
        "region_name": text(r.get("name") or r.get("regionName") or r.get("mainCity") or r.get("_id")),
        "name": text(r.get("name") or r.get("regionName") or r.get("mainCity") or r.get("_id")),
        "updated_at": observed,
    }
    for col, keys in (
        ("code", ("code",)),
        ("country_id", ("country", "countryId", "country_id", "initialCountry")),
        ("deposit_type", ("strategicResource", "depositType", "deposit_type")),
    ):
        value = ident(r, *keys)
        if value:
            row[col] = value
    for col, keys in (
        ("development", ("development",)),
        ("base_development", ("baseDevelopment", "base_development")),
        ("current_population", ("currentPopulation", "current_population", "population")),
        ("deposit_bonus_percent", ("depositBonusPercent", "deposit_bonus_percent")),
    ):
        value_num = num(next((r.get(k) for k in keys if r.get(k) is not None), None))
        if value_num is not None:
            row[col] = int(value_num) if col == "current_population" else value_num
    return row


def map_alliance(a: dict, observed: str) -> dict:
    row: dict[str, object] = {
        "alliance_id": ident(a, "_id", "allianceId", "id"),
        "name": text(a.get("name") or a.get("_id")),
        "updated_at": observed,
    }
    avatar = ident(a, "avatarUrl", "avatar_url")
    if avatar:
        row["avatar_url"] = avatar
    members = a.get("memberCountries")
    if isinstance(members, list):
        row["members"] = members
    elif isinstance(a.get("members"), list):
        row["members"] = a["members"]
    return row


def map_company(c: dict, observed: str) -> dict:
    row: dict[str, object] = {
        "factory_id": ident(c, "_id", "companyId", "factoryId", "id"),
        "owner_id": ident(c, "user", "ownerId", "owner_id"),
        "name": text(c.get("name") or c.get("_id")),
        "item_code": ident(c, "itemCode", "item_code"),
        "region_id": ident(c, "region", "regionId", "region_id"),
        "updated_at": observed,
    }
    for col, keys in (
        ("production", ("production",)),
        ("concrete_invested", ("concreteInvested", "concrete_invested")),
    ):
        value_num = num(next((c.get(k) for k in keys if c.get(k) is not None), None))
        if value_num is not None:
            row[col] = value_num
    if c.get("isFull") is not None:
        row["is_full"] = bool(c.get("isFull"))
    return row


def map_employee(e: dict, observed: str) -> dict:
    base = e.get("base") if isinstance(e.get("base"), dict) else {}
    trained = e.get("trained") if isinstance(e.get("trained"), dict) else {}
    estimate = e.get("estimate") if isinstance(e.get("estimate"), dict) else {}
    tool_item = e.get("toolItem") if isinstance(e.get("toolItem"), dict) else {}
    row: dict[str, object] = {
        "employee_id": ident(e, "_id", "employeeId", "id"),
        "company_id": ident(e, "company", "companyId"),
        "owner_id": ident(e, "owner", "ownerId"),
        "employee_name": text(e.get("name") or e.get("_id")),
        "updated_at": observed,
    }
    for col, keys in (
        ("age", ("age",)),
        ("wage", ("wage",)),
        ("retire_in_days", ("retireInDays", "retire_in_days")),
    ):
        value_num = num(next((e.get(k) for k in keys if e.get(k) is not None), None))
        if value_num is not None:
            row[col] = int(value_num) if col in ("age", "retire_in_days") else value_num
    production = num(e.get("potential") if e.get("potential") is not None else trained.get("production") if trained.get("production") is not None else base.get("production"))
    if production is not None:
        row["estimated_production"] = production
    item_code = ident(e, "itemCode", "item_code") or ident(estimate, "itemCode", "item_code") or ident(tool_item, "code", "itemCode")
    if item_code:
        row["item_code"] = item_code
    return row


def map_tournament(t: dict, observed: str) -> dict:
    row: dict[str, object] = {
        "tournament_id": ident(t, "_id", "tournamentId", "id"),
        "name": text(t.get("name") or t.get("_id")),
        "type": ident(t, "type"),
        "status": ident(t, "status"),
        "start_at": ts(t.get("startAt") or t.get("start_at")),
        "skill_key": ident(t, "skillKey", "skill_key"),
        "max_rarity": ident(t, "maxRarity", "max_rarity"),
        "observed_at": observed,
        "payload": t,
    }
    if t.get("isActive") is not None:
        row["is_active"] = bool(t.get("isActive"))
    for col, keys in (
        ("team_size", ("teamSize", "team_size")),
        ("team_count", ("teamCount", "team_count")),
    ):
        value_num = num(next((t.get(k) for k in keys if t.get(k) is not None), None))
        if value_num is not None:
            row[col] = int(value_num)
    registered = t.get("registered") if isinstance(t.get("registered"), dict) else {}
    count = 0
    for value in registered.values():
        if isinstance(value, list):
            count += len(value)
    row["registered_count"] = count
    return row


def map_team(t: dict, tournament_id: str, observed: str) -> dict:
    row: dict[str, object] = {
        "team_id": ident(t, "_id", "teamId", "id"),
        "tournament_id": ident(t, "tournament") or tournament_id,
        "status": ident(t, "status"),
        "number": None,
        "total_damage": None,
        "estimated_users": None,
        "participants": t.get("participants") if isinstance(t.get("participants"), list) else [],
        "damage_by_entity": t.get("damageByEntity") if isinstance(t.get("damageByEntity"), dict) else {},
        "observed_at": observed,
        "payload": t,
    }
    for col, key in (("number", "number"), ("total_damage", "totalDamage"), ("estimated_users", "estimatedUsers")):
        value_num = num(t.get(key))
        if value_num is not None:
            row[col] = int(value_num) if col in ("number", "estimated_users") else value_num
    return row


def map_order(o: dict, item_code: str, side: str, observed: str) -> dict:
    return {
        "order_id": ident(o, "_id", "orderId", "id"),
        "item_code": ident(o, "itemCode", "item_code") or item_code,
        "side": ident(o, "type") or side,
        "user_id": ident(o, "user", "userId", "ownerId"),
        "price": num(o.get("price")),
        "quantity": num(o.get("quantity")),
        "offer_at": ts(o.get("offerAt") or o.get("offer_at") or o.get("createdAt")),
        "observed_at": observed,
    }


def map_hit(h: dict, round_id: str, side: str, observed: str) -> dict:
    weapon = h.get("weapon")
    weapon_code = ident(weapon, "code", "itemCode", "weaponCode") if isinstance(weapon, dict) else text(weapon)
    return {
        "hit_id": ident(h, "_id", "hitId", "id"),
        "round_id": round_id,
        "side": side,
        "user_id": ident(h, "user", "userId"),
        "mu_id": ident(h, "mu", "muId"),
        "ammo_code": ident(h, "ammo", "ammoCode"),
        "weapon_code": weapon_code,
        "damages": num(h.get("damages")),
        "is_missed": bool(h.get("isMissed")) if h.get("isMissed") is not None else None,
        "is_critical": bool(h.get("isCriticalHit")) if h.get("isCriticalHit") is not None else None,
        "hit_at": ts(h.get("hitAt") or h.get("hit_at")),
        "observed_at": observed,
    }


def map_live_battle(b: dict, battle_id: str, observed: str) -> dict:
    battle = b.get("battle") if isinstance(b.get("battle"), dict) else {}
    round_data = b.get("round") if isinstance(b.get("round"), dict) else {}
    return {
        "battle_id": battle_id,
        "round_id": round_data.get("roundId"),
        "is_active": bool(battle.get("isActive")),
        "attacker_damages": num(round_data.get("attackerDamages")),
        "defender_damages": num(round_data.get("defenderDamages")),
        "observed_at": observed,
    }


def parse_proc(proc: str, params: dict, data: object, acc: dict[str, list], observed: str) -> None:
    if proc == "round.getLastHits":
        round_id = text(params.get("roundId"))
        rows = []
        if isinstance(data, dict):
            for side in ("attacker", "defender"):
                hits = data.get(side)
                if not isinstance(hits, list):
                    continue
                rows += [map_hit(h, round_id, side, observed) for h in hits if isinstance(h, dict)]
        add(acc, "dim_battle_hit", rows, ("hit_id",))
        return

    if proc == "round.getById":
        round_id = text(params.get("roundId"))
        rows = []
        if isinstance(data, dict):
            for side, key in (("attacker", "attacker"), ("defender", "defender")):
                side_data = data.get(key)
                hits = side_data.get("lastHits") if isinstance(side_data, dict) else None
                if not isinstance(hits, list):
                    continue
                rows += [map_hit(h, round_id, side, observed) for h in hits if isinstance(h, dict)]
        add(acc, "dim_battle_hit", rows, ("hit_id",))
        return

    if proc == "battle.getLiveBattleData":
        battle_id = text(params.get("battleId"))
        if isinstance(data, dict):
            add(acc, "dim_live_battle", [map_live_battle(data, battle_id, observed)], ("battle_id",))
        return

    if proc.startswith("rankingSnapshot."):
        ranking_type = text(params.get("rankingType")) or "recent"
        if proc == "rankingSnapshot.getEntityRecentRanks":
            entity_id = text(params.get("entityId"))
            rows = []
            if isinstance(data, dict) and entity_id:
                rows = [{
                    "entity_id": entity_id,
                    "ranking_type": ranking_type,
                    "range_code": f"{len(data.get('days') or [])}d",
                    "ranks": data.get("ranks") if isinstance(data.get("ranks"), dict) else {},
                    "observed_at": observed,
                }]
        elif proc == "rankingSnapshot.getHistory":
            entity_id = text(params.get("entityId"))
            range_code = text(params.get("range")) or "30d"
            rows = []
            if entity_id:
                rows = [{
                    "entity_id": entity_id,
                    "ranking_type": ranking_type,
                    "range_code": range_code,
                    "ranks": data if isinstance(data, (dict, list)) else {"value": data},
                    "observed_at": observed,
                }]
        else:
            rows = [{
                "entity_id": str(eid),
                "ranking_type": ranking_type,
                "range_code": "previous",
                "ranks": rank if isinstance(rank, (dict, list)) else {"rank": rank},
                "observed_at": observed,
            } for eid, rank in data.items()] if isinstance(data, dict) else []
        if rows:
            add(acc, "dim_ranking", rows, ("entity_id", "ranking_type", "range_code"))
        return

    if proc in ("country.getAllCountries", "country.getCountryById"):
        add(acc, "countries", [map_country(c, observed) for c in items_of(data) if isinstance(c, dict)], ("country_id",))
        for c in items_of(data):
            if not isinstance(c, dict):
                continue
            country_id = ident(c, "_id", "countryId", "id")
            unrest = c.get("unrest") if isinstance(c.get("unrest"), dict) else {}
            if country_id and unrest:
                add(acc, "dim_country_unrest", [{
                    "country_id": country_id,
                    "bar": num(unrest.get("bar")),
                    "bar_max": num(unrest.get("barMax")),
                    "is_full": bool(unrest.get("isFull")) if unrest.get("isFull") is not None else None,
                    "is_on_revolution_cooldown": bool(unrest.get("isOnRevolutionCooldown")) if unrest.get("isOnRevolutionCooldown") is not None else None,
                    "last_contribution_at": ts(unrest.get("lastContributionAt")),
                    "observed_at": observed,
                }], ("country_id",))
        return

    if proc == "region.getAll":
        add(acc, "regions", [map_region(r, observed) for r in items_of(data) if isinstance(r, dict)], ("region_id",))
        return

    if proc in ("alliance.getById", "alliance.getManyPaginated"):
        add(acc, "alliances", [map_alliance(a, observed) for a in items_of(data) if isinstance(a, dict)], ("alliance_id",))
        return

    if proc == "company.getById":
        add(acc, "factories", [map_company(c, observed) for c in items_of(data) if isinstance(c, dict)], ("factory_id",))
        return

    if proc == "company.getCompanies":
        rows = [{"factory_id": x} for x in items_of(data) if isinstance(x, str) and x.strip()]
        rows += [{"factory_id": ident(x, "_id", "companyId", "factoryId", "id")} for x in items_of(data) if isinstance(x, dict)]
        add(acc, "_ignore_factories", rows, ("factory_id",))
        return

    if proc in ("employee.getCompanyEmployees", "employee.getCompanyRoster", "employee.getById"):
        employees = []
        if proc == "employee.getCompanyRoster" and isinstance(data, dict):
            source = data.get("employees")
            employees = source if isinstance(source, list) else []
        elif proc == "employee.getById" and isinstance(data, dict):
            employees = [data]
        else:
            employees = items_of(data)
        add(acc, "active_roster", [map_employee(e, observed) for e in employees if isinstance(e, dict)], ("employee_id",))
        return

    if proc == "employee.getCompanyEstimate":
        if isinstance(data, dict):
            ife = data.get("ifEnabled") if isinstance(data.get("ifEnabled"), dict) else {}

            def metric(keys):
                for k in keys:
                    v = data.get(k)
                    if v is not None and num(v) not in (None, 0):
                        return v
                for k in keys:
                    v = ife.get(k)
                    if v is not None and num(v) not in (None, 0):
                        return v
                return data.get(keys[0])

            row: dict[str, object] = {
                "company_id": text(params.get("companyId")),
                "item_code": ident(data, "itemCode", "item_code"),
                "observed_at": observed,
            }
            for col, keys in (
                ("production", ("production",)),
                ("toolboxes", ("toolboxes",)),
                ("wage_cost", ("wageCost", "wage_cost")),
                ("manager_cost", ("managerCost", "manager_cost")),
                ("engine_multiplier", ("engineMultiplier", "engine_multiplier")),
                ("cap", ("cap",)),
            ):
                value_num = num(metric(keys) if col in ("production", "toolboxes") else next((data.get(k) for k in keys if data.get(k) is not None), None))
                if value_num is not None:
                    row[col] = int(value_num) if col == "cap" else value_num
            add(acc, "dim_company_estimate", [row], ("company_id",))
        return

    if proc == "employee.getManagerPointValue":
        if isinstance(data, dict):
            value_num = num(data.get("productionPerPoint"))
            row = {"company_id": text(params.get("companyId")), "observed_at": observed}
            if value_num is not None:
                row["production_per_point"] = value_num
            add(acc, "dim_company_estimate", [row], ("company_id",))
        return

    if proc == "manager.getByCompanyId":
        company_id = text(params.get("companyId"))
        if company_id:
            add(acc, "dim_company_estimate", [{
                "company_id": company_id,
                "manager": data if isinstance(data, (dict, list)) else {},
                "observed_at": observed,
            }], ("company_id",))
        return

    if proc == "government.getByCountryId":
        if isinstance(data, dict):
            country_id = ident(data, "country") or text(params.get("countryId"))
            add(acc, "dim_government", [{
                "country_id": country_id,
                "government_id": ident(data, "_id", "governmentId", "id"),
                "president": ident(data, "president"),
                "vice_president": ident(data, "vicePresident"),
                "ministers": data.get("ministers") if isinstance(data.get("ministers"), list) else [],
                "congress_members": data.get("congressMembers") if isinstance(data.get("congressMembers"), list) else [],
                "announced_at": (data.get("dates") or {}).get("announcementCreatedAts", []) if isinstance(data.get("dates"), dict) else [],
                "payload": data,
                "observed_at": observed,
            }], ("country_id",))
        return

    if proc == "government.getCongressSeats":
        country_id = text(params.get("countryId"))
        rows = [{
            "country_id": country_id,
            "user_id": ident(s, "user", "userId"),
            "party_id": ident(s, "party", "partyId"),
            "has_left_party": bool(s.get("hasLeftParty")) if s.get("hasLeftParty") is not None else None,
            "observed_at": observed,
        } for s in items_of(data) if isinstance(s, dict)]
        add(acc, "dim_congress_seat", rows, ("country_id", "user_id"))
        return

    if proc == "country.getUnrestData":
        if isinstance(data, dict):
            add(acc, "dim_country_unrest", [{
                "country_id": text(params.get("countryId")),
                "bar": num(data.get("bar")),
                "bar_max": num(data.get("barMax")),
                "is_full": bool(data.get("isFull")) if data.get("isFull") is not None else None,
                "is_on_revolution_cooldown": bool(data.get("isOnRevolutionCooldown")) if data.get("isOnRevolutionCooldown") is not None else None,
                "last_contribution_at": ts(data.get("lastContributionAt")),
                "observed_at": observed,
            }], ("country_id",))
        return

    if proc == "countryDiplomacy.getByCountry":
        country_id = text(params.get("countryId"))
        rows = []
        enemy = data.get("swornEnemy") if isinstance(data, dict) else None
        if isinstance(enemy, dict) and ident(enemy, "enemy", "countryId"):
            rows.append({
                "country_id": country_id,
                "counterparty_id": ident(enemy, "enemy", "countryId"),
                "relation": "enemy",
                "bonus_percent": num(enemy.get("bonusPercent")),
                "damages_dealt": num(enemy.get("damagesDealt")),
                "observed_at": observed,
            })
        pacts = data.get("defensivePacts") if isinstance(data, dict) else None
        if isinstance(pacts, list):
            for pact in pacts:
                if not isinstance(pact, dict):
                    continue
                rows.append({
                    "country_id": country_id,
                    "counterparty_id": ident(pact, "partner", "countryId"),
                    "relation": "defensive_pact",
                    "bonus_percent": num(pact.get("bonusPercent")),
                    "damages_dealt": num(pact.get("damagesDealt")),
                    "observed_at": observed,
                })
        add(acc, "dim_country_diplomacy", rows, ("country_id", "counterparty_id", "relation"))
        return

    if proc in ("country.getStrategicResourceBonuses", "alliance.getStrategicResourceBonuses"):
        entity_type = "country" if proc.startswith("country.") else "alliance"
        entity_id = text(params.get("countryId") or params.get("allianceId"))
        if isinstance(data, dict) and entity_id:
            add(acc, "dim_strategic_bonus", [{
                "entity_type": entity_type,
                "entity_id": entity_id,
                "bonuses": data.get("bonuses") if isinstance(data.get("bonuses"), dict) else {},
                "region_ids": data.get("regionIds") if isinstance(data.get("regionIds"), dict) else {},
                "country_ids": data.get("countryIds") if isinstance(data.get("countryIds"), list) else [],
                "observed_at": observed,
            }], ("entity_type", "entity_id"))
        return

    if proc in ("stateArmyExpense.getOverview", "stateArmyExpense.getLedger"):
        if isinstance(data, dict):
            row: dict[str, object] = {"country_id": text(params.get("countryId")), "observed_at": observed}
            if proc.endswith("getOverview"):
                row["by_day"] = data.get("byDay") if isinstance(data.get("byDay"), list) else []
                row["by_kind"] = data.get("byKind") if isinstance(data.get("byKind"), list) else []
                row["by_unit"] = data.get("byUnit") if isinstance(data.get("byUnit"), list) else []
            else:
                row["ledger"] = data.get("items") if isinstance(data.get("items"), list) else []
            add(acc, "dim_army_expense", [row], ("country_id",))
        return

    if proc in ("tournament.getById", "tournament.getLastTournament", "tournament.getManyPaginated"):
        add(acc, "dim_tournament", [map_tournament(t, observed) for t in items_of(data) if isinstance(t, dict)], ("tournament_id",))
        return

    if proc in ("tournamentTeam.getById", "tournamentTeam.getByTournamentId"):
        tournament_id = text(params.get("tournamentId"))
        add(acc, "dim_tournament_team", [map_team(t, tournament_id, observed) for t in items_of(data) if isinstance(t, dict)], ("team_id",))
        return

    if proc == "event.getEventsPaginated":
        rows = []
        for e in items_of(data):
            if not isinstance(e, dict):
                continue
            payload = e.get("data") if isinstance(e.get("data"), dict) else {}
            rows.append({
                "event_id": ident(e, "_id", "eventId", "id"),
                "event_type": ident(payload, "type"),
                "priority": text(e.get("priority")),
                "countries": e.get("countries") if isinstance(e.get("countries"), list) else [],
                "data": payload,
                "created_at": ts(e.get("createdAt")),
                "updated_at": ts(e.get("updatedAt")),
                "observed_at": observed,
            })
        add(acc, "dim_event", rows, ("event_id",))
        return

    if proc == "transaction.getPaginatedTransactions":
        rows = []
        for t in items_of(data):
            if not isinstance(t, dict) or not ident(t, "_id", "txId", "id"):
                continue
            rows.append({
                "tx_id": ident(t, "_id", "txId", "id"),
                "item_code": ident(t, "itemCode", "item_code"),
                "money": num(t.get("money")),
                "quantity": num(t.get("quantity")),
                "buyer_id": ident(t, "buyerId", "buyer_id"),
                "seller_id": ident(t, "sellerId", "seller_id"),
                "created_at": ts(t.get("createdAt") or t.get("soldAt")),
            })
        add(acc, "trading_tx", rows, ("tx_id",))
        return

    if proc == "donation.getManyPaginated":
        rows = []
        for d in items_of(data):
            if not isinstance(d, dict):
                continue
            country_id = ident(d, "countryId", "country_id", "country")
            amount = num(d.get("amount") if d.get("amount") is not None else d.get("money"))
            created = ts(d.get("createdAt") or d.get("donatedAt"))
            if not country_id or amount is None or not created:
                continue
            rows.append({
                "tx_id": ident(d, "_id", "donationId", "txId", "id"),
                "country_id": country_id,
                "donor_id": ident(d, "donorId", "userId", "user_id", "buyerId", "sellerId", "user"),
                "amount": amount,
                "created_at": created,
            })
        add(acc, "donation_tx", rows, ("tx_id",))
        return

    if proc in ("tradingOrder.getTopOrders", "tradingOrder.getTopOrdersPerItemCode"):
        rows = []
        if isinstance(data, dict) and ("buyOrders" in data or "sellOrders" in data):
            groups = [(text(params.get("itemCode")), data)]
        elif isinstance(data, dict):
            groups = [(code, group) for code, group in data.items() if isinstance(group, dict)]
        else:
            groups = []
        for item_code, group in groups:
            for side, key in (("buy", "buyOrders"), ("sell", "sellOrders")):
                orders = group.get(key)
                if not isinstance(orders, list):
                    continue
                for order in orders:
                    if isinstance(order, dict):
                        rows.append(map_order(order, item_code, side, observed))
        add(acc, "dim_market_order", rows, ("order_id",))
        return




def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--proc", default="", help="only this procedure")
    ap.add_argument("--limit", type=int, default=250, help="raw rows per procedure")
    ap.add_argument("--dry-run", action="store_true", help="parse only, print counts, no writes")
    args = ap.parse_args()

    file_env = load_env()
    sb_base = env_get(file_env, "SUPABASE_CORE_URL", "SUPABASE_URL", "SUPABASE_BIGDATA_URL").rstrip("/")
    if sb_base and not sb_base.endswith("/rest/v1"):
        sb_base += "/rest/v1"
    sb_key = env_get(file_env, "SUPABASE_CORE_SERVICE_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_BIGDATA_SERVICE_KEY")
    if not sb_base or not sb_key:
        log("skip: DB credentials belum diset")
        return 0

    path = "ingest_endpoint_catalog?select=procedure&enabled=eq.true&order=procedure&limit=200"
    if args.proc:
        path += f"&procedure=eq.{urllib.parse.quote(args.proc)}"
    catalog = sb_request(sb_base, sb_key, "GET", path)
    if not isinstance(catalog, list) or not catalog:
        log("skip: catalog kosong")
        return 0

    acc: dict[str, list] = {}
    observed = now_iso()
    procs = 0
    for cat in catalog:
        proc = str(cat.get("procedure") or "") if isinstance(cat, dict) else ""
        if not proc:
            continue
        raw_path = (
            "ingest_raw_latest?select=params,response,error_msg,observed_at"
            f"&procedure=eq.{urllib.parse.quote(proc)}&error_msg=is.null"
            f"&order=fetched_at.desc&limit={max(1, args.limit)}"
        )
        rows = sb_request(sb_base, sb_key, "GET", raw_path)
        if not isinstance(rows, list):
            continue
        for raw in rows:
            if not isinstance(raw, dict) or not raw.get("response") or raw.get("error_msg"):
                continue
            params = raw.get("params") if isinstance(raw.get("params"), dict) else {}
            parse_proc(proc, params, unwrap_response(raw["response"]), acc, observed)
        procs += 1

    counts = {k: len(v) for k, v in sorted(acc.items()) if v}
    log(f"procs={procs} tables={len(counts)} rows={json.dumps(counts, ensure_ascii=False)}")
    if args.dry_run:
        return 0

    written = 0
    for table, rows in sorted(acc.items()):
        if not rows:
            continue
        prefer = "resolution=ignore-duplicates,return=minimal" if table.startswith("_ignore_") else "resolution=merge-duplicates,return=minimal"
        target = table[8:] if table.startswith("_ignore_") else table
        # PostgREST requires identical object keys in one payload.
        shapes: dict[tuple[str, ...], list[dict]] = {}
        for row in rows:
            shapes.setdefault(tuple(sorted(row.keys())), []).append(row)
        for shape_rows in shapes.values():
            try:
                for i in range(0, len(shape_rows), 200):
                    sb_request(sb_base, sb_key, "POST", target, payload=shape_rows[i:i + 200], prefer=prefer)
                written += len(shape_rows)
            except Exception as err:
                log(f"upsert {target} warn: {err}")
    log(f"written={written}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        log(f"error: {err}")
        raise SystemExit(1)
