#!/usr/bin/env python3
"""
scripts/import_all_data.py
Tahap 1: Clean ETL Script memenuhi 5 Standar Arsitektur.
Migrasi & validasi data dari test_data ke Postgres Core & Akun 2.
"""

import os
import csv
import json
import re
import sys
from pathlib import Path
from typing import Dict, List, Any, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pg_client import pg_upsert

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.environ.get("DATA_DIR") or os.path.join(REPO_ROOT, "test_data")
HEX24_PATTERN = re.compile(r"^[0-9a-f]{24}$", re.I)

# ─── LOGGING SEARCHABLE STANDAR ───────────────────────────────────────────────
def log_info(tag: str, msg: str):
    print(f"[{tag}] {msg}")

def log_warn(tag: str, msg: str):
    print(f"⚠️ [{tag}] {msg}")

def log_error(tag: str, msg: str, details: str = ""):
    det = f" -> {details}" if details else ""
    print(f"❌ [{tag}] {msg}{det}")

# ─── MODUL 2: VALIDATORS ──────────────────────────────────────────────────────
def is_valid_hex24(val: Optional[str]) -> bool:
    return bool(val and HEX24_PATTERN.match(val.strip()))

def sanitize_number(val: Any, default: float = 0.0) -> float:
    try:
        n = float(val)
        return n if n == n else default
    except (ValueError, TypeError):
        return default

# ─── MODUL 4: SEEDERS (SINGLE RESPONSIBILITY) ─────────────────────────────────
def seed_countries() -> int:
    log_info("ETL_START", "Mengimpor Data Negara ke Postgres Core...")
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

    if rows:
        pg_upsert("countries", rows, on_conflict="country_id")
        log_info("DB_CORE", f"Berhasil upsert {len(rows)} negara.")
    return len(rows)

def seed_factories_batch(batch_size: int = 1000) -> int:
    log_info("ETL_START", "Mengimpor Data Pabrik ke Postgres BigData...")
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
                pg_upsert("factories", batch, on_conflict="factory_id")
                total_inserted += len(batch)
                log_info("DB_BIGDATA", f"Progres Pabrik: {total_inserted} baris tersimpan...")
                batch = []

    if batch:
        pg_upsert("factories", batch, on_conflict="factory_id")
        total_inserted += len(batch)

    log_info("DB_BIGDATA", f"Selesai! Total {total_inserted} pabrik di-upsert.")
    return total_inserted

# ─── MAIN ORCHESTRATOR ────────────────────────────────────────────────────────
def main():
    log_info("ETL_START", "=== Memulai ETL Clean Code Pipeline ===")
    c_count = seed_countries()
    f_count = seed_factories_batch()
    log_info("ETL_SUCCESS", f"Pipeline selesai. Ringkasan: {c_count} negara, {f_count} pabrik diproses.")

if __name__ == "__main__":
    main()