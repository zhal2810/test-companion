"""Refresh baris tabel countries dari API live per negara (PATCH).

Selain country_wealth (+rank), active_population, pajak & item spesialis,
juga me-refresh baris penuh bila API mengembalikannya: average_development,
current_development, core_development, current_population, money, enemy,
alliance_id, defensive_pacts, ruling_party + captured_at = now — supaya
label "DE · snapshot <tanggal>" di tab Negara tidak basi (bug 14 Okt).

Pemakaian:
  python3 scripts/fill-country-wealth.py              # semua (180 negara)
  python3 scripts/fill-country-wealth.py <id> ...     # id tertentu saja

Butuh: pip install warera-client (fallback: dev server lokal via DEV_BASE).
Kredensial Supabase: env (.env lokal / GitHub Secrets), bukan file wajib.
"""
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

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
    env = {k: v for k, v in os.environ.items() if k in ("SUPABASE_CORE_URL", "SUPABASE_CORE_SERVICE_KEY", "DEV_BASE", "WARERA_API")}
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


def sb_get(path):
    req = urllib.request.Request(SB + path, headers=SB_H)
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode())


def sb_patch_country(cid, body):
    qs = urllib.parse.urlencode({"country_id": "eq." + cid})
    req = urllib.request.Request(
        SB + "/countries?" + qs, data=json.dumps(body).encode(), method="PATCH", headers=SB_H
    )
    urllib.request.urlopen(req, timeout=30).read()


API2_URL = "https://api2.warera.io/trpc/country.getCountryById"
API2_SR_URL = "https://api2.warera.io/trpc/country.getStrategicResourceBonuses"
# WAJIB User-Agent browser — urllib default diblokir 403 oleh api2.
API2_HEADERS = {
    "Content-Type": "application/json",
    "Accept": "application/json",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
}

# Field model warera-client (snake_case) -> kunci respons api2 (camelCase).
WARERA_EXTRA_FIELDS = {
    "averageDevelopment": "average_development",
    "currentDevelopment": "current_development",
    "coreDevelopment": "core_development",
    "money": "money",
    "enemy": "enemy",
    "allianceId": "alliance_id",
    "rulingParty": "ruling_party",
    "defensivePacts": "defensive_pacts",
}


def direct_country(cid, attempts=3):
    """api2 langsung -> objek penuh (dev/pop/kas/relasi) utk refresh baris countries."""
    data = json.dumps({"countryId": cid}).encode()
    last = ""
    for i in range(attempts):
        try:
            req = urllib.request.Request(API2_URL, data=data, method="POST", headers=API2_HEADERS)
            body = json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
            node = (body.get("result") or {}).get("data")
            if node:
                return node
            last = "data kosong"
        except Exception as e:  # noqa: BLE001
            last = str(e)[:120]
        time.sleep(1.0 * (i + 1))
    raise RuntimeError("api2: " + last)


def strategic_resources(cid, attempts=2):
    """country.getStrategicResourceBonuses -> {regionIds: {resource: [id]}, bonuses}.

    Dipakai untuk mengisi specialized_item (resource pertama) + production_bonus
    karena keduanya tidak ada di country.getCountryById.
    """
    data = json.dumps({"countryId": cid}).encode()
    last = ""
    for i in range(attempts):
        try:
            req = urllib.request.Request(API2_SR_URL, data=data, method="POST", headers=API2_HEADERS)
            body = json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
            node = (body.get("result") or {}).get("data")
            if node:
                return node
            last = "data kosong"
        except Exception as e:  # noqa: BLE001
            last = str(e)[:120]
        time.sleep(1.0 * (i + 1))
    print("SR-FAIL " + cid[:8] + " " + last, flush=True)
    return {}


def api_country(cid):
    if HAS_WARERA_CLIENT and (DIRECT_API or not DEV_BASE):
        c = warera_client().country.get(cid)
        rk = (c.rankings.country_wealth if c.rankings else None)
        ap = (c.rankings.country_active_population if c.rankings else None)
        data = {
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
        # Model warera-client kadang ikut membawa dev/pop/kas/relasi (snake_case).
        for camel, snake in WARERA_EXTRA_FIELDS.items():
            v = getattr(c, snake, None)
            if v is not None:
                data[camel] = v
        # Item spesialis + strategic resources (sumber bonus produksi).
        si = getattr(c, "specialized_item", None)
        if si is not None:
            data["specializedItem"] = si
        sr = getattr(c, "strategic_resources", None)
        if sr is not None:
            data["strategicResources"] = sr if isinstance(sr, dict) else getattr(sr, "__dict__", None) or sr
        # Dev/pop belum ada -> tarik objek penuh dari api2 (utk captured_at).
        # Gagal pun tidak masalah: wealth/pop tetap terpakai, captured_at tidak di-update.
        if data.get("averageDevelopment") is None and DIRECT_API:
            time.sleep(0.35)  # pacer: 180 panggilan api2 tambahan jangan ngebut
            try:
                return direct_country(cid)
            except Exception:  # noqa: BLE001
                pass
        return data
    if DIRECT_API:
        return direct_country(cid)
    q = urllib.parse.urlencode({"countryId": cid})
    req = urllib.request.Request(
        DEV_BASE + "/api/players/country.getCountryById?" + q,
        headers={"Accept": "application/json"},
    )
    body = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
    return body["result"]["data"]


STATS = {"full": 0}


def _pick(d, *keys):
    """Nilai dari key pertama yang ikut dalam respons (None bila tak ada satupun)."""
    for k in keys:
        if k in d:
            return d.get(k)
    return None


def _norm_num(v):
    """Angka valid -> int bila bulat (kolom integer menolak '939.0'), else float."""
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(n):
        return None
    return int(n) if n.is_integer() else n


def _set_num(body, col, d, *keys):
    """PATCH kolom numerik hanya bila key ikut respons & nilainya angka valid."""
    for k in keys:
        if k not in d:
            continue
        n = _norm_num(d.get(k))
        if n is not None:
            body[col] = n
        return


def _set_raw(body, col, d, *keys):
    """PATCH kolom bebas hanya bila key ikut respons (boleh None -> clear)."""
    for k in keys:
        if k in d:
            body[col] = d.get(k)
            return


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
    an = _norm_num(active)
    if an is not None:
        body["active_population"] = an
    # Item spesialis + bonus produksi
    si = d.get("specializedItem") or d.get("specialized_item")
    sr_full = {}
    if si is None:
        # getCountryById tidak mengirim specializedItem -> pakai strategic resources.
        time.sleep(0.35)  # pacer tambahan (180 panggilan api2)
        sr_full = strategic_resources(cid)
        names = sorted([k for k, v in ((sr_full or {}).get("regionIds") or {}).items() if v])
        if names:
            si = names[0]
    if si is not None:
        body["specialized_item"] = si
    # api2 mengirim bonus produksi di strategicResources.bonuses.productionPercent;
    # key productionBonus langsung sudah tidak dipakai lagi.
    sr = d.get("strategicResources") or d.get("strategic_resources") or {}
    bonuses = (sr.get("bonuses") or {}) if isinstance(sr, dict) else {}
    pb = _pick(d, "productionBonus", "production_bonus")
    if pb is None:
        pb = _pick(bonuses, "productionPercent", "production_percent")
    if pb is None and sr_full:
        pb = _pick(sr_full.get("bonuses") or {}, "productionPercent", "production_percent")
    if pb is not None:
        body["production_bonus"] = pb
    # Pajak: model warera-client tidak membawa `taxes` -> ambil objek penuh api2.
    taxes = d.get("taxes")
    if not isinstance(taxes, dict) or not taxes:
        time.sleep(0.35)
        try:
            taxes = (direct_country(cid) or {}).get("taxes") or {}
        except Exception:  # noqa: BLE001
            taxes = {}
    if taxes.get("income") is not None:
        body["tax_income"] = taxes.get("income")
    if taxes.get("market") is not None:
        body["tax_market"] = taxes.get("market")
    if taxes.get("selfwork") is not None:
        body["tax_selfwork"] = taxes.get("selfwork")
    if taxes.get("selfWork") is not None and body.get("tax_selfwork") is None:
        body["tax_selfwork"] = taxes.get("selfWork")
    # api2 memakai nama `manager` untuk pajak self-work (lihat tax_selfwork di DB).
    if taxes.get("manager") is not None and body.get("tax_selfwork") is None:
        body["tax_selfwork"] = taxes.get("manager")
    # Baris penuh: dev/pop/kas/relasi — hanya bila ikut dikembalikan API,
    # supaya respons ringan (tanpa field ini) tidak menimpa jadi null.
    _set_num(body, "average_development", d, "averageDevelopment", "average_development")
    _set_num(body, "current_development", d, "currentDevelopment", "current_development")
    _set_num(body, "core_development", d, "coreDevelopment", "core_development")
    _set_num(body, "current_population", d, "currentPopulation", "current_population")
    _set_num(body, "money", d, "money")
    _set_raw(body, "enemy", d, "enemy", "enemy_id")
    _set_raw(body, "alliance_id", d, "allianceId", "alliance_id")
    _set_raw(body, "ruling_party", d, "rulingParty", "ruling_party")
    pacts = _pick(d, "defensivePacts", "defensive_pacts")
    if isinstance(pacts, list):
        body["defensive_pacts"] = pacts

    # captured_at = stempel "baris penuh terakhir diambil", dipakai label drawer
    # tab Negara ("DE · snapshot 14 Okt"). Hanya di-update bila dev + pop benar-benar
    # ikut di-refresh, biar label tidak pernah mengaku lebih baru dari isinya.
    if "average_development" in body and "current_population" in body:
        body["captured_at"] = datetime.now(timezone.utc).isoformat()
        STATS["full"] += 1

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
    print("done ok=" + str(ok) + " fail=" + str(len(fail)) + " full-refresh=" + str(STATS["full"]), flush=True)
    for f in fail[:10]:
        print("FAIL", f, flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
