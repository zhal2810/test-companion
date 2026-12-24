"""Sweep semua allianceId unik dari tabel countries -> tabel alliances (upsert).

Pemakaian:
  python3 scripts/sweep-alliances.py

Butuh: pip install warera-client (api langsung, tanpa dev server),
AUTH_UID (env / .env repo / GitHub Secrets).
Fallback tanpa warera-client: dev server lokal (DEV_BASE).
"""
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pg_client import pg_request, pg_upsert
from warera.sync import WareraClient

_CWARERA_CLIENT = None
DEV_BASE = os.environ.get("DEV_BASE", "http://localhost:3000")
API2_URL = "https://api2.warera.io/trpc/alliance.getById"
API2_HEADERS = {
    "Content-Type": "application/json",
    "Accept": "application/json",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
}


def warera_client():
    global _CWARERA_CLIENT
    if _CWARERA_CLIENT is None:
        _CWARERA_CLIENT = WareraClient(api_key=os.environ.get("AUTH_UID") or None)
    return _CWARERA_CLIENT


def direct_alliance(aid):
    data = json.dumps({"allianceId": aid}).encode()
    last = ""
    for i in range(3):
        try:
            req = urllib.request.Request(API2_URL, data=data, method="POST", headers=API2_HEADERS)
            body = json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
            node = (body.get("result") or {}).get("data")
            if node:
                return node
            last = "data kosong"
        except Exception as e:
            last = str(e)[:120]
        time.sleep(1.0 * (i + 1))
    raise RuntimeError("api2: " + last)


def api_alliance(aid):
    if HAS_WARERA_CLIENT and (DIRECT_API or not DEV_BASE):
        a = warera_client().alliance.get(aid)
        rk = a.rankings
        return {
            "_id": getattr(a, "id", None) or aid,
            "name": a.name,
            "scheme": a.scheme,
            "avatarUrl": a.avatar_url,
            "leader": a.leader_id,
            "memberCountries": [m.country_id for m in (a.member_countries or []) if m and m.country_id],
            "currentDevelopment": a.current_development,
            "coreDevelopment": a.core_development,
            "averageDevelopment": a.average_development,
            "rankings": {
                "alliancePopulation": val_rank(rk.alliance_population) if rk else None,
                "allianceDevelopment": val_rank(rk.alliance_development) if rk else None,
                "allianceWeeklyDamages": val_rank(rk.alliance_weekly_damages) if rk else None,
                "allianceDamages": val_rank(rk.alliance_damages) if rk else None,
            },
        }
    q = urllib.parse.urlencode({"alliance_id": aid})
    req = urllib.request.Request(
        DEV_BASE + "/api/players/alliance.getById?" + q,
        headers={"Accept": "application/json"},
    )
    body = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
    return body["result"]["data"]


def val_rank(node):
    if node is None:
        return None
    return {"value": node.value, "rank": node.rank, "tier": node.tier}


def main():
    rows = pg_request("GET", "countries?select=alliance_id&limit=200")
    ids = sorted({r["alliance_id"] for r in rows if r["alliance_id"]})
    print("sweep", len(ids), "alliances", flush=True)

    HAS_WARERA_CLIENT = True
    DIRECT_API = os.environ.get("WARERA_API", "") == "direct"

    for aid in ids:
        try:
            d = api_alliance(aid)
        except Exception as e:
            print(aid[:8], "FETCH-FAIL", str(e)[:120], flush=True)
            continue
        rk = d.get("rankings", {}) or {}

        def rv(key):
            return rk.get(key, {}).get("value") if isinstance(rk.get(key), dict) else None

        dev_rank, dev_tier = val_rank(rk.get("allianceDevelopment"))
        row = {
            "alliance_id": d.get("_id") or aid,
            "name": d.get("name") or aid,
            "avatar_url": d.get("avatarUrl") or "",
            "members": d.get("memberCountries") or [],
        }
        try:
            pg_upsert("alliances", [row], on_conflict="alliance_id")
            print(
                str(row["name"] or aid[:8]) + ": " + str(len(row["members"])) + " members OK",
                flush=True,
            )
        except Exception as e:
            print(aid[:8], "UPSERT-FAIL", str(e)[:200], flush=True)


if __name__ == "__main__":
    main()
