"""Backfill bursa_candles per item via dev-server ingest (memakai kode yg sudah di-fix).

Pemakaian:
  python3 scripts/backfill-bursa.py ammo bread fish
  python3 scripts/backfill-bursa.py --all
  python3 scripts/backfill-bursa.py --all --only-stale  (lewati item yg gap-nya < 90 mnt)

Alur per item:
  1. Baca frontier + bucket 1h terakhir dari Supabase REST.
  2. Kalau gap (frontier - bucket) > 90 mnt: rewind frontier ke jam bucket
     terakhir, lalu loop ingest (pages=30) sampai oldestSeen <= titik rewind.
  3. Kalau gap kecil: sekali ingest pages=10 (top-up).
  4. Laporkan bucket terakhir + frontier akhir.

Butuh dev server lokal jalan (PORT 3000 default, bisa override DEV_BASE).
Butuh SUPABASE_URL + SUPABASE_SERVICE_KEY di .env repo.
"""
import csv  # noqa: F401  (dibiarkan agar pola import konsisten dgn script lain)
import json
import os
import sys
import urllib.parse
import urllib.request

DEV_BASE = os.environ.get("DEV_BASE", "http://localhost:3000")
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_env():
    env = {}
    path = os.path.join(REPO_ROOT, ".env")
    with open(path, encoding="utf-8") as f:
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
}


def sb_get(path):
    req = urllib.request.Request(SB + path, headers=SB_H)
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode())


def sb_patch(path, body):
    req = urllib.request.Request(
        SB + path,
        data=json.dumps(body).encode(),
        method="PATCH",
        headers={**SB_H, "Content-Type": "application/json", "Prefer": "return=representation"},
    )
    urllib.request.urlopen(req, timeout=30).read()


def dev_ingest(item, pages, cursor=None):
    q = {"itemCode": item, "pages": str(pages)}
    if cursor:
        q["cursor"] = cursor
    url = DEV_BASE + "/api/tracker/bursa-ingest?" + urllib.parse.urlencode(q)
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    res = json.loads(urllib.request.urlopen(req, timeout=300).read().decode())
    return res.get("data", {})


def process_item(item, gap_threshold_s=5400, max_loops=6):
    fronts = sb_get(f"/bursa_frontier?item_code=eq.{item}&select=newest_seen_at")
    buckets = sb_get(
        f"/bursa_candles?item_code=eq.{item}&tf=eq.1h"
        "&select=bucket_start&order=bucket_start.desc&limit=1"
    )
    newest = fronts[0]["newest_seen_at"] if fronts else None
    latest_bucket = buckets[0]["bucket_start"] if buckets else None

    if not newest:
        d = dev_ingest(item, 30)
        return f"{item}: no-frontier -> ingest newTx={d.get('newTx')} touched={d.get('bucketsTouched')} warn={d.get('writeError')}"

    from datetime import datetime, timezone

    def ts(s):
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()

    gap = ts(newest) - (ts(latest_bucket) if latest_bucket else 0)
    if latest_bucket and gap <= gap_threshold_s:
        d = dev_ingest(item, 10)
        return (
            f"{item}: gap kecil ({gap / 3600:.1f} jam) -> topup "
            f"newTx={d.get('newTx')} touched={d.get('bucketsTouched')} warn={d.get('writeError')}"
        )

    # Rewind frontier ke jam bucket terakhir, lalu isi maju sampai penanda awal.
    rewind_iso = latest_bucket if latest_bucket else newest
    sb_patch(f"/bursa_frontier?item_code=eq.{item}", {"newest_seen_at": rewind_iso})
    total_new, total_touched, warns = 0, 0, set()
    for _ in range(max_loops):
        d = dev_ingest(item, 30)
        total_new += d.get("newTx", 0) or 0
        total_touched += d.get("bucketsTouched", 0) or 0
        if d.get("writeError"):
            warns.add(str(d["writeError"])[:120])
        oldest = d.get("oldestSeen")
        if d.get("done") or not d.get("nextCursor") or (d.get("newTx", 0) or 0) == 0:
            break
        if oldest and ts(oldest) <= ts(rewind_iso):
            break
    # Top-up terakhir (delta normal) agar frontier sampai posisi terkini.
    d = dev_ingest(item, 10)
    fronts2 = sb_get(f"/bursa_frontier?item_code=eq.{item}&select=newest_seen_at")
    buckets2 = sb_get(
        f"/bursa_candles?item_code=eq.{item}&tf=eq.1h"
        "&select=bucket_start&order=bucket_start.desc&limit=1"
    )
    return (
        f"{item}: GAP {gap / 3600:.1f} jam -> backfill newTx={total_new} "
        f"touched={total_touched} warns={sorted(warns) or '-'} | "
        f"bucket={buckets2[0]['bucket_start'] if buckets2 else '-'} "
        f"frontier={fronts2[0]['newest_seen_at'] if fronts2 else '-'}"
    )


ALL_ITEMS = [
    "ammo", "bread", "case1", "case2", "coca", "cocain", "concrete", "cookedFish",
    "fish", "grain", "heavyAmmo", "iron", "lead", "lightAmmo", "limestone", "livestock",
    "oil", "paper", "petroleum", "scraps", "steel", "steak", "wood", "woodenCase",
]


def main(argv):
    items = list(ALL_ITEMS)
    if "--all" in argv:
        argv = [a for a in argv if a != "--all"]
    elif argv and not argv[0].startswith("--"):
        items = argv
    only_stale = "--only-stale" in argv
    threshold = 5400 if only_stale else -1
    for it in items:
        try:
            print(process_item(it, gap_threshold_s=threshold), flush=True)
        except Exception as e:  # noqa: BLE001 - laporkan lalu lanjut item berikut
            print(f"{it}: ERROR {str(e)[:300]}", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
