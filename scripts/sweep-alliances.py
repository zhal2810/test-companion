"""Sweep semua allianceId unik dari tabel countries -> tabel alliances (upsert).

Pemakaian:
  python3 scripts/sweep-alliances.py

Butuh: pip install warera-client (API langsung, tanpa dev server),
SUPABASE_URL + SUPABASE_SERVICE_KEY (env / .env repo / GitHub Secrets).
Fallback tanpa warera-client: dev server lokal (DEV_BASE).
"""
import json
import os
import urllib.parse
import urllib.request

try:
    from warera.sync import WareraClient

    HAS_WARERA_CLIENT = True
except ImportError:
    HAS_WARERA_CLIENT = False

DEV_BASE = os.environ.get("DEV_BASE", "http://localhost:3000")
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_env():
    # Prioritas: environment variable (GitHub Secrets) > file .env lokal.
    # countries ada di project CORE, alliances di BIGDATA -> dua set kredensial.
    env = {
        k: v
        for k, v in os.environ.items()
        if k
        in (
            "SUPABASE_CORE_URL",
            "SUPABASE_CORE_SERVICE_KEY",
            "SUPABASE_BIGDATA_URL",
            "SUPABASE_BIGDATA_SERVICE_KEY",
            "DEV_BASE",
            "WARERA_API_KEY",
        )
    }
    try:
        with open(os.path.join(REPO_ROOT, ".env"), encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    env.setdefault(k.strip(), v.strip())
    except FileNotFoundError:
        pass
    return env


ENV = load_env()
SB = ENV["SUPABASE_CORE_URL"].rstrip("/") + "/rest/v1"
SB_H = {
    "apikey": ENV["SUPABASE_CORE_SERVICE_KEY"],
    "Authorization": "Bearer " + ENV["SUPABASE_CORE_SERVICE_KEY"],
    "Content-Type": "application/json",
}
# Tabel `alliances` tinggal di project BIGDATA (CORE tidak punya tabel ini).
SB_BIG = ENV["SUPABASE_BIGDATA_URL"].rstrip("/") + "/rest/v1"
SB_BIG_H = {
    "apikey": ENV["SUPABASE_BIGDATA_SERVICE_KEY"],
    "Authorization": "Bearer " + ENV["SUPABASE_BIGDATA_SERVICE_KEY"],
    "Content-Type": "application/json",
    "Prefer": "resolution=merge-duplicates",
}

_WARERA_CLIENT = None


def warera_client():
    global _WARERA_CLIENT
    if _WARERA_CLIENT is None:
        _WARERA_CLIENT = WareraClient(api_key=os.environ.get("WARERA_API_KEY") or None)
    return _WARERA_CLIENT


def sb_get(path):
    req = urllib.request.Request(SB + path, headers=SB_H)
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode())


def sb_upsert(row):
    req = urllib.request.Request(
        SB_BIG + "/alliances?on_conflict=alliance_id",
        data=json.dumps([row]).encode(),
        method="POST",
        headers=SB_BIG_H,
    )
    urllib.request.urlopen(req, timeout=30).read()


def api_alliance(aid):
    if HAS_WARERA_CLIENT:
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
    q = urllib.parse.urlencode({"allianceId": aid})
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
        # Skema tabel `alliances` (BIGDATA) hanya punya 5 kolom:
        # alliance_id, name, avatar_url, members, updated_at.
        # Statistik lain (dev/damages/leader) belum ada kolomnya -> jangan dikirim.
        row = {
            "alliance_id": d.get("_id") or aid,
            "name": d.get("name") or aid,
            "avatar_url": d.get("avatarUrl") or "",
            "members": d.get("memberCountries") or [],
        }
        _ = (dev_rank, dev_tier)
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
