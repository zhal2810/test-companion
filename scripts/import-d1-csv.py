"""Seed D1 (SQLite) dari CSV test_data — offline, tanpa API.

Output: d1/02_seed.sql  (INSERT OR REPLACE, aman diulang)
Pemakaian:
  python scripts/import-d1-csv.py
  npx wrangler d1 execute warera-d1 --remote --file=./d1/02_seed.sql
"""
import csv
import os

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.environ.get("DATA_DIR") or os.path.join(REPO_ROOT, "test_data")
OUT = os.path.join(REPO_ROOT, "d1", "02_seed.sql")


def q(value) -> str:
    if value is None:
        return "NULL"
    return "'" + str(value).replace("'", "''") + "'"


def read_csv(name: str) -> list:
    path = os.path.join(DATA_DIR, name)
    if not os.path.exists(path):
        print(f"skip: {path} tidak ada")
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def main() -> int:
    lines = ["-- AUTO-GENERATED oleh scripts/import-d1-csv.py"]

    countries = read_csv("all_countries.csv")
    for r in countries:
        cid = (r.get("countryId") or "").strip()
        name = (r.get("countryName") or "").strip()
        if not cid or not name:
            continue
        lines.append(
            f"insert or replace into country_lookup (country_id, country_name) values ({q(cid)}, {q(name)});"
        )

    regions = read_csv("all_regions.csv")
    for r in regions:
        rid = (r.get("regionId") or "").strip()
        name = (r.get("regionName") or "").strip()
        if not rid or not name:
            continue
        lines.append(
            "insert or replace into regions (region_id, region_name, country_id) values "
            f"({q(rid)}, {q(name)}, {q((r.get('countryId') or '').strip())});"
        )

    prices = read_csv("market_prices_terbaru.csv")
    for r in prices:
        item = (r.get("itemCode/Name") or "").strip()
        try:
            price = float(r.get("currentPrice") or 0)
        except ValueError:
            continue
        if not item or price <= 0:
            continue
        lines.append(
            "insert or replace into market_prices (item_code, price, change_24h) values "
            f"({q(item)}, {price}, 0.0);"
        )

    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")

    print(f"wrote {OUT}: countries={len(countries)} regions={len(regions)} prices={len(prices)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
