"""Isi country_wealth (+rank) & active_population dari API live per negara (PATCH).

Pemakaian:
  python3 scripts/fill-country-wealth.py              # semua (180 negara)
  python3 scripts/fill-country-wealth.py <id> ...     # id tertentu saja

Butuh dev server lokal (DEV_BASE) untuk country.getCountryById.
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request

DEV_BASE = os.environ.get("DEV_BASE", "http://localhost:3000")
COMMUNITY = "https://warera.realmarijn.nl"
# Mode direct: panggil community API langsung (untuk GitHub Actions, tanpa dev server).
# Aktif bila WARERA_API=direct.
DIRECT_API = os.environ.get("WARERA_API", "") == "direct"
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_env():
    # Prioritas: environment variable (GitHub Secrets) > file .env lokal.
    env = {k: v for k, v in os.environ.items() if k in ("SUPABASE_URL", "SUPABASE_SERVICE_KEY", "DEV_BASE", "WARERA_API")}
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
SB = ENV["SUPABASE_URL"].rstrip("/") + "/rest/v1"
SB_H = {
    "apikey": ENV["SUPABASE_SERVICE_KEY"],
    "Authorization": "Bearer " + ENV["SUPABASE_SERVICE_KEY"],
    "Content-Type": "application/json",
}


def sb_get(path):
    req = urllib.request.Request(SB + path, headers=SB_H)
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode())


def sb_patch_country(cid, body):
    qs = urllib.parse.urlencode({"country_id": "eq." + cid})
    req = urllib.request.Request(
        SB + "/countries?" + qs, data=json.dumps(body).encode(), method="PATCH", headers=SB_H
    )
    urllib.request.urlopen(req, timeout=30).read()


def api_country(cid):
    if DIRECT_API:
        # api2 langsung (community proxy 403 dari IP datacenter/GitHub).
        # WAJIB User-Agent browser — urllib default diblokir 403.
        req = urllib.request.Request(
            "https://api2.warera.io/trpc/country.getCountryById",
            data=json.dumps({"countryId": cid}).encode(),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
            },
        )
        body = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
        return body["result"]["data"]
    q = urllib.parse.urlencode({"countryId": cid})
    req = urllib.request.Request(
        DEV_BASE + "/api/players/country.getCountryById?" + q,
        headers={"Accept": "application/json"},
    )
    body = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
    return body["result"]["data"]


def fill(cid):
    d = api_country(cid)
    rk = d.get("rankings", {}) or {}
    wealth = (rk.get("countryWealth", {}) or {}).get("value")
    wealth_rank = (rk.get("countryWealth", {}) or {}).get("rank")
    active = None
    for key in ("countryActivePopulation",):
        node = rk.get(key, {}) or {}
        if node.get("value") is not None:
            active = node["value"]
            break
    if active is None:
        active = d.get("currentPopulation")
    body = {}
    if wealth is not None:
        body["country_wealth"] = wealth
    if wealth_rank is not None:
        body["country_wealth_rank"] = wealth_rank
    if active is not None:
        body["active_population"] = active
    if body:
        sb_patch_country(cid, body)
    return wealth


def main(argv):
    if argv:
        ids = argv
    else:
        rows = sb_get("/countries?select=country_id&limit=200")
        ids = [r["country_id"] for r in rows]
    ok, fail = 0, []
    for i, cid in enumerate(ids, 1):
        try:
            w = fill(cid)
            ok += 1
            if DIRECT_API:
                time.sleep(0.35)  # pacer: di bawah limit community API
            if i % 30 == 0:
                print(str(i) + "/" + str(len(ids)) + " ...", flush=True)
        except Exception as e:  # noqa: BLE001
            fail.append(cid[:8] + ":" + str(e)[:100])
    print("done ok=" + str(ok) + " fail=" + str(len(fail)), flush=True)
    for f in fail[:10]:
        print("FAIL", f, flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
