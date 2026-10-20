"""Isi country_wealth (+rank) & active_population dari API live per negara (PATCH).

Pemakaian:
  python3 scripts/fill-country-wealth.py              # semua (180 negara)
  python3 scripts/fill-country-wealth.py <id> ...     # id tertentu saja

Butuh: pip install warera-client (fallback: dev server lokal via DEV_BASE).
Kredensial Supabase: env (.env lokal / GitHub Secrets), bukan file wajib.
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request

try:
    from warera.sync import WareraClient

    HAS_WARERA_CLIENT = True
except ImportError:
    HAS_WARERA_CLIENT = False

DEV_BASE = os.environ.get("DEV_BASE", "http://localhost:3000")
COMMUNITY = "https://warera.realmarijn.nl"
# Mode direct: panggil community API langsung (untuk GitHub Actions, tanpa dev server).
# Aktif bila WARERA_API=direct.
DIRECT_API = os.environ.get("WARERA_API", "") == "direct"
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

_WARERA_CLIENT = None


def warera_client():
    """Singleton sync client (retry/backoff bawaan, tanpa key untuk read publik)."""
    global _WARERA_CLIENT
    if _WARERA_CLIENT is None:
        _WARERA_CLIENT = WareraClient(api_key=os.environ.get("WARERA_API_KEY") or None)
    return _WARERA_CLIENT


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
    if HAS_WARERA_CLIENT and (DIRECT_API or not DEV_BASE):
        c = warera_client().country.get(cid)
        rk = (c.rankings.country_wealth if c.rankings else None)
        ap = (c.rankings.country_active_population if c.rankings else None)
        return {
            "rankings": {
                "countryWealth": {
                    "value": rk.value if rk else None,
                    "rank": rk.rank if rk else None,
                },
                "countryActivePopulation": {
                    "value": ap.value if ap else None,
                },
            },
            "currentPopulation": getattr(c, "current_population", None),
        }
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
    # Item spesialis + bonus produksi
    si = d.get("specializedItem") or d.get("specialized_item")
    if si is not None:
        body["specialized_item"] = si
    pb = d.get("productionBonus") or d.get("production_bonus")
    if pb is not None:
        body["production_bonus"] = pb
    # Pajak
    taxes = d.get("taxes") or {}
    if taxes.get("income") is not None:
        body["tax_income"] = taxes.get("income")
    if taxes.get("market") is not None:
        body["tax_market"] = taxes.get("market")
    if taxes.get("selfwork") is not None:
        body["tax_selfwork"] = taxes.get("selfwork")
    if taxes.get("selfWork") is not None and body.get("tax_selfwork") is None:
        body["tax_selfwork"] = taxes.get("selfWork")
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
    use_client = HAS_WARERA_CLIENT and (DIRECT_API or not DEV_BASE)
    for i, cid in enumerate(ids, 1):
        try:
            w = fill(cid)
            ok += 1
            if not use_client:
                # legacy path tanpa backoff bawaan — pacer manual
                time.sleep(0.35)
            if i % 30 == 0:
                print(str(i) + "/" + str(len(ids)) + " ...", flush=True)
        except Exception as e:  # noqa: BLE001
            fail.append(cid[:8] + ":" + str(e)[:100])
    print("done ok=" + str(ok) + " fail=" + str(len(fail)), flush=True)
    for f in fail[:10]:
        print("FAIL", f, flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
