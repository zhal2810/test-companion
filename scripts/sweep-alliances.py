"""Sweep semua allianceId unik dari tabel countries -> tabel alliances (upsert).

Pemakaian:
  python3 scripts/sweep-alliances.py

Butuh dev server lokal (DEV_BASE, default http://localhost:3000) untuk
alliance.getById, dan SUPABASE_URL + SUPABASE_SERVICE_KEY di .env repo.
"""
import json
import os
import urllib.parse
import urllib.request

DEV_BASE = os.environ.get("DEV_BASE", "http://localhost:3000")
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_env():
    env = {}
    with open(os.path.join(REPO_ROOT, ".env"), encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    return env


ENV = load_env()
SB = ENV["SUPABASE_URL"].rstrip("/") + "/rest/v1"
SB_H = {
    "apikey": ENV["SUPABASE_SERVICE_KEY"],
    "Authorization": "Bearer " + ENV["SUPABASE_SERVICE_KEY"],
    "Content-Type": "application/json",
    "Prefer": "resolution=merge-duplicates",
}


def sb_get(path):
    req = urllib.request.Request(SB + path, headers=SB_H)
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode())


def sb_upsert(row):
    req = urllib.request.Request(
        SB + "/alliances?on_conflict=alliance_id",
        data=json.dumps([row]).encode(),
        method="POST",
        headers=SB_H,
    )
    urllib.request.urlopen(req, timeout=30).read()


def api_alliance(aid):
    q = urllib.parse.urlencode({"allianceId": aid})
    req = urllib.request.Request(
        DEV_BASE + "/api/players/alliance.getById?" + q,
        headers={"Accept": "application/json"},
    )
    body = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
    return body["result"]["data"]


def N(v):
    return None if v is None or v == "" else v


def main():
    rows = sb_get("/countries?select=alliance_id&limit=200")
    ids = sorted({r["alliance_id"] for r in rows if r["alliance_id"]})
    print("sweep", len(ids), "alliances", flush=True)
    for aid in ids:
        try:
            d = api_alliance(aid)
        except Exception as e:  # noqa: BLE001
            print(aid[:8], "FETCH-FAIL", str(e)[:120], flush=True)
            continue
        rk = d.get("rankings", {}) or {}

        def rv(key):
            return rk.get(key, {}).get("value") if isinstance(rk.get(key), dict) else None

        def rank_tier(key):
            node = rk.get(key, {}) if isinstance(rk.get(key), dict) else {}
            return node.get("rank"), node.get("tier")

        dev_rank, dev_tier = rank_tier("allianceDevelopment")
        row = {
            "alliance_id": d.get("_id") or aid,
            "name": d.get("name"),
            "scheme": d.get("scheme"),
            "avatar_url": d.get("avatarUrl"),
            "leader": N(d.get("leader")),
            "members": d.get("memberCountries") or [],
            "current_development": N(d.get("currentDevelopment")),
            "core_development": N(d.get("coreDevelopment")),
            "average_development": N(d.get("averageDevelopment")),
            "population": N(rv("alliancePopulation")),
            "dev_rank": N(dev_rank),
            "dev_tier": N(dev_tier),
            "weekly_damages": N(rv("allianceWeeklyDamages")),
            "total_damages": N(rv("allianceDamages")),
        }
        try:
            sb_upsert(row)
            print(
                str(row["name"] or aid[:8]) + ": " + str(len(row["members"])) + " members OK",
                flush=True,
            )
        except Exception as e:  # noqa: BLE001
            print(aid[:8], "UPSERT-FAIL", str(e)[:200], flush=True)


if __name__ == "__main__":
    main()
