#!/usr/bin/env python3
"""
scripts/import_all_data.py
Tahap 1: Clean ETL Script memenuhi 5 Standar Arsitektur.
Migrasi & validasi data dari D:\ZXZ\data ke Supabase Akun 1 & Akun 2.
"""

import os
import csv
import json
import re
import urllib.request
import urllib.error
from typing import Dict, List, Any, Optional

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.environ.get("DATA_DIR") or os.path.join(REPO_ROOT, "test_data")
ENV_FILE = ".env"
HEX24_PATTERN = re.compile(r"^[0-9a-f]{24}$", re.I)

# ─── LOGGING SEARCHABLE STANDAR ───────────────────────────────────────────────
def log_info(tag: str, msg: str):
    print(f"[{tag}] {msg}")

def log_warn(tag: str, msg: str):
    print(f"⚠️ [{tag}] {msg}")

def log_error(tag: str, msg: str, details: str = ""):
    det = f" -> {details}" if details else ""
    print(f"❌ [{tag}] {msg}{det}")

# ─── MODUL 1: ENV & CONFIG LOADER ─────────────────────────────────────────────
def load_environment() -> Dict[str, str]:
    env = {}
    if not os.path.exists(ENV_FILE):
        log_warn("CONFIG_ERR", f"File {ENV_FILE} tidak ditemukan.")
        return env

    with open(ENV_FILE, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env

ENV = load_environment()

# ─── MODUL 2: VALIDATORS ──────────────────────────────────────────────────────
def is_valid_hex24(val: Optional[str]) -> bool:
    return bool(val and HEX24_PATTERN.match(val.strip()))

def sanitize_number(val: Any, default: float = 0.0) -> float:
    try:
        n = float(val)
        return n if n == n else default
    except (ValueError, TypeError):
        return default

# ─── MODUL 3: HTTP SUPABASE CLIENT ────────────────────────────────────────────
def execute_supabase_upsert(url: str, key: str, table: str, rows: List[Dict[str, Any]], on_conflict: str = "") -> Dict[str, Any]:
    if not rows:
        return {"success": True, "count": 0}

    endpoint = f"{url.rstrip('/')}/rest/v1/{table}"
    if on_conflict:
        endpoint += f"?on_conflict={on_conflict}"

    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates,return=minimal"
    }

    req = urllib.request.Request(endpoint, data=json.dumps(rows).encode("utf-8"), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            return {"success": True, "count": len(rows), "status": resp.status}
    except urllib.error.HTTPError as e:
        err_msg = e.read().decode("utf-8", errors="ignore")[:200]
        log_error("DB_ERROR", f"HTTP {e.code} saat upsert ke {table}", err_msg)
        return {"success": False, "count": 0, "status": e.code, "error": err_msg}
    except Exception as e:
        log_error("SYS_ERROR", f"Exception saat upsert ke {table}", str(e))
        return {"success": False, "count": 0, "status": 500, "error": str(e)}

# ─── MODUL 4: SEEDERS (SINGLE RESPONSIBILITY) ─────────────────────────────────
def seed_countries() -> int:
    log_info("ETL_START", "Mengimpor Data Negara ke Supabase Akun 1...")
    url = ENV.get("SUPABASE_CORE_URL") or ENV.get("VITE_SUPABASE_CORE_URL", "")
    key = ENV.get("SUPABASE_CORE_SERVICE_KEY") or ENV.get("VITE_SUPABASE_CORE_ANON_KEY", "")
    if not url or not key:
        log_warn("AUTH_REFUSED", "Kredensial Supabase 1 belum di-set di .env")
        return 0

    csv_path = os.path.join(DATA_DIR, "country_profile_lengkap.csv")
    if not os.path.exists(csv_path):
        log_error("VALIDATION_ERR", f"File tidak ditemukan: {csv_path}")
        return 0

    rows = []
    with open(csv_path, "r", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            cid = r.get("countryId", "").strip()
            if not is_valid_hex24(cid):
                continue
            rows.append({
                "country_id": cid,
                "name": r.get("name", "Unknown"),
                "money": sanitize_number(r.get("money")),
                "gov_type": r.get("govType") or "-",
                "current_population": int(sanitize_number(r.get("currentPopulation"))),
                "core_development": sanitize_number(r.get("coreDevelopment")),
                "average_development": sanitize_number(r.get("averageDevelopment")),
                "income_tax": sanitize_number(r.get("incomeTax")),
                "market_tax": sanitize_number(r.get("marketTax")),
                "manager_tax": sanitize_number(r.get("managerTax")),
                "total_income": sanitize_number(r.get("totalIncome")),
                "damage_value": sanitize_number(r.get("damageValue")),
                "damage_rank": int(sanitize_number(r.get("damageRank"))),
                "active_pop_value": int(sanitize_number(r.get("activePopValue"))),
                "active_pop_rank": int(sanitize_number(r.get("activePopRank"))),
                "allies_count": int(sanitize_number(r.get("alliesCount")))
            })

    res = execute_supabase_upsert(url, key, "countries", rows, on_conflict="country_id")
    if res["success"]:
        log_info("DB_SUPABASE_1", f"Berhasil upsert {res['count']} negara.")
    return res["count"]

def seed_factories_batch(batch_size: int = 1000) -> int:
    log_info("ETL_START", "Mengimpor Data Pabrik ke Supabase Akun 2...")
    url = ENV.get("SUPABASE_BIGDATA_URL") or ENV.get("VITE_SUPABASE_BIGDATA_URL", "")
    key = ENV.get("SUPABASE_BIGDATA_SERVICE_KEY") or ENV.get("VITE_SUPABASE_BIGDATA_ANON_KEY", "")
    if not url or not key:
        log_warn("AUTH_REFUSED", "Kredensial Supabase 2 belum di-set di .env")
        return 0

    csv_path = os.path.join(DATA_DIR, "country - Daftar_Pabrik.csv")
    if not os.path.exists(csv_path):
        log_error("VALIDATION_ERR", f"File tidak ditemukan: {csv_path}")
        return 0

    batch: List[Dict[str, Any]] = []
    total_inserted = 0

    with open(csv_path, "r", encoding="utf-8-sig") as f:
        reader = csv.reader(f)
        next(reader, None) # Skip header
        for r in reader:
            if len(r) < 7:
                continue
            fid = r[2].strip()
            oid = r[1].strip()
            if not is_valid_hex24(fid) or not is_valid_hex24(oid):
                continue

            batch.append({
                "factory_id": fid,
                "owner_id": oid,
                "name": r[4].strip() or "Factory",
                "item_code": r[5].strip(),
                "region_name": r[6].strip()
            })

            if len(batch) >= batch_size:
                res = execute_supabase_upsert(url, key, "factories", batch, on_conflict="factory_id")
                if res["success"]:
                    total_inserted += res["count"]
                    log_info("DB_SUPABASE_2", f"Progres Pabrik: {total_inserted} baris tersimpan...")
                batch = []

    if batch:
        res = execute_supabase_upsert(url, key, "factories", batch, on_conflict="factory_id")
        if res["success"]:
            total_inserted += res["count"]

    log_info("DB_SUPABASE_2", f"Selesai! Total {total_inserted} pabrik di-upsert.")
    return total_inserted

# ─── MAIN ORCHESTRATOR ────────────────────────────────────────────────────────
def main():
    log_info("ETL_START", "=== Memulai ETL Clean Code Pipeline ===")
    c_count = seed_countries()
    f_count = seed_factories_batch()
    log_info("ETL_SUCCESS", f"Pipeline selesai. Ringkasan: {c_count} negara, {f_count} pabrik diproses.")

if __name__ == "__main__":
    main()
